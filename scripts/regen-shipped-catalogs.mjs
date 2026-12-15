#!/usr/bin/env node
/**
 * Refresh shipped catalog & style snapshots from official Google Fonts metadata
 * (`fonts.google.com/metadata/fonts`) + official Google Fonts typographic tags
 * (`google/fonts` `tags/all/families.csv`) + native Noto CSS2 unicode-range specimens.
 *
 * Writes:
 *   - src/lib/fonts/google-directory.json
 *   - src/lib/fonts/google-catalog.json
 *   - src/lib/fonts/google-style.json
 *
 * Usage: node scripts/regen-shipped-catalogs.mjs
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "src/lib/fonts");

const GOOGLE_META = "https://fonts.google.com/metadata/fonts";
const GOOGLE_TAGS_CSV = "https://raw.githubusercontent.com/google/fonts/main/tags/all/families.csv";
const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CATEGORY_GOOGLE = {
  "Sans Serif": "sans",
  Serif: "serif",
  Display: "display",
  Handwriting: "handwriting",
  Monospace: "mono",
  Icons: "icons",
};

// Keep aligned with src/lib/fonts/scripts.ts META + NOTO_TAIL so only `other` Noto families
// need generated native specimens in google-catalog.json.
const COVERED_NOTO_SCRIPTS = new Set([
  "arabic",
  "kufi arabic",
  "naskh arabic",
  "nastaliq urdu",
  "hebrew",
  "rashi hebrew",
  "thai",
  "thai looped",
  "lao",
  "lao looped",
  "khmer",
  "myanmar",
  "jp",
  "kr",
  "sc",
  "tc",
  "hk",
  "devanagari",
  "tamil",
  "bengali",
  "gujarati",
  "gurmukhi",
  "kannada",
  "malayalam",
  "oriya",
  "telugu",
  "sinhala",
  "tibetan",
  "ethiopic",
  "georgian",
  "armenian",
  "thaana",
  "nko",
  "adlam",
  "cherokee",
  "mongolian",
  "symbols",
  "symbols 2",
  "math",
  "balinese",
  "javanese",
  "tagalog",
  "syriac",
  "coptic",
  "tifinagh",
  "canadian aboriginal",
  "runic",
  "egyptian hieroglyphs",
  "cuneiform",
]);

const RTL_SCRIPTS = new Set([
  "Adlm",
  "Arab",
  "Armi",
  "Avst",
  "Chrs",
  "Elym",
  "Hatr",
  "Hebr",
  "Hung",
  "Khar",
  "Mand",
  "Mani",
  "Mend",
  "Merc",
  "Mero",
  "Narb",
  "Nbat",
  "Nkoo",
  "Orkh",
  "Ougr",
  "Palm",
  "Phli",
  "Phlp",
  "Phnx",
  "Prti",
  "Rohg",
  "Samr",
  "Sarb",
  "Sogd",
  "Sogo",
  "Syrc",
  "Thaa",
  "Yezi",
]);

const GENERIC_CSS_SUBSETS = new Set([
  "latin",
  "latin-ext",
  "cyrillic",
  "cyrillic-ext",
  "greek",
  "greek-ext",
  "vietnamese",
  "menu",
]);

function updatedStamp() {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const h = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${y}-${m}-${day}T${h}:${min}Z`;
}

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseGoogleTagsCsv(csvText) {
  const byFamily = new Map();
  const lines = csvText.split(/\r?\n/);
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    const cols = parseCsvLine(line);
    if (cols.length < 4) continue;
    const family = cols[0].trim();
    const tag = cols[2].trim();
    const val = Number.parseFloat(cols[3]);
    if (!family || !tag || !Number.isFinite(val)) continue;
    if (tag.startsWith("/Quality/") || tag.startsWith("/Seasonal/") || /^(wght|slnt|opsz)/.test(tag)) {
      continue;
    }
    let map = byFamily.get(family);
    if (!map) {
      map = new Map();
      byFamily.set(family, map);
    }
    const prev = map.get(tag) ?? -Infinity;
    if (val > prev) map.set(tag, val);
  }
  return byFamily;
}

function categoryForGoogleItem(item) {
  const family = item.family ?? "";
  if (
    (Array.isArray(item.classifications) && item.classifications.includes("Symbols")) ||
    /^allkin$/i.test(family.trim()) ||
    /^(Noto (Color )?Emoji|Material (Icons|Symbols))/i.test(family)
  ) {
    return "icons";
  }
  return CATEGORY_GOOGLE[item.category] ?? "sans";
}

function styleTagsForGoogleItem(item, category, csvScores) {
  const family = item.family ?? "";
  const tags = [];
  const push = (t) => {
    if (!tags.includes(t)) tags.push(t);
  };
  const score = (key) => csvScores?.get(key) ?? 0;

  // 1. Official google/fonts typographic CSV scores
  if (score("/Sans/Humanist") >= 50) push("humanist");
  if (score("/Sans/Geometric") >= 50) push("geometric");
  if (score("/Sans/Neo Grotesque") >= 50) push("neo-grotesque");
  if (score("/Sans/Grotesque") >= 50) push("grotesque");
  if (score("/Sans/Rounded") >= 50) push("rounded");
  if (score("/Serif/Didone") >= 50) push("didone");
  if (
    score("/Serif/Transitional") >= 50 ||
    score("/Serif/Old Style Garalde") >= 50 ||
    score("/Serif/Humanist Venetian") >= 50 ||
    score("/Serif/Scotch") >= 50 ||
    score("/Serif/Modern") >= 50
  ) {
    push("editorial");
  }
  if (
    score("/Slab/Humanist") >= 50 ||
    score("/Slab/Clarendon") >= 50 ||
    score("/Slab/Geometric") >= 50
  ) {
    push("slab");
  }
  if (score("/Theme/Brush") >= 50) push("brush");
  const isBlackletter = score("/Theme/Blackletter") >= 50 || score("/Theme/Medieval") >= 60;
  if (isBlackletter) push("blackletter");
  if (score("/Theme/Pixel") >= 50) push("pixel");
  if (score("/Theme/Techno") >= 50) push("technical");
  if (
    score("/Theme/Art Deco") >= 50 ||
    score("/Theme/Art Nouveau") >= 50 ||
    score("/Theme/Woodtype") >= 50 ||
    score("/Expressive/Vintage") >= 80
  ) {
    push("retro");
  }
  if (score("/Purpose/Easy Reading") >= 50) push("accessible");

  // Accurate separation between cursive `script` vs print `handwritten`
  const formal = score("/Script/Formal");
  const informal = score("/Script/Informal");
  const handwritten = score("/Script/Handwritten");
  const uprightScript = score("/Script/Upright Script");
  const isSerifTag =
    Math.max(
      score("/Serif/Transitional"),
      score("/Serif/Old Style Garalde"),
      score("/Serif/Humanist Venetian"),
      score("/Serif/Scotch"),
      score("/Serif/Modern"),
      score("/Serif/Didone"),
      score("/Serif/Fat Face"),
    ) >= 50;
  const isWackyOrPixel = score("/Theme/Wacky") >= 50 || score("/Theme/Pixel") >= 50;
  const hasCsvScript =
    formal > 0 || informal > 0 || handwritten > 0 || uprightScript > 0;

  if (
    !isBlackletter &&
    !isSerifTag &&
    !isWackyOrPixel &&
    (formal >= 50 ||
      (informal >= 60 && handwritten < 80) ||
      (category === "handwriting" && formal >= 40) ||
      (category === "handwriting" && uprightScript >= 50 && handwritten < 50) ||
      (category === "handwriting" && informal >= 50 && handwritten < 50))
  ) {
    push("script");
  }
  if (
    handwritten >= 50 ||
    (category === "handwriting" && uprightScript >= 50 && formal < 50)
  ) {
    push("handwritten");
  }
  if (category === "handwriting" && !hasCsvScript && !tags.includes("script") && !tags.includes("handwritten")) {
    if (/\b(script|cursive|calligraph)/i.test(family)) push("script");
    else push("handwritten");
  }

  // 2. Live fonts.google.com/metadata/fonts fields
  if (item.stroke === "Slab Serif") push("slab");
  if (category === "mono" || (Array.isArray(item.classifications) && item.classifications.includes("Monospace"))) {
    push("coding");
  }
  if (
    (Array.isArray(item.classifications) && item.classifications.includes("Symbols")) ||
    /^allkin$/i.test(family.trim())
  ) {
    push("symbols");
  }
  if (
    Array.isArray(item.colorCapabilities) &&
    item.colorCapabilities.length > 0 &&
    !/^noto emoji$/i.test(family.trim())
  ) {
    push("color");
  }
  if (/\bemoji\b/i.test(family)) {
    push("emoji");
  }
  if (item.isNoto || /\bnoto\b/i.test(family)) {
    push("noto");
  }
  if (Array.isArray(item.axes) && item.axes.some((a) => a?.tag === "wdth" && Number(a.min) <= 85)) {
    push("condensed");
  }

  return tags;
}

function rowTagsForCatalog(item, category) {
  const family = item.family ?? "";
  const tags = [];
  const push = (t) => {
    if (!tags.includes(t)) tags.push(t);
  };
  if (category === "mono" || item.classifications?.includes("Monospace")) push("coding");
  if (item.stroke === "Slab Serif") push("slab");
  if (item.classifications?.includes("Symbols") || /^allkin$/i.test(family.trim())) push("symbols");
  if (
    Array.isArray(item.colorCapabilities) &&
    item.colorCapabilities.length > 0 &&
    !/^noto emoji$/i.test(family.trim())
  ) {
    push("color");
  }
  if (/\bemoji\b/i.test(family)) push("emoji");
  if (item.isNoto || /\bnoto\b/i.test(family)) push("noto");
  if (Array.isArray(item.axes) && item.axes.some((a) => a?.tag === "wdth" && Number(a.min) <= 85)) {
    push("condensed");
  }
  return tags;
}

function isNotoCoveredElsewhere(family) {
  if (/emoji/i.test(family)) return true;
  if (/^Noto\s+Music$/i.test(family)) return true;
  if (/^Noto\s+Rashi\s+Hebrew$/i.test(family)) return true;
  if (/^Noto\s+Znamenny\s+Musical\s+Notation$/i.test(family)) return false;
  if (/^Noto\s+(?:Sans|Serif)\s+(?:Display|Mono|Condensed|UI)$/i.test(family)) return true;
  if (/^Noto\s+(?:Naskh\s+Arabic|Kufi\s+Arabic|Nastaliq\s+Urdu)$/i.test(family)) return true;
  if (/^Noto$/i.test(family) || /^Noto\s+(?:Sans|Serif)$/i.test(family)) return true;
  const m = family.match(/^Noto\s+(?:Sans|Serif|Traditional|Fangsong)\s+(.+)$/i);
  if (!m) return false;
  const rawTail = m[1].toLowerCase().trim();
  if (COVERED_NOTO_SCRIPTS.has(rawTail)) return true;
  let tail = rawTail;
  while (true) {
    const next = tail
      .replace(
        /\s+(ui|looped|display|mono|condensed|new|unjoined|eastern|western|historical|modern|simplified|traditional)$/i,
        "",
      )
      .trim();
    if (next === tail) break;
    tail = next;
  }
  if (COVERED_NOTO_SCRIPTS.has(tail)) return true;
  if (/\b(jp|kr|sc|tc|hk)\b/.test(tail)) return true;
  const parts = tail.split(/\s+/);
  return COVERED_NOTO_SCRIPTS.has(parts[parts.length - 1] ?? "") || COVERED_NOTO_SCRIPTS.has(parts[0] ?? "");
}

function expandUnicodeRanges(rangeStr) {
  const cps = [];
  for (const part of rangeStr.split(",")) {
    const token = part.trim().replace(/^U\+/i, "");
    if (!token) continue;
    const [aHex, bHex] = token.split("-");
    const start = Number.parseInt(aHex, 16);
    const end = bHex ? Number.parseInt(bHex, 16) : start;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const cap = Math.min(end, start + 1500);
    for (let cp = start; cp <= cap; cp += 1) {
      // Skip common ASCII/dotted-circle/math filler when building native script specimen
      if (cp < 0x0080 || cp === 0x25cc || (cp >= 0xfe00 && cp <= 0xfe0f)) continue;
      let ch;
      try {
        ch = String.fromCodePoint(cp);
      } catch {
        continue;
      }
      if (/^[\p{L}\p{N}\p{So}\p{Sm}]$/u.test(ch)) {
        cps.push(ch);
      }
    }
  }
  return cps;
}

function formatSpecimenChars(chars) {
  if (!chars.length) return null;
  const want = Math.min(chars.length, 12);
  const picked = [];
  if (chars.length <= want) {
    picked.push(...chars);
  } else {
    for (let i = 0; i < want; i += 1) {
      const idx = Math.floor((i * (chars.length - 1)) / Math.max(1, want - 1));
      const ch = chars[idx];
      if (ch && !picked.includes(ch)) picked.push(ch);
    }
  }
  if (!picked.length) return null;
  const cp0 = picked[0].codePointAt(0) ?? 0;
  const isClustered =
    /\p{So}/u.test(picked[0]) ||
    (cp0 >= 0x13000 && cp0 <= 0x1467f) || // Egyptian/Anatolian hieroglyphs
    (cp0 >= 0x12000 && cp0 <= 0x1254f) || // Cuneiform
    (cp0 >= 0x17000 && cp0 <= 0x18d8f) || // Tangut / Khitan
    (cp0 >= 0x1cf00 && cp0 <= 0x1dfff); // Znamenny / Musical / SignWriting
  if (isClustered) return picked.slice(0, 10).join(" ");
  if (picked.length <= 5) return picked.join("");
  if (picked.length <= 8) return `${picked.slice(0, 4).join("")} ${picked.slice(4).join("")}`;
  return `${picked.slice(0, 4).join("")} ${picked.slice(4, 8).join("")} ${picked.slice(8, 12).join("")}`;
}

async function fetchNotoSpecimen(item) {
  const family = item.family;
  const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}&display=swap`;
  const res = await fetch(url, { cache: "no-store", headers: { "User-Agent": CHROME_UA } });
  if (!res.ok) return null;
  const css = await res.text();
  const blockRe = /(?:\/\*\s*([^*]+?)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/gi;
  const blocks = [];
  for (const m of css.matchAll(blockRe)) {
    const subset = (m[1] ?? "").trim().toLowerCase();
    const body = m[2] ?? "";
    const ur = body.match(/unicode-range\s*:\s*([^;]+)/i)?.[1];
    if (!ur) continue;
    blocks.push({ subset, ur });
  }
  if (!blocks.length) return null;

  // Prefer the script-specific subset block over generic `latin*`/`cyrillic*`/`greek*`/`math`/`symbols`
  const specific = blocks.filter(
    (b) => b.subset && !GENERIC_CSS_SUBSETS.has(b.subset) && b.subset !== "math" && b.subset !== "symbols",
  );
  const nonGeneric = blocks.filter((b) => b.subset && !GENERIC_CSS_SUBSETS.has(b.subset));
  const candidates = specific.length ? specific : nonGeneric.length ? nonGeneric : blocks;

  const chars = [];
  for (const b of candidates) {
    for (const ch of expandUnicodeRanges(b.ur)) {
      if (!chars.includes(ch)) chars.push(ch);
      if (chars.length >= 256) break;
    }
    if (chars.length >= 256) break;
  }
  if (!chars.length) {
    // Fallback including any non-ASCII glyph from all blocks
    for (const b of blocks) {
      for (const ch of expandUnicodeRanges(b.ur)) {
        if (!chars.includes(ch)) chars.push(ch);
        if (chars.length >= 256) break;
      }
    }
  }
  return formatSpecimenChars(chars);
}

function weightsFromGoogleFonts(fonts) {
  const weights = new Set();
  for (const key of Object.keys(fonts ?? {})) {
    const n = Number.parseInt(key, 10);
    if (Number.isFinite(n) && n > 0) weights.add(n);
  }
  return [...weights].sort((a, b) => a - b);
}

function italicFromGoogleFonts(fonts) {
  return Object.keys(fonts ?? {}).some((k) => /i$/i.test(k));
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res;
}

async function main() {
  const [gRes, csvRes] = await Promise.all([fetchJson(GOOGLE_META), fetchJson(GOOGLE_TAGS_CSV)]);
  const [gText, csvText] = await Promise.all([gRes.text(), csvRes.text()]);
  const googleMeta = JSON.parse(gText.replace(/^\)\]\}'\n?/, ""));
  const metaList = googleMeta.familyMetadataList ?? [];
  if (metaList.length < 1000) {
    throw new Error(`Google metadata too small: ${metaList.length}`);
  }
  const csvScoresByFamily = parseGoogleTagsCsv(csvText);
  console.log(`Loaded Google metadata (${metaList.length} families) & tags CSV (${csvScoresByFamily.size} families)`);

  const dirFamilies = metaList.map((item) => item.family).filter(Boolean);
  const updated = updatedStamp();

  const directory = {
    updated,
    source: "fonts.google.com/metadata/fonts (live)",
    count: dirFamilies.length,
    families: dirFamilies,
  };

  const googleFamilies = [];
  const styleEntries = [];
  for (const item of metaList) {
    const family = item.family;
    if (!family) continue;
    const category = categoryForGoogleItem(item);
    const weights = weightsFromGoogleFonts(item.fonts);
    const italic = italicFromGoogleFonts(item.fonts);
    const variable = Array.isArray(item.axes) && item.axes.length > 0;
    const popularity = typeof item.popularity === "number" ? item.popularity : 9999;
    const rowTags = rowTagsForCatalog(item, category);
    googleFamilies.push([
      family,
      category,
      weights.length ? weights : [400],
      Boolean(italic),
      Boolean(variable),
      popularity,
      rowTags,
    ]);

    const richTags = styleTagsForGoogleItem(item, category, csvScoresByFamily.get(family));
    if (richTags.length > 0) {
      styleEntries.push([family, richTags]);
    }
  }
  styleEntries.sort((a, b) => a[0].localeCompare(b[0]));
  const googleStyle = Object.fromEntries(styleEntries);

  // FORM-S12 §4: Arabic-primary families (and whether they ship a latin subset)
  // drive the two-line Arabic preview.
  const primaryScript = {};
  const latinSubset = [];
  const revisions = {};
  const needNotoSpecimens = [];
  const notoRtlSet = new Set();

  for (const item of metaList) {
    const family = item.family;
    if (!family) continue;
    if (typeof item.lastModified === "string" && item.lastModified.trim()) {
      revisions[family.trim().toLowerCase()] = item.lastModified.trim();
    }
    if (item.primaryScript === "Arab") {
      primaryScript[family] = item.primaryScript;
      if (Array.isArray(item.subsets) && item.subsets.includes("latin")) latinSubset.push(family);
    }
    if (/^Noto\b/i.test(family)) {
      const subsets = Array.isArray(item.subsets) ? item.subsets : [];
      if (
        (typeof item.primaryScript === "string" && RTL_SCRIPTS.has(item.primaryScript)) ||
        subsets.some((s) => s === "indic-siyaq-numbers" || s === "ottoman-siyaq-numbers")
      ) {
        notoRtlSet.add(family);
      }
      if (!isNotoCoveredElsewhere(family)) {
        needNotoSpecimens.push(item);
      }
    }
  }

  console.log(`Fetching native Google CSS2 unicode-range specimens for ${needNotoSpecimens.length} specialized Noto families...`);
  const notoSamplePairs = [];
  const BATCH = 12;
  for (let i = 0; i < needNotoSpecimens.length; i += BATCH) {
    const slice = needNotoSpecimens.slice(i, i + BATCH);
    const resolved = await Promise.all(
      slice.map(async (item) => {
        const sample = await fetchNotoSpecimen(item);
        return [item.family, sample];
      }),
    );
    for (const pair of resolved) {
      if (pair[1]) notoSamplePairs.push(pair);
      else console.warn(`  WARN: no native sample found for ${pair[0]}`);
    }
  }
  notoSamplePairs.sort((a, b) => a[0].localeCompare(b[0]));
  const notoSamples = Object.fromEntries(notoSamplePairs);
  // Verified native overrides where CSS2 unicode-range order mixed Latin-1 or modern block glyphs
  notoSamples["Noto Sans Lycian"] = "𐊀 𐊁 𐊂 𐊃 𐊄 𐊅 𐊆 𐊇 𐊈 𐊉 𐊊 𐊋";
  notoSamples["Noto Sans Tamil Supplement"] = "𑿀 𑿁 𑿂 𑿃 𑿄 𑿅 𑿆 𑿇 𑿈 𑿉 𑿊 𑿋";
  notoSamples["Noto Serif Dives Akuru"] = "𑤀 𑤂 𑤄 𑤆 𑤉 𑤌 𑤎 𑤐 𑤖 𑤘 𑤙 𑤚";
  notoSamples["Noto Serif Dogra"] = "𑠀 𑠁 𑠂 𑠃 𑠄 𑠅 𑠆 𑠇 𑠈 𑠉 𑠊 𑠋";
  const notoRtl = [...notoRtlSet].sort((a, b) => a.localeCompare(b));

  const googleCatalog = {
    updated,
    source: "fonts.google.com/metadata/fonts (live)",
    count: googleFamilies.length,
    families: googleFamilies,
    primaryScript,
    latinSubset,
    notoSamples,
    notoRtl,
    revisions,
  };

  const write = (name, data) => {
    const outPath = join(outDir, name);
    writeFileSync(outPath, `${JSON.stringify(data)}\n`);
    const summaryCount = typeof data.count === "number" ? data.count : Object.keys(data).length;
    console.log(`wrote ${name}: count=${summaryCount}`);
  };

  write("google-directory.json", directory);
  write("google-catalog.json", googleCatalog);
  write("google-style.json", googleStyle);

  const variableCount = googleFamilies.filter((row) => row[4] === true).length;
  const iconsCount = googleFamilies.filter((row) => row[1] === "icons").length;
  console.log(
    `OK — Google ${directory.count} families (${variableCount} variable, ${iconsCount} icons, ${styleEntries.length} styled, ${notoSamplePairs.length}/${needNotoSpecimens.length} Noto specimens)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
