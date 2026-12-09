import "../lib-ts-hooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const { colorKindOf, guessGoogleColorKind } = await import("../../src/lib/fonts/color-font.ts");
const { previewFallbackSample } = await import("../../src/lib/fonts/fallback.ts");
const { googlePreviewCssHref } = await import("../../src/lib/fonts/loader.ts");
const { isItalicOnlyFace } = await import("../../src/lib/fonts/axes.ts");

const root = process.cwd();
const readLocal = (rel) => readFileSync(join(root, rel), "utf8");
const FOX = "The quick brown fox jumps over the lazy dog";

test("v2.12.5 color display fonts never preview emoji and colorKind matches Google colorCapabilities", () => {
  const nonEmojiColor = [
    ["Bungee Spice", "colrv1"],
    ["Foldit", "colrv1"],
    ["Honk", "colrv1"],
    ["Nabla", "colrv1"],
    ["Kalnia Glaze", "colrv1"],
    ["Sixtyfour Convergence", "colrv1"],
    ["Bitcount Ink", "colrv1"],
    ["Aref Ruqaa Ink", "colrv1"],
    ["Reem Kufi Ink", "colrv1"],
    ["Bungee Tint", "colrv0"],
    ["Cairo Play", "colrv0"],
    ["Coral Pixels", "colrv0"],
    ["Reem Kufi Fun", "colrv0"],
  ];
  const arabicColor = new Set(["Aref Ruqaa Ink", "Reem Kufi Ink", "Cairo Play", "Reem Kufi Fun"]);
  for (const [family, expectedKind] of nonEmojiColor) {
    assert.equal(guessGoogleColorKind(family), expectedKind, family);
    assert.equal(colorKindOf({ family }), expectedKind, family);
    const sample = previewFallbackSample({ family, tags: ["color"], colorKind: expectedKind }, FOX);
    assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(sample), `${family} must never show emoji: ${sample}`);
    if (arabicColor.has(family)) {
      assert.match(sample, /[\u0600-\u06FF]/, `${family} should preview Arabic`);
    } else {
      assert.equal(sample, FOX, `${family} should preview Latin text, not emoji: ${sample}`);
    }
  }

  for (const mono of ["Kablammo", "Linefont", "Moirai One"]) {
    assert.equal(guessGoogleColorKind(mono), "none", mono);
    assert.equal(colorKindOf({ family: mono }), "none", mono);
    const sample = previewFallbackSample({ family: mono, tags: [] }, FOX);
    assert.equal(sample, FOX, `${mono} must not show emoji`);
  }

  // Real emoji fonts still preview emoji
  assert.match(previewFallbackSample({ family: "Noto Color Emoji", tags: ["emoji"], colorKind: "colrv1", script: "emoji" }, FOX), /😀/);
  assert.match(previewFallbackSample({ family: "Noto Emoji", tags: ["emoji"], colorKind: "none", script: "emoji" }, FOX), /😀/);
});

test("v2.12.5 non-400 static fonts, Molle italic-only, zero-Latin fonts, EAN13, and Noto specimens produce valid previews & CSS2 URLs", () => {
  // 4 HTTP-400 fixes: non-400 static weights & Molle italic-only
  assert.match(
    googlePreviewCssHref({ family: "Buda", weights: [300], italic: false, catalogVariable: false, variable: false }),
    /family=Buda:wght@300&/,
  );
  assert.match(
    googlePreviewCssHref({ family: "Sunflower", weights: [300, 500, 700], italic: false, catalogVariable: false, variable: false }),
    /family=Sunflower:wght@300&/,
  );
  assert.match(
    googlePreviewCssHref({ family: "UnifrakturCook", weights: [700], italic: false, catalogVariable: false, variable: false }),
    /family=UnifrakturCook:wght@700&/,
  );
  assert.match(
    googlePreviewCssHref({ family: "Molle", weights: [400], italic: true, catalogVariable: false, variable: false }),
    /family=Molle:ital@1&/,
  );
  assert.equal(isItalicOnlyFace({ source: "google", family: "Molle", variable: false, italic: true }), true);

  // Zero-Latin and specialized scripts preview native / valid glyphs
  assert.match(previewFallbackSample({ family: "Allkin", tags: [] }, FOX), /\uE000/);
  assert.equal(previewFallbackSample({ family: "Libre Barcode EAN13 Text", tags: [] }, FOX), "9780201379624");
  assert.match(previewFallbackSample({ family: "Chenla", tags: [] }, FOX), /[\u1780-\u17FF]/);
  assert.match(previewFallbackSample({ family: "Content", tags: [] }, FOX), /[\u1780-\u17FF]/);
  assert.match(previewFallbackSample({ family: "Karla Tamil Upright", tags: [] }, FOX), /[\u0B80-\u0BFF]/);
  assert.match(previewFallbackSample({ family: "Karla Tamil Inclined", tags: [] }, FOX), /[\u0B80-\u0BFF]/);
  assert.match(previewFallbackSample({ family: "Ponnala", tags: [] }, FOX), /[\u0C00-\u0C7F]/);
  assert.match(previewFallbackSample({ family: "Noto Sans Symbols", tags: ["symbols", "noto"] }, FOX), /☮/);
  assert.match(previewFallbackSample({ family: "Noto Sans Tamil Supplement", tags: ["noto"] }, FOX), /\u{11FC0}/u);
  assert.match(previewFallbackSample({ family: "Noto Sans Lycian", tags: ["noto"] }, FOX), /\u{10280}/u);
  assert.match(previewFallbackSample({ family: "Noto Serif Dives Akuru", tags: ["noto"] }, FOX), /\u{11900}/u);
  assert.match(previewFallbackSample({ family: "Noto Serif Dogra", tags: ["noto"] }, FOX), /\u{11800}/u);

  // Bilingual Latin+Indic family like Poppins still previews user Latin sample
  assert.equal(previewFallbackSample({ family: "Poppins", tags: [] }, FOX), FOX);
});

test("v2.12.5 FitSpecimen snap-back fix, honest Glyphs toast, and real-time Font Cache progress + Cancel wiring", () => {
  const card = readLocal("src/components/font-studio/font-card.tsx");
  const glyphs = readLocal("src/components/font-studio/glyph-map.tsx");
  const fontCacheRs = readLocal("src-tauri/src/font_cache.rs");
  const libRs = readLocal("src-tauri/src/lib.rs");
  const perms = readLocal("src-tauri/permissions/font-activate.toml");
  const nativeParse = readLocal("src/lib/fonts/native-parse.ts");
  const settings = readLocal("src/components/font-studio/desktop-settings.tsx");

  // FitSpecimen: sets chosen = lo when text still overflows at minFitPx
  assert.match(card, /const minFitPx = 11;[\s\S]*?chosen = lo;/);

  // Glyphs toast does not lie with Noto Emoji for other color fonts
  assert.doesNotMatch(glyphs, /Activate so Documents has Noto Emoji/);

  // Font cache delete progress & cancel wiring
  assert.match(fontCacheRs, /"font-cache-progress"/);
  assert.match(fontCacheRs, /pub fn cancel_font_cache_clean/);
  assert.match(fontCacheRs, /pub fn tally_stage_freed_bytes/);
  assert.match(libRs, /font_cache::cancel_font_cache_clean/);
  assert.match(perms, /"cancel_font_cache_clean"/);
  assert.match(nativeParse, /export async function listenFontCacheProgress/);
  assert.match(nativeParse, /export async function cancelFontCacheClean/);
  assert.match(settings, /data-testid="font-cache-progress-bar"/);
  assert.match(settings, /data-testid="font-cache-cancel-btn"/);
  assert.match(settings, /Cleaning…/);
});
