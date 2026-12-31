/**
- Clash Royale Web Engine v27.0 - E-Sports Analytics Update
- Engineered for M7amd 3naswah
 */

const PROXY_BASE = "https://Anaswah20011.pythonanywhere.com";

const GOLD_LADDER = [0, 0, 5, 20, 50, 150, 400, 1000, 2000, 4000, 8000, 15000, 25000, 40000, 60000, 90000, 120000];
const START_LVL = { "common": 1, "rare": 3, "epic": 6, "legendary": 9, "champion": 11 };
const MAX_LEVEL = GOLD_LADDER.length - 1; // 16

const CARD_LADDER = {
    "common": [0, 1, 2, 4, 10, 20, 50, 100, 200, 400, 800, 1000, 1500, 2500, 3500, 5500, 7500],
    "rare": [0, 0, 0, 1, 2, 4, 10, 20, 50, 100, 200, 300, 400, 550, 750, 1000, 1400],
    "epic": [0, 0, 0, 0, 0, 0, 1, 2, 4, 10, 20, 30, 50, 70, 100, 130, 180],
    "legendary": [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 4, 6, 9, 12, 14, 20],
    "champion": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 5, 8, 11, 15]
};

const RARITY_RANK = { "champion": 1, "legendary": 2, "epic": 3, "rare": 4, "common": 5 };

// ==========================================
// 🔥 1. المحرك الديناميكي للقاموس (Dynamic Dictionary) 🔥
// ==========================================
const DICT_PAGES_URL = "./data/master_dictionary.json";
const DICT_FALLBACK_URL = `${PROXY_BASE}/master_dictionary.json`;

let MASTER_DICT = {};
let DICT_META = null;
let DICT_CARDS_META = {};
let isDictLoaded = false;
const ADMIN_TAG = "2RG9P9Y";
let unclassifiedCardsList = [];
let rescuedSupportCardsList = [];
let duplicatePrimaryCardsMap = {};
const TOWER_TROOPS_MANUAL = ["royal-chef", "dagger-duchess", "cannoneer", "tower-princess"];

const PRIMARY_CATEGORY_PRIORITY = {
    "tower": 0,
    "win-condition": 1,
    "big-tank": 2,
    "buildings": 3,
    "spells": 4,
    "mini-tank": 5,
    "anti-air-troop": 6,
    "swarm-troop": 7,
    "support": 8
};

function getCategoryPriority(catName) {
    const key = String(catName || "").toLowerCase().trim();
    return PRIMARY_CATEGORY_PRIORITY[key] !== undefined ? PRIMARY_CATEGORY_PRIORITY[key] : 99;
}

function normalizeDictKey(cardName) {
    if (!cardName) return "";
    return String(cardName)
        .toLowerCase()
        .trim()
        .replace(/['’]/g, "")
        .replace(/\./g, "")
        .replace(/[_\s]+/g, "-")
        .replace(/-+/g, "-");
}

function parseTagCardKey(rawKey) {
    let key = normalizeDictKey(rawKey);
    let hasHero = false;
    let hasEvo = false;
    let changed = true;

    while (changed) {
        changed = false;
        if (key.startsWith("hero-evo-")) {
            key = key.slice("hero-evo-".length);
            hasHero = true;
            hasEvo = true;
            changed = true;
        } else if (key.startsWith("evo-hero-")) {
            key = key.slice("evo-hero-".length);
            hasHero = true;
            hasEvo = true;
            changed = true;
        } else if (key.startsWith("evo-")) {
            key = key.slice("evo-".length);
            hasEvo = true;
            changed = true;
        } else if (key.startsWith("hero-")) {
            key = key.slice("hero-".length);
            hasHero = true;
            changed = true;
        }
    }

    let variant = "base";
    if (hasHero && hasEvo) variant = "hero-evo";
    else if (hasEvo) variant = "evo";
    else if (hasHero) variant = "hero";

    return { baseKey: key, variant, isSpecial: (variant !== "base") };
}

function makeEmptyDictEntry(primary) {
    return { primary, tags: [], evoTags: [], heroTags: [], heroEvoTags: [] };
}

async function fetchMasterDictJson() {
    const t = Date.now();
    const candidates = [
        { label: "github-pages", url: `${DICT_PAGES_URL}?_t=${t}` },
        { label: "proxy-fallback", url: `${DICT_FALLBACK_URL}?_t=${t}` }
    ];

    let lastError = null;
    for (const candidate of candidates) {
        try {
            const res = await fetch(candidate.url, { cache: "no-store" });
            if (!res.ok) throw new Error(`${candidate.label} HTTP ${res.status}`);
            const data = await res.json();
            if (!data || typeof data !== "object" || (!data.PRIMARY_CATEGORIES && !data.TAGS_CATEGORIES)) {
                throw new Error(`${candidate.label} missing PRIMARY_CATEGORIES/TAGS_CATEGORIES`);
            }
            return { data, source: candidate.label };
        } catch (err) {
            lastError = err;
            console.warn(`⚠️ Dictionary fetch failed (${candidate.label}):`, err.message);
        }
    }
    throw lastError || new Error("All dictionary sources failed");
}

async function loadMasterDictionary(forceReload = false) {
    if (isDictLoaded && !forceReload) return;
    try {
        const { data: dictData, source } = await fetchMasterDictJson();

        const newDict = {};
        const newRescued = [];
        const newDuplicateMap = {};

        const primaryCats = dictData.PRIMARY_CATEGORIES || {};
        const tagsCats = dictData.TAGS_CATEGORIES || {};
        const existingSupportKey = Object.keys(primaryCats).find(k => k.toLowerCase() === "support") || "support";

        for (const cat in primaryCats) {
            const list = Array.isArray(primaryCats[cat]) ? primaryCats[cat] : [];
            list.forEach(rawCard => {
                const cardKey = normalizeDictKey(rawCard);
                if (!cardKey) return;

                if (!newDict[cardKey]) {
                    newDict[cardKey] = makeEmptyDictEntry(cat);
                    return;
                }

                const prevPrimary = newDict[cardKey].primary;
                if (prevPrimary.toLowerCase() !== cat.toLowerCase()) {
                    if (!newDuplicateMap[cardKey]) {
                        newDuplicateMap[cardKey] = { chosen: prevPrimary, all: [prevPrimary, cat] };
                    } else if (!newDuplicateMap[cardKey].all.includes(cat)) {
                        newDuplicateMap[cardKey].all.push(cat);
                    }

                    if (getCategoryPriority(cat) < getCategoryPriority(prevPrimary)) {
                        newDict[cardKey].primary = cat;
                        newDuplicateMap[cardKey].chosen = cat;
                    }
                }
            });
        }

        TOWER_TROOPS_MANUAL.forEach(tower => {
            newDict[normalizeDictKey(tower)] = makeEmptyDictEntry("Tower");
        });

        for (const tag in tagsCats) {
            const list = Array.isArray(tagsCats[tag]) ? tagsCats[tag] : [];
            list.forEach(rawCard => {
                const { baseKey, variant } = parseTagCardKey(rawCard);
                if (!baseKey) return;

                if (!newDict[baseKey]) {
                    newDict[baseKey] = makeEmptyDictEntry(existingSupportKey);
                    if (!newRescued.includes(baseKey)) newRescued.push(baseKey);
                }

                const targetArr =
                    variant === "hero-evo" ? newDict[baseKey].heroEvoTags :
                        variant === "evo" ? newDict[baseKey].evoTags :
                            variant === "hero" ? newDict[baseKey].heroTags :
                                newDict[baseKey].tags;

                if (!targetArr.includes(tag)) targetArr.push(tag);
            });
        }

        MASTER_DICT = newDict;
        rescuedSupportCardsList = newRescued;
        duplicatePrimaryCardsMap = newDuplicateMap;
        DICT_CARDS_META = (dictData.cards && typeof dictData.cards === "object" && !Array.isArray(dictData.cards))
            ? dictData.cards
            : {};
        DICT_META = {
            source,
            updatedAt: dictData.updatedAt || dictData.meta?.updatedAt || null,
            counts: dictData.counts || dictData.meta?.counts || null
        };
        isDictLoaded = true;
        console.log(`✅ Master Dictionary Loaded (${source})`);
    } catch (e) {
        console.error("❌ Failed to load Master Dictionary:", e);
    }
}

function getCardInfo(cardName, isTowerFlag = false) {
    if (isTowerFlag) return makeEmptyDictEntry("Tower");
    if (!cardName) return makeEmptyDictEntry("support");

    const key = normalizeDictKey(cardName);
    if (MASTER_DICT[key]) return MASTER_DICT[key];

    if (!unclassifiedCardsList.includes(cardName)) unclassifiedCardsList.push(cardName);
    return makeEmptyDictEntry("support");
}

// ==========================================
// 🔥 2. خوارزمية النقاط المتقدمة مع التاجات (AI Scoring Engine) 🔥
// ==========================================
// ==========================================
// 🔥 2. خوارزمية النقاط المتقدمة (Dual-Track AI Engine) 🔥
// ==========================================
let currentAiLabFilter = "all"; // 'all' | 'ready' | 'focus'

function detectUnlockedSpecialFlags(card) {
    const evoLvl = Number(card.evoLevel) || 0;
    let isEvoUnlocked = Boolean(card.isEvo && ((evoLvl & 1) !== 0));
    let isHeroUnlocked = Boolean(card.isHero && ((evoLvl & 2) !== 0));

    // حماية احتياطية لو أرجع API قيمة > 0 لبطاقة من نوع واحد فقط
    if (!isEvoUnlocked && !isHeroUnlocked && evoLvl > 0) {
        if (card.isEvo && !card.isHero) isEvoUnlocked = true;
        else if (card.isHero && !card.isEvo) isHeroUnlocked = true;
    }

    return { isEvoUnlocked, isHeroUnlocked };
}

function sortScoredCards(a, b) {
    if (b.score !== a.score) return b.score - a.score;
    if (a.card.actualLvl !== b.card.actualLvl) return a.card.actualLvl - b.card.actualLvl;
    if (a.upgradeCost !== b.upgradeCost) return a.upgradeCost - b.upgradeCost;
    if (b.card.pctToNext !== a.card.pctToNext) return b.card.pctToNext - a.card.pctToNext;
    return a.card.cleanName.localeCompare(b.card.cleanName);
}

function runAIHolisticAnalysis(globalCards, deckCardIDs, playerTag, includeTowers) {
    unclassifiedCardsList = [];

    const IMBALANCE_THRESHOLD = 0.5;
    const categoryStats = {};
    let accountTotalLvl = 0;
    let accountCardCount = 0;
    let nonMaxTotalLvl = 0;
    let nonMaxCardCount = 0;
    let nonMaxMinLvl = MAX_LEVEL;
    let nonMaxMaxLvl = 0;

    let deckCombatTotalLvl = 0;
    let deckCombatCount = 0;
    let deckNonMaxCount = 0;
    let deckNonMaxMinLvl = MAX_LEVEL;
    let deckNonMaxMaxLvl = 0;

    // 1. حساب متوسط الحساب الكلي، متوسط وتفاوت غير الماكس، متوسط كل فئة، وإحصاءات التشكيلة الأساسية (القتالية فقط)
    globalCards.forEach(c => {
        if (c.status === "Not Owned") return;
        const info = getCardInfo(c.cleanName, c.isTower);
        const isTowerCard = c.isTower || String(info.primary).toLowerCase() === "tower";
        if (isTowerCard && !includeTowers) return;

        accountTotalLvl += c.actualLvl;
        accountCardCount++;

        if (c.actualLvl < MAX_LEVEL) {
            nonMaxTotalLvl += c.actualLvl;
            nonMaxCardCount++;
            if (c.actualLvl < nonMaxMinLvl) nonMaxMinLvl = c.actualLvl;
            if (c.actualLvl > nonMaxMaxLvl) nonMaxMaxLvl = c.actualLvl;
        }

        const inMainDeckForStats = Boolean(deckCardIDs && deckCardIDs.has(c.id));
        if (inMainDeckForStats && !isTowerCard) {
            deckCombatTotalLvl += c.actualLvl;
            deckCombatCount++;
            if (c.actualLvl < MAX_LEVEL) {
                deckNonMaxCount++;
                if (c.actualLvl < deckNonMaxMinLvl) deckNonMaxMinLvl = c.actualLvl;
                if (c.actualLvl > deckNonMaxMaxLvl) deckNonMaxMaxLvl = c.actualLvl;
            }
        }

        if (!categoryStats[info.primary]) categoryStats[info.primary] = { sum: 0, count: 0 };
        categoryStats[info.primary].sum += c.actualLvl;
        categoryStats[info.primary].count++;
    });

    const accountAverage = accountCardCount > 0 ? (accountTotalLvl / accountCardCount) : 10;
    const nonMaxAverage = nonMaxCardCount > 0 ? (nonMaxTotalLvl / nonMaxCardCount) : accountAverage;
    const nonMaxSpread = nonMaxCardCount > 0 ? Math.max(0, nonMaxMaxLvl - nonMaxMinLvl) : 0;

    const deckCombatAverage = deckCombatCount > 0 ? (deckCombatTotalLvl / deckCombatCount) : accountAverage;
    const deckNonMaxSpread = deckNonMaxCount > 0 ? Math.max(0, deckNonMaxMaxLvl - deckNonMaxMinLvl) : 0;

    // 2. حارس التوازن للكولكشن: لا يفرض فئة أضعف إلا عند وجود فجوة حقيقية (>= 0.5 لفل بين أعلى وأقل فئة)
    let lowestAvg = 99;
    const categoryAveragesRaw = {};
    const categoryAverages = {};

    for (const cat in categoryStats) {
        if (categoryStats[cat].count > 0) {
            const avg = categoryStats[cat].sum / categoryStats[cat].count;
            categoryAveragesRaw[cat] = avg;
            categoryAverages[cat] = avg.toFixed(1);
            if (avg < lowestAvg) lowestAvg = avg;
        }
    }

    const highestAvg = Object.values(categoryAveragesRaw).length > 0
        ? Math.max(...Object.values(categoryAveragesRaw))
        : lowestAvg;
    const categorySpread = highestAvg - lowestAvg;
    const isCategoryImbalanced = (categorySpread >= IMBALANCE_THRESHOLD - 1e-6);

    const weakestCategories = [];
    const nearWeakestCategories = [];
    if (isCategoryImbalanced) {
        for (const cat in categoryAveragesRaw) {
            if (categoryAveragesRaw[cat] - lowestAvg <= 0.001) {
                weakestCategories.push(cat);
            }
        }
    }
    const weakestCategory = weakestCategories[0] || "";

    const TIER_1_TAGS = ['resets', 'resets-charge', 'anti-air-spell', 'high-damage-anti-air', 'has-knockback'];
    const TIER_2_TAGS = ['ground-attacking-splash', 'air-attacking-splasher', 'charges', 'building-chaser', 'spawner-troop', 'spawner-building'];

    // 3. المرحلة الأولى: حساب النقاط الأساسية لكل بطاقة حسب مسارها (تشكيلة قتالية / برج تشكيلة / كولكشن)
    const colEntries = [];
    const deckCombatEntries = [];
    const deckTowerEntries = [];

    globalCards.forEach(c => {
        if (c.status === "Not Owned" || c.actualLvl >= MAX_LEVEL) return;

        const info = getCardInfo(c.cleanName, c.isTower);
        const isTowerCard = c.isTower || String(info.primary).toLowerCase() === "tower";
        if (isTowerCard && !includeTowers) return;

        const isReady = (c.pctToNext >= 1);
        const inMainDeck = Boolean(deckCardIDs && deckCardIDs.has(c.id));
        const isWeakestCat = !inMainDeck && isCategoryImbalanced && weakestCategories.some(
            cat => String(cat).toLowerCase() === String(info.primary).toLowerCase()
        );
        const { isEvoUnlocked, isHeroUnlocked } = detectUnlockedSpecialFlags(c);

        // دمج التاجات بدون أي تكرار
        const activeTagSet = new Set(info.tags || []);
        if (isEvoUnlocked) (info.evoTags || []).forEach(t => activeTagSet.add(t));
        if (isHeroUnlocked) (info.heroTags || []).forEach(t => activeTagSet.add(t));
        if (isEvoUnlocked && isHeroUnlocked) (info.heroEvoTags || []).forEach(t => activeTagSet.add(t));
        const activeTags = [...activeTagSet];

        let baseScore = 0;
        const baseReasons = [];
        const nextLevel = c.actualLvl + 1;

        if (inMainDeck && isTowerCard) {
            // برج التشكيلة: يظل في ذيل طبقة التشكيلة بدون مزاحمة الـ 8 بطاقات القتالية
            if (!isReady) {
                const stockPts = Math.round(c.pctToNext * 8);
                if (stockPts > 0) {
                    baseScore += stockPts;
                    baseReasons.push(`Stock Progress (+${stockPts})`);
                }
                if ((c.rarityKey === "legendary" || c.rarityKey === "champion") && c.pctToNext < 0.9) {
                    baseScore -= 4;
                    baseReasons.push("Main Deck Rarity Delay (-4)");
                }
            }

            deckTowerEntries.push({
                card: c,
                baseScore,
                baseReasons,
                category: info.primary,
                track: isReady ? "ready" : "focus",
                nextLevel,
                upgradeCost: GOLD_LADDER[nextLevel] || 0,
                inMainDeck: true,
                isTowerCard: true
            });
            return;
        }

        if (inMainDeck) {
            // البطاقات القتالية داخل التشكيلة: تدرّج صارم لفل بلَفل + كسر تعادل عادل داخل نفس اللفل فقط
            const deckGap = Math.max(0, deckNonMaxMaxLvl - c.actualLvl);

            // أ) Evo / Hero (لترتيب نفس اللفل فقط)
            if (isEvoUnlocked && isHeroUnlocked) {
                baseScore += 25;
                baseReasons.push("Evo + Hero Unlocked (+25)");
            } else if (isEvoUnlocked) {
                baseScore += 15;
                baseReasons.push("Evo Unlocked (+15)");
            } else if (isHeroUnlocked) {
                baseScore += 15;
                baseReasons.push("Hero Unlocked (+15)");
            }

            // ب) كسر التعادل الميكانيكي (مخفف بسقف +2 داخل التشكيلة حتى لا تتغلب التعويذات تلقائياً)
            let utilityRaw = 0;
            activeTags.forEach(t => {
                if (TIER_1_TAGS.includes(t)) utilityRaw += 3;
                else if (TIER_2_TAGS.includes(t)) utilityRaw += 1;
            });
            const tagScore = Math.min(2, utilityRaw);
            if (tagScore > 0) {
                baseScore += tagScore;
                baseReasons.push(
                    utilityRaw > 2
                        ? `Mechanical Utility (+${tagScore}, deck cap)`
                        : `Mechanical Utility (+${tagScore})`
                );
            }

            // ج) حساسية المستوى مرتبطة بمتوسط وتفاوت التشكيلة نفسها
            const hasWeakUnderleveled = activeTagSet.has("weak-when-underleveled");
            const hasLevelIndependent = activeTagSet.has("level-independent");
            const isBelowDeckAvg = (deckCombatAverage - c.actualLvl) > 0.001;

            if (hasWeakUnderleveled && isBelowDeckAvg && !hasLevelIndependent) {
                baseScore += 15;
                baseReasons.push("Critical if underleveled (+15)");
            } else if (hasLevelIndependent && !(hasWeakUnderleveled && isBelowDeckAvg)) {
                const rawContextPenalty = 3 + Math.min(9, Math.round(deckNonMaxSpread * 2));
                const behindRelief = deckGap > 0.5
                    ? Math.min(6, Math.round((deckGap - 0.5) * 2))
                    : 0;
                const specialScale = (isEvoUnlocked && isHeroUnlocked)
                    ? 0.35
                    : (isEvoUnlocked || isHeroUnlocked) ? 0.65 : 1.0;

                const liPenalty = Math.max(1, Math.round((rawContextPenalty - behindRelief) * specialScale * 0.5));
                baseScore -= liPenalty;
                baseReasons.push(`Level Independent (-${liPenalty})`);
            }

            // د) قواعد مسار Next Focus فقط
            if (!isReady) {
                const stockPts = Math.round(c.pctToNext * 8);
                if (stockPts > 0) {
                    baseScore += stockPts;
                    baseReasons.push(`Stock Progress (+${stockPts})`);
                }
                if ((c.rarityKey === "legendary" || c.rarityKey === "champion") && c.pctToNext < 0.9) {
                    baseScore -= 4;
                    baseReasons.push("Main Deck Rarity Delay (-4)");
                }
            }

            deckCombatEntries.push({
                card: c,
                baseScore,
                baseReasons,
                deckGap,
                isEvoUnlocked,
                isHeroUnlocked,
                category: info.primary,
                track: isReady ? "ready" : "focus",
                nextLevel,
                upgradeCost: GOLD_LADDER[nextLevel] || 0,
                inMainDeck: true,
                isTowerCard: false
            });
            return;
        }

        // === بطاقات الكولكشن خارج التشكيلة ===
        const gapFromNonMaxAvg = nonMaxAverage - c.actualLvl;
        if (gapFromNonMaxAvg > 0.001) {
            const gapPts = Math.round(gapFromNonMaxAvg * 10);
            if (gapPts > 0) {
                baseScore += gapPts;
                baseReasons.push(`Account Level Gap (+${gapPts})`);
            }
        }

        if (isEvoUnlocked && isHeroUnlocked) {
            baseScore += 25;
            baseReasons.push("Evo + Hero Unlocked (+25)");
        } else if (isEvoUnlocked) {
            baseScore += 15;
            baseReasons.push("Evo Unlocked (+15)");
        } else if (isHeroUnlocked) {
            baseScore += 15;
            baseReasons.push("Hero Unlocked (+15)");
        }

        let utilityRaw = 0;
        activeTags.forEach(t => {
            if (TIER_1_TAGS.includes(t)) utilityRaw += 3;
            else if (TIER_2_TAGS.includes(t)) utilityRaw += 1;
        });
        const tagScore = Math.min(6, utilityRaw);
        if (tagScore > 0) {
            baseScore += tagScore;
            baseReasons.push(
                utilityRaw > 6
                    ? `Mechanical Utility (+${tagScore}, capped)`
                    : `Mechanical Utility (+${tagScore})`
            );
        }

        const hasWeakUnderleveled = activeTagSet.has("weak-when-underleveled");
        const hasLevelIndependent = activeTagSet.has("level-independent");
        const isBelowAccountAvg = (accountAverage - c.actualLvl) > 0.001;

        if (hasWeakUnderleveled && isBelowAccountAvg && !hasLevelIndependent) {
            baseScore += 15;
            baseReasons.push("Critical if underleveled (+15)");
        } else if (hasLevelIndependent && !(hasWeakUnderleveled && isBelowAccountAvg)) {
            const rawContextPenalty = 3 + Math.min(9, Math.round(nonMaxSpread * 2));
            const behindRelief = gapFromNonMaxAvg > 0.5
                ? Math.min(6, Math.round((gapFromNonMaxAvg - 0.5) * 2))
                : 0;
            const specialScale = (isEvoUnlocked && isHeroUnlocked)
                ? 0.35
                : (isEvoUnlocked || isHeroUnlocked) ? 0.65 : 1.0;

            const liPenalty = Math.max(1, Math.round((rawContextPenalty - behindRelief) * specialScale));
            baseScore -= liPenalty;
            baseReasons.push(`Level Independent (-${liPenalty})`);
        }

        if (!isReady) {
            const stockPts = Math.round(c.pctToNext * 8);
            if (stockPts > 0) {
                baseScore += stockPts;
                baseReasons.push(`Stock Progress (+${stockPts})`);
            }
            if ((c.rarityKey === "legendary" || c.rarityKey === "champion") && c.pctToNext < 0.9) {
                baseScore -= 10;
                baseReasons.push("High Rarity Freeze (-10)");
            }
        }

        colEntries.push({
            card: c,
            baseScore,
            baseReasons,
            category: info.primary,
            track: isReady ? "ready" : "focus",
            nextLevel,
            upgradeCost: GOLD_LADDER[nextLevel] || 0,
            inMainDeck: false,
            isWeakestCat
        });
    });

    // 4. المرحلة الثانية: فصل الطبقات ديناميكياً
    // الكولكشن العادي < الفئة الأضعف (>= 0.5) < برج التشكيلة < بطاقات التشكيلة القتالية (لفل بلَفل)
    const minCol = colEntries.length > 0 ? Math.min(0, ...colEntries.map(e => e.baseScore)) : 0;
    const maxCol = colEntries.length > 0 ? Math.max(0, ...colEntries.map(e => e.baseScore)) : 0;
    const colSpan = Math.max(10, maxCol - minCol);
    const tierStep = Math.ceil((colSpan + 10) / 10) * 10;
    const weakCategoryBonus = isCategoryImbalanced ? tierStep : 0;
    const colCeiling = maxCol + weakCategoryBonus;

    const minTowerBase = deckTowerEntries.length > 0 ? Math.min(0, ...deckTowerEntries.map(e => e.baseScore)) : 0;
    const maxTowerBase = deckTowerEntries.length > 0 ? Math.max(0, ...deckTowerEntries.map(e => e.baseScore)) : 0;
    const towerBonus = deckTowerEntries.length > 0
        ? Math.ceil((colCeiling + 10 - minTowerBase) / 10) * 10
        : 0;
    const towerCeiling = deckTowerEntries.length > 0 ? (towerBonus + maxTowerBase) : colCeiling;

    const minDeckBase = deckCombatEntries.length > 0 ? Math.min(0, ...deckCombatEntries.map(e => e.baseScore)) : 0;
    const maxDeckBase = deckCombatEntries.length > 0 ? Math.max(0, ...deckCombatEntries.map(e => e.baseScore)) : 0;
    const deckBaseSpan = Math.max(10, maxDeckBase - minDeckBase);
    const deckLevelStep = Math.ceil((deckBaseSpan + 10) / 10) * 10;
    const deckBaseBonus = Math.ceil((towerCeiling + 10 - minDeckBase) / 10) * 10;

    // 5. رصد تنبيه Evo/Hero الاختياري (إذا بطاقة بالتشكيلة مفعّل عليها Evo/Hero وأعلى لفلًا من أقل بطاقة غير ماكس بالتشكيلة)
    const specialRank = item => (item.isEvoUnlocked && item.isHeroUnlocked) ? 2 : 1;
    const getSpecialLabel = item => (item.isEvoUnlocked && item.isHeroUnlocked)
        ? "Evo + Hero"
        : item.isEvoUnlocked ? "Evo" : item.isHeroUnlocked ? "Hero" : "";

    const deckSpecialAlerts = deckNonMaxCount > 0
        ? deckCombatEntries
            .filter(item => (item.isEvoUnlocked || item.isHeroUnlocked) && item.card.actualLvl > deckNonMaxMinLvl)
            .sort((a, b) => a.card.actualLvl - b.card.actualLvl || specialRank(b) - specialRank(a) || a.card.cleanName.localeCompare(b.card.cleanName))
            .map(item => ({
                name: item.card.cleanName,
                level: item.card.actualLvl,
                lowestLevel: deckNonMaxMinLvl,
                specialLabel: getSpecialLabel(item),
                track: item.track
            }))
        : [];

    const readyCards = [];
    const focusCards = [];

    const pushEntry = (item, score, reasons, extra = {}) => {
        const entry = {
            card: item.card,
            score,
            category: item.category,
            reasons: reasons.length > 0 ? reasons : ["No active modifiers (+0)"],
            track: item.track,
            nextLevel: item.nextLevel,
            upgradeCost: item.upgradeCost,
            inMainDeck: item.inMainDeck,
            isSpecialBelowLowerLvl: Boolean(extra.isSpecialBelowLowerLvl),
            specialLabel: extra.specialLabel || ""
        };
        if (item.track === "ready") readyCards.push(entry);
        else focusCards.push(entry);
    };

    deckCombatEntries.forEach(item => {
        let score = item.baseScore + deckBaseBonus;
        const tierReasons = [`Main Deck (+${deckBaseBonus})`];
        if (item.deckGap > 0) {
            const deckGapPts = item.deckGap * deckLevelStep;
            score += deckGapPts;
            tierReasons.push(`Deck Level Balance (+${deckGapPts})`);
        }
        const isSpecialBelowLowerLvl = deckNonMaxCount > 0 && (item.isEvoUnlocked || item.isHeroUnlocked) && item.card.actualLvl > deckNonMaxMinLvl;
        pushEntry(item, score, [...tierReasons, ...item.baseReasons], {
            isSpecialBelowLowerLvl,
            specialLabel: isSpecialBelowLowerLvl ? getSpecialLabel(item) : ""
        });
    });

    deckTowerEntries.forEach(item => {
        const score = item.baseScore + towerBonus;
        pushEntry(item, score, [`Main Deck Tower (+${towerBonus})`, ...item.baseReasons]);
    });

    colEntries.forEach(item => {
        let score = item.baseScore;
        const tierReasons = [];
        if (item.isWeakestCat) {
            score += tierStep;
            tierReasons.push(`Weak Category: ${item.category} (+${tierStep})`);
        }
        pushEntry(item, score, [...tierReasons, ...item.baseReasons]);
    });

    readyCards.sort(sortScoredCards);
    focusCards.sort(sortScoredCards);
    const allSorted = [...readyCards, ...focusCards].sort(sortScoredCards);

    const duplicatePrimary = Object.entries(duplicatePrimaryCardsMap).map(([card, data]) => ({
        card,
        chosen: data.chosen,
        all: data.all
    }));

    return {
        allSorted,
        readySorted: readyCards,
        focusSorted: focusCards,
        recommendations: readyCards.slice(0, 3),
        readyRecommendations: readyCards.slice(0, 3),
        focusRecommendations: focusCards.slice(0, 3),
        weakestCategory,
        weakestCategories,
        nearWeakestCategories,
        categoryAverages,
        categoryAveragesRaw,
        categorySpread: categorySpread.toFixed(1),
        weakCategoryBonus,
        deckLowestNonMaxLvl: deckNonMaxCount > 0 ? deckNonMaxMinLvl : null,
        deckSpecialAlerts,
        accountAverage: accountAverage.toFixed(1),
        unclassified: [...unclassifiedCardsList],
        rescuedSupport: [...rescuedSupportCardsList],
        duplicatePrimary,
        isAdmin: (playerTag === ADMIN_TAG)
    };
}
// ==========================================
// 🔥 3. عرض النتائج والميزانية (AI Holistic Balancer & AI Lab) 🔥
// ==========================================
function getFocusActionBadge(card, isEpicSunday) {
    if (card.rarityKey === "legendary" || card.rarityKey === "champion") {
        return `<span style="display:inline-block; padding:2px 6px; border-radius:4px; font-size:9.5px; font-weight:700; background:rgba(250,204,21,0.12); border:1px solid rgba(250,204,21,0.45); color:#fde047;">Wild Cards / Trade / Shop</span>`;
    }
    if (card.rarityKey === "epic") {
        const label = isEpicSunday ? "Epic Sunday Request / Trade" : "Trade / Shop (Wait Sunday)";
        return `<span style="display:inline-block; padding:2px 6px; border-radius:4px; font-size:9.5px; font-weight:700; background:rgba(168,85,247,0.15); border:1px solid rgba(168,85,247,0.5); color:#d8b4fe;">${label}</span>`;
    }
    return `<span style="display:inline-block; padding:2px 6px; border-radius:4px; font-size:9.5px; font-weight:700; background:rgba(59,130,246,0.14); border:1px solid rgba(59,130,246,0.45); color:#93c5fd;">Clan Request / Shop</span>`;
}

function setAiLabFilter(mode) {
    if (mode !== "all" && mode !== "ready" && mode !== "focus") return;
    currentAiLabFilter = mode;
    renderAiLabGrid();
}

function renderAiLabGrid() {
    const labBox = document.getElementById("aiLabGrid");
    const aiData = window.lastAiData;
    if (!labBox || !aiData) return;

    const list =
        currentAiLabFilter === "ready" ? aiData.readySorted :
            currentAiLabFilter === "focus" ? aiData.focusSorted :
                aiData.allSorted;

    const mkBtn = (mode, label, count, activeColor) => {
        const active = (currentAiLabFilter === mode);
        const style = active
            ? `border:1px solid ${activeColor}; background:rgba(255,255,255,0.08); color:${activeColor};`
            : `border:1px solid #3f3f46; background:#141722; color:#a1a1aa;`;
        return `<button type="button" onclick="setAiLabFilter('${mode}')" style="${style} padding:5px 11px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer;">${label} (${count})</button>`;
    };

    let labHtml = `<div style="grid-column: 1 / -1; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; padding-bottom:10px; margin-bottom:4px; border-bottom:1px solid rgba(255,255,255,0.08);">
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
            ${mkBtn("all", "All Cards", aiData.allSorted.length, "#e4e4e7")}
            ${mkBtn("ready", "Upgrade Now", aiData.readySorted.length, "#22c55e")}
            ${mkBtn("focus", "Next Focus", aiData.focusSorted.length, "#3b82f6")}
        </div>
        <div style="font-size:10.5px; color:#71717a;">
            Reasons sum directly to TOTAL PTS • FOCUS adds Stock Progress (0..+8) &amp; Rarity Freeze
        </div>
    </div>`;

    if (list.length === 0) {
        labHtml += `<div style="grid-column: 1 / -1; text-align:center; color:#71717a; padding:25px; font-size:13px;">No cards in this track right now.</div>`;
        labBox.innerHTML = labHtml;
        return;
    }

    list.forEach((rec, idx) => {
        const card = rec.card;
        const rankColor = idx === 0 ? "var(--accent-gold)" : idx < 3 ? "var(--accent-green)" : "var(--text-muted)";
        const reasonsStr = rec.reasons.map(r => `• ${escapeAttr(r)}`).join("<br>");

        const trackBadge = rec.track === "ready"
            ? `<span style="padding:1px 6px; border-radius:4px; font-size:9px; font-weight:800; background:rgba(34,197,94,0.16); border:1px solid rgba(34,197,94,0.45); color:#86efac;">READY${card.possibleUpgrades > 1 ? ` x${card.possibleUpgrades}` : ""}</span>`
            : `<span style="padding:1px 6px; border-radius:4px; font-size:9px; font-weight:800; background:rgba(59,130,246,0.15); border:1px solid rgba(59,130,246,0.45); color:#93c5fd;">FOCUS ${(card.pctToNext * 100).toFixed(0)}%</span>`;

        const mainBadge = rec.inMainDeck
            ? `<span style="padding:1px 5px; border-radius:4px; font-size:8.5px; font-weight:700; background:rgba(168,85,247,0.18); color:#d8b4fe;">DECK</span>`
            : "";
        const specialAlertBadge = rec.isSpecialBelowLowerLvl
            ? `<span style="padding:1px 5px; border-radius:4px; font-size:8.5px; font-weight:700; background:rgba(217,70,239,0.18); border:1px solid rgba(217,70,239,0.45); color:#f5d0fe;">${escapeAttr(rec.specialLabel)} NOTE</span>`
            : "";

        labHtml += `<div style="background: rgba(0,0,0,0.2); padding: 15px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.05); display: flex; flex-direction: column;">
            <div style="display:flex; justify-content:space-between; margin-bottom: 10px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 10px; gap:8px;">
                <div style="display:flex; gap: 10px; align-items: center; min-width:0;">
                    <span style="font-size: 16px; font-weight: 900; color: ${rankColor}; width: 28px; flex-shrink:0;">#${idx + 1}</span>
                    <img src="${card.imgUrl}" style="width:30px; height:35px; object-fit:contain; flex-shrink:0;">
                    <div style="min-width:0;">
                        <div style="color:white; font-weight:bold; font-size: 13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeAttr(card.cleanName)}</div>
                        <div style="color:var(--text-muted); font-size:10px;">Lvl ${card.actualLvl} | ${escapeAttr(rec.category)} | ${(rec.upgradeCost / 1000).toFixed(0)}k</div>
                        <div style="display:flex; gap:4px; margin-top:4px; flex-wrap:wrap;">${trackBadge}${mainBadge}${specialAlertBadge}</div>
                    </div>
                </div>
                <div style="text-align: right; flex-shrink:0;">
                    <div style="color:var(--accent-purple); font-weight:900; font-size: 18px;">${rec.score}</div>
                    <div style="color:var(--text-muted); font-size:9px;">TOTAL PTS</div>
                </div>
            </div>
            <div style="font-size: 11px; color: #a1a1aa; line-height: 1.5; flex: 1;">
                ${reasonsStr}
            </div>
        </div>`;
    });

    labBox.innerHTML = labHtml;
}

function calculateHolisticAI() {
    if (!globalResults || globalResults.length === 0) return;

    const budgetInput = document.getElementById("aiBudgetInput") ? document.getElementById("aiBudgetInput").value : "";
    const rawBudget = String(budgetInput || "").trim();
    const parsedBudget = rawBudget !== "" ? parseInt(rawBudget, 10) : NaN;
    const budget = Number.isFinite(parsedBudget) ? Math.max(0, parsedBudget) : null;
    const includeTowers = document.getElementById("aiIncludeTowers") ? document.getElementById("aiIncludeTowers").checked : false;

    const tag = window.currentPlayerTag || "";
    const deckIDs = window.lastDeckIDs || new Set();

    const aiData = runAIHolisticAnalysis(globalResults, deckIDs, tag, includeTowers);
    window.lastAiData = aiData;

    // تنبيه الأدمن (3 حالات: غير مصنّفة / منقذة إلى Support / مكرّرة بأكثر من فئة)
    const alertBox = document.getElementById("aiAdminAlert");
    const alertListEl = document.getElementById("aiUnclassifiedList");
    const hasDictIssues =
        aiData.unclassified.length > 0 ||
        aiData.rescuedSupport.length > 0 ||
        aiData.duplicatePrimary.length > 0;

    if (alertBox && alertListEl && aiData.isAdmin && aiData.unclassified.length > 0) {
        alertBox.style.display = "block";
        const summaryDetails = [];
        if (aiData.rescuedSupport.length > 0) {
            summaryDetails.push(`<div style="margin-top:4px;"><strong style="color:#fde047;">Rescued → Support (${aiData.rescuedSupport.length}):</strong> ${aiData.rescuedSupport.map(escapeAttr).join(", ")}</div>`);
        }
        if (aiData.duplicatePrimary.length > 0) {
            const dupText = aiData.duplicatePrimary
                .map(d => `${escapeAttr(d.card)} (${escapeAttr(d.chosen)} ← ${d.all.map(escapeAttr).join(" / ")})`)
                .join(", ");
            summaryDetails.push(`<div style="margin-top:4px;"><strong style="color:#93c5fd;">Duplicate Primary (${aiData.duplicatePrimary.length} resolved):</strong> ${dupText}</div>`);
        }
        const detailsHtml = summaryDetails.length > 0
            ? `<details style="display:block; margin-top:6px; font-size:11px; color:#d4d4d8;">
                <summary style="cursor:pointer; color:#a1a1aa;">Dictionary details (${aiData.rescuedSupport.length} rescued • ${aiData.duplicatePrimary.length} duplicate primary resolved)</summary>
                ${summaryDetails.join("")}
            </details>`
            : "";

        alertListEl.innerHTML = `<strong style="color:#fca5a5;">${aiData.unclassified.map(escapeAttr).join(", ")}</strong>${detailsHtml}`;
    } else if (alertBox) {
        alertBox.style.display = "none";
        if (aiData.isAdmin && (aiData.rescuedSupport.length > 0 || aiData.duplicatePrimary.length > 0)) {
            console.info(
                `Dictionary OK — Rescued to Support: ${aiData.rescuedSupport.length}, Duplicate Primary resolved: ${aiData.duplicatePrimary.length}`
            );
        }
    }

    const resultsBox = document.getElementById("aiHolisticResults");
    if (!resultsBox) {
        renderAiLabGrid();
        return;
    }

    if (aiData.allSorted.length === 0) {
        resultsBox.innerHTML = `<div style="text-align:center; color:var(--accent-green); padding: 15px;"><i class="fa-solid fa-check-double"></i> Your account is perfectly balanced or maxed out!</div>`;
        renderAiLabGrid();
        return;
    }

    // شريط شارات الفئات مرتبة بدقة حسب المتوسط الخام
    let badgesHtml = `<div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px;">`;
    const sortedCats = Object.keys(aiData.categoryAverages).sort(
        (a, b) => aiData.categoryAveragesRaw[a] - aiData.categoryAveragesRaw[b]
    );

    sortedCats.forEach(cat => {
        const avg = aiData.categoryAverages[cat];
        const isWeakest = aiData.weakestCategories.includes(cat);
        const isNearWeakest = aiData.nearWeakestCategories.includes(cat);

        let badgeBg = "rgba(0,0,0,0.3)";
        let badgeBorder = "1px solid rgba(255,255,255,0.05)";
        let badgeColor = "var(--text-muted)";
        let tagSuffix = "";

        if (isWeakest) {
            badgeBg = "rgba(168, 85, 247, 0.18)";
            badgeBorder = "1px solid var(--accent-purple)";
            badgeColor = "var(--accent-purple)";
            tagSuffix = aiData.weakCategoryBonus > 0 ? ` (+${aiData.weakCategoryBonus})` : "";
        } else if (isNearWeakest) {
            badgeBg = "rgba(168, 85, 247, 0.08)";
            badgeBorder = "1px dashed rgba(168, 85, 247, 0.55)";
            badgeColor = "#c4b5fd";
            tagSuffix = " (+15)";
        }

        badgesHtml += `<span style="background: ${badgeBg}; border: ${badgeBorder}; color: ${badgeColor}; padding: 4px 8px; border-radius: 4px; font-size: 10px; font-weight: bold; text-transform: uppercase;">
            ${escapeAttr(cat)}: ${avg}${tagSuffix}
        </span>`;
    });
    badgesHtml += `</div>`;

    const strategyLine = aiData.weakestCategories.length > 0
        ? `AI Strategy: Focus on <strong style="color:var(--text-main); font-size: 15px;">${aiData.weakestCategories.map(escapeAttr).join(", ")}</strong> (+${aiData.weakCategoryBonus}). Account average: Lvl ${aiData.accountAverage}.`
        : `AI Strategy: All categories are evenly balanced at Lvl ${aiData.accountAverage}.`;

    let html = `<div style="font-size: 13px; color: var(--text-muted); margin-bottom: 15px;">
        <i class="fa-solid fa-magnifying-glass-chart"></i> ${strategyLine}
        ${badgesHtml}
    </div>`;

    if (aiData.deckSpecialAlerts && aiData.deckSpecialAlerts.length > 0) {
        const alertItems = aiData.deckSpecialAlerts.map(a => {
            const trackLabel = a.track === "ready" ? "Ready" : "Focus";
            return `<strong style="color:#f5d0fe;">${escapeAttr(a.name)}</strong> (Lvl ${a.level}, ${escapeAttr(a.specialLabel)} • ${trackLabel})`;
        }).join(" • ");

        html += `<div style="margin-bottom:14px; padding:10px 12px; border-radius:8px; background:rgba(168,85,247,0.1); border:1px solid rgba(168,85,247,0.35); color:#e4e4e7; font-size:12px; line-height:1.5;">
            <i class="fa-solid fa-bolt" style="color:#d8b4fe; margin-right:4px;"></i>
            <strong style="color:#d8b4fe;">Evo/Hero Priority Note:</strong>
            Main Deck keeps strict level-by-level balance (lowest: Lvl ${aiData.deckLowestNonMaxLvl}). Unlocked special card(s) sitting higher if you prefer to prioritize them: ${alertItems}.
        </div>`;
    }

    // المسار 1: Upgrade Now (بطاقات جاهزة 100% فقط — عليها الشلال المالي)
    html += `<div style="margin-bottom:8px; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <div style="color:#86efac; font-size:12px; font-weight:800; letter-spacing:0.6px; text-transform:uppercase;">
            <i class="fa-solid fa-bolt"></i> Upgrade Now (100% Ready — Spending Plan)
        </div>
        <div style="color:#71717a; font-size:11px;">${aiData.readySorted.length} ready cards</div>
    </div>`;

    if (aiData.readyRecommendations.length === 0) {
        html += `<div style="background:rgba(0,0,0,0.2); border:1px dashed rgba(255,255,255,0.12); border-radius:8px; padding:14px; text-align:center; color:#a1a1aa; font-size:12px; margin-bottom:18px;">
            No cards are 100% ready for upgrade right now — check <strong>Next Focus</strong> below!
        </div>`;
    } else {
        html += `<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 15px; margin-bottom:20px;">`;
        let currentBudget = budget;

        aiData.readyRecommendations.forEach((rec, index) => {
            const card = rec.card;
            const upgradeCost = rec.upgradeCost;
            const isTopChoice = (index === 0);
            const boxBorder = isTopChoice ? "border: 1px solid #22c55e;" : "border: 1px solid rgba(255,255,255,0.1); opacity: 0.94;";
            const surplusBadge = card.possibleUpgrades > 1
                ? `<span style="margin-left:6px; padding:1px 6px; border-radius:4px; font-size:9.5px; font-weight:700; background:rgba(34,197,94,0.16); color:#86efac;">Ready x${card.possibleUpgrades}</span>`
                : "";

            let decisionHtml = "";
            if (budget === null) {
                decisionHtml = `<div style="margin-top:10px; padding:8px; background:rgba(255,255,255,0.05); border-radius:4px; text-align:center;"><span style="color:var(--text-muted); font-size:11px;">Enter budget for financial decision.</span></div>`;
            } else {
                const availableForThis = Math.max(0, currentBudget);
                if (availableForThis >= upgradeCost) {
                    decisionHtml = `<div style="margin-top:10px; padding:8px; background:rgba(34, 197, 94, 0.15); border-radius:4px; text-align:center; border: 1px solid var(--accent-green);">
                        <div style="color:var(--accent-green); font-weight:bold; font-size:13px;"><i class="fa-solid fa-unlock"></i> GREEN LIGHT</div>
                        <div style="color:var(--accent-green); font-size:11px; margin-top:3px;">Budget covers this! Upgrade now.</div>
                    </div>`;
                } else {
                    const shortFall = upgradeCost - availableForThis;
                    decisionHtml = `<div style="margin-top:10px; padding:8px; background:rgba(239, 68, 68, 0.15); border-radius:4px; text-align:center; border: 1px solid var(--accent-red);">
                        <div style="color:var(--accent-red); font-weight:bold; font-size:13px;"><i class="fa-solid fa-lock"></i> RED LIGHT (SAVE)</div>
                        <div style="color:var(--accent-red); font-size:11px; margin-top:3px;">Save <strong style="color:white;">${shortFall.toLocaleString()}</strong> more gold.</div>
                    </div>`;
                }
                currentBudget -= upgradeCost;
            }

            const reasonsHtml = rec.reasons
                .map(r => `<span style="display:inline-block; background:rgba(0,0,0,0.3); padding:3px 6px; border-radius:4px; margin:2px; font-size:10px; color:#a1a1aa;">${escapeAttr(r)}</span>`)
                .join("");

            html += `<div style="background: rgba(0,0,0,0.2); padding: 15px; border-radius: 8px; ${boxBorder}">
                <div style="display:flex; gap:15px; align-items:center;">
                    <img src="${card.imgUrl}" style="width:40px; object-fit:contain;">
                    <div style="flex:1; min-width:0;">
                        <div style="display:flex; justify-content:space-between; gap:6px;"><strong style="color:white; font-size:13px;">${escapeAttr(card.cleanName)}</strong> <span class="gold-text" style="font-weight:bold; font-size:12px;">${(upgradeCost / 1000).toFixed(0)}k <i class="fa-solid fa-coins"></i></span></div>
                        <div style="color:var(--text-muted); font-size:11px; margin-bottom:5px;">Target: Lvl ${rec.nextLevel}${surplusBadge}</div>
                        <div style="color:var(--accent-purple); font-weight:bold; font-size:12px;"><i class="fa-solid fa-star"></i> Score: ${rec.score} pts</div>
                    </div>
                </div>
                <div style="margin-top:10px; border-top: 1px dashed rgba(255,255,255,0.1); padding-top:8px;">${reasonsHtml}</div>
                ${decisionHtml}
            </div>`;
        });
        html += `</div>`;
    }

    // المسار 2: Next Focus (غير جاهزة — لطلبات الكلان / المتجر / Wild Cards، لا تحجز من الميزانية)
    const isEpicSunday = (new Date().getDay() === 0);
    html += `<div style="margin-bottom:8px; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; border-top:1px solid rgba(255,255,255,0.08); padding-top:14px;">
        <div style="color:#93c5fd; font-size:12px; font-weight:800; letter-spacing:0.6px; text-transform:uppercase;">
            <i class="fa-solid fa-bullseye"></i> Next Focus (Requests / Wild Cards / Shop)
        </div>
        <div style="color:#71717a; font-size:11px;">${aiData.focusSorted.length} cards needing copies • Does not reserve gold</div>
    </div>`;

    if (aiData.focusRecommendations.length === 0) {
        html += `<div style="background:rgba(0,0,0,0.2); border:1px dashed rgba(255,255,255,0.12); border-radius:8px; padding:14px; text-align:center; color:#86efac; font-size:12px;">
            <i class="fa-solid fa-check-double"></i> All owned non-max cards have enough copies to upgrade!
        </div>`;
    } else {
        html += `<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 15px;">`;
        aiData.focusRecommendations.forEach((rec, index) => {
            const card = rec.card;
            const isTopChoice = (index === 0);
            const boxBorder = isTopChoice ? "border: 1px solid #3b82f6;" : "border: 1px solid rgba(255,255,255,0.1); opacity: 0.92;";
            const pctStr = (card.pctToNext * 100).toFixed(0);

            const reasonsHtml = rec.reasons
                .map(r => `<span style="display:inline-block; background:rgba(0,0,0,0.3); padding:3px 6px; border-radius:4px; margin:2px; font-size:10px; color:#a1a1aa;">${escapeAttr(r)}</span>`)
                .join("");

            html += `<div style="background: rgba(0,0,0,0.2); padding: 15px; border-radius: 8px; ${boxBorder}">
                <div style="display:flex; gap:15px; align-items:center;">
                    <img src="${card.imgUrl}" style="width:40px; object-fit:contain;">
                    <div style="flex:1; min-width:0;">
                        <div style="display:flex; justify-content:space-between; gap:6px;"><strong style="color:white; font-size:13px;">${escapeAttr(card.cleanName)}</strong> <span style="color:#93c5fd; font-weight:bold; font-size:11px;">${pctStr}% copies</span></div>
                        <div style="color:var(--text-muted); font-size:11px; margin-bottom:4px;">Target: Lvl ${rec.nextLevel} • ${getFocusActionBadge(card, isEpicSunday)}</div>
                        <div style="color:var(--accent-purple); font-weight:bold; font-size:12px;"><i class="fa-solid fa-star"></i> Score: ${rec.score} pts</div>
                    </div>
                </div>
                <div style="margin-top:10px; border-top: 1px dashed rgba(255,255,255,0.1); padding-top:8px;">${reasonsHtml}</div>
            </div>`;
        });
        html += `</div>`;
    }

    resultsBox.innerHTML = html;

    // تحديث AI Lab (Full Audit) بنفس النتيجة تماماً
    renderAiLabGrid();
}

Chart.defaults.color = '#a1a1aa';
Chart.defaults.font.family = "'Inter', sans-serif";

let chartGold, chartCards, chartXp, chartLevels, chartWinLoss;
let globalResults = [];
let globalMinLevel = 14;
let currentActiveFilter = 'all';

function getAdvancedCardImage(cardName, isHero, isEvo) {
    // تنظيف الاسم (تحويل الحروف لصغيرة، استبدال المسافات، وإزالة النقاط)
    let formattedName = cardName.toLowerCase().replace(/\./g, '').replace(/\s+/g, '-');

    // تحديد نوع الإطار المطلوب
    let suffix = "";
    if (isHero) suffix += "-hero";
    if (isEvo) suffix += "-ev1";

    // الرابط السري الدقيق من RoyaleAPI
    let baseUrl = "https://cdns3.royaleapi.com/cdn-cgi/image/q=100,w=150,format=auto/static/img/cards/v11-a8e42334/";

    return `${baseUrl}${formattedName}${suffix}.png`;
}

function getCardImageUrl(cardName) {
    if (!cardName) return "";
    let cleanName = cardName.toLowerCase().replace(/\./g, '').replace(/\s+/g, '-');
    return `https://cdn.royaleapi.com/static/img/cards/${cleanName}.png`;
}

function openTab(tabId) {
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    document.getElementById(tabId).classList.add('active');
    let activeBtn = document.querySelector(`.tab-btn[onclick*="${tabId}"]`);
    if (activeBtn) activeBtn.classList.add('active');
}

function filterCards(type, btnElement) {
    currentActiveFilter = type;
    if (btnElement) {
        document.querySelectorAll('.filter-btn').forEach(btn => btn.classList.remove('active'));
        btnElement.classList.add('active');
    }
    renderMainTable();
}

document.addEventListener("DOMContentLoaded", () => {
    loadTagHistory();
    document.getElementById("playerTag").addEventListener("keypress", function (event) {
        if (event.key === "Enter") { event.preventDefault(); startAnalysis(); }
    });
});

function loadTagHistory() {
    let history = JSON.parse(localStorage.getItem("cr_tag_history")) || [];
    let datalist = document.getElementById("tagHistory");
    if (datalist) {
        datalist.innerHTML = "";
        history.forEach(tag => {
            let option = document.createElement("option"); option.value = tag; datalist.appendChild(option);
        });
    }
    if (!document.getElementById("playerTag").value && history.length > 0) {
        document.getElementById("playerTag").value = history[0];
    }
}

function saveTagToHistory(tag) {
    if (!tag) return;
    let history = JSON.parse(localStorage.getItem("cr_tag_history")) || [];
    history = history.filter(t => t !== tag);
    history.unshift(tag);
    if (history.length > 10) history.pop();
    localStorage.setItem("cr_tag_history", JSON.stringify(history));
    loadTagHistory();
}

const ALLCARDS_CACHE_KEY = "cr_allcards_v3";
const ALLCARDS_OLD_CACHE_KEY = "cr_allcards_v2";
const ALLCARDS_TTL_MS = 12 * 60 * 60 * 1000; // 12 ساعة

async function fetchAllCards(options = {}) {
    const forceRefresh = Boolean(options.forceRefresh);

    // حذف الكاش الأبدي القديم تلقائياً على جميع الأجهزة
    try { localStorage.removeItem(ALLCARDS_OLD_CACHE_KEY); } catch (e) { }

    let cachedEntry = null;
    try {
        const raw = localStorage.getItem(ALLCARDS_CACHE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.data && (Array.isArray(parsed.data.items) || Array.isArray(parsed.data.supportItems))) {
                cachedEntry = parsed;
            }
        }
    } catch (e) {
        cachedEntry = null;
    }

    if (!forceRefresh && cachedEntry && (Date.now() - cachedEntry.fetchedAt) < ALLCARDS_TTL_MS) {
        return cachedEntry.data;
    }

    try {
        const res = await fetch(`${PROXY_BASE}/allcards?_t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`Failed to fetch allcards (${res.status})`);
        const data = await res.json();
        if (!Array.isArray(data.items) && !Array.isArray(data.supportItems)) {
            throw new Error("Invalid allcards response");
        }
        try {
            localStorage.setItem(ALLCARDS_CACHE_KEY, JSON.stringify({
                fetchedAt: Date.now(),
                data: data
            }));
        } catch (e) {
            console.warn("Could not save allcards cache:", e);
        }
        return data;
    } catch (e) {
        // احتياطي آمن لو تعثّر السيرفر لحظياً
        if (cachedEntry) {
            console.warn("Using stale allcards cache due to fetch error:", e);
            return cachedEntry.data;
        }
        throw e;
    }
}

// Progress bar HTML generator for tables
function getProgressBar(pct, colorHex) {
    let pctVal = Math.min(100, Math.max(0, pct * 100));
    return `<div class="table-progress-bg">
                <div class="table-progress-fill" style="width:${pctVal}%; background-color:${colorHex};"></div>
                <span class="table-progress-text">${pctVal.toFixed(1)}%</span>
            </div>`;
}

// ==========================================
// Best Proven Deck Helpers
// ==========================================
const BEST_DECK_WINDOW = 100;      // عدد آخر المعارك المدروسة
const BEST_DECK_MIN_MATCHES = 15;  // الحد الأدنى للمباريات لتأهّل التشكيلة

function normalizeBaseCardName(name) {
    if (!name) return "";
    return String(name).trim().replace(/^((?:evo|hero)\s+)+/i, "").trim();
}

function detectCardVariant(cardObj) {
    if (cardObj && cardObj.variant) return cardObj.variant;

    const rawName = String(cardObj?.name || "").trim();
    const rawIcon = String(cardObj?.icon || "");

    if (/^(?:hero\s+evo|evo\s+hero)\s+/i.test(rawName)) return "hero-evo";
    if (/^evo\s+/i.test(rawName)) return "evo";
    if (/^hero\s+/i.test(rawName)) return "hero";

    if (/-hero-ev1\.png/i.test(rawIcon) || /-ev1-hero\.png/i.test(rawIcon)) return "hero-evo";
    if (/-ev1\.png/i.test(rawIcon)) return "evo";
    if (/-hero\.png/i.test(rawIcon)) return "hero";

    return "base";
}

function extractBattleCard(c, baseOnly = false) {
    const baseName = normalizeBaseCardName(c.name);
    const urls = c.iconUrls || {};
    const evoLvl = c.evolutionLevel || 0;

    let variant = "base";
    let icon = urls.medium || getCardImageUrl(baseName);

    if (!baseOnly) {
        if (evoLvl === 2) {
            variant = "hero";
            icon = urls.heroMedium || getAdvancedCardImage(baseName, true, false);
        } else if (evoLvl === 1) {
            variant = "evo";
            icon = urls.evolutionMedium || getAdvancedCardImage(baseName, false, true);
        }
    }

    return { name: baseName, variant, icon };
}

function wilsonLowerBound(wins, n, z = 1.96) {
    if (n === 0) return 0;
    const p = wins / n;
    const z2 = z * z;
    const denom = 1 + z2 / n;
    const center = p + z2 / (2 * n);
    const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n);
    return (center - margin) / denom;
}

function zScoreVsHalf(wins, n) {
    if (n === 0) return 0;
    return (wins - (n - wins)) / Math.sqrt(n);
}

function formatBattleTime(rawTime) {
    if (!rawTime) return "Unknown";
    const m = String(rawTime).match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/);
    if (!m) return String(rawTime);
    const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
    return dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

// ==========================================
// Trackable Modes & Main Deck Manager
// ==========================================
window.mainDeckState = {
    pinned: null,
    mostPlayed: null,
    bestProven: null,
    apiCurrent: null,
    activeSource: "api",
    activeCardIds: [],
    activeTowerId: null
};

let modalDraftCardIds = [];
let modalDraftTowerId = null;
let modalSearchQuery = "";
let modalCardFilter = "all";

function isTrackableBattleType(type) {
    return type === "PvP" || type === "pathOfLegend" || type === "trail";
}

function isTrackableLiveBattle(battle) {
    if (!battle) return false;
    if (battle.type === "PvP" || battle.type === "pathOfLegend") return true;
    if (battle.type === "trail") {
        return battle.gameMode?.name === "Ladder" || battle.gameMode?.id === 72000006;
    }
    return false;
}

function escapeAttr(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function findCardByName(name) {
    const target = normalizeBaseCardName(name).toLowerCase();
    if (!target) return null;
    return globalResults.find(r => !r.isTower && normalizeBaseCardName(r.cleanName).toLowerCase() === target) || null;
}

function resolveCardsFromHistoryDeck(names) {
    if (!Array.isArray(names) || names.length !== 8) return null;
    const ids = [];
    const seen = new Set();
    for (const name of names) {
        const card = findCardByName(name);
        if (!card || seen.has(card.id)) return null;
        seen.add(card.id);
        ids.push(card.id);
    }
    return ids;
}

function getDeckObjectsByIds(cardIds, towerId = null) {
    const byId = new Map(globalResults.map(r => [r.id, r]));
    const mainCards = (Array.isArray(cardIds) ? cardIds : [])
        .map(id => byId.get(id))
        .filter(c => c && !c.isTower);
    const towerCard = towerId ? (byId.get(towerId) || null) : null;
    return {
        mainCards,
        towerCard: (towerCard && towerCard.isTower) ? towerCard : null
    };
}

async function fetchPinnedDeck(tag) {
    try {
        const res = await fetch(
            `${PROXY_BASE}/pinned_deck?tag=${encodeURIComponent(tag)}&_t=${Date.now()}`,
            { cache: "no-store" }
        );
        if (!res.ok) return null;
        const data = await res.json();
        if (Array.isArray(data.card_ids) && data.card_ids.length === 8) {
            return {
                cardIds: data.card_ids,
                towerId: data.tower_id || null,
                updatedAt: data.updated_at || null
            };
        }
        return null;
    } catch (e) {
        console.warn("Could not fetch pinned deck:", e);
        return null;
    }
}

async function savePinnedDeck(tag, cardIds, towerId) {
    const res = await fetch(`${PROXY_BASE}/pinned_deck`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            tag: tag,
            card_ids: cardIds,
            tower_id: towerId || null
        })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Server error (${res.status})`);
    return data;
}

async function deletePinnedDeck(tag) {
    const res = await fetch(`${PROXY_BASE}/pinned_deck/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: tag })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Server error (${res.status})`);
    return data;
}

function resolveAndRenderMainDeck(recalcAI = false) {
    const st = window.mainDeckState;
    let source = "api";
    let chosenCardIds = [];
    let chosenTowerId = null;
    let badgeText = "API CURRENT";
    let badgeStyle = "background:rgba(148,163,184,0.15); border:1px solid rgba(148,163,184,0.4); color:#cbd5e1;";

    if (st.pinned && Array.isArray(st.pinned.cardIds) && st.pinned.cardIds.length === 8) {
        const check = getDeckObjectsByIds(st.pinned.cardIds, st.pinned.towerId);
        if (check.mainCards.length === 8) {
            source = "pinned";
            chosenCardIds = st.pinned.cardIds;
            chosenTowerId = check.towerCard ? check.towerCard.id : null;
            badgeText = "PINNED";
            badgeStyle = "background:rgba(168,85,247,0.18); border:1px solid rgba(168,85,247,0.55); color:#d8b4fe;";
        }
    }

    if (chosenCardIds.length === 0 && st.mostPlayed && st.mostPlayed.cardIds.length === 8) {
        source = "mostPlayed";
        chosenCardIds = st.mostPlayed.cardIds;
        chosenTowerId = st.mostPlayed.towerId || null;
        badgeText = `MOST PLAYED (${st.mostPlayed.matches}/${st.mostPlayed.windowCount})`;
        badgeStyle = "background:rgba(34,197,94,0.15); border:1px solid rgba(34,197,94,0.5); color:#86efac;";
    }

    if (chosenCardIds.length === 0 && st.apiCurrent) {
        source = "api";
        chosenCardIds = st.apiCurrent.cardIds || [];
        chosenTowerId = st.apiCurrent.towerId || null;
    }

    st.activeSource = source;
    st.activeCardIds = [...chosenCardIds];
    st.activeTowerId = chosenTowerId;

    const { mainCards, towerCard } = getDeckObjectsByIds(chosenCardIds, chosenTowerId);
    const myDeckCards = towerCard ? [...mainCards, towerCard] : [...mainCards];

    const deckIDs = new Set(myDeckCards.map(c => c.id));
    window.lastDeckIDs = deckIDs;

    let deckGoldNeeded = 0;
    myDeckCards.forEach(c => deckGoldNeeded += c.rem);

    const deckDataEl = document.getElementById("deckData");
    if (deckDataEl) {
        let deckHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px; flex-wrap:wrap;">
                <span style="padding:3px 8px; border-radius:4px; font-size:10px; font-weight:800; letter-spacing:0.6px; ${badgeStyle}">
                    ${badgeText}
                </span>
                <button type="button" onclick="openDeckPinModal()" style="background:rgba(59,130,246,0.15); border:1px solid rgba(59,130,246,0.5); color:#93c5fd; padding:4px 10px; border-radius:5px; font-size:11px; font-weight:700; cursor:pointer;">
                    <i class="fa-solid fa-thumbtack"></i> Edit / Pin
                </button>
            </div>
            <table class="info-table">
                <tr><td>Gold to Max Deck</td><td style="text-align:right;" class="red-text">${deckGoldNeeded.toLocaleString()}</td><td style="text-align:right;"></td></tr>
            </table>
            <div style="margin-top:15px; display:flex; flex-wrap:wrap; gap:8px; justify-content:center;">`;

        mainCards.forEach(c => {
            const borderColor = c.actualLvl === MAX_LEVEL ? "var(--accent-purple)" : "var(--border-color)";
            const lvlText = c.status === "Not Owned" ? "Locked" : `Lvl ${c.actualLvl}`;
            const lvlColor = c.actualLvl === MAX_LEVEL
                ? "color: transparent; background: linear-gradient(90deg, #fbcfe8, #d946ef); -webkit-background-clip: text; background-clip: text; font-weight:800;"
                : "color: var(--text-main);";
            deckHTML += `<div style="border:1px solid ${borderColor}; padding:8px 5px; border-radius:8px; text-align:center; width:65px; background: rgba(0,0,0,0.2);">
                <img src="${c.imgUrl}" title="${escapeAttr(c.cleanName)}" style="width:35px; height:42px; object-fit:contain; filter: drop-shadow(0 2px 3px rgba(0,0,0,0.8));"><br>
                <span style="font-size:11px; font-weight:600; ${lvlColor}">${lvlText}</span>
            </div>`;
        });

        deckHTML += `</div>`;

        if (towerCard) {
            const borderColor = towerCard.actualLvl === MAX_LEVEL ? "var(--accent-purple)" : "var(--accent-red)";
            const lvlText = towerCard.status === "Not Owned" ? "Locked" : `Lvl ${towerCard.actualLvl}`;
            const lvlColor = towerCard.actualLvl === MAX_LEVEL
                ? "color: transparent; background: linear-gradient(90deg, #fbcfe8, #d946ef); -webkit-background-clip: text; background-clip: text; font-weight:800;"
                : "color: var(--text-main);";
            deckHTML += `<div style="margin-top:10px; display:flex; justify-content:center;">
                <div style="border:1px solid ${borderColor}; padding:6px 10px; border-radius:8px; text-align:center; background: rgba(0,0,0,0.25); display:flex; align-items:center; gap:8px;">
                    <img src="${towerCard.imgUrl}" title="${escapeAttr(towerCard.cleanName)}" style="width:28px; height:34px; object-fit:contain;">
                    <div style="text-align:left; line-height:1.2;">
                        <div style="font-size:9px; color:var(--text-muted); letter-spacing:0.6px; font-weight:700;">TOWER</div>
                        <div style="font-size:11px; font-weight:600; ${lvlColor}">${lvlText}</div>
                    </div>
                </div>
            </div>`;
        }

        deckDataEl.innerHTML = deckHTML;
    }

    // Deck Advisor (نفس المنطق الأصلي بدون أي تغيير)
    const deckAdvisorBox = document.getElementById("deckAdvisorData");
    if (deckAdvisorBox) {
        const isEpicSundayDeck = (new Date().getDay() === 0);
        const permittedDeckRarities = isEpicSundayDeck ? ["common", "rare", "epic"] : ["common", "rare"];

        const deckPriority = myDeckCards.filter(c =>
            c.actualLvl < MAX_LEVEL && permittedDeckRarities.includes(c.rarityKey) && c.pctToNext < 1
        ).sort((a, b) => {
            if (isEpicSundayDeck) {
                if (a.rarityKey === 'epic' && b.rarityKey !== 'epic') return -1;
                if (b.rarityKey === 'epic' && a.rarityKey !== 'epic') return 1;
            }
            if (a.actualLvl !== b.actualLvl) return a.actualLvl - b.actualLvl;
            return b.pctToNext - a.pctToNext;
        });

        deckAdvisorBox.className = isEpicSundayDeck ? "info-box epic-sunday-glow" : "info-box";
        const daTitleColor = isEpicSundayDeck ? 'var(--accent-purple)' : 'var(--accent-red)';
        let daHTML = `<h3 style="color:${daTitleColor};"><i class="fa-solid fa-crosshairs"></i> Deck Advisor <div class="tooltip-container"><i class="fa-solid fa-circle-info tooltip-icon"></i><span class="tooltip-text">Clan request priority. Respects Epic Sunday!</span></div></h3>`;
        if (isEpicSundayDeck) daHTML += `<div class="epic-badge"><i class="fa-solid fa-wand-magic-sparkles"></i> Epic Sunday: Prioritizing Epic Cards!</div>`;
        daHTML += `<table class="info-table"><tr><th style="text-align:left; color:var(--text-muted); font-size:10px;">CARD</th><th style="text-align:center; color:var(--text-muted); font-size:10px;">LVL</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">NEEDED</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">READY %</th></tr>`;
        for (let i = 0; i < 3; i++) {
            if (deckPriority[i]) {
                daHTML += `<tr><td class="card-cell" style="min-width:auto; gap:8px;"><img src="${deckPriority[i].imgUrl}" class="card-img" style="width:24px; height:28px;"> <span>${deckPriority[i].cleanName}</span></td>
                 <td style="text-align:center;">${deckPriority[i].actualLvl}</td>
                 <td style="text-align:right;" class="gold-text">${deckPriority[i].rem > 0 ? (deckPriority[i].rem / 1000).toFixed(0) + 'k' : 'Cards'}</td>
                 <td style="text-align:right; width:80px;">${getProgressBar(deckPriority[i].pctToNext, '#3b82f6')}</td></tr>`;
            } else {
                daHTML += `<tr><td style="color:var(--text-muted)">-</td><td style="text-align:center; color:var(--text-muted)">-</td><td style="text-align:right; color:var(--text-muted)">-</td><td style="text-align:right; color:var(--text-muted)">MAXED</td></tr>`;
            }
        }
        deckAdvisorBox.innerHTML = daHTML + `</table>`;
    }

    if (recalcAI) calculateHolisticAI();
}

// ==========================================
// Modal: Edit / Pin Main Deck (Synced to DB)
// ==========================================
function ensureDeckPinModal() {
    if (document.getElementById("deckPinModal")) return;

    const style = document.createElement("style");
    style.id = "deckPinModalStyles";
    style.textContent = `
        #deckPinModal { position:fixed; inset:0; background:rgba(0,0,0,0.78); z-index:9999; display:none; align-items:center; justify-content:center; padding:16px; }
        .dpm-card { background:#11131a; border:1px solid var(--border-color,#27272a); border-radius:12px; width:100%; max-width:680px; max-height:90vh; display:flex; flex-direction:column; overflow:hidden; box-shadow:0 20px 60px rgba(0,0,0,0.6); }
        .dpm-header { padding:14px 18px; border-bottom:1px solid var(--border-color,#27272a); display:flex; justify-content:space-between; align-items:center; }
        .dpm-body { padding:14px 18px; overflow-y:auto; flex:1; }
        .dpm-footer { padding:12px 18px; border-top:1px solid var(--border-color,#27272a); display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; background:rgba(0,0,0,0.25); }
        .dpm-btn { padding:6px 11px; border-radius:6px; font-size:11px; font-weight:700; cursor:pointer; border:1px solid #3f3f46; background:#1e2130; color:#e4e4e7; }
        .dpm-btn:disabled { opacity:0.4; cursor:not-allowed; }
        .dpm-btn.active { border-color:var(--accent-blue,#3b82f6); background:rgba(59,130,246,0.22); color:#93c5fd; }
        .dpm-btn-save { border-color:#22c55e; background:rgba(34,197,94,0.2); color:#86efac; padding:8px 16px; }
        .dpm-btn-danger { border-color:#ef4444; background:rgba(239,68,68,0.16); color:#fca5a5; padding:8px 12px; }
        .dpm-slots { display:grid; grid-template-columns:repeat(9, minmax(0,1fr)); gap:6px; margin-bottom:12px; }
        .dpm-slot { background:rgba(0,0,0,0.35); border:1px dashed #3f3f46; border-radius:7px; height:64px; display:flex; flex-direction:column; align-items:center; justify-content:center; cursor:pointer; position:relative; }
        .dpm-slot.filled { border-style:solid; border-color:var(--accent-purple,#a855f7); }
        .dpm-slot.tower { border-color:#ef4444; }
        .dpm-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(74px,1fr)); gap:7px; margin-top:10px; }
        .dpm-pick { background:rgba(0,0,0,0.28); border:1px solid #27272a; border-radius:7px; padding:6px 4px; text-align:center; cursor:pointer; transition:0.15s; }
        .dpm-pick.selected { border-color:#22c55e; background:rgba(34,197,94,0.15); }
        .dpm-pick.unowned { opacity:0.55; }
        @media (max-width:600px) { .dpm-slots { grid-template-columns:repeat(5, minmax(0,1fr)); } }
    `;
    document.head.appendChild(style);

    const modal = document.createElement("div");
    modal.id = "deckPinModal";
    modal.innerHTML = `
        <div class="dpm-card" role="dialog" aria-modal="true">
            <div class="dpm-header">
                <div>
                    <div style="color:#f4f4f5; font-size:14px; font-weight:800;">
                        <i class="fa-solid fa-thumbtack" style="color:var(--accent-purple,#a855f7);"></i>
                        Pin Main Deck <span id="dpmTagLabel" style="color:#71717a; font-size:12px;"></span>
                    </div>
                    <div style="color:#a1a1aa; font-size:11px; margin-top:2px;">
                        Saved on server (synced across devices) • Exactly 8 cards + optional tower
                    </div>
                </div>
                <button type="button" class="dpm-btn" onclick="closeDeckPinModal()">✕</button>
            </div>
            <div class="dpm-body">
                <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px; align-items:center;">
                    <span style="color:#71717a; font-size:11px; font-weight:700;">Quick fill:</span>
                    <button type="button" id="dpmQuickMostPlayed" class="dpm-btn" onclick="fillModalPreset('mostPlayed')">Most Played</button>
                    <button type="button" id="dpmQuickBestProven" class="dpm-btn" onclick="fillModalPreset('bestProven')">Best Proven</button>
                    <button type="button" id="dpmQuickApi" class="dpm-btn" onclick="fillModalPreset('api')">API Current</button>
                </div>

                <div style="display:flex; justify-content:space-between; align-items:center; font-size:11px; color:#a1a1aa; margin-bottom:6px;">
                    <span id="dpmCounter">Selected: 0 / 8</span>
                    <span id="dpmTowerCounter">Tower: Optional (None)</span>
                </div>
                <div id="dpmSlots" class="dpm-slots"></div>
                <div id="dpmMsg" style="font-size:11px; min-height:16px; margin-bottom:8px;"></div>

                <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                    <input id="dpmSearch" type="text" placeholder="Search card name..." oninput="handleDeckPinSearch(this.value)"
                        style="flex:1; min-width:160px; background:#090b10; border:1px solid #27272a; color:#f4f4f5; padding:7px 10px; border-radius:6px; font-size:12px;">
                    <button type="button" id="dpmFilterAll" class="dpm-btn active" onclick="setDeckPinFilter('all')">All</button>
                    <button type="button" id="dpmFilterCards" class="dpm-btn" onclick="setDeckPinFilter('cards')">Cards</button>
                    <button type="button" id="dpmFilterTowers" class="dpm-btn" onclick="setDeckPinFilter('towers')">Towers</button>
                </div>
                <div id="dpmGrid" class="dpm-grid"></div>
            </div>
            <div class="dpm-footer">
                <button type="button" id="dpmUnpinBtn" class="dpm-btn dpm-btn-danger" onclick="handleUnpinDeck()">
                    <i class="fa-solid fa-rotate-left"></i> Unpin / Auto
                </button>
                <div style="display:flex; gap:8px;">
                    <button type="button" class="dpm-btn" onclick="closeDeckPinModal()">Cancel</button>
                    <button type="button" id="dpmSaveBtn" class="dpm-btn dpm-btn-save" onclick="handleSavePinnedDeck()">
                        <i class="fa-solid fa-floppy-disk"></i> Save & Pin
                    </button>
                </div>
            </div>
        </div>
    `;
    modal.addEventListener("click", (e) => {
        if (e.target === modal) closeDeckPinModal();
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && modal.style.display === "flex") closeDeckPinModal();
    });
    document.body.appendChild(modal);
}

function setDpmMessage(text, color = "#a1a1aa") {
    const el = document.getElementById("dpmMsg");
    if (el) {
        el.style.color = color;
        el.textContent = text;
    }
}

function openDeckPinModal() {
    ensureDeckPinModal();
    const st = window.mainDeckState;
    const active = getDeckObjectsByIds(st.activeCardIds, st.activeTowerId);
    modalDraftCardIds = [...new Set(active.mainCards.map(c => c.id))].slice(0, 8);
    modalDraftTowerId = active.towerCard ? active.towerCard.id : null;
    modalSearchQuery = "";
    modalCardFilter = "all";

    document.getElementById("dpmTagLabel").textContent = window.currentPlayerTag ? `(#${window.currentPlayerTag})` : "";
    document.getElementById("dpmSearch").value = "";
    document.getElementById("dpmQuickMostPlayed").disabled = !st.mostPlayed;
    document.getElementById("dpmQuickBestProven").disabled = !st.bestProven;
    document.getElementById("dpmQuickApi").disabled = !st.apiCurrent || getDeckObjectsByIds(st.apiCurrent.cardIds).mainCards.length === 0;

    const unpinBtn = document.getElementById("dpmUnpinBtn");
    unpinBtn.style.display = st.pinned ? "inline-flex" : "none";
    unpinBtn.disabled = false;

    setDeckPinFilter("all");
    setDpmMessage("");
    document.getElementById("deckPinModal").style.display = "flex";
}

function closeDeckPinModal() {
    const modal = document.getElementById("deckPinModal");
    if (modal) modal.style.display = "none";
}

function setDeckPinFilter(filter) {
    modalCardFilter = filter;
    ["All", "Cards", "Towers"].forEach(label => {
        const btn = document.getElementById(`dpmFilter${label}`);
        if (btn) btn.classList.toggle("active", label.toLowerCase() === filter);
    });
    renderDeckPinSlotsAndGrid();
}

function handleDeckPinSearch(val) {
    modalSearchQuery = String(val || "").trim().toLowerCase();
    renderDeckPinSlotsAndGrid();
}

function fillModalPreset(type) {
    const preset = window.mainDeckState[type === "api" ? "apiCurrent" : type];
    if (!preset) return;
    const valid = getDeckObjectsByIds(preset.cardIds, preset.towerId);
    modalDraftCardIds = [...new Set(valid.mainCards.map(c => c.id))].slice(0, 8);
    modalDraftTowerId = type === "api" ? (valid.towerCard ? valid.towerCard.id : null) : null;
    setDpmMessage(type === "api" ? "Loaded API Current deck." : "Loaded preset (tower optional).", "#93c5fd");
    renderDeckPinSlotsAndGrid();
}

function toggleModalCard(cardId) {
    const card = globalResults.find(r => r.id === cardId);
    if (!card) return;

    if (card.isTower) {
        modalDraftTowerId = (modalDraftTowerId === card.id) ? null : card.id;
        setDpmMessage("");
    } else {
        const idx = modalDraftCardIds.indexOf(card.id);
        if (idx >= 0) {
            modalDraftCardIds.splice(idx, 1);
            setDpmMessage("");
        } else if (modalDraftCardIds.length >= 8) {
            setDpmMessage("Already selected 8 cards — click one above to remove it.", "#facc15");
            return;
        } else {
            modalDraftCardIds.push(card.id);
            setDpmMessage("");
        }
    }
    renderDeckPinSlotsAndGrid();
}

function renderDeckPinSlotsAndGrid() {
    const { mainCards, towerCard } = getDeckObjectsByIds(modalDraftCardIds, modalDraftTowerId);

    document.getElementById("dpmCounter").textContent = `Selected: ${mainCards.length} / 8`;
    document.getElementById("dpmTowerCounter").textContent = towerCard ? `Tower: ${towerCard.cleanName}` : "Tower: Optional (None)";
    document.getElementById("dpmSaveBtn").disabled = (mainCards.length !== 8);

    let slotsHTML = "";
    for (let i = 0; i < 8; i++) {
        const c = mainCards[i];
        if (c) {
            slotsHTML += `<div class="dpm-slot filled" title="Click to remove ${escapeAttr(c.cleanName)}" onclick="toggleModalCard(${c.id})">
                <img src="${c.imgUrl}" style="width:36px; height:42px; object-fit:contain;">
                <span style="font-size:8px; color:#a1a1aa;">✕</span>
            </div>`;
        } else {
            slotsHTML += `<div class="dpm-slot"><span style="font-size:10px; color:#52525b;">${i + 1}</span></div>`;
        }
    }
    if (towerCard) {
        slotsHTML += `<div class="dpm-slot filled tower" title="Click to remove ${escapeAttr(towerCard.cleanName)}" onclick="toggleModalCard(${towerCard.id})">
            <img src="${towerCard.imgUrl}" style="width:34px; height:40px; object-fit:contain;">
            <span style="font-size:7.5px; color:#fca5a5;">TOWER</span>
        </div>`;
    } else {
        slotsHTML += `<div class="dpm-slot"><span style="font-size:8px; color:#52525b; text-align:center;">TOWER<br>(opt)</span></div>`;
    }
    document.getElementById("dpmSlots").innerHTML = slotsHTML;

    const selectedSet = new Set(modalDraftCardIds);
    const list = globalResults
        .filter(r => {
            if (modalCardFilter === "cards" && r.isTower) return false;
            if (modalCardFilter === "towers" && !r.isTower) return false;
            if (modalSearchQuery && !r.cleanName.toLowerCase().includes(modalSearchQuery)) return false;
            return true;
        })
        .sort((a, b) => {
            if (a.isTower !== b.isTower) return a.isTower - b.isTower;
            if (RARITY_RANK[a.rarityKey] !== RARITY_RANK[b.rarityKey]) return RARITY_RANK[a.rarityKey] - RARITY_RANK[b.rarityKey];
            return a.cleanName.localeCompare(b.cleanName);
        });

    document.getElementById("dpmGrid").innerHTML = list.map(r => {
        const isSelected = r.isTower ? (modalDraftTowerId === r.id) : selectedSet.has(r.id);
        const cls = `dpm-pick${isSelected ? " selected" : ""}${r.status === "Not Owned" ? " unowned" : ""}`;
        const tagText = r.isTower ? "TOWER" : (r.status === "Not Owned" ? "Locked" : `Lvl ${r.actualLvl}`);
        return `<div class="${cls}" title="${escapeAttr(r.cleanName)}" onclick="toggleModalCard(${r.id})">
            <img src="${r.imgUrl}" style="width:34px; height:40px; object-fit:contain;">
            <div style="font-size:9px; color:#e4e4e7; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeAttr(r.cleanName)}</div>
            <div style="font-size:8.5px; color:#71717a;">${tagText}</div>
        </div>`;
    }).join("");
}

async function handleSavePinnedDeck() {
    const tag = window.currentPlayerTag;
    if (!tag || modalDraftCardIds.length !== 8) {
        setDpmMessage("Please select exactly 8 cards.", "#ef4444");
        return;
    }

    const saveBtn = document.getElementById("dpmSaveBtn");
    const unpinBtn = document.getElementById("dpmUnpinBtn");
    saveBtn.disabled = true;
    unpinBtn.disabled = true;
    setDpmMessage("Saving to server...", "#93c5fd");

    try {
        const saved = await savePinnedDeck(tag, modalDraftCardIds, modalDraftTowerId);
        window.mainDeckState.pinned = {
            cardIds: saved.card_ids || [...modalDraftCardIds],
            towerId: saved.tower_id || null,
            updatedAt: saved.updated_at || null
        };
        resolveAndRenderMainDeck(true);
        closeDeckPinModal();
    } catch (e) {
        setDpmMessage(`Save failed: ${e.message}`, "#ef4444");
        saveBtn.disabled = (modalDraftCardIds.length !== 8);
        unpinBtn.disabled = false;
    }
}

async function handleUnpinDeck() {
    const tag = window.currentPlayerTag;
    if (!tag) return;

    const saveBtn = document.getElementById("dpmSaveBtn");
    const unpinBtn = document.getElementById("dpmUnpinBtn");
    saveBtn.disabled = true;
    unpinBtn.disabled = true;
    setDpmMessage("Resetting to auto...", "#93c5fd");

    try {
        await deletePinnedDeck(tag);
        window.mainDeckState.pinned = null;
        resolveAndRenderMainDeck(true);
        closeDeckPinModal();
    } catch (e) {
        setDpmMessage(`Reset failed: ${e.message}`, "#ef4444");
        saveBtn.disabled = (modalDraftCardIds.length !== 8);
        unpinBtn.disabled = false;
    }
}

async function startAnalysis() {
    await loadMasterDictionary(true);
    let rawTag = document.getElementById("playerTag").value.trim().toUpperCase();
    let tag = rawTag.startsWith("#") ? rawTag.substring(1) : rawTag;
    let statusMsg = document.getElementById("statusMessage");
    let dash = document.getElementById("dashboard");

    if (!tag) { statusMsg.innerText = "Please enter a valid Player Tag!"; return; }

    saveTagToHistory(tag);
    statusMsg.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i> Connecting to Supercell Servers...`;
    statusMsg.style.color = "var(--accent-blue)";
    dash.classList.remove("hidden");
    dash.style.opacity = "0.5";

    try {
        let pRes = await fetch(`${PROXY_BASE}/player?tag=${tag}&_t=${new Date().getTime()}`, { cache: "no-store" });
        if (!pRes.ok) throw new Error(`Player not found or Server error (${pRes.status})`);
        let pData = await pRes.json();
        console.log("Raw Player Cards:", pData.cards);

        statusMsg.innerHTML = `<i class="fa-solid fa-microchip fa-spin"></i> Processing Game Data...`;
        let gCardsRaw = await fetchAllCards();

        // دمج البطاقات والأبراج من الـ API مباشرة
        let gCards = [...(gCardsRaw.items || []), ...(gCardsRaw.supportItems || [])];
        let pCards = [...(pData.cards || []), ...(pData.supportCards || [])];

        // Self-Healing: إذا ظهر أي ID بطاقة غير موجود في الكاش، يحدّث قائمة البطاقات فوراً
        const cachedCardIds = new Set(gCards.map(c => c.id));
        const seenPlayerCardIds = [
            ...pCards.map(c => c.id),
            ...(pData.currentDeck || []).map(c => c.id),
            ...(pData.currentDeckSupportCards || []).map(c => c.id)
        ];
        if (seenPlayerCardIds.some(id => id !== undefined && id !== null && !cachedCardIds.has(id))) {
            console.warn("🔄 New card ID detected — refreshing /allcards cache...");
            gCardsRaw = await fetchAllCards({ forceRefresh: true });
            gCards = [...(gCardsRaw.items || []), ...(gCardsRaw.supportItems || [])];
        }

        const pMap = {};
        pCards.forEach(c => pMap[c.id] = c);

        let minAccountLevel = MAX_LEVEL;
        let spent = 0, rem = 0, maxedCount = 0, cardCollTotal = 0, cardReqTotal = 0;
        let missingByRarity = { "common": 0, "rare": 0, "epic": 0, "legendary": 0, "champion": 0 };
        let rarityStats = { "common": { gs: 0, gr: 0, cs: 0, ct: 0 }, "rare": { gs: 0, gr: 0, cs: 0, ct: 0 }, "epic": { gs: 0, gr: 0, cs: 0, ct: 0 }, "legendary": { gs: 0, gr: 0, cs: 0, ct: 0 }, "champion": { gs: 0, gr: 0, cs: 0, ct: 0 } };
        let towerS = 0, towerR = 0, towerPctSum = 0, towerCount = 0;
        let levelCounts = Array(17).fill(0);

        // حساب الستار بوينت المصروفة
        let starPointsSpent = 0;
        pCards.forEach(c => {
            if (c.starLevel) {
                if (c.starLevel >= 1) starPointsSpent += 10000;
                if (c.starLevel >= 2) starPointsSpent += 15000;
                if (c.starLevel >= 3) starPointsSpent += 20000;
            }
        });

        globalResults = gCards.map(gCard => {
            const pCard = pMap[gCard.id];
            const isOwned = !!pCard;
            const rarity = gCard.rarity ? gCard.rarity.toLowerCase() : "common";
            const currentLvl = isOwned ? ((pCard.level || 0) + (START_LVL[rarity] - 1)) : 0;
            if (isOwned && currentLvl > 0 && currentLvl < minAccountLevel) minAccountLevel = currentLvl;
            if (isOwned && currentLvl > 0 && currentLvl <= 16) levelCounts[currentLvl]++;

            // --- استخراج الصور الرسمية وحالة الـ Hero/Evo من الـ API ---
            // إذا لم يوفر الـ API الصورة، نستخدم الدالة القديمة كاحتياط
            const imgUrl = gCard.iconUrls ? gCard.iconUrls.medium : getCardImageUrl(gCard.name);
            // استخراج حالة الـ Hero/Evo من الـ API
            const isEvo = (gCard.iconUrls && gCard.iconUrls.evolutionMedium) ? true : false;
            const isHero = (gCard.iconUrls && gCard.iconUrls.heroMedium) ? true : false;
            const evoLevel = isOwned ? (pCard.evolutionLevel || 0) : 0;
            // -------------------------------------------------------------

            let goldSpent = 0, goldNeeded = 0, cardsInvested = 0, cardsTotalReq = 0, missingPerLevel = Array(MAX_LEVEL + 1).fill(0), tempStock = isOwned ? (pCard.count || 0) : 0;

            for (let l = START_LVL[rarity] + 1; l <= MAX_LEVEL; l++) {
                let cReq = CARD_LADDER[rarity] ? CARD_LADDER[rarity][l] || 0 : 0;
                cardsTotalReq += cReq;
                if (isOwned && l <= currentLvl) { goldSpent += GOLD_LADDER[l] || 0; cardsInvested += cReq; }
            }

            let cardsCollected = cardsInvested + tempStock;
            if (cardsCollected > cardsTotalReq) cardsCollected = cardsTotalReq;

            let possibleUpgradesCount = 0;
            const startCalc = isOwned ? currentLvl : (START_LVL[rarity] - 1);
            for (let targetLvl = startCalc + 1; targetLvl <= MAX_LEVEL; targetLvl++) {
                if (targetLvl > START_LVL[rarity]) goldNeeded += GOLD_LADDER[targetLvl] || 0;
                let req = CARD_LADDER[rarity] ? CARD_LADDER[rarity][targetLvl] || 0 : 0;
                if (tempStock >= req && req > 0) {
                    tempStock -= req;
                    possibleUpgradesCount++;
                } else {
                    missingPerLevel[targetLvl] = req - tempStock;
                    tempStock = 0;
                }
            }

            const isTower = String(gCard.id).startsWith("15");
            let pctToMax = (cardsTotalReq > 0) ? (cardsCollected / cardsTotalReq) : 1;
            let pctToNext = 0;
            if (currentLvl < MAX_LEVEL) {
                let nextReq = CARD_LADDER[rarity][currentLvl + 1] || 0;
                if (nextReq > 0) { pctToNext = Math.min(1, (isOwned ? (pCard.count || 0) : 0) / nextReq); }
            }

            spent += goldSpent; rem += goldNeeded; cardCollTotal += cardsCollected; cardReqTotal += cardsTotalReq;
            if (currentLvl === MAX_LEVEL) maxedCount++;
            let missingCards = cardsTotalReq - cardsCollected;
            if (missingCards > 0 && missingByRarity[rarity] !== undefined) missingByRarity[rarity] += missingCards;

            if (isTower) { towerS += goldSpent; towerR += goldNeeded; towerPctSum += pctToMax; towerCount++; }
            if (rarityStats[rarity]) { rarityStats[rarity].gs += goldSpent; rarityStats[rarity].gr += goldNeeded; rarityStats[rarity].cs += cardsCollected; rarityStats[rarity].ct += cardsTotalReq; }

            // تم تحديث الـ return لتشمل الصورة الرسمية والبيانات المخفية الجديدة
            return {
                id: gCard.id,
                cleanName: gCard.name || "Unknown",
                imgUrl: imgUrl,
                rarity: rarity,
                rarityKey: rarity,
                actualLvl: currentLvl,
                status: isOwned ? currentLvl : "Not Owned",
                stock: isOwned ? (pCard.count || 0) : 0,
                spent: goldSpent,
                rem: goldNeeded,
                missingLevels: missingPerLevel,
                isTower: isTower,
                pctToMax: pctToMax,
                pctToNext: pctToNext,
                // الإضافات الخاصة بالتطور والأبطال
                isEvo: isEvo,
                isHero: isHero,
                evoLevel: evoLevel,
                possibleUpgrades: possibleUpgradesCount
            };
        });

        globalMinLevel = minAccountLevel;
        window.globalRarityStats = rarityStats; // 🔥 تمرير بيانات الاقتصاد الكلي للخوارزمية
        const totalGold = spent + rem;
        const unownedCount = globalResults.filter(r => r.status === "Not Owned").length;

        document.getElementById("playerGreeting").innerHTML = `<i class="fa-solid fa-user-astronaut" style="color: var(--accent-blue);"></i> WELCOME, <span style="color:var(--text-main);">${pData.name}</span>`;

        let daysPlayedRaw = 0;
        if (pData && pData.badges) { const badge = pData.badges.find(b => b.name === "YearsPlayed"); if (badge) daysPlayedRaw = badge.progress; }
        const today = new Date(); const creationDate = new Date(today.getTime() - (daysPlayedRaw * 24 * 60 * 60 * 1000));
        let years = today.getFullYear() - creationDate.getFullYear(); let months = today.getMonth() - creationDate.getMonth(); let days = today.getDate() - creationDate.getDate();
        if (days < 0) { months--; const prevMonthDate = new Date(today.getFullYear(), today.getMonth(), 0); days += prevMonthDate.getDate(); }
        if (months < 0) { years--; months += 12; }

        // قراءة بيانات النظام الجديد من الـ API
        let collLevel = pData.collectionLevel || 0;
        let kingTower = pData.kingTowerLevel || 1;

        // ديناميكية المكافآت: كل 10 مستويات (تحت 1500) وكل 5 مستويات (فوق 1500)
        let milestoneStep = collLevel >= 1500 ? 5 : 10;
        let nextCollMilestone = (Math.floor(collLevel / milestoneStep) + 1) * milestoneStep;
        let collPct = collLevel === 0 ? 0 : ((collLevel % milestoneStep) / milestoneStep) * 100;

        let ownedCards = globalResults.filter(r => r.status !== "Not Owned" && r.actualLvl < MAX_LEVEL);
        let lowestLvl = MAX_LEVEL;
        ownedCards.forEach(c => { if (c.actualLvl < lowestLvl) lowestLvl = c.actualLvl; });
        let countLowest = ownedCards.filter(c => c.actualLvl === lowestLvl).length;
        let targetLvlForLowest = lowestLvl + 1;
        let totalGoldCostForMass = (GOLD_LADDER[targetLvlForLowest] || 0) * countLowest;

        // البحث عن أرخص الترقيات لرفع مستوى المجموعة بسرعة (الأولوية للذهب الآن وليس الـ XP)
        let readyCards = ownedCards.filter(c => {
            let nextReq = CARD_LADDER[c.rarityKey][c.actualLvl + 1];
            return nextReq > 0 && c.stock >= nextReq;
        });
        readyCards.forEach(c => { c.nextGold = GOLD_LADDER[c.actualLvl + 1] || 0; });
        readyCards.sort((a, b) => a.nextGold - b.nextGold);

        let instantGold = 0, instantNames = [];
        for (let c of readyCards) {
            if (instantNames.length >= 3) break;
            instantGold += c.nextGold;
            instantNames.push(`${c.cleanName}(${c.actualLvl + 1})`);
        }
        let instantPlanStr = instantNames.length > 0 ? `Cheapest: ${instantNames.join(", ")} (${(instantGold / 1000).toFixed(1)}k Gold)` : "No ready cards.";
        let ladderPlanStr = `Mass upgrade Lvl ${lowestLvl} gives +${countLowest} Collection Levels.`;

        let wins = pData.wins || 0;
        let losses = pData.losses || 0;
        let draws = Math.max(0, (pData.battleCount || 0) - wins - losses);

        let spAmount = pData.starPoints || 0;
        let isSpMax = spAmount === 5000000;
        let spDisplay = spAmount.toLocaleString() + (isSpMax ? ` <span class="star-max-badge">MAX <i class="fa-solid fa-check"></i></span>` : '');

        // تحديث شريط التقدم ليصبح Collection Level
        document.getElementById("legacyData").innerHTML = `
        <h3 style="color:var(--text-muted);"><i class="fa-solid fa-id-card"></i> Account Profile</h3>
        <div class="cr-xp-wrapper">
            <div class="cr-xp-fill" style="width: ${collPct}%; background: linear-gradient(90deg, #3b82f6, #8b5cf6);"></div>
            <div class="cr-xp-text" style="z-index: 2;">${collLevel.toLocaleString()} / ${nextCollMilestone.toLocaleString()}</div>
            <div class="cr-xp-level" style="background: var(--accent-purple); color: #fff;"><span>${kingTower}</span></div>
        </div>
        <div style="text-align:center; font-size:11px; color:var(--text-muted); margin-top:5px; letter-spacing:1px; font-weight:bold;">
            COLLECTION LEVEL (NEXT REWARD IN ${nextCollMilestone - collLevel})
        </div>
        <div style="display: flex; justify-content: space-around; text-align: center; margin-top: 15px; background: rgba(0,0,0,0.2); border-radius:8px; padding:15px 5px;">
            <div><span style="font-size:20px; font-weight:700; color:var(--text-main);">${years}</span><br><span style="font-size:9px; color:var(--text-muted); letter-spacing:1px;">YEARS</span></div>
            <div><span style="font-size:20px; font-weight:700; color:var(--text-main);">${String(months).padStart(2, '0')}</span><br><span style="font-size:9px; color:var(--text-muted); letter-spacing:1px;">MONTHS</span></div>
            <div><span style="font-size:20px; font-weight:700; color:var(--text-main);">${String(days).padStart(2, '0')}</span><br><span style="font-size:9px; color:var(--text-muted); letter-spacing:1px;">DAYS</span></div>
        </div>`;

        document.getElementById("financialBox").innerHTML = `<h3><i class="fa-solid fa-coins" style="color:var(--accent-gold)"></i> Financial Status</h3>
        <table class="info-table"><tr><td>Invested</td><td style="text-align:right;" class="green-text">${spent.toLocaleString()}</td><td style="text-align:right;">${(spent / totalGold * 100).toFixed(1)}%</td></tr>
        <tr><td>Remaining</td><td style="text-align:right;" class="red-text">${rem.toLocaleString()}</td><td style="text-align:right;">${(rem / totalGold * 100).toFixed(1)}%</td></tr>
        <tr style="border-top: 1px solid var(--border-color);"><td><strong style="color:var(--text-main);">TOTAL</strong></td><td style="text-align:right;" class="gold-text">${totalGold.toLocaleString()}</td><td style="text-align:right;">100%</td></tr></table>`;

        document.getElementById("collectionBox").innerHTML = `<h3><i class="fa-solid fa-layer-group" style="color:var(--accent-blue)"></i> Card Collection</h3>
        <table class="info-table"><tr><td>Collected</td><td style="text-align:right;" class="green-text">${cardCollTotal.toLocaleString()}</td><td style="text-align:right;">${(cardCollTotal / cardReqTotal * 100).toFixed(1)}%</td></tr>
        <tr><td>Missing</td><td style="text-align:right;" class="red-text">${(cardReqTotal - cardCollTotal).toLocaleString()}</td><td style="text-align:right;">${((cardReqTotal - cardCollTotal) / cardReqTotal * 100).toFixed(1)}%</td></tr>
        <tr style="border-top: 1px solid var(--border-color);"><td><strong style="color:var(--text-main);">TOTAL</strong></td><td style="text-align:right; color:var(--text-main); font-weight:bold;">${cardReqTotal.toLocaleString()}</td><td style="text-align:right;">100%</td></tr></table>`;

        let totalPendingUpgrades = globalResults.reduce((sum, r) => sum + (r.possibleUpgrades || 0), 0);

        document.getElementById("playerBox").innerHTML = `<h3><i class="fa-solid fa-chart-simple" style="color:var(--accent-purple)"></i> Player Stats</h3>
        <table class="info-table">
        <tr><td>Star Points</td><td style="text-align:right;" class="gold-text">${spDisplay}</td></tr>
        <tr><td>Maxed Cards</td><td style="text-align:right;" class="green-text">${maxedCount} / ${globalResults.length}</td></tr>
        <tr><td>Unowned</td><td style="text-align:right;" class="red-text">${unownedCount}</td></tr>
        </table>`;

        // ==========================================
        // 🔥 محرك محفظة الإنجاز الشاملة (Progression Matrix) 🔥
        // ==========================================
        let totalGameUpgrades = 0;
        let completedGameUpgrades = 0;
        let readyRarity = { common: 0, rare: 0, epic: 0, legendary: 0, champion: 0 };

        // 1. حساب إجمالي الترقيات في اللعبة وما تم إنجازه
        globalResults.forEach(r => {
            let possibleForThisCard = MAX_LEVEL - START_LVL[r.rarityKey];
            totalGameUpgrades += possibleForThisCard;
            if (r.status !== "Not Owned") {
                completedGameUpgrades += (r.actualLvl - START_LVL[r.rarityKey]);
            }
        });

        // 2. فرز الترقيات الجاهزة حسب الندرة
        readyCards.forEach(c => readyRarity[c.rarityKey]++);

        // 3. حساب النسبة المئوية لختم اللعبة
        let gameProgressPct = (completedGameUpgrades / totalGameUpgrades) * 100;

        // 4. استخراج البطاقات المفقودة (القائمة السوداء)
        let missingHtml = "";
        let unownedCardsArr = globalResults.filter(c => c.status === "Not Owned");
        if (unownedCardsArr.length > 0) {
            missingHtml = unownedCardsArr.map(c => `<img src="${c.imgUrl}" style="width:35px; height:42px; object-fit:contain; margin-right:5px; margin-bottom:5px; border-radius:4px; filter: grayscale(100%) opacity(0.6); border: 1px solid var(--accent-red);" title="${c.cleanName}">`).join("");
        } else {
            missingHtml = `<span style="color:var(--accent-green); font-size:12px; font-weight:bold;"><i class="fa-solid fa-check-double"></i> All Cards Unlocked!</span>`;
        }

        // 5. بناء واجهة الصندوق
        let progressionHTML = `
        <h3 style="color:var(--accent-blue); margin-bottom: 20px; font-size: 1.1rem;"><i class="fa-solid fa-trophy"></i> Master Progression Portfolio</h3>
        
        <div style="margin-bottom: 25px; background: rgba(0,0,0,0.2); padding: 15px; border-radius: 8px;">
            <div style="display:flex; justify-content:space-between; margin-bottom:8px; font-size:13px; color:var(--text-main);">
                <span><i class="fa-solid fa-bars-progress"></i> Game Completion (Total Upgrades)</span>
                <span class="gold-text" style="font-weight:900; font-size:14px;">${completedGameUpgrades.toLocaleString()} / ${totalGameUpgrades.toLocaleString()} (${gameProgressPct.toFixed(1)}%)</span>
            </div>
            <div class="table-progress-bg" style="height: 14px; background: rgba(255,255,255,0.05);">
                <div class="table-progress-fill" style="width:${gameProgressPct}%; background: linear-gradient(90deg, #3b82f6, #8b5cf6, #d946ef);"></div>
            </div>
        </div>

        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; border-top: 1px solid var(--border-color); padding-top: 20px;">
            
            <!-- قسم تفصيل الترقيات الجاهزة -->
            <div style="border-right: 1px solid var(--border-color); padding-right: 15px;">
                <h4 style="color:var(--text-muted); font-size:11px; margin-bottom:12px; letter-spacing:1px;"><i class="fa-solid fa-bolt" style="color:var(--accent-gold);"></i> READY UPGRADES (${readyCards.length})</h4>
                <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:8px; padding-bottom:4px; border-bottom:1px dashed rgba(255,255,255,0.05);"><span>Common</span> <span style="color:#bdc3c7; font-weight:800;">${readyRarity.common}</span></div>
                <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:8px; padding-bottom:4px; border-bottom:1px dashed rgba(255,255,255,0.05);"><span>Rare</span> <span style="color:#e67e22; font-weight:800;">${readyRarity.rare}</span></div>
                <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:8px; padding-bottom:4px; border-bottom:1px dashed rgba(255,255,255,0.05);"><span>Epic</span> <span style="color:#9b59b6; font-weight:800;">${readyRarity.epic}</span></div>
                <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:8px; padding-bottom:4px; border-bottom:1px dashed rgba(255,255,255,0.05);"><span>Legendary</span> <span style="color:#00cec9; font-weight:800;">${readyRarity.legendary}</span></div>
                <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:4px;"><span>Champion</span> <span style="color:var(--accent-gold); font-weight:800;">${readyRarity.champion}</span></div>
            </div>

            <!-- قسم القائمة السوداء والفجوات -->
            <div>
                <h4 style="color:var(--text-muted); font-size:11px; margin-bottom:12px; letter-spacing:1px;"><i class="fa-solid fa-lock" style="color:var(--text-muted);"></i> MISSING CARDS</h4>
                <div style="display:flex; flex-wrap:wrap; margin-bottom: 20px;">
                    ${missingHtml}
                </div>
                
                <h4 style="color:var(--text-muted); font-size:11px; margin-bottom:10px; letter-spacing:1px;"><i class="fa-solid fa-triangle-exclamation" style="color:var(--accent-red);"></i> DEEP GAPS (Lvl ${lowestLvl})</h4>
                <div style="font-size:12px; color:var(--text-main); line-height:1.6;">
                    You have <span style="color:var(--accent-red); font-weight:bold;">${countLowest}</span> cards stuck at the absolute minimum level (${lowestLvl}).<br>
                    Closing this gap is your primary priority to balance Clan Wars matchmaking.
                </div>
            </div>
        </div>
        `;
        document.getElementById("progressionMatrix").innerHTML = progressionHTML;
        // ==========================================

        let bdHTML = `<h3><i class="fa-solid fa-chart-pie"></i> Rarity Breakdown</h3>
        <table class="info-table"><tr><th style="text-align:left; color:var(--text-muted); font-size:10px;">RARITY</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">INV GOLD</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">REM GOLD</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">CARDS</th></tr>`;
        const addRow = (label, obj) => { bdHTML += `<tr><td style="color:var(--text-main);">${label}</td><td style="text-align:right;">${obj.gs.toLocaleString()}</td><td style="text-align:right;">${obj.gr.toLocaleString()}</td><td style="text-align:right;">${(obj.cs / obj.ct * 100).toFixed(1)}%</td></tr>`; };
        addRow("Common", rarityStats.common); addRow("Rare", rarityStats.rare); addRow("Epic", rarityStats.epic); addRow("Legendary", rarityStats.legendary); addRow("Champion", rarityStats.champion);
        let towerCardsPct = towerCount > 0 ? ((towerPctSum / towerCount) * 100).toFixed(1) : "0.0";
        bdHTML += `<tr style="border-top: 1px solid var(--border-color);"><td style="color:var(--accent-red); font-weight:bold;">Towers</td><td style="text-align:right; font-weight:bold;">${towerS.toLocaleString()}</td><td style="text-align:right; font-weight:bold;">${towerR.toLocaleString()}</td><td style="text-align:right; font-weight:bold;">${towerCardsPct}%</td></tr></table>`; document.getElementById("breakdownData").innerHTML = bdHTML;

        document.getElementById("strategyData").innerHTML = `<table class="info-table">
        <tr><td>Lowest Level</td><td style="text-align:right;" class="gold-text">${lowestLvl}</td><td style="text-align:right;">(x${countLowest})</td></tr>
        <tr><td>Total Cost</td><td style="text-align:right;" class="red-text">-${totalGoldCostForMass.toLocaleString()}</td><td style="text-align:right;"></td></tr>
        <tr style="border-top: 1px solid var(--border-color);"><td>Coll. Lvl Gain</td><td style="text-align:right;" class="green-text">+${countLowest}</td><td style="text-align:right;"></td></tr></table>`;

        document.getElementById("ladderPlanText").innerText = ladderPlanStr;
        document.getElementById("instantPlanText").innerText = instantPlanStr;

        let upgradable = globalResults.filter(r => r.actualLvl < MAX_LEVEL && r.status !== "Not Owned");
        upgradable.sort((a, b) => b.pctToNext - a.pctToNext);
        let upHTML = `
            <h3 style="color:var(--accent-green);"><i class="fa-solid fa-arrow-trend-up"></i> Top Upgrades 
                <div class="tooltip-container"><i class="fa-solid fa-circle-info tooltip-icon"></i><span class="tooltip-text">Closest cards to having enough copies for next level.</span></div>
            </h3>
            <table class="info-table"><tr><th style="text-align:left; color:var(--text-muted); font-size:10px;">CARD</th><th style="text-align:center; color:var(--text-muted); font-size:10px;">LVL</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">PROG</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">COST</th></tr>`;
        for (let i = 0; i < 3; i++) {
            if (upgradable[i]) {
                let next = upgradable[i].actualLvl + 1;
                upHTML += `<tr><td class="card-cell" style="min-width:auto; gap:8px;"><img src="${upgradable[i].imgUrl}" class="card-img" style="width:24px; height:28px;" onerror="this.style.display='none'"> <span>${upgradable[i].cleanName}</span></td><td style="text-align:center;">${next}</td><td style="text-align:right;">${getProgressBar(upgradable[i].pctToNext, '#22c55e')}</td><td style="text-align:right;" class="gold-text">${(GOLD_LADDER[next] / 1000).toFixed(0)}k</td></tr>`;
            } else { upHTML += `<tr><td>-</td><td style="text-align:center;">-</td><td style="text-align:right;">-</td><td style="text-align:right;">-</td></tr>`; }
        }
        document.getElementById("topUpgradesData").innerHTML = upHTML + `</table>`;

        // تهيئة حالة الـ Main Deck (التحديد والعرض الفعلي يصير بعد جلب /history و /pinned_deck)
        window.currentPlayerTag = tag;
        window.mainDeckState = {
            pinned: null,
            mostPlayed: null,
            bestProven: null,
            apiCurrent: {
                cardIds: (pData.currentDeck || []).map(c => c.id),
                towerId: (pData.currentDeckSupportCards && pData.currentDeckSupportCards[0])
                    ? pData.currentDeckSupportCards[0].id
                    : null
            },
            activeSource: "api",
            activeCardIds: [],
            activeTowerId: null
        };

        const isEpicSunday = (new Date().getDay() === 0);
        const getScore = (r) => { let next = r.actualLvl + 1; if (next > MAX_LEVEL) return 0; let req = CARD_LADDER[r.rarityKey][next]; return req ? (r.stock / req) : 0; };
        let permittedRarities = isEpicSunday ? ["common", "rare", "epic"] : ["common", "rare"];
        let targetLevel = lowestLvl; let reqList = [];
        for (let l = lowestLvl; l < MAX_LEVEL; l++) {
            let potentialCards = globalResults.filter(r => r.status !== "Not Owned" && r.actualLvl === l && permittedRarities.includes(r.rarityKey) && getScore(r) < 1);
            if (potentialCards.length > 0) {
                targetLevel = l;
                potentialCards.sort((a, b) => getScore(b) - getScore(a));
                if (isEpicSunday) { let sundayEpic = potentialCards.find(r => r.rarityKey === "epic"); if (sundayEpic) { reqList.push(sundayEpic); potentialCards = potentialCards.filter(r => r.id !== sundayEpic.id); } }
                while (reqList.length < 3 && potentialCards.length > 0) { reqList.push(potentialCards.shift()); }
                break;
            }
        }

        let accountAdvisorBox = document.getElementById("advisorData");
        accountAdvisorBox.className = isEpicSunday ? "info-box epic-sunday-glow" : "info-box";
        let titleColor = isEpicSunday ? 'var(--accent-purple)' : 'var(--accent-blue)';
        let advHTML = `<h3 style="color:${titleColor};"><i class="fa-solid fa-lightbulb"></i> Account Advisor <div class="tooltip-container"><i class="fa-solid fa-circle-info tooltip-icon"></i><span class="tooltip-text">Finds lowest level cards needing copies from clan.</span></div></h3>`;
        if (isEpicSunday) advHTML += `<div class="epic-badge"><i class="fa-solid fa-wand-magic-sparkles"></i> Epic Sunday: Prioritizing Epic Cards!</div>`;
        advHTML += `<table class="info-table"><tr><th style="text-align:left; color:var(--text-muted); font-size:10px;">CARD</th><th style="text-align:center; color:var(--text-muted); font-size:10px;">LVL</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">STOCK</th><th style="text-align:right; color:var(--text-muted); font-size:10px;">READY %</th></tr>`;
        for (let i = 0; i < 3; i++) {
            if (reqList[i]) {
                advHTML += `<tr><td class="card-cell" style="min-width:auto; gap:8px;"><img src="${reqList[i].imgUrl}" class="card-img" style="width:24px; height:28px;" onerror="this.style.display='none'"> <span>${reqList[i].cleanName}</span></td>
                <td style="text-align:center;">${reqList[i].actualLvl}</td>
                <td style="text-align:right;">${reqList[i].stock}</td>
                <td style="text-align:right; width:80px;">${getProgressBar(getScore(reqList[i]), '#3b82f6')}</td></tr>`;
            } else {
                advHTML += `<tr><td style="color:var(--text-muted)">-</td><td style="text-align:center; color:var(--text-muted)">-</td><td style="text-align:right; color:var(--text-muted)">-</td><td style="text-align:right; color:var(--text-muted)">READY</td></tr>`;
            }
        }
        accountAdvisorBox.innerHTML = advHTML + `</table>`;

        const winLossTotal = wins + losses + draws;
        let centerPctText = "0.0%";
        let centerSubText = "NO DATA";
        let centerColor = "#94a3b8";

        if (winLossTotal > 0) {
            if (wins > losses && wins >= draws) {
                centerPctText = ((wins / winLossTotal) * 100).toFixed(1) + "%";
                centerSubText = "WINS";
                centerColor = "#22c55e";
            } else if (losses > wins && losses >= draws) {
                centerPctText = ((losses / winLossTotal) * 100).toFixed(1) + "%";
                centerSubText = "LOSSES";
                centerColor = "#ef4444";
            } else if (wins === losses && wins >= draws) {
                centerPctText = ((wins / winLossTotal) * 100).toFixed(1) + "%";
                centerSubText = "EQUAL";
                centerColor = "#facc15";
            } else {
                centerPctText = ((draws / winLossTotal) * 100).toFixed(1) + "%";
                centerSubText = "DRAWS";
                centerColor = "#94a3b8";
            }
        }

        const winLossCenterPlugin = {
            id: 'winLossCenterText',
            afterDatasetsDraw(chart) {
                const { ctx } = chart;
                const arc = chart.getDatasetMeta(0)?.data?.[0];
                if (!arc) return;

                const centerX = arc.x;
                const centerY = arc.y;
                const innerR = arc.innerRadius || 40;

                const mainSize = Math.max(14, Math.round(innerR * 0.44));
                const subSize = Math.max(9, Math.round(innerR * 0.18));

                ctx.save();
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';

                ctx.font = `900 ${mainSize}px 'Inter', sans-serif`;
                ctx.fillStyle = centerColor;
                ctx.fillText(centerPctText, centerX, centerY - subSize * 0.65);

                ctx.font = `700 ${subSize}px 'Inter', sans-serif`;
                ctx.fillStyle = '#a1a1aa';
                ctx.fillText(centerSubText, centerX, centerY + mainSize * 0.55);

                ctx.restore();
            }
        };

        if (chartWinLoss) chartWinLoss.destroy();
        chartWinLoss = new Chart(document.getElementById('winLossChart'), {
            type: 'doughnut',
            data: {
                labels: ['Wins', 'Losses', 'Draws'],
                datasets: [{
                    data: [wins, losses, draws],
                    backgroundColor: ['#22c55e', '#ef4444', '#94a3b8'],
                    borderWidth: 0
                }]
            },
            plugins: [winLossCenterPlugin],
            options: {
                maintainAspectRatio: false,
                plugins: {
                    title: { display: true, text: 'Battle Performance', color: '#f4f4f5' },
                    legend: { display: false }
                },
                cutout: '65%'
            }
        });

        let labelsLevel = []; let dataLevel = [];
        for (let i = 1; i <= 16; i++) { if (i >= Math.min(globalMinLevel, 10) || levelCounts[i] > 0) { labelsLevel.push("Lvl " + i); dataLevel.push(levelCounts[i]); } }
        if (chartLevels) chartLevels.destroy();
        chartLevels = new Chart(document.getElementById('levelChart'), { type: 'bar', data: { labels: labelsLevel, datasets: [{ label: 'Cards', data: dataLevel, backgroundColor: '#3b82f6', borderRadius: 4 }] }, options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { ticks: { color: '#a1a1aa' }, grid: { color: '#27272a' } }, x: { ticks: { color: '#a1a1aa' }, grid: { display: false } } } } });

        if (chartGold) chartGold.destroy();
        chartGold = new Chart(document.getElementById('goldChart'), { type: 'pie', data: { labels: ['Invested Gold', 'Remaining Gold'], datasets: [{ data: [spent, rem], backgroundColor: ['#facc15', '#27272a'], borderWidth: 0 }] }, options: { maintainAspectRatio: false, plugins: { title: { display: true, text: 'Gold Progress', color: '#f4f4f5' }, legend: { display: false } } } });

        if (chartCards) chartCards.destroy();
        chartCards = new Chart(document.getElementById('cardsChart'), { type: 'doughnut', data: { labels: ['Collected', 'Miss Common', 'Miss Rare', 'Miss Epic', 'Miss Leg.', 'Miss Champ.'], datasets: [{ data: [cardCollTotal, missingByRarity.common, missingByRarity.rare, missingByRarity.epic, missingByRarity.legendary, missingByRarity.champion], backgroundColor: ['#3b82f6', '#94a3b8', '#f97316', '#a855f7', '#06b6d4', '#facc15'], borderWidth: 0 }] }, options: { maintainAspectRatio: false, plugins: { title: { display: true, text: 'Card Collection', color: '#f4f4f5' }, legend: { display: false } }, cutout: '65%' } });

        // ==========================================
        // 🔥 جلب المعارك وقاعدة البيانات التراكمية (Data Warehouse) 🔥
        // ==========================================
        let bRes = await fetch(`${PROXY_BASE}/battlelog?tag=${tag}`);
        let battleStats = {
            wins: 0,
            losses: 0,
            bestDeck: null,
            bestWinRate: 0,
            bestScore: -1,
            bestZ: -Infinity,
            totalMatches: 0,
            lastTime: null,
            windowCount: 0,
            maxDeckMatches: 0
        };

        if (bRes.ok) {
            let bData = await bRes.json();
            let formattedBattles = [];

            if (Array.isArray(bData)) {
                bData.forEach(battle => {
                    if (!isTrackableLiveBattle(battle)) return;
                    if (!battle.team?.[0]?.cards || !battle.opponent?.[0]?.cards) return;
                    let myTeam = battle.team[0];
                    let oppTeam = battle.opponent[0];

                    // استخراج البطاقات مع حفظ نسخة Evo/Hero للعرض وتنظيف الاسم للتجميع
                    let myCardsFormatted = myTeam.cards.map(c => extractBattleCard(c, false));
                    let oppCardsFormatted = oppTeam.cards.map(c => {
                        const card = extractBattleCard(c, true);
                        return { name: card.name, icon: card.icon };
                    });

                    let deckHash = myCardsFormatted.map(c => c.name).sort().join(",");
                    let isWin = myTeam.crowns > oppTeam.crowns ? 1 : 0;

                    formattedBattles.push({
                        time: battle.battleTime,
                        type: battle.type,
                        is_win: isWin,
                        deck_hash: deckHash,
                        my_cards: myCardsFormatted,
                        opp_cards: oppCardsFormatted
                    });
                });
            }

            if (formattedBattles.length > 0) {
                await fetch(`${PROXY_BASE}/sync_battles`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ tag: tag, battles: formattedBattles })
                });
            }
        }

        // جلب التاريخ التراكمي الكامل من السيرفر
        let historyRes = await fetch(`${PROXY_BASE}/history?tag=${tag}`);
        let totalHistoricalMatches = 0;
        let nemesisStats = {};

        if (historyRes.ok) {
            let historyData = await historyRes.json();
            totalHistoricalMatches = historyData.length;

            // 🔥 القائمة السوداء للتعويذات الداعمة (لرادار نقاط الضعف - كما هي)
            const IGNORED_SPELLS = [
                "Arrows", "Fireball", "Zap", "The Log", "Poison",
                "Giant Snowball", "Tornado", "Earthquake", "Barbarian Barrel",
                "Void", "Rage", "Royal Delivery", "Skeleton Army", "Ice Spirit",
                "Fire Spirit", "Spear Goblins", "Bats", "Electro Spirit", "Heal Spirit", "Bomber"
            ];

            // 1) رادار نقاط الضعف على كامل التاريخ
            historyData.forEach(b => {
                (Array.isArray(b.opp_cards) ? b.opp_cards : []).forEach(c => {
                    if (IGNORED_SPELLS.includes(c.name)) return;

                    if (!nemesisStats[c.name]) {
                        nemesisStats[c.name] = { encounters: 0, losses: 0, icon: c.icon, name: c.name };
                    }
                    nemesisStats[c.name].encounters++;
                    if (!b.is_win) nemesisStats[c.name].losses++;
                });
            });

            // 2) Best Proven Deck + Most Played Deck على آخر 100 معركة (PvP + pathOfLegend + trail)
            const recentHistory = historyData
                .filter(b => isTrackableBattleType(b.type))
                .sort((a, b) => String(b.time || "").localeCompare(String(a.time || "")))
                .slice(0, BEST_DECK_WINDOW);

            battleStats.windowCount = recentHistory.length;

            let deckHashStats = {};

            recentHistory.forEach(b => {
                const myCardsList = Array.isArray(b.my_cards) ? b.my_cards : [];
                const cleanDeckHash = myCardsList.length === 8
                    ? myCardsList.map(c => normalizeBaseCardName(c.name)).sort().join(",")
                    : String(b.deck_hash || "")
                        .split(",")
                        .map(n => normalizeBaseCardName(n))
                        .sort()
                        .join(",");

                if (!cleanDeckHash) return;

                if (!deckHashStats[cleanDeckHash]) {
                    deckHashStats[cleanDeckHash] = {
                        wins: 0,
                        matches: 0,
                        cardsOrder: myCardsList.length === 8
                            ? myCardsList.map(c => normalizeBaseCardName(c.name))
                            : cleanDeckHash.split(","),
                        variants: {},
                        lastTime: b.time
                    };
                }

                const deck = deckHashStats[cleanDeckHash];
                deck.matches++;
                if (b.is_win) deck.wins++;

                // عدّ تكرار كل نسخة (Base / Evo / Hero) لكل بطاقة داخل التشكيلة
                myCardsList.forEach(c => {
                    const baseName = normalizeBaseCardName(c.name);
                    const variant = detectCardVariant(c);

                    if (!deck.variants[baseName]) deck.variants[baseName] = {};

                    if (!deck.variants[baseName][variant]) {
                        deck.variants[baseName][variant] = {
                            name: baseName,
                            variant: variant,
                            icon: c.icon || getCardImageUrl(baseName),
                            count: 0,
                            lastTime: b.time || ""
                        };
                    }

                    const vEntry = deck.variants[baseName][variant];
                    vEntry.count++;
                    if (String(b.time || "") > vEntry.lastTime) {
                        vEntry.lastTime = b.time || "";
                        if (c.icon) vEntry.icon = c.icon;
                    }
                });
            });

            // تتويج التشكيلة الأفضل إثباتًا بـ Wilson Score (وZ-Score لكسر التعادل)
            Object.values(deckHashStats).forEach(d => {
                if (d.matches > battleStats.maxDeckMatches) {
                    battleStats.maxDeckMatches = d.matches;
                }

                if (d.matches < BEST_DECK_MIN_MATCHES) return;

                const score = wilsonLowerBound(d.wins, d.matches);
                const z = zScoreVsHalf(d.wins, d.matches);
                const isBetter =
                    score > battleStats.bestScore ||
                    (Math.abs(score - battleStats.bestScore) < 1e-9 && z > battleStats.bestZ) ||
                    (Math.abs(score - battleStats.bestScore) < 1e-9 &&
                        Math.abs(z - battleStats.bestZ) < 1e-9 &&
                        d.matches > battleStats.totalMatches);

                if (isBetter) {
                    // اختيار النسخة الأكثر استخدامًا لكل بطاقة (وعند التعادل نأخذ الأحدث)
                    const resolvedCards = d.cardsOrder.map(baseName => {
                        const varMap = d.variants[baseName] || {};
                        const candidates = Object.values(varMap);
                        if (candidates.length === 0) {
                            return { name: baseName, variant: "base", icon: getCardImageUrl(baseName) };
                        }
                        candidates.sort((a, b) => {
                            if (b.count !== a.count) return b.count - a.count;
                            return String(b.lastTime).localeCompare(String(a.lastTime));
                        });
                        return candidates[0];
                    });

                    battleStats.bestScore = score;
                    battleStats.bestZ = z;
                    battleStats.bestWinRate = (d.wins / d.matches) * 100;
                    battleStats.wins = d.wins;
                    battleStats.losses = d.matches - d.wins;
                    battleStats.totalMatches = d.matches;
                    battleStats.bestDeck = resolvedCards;
                    battleStats.lastTime = d.lastTime;
                }
            });

            // استخراج الأكثر لعبًا في آخر 100 معركة
            let bestMostPlayed = null;
            Object.values(deckHashStats).forEach(d => {
                const resolvedIds = resolveCardsFromHistoryDeck(d.cardsOrder);
                if (!resolvedIds) return;

                const isMorePlayed =
                    !bestMostPlayed ||
                    d.matches > bestMostPlayed.matches ||
                    (d.matches === bestMostPlayed.matches &&
                        String(d.lastTime || "").localeCompare(String(bestMostPlayed.lastTime || "")) > 0) ||
                    (d.matches === bestMostPlayed.matches &&
                        String(d.lastTime || "") === String(bestMostPlayed.lastTime || "") &&
                        d.wins > bestMostPlayed.wins);

                if (isMorePlayed) {
                    bestMostPlayed = {
                        cardIds: resolvedIds,
                        towerId: null,
                        matches: d.matches,
                        windowCount: battleStats.windowCount,
                        lastTime: d.lastTime
                    };
                }
            });

            window.mainDeckState.mostPlayed = bestMostPlayed;
            if (battleStats.bestDeck) {
                const bpIds = resolveCardsFromHistoryDeck(battleStats.bestDeck.map(c => c.name));
                window.mainDeckState.bestProven = bpIds
                    ? { cardIds: bpIds, towerId: null, matches: battleStats.totalMatches, winRate: battleStats.bestWinRate }
                    : null;
            }
        }

        // جلب التشكيلة المثبتة من السيرفر ورسم Main Deck + Deck Advisor قبل حساب AI Holistic Balancer
        window.mainDeckState.pinned = await fetchPinnedDeck(tag);
        resolveAndRenderMainDeck(false);

        // ==========================================
        // 🔥 واجهة Best Proven Deck (4 × 2) 🔥
        // ==========================================
        if (chartXp) chartXp.destroy();

        let bestDeckUI = `<div style="width:100%; height:100%; display:flex; flex-direction:column; justify-content:center; align-items:center; box-sizing:border-box; padding:0;">
            <h3 style="color:#f4f4f5; text-align:center; justify-content:center; margin:0 0 6px 0; padding:0; border:none; font-size:13px; line-height:1.2; font-family:'Inter', sans-serif;">
                <i class="fa-solid fa-crown" style="color:var(--accent-gold);"></i> Best Proven Deck
            </h3>`;

        if (battleStats.bestDeck) {
            const diffFrom50 = battleStats.bestWinRate - 50;
            const wrColor = battleStats.bestWinRate > 50 ? "#22c55e" : battleStats.bestWinRate < 50 ? "#ef4444" : "#facc15";
            const diffSign = diffFrom50 >= 0 ? "+" : "";
            const variantLabels = { base: "Base", evo: "Evo", hero: "Hero", "hero-evo": "Hero Evo" };

            bestDeckUI += `<div style="text-align:center; margin:0 0 7px 0; line-height:1.1;">
                <span style="color:${wrColor}; font-size:27px; font-weight:900;">${battleStats.bestWinRate.toFixed(1)}%</span>
                <span style="color:#a1a1aa; font-size:11px; font-weight:bold; letter-spacing:1px;"> WIN RATE</span>
                <div style="color:#a1a1aa; font-size:11.5px; margin-top:2px;">
                    <span style="color:#22c55e; font-weight:700;">${battleStats.wins}W</span> -
                    <span style="color:#ef4444; font-weight:700;">${battleStats.losses}L</span>
                    <span style="color:#71717a;"> • vs 50%: ${diffSign}${diffFrom50.toFixed(1)}%</span>
                </div>
            </div>
            <div style="display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:6px 10px; justify-items:center; align-items:center; width:100%; max-width:240px; margin:0 auto;">`;

            battleStats.bestDeck.forEach(c => {
                const label = `${c.name} (${variantLabels[c.variant] || "Base"})`;
                const fallbackUrl = getCardImageUrl(c.name);
                bestDeckUI += `<img src="${c.icon}" title="${label}" style="width:48px; height:54px; display:block; object-fit:contain; filter:drop-shadow(0 2px 4px rgba(0,0,0,0.5));" onerror="this.onerror=null; this.src='${fallbackUrl}'">`;
            });

            bestDeckUI += `</div>
            <div style="text-align:center; color:#71717a; font-size:10px; line-height:1.2; margin-top:7px;">
                ${battleStats.totalMatches} matches (last ${battleStats.windowCount}) • Last: ${formatBattleTime(battleStats.lastTime)}
            </div>`;
        } else {
            bestDeckUI += `<div style="text-align:center; color:#71717a; margin:auto 0; font-size:12px; line-height:1.6;">
                Not enough proven matches yet<br>
                (Need ${BEST_DECK_MIN_MATCHES}+ matches in last ${battleStats.windowCount || BEST_DECK_WINDOW} battles; top deck: ${battleStats.maxDeckMatches})
            </div>`;
        }
        bestDeckUI += `</div>`;
        document.getElementById('bestDeckContainer').innerHTML = bestDeckUI;

        // طباعة رادار نقاط الضعف (النسخة الشاملة في صفحة مستقلة)
        let nemesisGrid = document.getElementById('fullNemesisGrid');
        if (nemesisGrid) {
            // شلنا الـ slice(0, 5) عشان يعرض كل البطاقات اللي بتحقق الشروط
            let sortedNemesis = Object.values(nemesisStats)
                .filter(c => c.encounters >= 3 && c.losses > 0)
                .map(c => {
                    c.lossRate = (c.losses / c.encounters) * 100;
                    return c;
                })
                .sort((a, b) => {
                    if (b.lossRate !== a.lossRate) return b.lossRate - a.lossRate;
                    return b.encounters - a.encounters;
                });

            if (sortedNemesis.length > 0) {
                let gridUI = "";
                sortedNemesis.forEach((c, idx) => {
                    let isTop = idx === 0; // تمييز العدو الأول
                    let borderColor = isTop ? "#ef4444" : "rgba(239, 68, 68, 0.2)";
                    let textColor = isTop ? "#ef4444" : "#fca5a5";

                    gridUI += `<div style="text-align:center; background: rgba(0,0,0,0.4); padding: 15px 10px; border-radius: 8px; border: 1px solid ${borderColor}; position: relative; transition: 0.3s;" class="nemesis-card">
                        ${isTop ? `<i class="fa-solid fa-crown" style="position:absolute; top:-10px; left:50%; transform:translateX(-50%); color:#ef4444; font-size:16px; drop-shadow(0 0 5px red);"></i>` : ''}
                        
                        <img src="${c.icon}" style="height:55px; filter: drop-shadow(0 4px 6px rgba(0,0,0,0.8)); margin-bottom:8px;">
                        
                        <div style="color:${textColor}; font-weight:900; font-size:18px; line-height: 1;">${c.lossRate.toFixed(0)}%</div>
                        <div style="color:#a1a1aa; font-size:10px; margin-top:6px; font-weight:bold;">Loss: <span style="color:#ef4444">${c.losses}</span> / ${c.encounters}</div>
                    </div>`;
                });
                nemesisGrid.innerHTML = gridUI;
            } else {
                nemesisGrid.innerHTML = `<div style="text-align:center; color:#71717a; grid-column: 1 / -1; padding: 40px; font-size:14px;">Not enough recurring encounters to determine true weaknesses yet. (Database: ${totalHistoricalMatches} matches)</div>`;
            }
        }

        renderMainTable();
        statusMsg.innerHTML = `<i class="fa-solid fa-circle-check"></i> Analysis Complete!`;
        statusMsg.style.color = "var(--accent-green)";
        dash.style.opacity = "1";
        calculateHolisticAI();
        openTab('overview');

    } catch (error) {
        console.error(error);
        statusMsg.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> Error: ` + error.message;
        statusMsg.style.color = "var(--accent-red)";
        dash.classList.add("hidden");
    }
}

function renderMainTable() {
    let filteredResults = globalResults.filter(r => {
        if (currentActiveFilter === 'all') return true;
        if (currentActiveFilter === 'tower') return r.isTower;
        if (currentActiveFilter === 'evo') return r.isEvo;
        if (currentActiveFilter === 'hero') return r.isHero;
        return r.rarityKey === currentActiveFilter;
    });

    filteredResults.sort((a, b) => {
        if (a.isTower !== b.isTower) return b.isTower - a.isTower;
        if (a.isTower && b.isTower) {
            let aOwned = a.status !== "Not Owned" ? 1 : 0; let bOwned = b.status !== "Not Owned" ? 1 : 0;
            if (aOwned !== bOwned) return bOwned - aOwned;
            if (RARITY_RANK[a.rarityKey] !== RARITY_RANK[b.rarityKey]) return RARITY_RANK[a.rarityKey] - RARITY_RANK[b.rarityKey];
        } else {
            // 1. الأولوية الأولى: ترتيب الندرة (للحفاظ على تماسك الفئات)
            if (RARITY_RANK[a.rarityKey] !== RARITY_RANK[b.rarityKey]) return RARITY_RANK[a.rarityKey] - RARITY_RANK[b.rarityKey];

            // 2. الأولوية الثانية: تنزيل البطاقات المطفية لآخر فئتها فقط
            // في الفرز:
            if (currentActiveFilter === 'evo' || currentActiveFilter === 'hero') {
                const aFlags = detectUnlockedSpecialFlags(a);
                const bFlags = detectUnlockedSpecialFlags(b);
                const aUnlocked = (currentActiveFilter === 'evo' ? aFlags.isEvoUnlocked : aFlags.isHeroUnlocked) ? 1 : 0;
                const bUnlocked = (currentActiveFilter === 'evo' ? bFlags.isEvoUnlocked : bFlags.isHeroUnlocked) ? 1 : 0;
                if (aUnlocked !== bUnlocked) return bUnlocked - aUnlocked;
            }

            // 3. الأولوية الثالثة: البطاقات الغير مملوكة أصلاً باللعبة
            let aOwned = a.status !== "Not Owned" ? 1 : 0; let bOwned = b.status !== "Not Owned" ? 1 : 0;
            if (aOwned !== bOwned) return bOwned - aOwned;
        }

        let aMaxed = (a.actualLvl === MAX_LEVEL) ? 1 : 0; let bMaxed = (b.actualLvl === MAX_LEVEL) ? 1 : 0;
        if (aMaxed !== bMaxed) return bMaxed - aMaxed;
        if (b.pctToNext !== a.pctToNext) return b.pctToNext - a.pctToNext;
        return b.actualLvl - a.actualLvl;
    });

    const startTargetLvl = Math.min(globalMinLevel + 1, MAX_LEVEL);
    let tableHTML = `<thead><tr><th style="text-align:left;">Card Name</th><th>Rarity</th><th>Level</th><th>Stock</th><th style="min-width:100px;">% Next</th><th style="min-width:100px;">% Max</th>`;
    for (let i = startTargetLvl; i <= MAX_LEVEL; i++) tableHTML += `<th>To Lvl ${i}</th>`;
    tableHTML += `<th>Gold Spent</th><th>Gold Rem</th></tr></thead><tbody>`;

    let currentCategoryKey = "";
    let colSpanCount = 8 + (MAX_LEVEL - startTargetLvl + 1);
    let hasTowersInCurrentFilter = filteredResults.some(r => r.isTower);

    filteredResults.forEach(r => {
        let newCategoryKey = ""; let shouldPrintLabel = false; let labelText = ""; let labelColor = "var(--text-main)";

        if (currentActiveFilter === 'all' || currentActiveFilter === 'evo' || currentActiveFilter === 'hero') {
            newCategoryKey = r.isTower ? "all_towers" : r.rarityKey;
            if (newCategoryKey !== currentCategoryKey) {
                shouldPrintLabel = true;
                if (newCategoryKey === "all_towers") { labelText = "TOWER TROOPS"; labelColor = "var(--accent-red)"; }
                else if (r.rarityKey === "champion") { labelText = "CHAMPIONS"; labelColor = "var(--accent-gold)"; }
                else if (r.rarityKey === "legendary") { labelText = "LEGENDARY"; labelColor = "#00cec9"; }
                else if (r.rarityKey === "epic") { labelText = "EPIC"; labelColor = "var(--accent-purple)"; }
                else if (r.rarityKey === "rare") { labelText = "RARE"; labelColor = "#e67e22"; }
                else if (r.rarityKey === "common") { labelText = "COMMON"; labelColor = "#bdc3c7"; }
            }
        } else if (currentActiveFilter === 'tower') { shouldPrintLabel = false; }
        else {
            newCategoryKey = r.isTower ? `tower_${r.rarityKey}` : `troop_${r.rarityKey}`;
            if (newCategoryKey !== currentCategoryKey && hasTowersInCurrentFilter) {
                shouldPrintLabel = true; let rarityDisplay = r.rarity.toUpperCase();
                labelText = r.isTower ? `${rarityDisplay} TOWERS` : `${rarityDisplay} TROOPS & SPELLS`;
                if (r.rarityKey === "champion") labelColor = "var(--accent-gold)";
                else if (r.rarityKey === "legendary") labelColor = "#00cec9";
                else if (r.rarityKey === "epic") labelColor = "var(--accent-purple)";
                else if (r.rarityKey === "rare") labelColor = "#e67e22";
                else if (r.rarityKey === "common") labelColor = "#bdc3c7";
                if (r.isTower) labelColor = "var(--accent-red)";
            }
        }

        if (shouldPrintLabel && labelText !== "") { tableHTML += `<tr class="table-separator"><td colspan="${colSpanCount}" style="border-left: 4px solid ${labelColor};"><i class="fa-solid fa-layer-group" style="margin-right:8px;"></i> ${labelText}</td></tr>`; currentCategoryKey = newCategoryKey; }
        else if (currentActiveFilter !== 'all' && currentActiveFilter !== 'evo' && currentActiveFilter !== 'hero') { currentCategoryKey = newCategoryKey; }

        // --- تحديد الصورة الذكي ---
        // في تحديد الصورة:
        let displayImg = r.imgUrl;
        let isLockedSpecial = false;
        const specialFlags = detectUnlockedSpecialFlags(r);

        if (currentActiveFilter === 'evo' && r.isEvo) {
            displayImg = getAdvancedCardImage(r.cleanName, false, true);
            if (!specialFlags.isEvoUnlocked) isLockedSpecial = true;
        } else if (currentActiveFilter === 'hero' && r.isHero) {
            displayImg = getAdvancedCardImage(r.cleanName, true, false);
            if (!specialFlags.isHeroUnlocked) isLockedSpecial = true;
        } else if (currentActiveFilter === 'all') {
            if (specialFlags.isHeroUnlocked || specialFlags.isEvoUnlocked) {
                displayImg = getAdvancedCardImage(r.cleanName, specialFlags.isHeroUnlocked, specialFlags.isEvoUnlocked);
            }
        }

        // إعطاء مظهر التعتيم واللون الرمادي للبطاقات الغير مفعلة
        let imgStyle = isLockedSpecial ? "width:38px; height:45px; object-fit:contain; opacity:0.4; filter:grayscale(100%);" : "width:38px; height:45px; object-fit:contain;";

        let isElite = (r.actualLvl === MAX_LEVEL);
        let rowClass = isElite ? "class='elite-max-row'" : "";
        let nameStyle = isElite ? "class='elite-text'" : "";
        let rarityColor = r.rarityKey === 'epic' ? 'var(--accent-purple)' : r.rarityKey === 'legendary' ? '#00cec9' : r.rarityKey === 'champion' ? 'var(--accent-gold)' : r.rarityKey === 'rare' ? '#e67e22' : '#bdc3c7';
        let isLockedClass = (r.status === "Not Owned") ? "locked-card" : "";

        let displayPctNext = r.status === "Not Owned" ? "-" : getProgressBar(r.pctToNext, r.pctToNext >= 1 ? '#22c55e' : '#3b82f6');
        let displayPctMax = r.status === "Not Owned" ? "-" : getProgressBar(r.pctToMax, isElite ? '#d946ef' : '#facc15');

        tableHTML += `<tr ${rowClass} data-rarity="${r.rarityKey}" data-istower="${r.isTower}">
            <td class="card-cell ${isLockedClass}"><img src="${displayImg}" class="card-img" style="${imgStyle}" onerror="this.src='${r.imgUrl}'"> <span ${nameStyle}>${r.cleanName}</span></td>
            <td style="text-transform: capitalize; color: ${rarityColor}; font-weight:700;" class="${isLockedClass}">${r.rarity}</td>
            <td class="${isLockedClass}" ${isElite ? "style='font-weight:900;'" : ""}>${r.status}</td>
            <td class="${isLockedClass}">${r.stock.toLocaleString()}</td>
            <td class="${isLockedClass}">${displayPctNext}</td>
            <td class="${isLockedClass}">${displayPctMax}</td>`;
        for (let i = startTargetLvl; i <= MAX_LEVEL; i++) {
            let missing = r.missingLevels[i] || 0;
            if (r.actualLvl >= i) tableHTML += `<td style="color:var(--border-color)" class="${isLockedClass}">-</td>`;
            else if (missing === 0) tableHTML += `<td class="${isLockedClass}"><i class="fa-solid fa-check" style="color:var(--accent-green)"></i></td>`;
            else tableHTML += `<td class="red-text ${isLockedClass}">${missing.toLocaleString()}</td>`;
        }
        tableHTML += `<td class="green-text ${isLockedClass}">${r.spent.toLocaleString()}</td><td class="gold-text ${isLockedClass}">${r.rem.toLocaleString()}</td></tr>`;
    });
    tableHTML += `</tbody>`;
    document.getElementById("mainDataTable").innerHTML = tableHTML;
}
