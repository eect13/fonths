import { isItalicOnlyFace } from "./axes.ts";
import { refineLicense } from "./license.ts";
import { canonicalTags, inferLocalStyle, UNTRUSTED_FONT_SOURCES } from "./style-tags.ts";
import type {
  FontCategory,
  FontLicense,
  FontMetadataCorrection,
  FontRecord,
  MetadataCorrectionSource,
} from "./types.ts";
import { CATEGORY_LABEL, LICENSE_LABEL } from "./types.ts";

export interface FontMetadataLookupResult {
  fontId: string;
  hasChanges: boolean;
  changedFields: string[];
  correction: FontMetadataCorrection | null;
  untrustedSource?: string;
  matchedCatalogFamily?: string;
}

export interface MetadataDiffRow {
  field: "category" | "license" | "italic" | "foundry" | "designer" | "tags";
  label: string;
  before: string;
  after: string;
  addedTags?: string[];
  removedTags?: string[];
}

export interface BatchLookupPreviewItem {
  font: FontRecord;
  correction: FontMetadataCorrection;
  diff: MetadataDiffRow[];
  untrustedSource?: string;
  matchedCatalogFamily?: string;
}

export interface TrustedWebMetadataHit {
  queryFamily: string;
  matchedFamily: string;
  category?: string;
  license?: string;
  licenseName?: string;
  foundry?: string;
  designer?: string;
  tags: string[];
  provider: string;
  verifiedAt: string;
}

export const TRUSTED_WEB_PROVIDERS = [
  { id: "fontsinuse", label: "Fonts In Use" },
  { id: "google", label: "Google Fonts" },
  { id: "fontshare", label: "Fontshare" },
  { id: "adobe", label: "Adobe Fonts" },
  { id: "myfonts", label: "MyFonts" },
] as const;

export const METADATA_LOOKUP_GUIDE_TIP =
  "Offline non-destructive lookup reads OpenType tables (license, foundry, copyright), Google Fonts (1,961 families), curated foundry data, and style rules without altering original files or parsed metadata. Toggle 'Use corrected' off anytime to restore originals. Avoid dummy/personal-only free packs from: " +
  UNTRUSTED_FONT_SOURCES.join(", ") +
  ".";

type CuratedEntry = {
  family: string;
  category: FontCategory;
  tags: string[];
  license: FontLicense;
  licenseName: string;
  foundry: string;
};

const CURATED_ENTRIES: CuratedEntry[] = [
  // Fontshare / Indian Type Foundry (ITF Free Font License — open for commercial & personal use)
  { family: "Amulya", category: "serif", tags: ["editorial"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Alpino", category: "sans", tags: ["humanist"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Array", category: "display", tags: ["technical"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Aktura", category: "display", tags: ["editorial"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Bespoke Serif", category: "serif", tags: ["editorial"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Cabinet Grotesk", category: "sans", tags: ["grotesque"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Clash Display", category: "display", tags: ["grotesque"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Clash Grotesk", category: "sans", tags: ["grotesque"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Erode", category: "serif", tags: ["editorial"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "General Sans", category: "sans", tags: ["neo-grotesque"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Panchang", category: "display", tags: [], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Ranade", category: "sans", tags: ["humanist"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Satoshi", category: "sans", tags: ["neo-grotesque", "geometric"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Sentient", category: "serif", tags: ["editorial"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Supreme", category: "sans", tags: ["humanist"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Switzer", category: "sans", tags: ["neo-grotesque"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Telma", category: "handwriting", tags: ["script"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Zina", category: "serif", tags: ["editorial"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },
  { family: "Zodiak", category: "serif", tags: ["editorial"], license: "free", licenseName: "ITF Free Font License", foundry: "Indian Type Foundry" },

  // Open-source developer / UI families outside standard Google Fonts snapshot
  { family: "Geist", category: "sans", tags: ["neo-grotesque", "technical"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Vercel" },
  { family: "Geist Mono", category: "mono", tags: ["coding", "technical"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Vercel" },
  { family: "Cascadia Code", category: "mono", tags: ["coding", "ligatures"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Microsoft" },
  { family: "Cascadia Mono", category: "mono", tags: ["coding"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Microsoft" },
  { family: "Iosevka", category: "mono", tags: ["coding", "condensed"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Belleve Invis" },
  { family: "Monaspace Neon", category: "mono", tags: ["coding", "neo-grotesque"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "GitHub" },
  { family: "Monaspace Argon", category: "mono", tags: ["coding", "humanist"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "GitHub" },
  { family: "Monaspace Xenon", category: "mono", tags: ["coding", "slab"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "GitHub" },
  { family: "Monaspace Radon", category: "mono", tags: ["coding"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "GitHub" },
  { family: "Monaspace Krypton", category: "mono", tags: ["coding", "technical"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "GitHub" },
  { family: "Maple Mono", category: "mono", tags: ["coding", "rounded", "ligatures"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "subframe7536" },
  { family: "Commit Mono", category: "mono", tags: ["coding", "neo-grotesque"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Eigils" },
  { family: "Atkinson Hyperlegible", category: "sans", tags: ["humanist", "accessible"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Braille Institute" },

  // Classic commercial / OS / foundry staples
  { family: "Arial", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Monotype Proprietary License", foundry: "Monotype" },
  { family: "Arial Narrow", category: "sans", tags: ["neo-grotesque", "condensed"], license: "commercial", licenseName: "Monotype Proprietary License", foundry: "Monotype" },
  { family: "Helvetica", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Helvetica Neue", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Univers", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Futura", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "Commercial Foundry License", foundry: "Bauer / Linotype" },
  { family: "Avenir", category: "sans", tags: ["geometric", "humanist"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Avenir Next", category: "sans", tags: ["geometric", "humanist"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Gotham", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "Hoefler & Co. Commercial License", foundry: "Hoefler & Co." },
  { family: "Proxima Nova", category: "sans", tags: ["humanist", "geometric"], license: "commercial", licenseName: "Mark Simonson Commercial License", foundry: "Mark Simonson Studio" },
  { family: "Gilroy", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "Commercial Foundry License", foundry: "Radomir Tinkov" },
  { family: "Frutiger", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Myriad Pro", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Adobe Commercial License", foundry: "Adobe" },
  { family: "Segoe UI", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "SF Pro", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Apple Font License", foundry: "Apple" },
  { family: "SF Pro Display", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Apple Font License", foundry: "Apple" },
  { family: "SF Pro Text", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Apple Font License", foundry: "Apple" },
  { family: "SF Mono", category: "mono", tags: ["coding"], license: "commercial", licenseName: "Apple Font License", foundry: "Apple" },
  { family: "DIN", category: "sans", tags: ["grotesque", "technical"], license: "commercial", licenseName: "Commercial Foundry License", foundry: "FontFont" },
  { family: "DIN Pro", category: "sans", tags: ["grotesque", "technical"], license: "commercial", licenseName: "FontFont Commercial License", foundry: "FontFont" },
  { family: "Times New Roman", category: "serif", tags: ["editorial"], license: "commercial", licenseName: "Monotype Proprietary License", foundry: "Monotype" },
  { family: "Georgia", category: "serif", tags: ["editorial"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "Garamond", category: "serif", tags: ["editorial"], license: "commercial", licenseName: "Commercial Foundry License", foundry: "Adobe / Monotype" },
  { family: "Baskerville", category: "serif", tags: ["editorial"], license: "commercial", licenseName: "Commercial Foundry License", foundry: "Monotype" },
  { family: "Bodoni", category: "serif", tags: ["didone", "editorial"], license: "commercial", licenseName: "Commercial Foundry License", foundry: "Bauer / ITC" },
  { family: "Didot", category: "serif", tags: ["didone", "editorial"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Rockwell", category: "serif", tags: ["slab"], license: "commercial", licenseName: "Monotype Proprietary License", foundry: "Monotype" },
  { family: "Courier New", category: "mono", tags: ["coding"], license: "commercial", licenseName: "Monotype Proprietary License", foundry: "Monotype" },
  { family: "Berkeley Mono", category: "mono", tags: ["coding", "technical"], license: "commercial", licenseName: "U.S. Graphics Commercial License", foundry: "U.S. Graphics" },

  // Expanded modern commercial, studio & branding foundry staples
  { family: "Circular", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "Lineto Commercial License", foundry: "Lineto" },
  { family: "Apercu", category: "sans", tags: ["grotesque", "humanist"], license: "commercial", licenseName: "Colophon Foundry License", foundry: "Colophon Foundry" },
  { family: "Sohne", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Klim Type Foundry License", foundry: "Klim Type Foundry" },
  { family: "Söhne", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Klim Type Foundry License", foundry: "Klim Type Foundry" },
  { family: "GT America", category: "sans", tags: ["grotesque"], license: "commercial", licenseName: "Grilli Type Commercial License", foundry: "Grilli Type" },
  { family: "Neue Haas Grotesk", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Linotype / Commercial Type License", foundry: "Linotype" },
  { family: "Graphik", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Commercial Type License", foundry: "Commercial Type" },
  { family: "Founders Grotesk", category: "sans", tags: ["grotesque"], license: "commercial", licenseName: "Klim Type Foundry License", foundry: "Klim Type Foundry" },
  { family: "PP Neue Montreal", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Pangram Pangram License", foundry: "Pangram Pangram" },
  { family: "Brandon Grotesque", category: "sans", tags: ["geometric", "humanist"], license: "commercial", licenseName: "HVD Fonts Commercial License", foundry: "HVD Fonts" },
  { family: "Museo", category: "serif", tags: ["slab"], license: "commercial", licenseName: "exljbris Commercial License", foundry: "exljbris" },
  { family: "Museo Sans", category: "sans", tags: ["geometric", "humanist"], license: "commercial", licenseName: "exljbris Commercial License", foundry: "exljbris" },
  { family: "Trade Gothic", category: "sans", tags: ["grotesque"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Gill Sans", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Monotype Commercial License", foundry: "Monotype" },
  { family: "Century Gothic", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "Monotype Commercial License", foundry: "Monotype" },
  { family: "Franklin Gothic", category: "sans", tags: ["grotesque"], license: "commercial", licenseName: "Commercial Foundry License", foundry: "ITC / URW" },
  { family: "Optima", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Palatino", category: "serif", tags: ["editorial"], license: "commercial", licenseName: "Linotype Commercial License", foundry: "Linotype" },
  { family: "Futura PT", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "ParaType Commercial License", foundry: "ParaType" },
  { family: "TT Norms", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "TypeType Commercial License", foundry: "TypeType" },
  { family: "Cera Pro", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "TypeMates Commercial License", foundry: "TypeMates" },
  { family: "Nexa", category: "sans", tags: ["geometric"], license: "commercial", licenseName: "Fontfabric Commercial License", foundry: "Fontfabric" },
  { family: "Akkurat", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Lineto Commercial License", foundry: "Lineto" },
  { family: "Canela", category: "serif", tags: ["editorial", "didone"], license: "commercial", licenseName: "Commercial Type License", foundry: "Commercial Type" },
  { family: "Recife", category: "serif", tags: ["editorial"], license: "commercial", licenseName: "Displaay Commercial License", foundry: "Displaay" },

  // Expanded Apple / Windows OS core staples
  { family: "SF Compact", category: "sans", tags: ["neo-grotesque"], license: "commercial", licenseName: "Apple Font License", foundry: "Apple" },
  { family: "New York", category: "serif", tags: ["editorial"], license: "commercial", licenseName: "Apple Font License", foundry: "Apple" },
  { family: "Calibri", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "Cambria", category: "serif", tags: ["editorial"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "Consolas", category: "mono", tags: ["coding"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "Bahnschrift", category: "sans", tags: ["grotesque", "technical"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "Verdana", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "Tahoma", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "Trebuchet MS", category: "sans", tags: ["humanist"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },
  { family: "Impact", category: "display", tags: ["grotesque", "condensed"], license: "commercial", licenseName: "Monotype Proprietary License", foundry: "Monotype" },
  { family: "Comic Sans MS", category: "handwriting", tags: ["rounded", "handwritten"], license: "commercial", licenseName: "Microsoft Proprietary License", foundry: "Microsoft" },

  // Expanded open-source staples
  { family: "OpenDyslexic", category: "sans", tags: ["accessible", "humanist"], license: "free", licenseName: "BitStream Vera / CC0 License", foundry: "Abbie Gonzalez" },
  { family: "Fira Sans", category: "sans", tags: ["humanist"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Mozilla / Carrois" },
  { family: "Fira Mono", category: "mono", tags: ["coding"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Mozilla / Carrois" },
  { family: "Roboto Flex", category: "sans", tags: ["neo-grotesque"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "Font Bureau / Google" },
  { family: "IBM Plex Sans Condensed", category: "sans", tags: ["grotesque", "condensed"], license: "free", licenseName: "SIL Open Font License 1.1", foundry: "IBM" },
];

const UNTRUSTED_SOURCE_MATCHERS = UNTRUSTED_FONT_SOURCES.map((label) => ({
  label,
  compact: label.toLowerCase().replace(/[^a-z0-9]/g, ""),
}));

const SUFFIX_NOISE_RE =
  /(?:[-_\s]+(?:variable(?:\s*font)?|var(?:\s*font)?|vf|static|regular|normal|book|roman|italic|italics|ital|oblique|bold|semibold|demibold|extrabold|ultrabold|medium|light|extralight|ultralight|thin|hairline|black|heavy|webfont|web))+$/i;

/** Detect free-font aggregator / personal-use host markers across font metadata and file paths. */
export function detectUntrustedFontSource(
  font: Pick<FontRecord, "family" | "fullName" | "fileName" | "originPath" | "licenseName" | "foundry" | "copyright">,
): string | undefined {
  const hay = [
    font.family,
    font.fullName,
    font.fileName,
    font.originPath,
    font.licenseName,
    font.foundry,
    font.copyright,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (!hay) return undefined;
  const compact = hay.replace(/[^a-z0-9]/g, "");
  for (const entry of UNTRUSTED_SOURCE_MATCHERS) {
    if (compact.includes(entry.compact)) return entry.label;
  }
  return undefined;
}

/** Normalize a family/display name for matching local fonts against catalog families. */
export function normalizeLookupFamilyKey(name: string): string {
  let cleaned = name
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  for (let i = 0; i < 4; i += 1) {
    const next = cleaned.replace(SUFFIX_NOISE_RE, "").trim();
    if (!next || next === cleaned) break;
    cleaned = next;
  }
  return cleaned.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function buildCuratedLookup() {
  const byExact = new Map<string, CuratedEntry>();
  const byNorm = new Map<string, CuratedEntry>();
  for (const entry of CURATED_ENTRIES) {
    byExact.set(entry.family.toLowerCase(), entry);
    byNorm.set(normalizeLookupFamilyKey(entry.family), entry);
  }
  return { byExact, byNorm };
}

const CURATED_LOOKUP = buildCuratedLookup();

function buildCatalogLookup(googleFonts: readonly FontRecord[]): {
  byExact: Map<string, FontRecord>;
  byNorm: Map<string, FontRecord>;
} {
  const byExact = new Map<string, FontRecord>();
  const byNorm = new Map<string, FontRecord>();
  for (const g of googleFonts) {
    const exact = g.family.trim().toLowerCase();
    if (exact && !byExact.has(exact)) byExact.set(exact, g);
    const norm = normalizeLookupFamilyKey(g.family);
    if (norm && !byNorm.has(norm)) byNorm.set(norm, g);
  }
  return { byExact, byNorm };
}

function findByName<T>(
  font: FontRecord,
  lookup: { byExact: Map<string, T>; byNorm: Map<string, T> },
): T | undefined {
  const famLower = font.family.trim().toLowerCase();
  const normFam = normalizeLookupFamilyKey(font.family);
  const fullTrim = (font.fullName ?? "").trim();
  // Variant-first lookup: if fullName begins with family (e.g. "Arial Narrow") and normalizes
  // to a distinct sub-family key, match the specific variant entry before base "Arial".
  if (fullTrim && famLower && fullTrim.toLowerCase().startsWith(famLower)) {
    const normFull = normalizeLookupFamilyKey(fullTrim);
    if (normFull && normFull !== normFam) {
      const variantHit = lookup.byNorm.get(normFull);
      if (variantHit) return variantHit;
    }
  }
  if (famLower) {
    const hit = lookup.byExact.get(famLower);
    if (hit) return hit;
  }
  const candidates = [font.family, fullTrim, font.fileName?.replace(/\.[^.]+$/, "") ?? ""];
  for (const cand of candidates) {
    const norm = normalizeLookupFamilyKey(cand);
    if (!norm) continue;
    const hit = lookup.byNorm.get(norm);
    if (hit) return hit;
  }
  return undefined;
}

const GENERIC_FOUNDRY_PLACEHOLDERS = new Set([
  "unknown",
  "pyrs",
  "none",
  "na",
  "n/a",
  "10",
  "font",
  "fonts",
  "default",
  "author",
]);

const VENDOR_ALIASES: Record<string, string[]> = {
  itf: ["indiantypefoundry"],
  indiantypefoundry: ["itf"],
  mt: ["monotype"],
  monotype: ["mt", "monotypeimaging"],
  lt: ["linotype"],
  linotype: ["lt"],
  adbe: ["adobe"],
  adobe: ["adbe"],
  msft: ["microsoft"],
  microsoft: ["msft"],
  aapl: ["apple"],
  apple: ["aapl"],
  hco: ["hoefler"],
  hoefler: ["hco"],
};

function foundryTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t && t.length > 1 && !["the", "inc", "llc", "ltd", "gmbh", "type", "studio", "foundry", "co"].includes(t));
}

function isPlaceholderFoundry(raw: string | undefined): boolean {
  const clean = (raw ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!clean) return true;
  return GENERIC_FOUNDRY_PLACEHOLDERS.has(clean);
}

function isVendorAliasMatch(a: string, b: string): boolean {
  const compactA = a.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const compactB = b.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!compactA || !compactB) return false;
  if (compactA === compactB || compactA.includes(compactB) || compactB.includes(compactA)) return true;
  if (VENDOR_ALIASES[compactA]?.includes(compactB)) return true;
  const toksA = foundryTokens(a);
  const toksB = foundryTokens(b);
  for (const ta of toksA) {
    if (toksB.includes(ta)) return true;
    const aliases = VENDOR_ALIASES[ta] ?? [];
    if (aliases.some((al) => compactB.includes(al) || toksB.includes(al))) return true;
  }
  return false;
}

/** True when an embedded foundry is concrete, non-placeholder, and conflicts with expected foundry. */
export function hasFoundryConflict(
  embeddedFoundry: string | undefined,
  expectedFoundry: string | undefined,
): boolean {
  if (!embeddedFoundry?.trim() || !expectedFoundry?.trim()) return false;
  if (isPlaceholderFoundry(embeddedFoundry)) return false;
  return !isVendorAliasMatch(embeddedFoundry, expectedFoundry);
}

function canSafelyFillFoundry(
  embeddedFoundry: string | undefined,
  candidateFoundry: string | undefined,
): boolean {
  if (!candidateFoundry?.trim()) return false;
  if (!embeddedFoundry?.trim()) return true;
  if (isPlaceholderFoundry(embeddedFoundry)) return true;
  const compactEmb = embeddedFoundry.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const compactCand = candidateFoundry.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  return (compactEmb.length <= 5 && VENDOR_ALIASES[compactEmb]?.includes(compactCand)) || false;
}

export const STRUCTURAL_OPENTYPE_TAGS = new Set([
  "condensed",
  "slab",
  "coding",
  "rounded",
  "didone",
  "editorial",
  "symbols",
  "ligatures",
  "color",
  "emoji",
  "brush",
  "blackletter",
  "pixel",
  "retro",
  "handwritten",
]);

function collectVerifiedStructuralTags(font: FontRecord, untrustedSource?: string): string[] {
  const inferred = inferLocalStyle({
    family: font.family,
    fullName: font.fullName,
    fileName: font.fileName,
    sFamilyClass: untrustedSource ? undefined : font.metrics?.sFamilyClass,
    panose: untrustedSource ? undefined : font.metrics?.panose,
    widthClass: font.metrics?.widthClass,
    isFixedPitch: font.metrics?.isFixedPitch,
    hasLigatures: font.otFeatures?.some((t) => t === "liga" || t === "dlig" || t === "rlig"),
    axes: font.axes,
  });
  return inferred.tags.filter((t) => STRUCTURAL_OPENTYPE_TAGS.has(t));
}

function canonicalTagSetEqual(a: readonly string[], b: readonly string[]): boolean {
  const sa = Array.from(new Set(a.map((t) => t.trim().toLowerCase()).filter(Boolean))).sort();
  const sb = Array.from(new Set(b.map((t) => t.trim().toLowerCase()).filter(Boolean))).sort();
  if (sa.length !== sb.length) return false;
  for (let i = 0; i < sa.length; i += 1) {
    if (sa[i] !== sb[i]) return false;
  }
  return true;
}

function dedupeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim().toLowerCase();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function addRuntimeFeatureTags(font: FontRecord, baseTags: string[]): string[] {
  const extra: string[] = [...baseTags];
  if (font.otFeatures?.some((t) => t === "liga" || t === "dlig" || t === "rlig")) {
    extra.push("ligatures");
  }
  if (font.colorKind && font.colorKind !== "none") {
    extra.push("color");
    if (/emoji/i.test(`${font.family} ${font.fileName ?? ""}`)) extra.push("emoji");
  }
  return dedupeTags(extra);
}

function evaluateFontLookup(
  font: FontRecord,
  lookup: { byExact: Map<string, FontRecord>; byNorm: Map<string, FontRecord> },
): FontMetadataLookupResult {
  const untrustedSource = detectUntrustedFontSource(font);
  const googleMatch = findByName(font, lookup);
  let curatedMatch = googleMatch ? undefined : findByName(font, CURATED_LOOKUP);
  if (curatedMatch && hasFoundryConflict(font.foundry, curatedMatch.foundry)) {
    curatedMatch = undefined;
  }
  const changedFields: string[] = [];
  let source: MetadataCorrectionSource = "heuristic";
  const reasons: string[] = [];

  let category: FontCategory | undefined;
  let license: FontMetadataCorrection["license"];
  let licenseName: string | undefined;
  let foundry: string | undefined;
  let italic: boolean | undefined;
  let tags: string[] | undefined;

  if (googleMatch) {
    source = "google-catalog";
    reasons.push(`Matched Google Fonts: ${googleMatch.family}`);
    if (googleMatch.category && googleMatch.category !== font.category) {
      category = googleMatch.category;
      changedFields.push("category");
    }
    if (
      !font.licenseUserSet &&
      !untrustedSource &&
      font.license === "unknown" &&
      googleMatch.license === "free"
    ) {
      license = googleMatch.license;
      if (googleMatch.licenseName) licenseName = googleMatch.licenseName;
      changedFields.push("license");
    }
    const structuralTags = collectVerifiedStructuralTags(font, untrustedSource);
    const candidateTags = addRuntimeFeatureTags(font, [...googleMatch.tags, ...structuralTags]);
    if (!canonicalTagSetEqual(font.tags, candidateTags)) {
      tags = candidateTags;
      changedFields.push("tags");
    }
    if (googleMatch.foundry && canSafelyFillFoundry(font.foundry, googleMatch.foundry)) {
      foundry = googleMatch.foundry;
      changedFields.push("foundry");
    }
  } else if (curatedMatch) {
    source = "curated-catalog";
    reasons.push(`Matched curated foundry catalog: ${curatedMatch.family} (${curatedMatch.foundry})`);
    if (curatedMatch.category !== font.category) {
      category = curatedMatch.category;
      changedFields.push("category");
    }
    if (
      !font.licenseUserSet &&
      !untrustedSource &&
      font.license === "unknown" &&
      curatedMatch.license !== "unknown"
    ) {
      license = curatedMatch.license;
      licenseName = curatedMatch.licenseName;
      changedFields.push("license");
    }
    if (canSafelyFillFoundry(font.foundry, curatedMatch.foundry)) {
      foundry = curatedMatch.foundry;
      changedFields.push("foundry");
    }
    const structuralTags = collectVerifiedStructuralTags(font, untrustedSource);
    const candidateTags = addRuntimeFeatureTags(font, [...curatedMatch.tags, ...structuralTags]);
    if (!canonicalTagSetEqual(font.tags, candidateTags)) {
      tags = candidateTags;
      changedFields.push("tags");
    }
  } else {
    const inferred = inferLocalStyle({
      family: font.family,
      fullName: font.fullName,
      fileName: font.fileName,
      sFamilyClass: untrustedSource ? undefined : font.metrics?.sFamilyClass,
      panose: untrustedSource ? undefined : font.metrics?.panose,
      widthClass: font.metrics?.widthClass,
      isFixedPitch: font.metrics?.isFixedPitch,
      hasLigatures: font.otFeatures?.some((t) => t === "liga" || t === "dlig" || t === "rlig"),
      axes: font.axes,
    });
    if (
      inferred.category !== font.category &&
      (inferred.fromName || font.category === "sans" || Boolean(untrustedSource))
    ) {
      category = inferred.category;
      changedFields.push("category");
      reasons.push(`Style classified as ${CATEGORY_LABEL[inferred.category]}`);
    }
    const canonicalInferredTags = addRuntimeFeatureTags(font, inferred.tags);
    if (
      (canonicalInferredTags.length > 0 || Boolean(untrustedSource)) &&
      !canonicalTagSetEqual(font.tags, canonicalInferredTags)
    ) {
      tags = canonicalInferredTags;
      changedFields.push("tags");
      reasons.push("Updated OpenType/name style tags");
    }
  }

  if (!font.italic && isItalicOnlyFace(font)) {
    italic = true;
    changedFields.push("italic");
    reasons.push("Detected italic face from filename/axes");
  }

  if (!license && !font.licenseUserSet && font.license === "unknown") {
    const refined = refineLicense(
      {
        license: font.license,
        licenseName: [font.licenseName, font.copyright, font.foundry].filter(Boolean).join("\n"),
        fileName: font.fileName,
      },
      {
        fileName: font.fileName,
        relativePath: font.originPath,
      },
    );
    if (refined.license !== "unknown" && !(untrustedSource && refined.license === "free")) {
      license = refined.license;
      if (refined.licenseName) licenseName = refined.licenseName;
      changedFields.push("license");
      reasons.push(`Detected license: ${refined.licenseName || refined.license}`);
    }
  }

  if (untrustedSource && !reasons.some((r) => r.includes(untrustedSource))) {
    reasons.push(`Source flagged: ${untrustedSource} (dummy/personal metadata risk)`);
  }

  const hasChanges = changedFields.length > 0 || Boolean(untrustedSource);
  if (!hasChanges) {
    return {
      fontId: font.id,
      hasChanges: false,
      changedFields: [],
      correction: null,
      matchedCatalogFamily: googleMatch?.family ?? curatedMatch?.family,
    };
  }

  const correction: FontMetadataCorrection = {
    ...(category !== undefined ? { category } : {}),
    ...(license !== undefined ? { license } : {}),
    ...(licenseName !== undefined ? { licenseName } : {}),
    ...(foundry !== undefined ? { foundry } : {}),
    ...(italic !== undefined ? { italic } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(untrustedSource ? { untrustedSource } : {}),
    source,
    reason: reasons.join(" · "),
    updatedAt: Date.now(),
  };

  return {
    fontId: font.id,
    hasChanges: true,
    changedFields,
    correction,
    ...(untrustedSource ? { untrustedSource } : {}),
    ...(googleMatch
      ? { matchedCatalogFamily: googleMatch.family }
      : curatedMatch
        ? { matchedCatalogFamily: curatedMatch.family }
        : {}),
  };
}

/** Build structured Original -> Corrected field diff rows for Inspector and Batch Preview UI. */
export function computeMetadataDiff(
  rawFont: FontRecord,
  correction: FontMetadataCorrection | undefined,
): MetadataDiffRow[] {
  if (!correction) return [];
  const rows: MetadataDiffRow[] = [];

  if (correction.category !== undefined && correction.category !== rawFont.category) {
    rows.push({
      field: "category",
      label: "Style",
      before: CATEGORY_LABEL[rawFont.category] ?? rawFont.category,
      after: CATEGORY_LABEL[correction.category] ?? correction.category,
    });
  }
  if (correction.license !== undefined && correction.license !== rawFont.license) {
    const beforeLic = LICENSE_LABEL[rawFont.license] ?? rawFont.license;
    const afterLic = correction.licenseName
      ? `${LICENSE_LABEL[correction.license]} (${correction.licenseName})`
      : LICENSE_LABEL[correction.license];
    rows.push({
      field: "license",
      label: "License",
      before: beforeLic,
      after: afterLic,
    });
  }
  if (
    correction.foundry !== undefined &&
    correction.foundry.trim() &&
    correction.foundry.trim().toLowerCase() !== (rawFont.foundry ?? "").trim().toLowerCase()
  ) {
    rows.push({
      field: "foundry",
      label: "Foundry",
      before: rawFont.foundry?.trim() || "—",
      after: correction.foundry.trim(),
    });
  }
  if (
    correction.designer !== undefined &&
    correction.designer.trim() &&
    correction.designer.trim().toLowerCase() !== (rawFont.designer ?? "").trim().toLowerCase()
  ) {
    rows.push({
      field: "designer",
      label: "Designer",
      before: rawFont.designer?.trim() || "—",
      after: correction.designer.trim(),
    });
  }
  if (correction.italic !== undefined && correction.italic !== rawFont.italic) {
    rows.push({
      field: "italic",
      label: "Italic",
      before: rawFont.italic ? "Italic" : "Upright",
      after: correction.italic ? "Italic" : "Upright",
    });
  }
  if (correction.tags !== undefined && !canonicalTagSetEqual(rawFont.tags, correction.tags)) {
    const beforeSet = new Set(rawFont.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
    const afterSet = new Set(correction.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
    const addedTags = Array.from(afterSet).filter((t) => !beforeSet.has(t));
    const removedTags = Array.from(beforeSet).filter((t) => !afterSet.has(t));
    rows.push({
      field: "tags",
      label: "Tags",
      before: rawFont.tags.length ? rawFont.tags.join(", ") : "none",
      after: correction.tags.length ? correction.tags.join(", ") : "none",
      addedTags,
      removedTags,
    });
  }

  return rows;
}

/** Non-destructively look up metadata corrections for a single font against catalog + OpenType heuristics. */
export function lookupFontMetadata(
  font: FontRecord,
  googleFonts: readonly FontRecord[] = [],
): FontMetadataLookupResult {
  return evaluateFontLookup(font, buildCatalogLookup(googleFonts));
}

/** Apply a stored correction overlay at read-time without ever mutating the original FontRecord. */
export function applyMetadataCorrection(
  font: FontRecord,
  corrections: Record<string, FontMetadataCorrection>,
  enabled: boolean,
): FontRecord {
  if (!enabled) return font;
  const c = corrections[font.id];
  if (!c) return font;
  const nextTags = c.tags !== undefined ? c.tags : font.tags;
  const hasOverlay =
    c.category !== undefined ||
    c.license !== undefined ||
    c.licenseName !== undefined ||
    c.foundry !== undefined ||
    c.designer !== undefined ||
    c.italic !== undefined ||
    c.tags !== undefined;
  if (!hasOverlay) return font;
  return {
    ...font,
    ...(c.category !== undefined ? { category: c.category } : {}),
    ...(c.license !== undefined ? { license: c.license } : {}),
    ...(c.licenseName !== undefined ? { licenseName: c.licenseName } : {}),
    ...(c.foundry !== undefined ? { foundry: c.foundry } : {}),
    ...(c.designer !== undefined ? { designer: c.designer } : {}),
    ...(c.italic !== undefined ? { italic: c.italic } : {}),
    ...(c.tags !== undefined ? { tags: nextTags } : {}),
  };
}

/** Resolve an array of fonts through the correction overlay (zero allocation when disabled or empty). */
export function resolveFontsWithCorrections(
  fonts: FontRecord[],
  corrections: Record<string, FontMetadataCorrection>,
  enabled: boolean,
): FontRecord[] {
  if (!enabled || !fonts.length || Object.keys(corrections).length === 0) {
    return fonts;
  }
  let changed = false;
  const out = fonts.map((font) => {
    const next = applyMetadataCorrection(font, corrections, true);
    if (next !== font) changed = true;
    return next;
  });
  return changed ? out : fonts;
}

function alignFamilySiblings(
  localFonts: readonly FontRecord[],
  corrections: Record<string, FontMetadataCorrection>,
  scopedIds?: ReadonlySet<string>,
) {
  const bestByNorm = new Map<string, FontMetadataCorrection>();
  const rankSource = (s: MetadataCorrectionSource) =>
    s === "manual"
      ? 4
      : s === "google-catalog"
        ? 3
        : s === "curated-catalog" || s === "trusted-web"
          ? 2
          : 1;

  for (const f of localFonts) {
    const c = corrections[f.id];
    if (!c) continue;
    const key = normalizeLookupFamilyKey(f.family);
    if (!key) continue;
    const prev = bestByNorm.get(key);
    if (!prev || rankSource(c.source) > rankSource(prev.source)) {
      bestByNorm.set(key, c);
    }
  }

  for (const f of localFonts) {
    if (scopedIds && !scopedIds.has(f.id)) continue;
    const cur = corrections[f.id];
    if (cur?.source === "manual") continue;
    const key = normalizeLookupFamilyKey(f.family);
    const consensus = key ? bestByNorm.get(key) : undefined;
    if (!consensus) continue;
    const untrusted = detectUntrustedFontSource(f);
    const baseSource: MetadataCorrectionSource =
      consensus.source === "manual" ? "curated-catalog" : consensus.source;
    const updated: FontMetadataCorrection = cur
      ? { ...cur }
      : {
          source: baseSource,
          reason: consensus.reason ?? `Aligned with family sibling (${f.family})`,
          updatedAt: consensus.updatedAt || Date.now(),
        };
    if (
      !updated.foundry &&
      consensus.foundry &&
      !hasFoundryConflict(f.foundry, consensus.foundry) &&
      canSafelyFillFoundry(f.foundry, consensus.foundry)
    ) {
      updated.foundry = consensus.foundry;
    }
    if (!updated.designer && consensus.designer && !f.designer?.trim()) {
      updated.designer = consensus.designer;
    }
    if (!updated.category && consensus.category && consensus.category !== f.category) {
      updated.category = consensus.category;
    }
    if (
      !updated.license &&
      consensus.license &&
      !f.licenseUserSet &&
      !untrusted &&
      f.license === "unknown"
    ) {
      updated.license = consensus.license;
      if (consensus.licenseName) updated.licenseName = consensus.licenseName;
    }
    if (consensus.tags?.length) {
      const ownStructural = collectVerifiedStructuralTags(f, untrusted);
      const familyBase = consensus.tags.filter((t) => !STRUCTURAL_OPENTYPE_TAGS.has(t) || t !== "condensed");
      const mergedTags = canonicalTags([
        ...(updated.tags ?? []),
        ...familyBase,
        ...ownStructural,
      ]);
      if (mergedTags.length > 0 && !canonicalTagSetEqual(f.tags, mergedTags)) {
        updated.tags = mergedTags;
      }
    }
    if (cur || hasFieldCorrection(updated, f)) {
      corrections[f.id] = updated;
    }
  }
}

/**
 * Dry-run preview for Batch / Watched-Folder Metadata Lookup Dialog.
 * Runs the exact same sibling-alignment pass as `lookupAllLocalMetadata` without mutating store state.
 */
export function previewBatchMetadataLookup(
  localFonts: readonly FontRecord[],
  googleFonts: readonly FontRecord[],
  existing: Record<string, FontMetadataCorrection>,
  onlyIds?: ReadonlySet<string>,
): {
  items: BatchLookupPreviewItem[];
  unmatchedFonts: FontRecord[];
  scanned: number;
  corrected: number;
  untrusted: number;
} {
  const lookup = buildCatalogLookup(googleFonts);
  const draft: Record<string, FontMetadataCorrection> = { ...existing };
  const evalMeta = new Map<string, FontMetadataLookupResult>();
  let scanned = 0;
  let untrusted = 0;
  const scopedFonts: FontRecord[] = [];

  for (const font of localFonts) {
    if (onlyIds && !onlyIds.has(font.id)) continue;
    scopedFonts.push(font);
    scanned += 1;
    const prev = existing[font.id];
    if (prev?.source === "manual") continue;

    const res = evaluateFontLookup(font, lookup);
    evalMeta.set(font.id, res);
    if (res.untrustedSource) untrusted += 1;
    if (prev?.source === "trusted-web") {
      // Preserve verified live-web metadata (designer, reason, category, license, foundry, tags)
      // while letting offline evaluation only fill fields missing from the live-web record.
      if (res.correction) {
        const mergedTags = canonicalTags([
          ...(prev.tags ?? []),
          ...(res.correction.tags ?? []),
        ]);
        draft[font.id] = {
          ...res.correction,
          ...prev,
          ...(mergedTags.length ? { tags: mergedTags } : {}),
          ...(prev.note ? { note: prev.note } : {}),
        };
      }
      continue;
    }
    if (res.correction) {
      draft[font.id] = {
        ...res.correction,
        ...(prev?.note ? { note: prev.note } : {}),
      };
    }
  }

  alignFamilySiblings(localFonts, draft, onlyIds);

  const items: BatchLookupPreviewItem[] = [];
  const unmatchedFonts: FontRecord[] = [];
  let corrected = 0;

  for (const font of scopedFonts) {
    if (existing[font.id]?.source === "manual") continue;
    const res = evalMeta.get(font.id);
    const correction = draft[font.id];
    const diff = correction ? computeMetadataDiff(font, correction) : [];
    if (diff.length > 0) corrected += 1;
    if (correction && (diff.length > 0 || Boolean(res?.untrustedSource))) {
      items.push({
        font,
        correction,
        diff,
        ...(res?.untrustedSource ? { untrustedSource: res.untrustedSource } : {}),
        ...(res?.matchedCatalogFamily ? { matchedCatalogFamily: res.matchedCatalogFamily } : {}),
      });
    } else if (!res?.matchedCatalogFamily && correction?.source !== "trusted-web") {
      unmatchedFonts.push(font);
    }
  }

  return { items, unmatchedFonts, scanned, corrected, untrusted };
}

/**
 * Batch lookup for all local fonts (or a scoped subset such as a watched folder or fresh import).
 * Preserves existing manual overrides and personal notes while never mutating original FontRecords.
 */
export function lookupAllLocalMetadata(
  localFonts: readonly FontRecord[],
  googleFonts: readonly FontRecord[],
  existing: Record<string, FontMetadataCorrection>,
  onlyIds?: ReadonlySet<string>,
): {
  nextCorrections: Record<string, FontMetadataCorrection>;
  scanned: number;
  corrected: number;
  untrusted: number;
} {
  const lookup = buildCatalogLookup(googleFonts);
  const nextCorrections: Record<string, FontMetadataCorrection> = { ...existing };
  let scanned = 0;
  let untrusted = 0;
  const scopedFonts: FontRecord[] = [];

  for (const font of localFonts) {
    if (onlyIds && !onlyIds.has(font.id)) continue;
    scopedFonts.push(font);
    scanned += 1;
    const prev = existing[font.id];
    const res = evaluateFontLookup(font, lookup);
    if (res.untrustedSource) untrusted += 1;

    if (prev?.source === "manual") {
      if (res.untrustedSource && !prev.untrustedSource) {
        nextCorrections[font.id] = { ...prev, untrustedSource: res.untrustedSource };
      }
      continue;
    }

    if (prev?.source === "trusted-web") {
      if (res.correction) {
        const mergedTags = canonicalTags([
          ...(prev.tags ?? []),
          ...(res.correction.tags ?? []),
        ]);
        nextCorrections[font.id] = {
          ...res.correction,
          ...prev,
          ...(mergedTags.length ? { tags: mergedTags } : {}),
          ...(prev.note ? { note: prev.note } : {}),
        };
      }
      continue;
    }

    if (res.correction) {
      nextCorrections[font.id] = {
        ...res.correction,
        ...(prev?.note ? { note: prev.note } : {}),
      };
    } else if (prev && prev.note) {
      // Preserve personal note even if auto-lookup found no field diffs anymore.
      nextCorrections[font.id] = {
        note: prev.note,
        source: "manual",
        updatedAt: prev.updatedAt,
      };
    } else if (prev && !prev.note) {
      delete nextCorrections[font.id];
    }
  }

  alignFamilySiblings(localFonts, nextCorrections, onlyIds);

  let corrected = 0;
  for (const font of scopedFonts) {
    if (existing[font.id]?.source === "manual") continue;
    const c = nextCorrections[font.id];
    if (c && hasFieldCorrection(c, font)) corrected += 1;
  }

  return { nextCorrections, scanned, corrected, untrusted };
}

/** Merge verified live web metadata hits with the exact same strict honesty & conflict guards. */
export function applyWebMetadataHits(
  localFonts: readonly FontRecord[],
  existing: Record<string, FontMetadataCorrection>,
  hits: readonly TrustedWebMetadataHit[],
  onlyIds?: ReadonlySet<string>,
): {
  nextCorrections: Record<string, FontMetadataCorrection>;
  checked: number;
  corrected: number;
} {
  const nextCorrections: Record<string, FontMetadataCorrection> = { ...existing };
  const hitByExact = new Map<string, TrustedWebMetadataHit>();
  const hitByNorm = new Map<string, TrustedWebMetadataHit>();
  for (const h of hits) {
    const exact = h.queryFamily.trim().toLowerCase();
    const mExact = h.matchedFamily.trim().toLowerCase();
    if (exact && !hitByExact.has(exact)) hitByExact.set(exact, h);
    if (mExact && !hitByExact.has(mExact)) hitByExact.set(mExact, h);
    const normQ = normalizeLookupFamilyKey(h.queryFamily);
    const normM = normalizeLookupFamilyKey(h.matchedFamily);
    if (normQ && !hitByNorm.has(normQ)) hitByNorm.set(normQ, h);
    if (normM && !hitByNorm.has(normM)) hitByNorm.set(normM, h);
  }

  let checked = 0;
  let corrected = 0;
  for (const font of localFonts) {
    if (onlyIds && !onlyIds.has(font.id)) continue;
    checked += 1;
    const prev = existing[font.id];
    if (prev?.source === "manual") continue;
    const hit = findByName(font, { byExact: hitByExact, byNorm: hitByNorm });
    if (!hit) continue;
    if (hasFoundryConflict(font.foundry, hit.foundry)) continue;

    const untrustedSource = detectUntrustedFontSource(font);
    let category: FontCategory | undefined;
    let license: FontMetadataCorrection["license"];
    let licenseName: string | undefined;
    let foundry: string | undefined;
    let designer: string | undefined;
    let tags: string[] | undefined;

    const mappedCat = hit.category as FontCategory | undefined;
    if (mappedCat && mappedCat !== font.category) category = mappedCat;
    if (!font.licenseUserSet && !untrustedSource && font.license === "unknown" && hit.license === "free") {
      license = "free";
      if (hit.licenseName) licenseName = hit.licenseName;
    }
    if (hit.foundry && canSafelyFillFoundry(font.foundry, hit.foundry)) foundry = hit.foundry;
    if (hit.designer && !font.designer?.trim()) designer = hit.designer;
    const structural = collectVerifiedStructuralTags(font, untrustedSource);
    const candidateTags = addRuntimeFeatureTags(font, [...hit.tags, ...structural]);
    if (candidateTags.length > 0 && !canonicalTagSetEqual(font.tags, candidateTags)) {
      tags = candidateTags;
    }

    const basePrev = prev ? { ...prev } : {};
    const merged: FontMetadataCorrection = {
      ...basePrev,
      ...(category !== undefined ? { category } : {}),
      ...(license !== undefined ? { license } : {}),
      ...(licenseName !== undefined ? { licenseName } : {}),
      ...(foundry !== undefined ? { foundry } : {}),
      ...(designer !== undefined ? { designer } : {}),
      ...(tags !== undefined ? { tags } : {}),
      ...(untrustedSource ? { untrustedSource } : {}),
      ...(prev?.note ? { note: prev.note } : {}),
      source: "trusted-web",
      reason: `Verified online via ${hit.provider}: ${hit.matchedFamily} (${hit.verifiedAt})`,
      updatedAt: Date.now(),
    };
    if (hasFieldCorrection(merged, font)) {
      nextCorrections[font.id] = merged;
      corrected += 1;
    }
  }

  alignFamilySiblings(localFonts, nextCorrections, onlyIds);
  return { nextCorrections, checked, corrected };
}

/** True ONLY when a correction actually changes at least one metadata field (excludes note-only or warning-only entries). */
export function hasFieldCorrection(
  c: FontMetadataCorrection | undefined,
  rawFont?: FontRecord,
): boolean {
  if (!c) return false;
  if (rawFont) return computeMetadataDiff(rawFont, c).length > 0;
  return Boolean(
    c.category !== undefined ||
      c.license !== undefined ||
      c.licenseName !== undefined ||
      c.foundry !== undefined ||
      c.designer !== undefined ||
      c.italic !== undefined ||
      (c.tags !== undefined && c.tags.length > 0),
  );
}

/** True when a correction contains at least one field correction or note/warning worth displaying. */
export function hasVisibleCorrection(c: FontMetadataCorrection | undefined): boolean {
  if (!c) return false;
  return Boolean(
    c.category !== undefined ||
      c.license !== undefined ||
      c.licenseName !== undefined ||
      c.foundry !== undefined ||
      c.designer !== undefined ||
      c.italic !== undefined ||
      (c.tags && c.tags.length > 0) ||
      (c.note && c.note.trim().length > 0) ||
      c.untrustedSource,
  );
}
