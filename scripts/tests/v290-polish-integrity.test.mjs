import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { previewAxisValues, previewWghtAxis } from "../../src/lib/fonts/axes.ts";
import { deleteLiveAxes, getLiveAxes, hydrateLiveAxes, setLiveAxis } from "../../src/lib/fonts/live-axes.ts";
import { readTsModule } from "../lib/read-source.mjs";

const root = process.cwd();
const readLocal = (rel) => readFileSync(join(root, rel), "utf8");

test("v2.9.0 version sync across package.json, version.ts, tauri.conf.json, and Cargo.toml", () => {
  const pkg = JSON.parse(readLocal("package.json"));
  const tauri = JSON.parse(readLocal("src-tauri/tauri.conf.json"));
  const cargo = readLocal("src-tauri/Cargo.toml");
  const ver = readLocal("src/version.ts");

  assert.match(pkg.version, /^2\.\d+\.\d+$/);
  assert.equal(tauri.version, pkg.version);
  assert.ok(cargo.includes(`version = "${pkg.version}"`));
  assert.ok(ver.includes(`APP_VERSION = "${pkg.version}"`));
});

test("L1 & P5: non-wght variable fonts (Agu Display) never get a fake wght slider or injected wght coordinate", () => {
  const aguCatalogOnly = {
    family: "Agu Display",
    weights: [400],
    variable: false,
    catalogVariable: true,
    italic: false,
  };
  assert.equal(previewWghtAxis(aguCatalogOnly), null);

  const aguParsedMorf = {
    ...aguCatalogOnly,
    variable: true,
    axes: [{ tag: "MORF", name: "Morph", min: 0, max: 100, def: 0 }],
    instances: [{ name: "Regular", coords: { MORF: 0 } }],
  };
  assert.equal(previewWghtAxis(aguParsedMorf), null);

  const coords = previewAxisValues(aguParsedMorf, { MORF: 42, wght: 700 }, 400, false);
  assert.equal(coords.MORF, 42);
  assert.equal("wght" in coords, false);

  const interCatalogVf = {
    family: "Inter",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    variable: false,
    catalogVariable: true,
    italic: true,
  };
  const interAxis = previewWghtAxis(interCatalogVf);
  assert.deepEqual(interAxis, { tag: "wght", name: "Weight", min: 100, max: 900, def: 400 });
});

test("L3: unified slider component and styles use progress fill without hardcoded white-paper border", () => {
  const slider = readLocal("src/components/ui/slider.tsx");
  const css = readLocal("src/styles.css");
  const card = readLocal("src/components/font-studio/font-card.tsx");

  assert.match(slider, /"--fm-slider-pct"/);
  assert.match(css, /var\(--fm-slider-pct,\s*0%\)/);
  assert.match(css, /var\(--fm-slider-thumb-ring\)/);
  assert.doesNotMatch(css, /\.fm-weight-slider[\s\S]*border:\s*2px solid var\(--color-paper\)/);
  assert.match(css, /backdrop-filter:\s*blur/);
  assert.match(card, /"--fm-card-surface":\s*SURFACE_BG/);
});

test("I1-I7: Inspector merges into 1 sticky preview, adapts per font, and handles Watched Folders honestly", () => {
  const inspector = readLocal("src/components/font-studio/font-inspector.tsx");
  const axisSliders = readLocal("src/components/font-studio/axis-sliders.tsx");

  // Single unified preview only (second OT preview box removed)
  assert.match(inspector, /data-testid="inspector-skia-preview"/);
  assert.doesNotMatch(inspector, /data-testid="inspector-skia-ot-preview"/);
  assert.doesNotMatch(inspector, /slot="inspector-ot"/);

  // Specimen switcher pills + sticky header outside ScrollArea
  assert.match(inspector, /data-testid=\{`inspector-preview-mode-\$\{mode\.id\}`\}/);
  assert.match(inspector, /<ScrollArea[\s\S]*className="min-h-0 flex-1"/);
  assert.match(inspector, /fontDisplayName\(font\)/);

  // Adaptive Typography: hide dead single [400], deduplicate Italic, collapsible Details & Metrics
  assert.match(inspector, /font\.weights\.length > 1/);
  assert.match(inspector, /italicTestId=\{italAxis \? "inspector-italic-switch" : undefined\}/);
  assert.match(axisSliders, /data-testid=\{axis\.tag === "ital" \? italicTestId : undefined\}/);
  assert.match(inspector, /aria-expanded=\{detailsOpen\}/);

  // Watched Folder honesty: Hide/Ignore instead of Recycle Bin; read-only Watched folder section
  assert.match(inspector, /confirmDelete === "watched"/);
  assert.match(inspector, /ignoreWatchedFont\(font\.id\)/);
  assert.match(inspector, /Watched folder \(on disk\)/);
  assert.match(inspector, /const virtualCollections = folderTree\(collections\)\.filter\(\s*\(row\) => !collectionIsWatched/);
});

test("P1-P6: local metadata preservation, flush on exit, cold-boot restore, duplicate-hide sync, and orphan cleanup", async () => {
  const persistLocal = readLocal("src/lib/fonts/persist-local.ts");
  const slimSrc = persistLocal.slice(
    persistLocal.indexOf("export function slimLocalFont"),
    persistLocal.indexOf("export async function saveLocalFontsMeta"),
  );
  const { slimLocalFont } = new Function(
    `${stripTypeScriptTypes(slimSrc.replaceAll("export function", "function"), { mode: "strip" })}\nreturn { slimLocalFont };`,
  )();
  const fullLocal = {
    id: "l-test",
    family: "Sample Sans",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 99,
    license: "free",
    otFeatures: ["liga", "smcp", "tnum"],
    glyphCount: 642,
    kerningKey: "kern:sample",
    version: "Version 2.100",
    varStorage: "gvar",
    addedAt: 1700000000000,
  };
  const slim = slimLocalFont(fullLocal);
  assert.deepEqual(slim.otFeatures, ["liga", "smcp", "tnum"]);
  assert.equal(slim.glyphCount, 642);
  assert.equal(slim.kerningKey, "kern:sample");
  assert.equal(slim.version, "Version 2.100");
  assert.equal(slim.varStorage, "gvar");
  assert.equal(slim.addedAt, 1700000000000);

  // Runtime test for P6 deleteLiveAxes cleanup
  hydrateLiveAxes({});
  setLiveAxis("l-orphan", "wght", 700);
  setLiveAxis("l-keep", "wght", 500);
  assert.deepEqual(getLiveAxes("l-orphan"), { wght: 700 });
  deleteLiveAxes(["l-orphan"]);
  assert.equal(getLiveAxes("l-orphan"), undefined);
  assert.deepEqual(getLiveAxes("l-keep"), { wght: 500 });
  hydrateLiveAxes({});

  const hydrate = readLocal("src/lib/fonts/hydrate.ts");
  const liveAxes = readLocal("src/lib/fonts/live-axes.ts");
  const store = readTsModule(root, "src/lib/fonts/store.ts");

  assert.match(persistLocal, /export function flushLocalFontsMeta/);
  assert.match(persistLocal, /window\.addEventListener\("pagehide",\s*flushLocalFontsMeta\)/);
  assert.match(hydrate, /\(!cur\.activatedSet\.has\(id\) && !cur\.pendingSet\.has\(id\)\)/);
  assert.match(hydrate, /removeCloseListeners\(\)/);
  assert.match(hydrate, /familyDuplicateHideIds\(locals,\s*s\.googleFonts,\s*s\.systemFonts\)/);
  assert.match(liveAxes, /export function deleteLiveAxes/);
  assert.match(store, /deleteLiveAxes\(/);
  assert.match(store, /omitKeys\(s\.previewAxes/);
  assert.match(store, /omitKeys\(s\.featurePrefs/);
  assert.match(store, /duplicateHideIds:\s*s\.autoHideDuplicates/);
});
