export type FontCategory = "sans" | "serif" | "display" | "handwriting" | "mono" | "other" | "icons";
export type FontSource = "google" | "local" | "system";
export type FontLicense = "free" | "freeware" | "personal" | "commercial" | "unknown";
export type MetadataCorrectionSource =
  | "google-catalog"
  | "curated-catalog"
  | "trusted-web"
  | "heuristic"
  | "manual";

export interface FontMetadataCorrection {
  category?: FontCategory;
  license?: FontLicense;
  licenseName?: string;
  foundry?: string;
  designer?: string;
  italic?: boolean;
  tags?: string[];
  note?: string;
  source: MetadataCorrectionSource;
  reason?: string;
  untrustedSource?: string;
  updatedAt: number;
}
export type PreviewTheme = "paper" | "ink" | "newsprint" | "blueprint";
export type LibraryView = "grid" | "list";
export type PreviewAlign = "left" | "center" | "right";
export type PreviewTextTransform = "none" | "uppercase" | "lowercase" | "capitalize";
export type LibrarySort = "name-asc" | "name-desc" | "popular" | "recent";
export type LibraryScope =
  | "all"
  | "activated"
  | "favorites"
  | "uploaded"
  | "google"
  | "gfonts"
  | "system"
  | "recent"
  | `collection:${string}`
  | `category:${FontCategory}`
  | `tag:${string}`
  | `license:${FontLicense}`;

export type LibraryFacet =
  | ""
  | `license:${FontLicense}`
  | `category:${FontCategory}`
  | `tag:${string}`;

export function isFacetScope(value: string): value is Exclude<LibraryFacet, ""> {
  return value.startsWith("license:") || value.startsWith("category:") || value.startsWith("tag:");
}

export interface FontRecord {
  id: string;
  family: string;
  /** Name ID 4 (or family + subfamily) for local files. Card title; family stays the activate key. */
  fullName?: string;
  source: FontSource;
  /** Official Google Fonts catalog entry. */
  catalog?: "google";
  category: FontCategory;
  weights: number[];
  italic: boolean;
  variable: boolean;
  /** Catalog claims VF; card badge uses `variable` = on-disk VF. Facet uses either. */
  catalogVariable?: boolean;
  tags: string[];
  popularity: number;
  license: FontLicense;
  licenseName?: string;
  licenseUserSet?: boolean;
  /** OpenType fvar axes when known (uploads) or inferred (Google). */
  axes?: { tag: string; name: string; min: number; max: number; def: number }[];
  /** OpenType GSUB/GPOS feature tags when parsed from the file. */
  otFeatures?: string[];
  /** Named instances from fvar (Regular, Bold, …). STAT value tables are not a second chip list. */
  instances?: { name: string; coords: Record<string, number> }[];
  /** gvar, CFF2, or WOFF2 wrapper. */
  varStorage?: string;
  /* local-only */
  fileName?: string;
  fileSize?: number;
  checksum?: string;
  version?: string;
  foundry?: string;
  designer?: string;
  copyright?: string;
  glyphCount?: number;
  cssFamily?: string;
  addedAt?: number;
  kerningKey?: string;
  /** Detected OpenType color tables, if any. */
  colorKind?: "none" | "colrv0" | "colrv1" | "svg" | "cbdt" | "sbix";
  /** Absolute path when this face comes from a watched folder (file stays put). */
  originPath?: string;
  /** Script from the font's own cmap at import, when it differs from the name guess (Card 36). */
  script?: import("./scripts").ScriptKind;
  /** Custom fallback preview string derived from cmap/PUA when Latin is absent. */
  customSample?: string;
  /** cmap at import covers Latin A–Z/a–z ≥ 90 % (FORM-S12 §4 second preview line). */
  coversLatin?: boolean;
  /** Face index inside a watched TTC/OTC `originPath` (absent = 0 / single font). */
  faceIndex?: number;
  /** OS/2 + head SuperSearch metrics. Missing xh/contrast = unknown (fail closed). */
  metrics?: FontMetrics;
}

/** From OS/2 + head only — never glyf. Contrast is Latin-Text PANOSE, not a stem raster. */
export interface FontMetrics {
  upem: number;
  weightClass: number;
  widthClass: number;
  xHeight?: number;
  capHeight?: number;
  /** 0–1 from Latin-Text PANOSE contrast. Missing = unknown, not zero. */
  contrast?: number;
  /** x-height / UPM when both exist. */
  xh?: number;
  /** Raw 10-byte OS/2 PANOSE descriptor. */
  panose?: number[];
  /** Raw OS/2 sFamilyClass big-endian value (class << 8 | subclass). */
  sFamilyClass?: number;
  /** Non-zero post.isFixedPitch flag from the post table. */
  isFixedPitch?: boolean;
}

export interface Collection {
  id: string;
  name: string;
  fontIds: string[];
  createdAt: number;
  parentId: string | null;
  /** Absolute folder on disk. Nested files stay in place; we only index them. */
  watchPath?: string;
  /** Activate new files found in watchPath (folder watch auto-activate). */
  autoActivate?: boolean;
  /** Optional smart import rule (Variable/Static, kinds, formats) applied on watch sync. */
  importFilter?: import("./import-options").SavedImportRule;
}

export interface PreviewSettings {
  sampleText: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  theme: PreviewTheme;
  view: LibraryView;
  sort: LibrarySort;
  align: PreviewAlign;
  italic: boolean;
  /** Optional case transform applied to specimen previews. */
  textTransform?: PreviewTextTransform;
  /** Optional global preview weight override (null = font default). */
  previewWeight?: number | null;
  /** When true, disable FitSpecimen auto-shrinking so cards show exact optical size. */
  trueSize?: boolean;
  /** When true, collapse sibling local/watched static cuts into one card per family. */
  groupLocalFamilies?: boolean;
}

export interface DuplicateGroup {
  key: string;
  reason: "checksum" | "binary" | "family-weight";
  fonts: FontRecord[];
  diffBytes?: number;
}

export const CATEGORY_LABEL: Record<FontCategory, string> = {
  sans: "Sans Serif",
  serif: "Serif",
  display: "Display",
  handwriting: "Handwriting",
  mono: "Monospace",
  other: "Other",
  icons: "Icons",
};

export const CATEGORY_ORDER: FontCategory[] = [
  "sans",
  "serif",
  "display",
  "handwriting",
  "mono",
  "other",
  "icons",
];

export const TAG_ORDER = [
  "geometric",
  "humanist",
  "grotesque",
  "neo-grotesque",
  "editorial",
  "condensed",
  "slab",
  "didone",
  "rounded",
  "coding",
  "script",
  "handwritten",
  "brush",
  "blackletter",
  "pixel",
  "retro",
  "technical",
  "accessible",
  "noto",
  "emoji",
  "color",
  "symbols",
  "ligatures",
  "arabic",
  "cjk",
  "indic",
  "hebrew",
  "thai",
  "cyrillic",
  "greek",
  "barcode",
  "math",
  "music",
] as const;

export const LICENSE_OPTIONS: FontLicense[] = ["free", "freeware", "personal", "commercial", "unknown"];

export const LICENSE_LABEL: Record<FontLicense, string> = {
  free: "Open",
  freeware: "Freeware",
  personal: "Personal",
  commercial: "Commercial",
  unknown: "Unknown",
};

export const LICENSE_HINT: Record<FontLicense, string> = {
  free: "Open license (OFL, Apache, MIT) — you may use it commercially.",
  freeware: "Free to use, but closed source — check the author before commercial work.",
  personal: "Free for personal use only — not for commercial work.",
  commercial: "Paid or foundry license — you need a valid license to use it.",
  unknown: "No license was found in the file; treat it as closed source until you confirm.",
};

export const SORT_LABEL: Record<LibrarySort, string> = {
  "name-asc": "A–Z",
  "name-desc": "Z–A",
  popular: "Popular",
  recent: "Recent",
};

export const ALIGN_LABEL: Record<PreviewAlign, string> = {
  left: "Align left",
  center: "Align center",
  right: "Align right",
};

export const SAMPLE_PRESETS = [
  "The quick brown fox jumps over the lazy dog",
  "Hamburgefonstiv",
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "abcdefghijklmnopqrstuvwxyz",
  "0123456789 &@$#%?!",
  "Pack my box with five dozen liquor jugs",
  "😀 🥰 🎉 ✨ 🌟 🔥 ❤️ 👍 🚀 🌈",
] as const;

export const DEFAULT_PREVIEW: PreviewSettings = {
  sampleText: SAMPLE_PRESETS[0],
  fontSize: 36,
  lineHeight: 1.3,
  letterSpacing: 0,
  theme: "paper",
  view: "grid",
  sort: "name-asc",
  align: "left",
  italic: false,
};
