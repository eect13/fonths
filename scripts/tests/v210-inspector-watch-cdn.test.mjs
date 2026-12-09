import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  analyzeImportBatch,
  classifyFontFile,
  defaultImportSelection,
  filterImportFiles,
} from "../../src/lib/fonts/import-options.ts";
import { readTsModule } from "../lib/read-source.mjs";

const root = process.cwd();
const readLocal = (rel) => readFileSync(join(root, rel), "utf8");

test("version sync + dynamic Rust User-Agent + refreshed Google catalog", () => {
  const pkg = JSON.parse(readLocal("package.json"));
  const pkgLock = JSON.parse(readLocal("package-lock.json"));
  const tauri = JSON.parse(readLocal("src-tauri/tauri.conf.json"));
  const cargo = readLocal("src-tauri/Cargo.toml");
  const ver = readLocal("src/version.ts");
  const gfsource = readLocal("src-tauri/src/gfsource.rs");
  const gcat = JSON.parse(readLocal("src/lib/fonts/google-catalog.json"));

  assert.match(pkg.version, /^2\.\d+\.\d+$/);
  assert.equal(pkgLock.version, pkg.version);
  assert.equal(tauri.version, pkg.version);
  assert.ok(cargo.includes(`version = "${pkg.version}"`));
  assert.ok(ver.includes(`APP_VERSION = "${pkg.version}"`));
  assert.match(gfsource, /concat!\(\s*"Fonths\/",\s*env!\("CARGO_PKG_VERSION"\)/);
  assert.equal(gcat.count, 1961);
});

test("Inspector shows Weight & axes cleanly for static single-cut and sibling multi-cut families", () => {
  const inspector = readLocal("src/components/font-studio/font-inspector.tsx");

  assert.match(inspector, /data-testid="inspector-static-weight-info"/);
  assert.match(inspector, /Static · no variable axes/);
  assert.match(inspector, /siblingCuts\.length > 1/);
  assert.match(inspector, /selectFont\(sib\.id\)/);
  assert.match(inspector, /Label>Weight &amp; axes<\/Label>/);
});

test("Smart Import always defaults varStaticMode to 'variable' (even without initial conflicts) & detects InterVF / custom axes", () => {
  const vfCamel = classifyFontFile({ name: "InterVF.ttf", size: 220_000 }, 0);
  assert.equal(vfCamel.isVariable, true);
  assert.equal(vfCamel.familyKey, "inter");

  const vfMorf = classifyFontFile({ name: "AguDisplay[MORF].ttf", size: 150_000 }, 1);
  assert.equal(vfMorf.isVariable, true);
  assert.equal(vfMorf.familyKey, "agudisplay");

  // Clean static-only initial watch folder still saves varStaticMode="variable" so future VF drops trim statics automatically.
  const staticOnlyFiles = [
    { name: "Lora-Regular.ttf", size: 85_000 },
    { name: "Lora-Bold.ttf", size: 88_000 },
  ];
  const staticAnalysis = analyzeImportBatch(staticOnlyFiles, []);
  const staticSel = defaultImportSelection(staticAnalysis);
  assert.equal(staticSel.varStaticMode, "variable");
  // Static-only families still import in full.
  assert.equal(filterImportFiles(staticOnlyFiles, staticAnalysis, staticSel).files.length, 2);

  // Mixed VF + Static family trims redundant static files under Smart default.
  const mixed = [
    { name: "InterVF.ttf", size: 300_000 },
    { name: "Inter-Regular.ttf", size: 90_000 },
    { name: "Inter-Bold.ttf", size: 92_000 },
  ];
  const mixedAnalysis = analyzeImportBatch(mixed, []);
  const mixedSel = defaultImportSelection(mixedAnalysis);
  assert.equal(mixedSel.varStaticMode, "variable");
  const kept = filterImportFiles(mixed, mixedAnalysis, mixedSel);
  assert.deepEqual(kept.files.map((f) => f.name), ["InterVF.ttf"]);
});

test("Watched Folder multi-cut static Activate All + incomplete cancel resume + top bar controls", () => {
  const store = readTsModule(root, "src/lib/fonts/store.ts");
  const osAct = readTsModule(root, "src/lib/fonts/os-activate.ts");
  const watch = readLocal("src/lib/fonts/watch-folder.ts");
  const tree = readLocal("src/components/font-studio/folder-tree.tsx");
  const grid = readLocal("src/components/font-studio/library-grid.tsx");
  const dlg = readLocal("src/components/font-studio/import-options-dialog.tsx");

  // Multi-cut static siblings activate together cleanly
  assert.match(store, /function localCutSlot\(/);
  assert.match(store, /function areRivalFonts\(/);
  assert.match(store, /const seenLocalCuts = new Set<string>\(\)/);
  assert.match(osAct, /const localIdsByFamily = new Map<string, string\[\]>\(\)/);
  assert.match(osAct, /const matchingLocals = localList\.filter/);

  // Cancelled/incomplete watched import does not poison un-imported files
  assert.match(store, /processedPaths\.push\(p\)/);
  assert.match(store, /failedPaths\.push\(p\)/);
  assert.match(watch, /if \(result\.cancelled\)/);
  assert.match(watch, /export async function rescanWatchedFolder/);

  // UI controls to finish/sync partial import or switch partial -> full Activate All
  assert.match(tree, /Sync \/ Finish import/);
  assert.match(grid, /data-testid="watched-folder-bar"/);
  assert.match(grid, /data-testid="watched-activate-all"/);
  assert.match(grid, /data-testid="watched-sync-btn"/);
  assert.match(dlg, /data-testid="import-clear-excluded"/);
});
