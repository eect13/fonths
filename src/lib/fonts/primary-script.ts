/**
 * FORM-S12 §4: Google's own `primaryScript` (fonts.google.com/metadata/fonts),
 * shipped in `google-catalog.json` by `scripts/regen-shipped-catalogs.mjs`.
 * Only "Arab" is stored and read: 39 of the 50 Arab-primary families are not
 * Arabic by name (Alexandria, Mada, Vazirmatn …) and would otherwise preview Latin.
 */
import catalog from "./google-catalog.json" with { type: "json" };

const data = catalog as {
  primaryScript?: Record<string, string>;
  latinSubset?: string[];
  notoSamples?: Record<string, string>;
  notoRtl?: string[];
};
const key = (family: string) => family.trim().toLowerCase();
const PRIMARY = new Map(Object.entries(data.primaryScript ?? {}).map(([family, script]) => [key(family), script]));
const LATIN_SUBSET = new Set((data.latinSubset ?? []).map(key));
const NOTO_SAMPLES = new Map(Object.entries(data.notoSamples ?? {}).map(([family, sample]) => [key(family), sample]));
const NOTO_RTL = new Set((data.notoRtl ?? []).map(key));

/** Google's primaryScript for a catalog family ("Arab"), or undefined. */
export function catalogPrimaryScript(family: string): string | undefined {
  return PRIMARY.get(key(family));
}

/** True when an Arab-primary catalog family also ships a `latin` subset. */
export function catalogHasLatinSubset(family: string): boolean {
  return LATIN_SUBSET.has(key(family));
}

/** Native specimen glyphs extracted from Google CSS2 unicode-range for specialized Noto scripts. */
export function catalogNotoSample(family: string): string | undefined {
  return NOTO_SAMPLES.get(key(family));
}

/** True when a specialized Noto family uses a right-to-left script. */
export function catalogIsNotoRtl(family: string): boolean {
  return NOTO_RTL.has(key(family));
}
