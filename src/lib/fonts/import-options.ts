/**
 * Smart local font import analysis & filtering:
 * - Detects Variable vs. Static overlaps (both inside a dropped batch AND against existing local fonts).
 * - Classifies files by kind (variable, static upright, italic) and format (ttf, otf, ttc, woff2, woff).
 * - Provides smart defaults (e.g. Variable preferred over duplicate static files; web-only WOFF/WOFF2
 *   unchecked when desktop TTF/OTF files are present) while staying zero-friction for small clean drops.
 */

export type FontFileFormat = "ttf" | "otf" | "ttc" | "woff2" | "woff";
export type VarStaticMode = "variable" | "static" | "both";
export type FormatDedupeMode = "prefer-ttf" | "prefer-otf" | "keep-all";
export type ImportSourceMode = "upload" | "watch";
export type ImportPresetId = "smart" | "static-desktop" | "all";

export interface SavedImportRule {
  varStaticMode: VarStaticMode;
  formatDedupeMode?: FormatDedupeMode;
  includeVariable: boolean;
  includeStatic: boolean;
  includeItalic: boolean;
  formats: Record<FontFileFormat, boolean>;
  autoActivate: boolean;
  autoLookupMetadata?: boolean;
  excludeFamilies?: string[];
  excludeFiles?: string[];
}

const SAVED_RULE_KEY = "fonths:import-smart-prefs-v1";

export interface MinimalFileLike {
  name: string;
  size?: number;
  webkitRelativePath?: string;
  parsedFamily?: string;
  parsedFullName?: string;
  parsedWeight?: number;
  parsedWidthClass?: number;
  parsedItalic?: boolean;
  parsedVariable?: boolean;
  parsedHasWidthAxis?: boolean;
  parsedChecksum?: string;
  isMultiFaceCollection?: boolean;
}

export interface MinimalLocalFont {
  id: string;
  family: string;
  fullName?: string;
  variable?: boolean;
  italic?: boolean;
  fileName?: string;
  checksum?: string;
  axes?: { tag: string }[];
  metrics?: { widthClass?: number };
  weights?: number[];
}

export interface ClassifiedFontFile {
  index: number;
  name: string;
  size: number;
  relativePath: string;
  ext: FontFileFormat;
  familyKey: string;
  baseFamilyKey: string;
  conflictFamilyKey: string;
  familyLabel: string;
  fullName?: string;
  isVariable: boolean;
  isItalic: boolean;
  isWebOnly: boolean;
  weight?: number;
  widthClass?: number;
  hasWidthAxis?: boolean;
  checksum?: string;
  isMultiFaceCollection?: boolean;
}

export interface VarStaticConflict {
  familyKey: string;
  familyLabel: string;
  batchVariableCount: number;
  batchStaticCount: number;
  existingVariableIds: string[];
  existingStaticIds: string[];
  hasVariableItalic?: boolean;
}

export interface FormatConflict {
  familyKey: string;
  familyLabel: string;
  formats: FontFileFormat[];
  duplicateFaceCount: number;
}

export interface ImportBatchAnalysis {
  totalFiles: number;
  totalBytes: number;
  files: ClassifiedFontFile[];
  familyCount: number;
  varStaticConflicts: VarStaticConflict[];
  formatConflicts: FormatConflict[];
  existingFaceFormats?: Record<string, FontFileFormat[]>;
  variableCount: number;
  staticCount: number;
  staticUprightCount: number;
  italicCount: number;
  formats: Record<FontFileFormat, number>;
  presentFormats: FontFileFormat[];
  hasDesktop: boolean;
  hasWebOnly: boolean;
}

export interface ImportOptionsSelection {
  varStaticMode: VarStaticMode;
  formatDedupeMode?: FormatDedupeMode;
  dedupeExistingFormats?: boolean;
  replaceExistingOpposite: boolean;
  includeVariable: boolean;
  includeStatic: boolean;
  includeItalic: boolean;
  formats: Record<FontFileFormat, boolean>;
  autoActivate: boolean;
  autoLookupMetadata?: boolean;
  saveAsDefault?: boolean;
  excludeFamilies?: string[];
  excludeFiles?: string[];
  clearExcludedFamilies?: boolean;
}

export interface ImportOptionsRequest {
  analysis: ImportBatchAnalysis;
  mode: ImportSourceMode;
  folderLabel?: string;
  initialRule?: SavedImportRule;
}

const KNOWN_FORMATS = new Set<string>(["ttf", "otf", "ttc", "otc", "woff2", "woff"]);

const STYLE_TOKENS = new Set([
  "thin",
  "hairline",
  "extralight",
  "ultralight",
  "light",
  "regular",
  "normal",
  "book",
  "roman",
  "medium",
  "semibold",
  "demibold",
  "demi",
  "bold",
  "extrabold",
  "ultrabold",
  "black",
  "heavy",
  "extrablack",
  "ultrablack",
  "italic",
  "ital",
  "it",
  "oblique",
  "obl",
  "slanted",
  "variable",
  "variablefont",
  "varfont",
  "var",
  "vf",
  "static",
  "wght",
  "opsz",
  "wdth",
  "slnt",
  "grad",
  "soft",
  "wonk",
  "crsv",
  "casl",
  "mono",
]);

const WIDTH_VARIANT_TOKENS = new Set([
  "condensed",
  "semicondensed",
  "extracondensed",
  "ultracondensed",
  "narrow",
  "compressed",
  "compact",
  "expanded",
  "semiexpanded",
  "extraexpanded",
  "ultraexpanded",
  "extended",
  "wide",
]);

function varFileHasWidthAxis(stem: string): boolean {
  return /\bwdth\b|\[[^\]]*wdth[^\]]*\]|[-_,]wdth(?=$|[-_,\]])/i.test(stem);
}

function isPureWidthVariant(familyLabel: string, baseFamilyKey: string, familyKey: string): boolean {
  if (!familyKey || familyKey === baseFamilyKey) return false;
  const cleaned = familyLabel
    .replace(/\b\d+pt\b/gi, " ")
    .replace(/[-_]+/g, " ")
    .trim();
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const removed: string[] = [];
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1]!.toLowerCase();
    if (VARIANT_FAMILY_TOKENS.has(last) || STYLE_TOKENS.has(last)) {
      removed.push(last);
      tokens.pop();
    } else {
      break;
    }
  }
  return (
    removed.length > 0 &&
    removed.every((t) => WIDTH_VARIANT_TOKENS.has(t) || STYLE_TOKENS.has(t)) &&
    removed.some((t) => WIDTH_VARIANT_TOKENS.has(t))
  );
}

const VARIANT_FAMILY_TOKENS = new Set([
  ...WIDTH_VARIANT_TOKENS,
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
]);

function stripBaseVariantTokens(familyLabel: string): string {
  const cleaned = familyLabel
    .replace(/\b\d+pt\b/gi, " ")
    .replace(/[-_]+/g, " ")
    .trim();
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1]!.toLowerCase();
    if (VARIANT_FAMILY_TOKENS.has(last) || STYLE_TOKENS.has(last)) {
      tokens.pop();
    } else {
      break;
    }
  }
  return tokens.join(" ").trim() || familyLabel;
}

/** Parent directory of a variable font or the ancestor above `/static/...` when nested. */
function varFamilyFolderKey(relativePath: string, stripStaticSubdir: boolean): string {
  const normPath = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const slashIdx = normPath.lastIndexOf("/");
  if (slashIdx < 0) return "";
  let dir = normPath.slice(0, slashIdx).toLowerCase();
  if (stripStaticSubdir) {
    dir = dir.replace(/(?:^|\/)static(?:\/.*)?$/, "");
  }
  return dir;
}

export function normalizeExcludedFileKey(file: {
  name?: string;
  relativePath?: string;
  webkitRelativePath?: string;
}): string {
  return (file.relativePath || file.webkitRelativePath || file.name || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .trim()
    .toLowerCase();
}

export function normalizeImportFamilyKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function splitCamel(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim();
}

function extractFormat(fileName: string): FontFileFormat {
  const m = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  const raw = (m?.[1] ?? "ttf").toLowerCase();
  if (raw === "otc") return "ttc";
  if (KNOWN_FORMATS.has(raw)) return raw as FontFileFormat;
  return "ttf";
}

const GENERIC_DIR_SEGMENTS = new Set([
  "static",
  "fonts",
  "font",
  "desktop",
  "web",
  "webfont",
  "webfonts",
  "otf",
  "ttf",
  "ttc",
  "woff",
  "woff2",
  "variable",
  "varfont",
  "vf",
  "italic",
  "italics",
  "upright",
  "roman",
]);

function inferParentFolderLabel(relativePath: string): string {
  const norm = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = norm.split("/").filter(Boolean);
  if (parts.length < 2) return "";
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const seg = parts[i]!.trim();
    if (!seg) continue;
    const lower = seg.toLowerCase();
    if (GENERIC_DIR_SEGMENTS.has(lower) || /^\d+pt$/i.test(lower) || /^v\d+(?:\.\d+)*$/i.test(lower)) {
      continue;
    }
    return seg.replace(/[-_]+/g, " ").trim();
  }
  return "";
}

function isPureStyleStem(stem: string): boolean {
  let clean = stem.replace(/\[[^\]]+\]/g, " ");
  clean = clean.replace(/[-_\s]*variablefont(?:[-_,\s]+[a-z0-9]+)*/gi, " ");
  clean = clean.replace(/[-_\s]*\d+pt\b/gi, " ");
  const tokens = clean
    .replace(/[-_]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.every((tok) => {
    const lower = tok.toLowerCase();
    const withoutItalic = lower.replace(/(italic|oblique|ital)$/i, "");
    return (
      STYLE_TOKENS.has(lower) ||
      VARIANT_FAMILY_TOKENS.has(lower) ||
      (withoutItalic !== "" &&
        withoutItalic !== lower &&
        (STYLE_TOKENS.has(withoutItalic) || VARIANT_FAMILY_TOKENS.has(withoutItalic)))
    );
  });
}

const WEB_NOISE_TAIL = new Set([
  "webfont",
  "webfonts",
  "subset",
  "latin",
  "latinext",
  "cyrillic",
  "cyrillicext",
  "greek",
  "greekext",
  "vietnamese",
]);

function stripTrailingStyleTokens(stem: string, relativePath = ""): string {
  // When filename consists purely of style/weight markers (e.g. `MyFont/Regular.ttf`,
  // `MyFont/static/BoldItalic.ttf`, `MyFont/Variable.ttf`), infer family from its parent folder.
  if (relativePath && isPureStyleStem(stem)) {
    const parentLabel = inferParentFolderLabel(relativePath);
    if (parentLabel) return parentLabel;
  }
  // Remove bracketed axis declarations like [wght] or [opsz,wght].
  let clean = stem.replace(/\[[^\]]+\]/g, " ");
  // Remove VariableFont_... suffixes (e.g. Inter-VariableFont_opsz,wght).
  clean = clean.replace(/[-_\s]*variablefont(?:[-_,\s]+[a-z0-9]+)*/gi, " ");
  // Strip camelCase or separator `Variable` / `VF` suffix before tokenizing (e.g. InterVariable-Italic / Amulya-VariableItalic -> Inter / Amulya).
  clean = clean
    .replace(/([a-z0-9])(?:Variable|VF)(?=$|[-_\s,]|Italic|Oblique)/g, "$1 ")
    .replace(/(?:^|[-_\s])(?:Variable|VF)(?=$|[-_\s,]|Italic|Oblique)/gi, " ");
  // Remove optical size suffixes like _18pt, _24pt, -18pt.
  clean = clean.replace(/[-_\s]+\d+pt\b/gi, " ");
  // Split into tokens on separators.
  const tokens = clean
    .replace(/[-_]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  // Strip trailing compound weight/style tokens & web subset/version markers (e.g. BoldItalic, webfont, v13-latin-400).
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1]!.toLowerCase();
    const withoutItalic = last.replace(/(italic|oblique|ital)$/i, "");
    if (
      STYLE_TOKENS.has(last) ||
      WEB_NOISE_TAIL.has(last) ||
      /^(?:[1-9]00i?|v\d+)$/.test(last) ||
      (withoutItalic && withoutItalic !== last && STYLE_TOKENS.has(withoutItalic))
    ) {
      tokens.pop();
    } else {
      break;
    }
  }
  return tokens.join(" ").trim() || stem;
}

export function classifyFontFile(file: MinimalFileLike, index: number): ClassifiedFontFile {
  const name = file.name || `font-${index}.ttf`;
  const relativePath = (file.webkitRelativePath || "").replace(/\\/g, "/");
  const ext = extractFormat(name);
  const stem = name.replace(/\.[^.]+$/, "");
  const lowerStem = stem.toLowerCase();
  const lowerPath = relativePath.toLowerCase();

  const inStaticDir = /(?:^|\/)static\//.test(lowerPath);
  const hasVarMarker =
    /\[[A-Za-z0-9]{4}(?:,[A-Za-z0-9]{4})*\]/.test(stem) ||
    /variablefont/i.test(stem) ||
    /[a-z0-9](?:Variable|VF)(?:$|[-_\s,]|Italic|Oblique)/.test(stem) ||
    /(?:^|[-_\s])(variable|varfont|vf)(?:$|[-_\s,]|italic|oblique)/i.test(stem) ||
    /(?:^|[-_])(?:opsz[-_,])?wght(?:$|[-_,])/i.test(stem);

  const isVariable =
    file.parsedVariable !== undefined ? file.parsedVariable : hasVarMarker && !inStaticDir;
  const isItalic =
    file.parsedItalic !== undefined
      ? file.parsedItalic
      : /(?:italic|oblique)/i.test(lowerStem) ||
        /(?:^|[-_])(?:it|ital|[1-9]00i)(?:$|[-_])/i.test(lowerStem) ||
        /(?:^|\/)italics?\//.test(lowerPath);
  const isWebOnly = ext === "woff" || ext === "woff2";

  const rawLabel = file.parsedFamily?.trim() || stripTrailingStyleTokens(stem, relativePath);
  const familyLabel = file.parsedFamily?.trim()
    ? rawLabel
    : splitCamel(rawLabel) || rawLabel || stem;
  const familyKey = normalizeImportFamilyKey(familyLabel) || normalizeImportFamilyKey(stem);
  const baseFamilyKey = normalizeImportFamilyKey(stripBaseVariantTokens(familyLabel)) || familyKey;

  return {
    index,
    name,
    size: typeof file.size === "number" ? file.size : 0,
    relativePath,
    ext,
    familyKey,
    baseFamilyKey,
    conflictFamilyKey: familyKey,
    familyLabel,
    isVariable,
    isItalic,
    isWebOnly,
    ...(file.parsedFullName ? { fullName: file.parsedFullName } : {}),
    ...(file.parsedWeight ? { weight: file.parsedWeight } : {}),
    ...(file.parsedWidthClass ? { widthClass: file.parsedWidthClass } : {}),
    ...(file.parsedHasWidthAxis !== undefined ? { hasWidthAxis: file.parsedHasWidthAxis } : {}),
    ...(file.parsedChecksum ? { checksum: file.parsedChecksum } : {}),
    ...(file.isMultiFaceCollection ? { isMultiFaceCollection: true } : {}),
  };
}

export function analyzeImportBatch(
  files: MinimalFileLike[],
  existingLocalFonts: MinimalLocalFont[] = [],
): ImportBatchAnalysis {
  const classified = files.map((f, i) => classifyFontFile(f, i));
  const formats: Record<FontFileFormat, number> = {
    ttf: 0,
    otf: 0,
    ttc: 0,
    woff2: 0,
    woff: 0,
  };

  // Map variable families by baseFamilyKey AND by direct VF parent folder (for `/static/...` subtrees)
  // so width/optical statics fold cleanly only when covered by the VF's axes or `/static/` archive.
  const varBaseToKey = new Map<string, { key: string; label: string; hasWidthAxis: boolean }>();
  const dirVarKeys = new Map<string, { keys: Set<string>; label: string }>();
  for (const font of existingLocalFonts) {
    if (!font.variable) continue;
    const key = normalizeImportFamilyKey(font.family);
    const baseKey = normalizeImportFamilyKey(stripBaseVariantTokens(font.family)) || key;
    const hasWidthAxis = Boolean(
      font.axes?.some((a) => a.tag === "wdth") || varFileHasWidthAxis(font.fileName ?? ""),
    );
    if (key && baseKey) {
      const prev = varBaseToKey.get(baseKey);
      if (!prev) varBaseToKey.set(baseKey, { key, label: font.family, hasWidthAxis });
      else if (hasWidthAxis && !prev.hasWidthAxis) prev.hasWidthAxis = true;
    }
  }
  for (const item of classified) {
    if (!item.isVariable) continue;
    const hasWidthAxis = item.hasWidthAxis ?? varFileHasWidthAxis(item.name);
    if (item.baseFamilyKey) {
      const prev = varBaseToKey.get(item.baseFamilyKey);
      if (!prev) {
        varBaseToKey.set(item.baseFamilyKey, {
          key: item.familyKey,
          label: item.familyLabel,
          hasWidthAxis,
        });
      } else if (hasWidthAxis && !prev.hasWidthAxis) {
        prev.hasWidthAxis = true;
      }
    }
    const dir = varFamilyFolderKey(item.relativePath, false);
    if (dir) {
      const slot = dirVarKeys.get(dir) ?? { keys: new Set<string>(), label: item.familyLabel };
      slot.keys.add(item.baseFamilyKey || item.familyKey);
      dirVarKeys.set(dir, slot);
    }
  }

  let totalBytes = 0;
  let variableCount = 0;
  let staticCount = 0;
  let staticUprightCount = 0;
  let italicCount = 0;

  const byFamily = new Map<
    string,
    { label: string; varCount: number; staticCount: number; hasVarItalic: boolean }
  >();

  for (const item of classified) {
    totalBytes += item.size;
    formats[item.ext] += 1;
    if (item.isVariable) variableCount += 1;
    else {
      staticCount += 1;
      if (!item.isItalic) staticUprightCount += 1;
    }
    if (item.isItalic) italicCount += 1;

    let conflictKey = item.familyKey;
    let conflictLabel = item.familyLabel;
    if (!item.isVariable) {
      const inStaticSubdir = /(?:^|\/)static(?:\/|$)/i.test(item.relativePath);
      const byBase = varBaseToKey.get(item.baseFamilyKey);
      if (byBase) {
        const sameBase = item.familyKey === item.baseFamilyKey;
        const widthCovered =
          byBase.hasWidthAxis &&
          isPureWidthVariant(item.familyLabel, item.baseFamilyKey, item.familyKey);
        if (sameBase || inStaticSubdir || widthCovered) {
          conflictKey = byBase.key;
          conflictLabel = byBase.label;
        }
      } else if (inStaticSubdir) {
        const parentDir = varFamilyFolderKey(item.relativePath, true);
        const dirSlot = parentDir ? dirVarKeys.get(parentDir) : undefined;
        if (dirSlot && dirSlot.keys.size === 1) {
          const singleBase = Array.from(dirSlot.keys)[0]!;
          const byDirBase = varBaseToKey.get(singleBase);
          if (byDirBase) {
            conflictKey = byDirBase.key;
            conflictLabel = byDirBase.label;
          }
        }
      }
    }
    item.conflictFamilyKey = conflictKey;

    const slot = byFamily.get(conflictKey) ?? {
      label: conflictLabel,
      varCount: 0,
      staticCount: 0,
      hasVarItalic: false,
    };
    if (item.isVariable) {
      slot.varCount += 1;
      if (item.isItalic) slot.hasVarItalic = true;
    } else slot.staticCount += 1;
    byFamily.set(conflictKey, slot);
  }

  // Group existing local fonts by normalized family key.
  const existingByFamily = new Map<
    string,
    { label: string; variableIds: string[]; staticIds: string[]; hasVarItalic: boolean }
  >();
  for (const font of existingLocalFonts) {
    const key = normalizeImportFamilyKey(font.family);
    if (!key) continue;
    const slot = existingByFamily.get(key) ?? {
      label: font.family,
      variableIds: [],
      staticIds: [],
      hasVarItalic: false,
    };
    if (font.variable) {
      slot.variableIds.push(font.id);
      if (font.italic || /italic|oblique/i.test(font.fileName ?? "")) {
        slot.hasVarItalic = true;
      }
    } else slot.staticIds.push(font.id);
    existingByFamily.set(key, slot);
  }

  const varStaticConflicts: VarStaticConflict[] = [];
  for (const [familyKey, slot] of byFamily) {
    const existing = existingByFamily.get(familyKey);
    const existingVar = existing?.variableIds ?? [];
    const existingStatic = existing?.staticIds ?? [];

    const hasVarAnywhere = slot.varCount > 0 || existingVar.length > 0;
    const hasStaticAnywhere = slot.staticCount > 0 || existingStatic.length > 0;
    const batchHasBoth = slot.varCount > 0 && slot.staticCount > 0;
    const crossLibraryConflict =
      (slot.varCount > 0 && existingStatic.length > 0) ||
      (slot.staticCount > 0 && existingVar.length > 0);

    if (hasVarAnywhere && hasStaticAnywhere && (batchHasBoth || crossLibraryConflict)) {
      varStaticConflicts.push({
        familyKey,
        familyLabel: existing?.label || slot.label,
        batchVariableCount: slot.varCount,
        batchStaticCount: slot.staticCount,
        existingVariableIds: existingVar,
        existingStaticIds: existingStatic,
        hasVariableItalic: slot.hasVarItalic || Boolean(existing?.hasVarItalic),
      });
    }
  }

  const presentFormats = (["ttf", "otf", "ttc", "woff2", "woff"] as FontFileFormat[]).filter(
    (fmt) => formats[fmt] > 0,
  );
  const hasDesktop = formats.ttf + formats.otf + formats.ttc > 0;
  const hasWebOnly = formats.woff + formats.woff2 > 0;

  // Detect duplicate multi-format exports of the same font face (e.g. Arial.ttf + Arial.otf + Arial.woff2).
  const byFaceExts = new Map<
    string,
    { familyKey: string; familyLabel: string; exts: Set<FontFileFormat> }
  >();
  for (const item of classified) {
    const famKey = item.conflictFamilyKey || item.familyKey;
    const faceKey = faceKeyForFormatDedupe(item);
    const entry = byFaceExts.get(faceKey) ?? {
      familyKey: famKey,
      familyLabel: byFamily.get(famKey)?.label || item.familyLabel,
      exts: new Set<FontFileFormat>(),
    };
    entry.exts.add(item.ext);
    byFaceExts.set(faceKey, entry);
  }
  const formatConflictByFam = new Map<
    string,
    { familyKey: string; familyLabel: string; exts: Set<FontFileFormat>; duplicateFaceCount: number }
  >();
  for (const face of byFaceExts.values()) {
    if (face.exts.size < 2) continue;
    const slot = formatConflictByFam.get(face.familyKey) ?? {
      familyKey: face.familyKey,
      familyLabel: face.familyLabel,
      exts: new Set<FontFileFormat>(),
      duplicateFaceCount: 0,
    };
    for (const ext of face.exts) slot.exts.add(ext);
    slot.duplicateFaceCount += 1;
    formatConflictByFam.set(face.familyKey, slot);
  }
  const formatConflicts: FormatConflict[] = Array.from(formatConflictByFam.values())
    .map((slot) => ({
      familyKey: slot.familyKey,
      familyLabel: slot.familyLabel,
      formats: (["ttf", "otf", "ttc", "woff2", "woff"] as FontFileFormat[]).filter((f) =>
        slot.exts.has(f),
      ),
      duplicateFaceCount: slot.duplicateFaceCount,
    }))
    .sort((a, b) => a.familyLabel.localeCompare(b.familyLabel));

  const existingFaceMap = new Map<string, Set<FontFileFormat>>();
  for (const font of existingLocalFonts) {
    if (!font.fileName) continue;
    const ext = extractFormat(font.fileName);
    const classifiedExisting = classifyFontFile(
      {
        name: font.fileName,
        parsedFamily: font.family,
        parsedFullName: font.fullName,
        parsedWeight: font.weights?.[0],
        parsedWidthClass: font.metrics?.widthClass,
        parsedItalic: font.italic,
        parsedVariable: font.variable,
        parsedHasWidthAxis: font.axes?.some((a) => a.tag === "wdth"),
      },
      0,
    );
    const fk = faceKeyForFormatDedupe(classifiedExisting);
    let set = existingFaceMap.get(fk);
    if (!set) {
      set = new Set<FontFileFormat>();
      existingFaceMap.set(fk, set);
    }
    set.add(ext);
  }
  const existingFaceFormats: Record<string, FontFileFormat[]> = {};
  for (const [fk, set] of existingFaceMap) {
    existingFaceFormats[fk] = Array.from(set);
  }

  return {
    totalFiles: classified.length,
    totalBytes,
    files: classified,
    familyCount: byFamily.size,
    varStaticConflicts,
    formatConflicts,
    existingFaceFormats,
    variableCount,
    staticCount,
    staticUprightCount,
    italicCount,
    formats,
    presentFormats,
    hasDesktop,
    hasWebOnly,
  };
}

const FACE_DEDUPE_NOISE_TOKENS = new Set([
  "webfont",
  "webfonts",
  "web",
  "desktop",
  "font",
  "fonts",
  "subset",
  "latin",
  "latinext",
  "cyrillic",
  "cyrillicext",
  "greek",
  "greekext",
  "vietnamese",
  "arabic",
  "hebrew",
  "devanagari",
  "thai",
  "variablefont",
  "variable",
  "varfont",
  "vf",
  "ttf",
  "otf",
  "ttc",
  "otc",
  "woff",
  "woff2",
  "regular",
  "normal",
  "roman",
  "upright",
  "italic",
  "italics",
  "ital",
  "oblique",
  "obli",
  "it",
  "reexport",
  "export",
  "converted",
  "fixed",
  "final",
  "copy",
  "bak",
  "backup",
  "dup",
  "duplicate",
  "second",
  "clean",
  "patched",
  "unlocked",
  "original",
  "orig",
]);

const FACE_VARIANT_TOKENS = new Set([
  "narrow",
  "condensed",
  "cond",
  "cn",
  "compressed",
  "compact",
  "semicondensed",
  "extracondensed",
  "ultracondensed",
  "expanded",
  "extended",
  "ext",
  "exp",
  "wide",
  "semiexpanded",
  "extraexpanded",
  "ultraexpanded",
  "display",
  "disp",
  "text",
  "subhead",
  "caption",
  "micro",
  "headline",
  "title",
  "poster",
  "banner",
  "deck",
  "small",
  "tall",
  "slab",
  "mono",
  "serif",
  "sans",
  "rounded",
  "round",
  "stencil",
  "inline",
  "outline",
  "shadow",
  "shaded",
  "alt",
  "alternate",
  "sc",
  "smallcaps",
  "pro",
  "std",
  "book",
  "engraved",
  "etched",
  "hand",
  "script",
  "brush",
  "rough",
  "distressed",
  "soft",
  "sharp",
  "ui",
  "code",
  "math",
  "symbols",
  "emoji",
]);

const FACE_WEIGHT_MAP: Record<string, string> = {
  "50": "50",
  "100": "100",
  thin: "100",
  hairline: "100",
  "200": "200",
  extralight: "200",
  ultralight: "200",
  xlight: "200",
  "300": "300",
  light: "300",
  "350": "350",
  book: "350",
  semilight: "350",
  demilight: "350",
  "400": "400",
  "500": "500",
  medium: "500",
  med: "500",
  "600": "600",
  semibold: "600",
  demibold: "600",
  demi: "600",
  sbold: "600",
  "700": "700",
  bold: "700",
  "800": "800",
  extrabold: "800",
  ultrabold: "800",
  xbold: "800",
  heavy: "800",
  "900": "900",
  black: "900",
  ultra: "900",
  "950": "950",
  extrablack: "950",
  ultrablack: "950",
  poster: "900",
};

/**
 * Normalize a face identity across naming conventions (desktop vs web exports) so
 * `Arial.otf`, `Arial-Regular.ttf`, `arial-regular-webfont.woff2`, and
 * `arial-v13-latin-400.woff` all collide onto one face key while preserving distinct
 * weights, italics, variable/static kinds, and width/style sub-variants.
 */
export function faceKeyForFormatDedupe(
  item: Pick<
    ClassifiedFontFile,
    "name" | "familyKey" | "conflictFamilyKey" | "familyLabel" | "fullName" | "isVariable" | "isItalic" | "weight" | "widthClass"
  >,
): string {
  const fam = item.conflictFamilyKey || item.familyKey || "";
  const sourceName = item.fullName?.trim() || item.name;
  let stem = item.fullName?.trim() ? sourceName : sourceName.replace(/\.[^.]+$/, "");
  stem = stem.replace(/\[[^\]]+\]/g, " ");
  stem = stem.replace(/[-_\s]*variablefont(?:[-_,\s]+[a-z0-9]+)*/gi, " ");
  stem = stem.replace(/([a-z0-9])(?:Variable|VF)(?=$|[-_\s,]|Italic|Oblique)/g, "$1 ");
  const spaced = splitCamel(stem).replace(/[-_.]+/g, " ").trim();
  const rawTokens = spaced
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);

  const famTokens = (item.familyLabel || "")
    .replace(/[-_]+/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);

  // Strip leading family prefix tokens (either token-by-token or joined familyKey prefix).
  let idx = 0;
  if (famTokens.length > 0 && rawTokens.length >= famTokens.length) {
    let matches = true;
    for (let i = 0; i < famTokens.length; i += 1) {
      if (rawTokens[i] !== famTokens[i]) {
        matches = false;
        break;
      }
    }
    if (matches) idx = famTokens.length;
  }
  if (idx === 0 && fam && rawTokens.length > 0 && rawTokens[0] === fam) {
    idx = 1;
  }
  const tail = rawTokens.slice(idx);
  const hasParsedHeader =
    (item.weight !== undefined && item.weight > 0) || Boolean(item.fullName?.trim());

  let weight = "";
  const extras: string[] = [];
  for (const tok of tail) {
    if (!tok || /^v\d+$/.test(tok)) continue;
    const stripped = /^[1-9]00i$/.test(tok)
      ? tok.slice(0, 3)
      : tok.replace(/(italic|italics|oblique|obli|ital)$/i, "");
    const clean = stripped || tok;
    if (FACE_DEDUPE_NOISE_TOKENS.has(clean)) continue;
    const mappedWeight = FACE_WEIGHT_MAP[clean];
    if (mappedWeight) {
      if (clean === "book" && item.weight === 400) {
        extras.push("book");
      }
      if (!weight) weight = mappedWeight;
      continue;
    }
    if (FACE_DEDUPE_NOISE_TOKENS.has(tok)) continue;
    if (hasParsedHeader) {
      if (FACE_VARIANT_TOKENS.has(clean) && !fam.includes(clean)) {
        extras.push(clean);
      }
    } else {
      extras.push(clean);
    }
  }
  const resolvedWeight = item.weight && item.weight > 0 ? String(Math.round(item.weight)) : weight || "400";
  const widthTag =
    item.widthClass && item.widthClass !== 5 ? `::w${item.widthClass}` : "";
  extras.sort();
  const italicFlag = item.isItalic ? "i" : "n";
  if (item.isVariable) {
    return `${fam}::vf::${italicFlag}${widthTag}${extras.length ? `::${extras.join("-")}` : ""}`;
  }
  return `${fam}::st::${resolvedWeight}::${italicFlag}${widthTag}${extras.length ? `::${extras.join("-")}` : ""}`;
}

/** Smart defaults: prefer Variable on overlaps; keep TTF > OTF > TTC > WOFF2 > WOFF priority; include web formats automatically for families that lack desktop fonts. */
export function defaultImportSelection(
  analysis: ImportBatchAnalysis,
  mode?: ImportSourceMode,
): ImportOptionsSelection {
  const hasConflicts = analysis.varStaticConflicts.length > 0;
  const anyBatchHasVariable = analysis.varStaticConflicts.some((c) => c.batchVariableCount > 0);
  // Default to "variable" even on clean batches so saving rules / watching folders trims redundant
  // static files automatically whenever a Variable file joins a family later (static-only families stay).
  const defaultVarStaticMode: VarStaticMode =
    hasConflicts && !anyBatchHasVariable ? "static" : "variable";
  const hasCrossLibrary = analysis.varStaticConflicts.some(
    (c) => c.existingVariableIds.length > 0 || c.existingStaticIds.length > 0,
  );
  // Check whether any family has ONLY web formats (no TTF/OTF/TTC) so mixed folders don't hide web-only families.
  const famFormatFlags = new Map<string, { desktop: boolean; web: boolean }>();
  for (const f of analysis.files) {
    const k = f.conflictFamilyKey || f.familyKey;
    const slot = famFormatFlags.get(k) ?? { desktop: false, web: false };
    if (f.isWebOnly) slot.web = true;
    else slot.desktop = true;
    famFormatFlags.set(k, slot);
  }
  const hasWebOnlyFamily = Array.from(famFormatFlags.values()).some((s) => !s.desktop && s.web);
  return {
    varStaticMode: defaultVarStaticMode,
    formatDedupeMode: "prefer-ttf",
    dedupeExistingFormats: mode === "watch",
    replaceExistingOpposite: hasCrossLibrary,
    includeVariable: true,
    includeStatic: true,
    includeItalic: true,
    formats: {
      ttf: true,
      otf: true,
      ttc: true,
      woff2: !analysis.hasDesktop || (analysis.formats.woff2 > 0 && hasWebOnlyFamily),
      woff: !analysis.hasDesktop || (analysis.formats.woff > 0 && hasWebOnlyFamily),
    },
    autoActivate: mode === "watch" ? false : true,
    autoLookupMetadata: false,
  };
}

/**
 * Only prompt when smart options add real value:
 * - Variable + Static overlap (inside batch or with existing local library), OR
 * - Same font face present in multiple formats (e.g. TTF + OTF + WOFF2), OR
 * - Mixed desktop + web-only formats (e.g. TTF + WOFF2), OR
 * - Multiple distinct file formats (e.g. TTF + OTF), OR
 * - Multi-file bundle (>= 6 files).
 * Keeps small clean drops (1-5 files, 1 format, no overlap) 1-click instant.
 */
export function shouldPromptImportOptions(analysis: ImportBatchAnalysis): boolean {
  if (analysis.totalFiles === 0) return false;
  if (analysis.varStaticConflicts.length > 0) return true;
  if (analysis.formatConflicts.length > 0) return true;
  if (analysis.hasDesktop && analysis.hasWebOnly) return true;
  if (analysis.presentFormats.length >= 2) return true;
  if (analysis.totalFiles >= 6) return true;
  return false;
}

export function filterImportFiles<T extends MinimalFileLike>(
  files: T[],
  analysis: ImportBatchAnalysis,
  selection: ImportOptionsSelection,
): { files: T[]; replaceExistingLocalIds: string[]; skippedCount: number } {
  const conflictMap = new Map(
    analysis.varStaticConflicts.map((c) => [c.familyKey, c]),
  );

  const excludedFamilies = new Set(
    (selection.excludeFamilies ?? []).map(normalizeImportFamilyKey).filter(Boolean),
  );
  const excludedFiles = new Set(
    (selection.excludeFiles ?? []).map((s) => s.replace(/\\/g, "/").replace(/^\/+/, "").trim().toLowerCase()).filter(Boolean),
  );

  const selected: T[] = [];
  const selectedItems: ClassifiedFontFile[] = [];
  for (const item of analysis.files) {
    // 1. Format checkbox filter.
    if (!selection.formats[item.ext]) continue;

    // 2. Kind / style checkbox filter.
    if (item.isVariable && !selection.includeVariable) continue;
    if (!item.isVariable && !selection.includeStatic) continue;
    if (item.isItalic && !selection.includeItalic) continue;

    // 3. Variable vs. Static conflict rule for overlapping families.
    const conflict = conflictMap.get(item.conflictFamilyKey || item.familyKey);
    if (conflict) {
      if (selection.varStaticMode === "variable" && !item.isVariable) {
        // Keep root static italic cuts when the family only has an upright Variable Font (no Variable Italic),
        // while keeping `/static/` archive backups skipped.
        const inStaticSubdir = /(?:^|\/)static\//i.test(item.relativePath);
        if (
          inStaticSubdir ||
          !(item.isItalic && selection.includeItalic && !conflict.hasVariableItalic)
        ) {
          continue;
        }
      }
      if (selection.varStaticMode === "static" && item.isVariable) continue;
    }

    // 4. Per-family and per-file explicit toggle exclusions.
    if (
      excludedFamilies.has(item.familyKey) ||
      (item.conflictFamilyKey && excludedFamilies.has(item.conflictFamilyKey))
    ) {
      continue;
    }
    const fileKey = normalizeExcludedFileKey(item);
    if (fileKey && excludedFiles.has(fileKey)) continue;

    const original = files[item.index];
    if (original) {
      selected.push(original);
      selectedItems.push(item);
    }
  }

  // 5. Strict per-face & byte-checksum deduplication (keeps 1 winning file per checksum / normalized face cut).
  const fmtDedupe = selection.formatDedupeMode ?? "prefer-ttf";
  if (fmtDedupe !== "keep-all" && selectedItems.length > 0) {
    const rankMap: Record<FontFileFormat, number> =
      fmtDedupe === "prefer-otf"
        ? { otf: 0, ttf: 1, ttc: 2, woff2: 3, woff: 4 }
        : { ttf: 0, otf: 1, ttc: 2, woff2: 3, woff: 4 };
    const existingMap = selection.dedupeExistingFormats ? analysis.existingFaceFormats : undefined;
    const pathPenalty = (item: ClassifiedFontFile) =>
      /(?:^|\/)(?:copy|copies|backup|backups|duplicate|duplicates|old)\b|\(\d+\)\.[^.]+$/i.test(
        item.relativePath || item.name,
      )
        ? 1
        : 0;
    const pathDepth = (item: ClassifiedFontFile) =>
      (item.relativePath || item.name).replace(/\\/g, "/").split("/").filter(Boolean).length;
    const isBetterCandidate = (cand: ClassifiedFontFile, prev: ClassifiedFontFile) => {
      const rDiff = rankMap[cand.ext] - rankMap[prev.ext];
      if (rDiff !== 0) return rDiff < 0;
      const pDiff = pathPenalty(cand) - pathPenalty(prev);
      if (pDiff !== 0) return pDiff < 0;
      const dDiff = pathDepth(cand) - pathDepth(prev);
      if (dDiff !== 0) return dDiff < 0;
      if (cand.size !== prev.size) return cand.size > prev.size;
      return cand.index < prev.index;
    };

    const bestByChecksum = new Map<string, ClassifiedFontFile>();
    const bestByFace = new Map<string, ClassifiedFontFile>();

    for (const item of selectedItems) {
      if (item.checksum && !item.isMultiFaceCollection) {
        const curHash = bestByChecksum.get(item.checksum);
        if (!curHash || isBetterCandidate(item, curHash)) {
          bestByChecksum.set(item.checksum, item);
        }
      }
      const fk = faceKeyForFormatDedupe(item);
      const curFace = bestByFace.get(fk);
      if (!curFace || isBetterCandidate(item, curFace)) {
        bestByFace.set(fk, item);
      }
    }

    const deduped: T[] = [];
    const dedupedItems: ClassifiedFontFile[] = [];
    for (let i = 0; i < selectedItems.length; i += 1) {
      const item = selectedItems[i]!;
      if (item.checksum && !item.isMultiFaceCollection) {
        const hashWinner = bestByChecksum.get(item.checksum);
        if (hashWinner && hashWinner !== item) continue;
      }
      const fk = faceKeyForFormatDedupe(item);
      const faceWinner = bestByFace.get(fk);
      if (faceWinner && faceWinner !== item && !item.isMultiFaceCollection) continue;
      const existingExts = existingMap?.[fk];
      const blockedByExisting = Boolean(
        existingExts?.some((e) => rankMap[e] <= rankMap[item.ext]),
      );
      if (blockedByExisting) continue;
      deduped.push(selected[i]!);
      dedupedItems.push(item);
    }
    selected.length = 0;
    selected.push(...deduped);
    selectedItems.length = 0;
    selectedItems.push(...dedupedItems);
  }

  // Determine existing opposite-kind local font IDs to replace when requested.
  const replaceIds = new Set<string>();
  if (selection.replaceExistingOpposite && selection.varStaticMode !== "both") {
    const selectedFamilies = new Set(
      selectedItems.map((item) => item.conflictFamilyKey || item.familyKey).filter(Boolean),
    );
    for (const c of analysis.varStaticConflicts) {
      if (!selectedFamilies.has(c.familyKey)) continue;
      if (selection.varStaticMode === "variable") {
        for (const id of c.existingStaticIds) replaceIds.add(id);
      } else if (selection.varStaticMode === "static") {
        for (const id of c.existingVariableIds) replaceIds.add(id);
      }
    }
  }

  return {
    files: selected,
    replaceExistingLocalIds: Array.from(replaceIds),
    skippedCount: Math.max(0, files.length - selected.length),
  };
}

export function toSavedImportRule(selection: ImportOptionsSelection): SavedImportRule {
  const excludeFamilies = Array.from(
    new Set((selection.excludeFamilies ?? []).map(normalizeImportFamilyKey).filter(Boolean)),
  );
  const excludeFiles = Array.from(
    new Set(
      (selection.excludeFiles ?? [])
        .map((s) => s.replace(/\\/g, "/").replace(/^\/+/, "").trim().toLowerCase())
        .filter(Boolean),
    ),
  );
  return {
    varStaticMode: selection.varStaticMode,
    formatDedupeMode: selection.formatDedupeMode ?? "prefer-ttf",
    includeVariable: selection.includeVariable,
    includeStatic: selection.includeStatic,
    includeItalic: selection.includeItalic,
    formats: { ...selection.formats },
    autoActivate: selection.autoActivate,
    ...(selection.autoLookupMetadata ? { autoLookupMetadata: true } : {}),
    ...(excludeFamilies.length ? { excludeFamilies } : {}),
    ...(excludeFiles.length ? { excludeFiles } : {}),
  };
}

export function loadSavedImportRule(): SavedImportRule | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(SAVED_RULE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<SavedImportRule>;
    if (!o || typeof o !== "object") return null;
    const mode: VarStaticMode =
      o.varStaticMode === "static" || o.varStaticMode === "both" ? o.varStaticMode : "variable";
    const fmtDedupe: FormatDedupeMode =
      o.formatDedupeMode === "prefer-otf" || o.formatDedupeMode === "keep-all"
        ? o.formatDedupeMode
        : "prefer-ttf";
    const fmt = (o.formats ?? {}) as Partial<Record<FontFileFormat, unknown>>;
    return {
      varStaticMode: mode,
      formatDedupeMode: fmtDedupe,
      includeVariable: o.includeVariable !== false,
      includeStatic: o.includeStatic !== false,
      includeItalic: o.includeItalic !== false,
      formats: {
        ttf: fmt.ttf !== false,
        otf: fmt.otf !== false,
        ttc: fmt.ttc !== false,
        woff2: Boolean(fmt.woff2),
        woff: Boolean(fmt.woff),
      },
      autoActivate: o.autoActivate !== false,
      ...(o.autoLookupMetadata ? { autoLookupMetadata: true } : {}),
    };
  } catch {
    return null;
  }
}

export function saveImportRule(rule: SavedImportRule): void {
  try {
    if (typeof window === "undefined") return;
    // Strip folder-specific font/file exclusions so global defaults never inherit another folder's checklist.
    const globalRule: SavedImportRule = {
      varStaticMode: rule.varStaticMode,
      formatDedupeMode: rule.formatDedupeMode ?? "prefer-ttf",
      includeVariable: rule.includeVariable,
      includeStatic: rule.includeStatic,
      includeItalic: rule.includeItalic,
      formats: { ...rule.formats },
      autoActivate: rule.autoActivate,
      ...(rule.autoLookupMetadata ? { autoLookupMetadata: true } : {}),
    };
    window.localStorage.setItem(SAVED_RULE_KEY, JSON.stringify(globalRule));
  } catch {
    /* ignore storage quota */
  }
}

export function clearSavedImportRule(): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(SAVED_RULE_KEY);
  } catch {
    /* ignore */
  }
}

export function presetSelection(
  analysis: ImportBatchAnalysis,
  preset: ImportPresetId,
): ImportOptionsSelection {
  const smart = defaultImportSelection(analysis);
  if (preset === "smart") return smart;
  if (preset === "static-desktop") {
    return {
      ...smart,
      varStaticMode: "static",
      formatDedupeMode: "prefer-ttf",
      includeVariable: false,
      includeStatic: true,
      includeItalic: true,
      formats: {
        ttf: true,
        otf: true,
        ttc: true,
        woff2: false,
        woff: false,
      },
    };
  }
  return {
    ...smart,
    varStaticMode: "both",
    formatDedupeMode: "keep-all",
    includeVariable: true,
    includeStatic: true,
    includeItalic: true,
    formats: {
      ttf: true,
      otf: true,
      ttc: true,
      woff2: true,
      woff: true,
    },
  };
}

export function activeImportPreset(
  analysis: ImportBatchAnalysis,
  selection: ImportOptionsSelection,
): ImportPresetId | null {
  const candidates: ImportPresetId[] =
    analysis.staticCount > 0 && analysis.hasDesktop
      ? ["smart", "static-desktop", "all"]
      : ["smart", "all"];
  const selDedupe = selection.formatDedupeMode ?? "prefer-ttf";
  for (const id of candidates) {
    const p = presetSelection(analysis, id);
    if (
      selection.varStaticMode === p.varStaticMode &&
      (analysis.formatConflicts.length === 0 || selDedupe === p.formatDedupeMode) &&
      selection.includeVariable === p.includeVariable &&
      selection.includeStatic === p.includeStatic &&
      selection.includeItalic === p.includeItalic &&
      selection.formats.ttf === p.formats.ttf &&
      selection.formats.otf === p.formats.otf &&
      selection.formats.ttc === p.formats.ttc &&
      selection.formats.woff2 === p.formats.woff2 &&
      selection.formats.woff === p.formats.woff
    ) {
      return id;
    }
  }
  return null;
}

/** Merge saved user defaults with smart batch safeguards so interactive dialogs never deadlock at 0 selected files.
 *  Pass `strict = true` for background watched-folder rescans so unchecked formats/kinds/varStaticMode are never overridden. */
export function selectionFromSavedRule(
  analysis: ImportBatchAnalysis,
  saved: SavedImportRule | null,
  mode?: ImportSourceMode,
  fromGlobalDefault = false,
  strict = false,
): ImportOptionsSelection {
  const smart = defaultImportSelection(analysis, mode);
  if (!saved) return smart;
  const formatDedupeMode: FormatDedupeMode =
    saved.formatDedupeMode === "prefer-otf" || saved.formatDedupeMode === "keep-all"
      ? saved.formatDedupeMode
      : "prefer-ttf";
  const excludeFamilies = Array.from(
    new Set((saved.excludeFamilies ?? []).map(normalizeImportFamilyKey).filter(Boolean)),
  );
  const excludeFiles = Array.from(
    new Set(
      (saved.excludeFiles ?? [])
        .map((s) => s.replace(/\\/g, "/").replace(/^\/+/, "").trim().toLowerCase())
        .filter(Boolean),
    ),
  );
  if (strict) {
    return {
      ...smart,
      varStaticMode: saved.varStaticMode,
      formatDedupeMode,
      includeVariable: saved.includeVariable,
      includeStatic: saved.includeStatic,
      includeItalic: saved.includeItalic,
      formats: { ...saved.formats },
      autoActivate: saved.autoActivate,
      autoLookupMetadata: Boolean(saved.autoLookupMetadata),
      ...(excludeFamilies.length ? { excludeFamilies } : {}),
      ...(excludeFiles.length ? { excludeFiles } : {}),
      saveAsDefault: fromGlobalDefault,
    };
  }
  const hasAnyVariable = analysis.varStaticConflicts.some(
    (c) => c.batchVariableCount > 0 || c.existingVariableIds.length > 0,
  );
  const varStaticMode: VarStaticMode =
    analysis.varStaticConflicts.length === 0
      ? saved.varStaticMode
      : saved.varStaticMode === "variable" && !hasAnyVariable
        ? "static"
        : saved.varStaticMode;
  const formats: Record<FontFileFormat, boolean> = {
    ...saved.formats,
    // Keep web formats enabled when folder has only web formats or per-family web fallback came from global defaults.
    woff2:
      !analysis.hasDesktop && analysis.formats.woff2 > 0
        ? true
        : fromGlobalDefault && smart.formats.woff2
          ? true
          : saved.formats.woff2,
    woff:
      !analysis.hasDesktop && analysis.formats.woff > 0
        ? true
        : fromGlobalDefault && smart.formats.woff
          ? true
          : saved.formats.woff,
  };
  if (analysis.presentFormats.length > 0 && !analysis.presentFormats.some((fmt) => formats[fmt])) {
    for (const fmt of analysis.presentFormats) {
      if (analysis.hasDesktop && (fmt === "woff" || fmt === "woff2")) continue;
      formats[fmt] = true;
    }
    if (!analysis.presentFormats.some((fmt) => formats[fmt])) {
      for (const fmt of analysis.presentFormats) formats[fmt] = true;
    }
  }
  const includeVariable =
    analysis.staticCount === 0 && analysis.variableCount > 0 ? true : saved.includeVariable;
  const includeStatic =
    analysis.variableCount === 0 && analysis.staticCount > 0 ? true : saved.includeStatic;
  const includeItalic =
    analysis.italicCount === analysis.totalFiles && analysis.totalFiles > 0
      ? true
      : saved.includeItalic;
  return {
    ...smart,
    varStaticMode,
    formatDedupeMode,
    includeVariable,
    includeStatic,
    includeItalic,
    formats,
    autoActivate: saved.autoActivate,
    autoLookupMetadata: Boolean(saved.autoLookupMetadata),
    ...(excludeFamilies.length ? { excludeFamilies } : {}),
    ...(excludeFiles.length ? { excludeFiles } : {}),
    saveAsDefault: fromGlobalDefault,
  };
}

/** Convert disk origin paths under `rootPath` into MinimalFileLike entries for smart analysis. */
export function originPathsToFileLikes(
  originPaths: string[],
  rootPath?: string,
  originSizes?: number[],
): MinimalFileLike[] {
  const normRoot = (rootPath ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return originPaths.map((fullPath, i) => {
    const slash = fullPath.replace(/\\/g, "/");
    const name = slash.split("/").pop() || fullPath;
    const lower = slash.toLowerCase();
    const rel =
      normRoot && lower.startsWith(`${normRoot}/`)
        ? slash.slice(normRoot.length + 1)
        : slash;
    const size = originSizes && typeof originSizes[i] === "number" ? originSizes[i] : undefined;
    return { name, size, webkitRelativePath: rel };
  });
}

/**
 * Deduplicate identical font files within a scanned folder batch (for example the same
 * `(lowercase filename, non-zero size)` appearing in nested backup subfolders, or exact
 * duplicate relative paths). Keeps the shallowest/first copy and returns dropped indices.
 */
export function dedupeWatchedBatch(files: MinimalFileLike[]): {
  keptIndices: number[];
  duplicateIndices: Set<number>;
  duplicateCount: number;
} {
  const seen = new Map<string, number>();
  const keptIndices: number[] = [];
  const duplicateIndices = new Set<number>();

  files.forEach((file, idx) => {
    const base = (file.name || "").trim().toLowerCase();
    const rel = (file.webkitRelativePath || "").replace(/\\/g, "/").trim().toLowerCase();
    const size = typeof file.size === "number" ? file.size : 0;
    // Key by filename + non-zero size across subfolders; when size is 0/unknown, never
    // collapse distinct subfolders (e.g. FontA/Regular.ttf vs FontB/Regular.ttf).
    const key = size > 0 ? `${base}::${size}` : rel ? `rel:${rel}` : `idx:${idx}`;
    if (seen.has(key)) {
      duplicateIndices.add(idx);
    } else {
      seen.set(key, idx);
      keptIndices.push(idx);
    }
  });

  return {
    keptIndices,
    duplicateIndices,
    duplicateCount: duplicateIndices.size,
  };
}

/** Filter newly discovered watch-folder paths through a saved smart rule (strictly enforced). */
export function filterOriginPathsByRule(
  originPaths: string[],
  rootPath: string,
  rule: SavedImportRule,
  existingLocalFonts: MinimalLocalFont[] = [],
  originSizes?: number[],
  preClassifiedLikes?: MinimalFileLike[],
): string[] {
  if (!originPaths.length) return [];
  const likes =
    preClassifiedLikes && preClassifiedLikes.length === originPaths.length
      ? preClassifiedLikes
      : originPathsToFileLikes(originPaths, rootPath, originSizes);
  const analysis = analyzeImportBatch(likes, existingLocalFonts);
  const selection = selectionFromSavedRule(analysis, rule, "watch", false, true);
  const filtered = filterImportFiles(likes, analysis, selection);
  const indexByLike = new Map(likes.map((item, idx) => [item, idx]));
  const keptIndices = new Set(
    filtered.files
      .map((item) => indexByLike.get(item) ?? -1)
      .filter((i) => i >= 0),
  );
  return originPaths.filter((_, i) => keptIndices.has(i));
}

// Pub/sub bridge between runFontImport() / addWatchedFolder() and <ImportOptionsDialog />.
type Listener = (req: ImportOptionsRequest | null) => void;
let currentRequest: ImportOptionsRequest | null = null;
let currentResolver: ((selection: ImportOptionsSelection | null) => void) | null = null;
let currentOpenedFromGlobalDefault = false;
const listeners = new Set<Listener>();

function emit() {
  for (const fn of listeners) fn(currentRequest);
}

export function subscribeImportOptions(fn: Listener): () => void {
  listeners.add(fn);
  fn(currentRequest);
  return () => {
    listeners.delete(fn);
  };
}

export function requestImportOptions(
  analysis: ImportBatchAnalysis,
  opts?: { mode?: ImportSourceMode; folderLabel?: string; initialRule?: SavedImportRule },
): Promise<ImportOptionsSelection | null> {
  if (currentResolver) {
    currentResolver(null);
    currentResolver = null;
  }
  currentOpenedFromGlobalDefault = !opts?.initialRule && Boolean(loadSavedImportRule());
  return new Promise((resolve) => {
    currentRequest = {
      analysis,
      mode: opts?.mode ?? "upload",
      folderLabel: opts?.folderLabel,
      initialRule: opts?.initialRule,
    };
    currentResolver = resolve;
    emit();
  });
}

export function resolveImportOptions(selection: ImportOptionsSelection | null) {
  if (selection) {
    if (selection.saveAsDefault) {
      saveImportRule(toSavedImportRule(selection));
    } else if (selection.saveAsDefault === false && currentOpenedFromGlobalDefault) {
      clearSavedImportRule();
    }
  }
  const resolve = currentResolver;
  currentRequest = null;
  currentResolver = null;
  currentOpenedFromGlobalDefault = false;
  emit();
  resolve?.(selection);
}
