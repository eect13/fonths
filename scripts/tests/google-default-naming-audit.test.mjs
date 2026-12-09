import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readTsModule } from "../lib/read-source.mjs";
import {
  fontDisplayName,
  isItalicOnlyFace,
  vfStyleDescriptor,
} from "../../src/lib/fonts/axes.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const axesMod = await import("../../src/lib/fonts/axes.ts");

function loadGooglePreviewCssHref() {
  const loader = readTsModule(root, "src/lib/fonts/loader.ts");
  const start = loader.indexOf("export function css2WghtSpan(");
  const end = loader.indexOf("/** Latin on-disk TTF/OTF for cards:");
  assert.ok(start >= 0 && end > start);
  const chunk = loader.slice(start, end).replaceAll("export ", "");
  const js = stripTypeScriptTypes(chunk, { mode: "strip" });
  const fn = new Function(
    "axesForFont",
    "defaultWeightForFont",
    "GOOGLE_ITALIC_ONLY_FAMILIES",
    "scriptSampleText",
    "scriptSubset",
    `${js}\nreturn { googlePreviewCssHref };`,
  )(
    axesMod.axesForFont,
    axesMod.defaultWeightForFont,
    axesMod.GOOGLE_ITALIC_ONLY_FAMILIES,
    () => "Aa",
    () => "latin",
  );
  return fn.googlePreviewCssHref;
}

function loadFindFontWithStub(staticEntry, liveList) {
  const src = readFileSync(join(root, "src/lib/fonts/store/library-query.ts"), "utf8");
  const start = src.indexOf("const googleIndexCache");
  const end = src.indexOf("export function tagsFor");
  assert.ok(start >= 0 && end > start);
  const chunk = src.slice(start, end).replace("export function findFont", "function findFont");
  const js = stripTypeScriptTypes(chunk, { mode: "strip" });
  const FONT_BY_ID = new Map([[staticEntry.id, staticEntry]]);
  const GOOGLE_FONTS = liveList;
  const systemFontProvider = () => [];
  const fn = new Function(
    "FONT_BY_ID",
    "GOOGLE_FONTS",
    "systemFontProvider",
    `${js}\nreturn findFont;`,
  )(FONT_BY_ID, GOOGLE_FONTS, systemFontProvider);
  return fn;
}

test("Google dual-VF families keep upright bare family name by default (Crimson Pro, Advent Pro)", () => {
  const crimsonProGoogle = {
    source: "google",
    family: "Crimson Pro",
    variable: true,
    italic: true,
    axes: [
      { tag: "wght", name: "Weight", min: 200, max: 900, def: 400 },
    ],
  };
  const adventProGoogle = {
    source: "google",
    family: "Advent Pro",
    variable: true,
    italic: true,
    axes: [
      { tag: "wght", name: "Weight", min: 100, max: 900, def: 400 },
      { tag: "wdth", name: "Width", min: 100, max: 200, def: 100 },
    ],
  };
  assert.equal(fontDisplayName(crimsonProGoogle), "Crimson Pro");
  assert.equal(fontDisplayName(adventProGoogle), "Advent Pro");
  assert.equal(vfStyleDescriptor(crimsonProGoogle), "normal");
  assert.equal(vfStyleDescriptor(adventProGoogle), "normal");

  const systemDual = {
    source: "system",
    family: "Sitka",
    variable: true,
    italic: true,
    axes: [{ tag: "wght", name: "Weight", min: 400, max: 700, def: 400 }],
  };
  assert.equal(fontDisplayName(systemDual), "Sitka");
  assert.equal(vfStyleDescriptor(systemDual), "normal");

  // Local italic-only VF keeps Italic suffix and italic descriptor
  const localItalicVf = {
    source: "local",
    family: "Crimson Pro",
    fileName: "CrimsonPro-Italic[wght].ttf",
    variable: true,
    italic: true,
    axes: [{ tag: "wght", name: "Weight", min: 200, max: 900, def: 400 }],
  };
  assert.equal(isItalicOnlyFace(localItalicVf), true);
  assert.equal(fontDisplayName(localItalicVf), "Crimson Pro Italic");
  assert.equal(vfStyleDescriptor(localItalicVf), "italic");
});

test("findFont prefers live patched googleFonts record over stale FONT_BY_ID", () => {
  const stale = {
    id: "g:Crimson Pro",
    family: "Crimson Pro",
    source: "google",
    variable: false,
    catalogVariable: true,
    italic: true,
    weights: [200, 300, 400, 500, 600, 700, 800, 900],
  };
  const patched = {
    ...stale,
    variable: true,
    axes: [{ tag: "wght", name: "Weight", min: 200, max: 900, def: 400 }],
    glyphCount: 912,
  };
  const findFont = loadFindFontWithStub(stale, [patched]);
  const hit = findFont("g:Crimson Pro", [], [patched]);
  assert.equal(hit.variable, true);
  assert.equal(hit.glyphCount, 912);
  assert.equal(hit.axes?.length, 1);
});

test("FontPicker trigger uses fontDisplayName and googlePreviewCssHref requests upright ital=0 for dual-VF", () => {
  const picker = readFileSync(
    join(root, "src/components/font-studio/font-picker.tsx"),
    "utf8",
  );
  assert.match(picker, /selected\s*\?\s*fontDisplayName\(selected\)\s*:\s*label/);

  const googlePreviewCssHref = loadGooglePreviewCssHref();
  const crimson = {
    family: "Crimson Pro",
    catalogVariable: true,
    variable: false,
    italic: true,
    weights: [200, 300, 400, 700, 900],
  };
  assert.match(googlePreviewCssHref(crimson, false), /family=Crimson\+Pro:ital,wght@0,200\.\.900&/);
  assert.match(googlePreviewCssHref(crimson, true), /family=Crimson\+Pro:ital,wght@1,200\.\.900&/);
});
