/**
 * FORM-S12 §4: preview for Arabic-primary fonts.
 *
 * Line 1 is the Arabic pangram (rtl, ar). Line 2 is the user's sample at 0.5em
 * (ltr, en), only when the face covers Latin: cmap A–Z/a–z ≥ 90 % at import, or
 * the Google catalog's `latin` subset. Arabic-only faces show line 1 only.
 * Latin-primary faces (Rubik, Cascadia Code, Arial …) return null and keep the
 * user's sample, unchanged.
 *
 * Arabic-primary = `scriptKindOf` is arabic, which covers: the name map, the
 * catalog's primaryScript "Arab", an upload or system name matching
 * `ARABIC_NAME` (uploads also need Arabic in the cmap), and a cmap with
 * Arabic but no Latin. No glyph-count ratio.
 */
import { catalogHasLatinSubset } from "./primary-script.ts";
import {
  ARABIC_PANGRAM,
  sampleMatchesScript,
  scriptDir,
  scriptKindOf,
  scriptLang,
  scriptSampleText,
  type ScriptTarget,
} from "./scripts.ts";

export { ARABIC_PANGRAM };

type ArabicTarget = Exclude<ScriptTarget, string> & { coversLatin?: boolean; tags?: string[] };

export interface PreviewLine {
  text: string;
  dir: "rtl" | "ltr";
  lang: string;
}

export interface ArabicPreviewLines {
  primary: PreviewLine;
  secondary?: PreviewLine;
}

const BILINGUAL_SKIP_SCRIPTS = new Set([
  "latin",
  "other",
  "emoji",
  "symbols",
  "symbols2",
  "math",
  "music",
]);

export function isArabicPrimary(font: ArabicTarget): boolean {
  return scriptKindOf(font) === "arabic";
}

function faceCoversLatin(font: ArabicTarget): boolean {
  if (typeof font.coversLatin === "boolean") return font.coversLatin;
  return catalogHasLatinSubset(font.family);
}

/**
 * Bilingual two-line preview for Arabic and other non-Latin writing-system faces
 * (Arabic, Hebrew, Thai, CJK, Devanagari, etc.), or null when standard single-line
 * preview applies.
 */
export function bilingualPreviewLines(
  font: ArabicTarget,
  sample: string,
): ArabicPreviewLines | null {
  const kind = scriptKindOf(font);
  if (BILINGUAL_SKIP_SCRIPTS.has(kind)) return null;
  const dir = scriptDir(font);
  const lang = scriptLang(font) ?? "und";
  if (sampleMatchesScript(kind, sample)) {
    return { primary: { text: sample, dir, lang } };
  }
  const primaryText = scriptSampleText(font);
  if (!primaryText) return null;
  const primary: PreviewLine = { text: primaryText, dir, lang };
  const text = sample.trim() ? sample : "";
  if (!text || !faceCoversLatin(font)) return { primary };
  return { primary, secondary: { text, dir: "ltr", lang: "en" } };
}

/** The two preview lines for an Arabic-primary (or bilingual non-Latin) face, or null to keep today's preview. */
export function arabicPreviewLines(font: ArabicTarget, sample: string): ArabicPreviewLines | null {
  return bilingualPreviewLines(font, sample);
}
