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

import requests
from bs4 import BeautifulSoup

BASE_URL = "https://www.deckshop.pro"
CARD_LIST_URL = f"{BASE_URL}/card/list"
PROP_PROBES = ["melee-medium", "anti-air-troop", "big-tank", "mini-tank", "resets"]
FLAG_PROBES = ["level-independent", "win-condition", "weak-when-underleveled"]
RARITIES = ("Champion", "Legendary", "Epic", "Rare", "Common")

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

NOISE_PATTERNS = (
    "/logo", "favicon", "discord", "twitter", "youtube",
    "supercell", "pass-royale", "/store", "/img/flags/",
)
LANG_FLAG_RE = re.compile(r"[\U0001F1E6-\U0001F1FF]{2}")


def now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def fetch_html(session, url, retries=2):
    last_err = None
    for attempt in range(retries + 1):
        try:
            resp = session.get(url, headers=HEADERS, timeout=25)
            return resp.status_code, resp.url, resp.text
        except requests.RequestException as exc:
            last_err = exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed fetching {url}: {last_err}")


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


def scrape_filter_group(session, group, probes, failed_urls):
    index_slug = None
    index_html = None
    index_soup = None
    links = {}

    for candidate in probes:
        url = f"{BASE_URL}/card/{group}/{candidate}"
        status, final_url, html = fetch_html(session, url)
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
            status, _, html = fetch_html(session, meta["url"])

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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="data/master_dictionary_v2.json")
    parser.add_argument("--status-out", default="data/sync_status.json")
    parser.add_argument("--trigger", default="manual")
    parser.add_argument("--force-full-refresh", action="store_true")
    parser.add_argument("--skip-elixir", action="store_true")
    parser.add_argument("--allow-drop", action="store_true")
    args = parser.parse_args()

    out_path = Path(args.out)
    status_path = Path(args.status_out)
    prev = load_previous(out_path)
    started = time.time()

    try:
        session = requests.Session()
        failed_urls = []

        status, _, list_html = fetch_html(session, CARD_LIST_URL)
        if status != 200:
            raise RuntimeError(f"card/list returned HTTP {status}")
        list_soup = BeautifulSoup(list_html, "html.parser")
        sections, card_meta = parse_card_list(list_soup)

        prop_index_url, properties = scrape_filter_group(session, "property", PROP_PROBES, failed_urls)
        flag_index_url, flags = scrape_filter_group(session, "flag", FLAG_PROBES, failed_urls)

        rarity_by_slug = {}
        for rarity in RARITIES:
            for slug in sections.get(rarity, []):
                rarity_by_slug[slug] = rarity

        if not rarity_by_slug:
            raise RuntimeError("No base rarity sections parsed from card/list")

        spells_set = set(sections.get("Spells", [])) | set(properties.get("spell", {}).get("cards", []))
        buildings_set = set(sections.get("Buildings", [])) | set(properties.get("building", {}).get("cards", []))
        direct_damage_set = set(sections.get("Direct damage", []))
        by_elixir_order = sections.get("By Elixir", [])

        prop_members = {p: set(d["cards"]) for p, d in properties.items()}
        flag_members = {f: set(d["cards"]) for f, d in flags.items()}

        melee_map = {}
        for lvl in ("short", "medium", "long"):
            for s in prop_members.get(f"melee-{lvl}", set()):
                melee_map[s] = lvl

        prev_cards = (prev or {}).get("cards", {})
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
                        d_status, _, d_html = fetch_html(session, detail_url, retries=1)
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

        # Attach Evo and Hero variants as deltas against their base card
        evo_slugs = set(sections.get("With evolutions", []))
        hero_slugs = set(sections.get("Hero", []))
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

        # Validation gate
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

        if errors:
            raise RuntimeError("Validation gate blocked overwrite: " + "; ".join(errors))

        evo_count = sum(1 for c in cards.values() if c["variants"]["evo"])
        hero_count = sum(1 for c in cards.values() if c["variants"]["hero"])

        output = {
            "meta": {
                "schemaVersion": 2,
                "scrapedAt": now_iso(),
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
                "triggeredBy": args.trigger,
                "forceFullRefresh": args.force_full_refresh,
                "updatedAt": output["meta"]["scrapedAt"],
                "durationSec": round(time.time() - started, 1),
                "counts": output["meta"]["counts"],
                "elixirResolved": elixir_resolved,
                "elixirMissingCount": len(elixir_missing),
                "elixirMissingSample": elixir_missing[:10],
                "diff": diff,
                "error": None,
            },
        )
        print(json.dumps({"ok": True, "counts": output["meta"]["counts"], "elixirResolved": elixir_resolved}, ensure_ascii=False))

    except Exception as exc:
        write_json_atomic(
            status_path,
            {
                "status": "failed",
                "triggeredBy": args.trigger,
                "forceFullRefresh": args.force_full_refresh,
                "updatedAt": now_iso(),
                "durationSec": round(time.time() - started, 1),
                "counts": (prev or {}).get("meta", {}).get("counts"),
                "error": str(exc),
            },
        )
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
