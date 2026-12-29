import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { fontDisplayName } from "../../src/lib/fonts/axes.ts";
import {
  analyzeImportBatch,
  defaultImportSelection,
  filterImportFiles,
  filterOriginPathsByRule,
} from "../../src/lib/fonts/import-options.ts";
import { computeLocalCutSlot, localSlotsCollide } from "../../src/lib/fonts/cut-slot.ts";
import { activateQueueIds } from "../../src/lib/fonts/activate-queue.mjs";

const root = process.cwd();
const readLocal = (rel) => readFileSync(join(root, rel), "utf8");

test("v2.12.0 fontDisplayName strips trailing Variable/VF for variable fonts and keeps static fullName", () => {
  assert.equal(fontDisplayName({ family: "Alpino Variable", variable: true }), "Alpino");
  assert.equal(fontDisplayName({ family: "Amulya VF", variable: true }), "Amulya");
  assert.equal(fontDisplayName({ family: "Inter", variable: true }), "Inter");
  assert.equal(
    fontDisplayName({ family: "Array", fullName: "Array Bold", variable: false }),
    "Array Bold",
  );
});

test("v2.12.0 local/watched multi-cut registration, local retry, reopen adoption, WOFF staging, and Emoji fixes", () => {
  const osActivate = readLocal("src/lib/fonts/os-activate.ts");
  const sidebar = readLocal("src/components/font-studio/sidebar.tsx");
  const card = readLocal("src/components/font-studio/font-card.tsx");
  const parseRs = readLocal("src-tauri/src/parse.rs");
  const winfontRs = readLocal("src-tauri/src/activate/winfont.rs");
  const modRs = readLocal("src-tauri/src/activate/mod.rs");
  const sessionRs = readLocal("src-tauri/src/activate/session.rs");

  // 1. Multi-cut local/watched fonts register per-file and never trigger Google disk-folder scan on single-font install
  assert.match(osActivate, /const perFaceLocal = font\.source === "local";/);
  assert.match(
    osActivate,
    /export async function installFontOnSystem[\s\S]*?if \(font\.source === "google"\)[\s\S]*?beginOwnedJob\("register"/,
  );
  assert.doesNotMatch(
    osActivate,
    /export async function installFontOnSystem[\s\S]*?startActivateOnDisk\(\[font\.family\]\)/,
  );

  // 2. Retry routes local/watched families back through local registration rather than retry_google_downloads
  assert.match(osActivate, /localToRetry/);
  assert.match(osActivate, /googleCapped/);

  // 3. Sidebar Settled readout and Settled card badge use unified visibleSettledFamilies / isFamilyVisiblySettled helpers
  assert.match(sidebar, /const settledList = useMemo\(\s*\(\) => visibleSettledFamilies\(settledFamilies, diskFamilySet, sessionSettledSet\),/);
  assert.match(sidebar, /const settledCount = settledList\.length;/);
  assert.match(card, /const settled = settledInStore && !activated;/);

  // 4. Card drag grip sits in top-left header corner without overlapping middle specimen text
  assert.match(card, /left-2 top-2 z-30/);
  assert.doesNotMatch(card, /left-1 top-1\/2/);

  // 5. Rust WOFF1/WOFF2 auto-decompression on GDI stage, watched-folder FaceMap family preservation, and Emoji compat fix
  assert.match(parseRs, /pub fn decode_woff_to_sfnt/);
  assert.match(modRs, /fn is_woff_file_intact/);
  assert.match(modRs, /crate::parse::decode_woff_to_sfnt/);
  assert.match(modRs, /NotoEmoji-Regular\.ttf/);
  assert.match(winfontRs, /path_to_family/);
  assert.match(winfontRs, /super::resolve_register_font_family\(&gdi, None\)/);
  assert.match(sessionRs, /upgrade_legacy_cbdt_color_emoji_dir/);
});

test("v2.12.1 multi-format duplicate detection (Prefer TTF vs Prefer OTF vs Keep all), always-visible sidebar counts & Emoji auto-heal", () => {
  // 1. Format duplicate detection across TTF/OTF/WOFF2/WOFF on the same face
  const mixedFiles = [
    { name: "Arial-Regular.ttf", size: 90_000 },
    { name: "Arial-Regular.otf", size: 88_000 },
    { name: "Arial-Regular.woff2", size: 42_000 },
    { name: "Arial-Regular.woff", size: 55_000 },
    { name: "Arial-Bold.ttf", size: 92_000 },
    { name: "Arial-Bold.otf", size: 91_000 },
  ];
  const analysis = analyzeImportBatch(mixedFiles, []);
  assert.equal(analysis.formatConflicts.length, 1);
  assert.equal(analysis.formatConflicts[0].familyLabel, "Arial");
  assert.deepEqual(analysis.formatConflicts[0].formats, ["ttf", "otf", "woff2", "woff"]);
  assert.equal(analysis.formatConflicts[0].duplicateFaceCount, 2);

  // When both TTF and OTF (plus web) are checked:
  const allFormatsEnabled = { ttf: true, otf: true, ttc: true, woff2: true, woff: true };
  const baseSel = defaultImportSelection(analysis, "watch");

  const keptTtf = filterImportFiles(mixedFiles, analysis, {
    ...baseSel,
    formats: allFormatsEnabled,
    formatDedupeMode: "prefer-ttf",
  });
  assert.deepEqual(keptTtf.files.map((f) => f.name), ["Arial-Regular.ttf", "Arial-Bold.ttf"]);

  const keptOtf = filterImportFiles(mixedFiles, analysis, {
    ...baseSel,
    formats: allFormatsEnabled,
    formatDedupeMode: "prefer-otf",
  });
  assert.deepEqual(keptOtf.files.map((f) => f.name), ["Arial-Regular.otf", "Arial-Bold.otf"]);

  const keptAll = filterImportFiles(mixedFiles, analysis, {
    ...baseSel,
    formats: allFormatsEnabled,
    formatDedupeMode: "keep-all",
  });
  assert.equal(keptAll.files.length, 6);

  // Strict watch rule honors formatDedupeMode across background rescans
  const keptWatchOtf = filterOriginPathsByRule(
    [
      "C:\\Fonts\\Arial-Regular.ttf",
      "C:\\Fonts\\Arial-Regular.otf",
      "C:\\Fonts\\Arial-Bold.ttf",
      "C:\\Fonts\\Arial-Bold.otf",
    ],
    "C:\\Fonts",
    {
      varStaticMode: "variable",
      formatDedupeMode: "prefer-otf",
      includeVariable: true,
      includeStatic: true,
      includeItalic: true,
      formats: allFormatsEnabled,
      autoActivate: false,
    },
    [],
    [90_000, 88_000, 92_000, 91_000],
  );
  assert.deepEqual(keptWatchOtf, [
    "C:\\Fonts\\Arial-Regular.otf",
    "C:\\Fonts\\Arial-Bold.otf",
  ]);

  // 2. Sidebar keeps full counts in Activated tooltip and shows conditional Skipped-by-Windows button when > 0
  const sidebar = readLocal("src/components/font-studio/sidebar.tsx");
  assert.doesNotMatch(sidebar, /Live \{counts\.activated\.toLocaleString\(\)\}/);
  assert.match(sidebar, /Live \$\{counts\.activated\.toLocaleString\(\)\}/);
  assert.match(sidebar, /Google \$\{counts\.gfonts\.toLocaleString\(\)\}/);
  assert.match(sidebar, /On disk \$\{diskCount\.toLocaleString\(\)\}/);
  assert.match(sidebar, /\{settledCount > 0 \? \(\s*<button[\s\S]*?data-testid="sidebar-settled-btn"/);

  // 3. Emoji fast-path auto-heals legacy folders with install_compat_pack before settling
  const downloadsRs = readLocal("src-tauri/src/activate/downloads.rs");
  assert.match(
    downloadsRs,
    /if n == 0\s*&& !repair_files_only\(&family\)\s*&& family_soft_try_add_then_settle\(&family\)\s*&& family\.to_ascii_lowercase\(\)\.contains\("emoji"\)[\s\S]*?install_compat_pack/,
  );

  // 4. Dialog exposes Duplicate formats section & 3-way Prefer TTF / Prefer OTF / Keep all controls
  const dlg = readLocal("src/components/font-studio/import-options-dialog.tsx");
  assert.match(dlg, /data-testid="import-format-conflicts"/);
  assert.match(dlg, /data-testid=\{`import-format-dedupe-\$\{opt\.mode\}`\}/);
});

test("v2.12.2 WOFF/WOFF2 lossless unpack notices and Watched Folder UX fixes", () => {
  const dlg = readLocal("src/components/font-studio/import-options-dialog.tsx");
  const folderTree = readLocal("src/components/font-studio/folder-tree.tsx");
  const grid = readLocal("src/components/font-studio/library-grid.tsx");
  const parseRs = readLocal("src-tauri/src/parse.rs");
  const libRs = readLocal("src-tauri/src/lib.rs");

  // 1. WOFF/WOFF2 lossless unpack notice + priority chain
  assert.match(dlg, /data-testid="import-woff-unpack-note"/);
  assert.match(dlg, /losslessly unpacked into temporary desktop copies/i);
  assert.match(dlg, /TTF &gt; OTF &gt; TTC &gt; WOFF2 &gt; WOFF/);

  // 2. Block nesting watched folders while keeping card drag-drop intact
  assert.match(folderTree, /Watched folders cannot be nested/);
  assert.match(folderTree, /if \(fontId\.startsWith\("g:"\) \|\| fontId\.startsWith\("l-"\) \|\| fontId\.startsWith\("l:"\)\)/);

  // 3. Confirm before Stop watching & Explorer reveal
  assert.match(folderTree, /Stop watching \$\{pendingDelete\?\.name \?\? noun\}\?/);
  assert.match(folderTree, /Open in Explorer/);
  assert.match(folderTree, /openWatchedFolderInExplorer/);

  // 4. Watched-folder bar Deactivate all + Open folder
  assert.match(grid, /data-testid="watched-deactivate-all"/);
  assert.match(grid, /data-testid="watched-open-folder-btn"/);

  // 5. Rust open_folder_in_explorer command
  assert.match(parseRs, /pub fn open_folder_in_explorer/);
  assert.match(libRs, /parse::open_folder_in_explorer/);

  // 6. Fontsource catalog completely removed across frontend, regen script & Rust binary
  const regenScript = readLocal("scripts/regen-shipped-catalogs.mjs");
  const modRs = readLocal("src-tauri/src/activate/mod.rs");
  const catalogTs = readLocal("src/lib/fonts/catalog.ts");
  assert.doesNotMatch(regenScript, /api\.fontsource\.org|fontsource-other/);
  assert.doesNotMatch(modRs, /fontsource-other\.json|fontsource_other_meta/);
  assert.doesNotMatch(catalogTs, /isFontsourceOnly|catalog === "other"/);
});

test("v2.12.3 normalized format dedupe, per-family WOFF2 fallback, rescan dedupe & Google CDN revision memory", () => {
  // 1. Normalized face-key dedupe handles filename variations across TTF/OTF/WOFF2/WOFF without conflating distinct weights
  const variedFiles = [
    { name: "Arial.otf", size: 88_000 },
    { name: "Arial-Regular.ttf", size: 90_000 },
    { name: "arial-regular-webfont.woff2", size: 42_000 },
    { name: "arial-v13-latin-400.woff", size: 55_000 },
    { name: "Alpino-Variable.ttf", size: 110_000 },
    { name: "Alpino[wght].woff2", size: 52_000 },
    { name: "Array-Bold.ttf", size: 92_000 },
    { name: "Array-Semibold.ttf", size: 91_000 },
  ];
  const allFormats = { ttf: true, otf: true, ttc: true, woff2: true, woff: true };
  const variedAnalysis = analyzeImportBatch(variedFiles, []);
  const variedKept = filterImportFiles(variedFiles, variedAnalysis, {
    ...defaultImportSelection(variedAnalysis, "watch"),
    formats: allFormats,
    formatDedupeMode: "prefer-ttf",
  });
  assert.deepEqual(
    variedKept.files.map((f) => f.name),
    ["Arial-Regular.ttf", "Alpino-Variable.ttf", "Array-Bold.ttf", "Array-Semibold.ttf"],
  );

  // 2. Per-family web fallback in mixed folder: FontA has TTF+WOFF2 (keeps TTF only), FontB is WOFF2-only (keeps FontB.woff2!)
  const mixedWebFolder = [
    { name: "FontA.ttf", size: 80_000 },
    { name: "FontA-webfont.woff2", size: 40_000 },
    { name: "FontB.woff2", size: 45_000 },
  ];
  const mixedAnalysis = analyzeImportBatch(mixedWebFolder, []);
  const mixedDefaults = defaultImportSelection(mixedAnalysis, "watch");
  assert.equal(mixedDefaults.formats.woff2, true);
  const mixedKept = filterImportFiles(mixedWebFolder, mixedAnalysis, mixedDefaults);
  assert.deepEqual(mixedKept.files.map((f) => f.name), ["FontA.ttf", "FontB.woff2"]);

  // 3. Rescan dedupe drops lower-priority format added later when higher-priority face is already imported
  const existing = [{ id: "l:arial-ttf", family: "Arial", variable: false, italic: false, fileName: "Arial-Regular.ttf" }];
  const lateOtfAndWoff2 = filterOriginPathsByRule(
    ["C:\\Fonts\\Arial.otf", "C:\\Fonts\\arial-regular-webfont.woff2"],
    "C:\\Fonts",
    {
      varStaticMode: "variable",
      formatDedupeMode: "prefer-ttf",
      includeVariable: true,
      includeStatic: true,
      includeItalic: true,
      formats: allFormats,
      autoActivate: false,
    },
    existing,
    [88_000, 42_000],
  );
  assert.deepEqual(lateOtfAndWoff2, []);

  // 4. Always show Format priority in Watched Folder dialog, bundle revisions in google-catalog.json, baseline CDN markers & remove legacy ARCHITECTURE-2.0.0.md
  const dlg = readLocal("src/components/font-studio/import-options-dialog.tsx");
  const gc = JSON.parse(readLocal("src/lib/fonts/google-catalog.json"));
  const cdnSyncRs = readLocal("src-tauri/src/activate/cdn_sync.rs");
  assert.match(dlg, /hasFormatConflicts \|\| isWatch/);
  assert.ok(gc.revisions && Object.keys(gc.revisions).length >= 1900);
  assert.match(cdnSyncRs, /fn bundled_google_revisions/);
  assert.match(cdnSyncRs, /dir_has_settled_add_zero_provenance/);
  assert.match(cdnSyncRs, /mark_cdn_refresh_pending/);
  assert.equal(existsSync(join(root, "docs/ARCHITECTURE-2.0.0.md")), false);

  // 5. Honest Italic display names, Upright-VF + static-italic keeping, and shorthand 700i / Italic/ detection
  assert.equal(
    fontDisplayName({
      source: "local",
      family: "Amulya Variable",
      variable: true,
      italic: false,
      fileName: "Amulya-Variable.ttf",
    }),
    "Amulya",
  );
  assert.equal(
    fontDisplayName({
      source: "local",
      family: "Amulya Variable",
      variable: true,
      italic: false, // Even if legacy DB missed OS/2 bit
      fileName: "Amulya-VariableItalic.ttf",
    }),
    "Amulya Italic",
  );
  assert.equal(
    fontDisplayName({
      source: "local",
      family: "Amulya",
      fullName: "Amulya Regular",
      variable: false,
      italic: true,
      fileName: "Amulya-Italic.ttf",
    }),
    "Amulya Italic",
  );

  // Upright Variable + Static Italic keeps static italics; Variable Italic suppresses static italics
  const uprightVfPack = [
    { name: "MyFont-Variable.ttf", size: 120_000 },
    { name: "MyFont-Regular.ttf", size: 70_000 },
    { name: "MyFont-Bold.ttf", size: 72_000 },
    { name: "MyFont-Italic.ttf", size: 71_000 },
  ];
  const uprightVfAnalysis = analyzeImportBatch(uprightVfPack, []);
  const keptUprightPlusItalic = filterImportFiles(
    uprightVfPack,
    uprightVfAnalysis,
    defaultImportSelection(uprightVfAnalysis, "watch"),
  );
  assert.deepEqual(
    keptUprightPlusItalic.files.map((f) => f.name),
    ["MyFont-Variable.ttf", "MyFont-Italic.ttf"],
  );

  const dualVfPack = [
    { name: "Amulya-Variable.ttf", size: 120_000 },
    { name: "Amulya-VariableItalic.ttf", size: 118_000 },
    { name: "Amulya-Regular.ttf", size: 70_000 },
    { name: "Amulya-Italic.ttf", size: 71_000 },
  ];
  const dualVfAnalysis = analyzeImportBatch(dualVfPack, []);
  const keptDualVf = filterImportFiles(
    dualVfPack,
    dualVfAnalysis,
    defaultImportSelection(dualVfAnalysis, "watch"),
  );
  assert.deepEqual(
    keptDualVf.files.map((f) => f.name),
    ["Amulya-Variable.ttf", "Amulya-VariableItalic.ttf"],
  );

  // Shorthand 700i + Italic/ subfolder detection and dedupe against BoldItalic.ttf
  const italicVariantFiles = [
    { name: "Inter-BoldItalic.ttf", size: 80_000 },
    { name: "Inter-700i.woff2", size: 42_000 },
    { name: "Bold.ttf", webkitRelativePath: "MyFont/Italic/Bold.ttf", size: 75_000 },
  ];
  const ivAnalysis = analyzeImportBatch(italicVariantFiles, []);
  assert.equal(ivAnalysis.italicCount, 3);
  const ivKept = filterImportFiles(italicVariantFiles, ivAnalysis, {
    ...defaultImportSelection(ivAnalysis, "watch"),
    formats: allFormats,
    formatDedupeMode: "prefer-ttf",
  });
  assert.deepEqual(
    ivKept.files.map((f) => f.name),
    ["Inter-BoldItalic.ttf", "Bold.ttf"],
  );
});

test("v2.12.3 watched folder complete family: keeps Narrow, Condensed, Slab, Book & distinct weights across import and activation", () => {
  const allFormats = { ttf: true, otf: true, ttc: true, woff2: true, woff: true };

  // 1. Variable without wdth axis must NOT drop Narrow / Condensed / Slab static weights.
  const narrowPack = [
    { name: "Arial-Variable.ttf", size: 120_000 },
    { name: "Arial-Regular.ttf", size: 70_000 },
    { name: "ArialNarrow-Regular.ttf", size: 65_000 },
    { name: "ArialNarrow-Bold.ttf", size: 66_000 },
    { name: "ArialNarrow-Italic.ttf", size: 67_000 },
  ];
  const narrowAnalysis = analyzeImportBatch(narrowPack, []);
  const narrowKept = filterImportFiles(
    narrowPack,
    narrowAnalysis,
    defaultImportSelection(narrowAnalysis, "watch"),
  );
  assert.deepEqual(
    narrowKept.files.map((f) => f.name),
    [
      "Arial-Variable.ttf",
      "ArialNarrow-Regular.ttf",
      "ArialNarrow-Bold.ttf",
      "ArialNarrow-Italic.ttf",
    ],
  );

  // 2. Roboto wght-only VF keeps Condensed & Slab while /static/ archive backup is still suppressed when VF has wdth.
  const robotoMixed = [
    { name: "Roboto-VariableFont_wght.ttf", size: 140_000 },
    { name: "RobotoCondensed-Regular.ttf", size: 70_000 },
    { name: "RobotoSlab-Bold.ttf", size: 75_000 },
    {
      name: "OpenSans-VariableFont_wdth,wght.ttf",
      webkitRelativePath: "OpenSans/OpenSans-VariableFont_wdth,wght.ttf",
      size: 160_000,
    },
    {
      name: "OpenSans_SemiCondensed-Regular.ttf",
      webkitRelativePath: "OpenSans/static/OpenSans_SemiCondensed-Regular.ttf",
      size: 80_000,
    },
  ];
  const robotoAnalysis = analyzeImportBatch(robotoMixed, []);
  const robotoKept = filterImportFiles(
    robotoMixed,
    robotoAnalysis,
    defaultImportSelection(robotoAnalysis, "watch"),
  );
  assert.deepEqual(
    robotoKept.files.map((f) => f.name),
    [
      "Roboto-VariableFont_wght.ttf",
      "RobotoCondensed-Regular.ttf",
      "RobotoSlab-Bold.ttf",
      "OpenSans-VariableFont_wdth,wght.ttf",
    ],
  );

  // 3. Distinct named weights (Book vs Regular, SemiLight vs Light, ExtraBlack vs Black) survive format dedupe.
  const weightFiles = [
    { name: "Futura-Regular.ttf", size: 60_000 },
    { name: "Futura-Book.otf", size: 58_000 },
    { name: "Futura-SemiLight.ttf", size: 59_000 },
    { name: "Futura-Light.ttf", size: 59_000 },
    { name: "Futura-ExtraBlack.ttf", size: 62_000 },
    { name: "Futura-Black.ttf", size: 62_000 },
  ];
  const weightAnalysis = analyzeImportBatch(weightFiles, []);
  const weightKept = filterImportFiles(weightFiles, weightAnalysis, {
    ...defaultImportSelection(weightAnalysis, "watch"),
    formats: allFormats,
    formatDedupeMode: "prefer-ttf",
  });
  assert.deepEqual(
    weightKept.files.map((f) => f.name),
    [
      "Futura-Regular.ttf",
      "Futura-Book.otf",
      "Futura-SemiLight.ttf",
      "Futura-Light.ttf",
      "Futura-ExtraBlack.ttf",
      "Futura-Black.ttf",
    ],
  );

  // 4. Activation cut-slots distinguish Arial Regular vs Arial Narrow vs Arial Narrow Bold vs Futura Book.
  const arialReg = {
    id: "l-ar",
    family: "Arial",
    fullName: "Arial Regular",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "free",
    fileName: "Arial.ttf",
    metrics: { upem: 2048, weightClass: 400, widthClass: 5 },
  };
  const arialNarrow = {
    id: "l-an",
    family: "Arial",
    fullName: "Arial Narrow",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "free",
    fileName: "ArialNarrow.ttf",
    metrics: { upem: 2048, weightClass: 400, widthClass: 3 },
  };
  const arialNarrowBold = {
    ...arialNarrow,
    id: "l-anb",
    fullName: "Arial Narrow Bold",
    weights: [700],
    fileName: "ArialNarrowBold.ttf",
  };
  const arialNarrowCopy = { ...arialNarrow, id: "l-an-dup" };
  const futuraBook = {
    id: "l-fb",
    family: "Futura",
    fullName: "Futura Book",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "free",
    fileName: "Futura-Book.ttf",
  };
  const futuraReg = {
    ...futuraBook,
    id: "l-fr",
    fullName: "Futura Regular",
    fileName: "Futura-Regular.ttf",
  };

  assert.notEqual(computeLocalCutSlot(arialReg), computeLocalCutSlot(arialNarrow));
  assert.notEqual(computeLocalCutSlot(arialNarrow), computeLocalCutSlot(arialNarrowBold));
  assert.notEqual(computeLocalCutSlot(futuraBook), computeLocalCutSlot(futuraReg));
  assert.equal(localSlotsCollide(arialReg, arialNarrow), false);
  assert.equal(localSlotsCollide(arialNarrow, arialNarrowBold), false);
  assert.equal(localSlotsCollide(futuraBook, futuraReg), false);
  assert.equal(localSlotsCollide(arialNarrow, arialNarrowCopy), true);
});

test("v2.12.3 watched folder header pre-scan, strict per-face & SHA-256 dedupe, and WebView2 unload eviction", () => {
  const allFormats = { ttf: true, otf: true, ttc: true, woff2: true, woff: true };

  // 1. Cryptic 8.3 filenames classified via real OpenType headers (`parsedFamily`, `parsedWidthClass`, `parsedWeight`).
  const crypticBatch = [
    {
      name: "ARIAL.TTF",
      size: 100_000,
      parsedFamily: "Arial",
      parsedWeight: 400,
      parsedWidthClass: 5,
      parsedItalic: false,
      parsedVariable: false,
      parsedChecksum: "hash-arial-reg",
    },
    {
      name: "ARIALN.TTF",
      size: 95_000,
      parsedFamily: "Arial Narrow",
      parsedWeight: 400,
      parsedWidthClass: 3,
      parsedItalic: false,
      parsedVariable: false,
      parsedChecksum: "hash-arial-narrow",
    },
    {
      name: "ARIALNB.TTF",
      size: 96_000,
      parsedFamily: "Arial Narrow",
      parsedWeight: 700,
      parsedWidthClass: 3,
      parsedItalic: false,
      parsedVariable: false,
      parsedChecksum: "hash-arial-narrow-bold",
    },
    // Same-extension duplicate copy inside Backup/ with different filename & size AND a copy of identical checksum under different name.
    {
      name: "Inter-Bold.ttf",
      webkitRelativePath: "Inter/Inter-Bold.ttf",
      size: 80_000,
      parsedFamily: "Inter",
      parsedWeight: 700,
      parsedItalic: false,
      parsedVariable: false,
      parsedChecksum: "hash-inter-bold",
    },
    {
      name: "Inter_Bold_Reexport.ttf",
      webkitRelativePath: "Inter/backup/Inter_Bold_Reexport.ttf",
      size: 79_500,
      parsedFamily: "Inter",
      parsedWeight: 700,
      parsedItalic: false,
      parsedVariable: false,
      parsedChecksum: "hash-inter-bold-reexport",
    },
    {
      name: "RenamedIdenticalCopy.otf",
      webkitRelativePath: "Inter/old/RenamedIdenticalCopy.otf",
      size: 80_000,
      parsedFamily: "Inter Copy",
      parsedWeight: 700,
      parsedItalic: false,
      parsedVariable: false,
      parsedChecksum: "hash-inter-bold",
    },
  ];
  const crypticAnalysis = analyzeImportBatch(crypticBatch, []);
  const crypticKept = filterImportFiles(crypticBatch, crypticAnalysis, {
    ...defaultImportSelection(crypticAnalysis, "watch"),
    formats: allFormats,
    formatDedupeMode: "prefer-ttf",
  });
  assert.deepEqual(
    crypticKept.files.map((f) => f.name),
    ["ARIAL.TTF", "ARIALN.TTF", "ARIALNB.TTF", "Inter-Bold.ttf"],
  );

  // 2. Rescan with existing Inter Bold .ttf blocks another .ttf OR .otf of the same face.
  const existingLocals = [
    {
      id: "l-ib",
      family: "Inter",
      weights: [700],
      italic: false,
      variable: false,
      fileName: "Inter-Bold.ttf",
      checksum: "hash-inter-bold",
    },
  ];
  const rescanBatch = [
    {
      name: "Inter_Bold_Second.ttf",
      size: 80_100,
      parsedFamily: "Inter",
      parsedWeight: 700,
      parsedItalic: false,
      parsedVariable: false,
    },
    {
      name: "Inter-SemiBold.ttf",
      size: 80_200,
      parsedFamily: "Inter",
      parsedWeight: 600,
      parsedItalic: false,
      parsedVariable: false,
    },
  ];
  const rescanAnalysis = analyzeImportBatch(rescanBatch, existingLocals);
  const rescanKept = filterImportFiles(rescanBatch, rescanAnalysis, {
    ...defaultImportSelection(rescanAnalysis, "watch"),
    formats: allFormats,
    formatDedupeMode: "prefer-ttf",
    dedupeExistingFormats: true,
  });
  assert.deepEqual(
    rescanKept.files.map((f) => f.name),
    ["Inter-SemiBold.ttf"],
  );

  // 3. Evict WebView2 FontFaces before GDI unload + zero-mmap font_protocol cache + retry on failed watch parse.
  const osActivate = readLocal("src/lib/fonts/os-activate.ts");
  const watchFolder = readLocal("src/lib/fonts/watch-folder.ts");
  const store = readLocal("src/lib/fonts/store.ts");
  const hydrate = readLocal("src/lib/fonts/hydrate.ts");
  const activateRs = readLocal("src-tauri/src/activate/mod.rs");
  assert.match(osActivate, /evictFamilyPreview\(font\.family\)/);
  assert.match(osActivate, /unloadLocalFont\(font\.id\)/);
  assert.match(watchFolder, /enrichLikesWithNativeHeaders/);
  assert.match(watchFolder, /notifyWatchFailures/);
  assert.match(store, /failedPaths/);
  assert.match(store, /existingByChecksum/);

  // 4. One-go batched registration, per-cut unload, progress-aware unload timeout, and rival queue parity.
  assert.match(osActivate, /registerLocalBatchOnSystem/);
  assert.match(osActivate, /"register_font_paths"/);
  assert.match(osActivate, /"unload_font_cut"/);
  assert.match(activateRs, /pub async fn register_font_paths/);
  assert.match(activateRs, /pub fn unload_font_cut/);
  assert.match(hydrate, /registerLocalBatchOnSystem/);
  assert.match(store, /getLastRemoveProgressAt/);

  const gInter = { id: "g:Inter", family: "Inter", source: "google", weights: [400, 700], italic: false, variable: false };
  const lInter = { id: "l-inter", family: "Inter", source: "local", weights: [400], italic: false, variable: false };
  const lCustomReg = { id: "l-cust-reg", family: "Custom", fullName: "Custom Regular", source: "local", weights: [400], italic: false, variable: false };
  const lCustomBold = { id: "l-cust-bold", family: "Custom", fullName: "Custom Bold", source: "local", weights: [700], italic: false, variable: false };
  const queueState = {
    activatedSet: new Set(["g:Inter", "l-cust-reg"]),
    pendingSet: new Set(),
    pendingDeactivateSet: new Set(),
    settledFamilySet: new Set(),
    localFonts: [lInter, lCustomReg, lCustomBold],
    googleFonts: [gInter],
  };
  assert.deepEqual(
    activateQueueIds(["l-inter", "l-cust-bold"], queueState),
    ["l-cust-bold"],
  );
});
