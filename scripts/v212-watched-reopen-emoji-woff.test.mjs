import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fontDisplayName } from "../src/lib/fonts/axes.ts";
import {
  analyzeImportBatch,
  defaultImportSelection,
  filterImportFiles,
  filterOriginPathsByRule,
} from "../src/lib/fonts/import-options.ts";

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

  // 3. Sidebar Settled readout and Settled card badge show for un-activatable fonts (e.g. Gidugu)
  assert.match(sidebar, /const settledCount = useFontStore\(\(s\) => s\.settledFamilies\.length\);/);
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

  // 2. Sidebar counts line always renders Live · Settled · Google · Disk
  const sidebar = readLocal("src/components/font-studio/sidebar.tsx");
  assert.match(
    sidebar,
    /Live \{counts\.activated\.toLocaleString\(\)\} · Settled \{settledCount\.toLocaleString\(\)\} · Google/,
  );

  // 3. Emoji fast-path auto-heals legacy folders with install_compat_pack before settling
  const downloadsRs = readLocal("src-tauri/src/activate/downloads.rs");
  assert.match(
    downloadsRs,
    /if n == 0 && !repair_files_only\(&family\) && family_soft_try_add_then_settle\(&family\)[\s\S]*?install_compat_pack/,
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
  assert.match(folderTree, /if \(fontId\.startsWith\("g:"\) \|\| fontId\.startsWith\("l:"\)\)/);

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
