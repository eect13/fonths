import type { FontRecord } from "./types.ts";

const CUT_VARIANT_TOKENS = new Set([
  "narrow",
  "condensed",
  "semicondensed",
  "extracondensed",
  "ultracondensed",
  "compressed",
  "compact",
  "expanded",
  "semiexpanded",
  "extraexpanded",
  "ultraexpanded",
  "extended",
  "wide",
  "display",
  "text",
  "subhead",
  "caption",
  "headline",
  "micro",
  "deck",
  "poster",
  "slab",
  "rounded",
  "stencil",
  "book",
  "semilight",
  "demilight",
  "mono",
]);

/** Extract sub-variant markers (Narrow, Condensed, Book, SemiLight, Display, 18pt, etc.) so sibling cuts sharing a family + weight remain distinct activation slots. */
export function cutVariantKey(
  font: Pick<FontRecord, "family" | "fullName" | "fileName">,
): string {
  const raw =
    font.fullName?.trim() ||
    (font.fileName ? font.fileName.replace(/\.[^.]+$/, "") : "") ||
    font.family;
  if (!raw) return "";
  const fam = font.family.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const spaced = raw
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[-_.[\]]+/g, " ")
    .toLowerCase();
  const tokens = spaced
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  const famTokens = font.family
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let start = 0;
  if (famTokens.length && tokens.length >= famTokens.length) {
    const matches = famTokens.every((ft, i) => tokens[i] === ft);
    if (matches) start = famTokens.length;
  }
  if (start === 0 && fam && tokens[0] === fam) start = 1;
  const variants: string[] = [];
  for (let i = start; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (CUT_VARIANT_TOKENS.has(tok) || /^\d+pt$/.test(tok)) {
      if (!variants.includes(tok)) variants.push(tok);
    }
  }
  return variants.sort().join("-");
}

/** Unique slot key per local cut so width variants (e.g. Arial Narrow) and Book/SemiLight cuts are never dropped as rivals. */
export function computeLocalCutSlot(font: FontRecord): string {
  const hasDualSlantAxis = Boolean(font.axes?.some((a) => a.tag === "ital" || a.tag === "slnt"));
  const hasWdthAxis = Boolean(font.axes?.some((a) => a.tag === "wdth"));
  if (font.variable) {
    const base = hasDualSlantAxis ? "vf:all" : `vf:${font.italic ? "i" : "n"}`;
    const variant = hasWdthAxis ? "" : cutVariantKey(font);
    return variant ? `${base}:${variant}` : base;
  }
  const w = font.weights?.[0] ?? 400;
  const width = font.metrics?.widthClass ?? 5;
  const variant = cutVariantKey(font);
  return `st:${w}:w${width}:${font.italic ? "i" : "n"}${variant ? `:${variant}` : ""}`;
}

/** Competing card IDs in the same family slot: Google↔Local always compete, while distinct static cuts (e.g. 400 vs 700 vs Narrow vs Book vs Italic) of one local family are siblings, not rivals. */
export function localSlotsCollide(a: FontRecord, b: FontRecord): boolean {
  if (a.id === b.id) return false;
  if (a.family.trim().toLowerCase() !== b.family.trim().toLowerCase()) return false;
  if (a.source !== "local" || b.source !== "local") return true;
  if (a.variable || b.variable) {
    const varFont = a.variable ? a : b;
    const otherFont = a.variable ? b : a;
    const varHasWdth = Boolean(varFont.axes?.some((ax) => ax.tag === "wdth"));
    const varVariant = varHasWdth ? "" : cutVariantKey(varFont);
    const otherVariant = cutVariantKey(otherFont);
    if (!varHasWdth && varVariant !== otherVariant) {
      return false;
    }
    const slotA = computeLocalCutSlot(a);
    const slotB = computeLocalCutSlot(b);
    return slotA.startsWith("vf:all") || slotB.startsWith("vf:all") || slotA === slotB;
  }
  return computeLocalCutSlot(a) === computeLocalCutSlot(b);
}
