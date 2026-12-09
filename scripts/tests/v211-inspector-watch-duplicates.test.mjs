import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  analyzeImportBatch,
  classifyFontFile,
  dedupeWatchedBatch,
  defaultImportSelection,
  filterImportFiles,
  filterOriginPathsByRule,
  loadSavedImportRule,
  requestImportOptions,
  resolveImportOptions,
  saveImportRule,
  selectionFromSavedRule,
  toSavedImportRule,
} from "../../src/lib/fonts/import-options.ts";
import { findImportGoogleCollisions, guessFamilyFromFileName } from "../../src/lib/fonts/import-collision.ts";
import { folderDeleteImpact } from "../../src/lib/fonts/store/folder-helpers.ts";
import {
  crossSourceFamilyDuplicateGroups,
  exactHashDuplicateGroups,
  familyDuplicateHideIds,
  pickKeepFont,
} from "../../src/lib/fonts/store/duplicate-pure.ts";

const root = process.cwd();
const readLocal = (rel) => readFileSync(join(root, rel), "utf8");

test("Inspector exposes unified Weights tab for multi-weight / sibling static families without violating protected contracts", () => {
  const inspector = readLocal("src/components/font-studio/font-inspector.tsx");
  assert.match(inspector, /type PreviewMode = "sample" \| "weights" \| "opentype" \| "custom"/);
  assert.match(inspector, /label:\s*"Weights"/);
  assert.match(inspector, /data-testid="inspector-weights-preview"/);
  assert.match(inspector, /weightPreviewRows\.map/);
  assert.doesNotMatch(inspector, /const WATERFALL/);
});

test("Watched Folder Smart Import skips width/optical statics, infers family from parent folder for pure-style filenames, guards size=0 dedupe, defaults autoActivate=false, and fixes sync/cancel loops", () => {
  const genericReg = classifyFontFile(
    { name: "Regular.ttf", size: 90_000, webkitRelativePath: "MyBrand/static/Regular.ttf" },
    0,
  );
  assert.equal(genericReg.familyKey, "mybrand");
  assert.equal(genericReg.familyLabel, "My Brand");

  // Unknown-size (0) files across distinct folders must NEVER be collapsed by dedupeWatchedBatch
  const zeroSizeDistinct = dedupeWatchedBatch([
    { name: "Regular.ttf", size: 0, webkitRelativePath: "FontA/Regular.ttf" },
    { name: "Regular.ttf", size: 0, webkitRelativePath: "FontB/Regular.ttf" },
  ]);
  assert.equal(zeroSizeDistinct.keptIndices.length, 2);
  assert.equal(zeroSizeDistinct.duplicateCount, 0);

  const batch = [
    {
      name: "OpenSans-VariableFont_wdth,wght.ttf",
      size: 420_000,
      webkitRelativePath: "OpenSans/OpenSans-VariableFont_wdth,wght.ttf",
    },
    {
      name: "OpenSans-Regular.ttf",
      size: 110_000,
      webkitRelativePath: "OpenSans/static/OpenSans-Regular.ttf",
    },
    {
      name: "OpenSans_Condensed-Bold.ttf",
      size: 115_000,
      webkitRelativePath: "OpenSans/static/OpenSans_Condensed-Bold.ttf",
    },
    {
      name: "OpenSans_SemiCondensed-Italic.ttf",
      size: 118_000,
      webkitRelativePath: "OpenSans/static/OpenSans_SemiCondensed-Italic.ttf",
    },
    {
      name: "InterVariable.ttf",
      size: 510_000,
      webkitRelativePath: "Inter/InterVariable.ttf",
    },
    {
      name: "Inter_24pt-Bold.ttf",
      size: 140_000,
      webkitRelativePath: "Inter/static/Inter_24pt-Bold.ttf",
    },
    {
      name: "Lora-Regular.ttf",
      size: 90_000,
      webkitRelativePath: "Lora/Lora-Regular.ttf",
    },
    {
      name: "Lora-Bold.ttf",
      size: 92_000,
      webkitRelativePath: "Lora/Lora-Bold.ttf",
    },
  ];

  const analysis = analyzeImportBatch(batch, []);
  const watchSel = defaultImportSelection(analysis, "watch");
  assert.equal(watchSel.varStaticMode, "variable");
  assert.equal(watchSel.autoActivate, false);

  const uploadSel = defaultImportSelection(analysis);
  assert.equal(uploadSel.autoActivate, true);

  const nullRuleWatch = selectionFromSavedRule(analysis, null, "watch");
  assert.equal(nullRuleWatch.autoActivate, false);

  const filtered = filterImportFiles(batch, analysis, watchSel);
  assert.deepEqual(
    filtered.files.map((f) => f.name),
    ["OpenSans-VariableFont_wdth,wght.ttf", "InterVariable.ttf", "Lora-Regular.ttf", "Lora-Bold.ttf"],
  );

  // Also verify watch-folder.ts algorithm fixes
  const watchTs = readLocal("src/lib/fonts/watch-folder.ts");
  assert.match(watchTs, /let autoActivate = existing\?\.autoActivate \?\? false;/);
  assert.doesNotMatch(watchTs, /if \(shouldPromptImportOptions\(analysis\)\)/);
  assert.match(watchTs, /if \(!importCancelled\) \{\s*void refreshWatchedFolders\(\);\s*\}/);
  assert.match(watchTs, /await removeLocalFontsBatch\(staleIds, \{ deleteFromDisk: false \}\)/);
  assert.match(watchTs, /await removeLocalFontsBatch\(replaceIds, \{ deleteFromDisk: false \}\)/);
});

test("Duplicates enforces exact byte-identical Local <-> Local PLUS System > Google Fonts > Local cross-source priority", async () => {
  const baseBold = {
    id: "l:bold",
    family: "Brand",
    fullName: "Brand Bold",
    fileName: "Brand-Bold.ttf",
    source: "local",
    weights: [700],
    italic: false,
    variable: false,
    checksum: "sha-exact-1",
    fileSize: 120_000,
    glyphCount: 412,
    kerningKey: "kern-a",
  };
  const sameStyleDiffBytes = {
    ...baseBold,
    id: "l:diff-bytes",
    checksum: "sha-exact-2",
    fileSize: 120_000,
  };
  const boldWide = {
    ...baseBold,
    id: "l:bold-wide",
    fullName: "Brand Bold Wide",
    fileName: "Brand-BoldWide.ttf",
    checksum: "sha-wide",
  };
  const googleSameName = {
    id: "g:brand",
    family: "Brand",
    source: "google",
    weights: [400, 700],
    italic: false,
    variable: false,
  };
  const googleOpenSans = {
    id: "g:opensans",
    family: "Open Sans",
    source: "google",
    weights: [400, 700],
    italic: false,
    variable: false,
  };
  const systemSameName = {
    id: "s:brand",
    family: "Brand",
    source: "system",
    weights: [400, 700],
    italic: false,
    variable: false,
  };
  const systemOpenSans = {
    id: "s:opensans",
    family: "Open Sans",
    source: "system",
    weights: [400],
    italic: false,
    variable: false,
  };
  const exactByteDup = {
    ...baseBold,
    id: "l:exact-dup",
    fileName: "Copy of Brand-Bold.ttf",
    checksum: "sha-exact-1",
  };

  // familyDuplicateHideIds enforces System > Google > Local plus exact SHA-256 local dupes
  const hiddenNoCatalog = familyDuplicateHideIds(
    [baseBold, sameStyleDiffBytes, boldWide, exactByteDup],
    [],
    [],
  );
  assert.deepEqual(hiddenNoCatalog, ["l:exact-dup"]);

  const hiddenWithCatalog = familyDuplicateHideIds(
    [baseBold, sameStyleDiffBytes, boldWide, exactByteDup],
    [googleSameName, googleOpenSans],
    [systemSameName, systemOpenSans],
  );
  assert.deepEqual(hiddenWithCatalog.sort(), [
    "g:brand",
    "g:opensans",
    "l:bold",
    "l:bold-wide",
    "l:diff-bytes",
    "l:exact-dup",
  ].sort());

  // exactHashDuplicateGroups returns ONLY exact checksum groups for Local <-> Local
  const { groups: exactGroups } = exactHashDuplicateGroups(
    [baseBold, sameStyleDiffBytes, boldWide, exactByteDup],
  );
  assert.equal(exactGroups.length, 1);
  assert.equal(exactGroups[0].reason, "checksum");
  assert.deepEqual(
    exactGroups[0].fonts.map((f) => f.id),
    ["l:bold", "l:exact-dup"],
  );

  // crossSourceFamilyDuplicateGroups detects System <-> Google <-> Local with Keep = System > Google > Local
  const cross = crossSourceFamilyDuplicateGroups(
    [baseBold],
    [googleSameName, googleOpenSans],
    [systemSameName, systemOpenSans],
  );
  assert.equal(cross.length, 2);
  assert.equal(pickKeepFont(cross[0])?.source, "system");
  assert.equal(pickKeepFont(cross[1])?.source, "system");

  const crossGoogleLocal = crossSourceFamilyDuplicateGroups(
    [baseBold],
    [googleSameName],
    [],
  );
  assert.equal(crossGoogleLocal.length, 1);
  assert.equal(pickKeepFont(crossGoogleLocal[0])?.source, "google");

  const finderTsx = readLocal("src/components/font-studio/duplicate-finder.tsx");
  assert.match(finderTsx, /data-testid="dup-filter-binary"/);
  assert.match(finderTsx, /data-testid="dup-filter-family"/);
  assert.match(finderTsx, /loadSystemFonts\(\)/);

  const engine = readLocal("src/lib/fonts/store/duplicate-engine.ts");
  assert.match(engine, /if \(!res \|\| res\.diffs !== 0\) continue;/);
  assert.doesNotMatch(engine, /local-fam:/);
});

test("Smart Import conflict list renders ALL conflicting Variable & Static families (no 8-item cutoff) and GDI uses isolated copy staging", () => {
  const dlg = readLocal("src/components/font-studio/import-options-dialog.tsx");
  assert.match(dlg, /data-testid="import-conflicts-list"/);
  assert.doesNotMatch(dlg, /varStaticConflicts\.slice\(0,\s*8\)/);

  const modRs = readLocal("src-tauri/src/activate/mod.rs");
  assert.doesNotMatch(modRs, /fs::hard_link\(src, &dest\)/);
  assert.match(modRs, /copy_with_lock_retry\(src, &tmp\)/);
});

test("NSIS hooks.nsh uses valid backtick PowerShell escaping & guards empty MAINBINARYNAME, and local activation uses mode='register'", () => {
  const hooks = readLocal("src-tauri/windows/hooks.nsh");
  assert.doesNotMatch(hooks, /''\$\{exeName\}''/);
  assert.match(hooks, /\[string\]::IsNullOrWhiteSpace\('\$\{exeName\}'\)/);
  assert.match(hooks, /\$\$procs = Get-Process -Name '\$\{exeName\}'/);
  assert.match(hooks, /!ifdef MAINBINARYNAME/);

  const osActivate = readLocal("src/lib/fonts/os-activate.ts");
  assert.match(osActivate, /const nextMode = next\.font\.source === "local" \? "register" : "download"/);
  assert.match(osActivate, /setSessionBootPollStarter\(\(\) => startGooglePoll\("register"\)\)/);

  const downloadBar = readLocal("src/components/font-studio/download-bar.tsx");
  assert.match(downloadBar, /: job\.mode === "download" && job\.running/);
  assert.match(downloadBar, /Activating \$\{processed\.toLocaleString\(\)\}/);
});

test("Local desktop live preview launcher exists and is wired in package.json", () => {
  assert.equal(existsSync(join(root, "scripts/preview-desktop.mjs")), true);
  const pkg = JSON.parse(readLocal("package.json"));
  assert.equal(pkg.scripts["preview:desktop"], "node scripts/preview-desktop.mjs");
});

test("Smart Import per-family & per-file toggles round-trip cleanly through SavedImportRule", () => {
  const files = [
    { name: "Inter-Regular.ttf", size: 90_000, webkitRelativePath: "Inter/Inter-Regular.ttf" },
    { name: "Inter-Bold.ttf", size: 95_000, webkitRelativePath: "Inter/Inter-Bold.ttf" },
    { name: "Lora-Regular.ttf", size: 80_000, webkitRelativePath: "Lora/Lora-Regular.ttf" },
  ];
  const analysis = analyzeImportBatch(files, []);
  const sel = {
    ...defaultImportSelection(analysis, "watch"),
    excludeFamilies: ["lora"],
    excludeFiles: ["inter/inter-bold.ttf"],
  };
  const filtered = filterImportFiles(files, analysis, sel);
  assert.deepEqual(filtered.files.map((f) => f.name), ["Inter-Regular.ttf"]);

  const saved = toSavedImportRule(sel);
  assert.deepEqual(saved.excludeFamilies, ["lora"]);
  assert.deepEqual(saved.excludeFiles, ["inter/inter-bold.ttf"]);

  const rehydrated = selectionFromSavedRule(analysis, saved, "watch");
  assert.deepEqual(rehydrated.excludeFamilies, ["lora"]);
  assert.deepEqual(rehydrated.excludeFiles, ["inter/inter-bold.ttf"]);

  const paths = [
    "D:\\Fonts\\Inter\\Inter-Regular.ttf",
    "D:\\Fonts\\Inter\\Inter-Bold.ttf",
    "D:\\Fonts\\Lora\\Lora-Regular.ttf",
  ];
  assert.deepEqual(
    filterOriginPathsByRule(paths, "D:\\Fonts", saved, [], [90_000, 95_000, 80_000]),
    ["D:\\Fonts\\Inter\\Inter-Regular.ttf"],
  );

  const dlg = readLocal("src/components/font-studio/import-options-dialog.tsx");
  assert.match(dlg, /data-testid="import-fonts-checklist"/);
  assert.match(dlg, /data-testid="import-font-search"/);
  assert.match(dlg, /data-testid="import-select-all"/);
  assert.match(dlg, /data-testid="import-deselect-all"/);
});

test("Collision detector ignores catalog-only Google Fonts, flags only real active/disk/system/local collisions, and uses unified parser", () => {
  assert.equal(guessFamilyFromFileName("InterVF.ttf"), "Inter");
  assert.equal(guessFamilyFromFileName("Inter[opsz,wght].ttf"), "Inter");

  const googleFonts = [
    { id: "g:abel", family: "Abel", category: "sans", weights: [400], italic: false, source: "google", variable: false, license: "free" },
    { id: "g:inter", family: "Inter", category: "sans", weights: [400], italic: false, source: "google", variable: true, license: "free" },
  ];
  const files = [
    { name: "Abel-Regular.ttf", size: 50_000 }, // catalog-only -> NOT a real collision
    { name: "InterVF.ttf", size: 120_000 }, // active Google VF -> real collision
    { name: "Regular.ttf", size: 70_000, webkitRelativePath: "LocalCustom/Regular.ttf" }, // existing local -> real collision
  ];
  const localFonts = [
    { id: "l:lc", family: "LocalCustom", category: "sans", weights: [400], italic: false, source: "local", variable: false, license: "free" },
  ];
  const { collisions, collidingFileIndices } = findImportGoogleCollisions(
    files,
    googleFonts,
    new Set(["g:inter"]),
    new Set(["inter"]),
    localFonts,
    [],
  );
  assert.deepEqual(collisions.map((c) => c.familyName), ["Inter", "LocalCustom"]);
  assert.deepEqual([...collidingFileIndices], [1, 2]);
});

test("Nested watched folders, background scope safety, TTC/dup path-face linking, and nested stop-watching isolation", () => {
  const watchTs = readLocal("src/lib/fonts/watch-folder.ts");
  const storeTs = readLocal("src/lib/fonts/store.ts");

  // Background refresh never hijacks active view scope and excludes self paths from local collision
  assert.match(watchTs, /focusCollection:\s*false/);
  assert.match(watchTs, /const (?:otherLocals|latestOtherLocals) = (?:store|latest)\.localFonts\.filter/);

  // importOriginPaths keys by (normOrigin(path), faceIndex) rather than dropping cross-folder duplicate checksums
  assert.match(storeTs, /existingPathFaces\.get\(pathFaceKey\)/);
  assert.match(storeTs, /opts\?\.focusCollection !== false && collectionId/);

  // Removing parent or child nested watched folder preserves fonts still covered by sibling watched folder
  const collections = [
    { id: "parent", name: "All", fontIds: ["f1", "f2"], createdAt: 1, parentId: null, watchPath: "D:\\Fonts" },
    { id: "child", name: "ClientA", fontIds: ["f2"], createdAt: 2, parentId: null, watchPath: "D:\\Fonts\\ClientA" },
  ];
  const localFonts = [
    { id: "f1", family: "Alpha", source: "local", originPath: "D:\\Fonts\\Alpha.ttf", weights: [400], italic: false, variable: false, category: "sans", tags: [], popularity: 1, license: "unknown" },
    { id: "f2", family: "Beta", source: "local", originPath: "D:\\Fonts\\ClientA\\Beta.ttf", weights: [400], italic: false, variable: false, category: "sans", tags: [], popularity: 1, license: "unknown" },
  ];
  const impactParent = folderDeleteImpact(collections, localFonts, "parent");
  assert.deepEqual(impactParent.localFontIds, ["f1"]);
  const impactChild = folderDeleteImpact(collections, localFonts, "child");
  assert.deepEqual(impactChild.localFontIds, []);
});

test("Hygiene: saveImportRule strips per-folder exclusions and selectionFromSavedRule only sets saveAsDefault for global prefs", () => {
  let savedRaw = "";
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      setItem: (_k, v) => {
        savedRaw = v;
      },
    },
  };
  try {
    saveImportRule({
      varStaticMode: "variable",
      includeVariable: true,
      includeStatic: true,
      includeItalic: true,
      formats: { ttf: true, otf: true, ttc: true, woff2: false, woff: false },
      autoActivate: false,
      excludeFamilies: ["lora"],
      excludeFiles: ["inter/bold.ttf"],
    });
  } finally {
    globalThis.window = prevWindow;
  }
  const parsed = JSON.parse(savedRaw);
  assert.equal("excludeFamilies" in parsed, false);
  assert.equal("excludeFiles" in parsed, false);

  const analysis = analyzeImportBatch([{ name: "Lora-Regular.ttf", size: 80_000 }], []);
  assert.equal(selectionFromSavedRule(analysis, parsed, "watch", false).saveAsDefault, false);
  assert.equal(selectionFromSavedRule(analysis, parsed, "watch", true).saveAsDefault, true);
});

test("v2.11.1 strict watched-folder reopen rules, global-default preservation, boot restore & native watch listing", async () => {
  // 1. Strict rule enforcement: background/reopen scans must NEVER override unchecked formats,
  // kinds, italic toggle, or Variable-only suppression when VF already lives in the same folder.
  const strictRule = {
    varStaticMode: "variable",
    includeVariable: true,
    includeStatic: true,
    includeItalic: false,
    formats: { ttf: true, otf: true, ttc: true, woff2: false, woff: false },
    autoActivate: false,
  };
  const existingSameFolderVF = [
    { id: "vf-1", family: "Inter", variable: true, italic: false, fileName: "InterVF.ttf" },
  ];
  assert.deepEqual(
    filterOriginPathsByRule(
      ["C:\\Fonts\\Inter-Regular.ttf"],
      "C:\\Fonts",
      strictRule,
      existingSameFolderVF,
      [90_000],
    ),
    [],
    "existing VF in same watched folder suppresses incoming/leftover static cut",
  );
  assert.deepEqual(
    filterOriginPathsByRule(["C:\\Fonts\\WebOnly.woff2"], "C:\\Fonts", strictRule, [], [40_000]),
    [],
    "100% woff2 delta never overrides formats.woff2 === false",
  );
  assert.deepEqual(
    filterOriginPathsByRule(["C:\\Fonts\\Lora-Italic.ttf"], "C:\\Fonts", strictRule, [], [60_000]),
    [],
    "100% italic delta never overrides includeItalic === false",
  );
  assert.deepEqual(
    filterOriginPathsByRule(
      ["C:\\Fonts\\Lora-Regular.ttf"],
      "C:\\Fonts",
      { ...strictRule, includeStatic: false },
      [],
      [60_000],
    ),
    [],
    "100% static delta never overrides includeStatic === false",
  );

  // 2. Editing a watched folder with initialRule (saveAsDefault: false) preserves global default.
  const store = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
  };
  try {
    saveImportRule(strictRule);
    assert.ok(loadSavedImportRule(), "global default is saved initially");
    const analysis = analyzeImportBatch([{ name: "InterVF.ttf", size: 120_000 }], []);
    const p = requestImportOptions(analysis, {
      mode: "watch",
      folderLabel: "Fonts",
      initialRule: strictRule,
    });
    const folderSel = selectionFromSavedRule(analysis, strictRule, "watch", false);
    assert.equal(folderSel.saveAsDefault, false);
    resolveImportOptions(folderSel);
    await p;
    assert.ok(loadSavedImportRule(), "editing folder rule must NOT wipe saved global default");
  } finally {
    globalThis.window = prevWindow;
  }

  // 3. Reopen & Deactivate-All integrity + fast Rust watch listing + honest register boot kind.
  const hydrateTs = readLocal("src/lib/fonts/hydrate.ts");
  const sessionRs = readLocal("src-tauri/src/activate/session.rs");
  const parseRs = readLocal("src-tauri/src/parse.rs");
  const libRs = readLocal("src-tauri/src/lib.rs");
  const permToml = readLocal("src-tauri/permissions/font-activate.toml");
  const openFontsTs = readLocal("src/lib/desktop/open-fonts.ts");
  const watchTs = readLocal("src/lib/fonts/watch-folder.ts");

  assert.match(hydrateTs, /for \(const id of wantIds\) consider\(id, true\)/);
  assert.match(hydrateTs, /!bootRestoreSettled && st\.pendingActivate\.length > 0/);
  assert.doesNotMatch(sessionRs, /seed_restore_progress[\s\S]*?p\.kind\s*=\s*"download"/);
  assert.match(sessionRs, /p\.kind\s*=\s*"register"\.into\(\)/);
  assert.match(parseRs, /pub async fn list_watch_folder_native/);
  assert.match(libRs, /parse::list_watch_folder_native/);
  assert.match(permToml, /"list_watch_folder_native"/);
  assert.match(openFontsTs, /list_watch_folder_native/);
  assert.match(watchTs, /fonths:watched-handled-sigs-v1/);
  assert.match(watchTs, /filterOriginPathsByRule\(\s*dedupedFresh,\s*root,\s*folder\.importFilter,\s*(?:folderScopeLocals|useFontStore\.getState\(\)\.localFonts)/);
});
