import "../lib-ts-hooks.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const snapshot = JSON.parse(readFileSync(join(root, "src/lib/fonts/google-catalog.json"), "utf8"));
const styleMeta = JSON.parse(readFileSync(join(root, "src/lib/fonts/google-style.json"), "utf8"));

const { GOOGLE_FONT_SEEDS } = await import("../../src/lib/fonts/catalog-data.ts");
const { tagsForGoogleFamily, inferLocalStyle } = await import("../../src/lib/fonts/style-tags.ts");
const { TAG_ORDER } = await import("../../src/lib/fonts/types.ts");
const { scriptKindOf, scriptSampleText, scriptDir, scriptSubset } = await import("../../src/lib/fonts/scripts.ts");
const { googlePreviewCssHref } = await import("../../src/lib/fonts/loader.ts");

const seedByFamily = new Map(GOOGLE_FONT_SEEDS.map((s) => [s[0], s]));
const canonicalTagSet = new Set(TAG_ORDER);

const googleRecords = snapshot.families.map((row) => {
  const [family, category, weights, italic, variable, popularity, rowTags] = row;
  const seed = seedByFamily.get(family);
  const official = styleMeta[family] ?? [];
  const tags = tagsForGoogleFamily(family, category, [
    ...official,
    ...(seed ? seed[5] : []),
    ...(Array.isArray(rowTags) ? rowTags : []),
  ]);
  return {
    id: `g:${family}`,
    family,
    source: "google",
    catalog: "google",
    category,
    weights,
    italic,
    catalogVariable: variable,
    variable: false,
    popularity,
    tags,
  };
});
const byFamily = new Map(googleRecords.map((f) => [f.family, f]));

test("Google script tag inversion is fixed and false positives are removed", () => {
  for (const name of ["Dancing Script", "Great Vibes", "Pacifico", "Satisfy", "Allura", "Alex Brush"]) {
    const f = byFamily.get(name);
    assert.ok(f, `missing ${name}`);
    assert.equal(f.category, "handwriting", name);
    assert.ok(f.tags.includes("script"), `${name} should include 'script', got [${f.tags.join(", ")}]`);
  }

  for (const name of [
    "Luckiest Guy",
    "UnifrakturMaguntia",
    "UnifrakturCook",
    "MedievalSharp",
    "Gluten",
    "Junge",
    "Rosarivo",
    "Noto Serif Khitan Small Script",
  ]) {
    const f = byFamily.get(name);
    assert.ok(f, `missing ${name}`);
    assert.equal(f.tags.includes("script"), false, `${name} must NOT include 'script'`);
  }

  assert.ok(byFamily.get("UnifrakturMaguntia")?.tags.includes("blackletter"));
  assert.ok(byFamily.get("Permanent Marker")?.tags.includes("brush"));
  assert.ok(byFamily.get("Permanent Marker")?.tags.includes("handwritten"));
  assert.ok(byFamily.get("Patrick Hand")?.tags.includes("handwritten"));
  assert.ok(byFamily.get("Caveat")?.tags.includes("handwritten"));
  assert.ok(byFamily.get("Inter")?.tags.includes("neo-grotesque"));
  assert.ok(byFamily.get("Playfair Display")?.tags.includes("didone"));
  assert.ok(byFamily.get("Roboto Slab")?.tags.includes("slab"));
});

test("Google symbols, emoji, music, and barcode fonts live under Icons style category", () => {
  for (const name of [
    "Noto Sans Symbols",
    "Noto Sans Symbols 2",
    "Noto Emoji",
    "Noto Color Emoji",
    "Noto Music",
    "Libre Barcode 128",
  ]) {
    const f = byFamily.get(name);
    assert.ok(f, `missing ${name}`);
    assert.equal(f.category, "icons", `${name} should be in 'icons', got '${f.category}'`);
  }
});

test("GOOGLE_FONT_SEEDS has no duplicate families and all Google tags are canonical with >50% coverage", () => {
  const seen = new Set();
  for (const seed of GOOGLE_FONT_SEEDS) {
    assert.equal(seen.has(seed[0]), false, `Duplicate seed family: ${seed[0]}`);
    seen.add(seed[0]);
  }

  let taggedCount = 0;
  for (const f of googleRecords) {
    if (f.tags.length > 0) taggedCount += 1;
    for (const tag of f.tags) {
      assert.ok(canonicalTagSet.has(tag), `Non-canonical tag '${tag}' on '${f.family}'`);
    }
  }
  assert.ok(
    taggedCount > googleRecords.length * 0.5,
    `Expected >50% Google families tagged, got ${taggedCount}/${googleRecords.length}`,
  );
});

test("inferLocalStyle does not blindly tag print handwriting or historical Unicode scripts as cursive script", () => {
  const patrick = inferLocalStyle({ family: "Patrick Hand" });
  assert.equal(patrick.tags.includes("script"), false);

  const handwritten = inferLocalStyle({ family: "Studio Handwritten" });
  assert.equal(handwritten.category, "handwriting");
  assert.equal(handwritten.tags.includes("script"), false);
  assert.ok(handwritten.tags.includes("handwritten"));

  const khitan = inferLocalStyle({ family: "Noto Serif Khitan Small Script" });
  assert.equal(khitan.category, "serif");
  assert.equal(khitan.tags.includes("script"), false);

  const marker = inferLocalStyle({ family: "Comic Marker" });
  assert.equal(marker.tags.includes("script"), false);
  assert.ok(marker.tags.includes("brush"));
});

test("All 213 Noto families have proper Latin or native script/symbol/emoji previews", () => {
  const notos = googleRecords.filter((f) => /^Noto\b/i.test(f.family));
  assert.ok(notos.length >= 210, `expected >= 210 Noto families, got ${notos.length}`);

  const latinNotos = new Set(["Noto Sans", "Noto Sans Display", "Noto Sans Mono", "Noto Serif", "Noto Serif Display"]);
  for (const f of notos) {
    const kind = scriptKindOf(f);
    const sample = scriptSampleText(f);
    if (latinNotos.has(f.family)) {
      assert.equal(kind, "latin", `${f.family} should be latin`);
    } else {
      assert.ok(sample && sample !== f.family, `${f.family} missing real native sample (got ${JSON.stringify(sample)})`);
    }
  }

  assert.equal(scriptKindOf(byFamily.get("Noto Rashi Hebrew")), "hebrew");
  assert.equal(scriptDir(byFamily.get("Noto Rashi Hebrew")), "rtl");
  assert.equal(scriptKindOf(byFamily.get("Noto Sans Display")), "latin");
  assert.equal(scriptKindOf(byFamily.get("Noto Sans Mono")), "latin");
  assert.equal(scriptKindOf(byFamily.get("Noto Serif Display")), "latin");
  assert.equal(scriptKindOf(byFamily.get("Noto Sans Adlam Unjoined")), "adlam");
  assert.equal(scriptDir(byFamily.get("Noto Sans Adlam Unjoined")), "rtl");
  assert.equal(scriptKindOf(byFamily.get("Noto Sans Symbols")), "symbols");
  assert.equal(scriptKindOf(byFamily.get("Noto Sans Symbols 2")), "symbols2");
  assert.equal(scriptKindOf(byFamily.get("Noto Sans Math")), "math");
  assert.equal(scriptKindOf(byFamily.get("Noto Music")), "music");
  assert.equal(scriptKindOf(byFamily.get("Noto Sans Balinese")), "balinese");

  for (const specialNoto of ["Noto Sans Gothic", "Noto Serif Tangut", "Noto Znamenny Musical Notation"]) {
    const f = byFamily.get(specialNoto);
    assert.ok(f, `missing ${specialNoto}`);
    assert.equal(scriptSubset(f), "other");
    const sample = scriptSampleText(f);
    assert.ok(sample && sample !== specialNoto);
    const href = googlePreviewCssHref(f);
    assert.match(href, /&text=/, `${specialNoto} should request native glyphs via &text=`);
  }

  const notoSans = byFamily.get("Noto Sans");
  assert.ok(notoSans);
  const notoSansHref = googlePreviewCssHref(notoSans);
  assert.match(notoSansHref, /family=Noto\+Sans:ital,wght@0,100\.\.900/, notoSansHref);
});
