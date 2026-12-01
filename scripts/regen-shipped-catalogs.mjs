#!/usr/bin/env node
/**
 * Refresh shipped catalog snapshots from official Google Fonts metadata (cache: no-store).
 * Writes google-directory.json and google-catalog.json.
 *
 * Usage: node scripts/regen-shipped-catalogs.mjs
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "src/lib/fonts");

const GOOGLE_META = "https://fonts.google.com/metadata/fonts";

const CATEGORY_GOOGLE = {
  "Sans Serif": "sans",
  Serif: "serif",
  Display: "display",
  Handwriting: "handwriting",
  Monospace: "mono",
};

function updatedStamp() {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const h = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${y}-${m}-${day}T${h}:${min}Z`;
}

function tagsForCategory(category, family) {
  const tags = [];
  if (category === "display") tags.push("display");
  if (category === "handwriting") tags.push("handwriting");
  if (category === "mono") tags.push("monospace");
  if (category === "icons") tags.push("symbols");
  if (/^noto\b/i.test(family) || /\bnoto\b/i.test(family)) tags.push("noto");
  return tags;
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
  const gRes = await fetchJson(GOOGLE_META);
  const gText = await gRes.text();
  const googleMeta = JSON.parse(gText.replace(/^\)\]\}'\n?/, ""));
  const metaList = googleMeta.familyMetadataList ?? [];
  if (metaList.length < 1000) {
    throw new Error(`Google metadata too small: ${metaList.length}`);
  }

  const dirFamilies = metaList.map((item) => item.family).filter(Boolean);
  const updated = updatedStamp();

  const directory = {
    updated,
    source: "fonts.google.com/metadata/fonts (live)",
    count: dirFamilies.length,
    families: dirFamilies,
  };

  const googleFamilies = [];
  for (const item of metaList) {
    const family = item.family;
    if (!family) continue;
    const category = CATEGORY_GOOGLE[item.category] ?? "sans";
    const weights = weightsFromGoogleFonts(item.fonts);
    const italic = italicFromGoogleFonts(item.fonts);
    const variable = Array.isArray(item.axes) && item.axes.length > 0;
    const popularity = typeof item.popularity === "number" ? item.popularity : 9999;
    const tags = tagsForCategory(category, family);
    googleFamilies.push([
      family,
      category,
      weights.length ? weights : [400],
      Boolean(italic),
      Boolean(variable),
      popularity,
      tags,
    ]);
  }

  // FORM-S12 §4: Arabic-primary families (and whether they ship a latin subset)
  // drive the two-line Arabic preview. Only "Arab" is read today.
  const primaryScript = {};
  const latinSubset = [];
  for (const item of metaList) {
    if (!item.family || item.primaryScript !== "Arab") continue;
    primaryScript[item.family] = item.primaryScript;
    if (Array.isArray(item.subsets) && item.subsets.includes("latin")) latinSubset.push(item.family);
  }

  const googleCatalog = {
    updated,
    source: "fonts.google.com/metadata/fonts (live)",
    count: googleFamilies.length,
    families: googleFamilies,
    primaryScript,
    latinSubset,
  };

  const write = (name, data) => {
    const path = join(outDir, name);
    writeFileSync(path, `${JSON.stringify(data)}\n`);
    console.log(`wrote ${name}: count=${data.count}`);
  };

  write("google-directory.json", directory);
  write("google-catalog.json", googleCatalog);

  const variableCount = googleFamilies.filter((row) => row[4] === true).length;
  console.log(`OK — Google ${directory.count} families (${variableCount} variable, official Google Fonts only)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
