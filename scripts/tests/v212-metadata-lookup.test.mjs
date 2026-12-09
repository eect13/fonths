import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  applyMetadataCorrection,
  applyWebMetadataHits,
  computeMetadataDiff,
  detectUntrustedFontSource,
  hasFieldCorrection,
  lookupAllLocalMetadata,
  lookupFontMetadata,
  METADATA_LOOKUP_GUIDE_TIP,
  normalizeLookupFamilyKey,
  previewBatchMetadataLookup,
  resolveFontsWithCorrections,
} from "../../src/lib/fonts/metadata-lookup.ts";
import {
  analyzeImportBatch,
  defaultImportSelection,
  selectionFromSavedRule,
  toSavedImportRule,
} from "../../src/lib/fonts/import-options.ts";

const root = process.cwd();
const readLocal = (rel) => readFileSync(join(root, rel), "utf8");

function makeGoogleCatalog() {
  return [
    {
      id: "g:Inter",
      family: "Inter",
      source: "google",
      catalog: "google",
      category: "sans",
      weights: [400, 700],
      italic: false,
      variable: false,
      catalogVariable: true,
      tags: ["neo-grotesque"],
      popularity: 1,
      license: "free",
      licenseName: "SIL Open Font License 1.1",
    },
    {
      id: "g:Playfair Display",
      family: "Playfair Display",
      source: "google",
      catalog: "google",
      category: "serif",
      weights: [400, 700],
      italic: true,
      variable: false,
      catalogVariable: true,
      tags: ["didone", "editorial"],
      popularity: 2,
      license: "free",
      licenseName: "SIL Open Font License 1.1",
    },
  ];
}

test("normalizeLookupFamilyKey strips variable/style suffixes cleanly", () => {
  assert.equal(normalizeLookupFamilyKey("Playfair Display Variable"), "playfairdisplay");
  assert.equal(normalizeLookupFamilyKey("Inter-Regular"), "inter");
  assert.equal(normalizeLookupFamilyKey("Amulya-VariableItalic"), "amulya");
});

test("lookupFontMetadata matches Google catalog & replaces inaccurate tags non-destructively", () => {
  const original = {
    id: "l-1",
    family: "Playfair Display Variable",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: true,
    tags: ["rounded"],
    popularity: 9999,
    license: "unknown",
    fileName: "PlayfairDisplay-Variable.ttf",
  };
  const snapshotBefore = structuredClone(original);
  const res = lookupFontMetadata(original, makeGoogleCatalog());

  assert.equal(res.hasChanges, true);
  assert.equal(res.matchedCatalogFamily, "Playfair Display");
  assert.equal(res.correction?.source, "google-catalog");
  assert.equal(res.correction?.category, "serif");
  assert.equal(res.correction?.license, "free");
  assert.deepEqual(res.correction?.tags, ["didone", "editorial"]);

  // Original FontRecord is never mutated.
  assert.deepEqual(original, snapshotBefore);

  const corrections = { [original.id]: res.correction };
  const resolvedOn = applyMetadataCorrection(original, corrections, true);
  assert.equal(resolvedOn.category, "serif");
  assert.equal(resolvedOn.license, "free");
  assert.deepEqual(resolvedOn.tags, ["didone", "editorial"]);

  // Toggling Use corrected OFF restores 100% original metadata.
  const resolvedOff = applyMetadataCorrection(original, corrections, false);
  assert.equal(resolvedOff, original);
  assert.equal(resolvedOff.category, "sans");
  assert.equal(resolvedOff.license, "unknown");
  assert.deepEqual(resolvedOff.tags, ["rounded"]);
});

test("detectUntrustedFontSource flags free-font aggregator paths and strips dummy PANOSE", () => {
  const fromDafont = {
    id: "l-2",
    family: "Cool Brush Script",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: ["didone"],
    popularity: 9999,
    license: "unknown",
    fileName: "CoolBrushScript.ttf",
    originPath: "C:\\Downloads\\dafont\\CoolBrushScript.ttf",
    metrics: {
      upem: 1000,
      weightClass: 400,
      widthClass: 5,
      // Dummy serif/didone PANOSE from free-font pack
      panose: [2, 2, 5, 2, 6, 5, 5, 2, 2, 2],
    },
  };
  assert.equal(detectUntrustedFontSource(fromDafont), "Dafont");

  const res = lookupFontMetadata(fromDafont, makeGoogleCatalog());
  assert.equal(res.untrustedSource, "Dafont");
  assert.equal(res.correction?.untrustedSource, "Dafont");
  assert.equal(res.correction?.category, "handwriting");
  assert.deepEqual(res.correction?.tags, ["script", "brush"]);
  assert.equal(res.correction?.license, "personal");
});

test("lookupFontMetadata detects italic-only face (Amulya VariableItalic) non-destructively", () => {
  const amulyaItalic = {
    id: "l-3",
    family: "Amulya",
    fullName: "Amulya Variable Italic",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: true,
    tags: [],
    popularity: 9999,
    license: "free",
    fileName: "Amulya-VariableItalic.ttf",
  };
  const res = lookupFontMetadata(amulyaItalic, makeGoogleCatalog());
  assert.equal(res.correction?.italic, true);
  const overlaid = applyMetadataCorrection(amulyaItalic, { "l-3": res.correction }, true);
  assert.equal(overlaid.italic, true);
  assert.equal(amulyaItalic.italic, false);
});

test("lookupAllLocalMetadata supports scoped batch (watched folder) and preserves manual edits & notes", () => {
  const catalog = makeGoogleCatalog();
  const locals = [
    {
      id: "l-watched-1",
      family: "Inter",
      source: "local",
      category: "display",
      weights: [400],
      italic: false,
      variable: false,
      tags: [],
      popularity: 9999,
      license: "unknown",
    },
    {
      id: "l-other-1",
      family: "Playfair Display",
      source: "local",
      category: "sans",
      weights: [400],
      italic: false,
      variable: false,
      tags: [],
      popularity: 9999,
      license: "unknown",
    },
    {
      id: "l-manual-1",
      family: "Inter",
      source: "local",
      category: "sans",
      weights: [400],
      italic: false,
      variable: false,
      tags: [],
      popularity: 9999,
      license: "free",
    },
  ];
  const existing = {
    "l-watched-1": {
      note: "Downloaded from official repo",
      source: "heuristic",
      updatedAt: 1,
    },
    "l-manual-1": {
      category: "display",
      note: "Keep custom override",
      source: "manual",
      updatedAt: 2,
    },
  };

  // Scoped watched folder lookup: only inspects l-watched-1
  const scoped = lookupAllLocalMetadata(locals, catalog, existing, new Set(["l-watched-1"]));
  assert.equal(scoped.scanned, 1);
  assert.equal(scoped.corrected, 1);
  assert.equal(scoped.nextCorrections["l-watched-1"]?.category, "sans");
  assert.equal(scoped.nextCorrections["l-watched-1"]?.note, "Downloaded from official repo");
  assert.equal(scoped.nextCorrections["l-other-1"], undefined);
  assert.equal(scoped.nextCorrections["l-manual-1"]?.category, "display");

  // Unscoped batch lookup respects existing manual overrides
  const all = lookupAllLocalMetadata(locals, catalog, scoped.nextCorrections);
  assert.equal(all.scanned, 3);
  assert.equal(all.nextCorrections["l-other-1"]?.category, "serif");
  assert.equal(all.nextCorrections["l-manual-1"]?.category, "display");
  assert.equal(all.nextCorrections["l-manual-1"]?.source, "manual");
  assert.equal(all.nextCorrections["l-manual-1"]?.note, "Keep custom override");

  // resolveFontsWithCorrections toggles cleanly
  const corrected = resolveFontsWithCorrections(locals, all.nextCorrections, true);
  assert.equal(corrected[0].category, "sans");
  assert.equal(corrected[1].category, "serif");
  assert.equal(corrected[2].category, "display");
  const originalOnly = resolveFontsWithCorrections(locals, all.nextCorrections, false);
  assert.equal(originalOnly, locals);
  assert.equal(originalOnly[0].category, "display");
});

test("import-options preserves autoLookupMetadata in SavedImportRule round-trip", () => {
  const files = [{ name: "Inter-Regular.ttf", size: 1024, webkitRelativePath: "Inter/Inter-Regular.ttf" }];
  const analysis = analyzeImportBatch(files);
  const sel = { ...defaultImportSelection(analysis, "watch"), autoLookupMetadata: true };
  const rule = toSavedImportRule(sel);
  assert.equal(rule.autoLookupMetadata, true);
  const restored = selectionFromSavedRule(analysis, rule, "watch");
  assert.equal(restored.autoLookupMetadata, true);
});

test("UI and store preserve ? tooltip guides, version 6 persistence, and single/batch/watch lookup hooks", () => {
  const store = readLocal("src/lib/fonts/store.ts");
  const sidebar = readLocal("src/components/font-studio/sidebar.tsx");
  const inspector = readLocal("src/components/font-studio/font-inspector.tsx");
  const grid = readLocal("src/components/font-studio/library-grid.tsx");
  const card = readLocal("src/components/font-studio/font-card.tsx");
  const dialog = readLocal("src/components/font-studio/import-options-dialog.tsx");

  assert.match(store, /version: 6/);
  assert.match(sidebar, /const STYLE_TIP =/);
  assert.match(sidebar, /const LICENSE_TIP =/);
  assert.match(sidebar, /const TAGS_TIP =/);
  assert.match(sidebar, /METADATA_LOOKUP_GUIDE_TIP/);
  assert.match(METADATA_LOOKUP_GUIDE_TIP, /Dafont/);
  assert.match(sidebar, /sidebar-use-corrected-switch/);
  assert.match(sidebar, /sidebar-only-corrected-btn/);
  assert.match(inspector, /inspector-lookup-metadata-btn/);
  assert.match(inspector, /inspector-metadata-note-input/);
  assert.match(inspector, /inspector-metadata-diff/);
  assert.match(inspector, /inspector-toggle-corrected-btn/);
  assert.match(grid, /watched-lookup-metadata-btn/);
  assert.match(grid, /local-lookup-metadata-btn/);
  assert.match(card, /Lookup metadata/);
  assert.match(dialog, /import-auto-lookup/);

  const appShell = readLocal("src/components/font-studio/app-shell.tsx");
  const batchDialog = readLocal("src/components/font-studio/metadata-lookup-dialog.tsx");
  assert.match(appShell, /<MetadataLookupDialog\s*\/>/);
  assert.match(batchDialog, /metadata-lookup-apply-btn/);
});

test("curated foundry catalog + computeMetadataDiff + dry-run previewBatchMetadataLookup", () => {
  const catalog = makeGoogleCatalog();
  const amulya = {
    id: "l-amulya",
    family: "Amulya Variable",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: true,
    tags: ["rounded"],
    popularity: 9999,
    license: "unknown",
  };
  const amulyaRes = lookupFontMetadata(amulya, catalog);
  assert.equal(amulyaRes.correction?.source, "curated-catalog");
  assert.equal(amulyaRes.correction?.category, "serif");
  assert.equal(amulyaRes.correction?.license, "free");
  assert.equal(amulyaRes.correction?.foundry, "Indian Type Foundry");
  assert.deepEqual(amulyaRes.correction?.tags, ["editorial"]);

  const diff = computeMetadataDiff(amulya, amulyaRes.correction);
  assert.deepEqual(
    diff.map((d) => d.field),
    ["category", "license", "foundry", "tags"],
  );
  const tagRow = diff.find((d) => d.field === "tags");
  assert.deepEqual(tagRow?.addedTags, ["editorial"]);
  assert.deepEqual(tagRow?.removedTags, ["rounded"]);

  const geistMono = {
    id: "l-geist-mono",
    family: "Geist Mono",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "unknown",
  };
  const geistRes = lookupFontMetadata(geistMono, catalog);
  assert.equal(geistRes.correction?.category, "mono");
  assert.equal(geistRes.correction?.foundry, "Vercel");

  const snapBefore = structuredClone([amulya, geistMono]);
  const preview = previewBatchMetadataLookup([amulya, geistMono], catalog, {});
  assert.equal(preview.scanned, 2);
  assert.equal(preview.corrected, 2);
  assert.equal(preview.items.length, 2);
  assert.deepEqual([amulya, geistMono], snapBefore);
});

test("strict honesty: foundry conflict rejection, personal/untrusted license protection, variant-first matching, structural tags & web hits", () => {
  const catalog = makeGoogleCatalog();

  // 1. Conflicting embedded foundry rejects curated entry sharing only the font name ("Supreme").
  const supremeLinotype = {
    id: "l-sup-lt",
    family: "Supreme",
    foundry: "Linotype",
    source: "local",
    category: "serif",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "commercial",
  };
  const supRes = lookupFontMetadata(supremeLinotype, catalog);
  assert.notEqual(supRes.correction?.foundry, "Indian Type Foundry");
  assert.equal(supRes.correction?.license, undefined);

  // 2. Variant-first matching picks "Arial Narrow" over "Arial" and preserves "condensed".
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
    license: "unknown",
    metrics: { upem: 2048, weightClass: 400, widthClass: 3 },
  };
  const anRes = lookupFontMetadata(arialNarrow, catalog);
  assert.equal(anRes.matchedCatalogFamily, "Arial Narrow");
  assert.ok(anRes.correction?.tags?.includes("condensed"));

  // 3. Untrusted source ("Dafont") and embedded "personal" licenses are NEVER upgraded to "free".
  const dafontInter = {
    id: "l-df-inter",
    family: "Inter",
    originPath: "D:\\Downloads\\Dafont\\Inter-Regular.ttf",
    source: "local",
    category: "display",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "unknown",
  };
  const dfRes = lookupFontMetadata(dafontInter, catalog);
  assert.equal(dfRes.untrustedSource, "Dafont");
  assert.notEqual(dfRes.correction?.license, "free");

  const personalInter = {
    id: "l-pers-inter",
    family: "Inter",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "personal",
  };
  assert.equal(lookupFontMetadata(personalInter, catalog).correction?.license, undefined);

  // 4. Verified OpenType structural tags merge cleanly with Google catalog tags.
  const interCondensed = {
    id: "l-inter-cond",
    family: "Inter",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "unknown",
    metrics: { upem: 2048, weightClass: 400, widthClass: 3 },
  };
  const icRes = lookupFontMetadata(interCondensed, catalog);
  assert.ok(icRes.correction?.tags?.includes("neo-grotesque"));
  assert.ok(icRes.correction?.tags?.includes("condensed"));

  // 5. hasFieldCorrection excludes note-only and zero-diff warnings; applyWebMetadataHits respects honesty rules.
  assert.equal(
    hasFieldCorrection({ note: "Keep manual note", source: "manual", updatedAt: 1 }, personalInter),
    false,
  );
  assert.equal(
    hasFieldCorrection({ untrustedSource: "Dafont", source: "heuristic", updatedAt: 1 }, dafontInter),
    false,
  );

  const customUnknown = {
    id: "l-custom-1",
    family: "Custom Grotesk",
    source: "local",
    category: "serif",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "unknown",
  };
  const webMerged = applyWebMetadataHits(
    [customUnknown, personalInter],
    {},
    [
      {
        queryFamily: "Custom Grotesk",
        matchedFamily: "Custom Grotesk",
        category: "sans",
        license: "free",
        licenseName: "SIL Open Font License 1.1",
        foundry: "Example Foundry",
        designer: "Jane Doe",
        tags: ["grotesque"],
        provider: "Fontsource API",
        verifiedAt: "2026-12-02",
      },
      {
        queryFamily: "Inter",
        matchedFamily: "Inter",
        category: "sans",
        license: "free",
        licenseName: "SIL Open Font License 1.1",
        tags: ["neo-grotesque"],
        provider: "Google Fonts (live)",
        verifiedAt: "2026-12-02",
      },
    ],
  );
  assert.equal(webMerged.nextCorrections["l-custom-1"]?.source, "trusted-web");
  assert.equal(webMerged.nextCorrections["l-custom-1"]?.designer, "Jane Doe");
  assert.equal(webMerged.nextCorrections["l-custom-1"]?.license, "free");
  assert.equal(webMerged.nextCorrections["l-pers-inter"]?.license, undefined);

  // 6. UI / store / Rust web_metadata wiring assertions
  const inspector = readLocal("src/components/font-studio/font-inspector.tsx");
  const dialog = readLocal("src/components/font-studio/metadata-lookup-dialog.tsx");
  const store = readLocal("src/lib/fonts/store.ts");
  assert.match(inspector, /inspector-web-lookup-btn/);
  assert.match(inspector, /resetMetadataCorrections/);
  assert.match(dialog, /metadata-lookup-web-btn/);
  assert.match(store, /resetMetadataCorrections:/);
  assert.match(store, /lookupWebMetadataForIds:/);
});
