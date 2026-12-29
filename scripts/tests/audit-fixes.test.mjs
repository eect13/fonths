import "../lib-ts-hooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { primaryColorKind, guessGoogleColorKind, windowsColorNote } = await import("../../src/lib/fonts/color-font.ts");
const { tagsForGoogleFamily, inferLocalStyle } = await import("../../src/lib/fonts/style-tags.ts");
const { isoScriptToKind, sampleMatchesScript, scriptBadgeCode } = await import("../../src/lib/fonts/scripts.ts");
const { previewFallbackSample } = await import("../../src/lib/fonts/fallback.ts");
const { arabicPreviewLines, bilingualPreviewLines, ARABIC_PANGRAM } = await import("../../src/lib/fonts/arabic-preview.ts");
const { extractSpecialSampleFromCoverage } = await import("../../src/lib/fonts/cmap-script.ts");
const { PAIRING_PRESETS, suggestRandomIdealPair, suggestTopPairs } = await import("../../src/lib/fonts/pairing.ts");
const { googlePreviewTextQuery } = await import("../../src/lib/fonts/loader.ts");
const {
  glyphLabel,
  rawGlyphName,
  filterGlyphs,
  groupGlyphsByCategory,
  glyphScripts,
  filterCategoriesByScript,
  invisibleGlyphBadge,
} = await import("../../src/lib/fonts/glyph-map.ts");

test("primaryColorKind honors tablesScanned to avoid false-positive color uploads", () => {
  assert.equal(primaryColorKind([], "Noto Emoji Display", true), "none");
  assert.equal(primaryColorKind([], "Noto Color Emoji", true), "none");
  assert.equal(primaryColorKind([], "Noto Color Emoji", false), "colrv1");
  assert.equal(primaryColorKind(["colrv1"], "Any Display", true), "colrv1");
  assert.equal(guessGoogleColorKind("Noto Emoji"), "none");
  assert.equal(guessGoogleColorKind("Noto Color Emoji"), "colrv1");
  assert.equal(guessGoogleColorKind("Bungee Spice"), "colrv1");
});

test("windowsColorNote only mentions outline sidecar for compat-pack emoji families", () => {
  const emojiNote = windowsColorNote("colrv1", "google", "Noto Color Emoji");
  assert.match(emojiNote, /outline fallback/i);
  const spiceNote = windowsColorNote("colrv1", "google", "Bungee Spice");
  assert.doesNotMatch(spiceNote, /same-name outline fallback/i);
  const localNote = windowsColorNote("colrv1", "local", "MyColorFont");
  assert.match(localNote, /registered as it is/i);
});

test("style tags avoid false color tag on monochrome Noto Emoji and detect script/special tags", () => {
  const monoEmojiTags = tagsForGoogleFamily("Noto Emoji", "icons", []);
  assert.ok(monoEmojiTags.includes("emoji"));
  assert.ok(monoEmojiTags.includes("noto"));
  assert.equal(monoEmojiTags.includes("color"), false);

  const colorEmojiTags = tagsForGoogleFamily("Noto Color Emoji", "icons", ["color"]);
  assert.ok(colorEmojiTags.includes("emoji"));
  assert.ok(colorEmojiTags.includes("color"));

  assert.ok(tagsForGoogleFamily("Cairo", "sans", []).includes("arabic"));
  assert.ok(tagsForGoogleFamily("Libre Barcode 128", "display", []).includes("barcode"));
  assert.ok(tagsForGoogleFamily("Noto Sans Math", "icons", []).includes("math"));
  assert.ok(tagsForGoogleFamily("Noto Music", "icons", []).includes("music"));
});

test("scripts, badges, and fallback previews preserve native input and special samples", () => {
  assert.equal(isoScriptToKind("Arab"), "arabic");
  assert.equal(isoScriptToKind("Jpan"), "jp");
  assert.equal(isoScriptToKind("Deva"), "devanagari");
  assert.equal(scriptBadgeCode("arabic"), "AR");
  assert.equal(scriptBadgeCode("jp"), "日本語");
  assert.equal(scriptBadgeCode("latin"), null);

  assert.equal(sampleMatchesScript("arabic", "مرحبا"), true);
  assert.equal(sampleMatchesScript("arabic", "Hello"), false);
  assert.equal(sampleMatchesScript("emoji", "🚀 🎉"), true);

  assert.equal(
    previewFallbackSample({ family: "Cairo", tags: ["arabic"], script: "arabic" }, "خط عربي"),
    "خط عربي",
  );
  assert.match(
    previewFallbackSample({ family: "Material Symbols Outlined", tags: ["symbols"] }, "Abc"),
    /check_circle/,
  );
  assert.equal(
    previewFallbackSample(
      { family: "Custom Icons", tags: ["symbols"], customSample: "\uE001 \uE002 \uE003" },
      "Abc",
    ),
    "\uE001 \uE002 \uE003",
  );
});

test("arabicPreviewLines and bilingualPreviewLines cover Arabic and general non-Latin faces", () => {
  const arBilingual = arabicPreviewLines(
    { family: "Cairo", script: "arabic", coversLatin: true },
    "Quick fox",
  );
  assert.equal(arBilingual?.primary.text, ARABIC_PANGRAM);
  assert.equal(arBilingual?.primary.dir, "rtl");
  assert.equal(arBilingual?.secondary?.text, "Quick fox");
  assert.equal(arBilingual?.secondary?.dir, "ltr");

  const arOnly = arabicPreviewLines(
    { family: "Amiri Only", script: "arabic", coversLatin: false },
    "Quick fox",
  );
  assert.equal(arOnly?.secondary, undefined);

  const jpBilingual = bilingualPreviewLines(
    { family: "Noto Sans JP", script: "jp", coversLatin: true },
    "Design system",
  );
  assert.equal(jpBilingual?.primary.lang, "ja");
  assert.equal(jpBilingual?.secondary?.text, "Design system");
});

test("extractSpecialSampleFromCoverage extracts PUA icon glyphs when Latin is absent", () => {
  const puaCoverage = (cp) => cp >= 0xe000 && cp <= 0xe010;
  const sample = extractSpecialSampleFromCoverage(puaCoverage, "My Icon Pack");
  assert.ok(sample && sample.includes("\uE000"));

  const latinCoverage = (cp) => (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122);
  assert.equal(extractSpecialSampleFromCoverage(latinCoverage, "My Sans"), undefined);
});

test("pairing presets, mood filtering, suggestTopPairs, and non-400 body weights work", () => {
  assert.ok(PAIRING_PRESETS.length >= 16);

  const pool = [
    {
      id: "g:Playfair Display",
      family: "Playfair Display",
      source: "google",
      category: "serif",
      weights: [400, 700],
      italic: false,
      variable: false,
      tags: ["editorial", "didone"],
      popularity: 10,
      license: "free",
    },
    {
      id: "g:Inter",
      family: "Inter",
      source: "google",
      category: "sans",
      weights: [300, 500, 700],
      italic: false,
      variable: false,
      tags: ["neo-grotesque"],
      popularity: 1,
      license: "free",
    },
    {
      id: "g:JetBrains Mono",
      family: "JetBrains Mono",
      source: "google",
      category: "mono",
      weights: [400, 700],
      italic: false,
      variable: false,
      tags: ["coding"],
      popularity: 20,
      license: "free",
    },
    {
      id: "g:Space Grotesk",
      family: "Space Grotesk",
      source: "google",
      category: "sans",
      weights: [400, 700],
      italic: false,
      variable: false,
      tags: ["geometric"],
      popularity: 15,
      license: "free",
    },
  ];

  const top = suggestTopPairs({
    pool,
    lockHeading: true,
    lockBody: false,
    left: pool[0],
    mood: "editorial",
    leftSize: 48,
    rightSize: 18,
    leftWeight: 700,
    limit: 3,
  });
  assert.ok(top.length >= 2);
  const interPick = top.find((p) => p.body.id === "g:Inter");
  assert.ok(interPick);
  assert.equal(interPick.bodyWeight, 300);

  const rand = suggestRandomIdealPair({
    pool,
    leftSize: 48,
    rightSize: 18,
    mood: "technical",
    randomFn: () => 0.1,
  });
  assert.ok(rand && rand.heading && rand.body);
});

test("googlePreviewTextQuery includes Latin glyphs when non-Arabic script coversLatin=true", () => {
  const bilingualQuery = decodeURIComponent(
    googlePreviewTextQuery({ family: "Noto Sans JP", script: "jp", coversLatin: true }),
  );
  assert.match(bilingualQuery, /[ぁ-ん]/);
  assert.match(bilingualQuery, /The/);

  const monoScriptQuery = decodeURIComponent(
    googlePreviewTextQuery({ family: "Noto Sans JP", script: "jp", coversLatin: false }),
  );
  assert.match(monoScriptQuery, /[ぁ-ん]/);
  assert.equal(/[a-z]/i.test(monoScriptQuery), false);
});

test("glyphLabel, rawGlyphName, and filterGlyphs handle emoji names, technical names, and single-letter A", () => {
  assert.equal(glyphLabel({ cp: 0x1f600, char: "😀", name: "u1F600", gid: 1 }), "Grinning Face");
  assert.equal(glyphLabel({ cp: 0x41, char: "A", name: "A", gid: 2 }), "Latin Capital Letter A");
  assert.equal(
    glyphLabel({ cp: 0xe100, char: "\uE100", name: "uniE100", gid: 3 }),
    "Private Use Area U+E100",
  );
  assert.equal(rawGlyphName({ cp: 0x1f600, char: "😀", name: "emoji_u1f600", gid: 1 }), "emoji_u1f600");

  const entries = [
    { cp: 0x1f600, char: "😀", name: "u1F600", unicodeName: "Grinning Face", gid: 1 },
    { cp: 0x41, char: "A", name: "A", unicodeName: "Latin Capital Letter A", gid: 2 },
  ];
  assert.equal(filterGlyphs(entries, "😀").length, 1);
  assert.equal(filterGlyphs(entries, "face").length, 1);
  assert.equal(filterGlyphs(entries, "1f600").length, 1);
  assert.equal(filterGlyphs(entries, "latin").length, 1);
});

test("Allkin is classified as Icons with symbols tag across catalog and local inference", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const catalogJson = JSON.parse(
    readFileSync(resolve(here, "../../src/lib/fonts/google-catalog.json"), "utf8"),
  );
  const styleMap = JSON.parse(
    readFileSync(resolve(here, "../../src/lib/fonts/google-style.json"), "utf8"),
  );
  const row = catalogJson.families.find((r) => r[0] === "Allkin");
  assert.ok(row);
  assert.equal(row[1], "icons");
  assert.ok(Array.isArray(row[6]) && row[6].includes("symbols"));
  assert.ok(Array.isArray(styleMap.Allkin) && styleMap.Allkin.includes("symbols"));

  const inferred = inferLocalStyle({ family: "Allkin", fullName: "Allkin Regular" });
  assert.equal(inferred.category, "icons");
  assert.ok(inferred.tags.includes("symbols"));
});

test("groupGlyphsByCategory organizes glyphs like Google Fonts and prioritizes emoji/icon sets", () => {
  const mixed = [
    { cp: 0xe001, char: "\uE001", name: "uniE001", gid: 1 },
    { cp: 0x1f600, char: "😀", name: "u1F600", gid: 2 },
    { cp: 0x0627, char: "ا", name: "alef-ar", gid: 3 },
    { cp: 0x0391, char: "Α", name: "Alpha", gid: 4 },
    { cp: 0x0301, char: "\u0301", name: "acutecomb", gid: 5 },
    { cp: 0x200b, char: "\u200B", name: "uni200B", gid: 6 },
    { cp: 0x00a0, char: "\u00A0", name: "nbspace", gid: 7 },
    { cp: 0x0020, char: " ", name: "space", gid: 8 },
    { cp: 0x2192, char: "→", name: "arrowright", gid: 9 },
    { cp: 0x221e, char: "∞", name: "infinity", gid: 10 },
    { cp: 0x20ac, char: "€", name: "Euro", gid: 11 },
    { cp: 0x002c, char: ",", name: "comma", gid: 12 },
    { cp: 0x0037, char: "7", name: "seven", gid: 13 },
    { cp: 0x0061, char: "a", name: "a", gid: 14 },
    { cp: 0x0041, char: "A", name: "A", gid: 15 },
  ];
  const groups = groupGlyphsByCategory(mixed, "Inter");
  assert.deepEqual(
    groups.map((g) => g.label),
    [
      "Uppercase",
      "Lowercase",
      "Numbers",
      "Punctuation",
      "Currency",
      "Math",
      "Symbols",
      "Marks",
      "Whitespace",
      "Greek",
      "Arabic",
      "Emoji",
      "Icons & Private Use",
    ],
  );
  assert.equal(groups.reduce((sum, g) => sum + g.glyphs.length, 0), mixed.length);
  assert.equal(invisibleGlyphBadge(0x0020), "SP");
  assert.equal(invisibleGlyphBadge(0x00a0), "NBSP");
  assert.equal(invisibleGlyphBadge(0x200b), "ZWSP");
  assert.equal(invisibleGlyphBadge(0x0041), null);

  const scripts = glyphScripts(groups);
  assert.deepEqual(
    scripts.map((s) => s.label),
    ["Latin", "Greek", "Arabic"],
  );
  const latinOnlyCats = filterCategoriesByScript(groups, "latin");
  assert.equal(latinOnlyCats.every((c) => !["greek", "arabic", "emoji", "icons"].includes(c.id)), true);

  const casedGreek = [
    ...groups,
    { id: "greek-extra", label: "x", glyphs: [] },
  ];
  assert.ok(casedGreek);
  const greekWithLower = groupGlyphsByCategory([
    { cp: 0x0391, char: "Α", name: "Alpha", gid: 1 },
    { cp: 0x03b1, char: "α", name: "alpha", gid: 2 },
    { cp: 0x0041, char: "A", name: "A", gid: 3 },
  ]);
  assert.deepEqual(
    filterCategoriesByScript(greekWithLower, "greek").map((c) => c.label),
    ["Uppercase", "Lowercase"],
  );
  assert.equal(glyphScripts(groupGlyphsByCategory([{ cp: 0xe001, char: "\uE001", name: "g", gid: 1 }], "Allkin")).length, 0);

  const emojiFirst = groupGlyphsByCategory(mixed, "Noto Color Emoji");
  assert.equal(emojiFirst[0]?.id, "emoji");

  const iconsFirst = groupGlyphsByCategory(mixed, "Allkin");
  assert.equal(iconsFirst[0]?.id, "icons");

  const puaDominant = groupGlyphsByCategory(
    [
      { cp: 0x0020, char: " ", name: "space", gid: 1 },
      { cp: 0xe001, char: "\uE001", name: "g1", gid: 2 },
      { cp: 0xe002, char: "\uE002", name: "g2", gid: 3 },
      { cp: 0xe003, char: "\uE003", name: "g3", gid: 4 },
    ],
    "CustomFont",
  );
  assert.equal(puaDominant[0]?.id, "icons");
});

test("FontPicker, Playground, Inspector, and GlyphMap source contracts hold", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const pickerSrc = readFileSync(resolve(here, "../../src/components/font-studio/font-picker.tsx"), "utf8");
  const playgroundSrc = readFileSync(resolve(here, "../../src/components/font-studio/playground.tsx"), "utf8");
  const inspectorSrc = readFileSync(resolve(here, "../../src/components/font-studio/font-inspector.tsx"), "utf8");
  const glyphMapSrc = readFileSync(resolve(here, "../../src/components/font-studio/glyph-map.tsx"), "utf8");
  const loaderSrc = readFileSync(resolve(here, "../../src/lib/fonts/loader.ts"), "utf8");

  assert.equal(pickerSrc.includes("cssFamilyStack"), false);
  assert.match(pickerSrc, /filterFontsWithIndex/);
  assert.match(pickerSrc, /loadSystemFonts/);
  assert.match(pickerSrc, /if\s*\(!nextOpen\)\s*setQ\(""\)/);

  assert.equal(playgroundSrc.includes("playground-fontations-toggle"), false);
  assert.equal(playgroundSrc.includes("SkiaFontCanvas"), false);
  assert.match(inspectorSrc, /<SkiaFontCanvas/);
  const h2Block = inspectorSrc.match(/<h2[\s\S]*?<\/h2>/);
  assert.ok(h2Block);
  assert.equal(/fontFamily\s*:\s*stack/.test(h2Block[0]), false);

  assert.match(glyphMapSrc, /next\.glyphs\.some/);
  assert.match(glyphMapSrc, /\[fontId,\s*viewMode,\s*showStackedCategories,\s*inspectable\.length,\s*cellTarget\]/);
  assert.match(glyphMapSrc, /pinnedCatId/);
  assert.match(glyphMapSrc, /filterCategoriesByScript/);

  const rememberFaceFn = loaderSrc.slice(loaderSrc.indexOf("function rememberFace("), loaderSrc.indexOf("function replaceStaticIfVariable"));
  const rememberLocalFn = loaderSrc.slice(loaderSrc.indexOf("function rememberLocalFace("), loaderSrc.indexOf("const MAX_CSS"));
  assert.match(rememberFaceFn, /onGlobalFontLoadingDone\(\)/);
  assert.match(rememberLocalFn, /onGlobalFontLoadingDone\(\)/);

  const settingsSrc = readFileSync(resolve(here, "../../src/components/font-studio/desktop-settings.tsx"), "utf8");
  const cacheScopeBlock = settingsSrc.slice(
    settingsSrc.indexOf("const cacheScopeOpts"),
    settingsSrc.indexOf("const activationModeOpts"),
  );
  for (const unverified of ["Figma", "Affinity", "Corel", "LibreOffice"]) {
    assert.equal(cacheScopeBlock.includes(unverified), false, `Cache hygiene hints must not claim ${unverified}`);
  }

  const readme = readFileSync(resolve(here, "../../README.md"), "utf8");
  assert.match(readme, /docs\/screenshots\//);
  assert.match(readme, /docs\/ARCHITECTURE\.md/);
  assert.match(readme, /docs\/CHANGELOG\.md/);
  assert.match(readme, /website\//);
  assert.match(readme, /scripts\/tests\//);
  assert.match(readme, /Releases\//);
  assert.equal(existsSync(resolve(here, "../../.grok")), false);
  assert.equal(existsSync(resolve(here, "../../public/__grok")), false);
  assert.equal(existsSync(resolve(here, "../../server/middleware/grok-pwa.ts")), false);
  assert.equal(existsSync(resolve(here, "../../CONTRIBUTING.md")), true);
  assert.equal(existsSync(resolve(here, "../../SECURITY.md")), true);
  assert.equal(existsSync(resolve(here, "../../website/index.html")), true);
  assert.equal(existsSync(resolve(here, "../../website/styles.css")), true);
  assert.equal(existsSync(resolve(here, "../../website/app.js")), true);

  const ci = readFileSync(resolve(here, "../../.github/workflows/ci.yml"), "utf8");
  const releaseYml = readFileSync(resolve(here, "../../.github/workflows/release.yml"), "utf8");
  const pagesYml = readFileSync(resolve(here, "../../.github/workflows/pages.yml"), "utf8");
  const releaseNotesCfg = readFileSync(resolve(here, "../../.github/release.yml"), "utf8");
  const dependabot = readFileSync(resolve(here, "../../.github/dependabot.yml"), "utf8");
  assert.match(ci, /name:\s*Fonths CI/);
  assert.match(ci, /Fonths-Windows-x64-Setup/);
  assert.match(releaseYml, /Fonths-Windows-x64-Installers/);
  assert.match(pagesYml, /actions\/deploy-pages/);
  assert.match(releaseNotesCfg, /categories:/);
  assert.match(dependabot, /package-ecosystem:\s*"cargo"/);

  // Dec 15 CDN catalog freshness & script tag completeness checks
  const catalogJson = JSON.parse(readFileSync(resolve(here, "../../src/lib/fonts/google-catalog.json"), "utf8"));
  const styleJson = JSON.parse(readFileSync(resolve(here, "../../src/lib/fonts/google-style.json"), "utf8"));
  assert.match(catalogJson.updated, /^2026-12-15/);
  assert.equal(catalogJson.revisions["inter"], "2026-12-08");
  assert.equal(catalogJson.revisions["fraunces"], "2026-12-10");
  assert.equal(catalogJson.revisions["bricolage grotesque"], "2026-12-08");
  assert.equal(catalogJson.revisions["google sans"], "2026-12-08");
  assert.equal(catalogJson.revisions["roboto serif"], "2026-12-08");
  assert.ok(styleJson["Berkshire Swash"]?.includes("script"), "Berkshire Swash should carry script tag");
  assert.equal(styleJson["Gluten"]?.includes("script") ?? false, false, "Gluten must not carry script tag");
});

test("Human-critique UX, performance, leak, and Settings tab contracts hold", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const loaderSrc = readFileSync(resolve(here, "../../src/lib/fonts/loader.ts"), "utf8");
  const gridSrc = readFileSync(resolve(here, "../../src/components/font-studio/library-grid.tsx"), "utf8");
  const cardSrc = readFileSync(resolve(here, "../../src/components/font-studio/font-card.tsx"), "utf8");
  const sidebarSrc = readFileSync(resolve(here, "../../src/components/font-studio/sidebar.tsx"), "utf8");
  const inspectorSrc = readFileSync(resolve(here, "../../src/components/font-studio/font-inspector.tsx"), "utf8");
  const playgroundSrc = readFileSync(resolve(here, "../../src/components/font-studio/playground.tsx"), "utf8");
  const settingsSrc = readFileSync(resolve(here, "../../src/components/font-studio/desktop-settings.tsx"), "utf8");
  const pkg = JSON.parse(readFileSync(resolve(here, "../../package.json"), "utf8"));

  // 1. Blob URL leak fix on failed fallback FontFace.load()
  assert.match(loaderSrc, /try\s*\{\s*const face = new FontFace\([\s\S]*?await face\.load\(\);[\s\S]*?\}\s*catch\s*\(err\)\s*\{\s*URL\.revokeObjectURL\(url\);\s*throw err;\s*\}/);

  // 2. Scoped activated subscription in LibraryGrid + multi-select batch bar + keyboard nav
  assert.match(gridSrc, /scopeNeedsActivated\(s\.scope\)\s*\?\s*s\.activated\s*:\s*EMPTY_IDS/);
  assert.match(gridSrc, /data-testid="library-batch-bar"/);
  assert.match(gridSrc, /data-testid="batch-compare-btn"/);
  assert.match(gridSrc, /ArrowRight/);
  assert.match(gridSrc, /ArrowDown/);

  // 3. FontCard multi-select visuals + Compare in Playground context menu item
  assert.match(cardSrc, /data-testid="card-selected-badge"/);
  assert.match(cardSrc, /label:\s*"Compare in Playground"/);
  assert.match(cardSrc, /sendFontsToPlayground/);

  // 4. Playground bus wired to Inspector and Playground
  assert.equal(existsSync(resolve(here, "../../src/lib/fonts/playground-bus.ts")), true);
  assert.match(inspectorSrc, /data-testid="inspector-compare-playground"/);
  assert.match(playgroundSrc, /subscribePlaygroundTarget/);

  // 5. Sidebar single-pass tallyFonts (always populates License & Tags so collapsed sections stay visible!) + honest ProviderRefresh tooltip
  assert.match(sidebarSrc, /const current = tallyFonts\(viewed, customTags\);/);
  assert.equal(sidebarSrc.includes("const wantTags = tagsOpen"), false);
  assert.equal(sidebarSrc.includes("const wantLicense = licenseOpen"), false);
  assert.equal(sidebarSrc.includes("Downloads fonts only when you activate them"), false);

  // 6. Tabbed Settings (4 tabs) + Diagnostics 1-click Repair
  assert.match(settingsSrc, /data-testid="settings-tabs"/);
  assert.match(settingsSrc, /data-testid="settings-tab-general"/);
  assert.match(settingsSrc, /data-testid="settings-tab-library"/);
  assert.match(settingsSrc, /data-testid="settings-tab-cache"/);
  assert.match(settingsSrc, /data-testid="settings-tab-diagnostics"/);
  assert.match(settingsSrc, /testId:\s*"diagnostics-repair-incomplete-btn"/);
  assert.match(settingsSrc, /handleRepairIncomplete/);

  // 7. Unused @tanstack/router-plugin removed & Rust vf_policy.rs extracted
  assert.equal("@tanstack/router-plugin" in (pkg.devDependencies ?? {}), false);
  assert.equal(existsSync(resolve(here, "../../src-tauri/src/activate/vf_policy.rs")), true);
});

test("Typographer & graphic designer audit contracts hold (Tiers A, B, C)", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const loaderSrc = readFileSync(resolve(here, "../../src/lib/fonts/loader.ts"), "utf8");
  const inspectorSrc = readFileSync(resolve(here, "../../src/components/font-studio/font-inspector.tsx"), "utf8");
  const toolbarSrc = readFileSync(resolve(here, "../../src/components/font-studio/preview-toolbar.tsx"), "utf8");
  const playgroundSrc = readFileSync(resolve(here, "../../src/components/font-studio/playground.tsx"), "utf8");
  const glyphMapSrc = readFileSync(resolve(here, "../../src/components/font-studio/glyph-map.tsx"), "utf8");
  const cardSrc = readFileSync(resolve(here, "../../src/components/font-studio/font-card.tsx"), "utf8");
  const gridSrc = readFileSync(resolve(here, "../../src/components/font-studio/library-grid.tsx"), "utf8");
  const metricsSrc = readFileSync(resolve(here, "../../src/lib/fonts/metrics.ts"), "utf8");
  const osActivateSrc = readFileSync(resolve(here, "../../src/lib/fonts/os-activate.ts"), "utf8");

  // Tier A1: Latin Google Fonts preview query includes punctuation & custom typed chars
  const qLatin = decodeURIComponent(
    googlePreviewTextQuery({ family: "Inter", source: "google" }, "CAFÉ & CO. — $49"),
  );
  assert.ok(qLatin.includes("&"), "Latin preview must include ampersand");
  assert.ok(qLatin.includes("—"), "Latin preview must include em dash");
  assert.ok(qLatin.includes("$"), "Latin preview must include dollar sign");
  assert.ok(qLatin.includes("É"), "Latin preview must include custom typed diacritics");
  // Non-Latin cap remains <= 100
  const qArab = decodeURIComponent(
    googlePreviewTextQuery({ family: "Alexandria", source: "google" }, "CAFÉ & CO. — $49"),
  );
  assert.ok(qArab.length <= 100, `Arabic preview must remain <= 100 chars (got ${qArab.length})`);

  // Tier A1: non-400 static fallback uses defaultWeightForFont
  assert.match(loaderSrc, /const defWeight = defaultWeightForFont\(font\);/);
  assert.match(loaderSrc, /latinSourceUrls\(font\.family,\s*false,\s*defWeight\)/);

  // Tier A2 + A3: Inspector honest catalog-VF hint, italic Weights fetch, layered Escape
  assert.match(inspectorSrc, /data-testid="inspector-catalog-vf-hint"/);
  assert.match(inspectorSrc, /Variable on Google/);
  assert.match(inspectorSrc, /loadFontWeight\(cur,\s*w,\s*italicOn\)/);
  assert.match(inspectorSrc, /if\s*\(e\.defaultPrevented\)\s*return;/);

  // Tier A4 + B2: Playground Italic, clean CSS export, AutoTextarea ResizeObserver, Measure, Scale, Copy <link>
  assert.match(playgroundSrc, /italicTestId="playground-left-italic"/);
  assert.match(playgroundSrc, /italicTestId="playground-right-italic"/);
  assert.match(playgroundSrc, /st\.fontVariationSettings !== "normal"/);
  assert.match(playgroundSrc, /new ResizeObserver/);
  assert.match(playgroundSrc, /data-testid="playground-measure-group"/);
  assert.match(playgroundSrc, /data-testid="playground-scale-toggle"/);
  assert.match(playgroundSrc, /data-testid="playground-copy-google-link"/);

  // Tier B1: PreviewToolbar sort, case, weight, true size, group local families
  assert.match(toolbarSrc, /data-testid="toolbar-sort-btn"/);
  assert.match(toolbarSrc, /data-testid="toolbar-case-btn"/);
  assert.match(toolbarSrc, /data-testid="toolbar-weight-group"/);
  assert.match(toolbarSrc, /data-testid="toolbar-true-size-toggle"/);
  assert.match(toolbarSrc, /data-testid="toolbar-group-families-toggle"/);

  // Tier B3: Glyphs download-only handoff banner & optical metric guides
  assert.match(glyphMapSrc, /data-testid="glyphs-download-banner"/);
  assert.match(glyphMapSrc, /data-testid="glyph-guides-toggle"/);

  // Tier C1 + C2: Download-only, Google specimen link, clean card hover actions, no "On disk" preset pill, Filters popover, fit badge, batch upgrades, Ctrl+A, system hint
  const chipsSrc = readFileSync(resolve(here, "../../src/components/font-studio/search-chips.tsx"), "utf8");
  assert.match(osActivateSrc, /export async function downloadGoogleFamilyOnly/);
  assert.match(inspectorSrc, /data-testid="inspector-download-only-btn"/);
  assert.match(inspectorSrc, /data-testid="inspector-google-specimen-link"/);
  assert.match(cardSrc, /data-testid="card-fit-badge"/);
  assert.doesNotMatch(cardSrc, /data-testid="card-on-disk-icon"/);
  assert.match(cardSrc, /group-hover:opacity-100/);
  assert.match(cardSrc, /data-testid="card-cut-count"/);
  assert.match(metricsSrc, /if\s*\(v\s*===\s*"disk"\)/);
  assert.doesNotMatch(metricsSrc, /id:\s*"on-disk"/);
  assert.match(chipsSrc, /data-testid="search-filters-btn"/);
  assert.match(chipsSrc, /n\s*<\s*total/);
  assert.equal((toolbarSrc.match(/<DropdownMenuLabel>Sort<\/DropdownMenuLabel>/g) ?? []).length, 1);
  assert.match(gridSrc, /data-testid="batch-deactivate-btn"/);
  assert.match(gridSrc, /data-testid="batch-remove-collection-btn"/);
  assert.match(gridSrc, /data-testid="batch-new-collection-input"/);
  assert.match(gridSrc, /data-testid="system-search-hint"/);
  assert.match(gridSrc, /e\.key\.toLowerCase\(\)\s*===\s*"a"/);
});

test("Gidugu try-Add-first and unified Settled telemetry contracts hold", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const gdiTs = readFileSync(resolve(here, "../../src/lib/fonts/gdi-incapable.ts"), "utf8");
  const modRs = readFileSync(resolve(here, "../../src-tauri/src/activate/mod.rs"), "utf8");
  const cdnRs = readFileSync(resolve(here, "../../src-tauri/src/activate/cdn_sync.rs"), "utf8");
  const settledTs = readFileSync(resolve(here, "../../src/lib/fonts/settled-visibility.ts"), "utf8");
  const metricsTs = readFileSync(resolve(here, "../../src/lib/fonts/metrics.ts"), "utf8");
  const storeTs = readFileSync(resolve(here, "../../src/lib/fonts/store.ts"), "utf8");
  const osActivateTs = readFileSync(resolve(here, "../../src/lib/fonts/os-activate.ts"), "utf8");
  const cardTsx = readFileSync(resolve(here, "../../src/components/font-studio/font-card.tsx"), "utf8");
  const inspectorTsx = readFileSync(resolve(here, "../../src/components/font-studio/font-inspector.tsx"), "utf8");
  const sidebarTsx = readFileSync(resolve(here, "../../src/components/font-studio/sidebar.tsx"), "utf8");
  const settingsTsx = readFileSync(resolve(here, "../../src/components/font-studio/desktop-settings.tsx"), "utf8");

  // 1. Unified try-Add-first: hard table empty in TS + Rust; Gidugu + emoji in soft table
  assert.match(gdiTs, /KNOWN_GDI_SESSION_INCAPABLE[^=]*=\s*\[\];/);
  assert.match(modRs, /const KNOWN_GDI_SESSION_INCAPABLE:\s*&\[KnownGdiIncapableEntry\]\s*=\s*&\[\];/);
  assert.match(gdiTs, /SOFT_GDI_TRY_ADD_FIRST[\s\S]*?"Gidugu"[\s\S]*?"Noto Color Emoji"[\s\S]*?"Noto Emoji"/);
  assert.match(modRs, /const SOFT_GDI_TRY_ADD_FIRST[\s\S]*?"Gidugu"[\s\S]*?"Noto Color Emoji"[\s\S]*?"Noto Emoji"/);
  // is_emoji_session_family must stay emoji-only (never misclassify Gidugu)
  const emojiFn = modRs.slice(modRs.indexOf("fn is_emoji_session_family"), modRs.indexOf("fn is_emoji_session_family") + 320);
  assert.match(emojiFn, /contains\("emoji"\)/);
  // Fingerprint provenance in mod.rs + cdn_sync.rs
  assert.match(modRs, /fn dir_font_fingerprint/);
  assert.match(modRs, /write_marker_if_changed\(&family_settled_add_zero_marker\(dir\), &fp\)/);
  assert.match(cdnRs, /dir_has_settled_add_zero_provenance/);

  // 2. Unified visibility + cleanup across UI surfaces
  assert.match(settledTs, /export function isFamilyVisiblySettled/);
  assert.match(cardTsx, /isFamilyVisiblySettled\(/);
  assert.match(inspectorTsx, /isFamilyVisiblySettled\(/);
  assert.match(inspectorTsx, /data-testid="inspector-settled-badge"/);
  assert.match(sidebarTsx, /visibleSettledFamilies\(/);
  assert.match(sidebarTsx, /data-testid="sidebar-settled-btn"/);
  assert.match(settingsTsx, /data-testid="diagnostics-settled-row"/);

  // 3. Empty Documents\Fonths clears stale state; deletes drop settled names; status:settled search wired
  assert.doesNotMatch(osActivateTs, /if\s*\(!rows\.length\)\s*return\s+rows;/);
  assert.match(osActivateTs, /removeSettledFamilies\(/);
  assert.match(storeTs, /removeSettledFamilies:/);
  assert.match(storeTs, /setSettledFamilyProvider\(/);
  assert.match(metricsTs, /export function setSettledFamilyProvider/);
  assert.match(metricsTs, /"settled"/);
});
