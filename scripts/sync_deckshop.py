#!/usr/bin/env python3
"""Sync Clash Royale card metadata, properties, and flags from DeckShop."""

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup

BASE_URL = "https://www.deckshop.pro"
CARD_LIST_URL = f"{BASE_URL}/card/list"
PROP_PROBES = ["melee-medium", "anti-air-troop", "big-tank", "mini-tank", "resets"]
FLAG_PROBES = ["level-independent", "win-condition", "weak-when-underleveled"]
RARITIES = ("Champion", "Legendary", "Epic", "Rare", "Common")

FLAG_TAG_KEYS = (
    "level-independent",
    "strong-when-overleveled",
    "weak-when-underleveled",
)

PROP_TAG_KEYS = (
    "melee-long",
    "air-troop",
    "spawner-troop",
    "melee-medium",
    "melee-short",
    "ranged-troop",
    "air-attacking-splasher",
    "ground-attacking-splash",
    "high-damage-anti-air",
    "high-damage-anti-ground",
    "building-chaser",
    "charges",
    "has-knockback",
    "resets",
    "resets-charge",
    "defensive-building",
    "defensive-tower",
    "siege-tower",
    "spawner-building",
    "anti-air-spell",
    "high-damage-spell",
    "low-damage-spell",
    "medium-damage-spell",
    "can-activate-king",
    "cycle-card",
    "heals",
)

CRITICAL_TAGS = (
    "level-independent",
    "weak-when-underleveled",
    "resets",
    "resets-charge",
    "anti-air-spell",
    "high-damage-anti-air",
    "has-knockback",
)

NOISE_PATTERNS = (
    "/logo", "favicon", "discord", "twitter", "youtube",
    "supercell", "pass-royale", "/store", "/img/flags/",
)
LANG_FLAG_RE = re.compile(r"[\U0001F1E6-\U0001F1FF]{2}")


def now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def make_diag(url, status, headers, html):
    return {
        "url": url,
        "status": status,
        "server": (headers or {}).get("server"),
        "cfMitigated": (headers or {}).get("cf-mitigated"),
        "cfRay": (headers or {}).get("cf-ray"),
        "bodyPreview": re.sub(r"\s+", " ", html or "").strip()[:250],
    }


def find_section_cards(sections, candidates):
    lower_map = {k.strip().lower(): v for k, v in sections.items()}
    for name in candidates:
        vals = lower_map.get(name.strip().lower())
        if vals:
            return list(dict.fromkeys(vals))
    return []


def union_lists(*lists):
    seen = set()
    out = []
    for lst in lists:
        for item in lst:
            if item not in seen:
                seen.add(item)
                out.append(item)
    return out


class CffiFetcher:
    def __init__(self):
        from curl_cffi import requests as cffi_requests
        self._session = cffi_requests.Session(impersonate="chrome")

    def fetch(self, url, retries=2):
        last_err = None
        for attempt in range(retries + 1):
            try:
                resp = self._session.get(
                    url,
                    headers={"Accept-Language": "en-US,en;q=0.9"},
                    timeout=25,
                )
                headers = {k.lower(): v for k, v in resp.headers.items()}
                return resp.status_code, str(resp.url), resp.text, headers
            except Exception as exc:
                last_err = exc
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"Failed fetching {url}: {last_err}")

    def close(self):
        self._session.close()


class PlaywrightFetcher:
    def __init__(self):
        from playwright.sync_api import sync_playwright
        self._pw = sync_playwright().start()
        self._browser = self._pw.chromium.launch(
            headless=True,
            args=["--disable-blink-features=AutomationControlled"],
        )
        temp_ctx = self._browser.new_context(locale="en-US")
        temp_page = temp_ctx.new_page()
        ua = temp_page.evaluate("navigator.userAgent").replace("HeadlessChrome", "Chrome")
        temp_ctx.close()

        self._context = self._browser.new_context(locale="en-US", user_agent=ua)
        self._page = self._context.new_page()
        self._bootstrapped = False

    def _wait_if_challenge(self, timeout_sec=18):
        deadline = time.time() + timeout_sec
        saw_challenge = False
        while time.time() < deadline:
            title = (self._page.title() or "").lower()
            if "just a moment" in title or "attention required" in title:
                saw_challenge = True
                self._page.wait_for_timeout(1000)
                continue
            return saw_challenge
        return saw_challenge

    def _goto(self, url, wait_sec=18):
        resp = self._page.goto(url, wait_until="domcontentloaded", timeout=30000)
        self._wait_if_challenge(wait_sec)
        status = resp.status if resp else 0
        headers = {k.lower(): v for k, v in (resp.headers.items() if resp else [])}
        html = self._page.content()
        title = (self._page.title() or "").lower()
        if (
            status in (403, 503)
            and "/card/detail/" in html
            and "just a moment" not in title
            and "attention required" not in title
        ):
            status = 200
        return status, self._page.url, html, headers

    def fetch(self, url, retries=2):
        last_err = None
        for attempt in range(retries + 1):
            try:
                if not self._bootstrapped:
                    self._bootstrapped = True
                    return self._goto(url, wait_sec=18)

                res = self._page.evaluate(
                    """async (targetUrl) => {
                        const r = await fetch(targetUrl, { credentials: "same-origin" });
                        const text = await r.text();
                        const headers = {};
                        r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
                        return { status: r.status, url: r.url, text, headers };
                    }""",
                    url,
                )
                if res["status"] in (403, 503):
                    return self._goto(url, wait_sec=12)
                return res["status"], res["url"], res["text"], res["headers"]
            except Exception as exc:
                last_err = exc
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"Failed fetching {url}: {last_err}")

    def close(self):
        try:
            self._context.close()
            self._browser.close()
        finally:
            self._pw.stop()


def in_chrome(tag):
    return tag.find_parent(["header", "footer", "nav"]) is not None


def norm_slug(text):
    cleaned = re.sub(r"['’`.]", "", (text or "").strip().lower())
    cleaned = re.sub(r"[^a-z0-9]+", "-", cleaned).strip("-")
    return cleaned


def extract_card_info(a_tag):
    href = a_tag.get("href") or ""
    if "/card/detail/" not in href:
        return None
    img = a_tag.find("img")
    if not img:
        return None

    src = img.get("src") or ""
    alt = (img.get("alt") or "").strip()
    low_check = f"{href} {src} {alt}".lower()
    if any(p in low_check for p in NOISE_PATTERNS):
        return None

    path = urlparse(href).path.rstrip("/")
    slug = norm_slug(path.split("/card/detail/", 1)[1])
    if not slug:
        return None

    raw_file = Path(urlparse(src).path).stem
    is_evo = bool(
        "/c_ed_evo/" in src
        or slug.startswith("evo-")
        or re.search(r"\b(evo|evolution)\b", alt, re.I)
    )
    is_hero = bool(
        "/c_ed_hero/" in src
        or slug.startswith("hero-")
        or re.search(r"(^|\s)hero\s+", alt, re.I)
    )
    return {
        "slug": slug,
        "alt": alt or slug,
        "href": path,
        "imgSrc": src,
        "rawSrcFile": raw_file,
        "isEvo": is_evo,
        "isHero": is_hero,
    }


def is_dimmed(a_tag, img_tag):
    a_cls = set(a_tag.get("class") or [])
    i_cls = set(img_tag.get("class") or [])
    return bool({"scale-90"} & a_cls) or bool({"opacity-30", "grayscale"} & i_cls)


def get_card_tiles(soup):
    tiles = []
    for a_tag in soup.select('a[href*="/card/detail/"]'):
        if in_chrome(a_tag):
            continue
        info = extract_card_info(a_tag)
        if not info:
            continue
        img = a_tag.find("img")
        tiles.append((info, is_dimmed(a_tag, img)))
    return tiles


def discover_filter_links(soup, group):
    pattern = re.compile(rf"^/card/{re.escape(group)}/([^/?#]+)$")
    links = {}
    for a_tag in soup.find_all("a", href=True):
        if in_chrome(a_tag):
            continue
        path = urlparse(a_tag["href"]).path.rstrip("/")
        m = pattern.match(path)
        if not m:
            continue
        slug = m.group(1).strip().lower()
        label = a_tag.get_text(" ", strip=True) or slug
        if LANG_FLAG_RE.search(label):
            continue
        links[slug] = {"label": label, "url": urljoin(BASE_URL, path)}
    return dict(sorted(links.items()))


def parse_card_list(soup):
    root = soup.find("main") or soup.body or soup
    sections = {}
    card_meta = {}
    current = None

    for el in root.find_all(["h1", "h2", "h3", "h4", "h5", "a"]):
        if in_chrome(el):
            continue
        if el.name in ("h1", "h2", "h3", "h4", "h5"):
            raw = el.get_text(" ", strip=True)
            title = re.sub(r"\s*\(\d+\)\s*$", "", raw).strip()
            if title and title.lower() not in ("cards", "card list"):
                current = title
                sections.setdefault(current, [])
        elif el.name == "a" and current:
            info = extract_card_info(el)
            if not info:
                continue
            slug = info["slug"]
            if slug not in sections[current]:
                sections[current].append(slug)
            card_meta.setdefault(slug, info)

    sections = {k: v for k, v in sections.items() if v}
    return sections, card_meta


def scrape_filter_group(fetcher, group, probes, failed_urls):
    index_slug = None
    index_html = None
    index_soup = None
    links = {}

    for candidate in probes:
        url = f"{BASE_URL}/card/{group}/{candidate}"
        status, _, html, _ = fetcher.fetch(url)
        if status != 200:
            continue
        soup = BeautifulSoup(html, "html.parser")
        tiles = get_card_tiles(soup)
        found = discover_filter_links(soup, group)
        if len(tiles) >= 100 and len(found) >= 5:
            index_slug = candidate
            index_html = html
            index_soup = soup
            links = found
            break

    if not index_soup:
        raise RuntimeError(f"Could not discover {group} links from probes: {probes}")

    results = {}
    for slug, meta in links.items():
        if slug == index_slug:
            status, html = 200, index_html
        else:
            time.sleep(0.25)
            status, _, html, _ = fetcher.fetch(meta["url"])

        if status != 200:
            failed_urls.append({"url": meta["url"], "status": status, "reason": "http_error"})
            continue

        soup = BeautifulSoup(html, "html.parser")
        tiles = get_card_tiles(soup)
        if len(tiles) < 100:
            failed_urls.append({"url": meta["url"], "status": status, "reason": f"low_tiles:{len(tiles)}"})
            continue

        lit = []
        seen = set()
        for info, dim in tiles:
            if not dim and info["slug"] not in seen:
                seen.add(info["slug"])
                lit.append(info["slug"])

        results[slug] = {
            "label": meta["label"],
            "url": meta["url"],
            "totalTiles": len(tiles),
            "litCount": len(lit),
            "cards": lit,
        }

    return f"{BASE_URL}/card/{group}/{index_slug}", results


def extract_elixir_cost(html):
    soup = BeautifulSoup(html, "html.parser")
    text = soup.get_text(" ", strip=True)
    for pattern in (
        r"\belixir(?:\s+cost)?\s*[:\-]?\s*(\d{1,2})\b",
        r"\b(\d{1,2})\s*elixir\b",
    ):
        for match in re.finditer(pattern, text, re.I):
            val = int(match.group(1))
            if 1 <= val <= 10:
                return val
    return None


def strip_variant_prefix(slug):
    for prefix in ("evo-", "hero-"):
        if slug.startswith(prefix):
            return slug[len(prefix):]
    return slug


def write_json_atomic(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, path)


def load_previous(path):
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def compute_diff(prev, curr):
    if not prev or "cards" not in prev:
        return {"isInitial": True}

    old_cards = prev["cards"]
    new_cards = curr["cards"]
    old_evo = {f"evo-{s}" for s, c in old_cards.items() if (c.get("variants") or {}).get("evo")}
    new_evo = {f"evo-{s}" for s, c in new_cards.items() if (c.get("variants") or {}).get("evo")}
    old_hero = {f"hero-{s}" for s, c in old_cards.items() if (c.get("variants") or {}).get("hero")}
    new_hero = {f"hero-{s}" for s, c in new_cards.items() if (c.get("variants") or {}).get("hero")}

    old_props = set((prev.get("meta") or {}).get("propertyLabels", {}).keys())
    new_props = set(curr["meta"]["propertyLabels"].keys())
    old_flags = set((prev.get("meta") or {}).get("flagLabels", {}).keys())
    new_flags = set(curr["meta"]["flagLabels"].keys())

    elixir_changes = []
    for slug in sorted(set(old_cards) & set(new_cards)):
        old_e = old_cards[slug].get("elixir")
        new_e = new_cards[slug].get("elixir")
        if old_e != new_e and new_e is not None:
            elixir_changes.append({"card": slug, "from": old_e, "to": new_e})

    return {
        "isInitial": False,
        "addedCards": sorted(set(new_cards) - set(old_cards)),
        "removedCards": sorted(set(old_cards) - set(new_cards)),
        "addedEvos": sorted(new_evo - old_evo),
        "removedEvos": sorted(old_evo - new_evo),
        "addedHeroes": sorted(new_hero - old_hero),
        "removedHeroes": sorted(old_hero - new_hero),
        "addedProperties": sorted(new_props - old_props),
        "removedProperties": sorted(old_props - new_props),
        "addedFlags": sorted(new_flags - old_flags),
        "removedFlags": sorted(old_flags - new_flags),
        "elixirChanges": elixir_changes,
    }


def build_legacy_sections(sections, properties, flags):
    primary_categories = {
        "Spells": find_section_cards(sections, ("Spells",)) or list(properties.get("spell", {}).get("cards", [])),
        "Buildings": find_section_cards(sections, ("Buildings",)) or list(properties.get("building", {}).get("cards", [])),
        "win-condition": list(flags.get("win-condition", {}).get("cards", [])),
        "anti-air-troop": list(properties.get("anti-air-troop", {}).get("cards", [])),
        "big-tank": list(properties.get("big-tank", {}).get("cards", [])),
        "mini-tank": list(properties.get("mini-tank", {}).get("cards", [])),
        "swarm-troop": list(properties.get("swarm-troop", {}).get("cards", [])),
    }

    spawners_base = find_section_cards(sections, ("Spawners",)) or [
        s for s in properties.get("spawner-building", {}).get("cards", [])
        if not s.startswith(("evo-", "hero-"))
    ]

    melee_cards = find_section_cards(sections, ("Melee",)) or union_lists(
        properties.get("melee-short", {}).get("cards", []),
        properties.get("melee-medium", {}).get("cards", []),
        properties.get("melee-long", {}).get("cards", []),
    )

    tags_categories = {
        "Defensive towers": find_section_cards(sections, ("Defensive towers",)) or list(properties.get("defensive-tower", {}).get("cards", [])),
        "Siege buildings": find_section_cards(sections, ("Siege buildings", "Siege")) or list(properties.get("siege-tower", {}).get("cards", [])),
        "Spawners": spawners_base,
        "Melee": melee_cards,
        "Ranged": find_section_cards(sections, ("Ranged",)) or list(properties.get("ranged-troop", {}).get("cards", [])),
    }

    for k in FLAG_TAG_KEYS:
        tags_categories[k] = list(flags.get(k, {}).get("cards", []))
    for k in PROP_TAG_KEYS:
        tags_categories[k] = list(properties.get(k, {}).get("cards", []))

    return primary_categories, tags_categories


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="data/master_dictionary.json")
    parser.add_argument("--status-out", default="data/sync_status.json")
    parser.add_argument("--trigger", default="manual")
    parser.add_argument("--engine", choices=("curl_cffi", "playwright"), default="curl_cffi")
    parser.add_argument("--force-full-refresh", action="store_true")
    parser.add_argument("--skip-elixir", action="store_true")
    parser.add_argument("--allow-drop", action="store_true")
    args = parser.parse_args()

    out_path = Path(args.out)
    status_path = Path(args.status_out)
    prev = load_previous(out_path)
    started = time.time()
    last_diag = None
    fetcher = None

    try:
        fetcher = CffiFetcher() if args.engine == "curl_cffi" else PlaywrightFetcher()
        failed_urls = []

        status, final_url, list_html, list_headers = fetcher.fetch(CARD_LIST_URL)
        if status != 200:
            last_diag = make_diag(final_url, status, list_headers, list_html)
            raise RuntimeError(f"card/list returned HTTP {status}")

        list_soup = BeautifulSoup(list_html, "html.parser")
        sections, card_meta = parse_card_list(list_soup)

        prop_index_url, properties = scrape_filter_group(fetcher, "property", PROP_PROBES, failed_urls)
        flag_index_url, flags = scrape_filter_group(fetcher, "flag", FLAG_PROBES, failed_urls)

        rarity_by_slug = {}
        for rarity in RARITIES:
            for slug in sections.get(rarity, []):
                rarity_by_slug[slug] = rarity

        if not rarity_by_slug:
            last_diag = make_diag(final_url, status, list_headers, list_html)
            raise RuntimeError("No base rarity sections parsed from card/list")

        spells_set = set(find_section_cards(sections, ("Spells",))) | set(properties.get("spell", {}).get("cards", []))
        buildings_set = set(find_section_cards(sections, ("Buildings",))) | set(properties.get("building", {}).get("cards", []))
        direct_damage_set = set(find_section_cards(sections, ("Direct damage",)))
        by_elixir_order = find_section_cards(sections, ("By Elixir",))

        prop_members = {p: set(d["cards"]) for p, d in properties.items()}
        flag_members = {f: set(d["cards"]) for f, d in flags.items()}

        melee_map = {}
        for lvl in ("short", "medium", "long"):
            for s in prop_members.get(f"melee-{lvl}", set()):
                melee_map[s] = lvl

        prev_cards = (prev or {}).get("cards", {}) if isinstance((prev or {}).get("cards"), dict) else {}
        cards = {}
        elixir_resolved = 0
        elixir_missing = []

        for slug in sorted(rarity_by_slug):
            meta = card_meta.get(slug, {})
            base_props = sorted(p for p, members in prop_members.items() if slug in members)
            base_flags = sorted(f for f, members in flag_members.items() if slug in members)
            is_dynamic = slug == "mirror"

            if slug in spells_set:
                card_type = "spell"
            elif slug in buildings_set:
                card_type = "building"
            else:
                card_type = "troop"

            elixir_val = None
            if not is_dynamic:
                old_elixir = prev_cards.get(slug, {}).get("elixir")
                if old_elixir is not None and not args.force_full_refresh:
                    elixir_val = old_elixir
                elif not args.skip_elixir:
                    detail_url = urljoin(BASE_URL, meta.get("href") or f"/card/detail/{slug}")
                    time.sleep(0.15)
                    try:
                        d_status, _, d_html, _ = fetcher.fetch(detail_url, retries=1)
                        if d_status == 200:
                            elixir_val = extract_elixir_cost(d_html)
                    except Exception:
                        elixir_val = old_elixir

                if elixir_val is not None:
                    elixir_resolved += 1
                else:
                    elixir_missing.append(slug)

            cards[slug] = {
                "name": meta.get("alt") or slug.replace("-", " ").title(),
                "rarity": rarity_by_slug[slug],
                "cardType": card_type,
                "elixir": elixir_val,
                "isDynamicCost": is_dynamic,
                "directDamage": slug in direct_damage_set,
                "meleeRange": melee_map.get(slug),
                "img": meta.get("imgSrc") or "",
                "href": meta.get("href") or f"/card/detail/{slug}",
                "properties": base_props,
                "flags": base_flags,
                "variants": {"evo": None, "hero": None},
            }

        evo_slugs = set(find_section_cards(sections, ("With evolutions",)))
        hero_slugs = set(find_section_cards(sections, ("Hero",)))
        for members in list(prop_members.values()) + list(flag_members.values()):
            for s in members:
                if s.startswith("evo-"):
                    evo_slugs.add(s)
                elif s.startswith("hero-"):
                    hero_slugs.add(s)

        for v_kind, v_set in (("evo", evo_slugs), ("hero", hero_slugs)):
            for v_slug in sorted(v_set):
                base_slug = strip_variant_prefix(v_slug)
                if base_slug not in cards:
                    continue
                base_props_set = set(cards[base_slug]["properties"])
                base_flags_set = set(cards[base_slug]["flags"])
                added_props = sorted(p for p, m in prop_members.items() if v_slug in m and p not in base_props_set)
                added_flags = sorted(f for f, m in flag_members.items() if v_slug in m and f not in base_flags_set)
                v_meta = card_meta.get(v_slug, {})
                cards[base_slug]["variants"][v_kind] = {
                    "slug": v_slug,
                    "name": v_meta.get("alt") or v_slug.replace("-", " ").title(),
                    "img": v_meta.get("imgSrc") or "",
                    "href": v_meta.get("href") or f"/card/detail/{v_slug}",
                    "addedProperties": added_props,
                    "addedFlags": added_flags,
                }

        primary_categories, tags_categories = build_legacy_sections(sections, properties, flags)

        errors = []
        if failed_urls:
            errors.append(f"failed_urls={len(failed_urls)}")
        if len(cards) < 120 and not args.allow_drop:
            errors.append(f"base_cards_too_low={len(cards)}")
        if prev_cards and len(cards) < len(prev_cards) - 5 and not args.allow_drop:
            errors.append(f"base_cards_dropped={len(prev_cards)}->{len(cards)}")
        if len(properties) < 40:
            errors.append(f"properties_too_low={len(properties)}")
        if len(flags) < 8:
            errors.append(f"flags_too_low={len(flags)}")
        empty_groups = [k for k, v in {**properties, **flags}.items() if not v["cards"]]
        if empty_groups:
            errors.append(f"empty_groups={empty_groups}")
        empty_primary = [k for k, v in primary_categories.items() if not v]
        if empty_primary:
            errors.append(f"empty_primary={empty_primary}")
        empty_critical_tags = [k for k in CRITICAL_TAGS if not tags_categories.get(k)]
        if empty_critical_tags:
            errors.append(f"empty_critical_tags={empty_critical_tags}")

        if errors:
            raise RuntimeError("Validation gate blocked overwrite: " + "; ".join(errors))

        evo_count = sum(1 for c in cards.values() if c["variants"]["evo"])
        hero_count = sum(1 for c in cards.values() if c["variants"]["hero"])
        scraped_at = now_iso()

        output = {
            "PRIMARY_CATEGORIES": primary_categories,
            "TAGS_CATEGORIES": tags_categories,
            "meta": {
                "schemaVersion": 2,
                "scrapedAt": scraped_at,
                "updatedAt": scraped_at,
                "sources": {
                    "cardList": CARD_LIST_URL,
                    "propertyIndex": prop_index_url,
                    "flagIndex": flag_index_url,
                },
                "counts": {
                    "baseCards": len(cards),
                    "evos": evo_count,
                    "heroes": hero_count,
                    "properties": len(properties),
                    "flags": len(flags),
                    "directDamage": len(direct_damage_set),
                },
                "elixirOrder": by_elixir_order,
                "propertyLabels": {k: {"label": v["label"], "count": v["litCount"]} for k, v in properties.items()},
                "flagLabels": {k: {"label": v["label"], "count": v["litCount"]} for k, v in flags.items()},
            },
            "cards": cards,
        }

        diff = compute_diff(prev, output)
        write_json_atomic(out_path, output)
        write_json_atomic(
            status_path,
            {
                "status": "success",
                "engine": args.engine,
                "triggeredBy": args.trigger,
                "forceFullRefresh": args.force_full_refresh,
                "updatedAt": scraped_at,
                "durationSec": round(time.time() - started, 1),
                "counts": output["meta"]["counts"],
                "elixirResolved": elixir_resolved,
                "elixirMissingCount": len(elixir_missing),
                "elixirMissingSample": elixir_missing[:10],
                "diff": diff,
                "error": None,
                "diagnostics": None,
            },
        )
        print(json.dumps({"ok": True, "engine": args.engine, "counts": output["meta"]["counts"], "elixirResolved": elixir_resolved}, ensure_ascii=False))

    except Exception as exc:
        write_json_atomic(
            status_path,
            {
                "status": "failed",
                "engine": args.engine,
                "triggeredBy": args.trigger,
                "forceFullRefresh": args.force_full_refresh,
                "updatedAt": now_iso(),
                "durationSec": round(time.time() - started, 1),
                "counts": (prev or {}).get("meta", {}).get("counts"),
                "error": str(exc),
                "diagnostics": last_diag,
            },
        )
        print(f"ERROR: {exc}", file=sys.stderr)
        if last_diag:
            print(f"DIAG: {json.dumps(last_diag, ensure_ascii=False)}", file=sys.stderr)
        sys.exit(1)

    finally:
        if fetcher is not None:
            fetcher.close()


if __name__ == "__main__":
    main()
