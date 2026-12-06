import type { FontRecord } from "./types.ts";

export interface FontAxis {
  tag: string;
  name: string;
  min: number;
  max: number;
  def: number;
}

/** OpenType fvar stores min/def/max as 16.16 Fixed.
 *  ttf-parser/opentype.js expose f32, so 100 can arrive as 99.999984 (one 16.16 unit off).
 *  Snap through 16.16, then to the nearest integer when the error is within 2 f32 ULPs. */
export const FVAR_UNITS = 65536;

export function snapFvar(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const nearestInt = Math.round(n);
  const mag = Math.max(1, Math.abs(n));
  const f32Ulp = 2 ** (Math.floor(Math.log2(mag)) - 23);
  if (Math.abs(n - nearestInt) <= f32Ulp * 2) return nearestInt;
  return Math.round(n * FVAR_UNITS) / FVAR_UNITS;
}

export function snapAxis(axis: FontAxis): FontAxis {
  return { ...axis, min: snapFvar(axis.min), max: snapFvar(axis.max), def: snapFvar(axis.def) };
}

export function snapAxes(axes: FontAxis[]): FontAxis[] {
  return axes.map(snapAxis);
}

export function snapCoords(coords: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [tag, n] of Object.entries(coords)) out[tag] = snapFvar(n);
  return out;
}

export function formatFvar(n: number, step = 0.01): string {
  const v = snapFvar(n);
  if (step >= 1 || Number.isInteger(v)) return String(Math.round(v));
  const digits = step <= 0.01 ? 2 : 1;
  return String(Number(v.toFixed(digits)));
}

/**
 * Registered (OpenType 1.9) plus common custom axes.
 * `ital` is 0/1. Smooth lean is `slnt` (usually degrees, often negative).
 * `opsz` tracks point size unless overridden.
 */
const AXIS_NAME: Record<string, string> = {
  wght: "Weight",
  wdth: "Width",
  slnt: "Slant",
  opsz: "Optical size",
  ital: "Italic",
  GRAD: "Grade",
  GDEF: "Grade",
  SOFT: "Softness",
  WONK: "Wonky",
  CASL: "Casual",
  CRSV: "Cursive",
  MONO: "Monospace",
  FILL: "Fill",
  XTRA: "X transparent",
  YOPQ: "Y opaque",
  XOPQ: "X opaque",
  YTUC: "Y uppercase",
  YTLC: "Y lowercase",
  YTAS: "Y ascender",
  YTDE: "Y descender",
  YTFI: "Y figures",
  YTOS: "Y overshoot",
  BLED: "Bleed",
  EHLT: "Highlight",
  HEXQ: "Hexq",
};

export function axisLabel(tag: string, name?: string) {
  if (name && name.trim() && name !== tag) return name;
  return AXIS_NAME[tag] ?? tag;
}

/** OpenType registered `ital` is on/off. Do not treat FILL/WONK as switches. */
export function isBinaryAxis(axis: FontAxis) {
  return axis.tag === "ital";
}

export function axisStep(axis: FontAxis) {
  if (isBinaryAxis(axis)) return 1;
  if (axis.tag === "slnt") return 0.1;
  const span = axis.max - axis.min;
  if (axis.tag === "wght") return 1;
  if (axis.tag === "opsz") return span > 50 ? 1 : 0.1;
  if (span <= 1) return 0.01;
  if (span <= 2) return 0.1;
  if (span <= 30) return 0.5;
  return 1;
}

export function clampAxis(axis: FontAxis, n: number) {
  if (!Number.isFinite(n)) return axis.def;
  return Math.min(axis.max, Math.max(axis.min, snapFvar(n)));
}

export function axesForFont(font: Pick<FontRecord, "weights" | "variable" | "italic" | "axes">): FontAxis[] {
  if (font.axes && font.axes.length) {
    return snapAxes(font.axes)
      .map((axis) =>
        axis.tag === "ital" ? { ...axis, min: 0, max: 1, def: axis.def >= 0.5 ? 1 : 0 } : axis,
      )
      .filter((axis) => isBinaryAxis(axis) || axis.max > axis.min);
  }
  // Do not invent wght from catalog.variable / font.variable alone (42dot statics, Fontsource-other).
  // Axes come from on-disk VF fvar (or upload parse) only.
  return [];
}

/**
 * Card/inspector weight slider for preview. Disk fvar wins.
 * Catalog VF (facet) gets a 100–900 (or listed weights) span so the slider
 * exists before Activate — badge `font.variable` stays disk-only.
 */
export function previewWghtAxis(
  font: Pick<FontRecord, "weights" | "variable" | "italic" | "axes" | "catalogVariable">,
): FontAxis | null {
  const parsed = axesForFont(font);
  const real = parsed.find((a) => a.tag === "wght");
  if (real && real.max > real.min) return real;
  // Real fvar axes are parsed and omit wght (e.g. Agu Display MORF-only): never invent a fake weight slider.
  if (parsed.length > 0) return null;
  if (!font.catalogVariable && !font.variable) return null;
  const ws = font.weights?.filter((n) => Number.isFinite(n) && n > 0) ?? [];
  const min = ws.length ? Math.min(...ws) : 0;
  const max = ws.length ? Math.max(...ws) : 0;
  // Require a genuine weight span; single-weight non-wght VFs (like Agu Display [400]) must return null.
  if (!(max > min)) return null;
  const def = ws.includes(400) ? 400 : min <= 400 && max >= 400 ? 400 : min;
  return { tag: "wght", name: "Weight", min, max, def };
}

/** fvar default, preferring Regular (400) on Thin-origin VFs whose wght axis spans 400, else closest weight to 400. */
export function defaultWeightForFont(font: Pick<FontRecord, "weights" | "variable" | "italic" | "axes" | "instances">): number {
  const regular = instancesForFont(font).find((inst) => /^(regular|normal|book|roman)$/i.test(inst.name));
  if (typeof regular?.coords.wght === "number") return Math.round(regular.coords.wght);
  const wght = axesForFont(font).find((a) => a.tag === "wght");
  if (wght) {
    if (wght.min <= 400 && wght.max >= 400 && wght.def < 350) return 400;
    return Math.round(wght.def);
  }
  if (font.weights.includes(400)) return 400;
  if (font.weights.length) {
    return [...font.weights].sort((a, b) => Math.abs(a - 400) - Math.abs(b - 400) || a - b)[0]!;
  }
  return 400;
}

/** Axis defaults from the file (fvar defaultValue / Regular instance). Never force opsz = preview size. */
export function defaultAxisValues(axes: FontAxis[], instances: NamedInstance[] = []): Record<string, number> {
  const out: Record<string, number> = {};
  for (const axis of axes) out[axis.tag] = axis.def;
  const regular = instances.find((inst) => /^(regular|normal|book|roman)$/i.test(inst.name));
  if (regular) {
    for (const [tag, n] of Object.entries(regular.coords)) {
      if (Number.isFinite(n)) out[tag] = snapFvar(n);
    }
  } else {
    const wght = axes.find((a) => a.tag === "wght");
    if (wght && wght.min <= 400 && wght.max >= 400 && wght.def < 350) {
      out.wght = 400;
    }
  }
  return out;
}

/** Fill missing tags so sliders never start at 0 and FVS lists the full tuple. */
export function resolvedAxisValues(axes: FontAxis[], values: Record<string, number> = {}, instances: NamedInstance[] = []): Record<string, number> {
  const next = defaultAxisValues(axes, instances);
  for (const [tag, n] of Object.entries(values)) {
    if (Number.isFinite(n)) next[tag] = snapFvar(n);
  }
  return next;
}

function formatAxisValue(axis: FontAxis | undefined, n: number) {
  if (axis && isBinaryAxis(axis)) return n >= 0.5 ? 1 : 0;
  const v = axis ? clampAxis(axis, n) : snapFvar(n);
  if (Number.isInteger(v)) return v;
  const step = axis ? axisStep(axis) : 0.01;
  if (step >= 1) return Math.round(v);
  return Number(v.toFixed(step < 0.1 ? 2 : 1));
}

export function variationCss(values: Record<string, number>, axes: FontAxis[] = []): string {
  const keys = axes.length ? axes.map((a) => a.tag).sort() : Object.keys(values).sort();
  const byTag = new Map(axes.map((a) => [a.tag, a]));
  const parts = keys.map((tag) => {
    const axis = byTag.get(tag);
    const raw = values[tag] ?? axis?.def ?? 0;
    return `"${tag}" ${formatAxisValue(axis, raw)}`;
  });
  return parts.length ? parts.join(", ") : "normal";
}

/**
 * High-level CSS for registered axes + font-variation-settings for the rest.
 * font-weight / font-stretch / font-style keep GDI-ish apps and older Chromium
 * in sync with wght / wdth / ital / slnt. Do not put those four in FVS when the
 * high-level property is set — Chromium then ignores both and the card slider
 * looks stuck on Regular.
 *
 * opsz is NOT high-level: CSS only offers font-optical-sizing: auto|none (no
 * numeric opsz). Chromium needs `"opsz" N` in font-variation-settings for a
 * manual Optical size slider. When FVS includes opsz, callers should set
 * font-optical-sizing: none so auto does not fight the axis value.
 */
const HIGH_LEVEL_AXES = new Set(["wght", "wdth", "slnt", "ital"]);

export function variationStyle(
  values: Record<string, number>,
  axes: FontAxis[] = [],
): {
  fontVariationSettings: string;
  fontWeight?: number;
  fontStyle?: string;
  fontStretch?: string;
  /** Set when opsz is emitted in FVS — prefer over font-optical-sizing: auto. */
  fontOpticalSizing?: "auto" | "none";
} {
  const wght = values.wght;
  const ital = values.ital;
  const slnt = values.slnt;
  const wdth = values.wdth;
  const customAxes = axes.filter((axis) => !HIGH_LEVEL_AXES.has(axis.tag));
  const customValues: Record<string, number> = {};
  for (const [tag, n] of Object.entries(values)) {
    if (!HIGH_LEVEL_AXES.has(tag) && Number.isFinite(n)) customValues[tag] = n;
  }
  const fvs =
    customAxes.length || Object.keys(customValues).length
      ? variationCss(customValues, customAxes)
      : "normal";
  const opszInFvs = fvs.includes('"opsz"');
  const slntDeg = typeof slnt === "number" ? Number((-slnt).toFixed(1)) : 0;
  return {
    fontVariationSettings: fvs,
    fontWeight: typeof wght === "number" ? Math.round(clampAxis({ tag: "wght", name: "", min: 1, max: 1000, def: 400 }, wght)) : undefined,
    fontStretch: typeof wdth === "number" ? `${wdth}%` : undefined,
    fontStyle:
      typeof ital === "number" && ital >= 0.5
        ? "italic"
        : typeof slnt === "number" && Math.abs(slnt) >= 0.05
          ? `oblique ${slntDeg === 0 ? 0 : slntDeg}deg`
          : "normal",
    ...(opszInFvs ? { fontOpticalSizing: "none" as const } : {}),
  };
}

/** Primary display name: Variable fonts use bare family name (stripping redundant trailing `Variable`/`VF`); only local single-file italic cuts append `Italic` so Amulya + Amulya Italic never collide, while Google/System families stay upright by default. */
export function fontDisplayName(
  font: Pick<FontRecord, "family" | "fullName" | "variable"> &
    Partial<Pick<FontRecord, "source" | "italic" | "fileName" | "axes">>,
): string {
  const italicOnly =
    font.source === "local"
      ? isItalicOnlyFace({
          source: font.source,
          variable: font.variable,
          italic: Boolean(font.italic),
          fileName: font.fileName,
          fullName: font.fullName,
          axes: font.axes,
        })
      : false;
  if (font.variable) {
    const stripped = font.family.replace(/\s+(?:Variable|VF)$/i, "").trim() || font.family;
    if (italicOnly && !/italic|oblique/i.test(stripped)) {
      return `${stripped.replace(/\s+Regular$/i, "").trim()} Italic`;
    }
    return stripped;
  }
  const base = font.fullName?.trim() || font.family;
  if (italicOnly && !/italic|oblique/i.test(base)) {
    if (/\s+Regular$/i.test(base)) {
      return base.replace(/\s+Regular$/i, " Italic");
    }
    return `${base} Italic`;
  }
  return base;
}

/** FontFace `style` descriptor covering the full `slnt` axis degree span when variable, or `italic` for local italic-only VFs. */
export function vfStyleDescriptor(
  font: Pick<FontRecord, "variable" | "italic" | "axes"> &
    Partial<Pick<FontRecord, "source" | "fileName" | "fullName">>,
): string {
  const slnt = (font.axes ?? []).find((a) => a.tag === "slnt");
  if (slnt && slnt.max > slnt.min) {
    const degA = Math.max(-90, Math.min(90, Number((-slnt.max).toFixed(1))));
    const degB = Math.max(-90, Math.min(90, Number((-slnt.min).toFixed(1))));
    const lo = Math.min(degA, degB) || 0;
    const hi = Math.max(degA, degB) || 0;
    if (hi > lo) return `oblique ${lo}deg ${hi}deg`;
    return `oblique ${lo}deg`;
  }
  if (font.source === "google" || font.source === "system") {
    return "normal";
  }
  const hasItalAxis = (font.axes ?? []).some((a) => a.tag === "ital");
  if (font.italic && (!font.variable || !hasItalAxis)) return "italic";
  return "normal";
}

export interface NamedInstance {
  name: string;
  coords: Record<string, number>;
}

const WEIGHT_INSTANCE: Record<number, string> = {
  100: "Thin",
  200: "ExtraLight",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "SemiBold",
  700: "Bold",
  800: "ExtraBold",
  900: "Black",
};

export function instancesForFont(
  font: Pick<FontRecord, "weights" | "variable" | "italic" | "axes" | "instances">,
): NamedInstance[] {
  if (font.instances?.length) {
    return font.instances.map((inst) => ({ ...inst, coords: snapCoords(inst.coords) }));
  }
  if (!font.variable) return [];
  const axes = axesForFont(font);
  const wght = axes.find((a) => a.tag === "wght");
  if (!wght) return [];
  const weights = font.weights.length ? font.weights : [wght.def];
  return weights.map((w) => ({
    name: WEIGHT_INSTANCE[w] ?? String(w),
    coords: { wght: w },
  }));
}

export function instanceMatches(instance: NamedInstance, values: Record<string, number>) {
  return Object.entries(instance.coords).every(([tag, n]) => {
    const eps = tag === "wght" ? 0.51 : 0.02;
    return Math.abs((values[tag] ?? 0) - n) < eps;
  });
}

/** Roman (upright) axis tuple — zeros ital/slnt so VF preview is not stuck italic. */
export function previewAxisValues(
  font: Pick<FontRecord, "weights" | "variable" | "italic" | "axes" | "instances"> & {
    catalogVariable?: boolean;
  },
  stored: Record<string, number> | undefined,
  weight: number,
  italicOn: boolean,
): Record<string, number> {
  const axes = axesForFont(font);
  const hasWght =
    axes.some((a) => a.tag === "wght") ||
    (axes.length === 0 && Boolean(previewWghtAxis(font)));
  const cleanedStored: Record<string, number> = {};
  if (stored) {
    for (const [tag, val] of Object.entries(stored)) {
      if (tag === "wght" && !hasWght) continue;
      if (axes.length > 0 && !axes.some((a) => a.tag === tag)) continue;
      cleanedStored[tag] = val;
    }
  }
  const values: Record<string, number> = {
    ...defaultAxisValues(axes, instancesForFont(font)),
    ...cleanedStored,
    ...(hasWght ? { wght: weight } : {}),
  };
  const ital = axes.find((a) => a.tag === "ital");
  const slnt = axes.find((a) => a.tag === "slnt");
  if (ital) {
    if (typeof stored?.ital === "number" && Number.isFinite(stored.ital)) {
      values.ital = stored.ital >= 0.5 ? 1 : 0;
    } else {
      values.ital = italicOn ? 1 : 0;
    }
  }
  if (slnt) {
    if (typeof stored?.slnt === "number" && Number.isFinite(stored.slnt)) {
      values.slnt = clampAxis(slnt, stored.slnt);
    } else if (italicOn) {
      values.slnt = slnt.min < 0 ? slnt.min : slnt.max;
    } else if (slnt.min <= 0 && slnt.max >= 0) {
      values.slnt = 0;
    } else {
      values.slnt = slnt.def;
    }
  }
  return values;
}

export function realItalicAxes(font: Pick<FontRecord, "axes">) {
  const axes = font.axes ?? [];
  return {
    ital: axes.find((a) => a.tag === "ital"),
    slnt: axes.find((a) => a.tag === "slnt"),
  };
}

/** True ital/slnt from the file’s fvar, or a real italic face (not browser slant). */
export function hasRealItalic(
  font: Pick<FontRecord, "italic" | "axes"> &
    Partial<Pick<FontRecord, "source" | "variable" | "fileName" | "fullName">>,
) {
  const { ital, slnt } = realItalicAxes(font);
  return Boolean(
    ital ||
      slnt ||
      font.italic ||
      (font.source === "local" &&
        isItalicOnlyFace({
          source: font.source,
          variable: Boolean(font.variable),
          italic: Boolean(font.italic),
          fileName: font.fileName,
          fullName: font.fullName,
          axes: font.axes,
        })),
  );
}

/** Uploaded italic-only file (e.g. Inter-Italic.ttf or Amulya-VariableItalic.ttf without ital/slnt axis).
 *  Catalog `italic: true` means the family *has* an italic cut, not that this row is italic-only. */
export const GOOGLE_ITALIC_ONLY_FAMILIES = new Set(["molle"]);

export function isItalicOnlyFace(
  font: Pick<FontRecord, "source" | "variable" | "fileName" | "fullName" | "axes"> & {
    family?: string;
    italic?: boolean;
  },
) {
  if (font.source === "google") {
    return Boolean(font.family && GOOGLE_ITALIC_ONLY_FAMILIES.has(font.family.trim().toLowerCase()));
  }
  if (font.source !== "local") return false;
  if (font.variable) {
    const { ital, slnt } = realItalicAxes(font);
    if (ital || slnt) return false;
  }
  const nameHint =
    /italic|oblique/i.test(`${font.fileName ?? ""} ${font.fullName ?? ""}`) ||
    /(?:^|[-_])[1-9]00i(?:$|[-_.])/i.test(font.fileName ?? "");
  return Boolean(font.italic || nameHint);
}

/** Library-card italic: real ital/slnt or a real italic cut. Never synthesize a slant
 *  on roman-only families (Impact, etc.). Header I still toggles families that have italic.
 *
 *  Do NOT emit a full-axis font-variation-settings tuple here. Callers already apply
 *  variationStyle / live axes for opsz and other custom axes; a default-axis FVS from
 *  this helper would clobber opsz and re-introduce wght/wdth/slnt/ital into FVS (card
 *  weight slider stuck on Regular). High-level font-style is enough for italic/oblique. */
export function italicPreviewStyle(font: Pick<FontRecord, "variable" | "italic" | "axes" | "weights">, on: boolean) {
  if (!on || !hasRealItalic(font)) {
    return {
      fontStyle: "normal" as const,
      fontVariationSettings: undefined as string | undefined,
      fontSynthesis: "none" as const,
    };
  }
  const { ital, slnt } = realItalicAxes(font);
  if (ital) {
    return {
      fontStyle: "italic" as const,
      fontVariationSettings: undefined as string | undefined,
      fontSynthesis: "none" as const,
    };
  }
  if (slnt) {
    const lean = slnt.min < 0 ? slnt.min : slnt.max;
    return {
      fontStyle: `oblique ${Number((-lean).toFixed(1))}deg` as const,
      fontVariationSettings: undefined as string | undefined,
      fontSynthesis: "none" as const,
    };
  }
  return {
    fontStyle: "italic" as const,
    fontVariationSettings: undefined as string | undefined,
    fontSynthesis: "none" as const,
  };
}

