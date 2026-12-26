import type { FontRecord } from "./types";
import { idbGet, idbPutPreview, previewCacheId } from "./idb";
import { isEmojiFamily } from "./emoji";
import { axesForFont, defaultWeightForFont, GOOGLE_ITALIC_ONLY_FAMILIES, isItalicOnlyFace, vfStyleDescriptor } from "./axes";
import { isSpecialPreviewFont, notifyIfUnusual } from "./color-font";
import { cssFamilyStack as stackFor } from "./fallback";
import { scriptProbe, scriptSampleText, scriptSubset, type ScriptTarget } from "./scripts";
import { toast } from "sonner";

async function inTauri() {
  return Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

async function faceFromBuffer(
  family: string,
  buffer: ArrayBuffer,
  opts: { style?: string; variable?: boolean; weight?: string; unicodeRange?: string } = {},
) {
  if (typeof document === "undefined") return false;
  const copy = buffer.slice(0);
  const style = opts.style ?? "normal";
  const desc: FontFaceDescriptors = {
    display: "swap",
    style,
    weight: opts.weight ?? (opts.variable ? "100 900" : "400"),
    ...(opts.variable ? { stretch: "50% 200%" } : {}),
    ...(opts.unicodeRange ? { unicodeRange: opts.unicodeRange } : {}),
  };
  try {
    const face = new FontFace(family, copy, desc);
    await face.load();
    replaceStaticIfVariable(family, opts.variable);
    document.fonts.add(face);
    rememberFace(family, face);
    return true;
  } catch {
    const url = URL.createObjectURL(new Blob([copy]));
    try {
      const face = new FontFace(family, `url(${url})`, desc);
      await face.load();
      replaceStaticIfVariable(family, opts.variable, style);
      document.fonts.add(face);
      rememberFace(family, face, url);
      specialFaces.set(family, face);
      return true;
    } catch {
      URL.revokeObjectURL(url);
      return false;
    }
  }
}

/** O(1) Map-insertion-order LRU of active preview FontFaces (evicts oldest family cleanly). */
const familyFaces = new Map<string, FontFace[]>();
/** Track fallback Blob URLs per family so eviction revokes them and prevents memory leaks. */
const familyBlobUrls = new Map<string, string[]>();
/** Drop oldest FontFace families so 2k+ Activate does not grow document.fonts without bound. */
const FACE_LRU = 512;
/** Injected Google/Fontsource `<style>` tags — CSSOM has no FontFace LRU. */
export const CSS_LRU = 96;
const cssOrder: string[] = [];
const cssPinned = new Set<string>();

function evictFamily(family: string) {
  for (const face of familyFaces.get(family) ?? []) {
    try {
      document.fonts.delete(face);
    } catch {
      /* ignore */
    }
  }
  familyFaces.delete(family);
  specialFaces.delete(family);
  for (const url of familyBlobUrls.get(family) ?? []) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }
  familyBlobUrls.delete(family);
}

/** Immediately release WebView FontFace & Blob URL handles for a family (on deactivate/delete). */
export function evictFamilyPreview(family: string) {
  evictFamily(family);
}

function rememberFace(family: string, face: FontFace, blobUrl?: string) {
  const list = familyFaces.get(family) ?? [];
  list.push(face);
  // Delete + set moves `family` to the MRU tail in O(1) time.
  familyFaces.delete(family);
  familyFaces.set(family, list);
  if (blobUrl) {
    const urls = familyBlobUrls.get(family) ?? [];
    urls.push(blobUrl);
    familyBlobUrls.set(family, urls);
  }
  while (familyFaces.size > FACE_LRU) {
    const oldest = familyFaces.keys().next().value;
    if (!oldest || oldest === family) break;
    evictFamily(oldest);
  }
  onGlobalFontLoadingDone();
}

function replaceStaticIfVariable(family: string, variable?: boolean, style?: string) {
  if (!variable) return;
  const keep: FontFace[] = [];
  for (const face of familyFaces.get(family) ?? []) {
    const sameStyle =
      !style ||
      face.style === style ||
      (style.startsWith("oblique") && face.style === "normal");
    if (!sameStyle) {
      keep.push(face);
      continue;
    }
    try {
      document.fonts.delete(face);
    } catch {
      /* ignore */
    }
  }
  familyFaces.set(family, keep);
}

function vfWeight(font: FontRecord) {
  const axis = axesForFont(font).find((a) => a.tag === "wght");
  if (axis) return `${Math.round(axis.min)} ${Math.round(axis.max)}`;
  return "100 900";
}

const LATIN_RANGE =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BD, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2212, U+2215, U+FEFF, U+FFFD";

function latinRangeIfNeeded(source?: string) {
  if (!source) return undefined;
  return /latin[-_.]/i.test(source) ? LATIN_RANGE : undefined;
}

const probedIds = new Set<string>();

async function rememberFileAxes(font: FontRecord, buffer: ArrayBuffer): Promise<boolean | null> {
  if (probedIds.has(font.id) && font.axes !== undefined && font.metrics) return font.axes.length > 0;
  try {
    const { nativeFamilyLayout, nativeLayoutFromBytes, fontMetricsFromLayout } = await import("./native-parse");
    const layout = (await nativeFamilyLayout(font.family)) ?? (await nativeLayoutFromBytes(buffer));
    if (layout) {
      probedIds.add(font.id);
      const { useFontStore } = await import("./store");
      const store = useFontStore.getState();
      if (layout.axes.length) {
        store.patchFontAxes(font.id, layout.axes);
        font.axes = layout.axes;
        font.variable = true;
      }
      const metrics = fontMetricsFromLayout(layout);
      if (metrics) {
        store.patchFontMetrics(font.id, metrics);
        font.metrics = metrics;
      }
      return layout.axes.length > 0;
    }
    const { axesFromBuffer } = await import("./parse-font");
    const axes = await axesFromBuffer(buffer);
    if (axes === null) return null;
    if (!axes.length) return false;
    probedIds.add(font.id);
    const { useFontStore } = await import("./store");
    useFontStore.getState().patchFontAxes(font.id, axes);
    font.axes = axes;
    font.variable = axes.length > 0;
    return axes.length > 0;
  } catch {
    return null;
  }
}

let diskFamilyCache: Set<string> | null = null;

/** Desktop: skip IPC for Google families that are not on disk. */
export function noteDiskFamilies(names: string[]) {
  diskFamilyCache = new Set();
  for (const n of names) {
    const t = n.trim();
    if (!t) continue;
    diskFamilyCache.add(t.toLowerCase());
    diskFamilyCache.add(slugFamily(t));
  }
}

function likelyOnDisk(font: FontRecord) {
  if (font.source === "local") return true;
  if (!diskFamilyCache) return false;
  const fam = font.family.trim().toLowerCase();
  return diskFamilyCache.has(fam) || diskFamilyCache.has(slugFamily(font.family));
}

async function loadGoogleFromLocal(font: FontRecord, _mode: FontLoadMode = "preview"): Promise<boolean> {
  if (typeof document === "undefined") return false;
  if ((await inTauri()) && likelyOnDisk(font)) {
    try {
      const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
      const { nativeFamilyLayout, nativeFamilyPreviewInfo, fontMetricsFromLayout } = await import("./native-parse");
      const preview = await nativeFamilyPreviewInfo(font.family);
      const path = preview?.path ?? (await invoke<string>("read_family_font", { family: font.family }));
      const layout = preview ? (preview.layout ?? null) : await nativeFamilyLayout(font.family);
      const axes = layout?.axes?.length ? layout.axes : null;
      if (layout) {
        probedIds.add(font.id);
        const { useFontStore } = await import("./store");
        const store = useFontStore.getState();
        if (axes) {
          store.patchFontAxes(font.id, axes);
          font.axes = axes;
          font.variable = true; // real fvar from on-disk face
        }
        const metrics = fontMetricsFromLayout(layout);
        if (metrics) {
          store.patchFontMetrics(font.id, metrics);
          font.metrics = metrics;
        }
      }
      // Never treat catalog.variable alone as VF (42dot statics / Fontsource-other).
      const isVf = Boolean(axes?.length) || (font.variable && Boolean(font.axes?.length));
      const url = convertFileSrc(path, "font");
      const faceStyle = isVf ? vfStyleDescriptor(font) : "normal";
      const face = new FontFace(font.family, `url(${JSON.stringify(url)})`, {
        display: "swap",
        style: faceStyle,
        weight: isVf ? vfWeight(font) : "400",
        ...(isVf ? { stretch: "50% 200%" } : {}),
        ...(latinRangeIfNeeded(path) ? { unicodeRange: latinRangeIfNeeded(path) } : {}),
      });
      await face.load();
      replaceStaticIfVariable(font.family, isVf, faceStyle);
      document.fonts.add(face);
      rememberFace(font.family, face);
      loadedGoogle.set(font.id, isVf ? "full" : "preview");
      return true;
    } catch {
      /* try byte read */
    }
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const { readFile } = await import("@tauri-apps/plugin-fs");
      const path = await invoke<string>("read_family_font", { family: font.family });
      const bytes = await readFile(path);
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const probed = await rememberFileAxes(font, copy);
      const isVf = probed === true || font.variable;
      if (
        await faceFromBuffer(font.family, copy, {
          style: isVf ? vfStyleDescriptor(font) : "normal",
          variable: isVf,
          weight: isVf ? vfWeight(font) : "400",
          unicodeRange: latinRangeIfNeeded(path),
        })
      ) {
        loadedGoogle.set(font.id, isVf ? "full" : "preview");
        return true;
      }
    } catch {
      /* not on disk */
    }
  }
  if (font.variable) return false;
  try {
    const blob = await idbGet(previewCacheId(font.id));
    if (!blob) return false;
    const buf = await blob.arrayBuffer();
    const probed = await rememberFileAxes(font, buf);
    const isVf = probed === true;
    if (
      await faceFromBuffer(font.family, buf, {
        style: isVf ? vfStyleDescriptor(font) : "normal",
        variable: isVf,
        weight: isVf ? vfWeight(font) : "400",
      })
    ) {
      loadedGoogle.set(font.id, isVf ? "full" : "preview");
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

async function fetchFaceAndCache(
  font: FontRecord,
  urls: string[],
  style: "normal" | "italic" = "normal",
  weight = 400,
): Promise<boolean> {
  if (typeof document === "undefined") return false;
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "force-cache" });
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 256) continue;
      const probed = await rememberFileAxes(font, buf);
      const isVf = probed === true || (probed === null && font.variable);
      if (
        !(await faceFromBuffer(font.family, buf, {
          style,
          variable: isVf,
          weight: isVf ? vfWeight(font) : String(weight),
          unicodeRange: latinRangeIfNeeded(url),
        }))
      ) {
        continue;
      }
      if (style === "normal" && weight === 400 && !font.variable) {
        void idbPutPreview(font.id, new Blob([buf]));
      }
      return true;
    } catch {
      /* next */
    }
  }
  return false;
}

/** Preview = latin 400 + swap, visible cards only. Full = all weights for playground/glyphs. */
export type FontLoadMode = "preview" | "full";

const previewFailNotified = new Set<string>();
const loadedGoogle = new Map<string, FontLoadMode>();
const loadedLocal = new Set<string>();
const inflight = new Map<string, Promise<void>>();
const googleLinks = new Map<string, HTMLElement>();
const localFaces = new Map<string, { face: FontFace; url: string }>();
const LOCAL_FACE_LRU = 512;
const specialFaces = new Map<string, FontFace>();

function rememberLocalFace(id: string, face: FontFace, url = "") {
  const prev = localFaces.get(id);
  if (prev && prev.face !== face) {
    try {
      document.fonts.delete(prev.face);
    } catch {
      /* ignore */
    }
    if (prev.url) {
      try {
        URL.revokeObjectURL(prev.url);
      } catch {
        /* ignore */
      }
    }
  }
  localFaces.delete(id);
  localFaces.set(id, { face, url });
  loadedLocal.add(id);
  while (localFaces.size > LOCAL_FACE_LRU) {
    const oldest = localFaces.keys().next().value;
    if (!oldest || oldest === id) break;
    const evicted = localFaces.get(oldest);
    if (evicted) {
      try {
        document.fonts.delete(evicted.face);
      } catch {
        /* ignore */
      }
      if (evicted.url) {
        try {
          URL.revokeObjectURL(evicted.url);
        } catch {
          /* ignore */
        }
      }
    }
    localFaces.delete(oldest);
    loadedLocal.delete(oldest);
  }
  onGlobalFontLoadingDone();
}

const MAX_CSS = 16;
let cssActive = 0;
const cssWait: Array<() => void> = [];

function withCssSlot<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      cssActive += 1;
      fn()
        .then(resolve, reject)
        .finally(() => {
          cssActive -= 1;
          const next = cssWait.shift();
          if (next) next();
        });
    };
    if (cssActive < MAX_CSS) run();
    else cssWait.push(run);
  });
}

const MAX_LOCAL_PREVIEW_CONCURRENCY = 4;
let localPreviewActive = 0;
const localPreviewWait: Array<() => void> = [];

function withLocalPreviewSlot<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      localPreviewActive += 1;
      fn()
        .then(resolve, reject)
        .finally(() => {
          localPreviewActive -= 1;
          const next = localPreviewWait.shift();
          if (next) next();
        });
    };
    if (localPreviewActive < MAX_LOCAL_PREVIEW_CONCURRENCY) run();
    else localPreviewWait.push(run);
  });
}

function slugFamily(family: string) {
  return family
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function pinCss(key: string) {
  cssPinned.add(key);
  const at = cssOrder.indexOf(key);
  if (at >= 0) {
    cssOrder.splice(at, 1);
    cssOrder.push(key);
  }
}

export function unpinCss(key: string) {
  cssPinned.delete(key);
}

function rememberCss(key: string, el: HTMLElement) {
  googleLinks.set(key, el);
  const at = cssOrder.indexOf(key);
  if (at >= 0) cssOrder.splice(at, 1);
  cssOrder.push(key);
  while (cssOrder.length > CSS_LRU) {
    const old = cssOrder.find((k) => k !== key && !cssPinned.has(k));
    if (!old) break;
    const idx = cssOrder.indexOf(old);
    if (idx >= 0) cssOrder.splice(idx, 1);
    const node = googleLinks.get(old);
    try {
      node?.remove();
    } catch {
      /* ignore */
    }
    googleLinks.delete(old);
  }
}

function previewIsVf(font: Pick<FontRecord, "variable" | "catalogVariable">) {
  return Boolean(font.variable || font.catalogVariable);
}

function googleCssHref(param: string, display: string) {
  return `https://fonts.googleapis.com/css2?${param}&display=${display}`;
}

/**
 * Real wght span for a CSS2 URL. A catalog variable family with one listed
 * weight (Agu Display, MORF only) must not become wght@100..900 — Google
 * answers 400 and the card stays on the fallback face.
 * Multiple listed weights on a variable family (Inter 100–900) still get a range
 * before disk axes exist. A static family does not — it stays wght@400.
 */
export function css2WghtSpan(
  font: Pick<FontRecord, "weights" | "variable" | "italic" | "axes" | "catalogVariable">,
): { min: number; max: number } | null {
  const real = axesForFont(font).find((a) => a.tag === "wght");
  if (real && real.max > real.min) return { min: Math.round(real.min), max: Math.round(real.max) };
  // Static cuts stay wght@400. A range is only for a variable family that lists more than one weight.
  if (!font.catalogVariable && !font.variable) return null;
  const ws = (font.weights ?? []).filter((n) => Number.isFinite(n) && n > 0);
  if (ws.length < 2) return null;
  const min = Math.round(Math.min(...ws));
  const max = Math.round(Math.max(...ws));
  return max > min ? { min, max } : null;
}

function previewFamilyParam(font: FontRecord, italic = false): string {
  const family = font.family.replace(/ /g, "+");
  if (isSpecialPreviewFont(font)) return `family=${family}`;
  const italicOnly = GOOGLE_ITALIC_ONLY_FAMILIES.has(font.family.trim().toLowerCase());
  const defW = defaultWeightForFont({
    weights: font.weights ?? [400],
    variable: Boolean(font.variable || font.catalogVariable),
    italic: Boolean(font.italic),
    axes: font.axes,
  });
  if (previewIsVf(font)) {
    const span = css2WghtSpan(font);
    if (!span) {
      if (italicOnly || (italic && font.italic)) return `family=${family}:ital@1`;
      return `family=${family}`;
    }
    if (italicOnly || (italic && font.italic)) return `family=${family}:ital,wght@1,${span.min}..${span.max}`;
    // ital=0 (not a bare :wght@ range) so Google serves the roman VF face.
    if (font.italic) return `family=${family}:ital,wght@0,${span.min}..${span.max}`;
    return `family=${family}:wght@${span.min}..${span.max}`;
  }
  if (italicOnly) {
    return defW === 400 ? `family=${family}:ital@1` : `family=${family}:ital,wght@1,${defW}`;
  }
  if (italic && font.italic) return `family=${family}:ital,wght@1,${defW}`;
  if (font.italic) return `family=${family}:ital,wght@0,${defW}`;
  return `family=${family}:wght@${defW}`;
}

const LATIN_PREVIEW_PUNCT = ".,!?;:&-—'\"()$€%+@#";

/** Library CSS2: Regular 400 + `text=` of the specimen — not the full unicode-range sheet.
 *  Noto Sans JP CSS2 without text= is 100+ faces and freezes WebView2. */
export function googlePreviewTextQuery(
  font: ScriptTarget | (Exclude<ScriptTarget, string> & { coversLatin?: boolean }),
  extraText?: string,
) {
  const sample = scriptSampleText(font);
  const subset = scriptSubset(font);
  const latin = subset === "latin";
  const pangram = "The quick brown fox jumps over the lazy dog ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789";
  // FORM-S12 §4 + bilingual scripts: when a non-Latin font also covers Latin, include both scripts (cap 100).
  const coversLatin =
    typeof font !== "string" && Boolean((font as { coversLatin?: boolean }).coversLatin);
  const bilingual = Boolean(sample) && (subset === "arabic" || coversLatin);
  const extra = extraText?.trim() ?? "";
  const extraChars =
    extra && (latin || coversLatin)
      ? Array.from(extra).filter((ch) => !/\s/.test(ch)).join("")
      : "";
  const base = latin
    ? `${pangram} ${LATIN_PREVIEW_PUNCT}`
    : bilingual
      ? `${sample} ${pangram}`
      : sample || pangram;
  const raw = extraChars ? (latin ? `${extraChars} ${base}` : `${base}${extraChars}`) : base;
  let out = "";
  const seen = new Set<string>();
  for (const ch of raw) {
    if (seen.has(ch)) continue;
    seen.add(ch);
    out += ch;
    if (latin ? out.length >= 140 : out.length >= 100) break;
  }
  return encodeURIComponent(out || "Aa");
}

export function googlePreviewCssHref(
  font: Pick<FontRecord, "family" | "italic" | "catalogVariable" | "variable" | "weights" | "axes"> &
    Partial<Pick<FontRecord, "source" | "script" | "coversLatin">>,
  italic = false,
  extraText?: string,
) {
  const family = font.family.replace(/ /g, "+");
  const span = css2WghtSpan(font);
  const variable = Boolean(font.catalogVariable || font.variable);
  const italicOnly = GOOGLE_ITALIC_ONLY_FAMILIES.has(font.family.trim().toLowerCase());
  const defW = defaultWeightForFont({
    weights: font.weights ?? [400],
    variable,
    italic: Boolean(font.italic),
    axes: font.axes,
  });
  const face =
    italicOnly
      ? span
        ? `family=${family}:ital,wght@1,${Math.round(span.min)}..${Math.round(span.max)}`
        : defW === 400
          ? `family=${family}:ital@1`
          : `family=${family}:ital,wght@1,${defW}`
      : italic && font.italic
        ? span
          ? `family=${family}:ital,wght@1,${Math.round(span.min)}..${Math.round(span.max)}`
          : `family=${family}:ital@1`
        : span
          ? font.italic
            ? `family=${family}:ital,wght@0,${Math.round(span.min)}..${Math.round(span.max)}`
            : `family=${family}:wght@${Math.round(span.min)}..${Math.round(span.max)}`
          : variable
            ? `family=${family}`
            : `family=${family}:wght@${defW}`;
  if (scriptSubset(font) === "other") {
    const sample = scriptSampleText(font);
    // Avoid sending PUA/custom tokens in CSS2 &text= (Allkin, etc. are small single-sheet assets).
    if (!sample || sample === font.family || /[\uE000-\uF8FF]/.test(sample)) {
      return `https://fonts.googleapis.com/css2?${face}&display=swap`;
    }
  }
  return `https://fonts.googleapis.com/css2?${face}&text=${googlePreviewTextQuery(font, extraText)}&display=swap`;
}

/** Latin on-disk TTF/OTF for cards: convertFileSrc. Never CJK / Unifont / color. VF latin on disk is allowed. */
export function googlePreviewMayUseLocalDisk(font: FontRecord) {
  return (
    font.source === "google" &&
    !isSpecialPreviewFont(font) &&
    scriptSubset(font.family) === "latin"
  );
}

function catalogCssHrefs(font: FontRecord, mode: FontLoadMode, italic = false, extraText?: string): string[] {
  // Catalog VF (42dot, etc.) must use CSS2 wght range even when badge `variable` is still false.
  if (mode === "preview" && !isSpecialPreviewFont(font)) {
    return [googlePreviewCssHref(font, italic, extraText)];
  }
  const display = isSpecialPreviewFont(font) ? "block" : "swap";
  return [googleCssHref(previewFamilyParam(font, italic), display)];
}

function cssWithAbsoluteUrls(css: string, href: string) {
  let base: URL;
  try {
    base = new URL(href);
  } catch {
    return css;
  }
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote: string, raw: string) => {
    const src = raw.trim();
    if (!src || /^(data:|https?:|blob:|\/\/|#)/i.test(src)) return full;
    try {
      return `url(${quote}${new URL(src, base).href}${quote})`;
    } catch {
      return full;
    }
  });
}

function rewriteCssFamily(css: string, family: string) {
  const compact = family.replace(/\s+/g, "");
  return css.replace(/font-family\s*:\s*(['"]?)([^;'"]+?)\1(?=\s*;)/gi, (full, _q, name: string) => {
    const n = name.trim();
    if (n === family) return full;
    const compactName = n.replace(/\s+/g, "");
    if (compactName === compact || compactName === `${compact}Variable` || n === `${family} Variable`) {
      return `font-family: ${JSON.stringify(family)}`;
    }
    return full;
  });
}

function markWoff2Variations(css: string) {
  return css.replace(/@font-face\s*\{[^}]*\}/gi, (block) => {
    if (!/font-weight\s*:\s*[\d.]+\s+[\d.]+/i.test(block)) return block;
    return block.replace(/format\(\s*(['"])woff2\1\s*\)/gi, "format($1woff2-variations$1)");
  });
}

function ensureFontDisplaySwap(css: string) {
  return css.replace(/@font-face\s*\{[^}]*\}/gi, (block) => {
    if (/font-display\s*:/i.test(block)) {
      return block.replace(/font-display\s*:\s*[^;]+;?/gi, "font-display: swap;");
    }
    return block.replace(/@font-face\s*\{/i, "@font-face { font-display: swap;");
  });
}

function cssForInject(css: string, href: string, family?: string) {
  let text = cssWithAbsoluteUrls(css, href);
  // Named instances pin Regular and ignore font-weight / wght on the card slider.
  text = text.replace(/font-named-instance\s*:\s*[^;]+;?/gi, "");
  text = markWoff2Variations(text);
  text = ensureFontDisplaySwap(text);
  if (family) text = rewriteCssFamily(text, family);
  return text;
}

function injectLinkCss(href: string, key: string): Promise<void> {
  return new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.dataset.fontKey = key;
    link.dataset.href = href;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    link.onload = done;
    link.onerror = done;
    window.setTimeout(done, 1800);
    document.head.appendChild(link);
    rememberCss(key, link);
  });
}

function injectGoogleCss(href: string, key: string, family?: string): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  const existing = googleLinks.get(key);
  if (existing?.dataset.href === href) return Promise.resolve();
  if (existing) {
    try {
      existing.remove();
    } catch {
      /* ignore */
    }
    googleLinks.delete(key);
    const at = cssOrder.indexOf(key);
    if (at >= 0) cssOrder.splice(at, 1);
  }

  // Google CSS2 is already the right family + text= subset. Fetching it from JS
  // trips CORS in the preview (console errors, blank cards). <link> uses the
  // browser cache; wait for onload so waitForFamily sees the @font-face.
  // Fontsource still needs fetch so we can rewrite family names.
  if (/fonts\.googleapis\.com/i.test(href)) {
    return injectLinkCss(href, key);
  }

  return withCssSlot(async () => {
    const cacheId = `css:vf3:${key}`;
    try {
      const { idbGet, idbPut } = await import("./idb");
      const cached = await idbGet(cacheId);
      let text = cached ? await cached.text() : "";
      if (!text) {
        const res = await fetch(href, { cache: "force-cache", signal: AbortSignal.timeout(4500) });
        if (res.ok) text = await res.text();
        if (text.length > 80 && text.length < 400_000) {
          text = cssForInject(text, href, family);
          void idbPut(cacheId, new Blob([text], { type: "text/css" }));
        }
      } else {
        text = cssForInject(text, href, family);
      }
      if (text) {
        const style = document.createElement("style");
        style.dataset.fontKey = key;
        style.dataset.href = href;
        style.textContent = cssForInject(text, href, family);
        document.head.appendChild(style);
        rememberCss(key, style);
        return;
      }
    } catch {
      /* network / idb / CORS */
    }
    injectLinkCss(href, key);
  });
}

let activatedFamilyProvider: () => Set<string> = () => new Set();

export function setActivatedFamilyProvider(provider: () => Set<string>) {
  activatedFamilyProvider = provider;
}

function normFontFaceFamily(family: string) {
  return family.replace(/^["']|["']$/g, "").trim().toLowerCase();
}

function hasCssFaceEntry(family: string, opts: { requireLoaded?: boolean; requireRange?: boolean } = {}) {
  if (typeof document === "undefined" || !document.fonts) return false;
  const want = normFontFaceFamily(family);
  if (!want) return false;
  try {
    for (const face of document.fonts) {
      if (normFontFaceFamily(face.family) !== want) continue;
      if (opts.requireLoaded && face.status !== "loaded") continue;
      if (opts.requireRange && !/\s/.test(String(face.weight ?? "").trim())) continue;
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function hasLoadedCssFace(family: string, requireRange = false) {
  return hasCssFaceEntry(family, { requireLoaded: true, requireRange });
}

function familyLoaded(family: string, probe: string) {
  if (typeof document === "undefined" || !document.fonts?.check) return false;
  try {
    if (hasCssFaceEntry(family)) {
      return document.fonts.check(`24px "${family}"`, probe);
    }
    return activatedFamilyProvider().has(normFontFaceFamily(family));
  } catch {
    return false;
  }
}

type FontReadySub = {
  family: string;
  probe: string;
  onReady: () => void;
};

const fontReadySubs = new Set<FontReadySub>();
let fontListenerAttached = false;
let fontNotifyHandle = 0;

function hasLoadedFontFace(family: string): boolean {
  const target = family.replace(/^["']|["']$/g, "").trim().toLowerCase();
  if (!target || typeof document === "undefined" || !document.fonts) return false;
  for (const face of document.fonts) {
    const fam = face.family.replace(/^["']|["']$/g, "").trim().toLowerCase();
    if (fam === target && face.status === "loaded") return true;
  }
  return false;
}

function flushFontReadySubs() {
  fontNotifyHandle = 0;
  if (typeof document === "undefined" || !document.fonts?.check) return;
  for (const sub of [...fontReadySubs]) {
    if (!fontReadySubs.has(sub)) continue;
    try {
      if (hasLoadedFontFace(sub.family) && document.fonts.check(`24px ${JSON.stringify(sub.family)}`, sub.probe)) {
        fontReadySubs.delete(sub);
        sub.onReady();
      }
    } catch {
      /* ignore malformed family checks */
    }
  }
  if (fontReadySubs.size === 0 && fontListenerAttached) {
    document.fonts.removeEventListener?.("loadingdone", onGlobalFontLoadingDone);
    fontListenerAttached = false;
  }
}

function onGlobalFontLoadingDone() {
  if (fontNotifyHandle || fontReadySubs.size === 0) return;
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    fontNotifyHandle = window.requestAnimationFrame(flushFontReadySubs);
  } else {
    fontNotifyHandle = 1;
    queueMicrotask(flushFontReadySubs);
  }
}

/**
 * Subscribe to a single shared `document.fonts` `"loadingdone"` listener for
 * visible specimen cards so dozens of cards don't register redundant listeners.
 */
export function subscribeFontReady(family: string, probe: string, onReady: () => void): () => void {
  if (typeof document === "undefined" || !document.fonts?.check) return () => {};
  const cleanProbe = probe.slice(0, 64) || " ";
  try {
    if (hasLoadedFontFace(family) && document.fonts.check(`24px ${JSON.stringify(family)}`, cleanProbe)) {
      onReady();
      return () => {};
    }
  } catch {
    return () => {};
  }
  if (!document.fonts.addEventListener) return () => {};
  const sub: FontReadySub = { family, probe: cleanProbe, onReady };
  fontReadySubs.add(sub);
  if (!fontListenerAttached) {
    document.fonts.addEventListener("loadingdone", onGlobalFontLoadingDone);
    fontListenerAttached = true;
  }
  return () => {
    fontReadySubs.delete(sub);
    if (fontReadySubs.size === 0 && fontListenerAttached) {
      document.fonts.removeEventListener?.("loadingdone", onGlobalFontLoadingDone);
      fontListenerAttached = false;
    }
  };
}

function waitForFamily(family: string, probe: string, ms: number): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return Promise.resolve();
  return Promise.race([
    document.fonts.load(`24px "${family}"`, probe).then(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
  ]).then(() => undefined);
}

function latinSourceUrls(family: string, italic = false, weight = 400) {
  const slug = slugFamily(family);
  const subset = scriptSubset(family);
  const faces = subset === "latin" ? [`latin-${weight}-${italic ? "italic" : "normal"}`] : [`${subset}-${weight}-normal`, `latin-${weight}-${italic ? "italic" : "normal"}`];
  const urls: string[] = [];
  for (const face of faces) {
    urls.push(
      `https://cdn.jsdelivr.net/fontsource/fonts/${slug}@latest/${face}.woff2`,
      `https://cdn.jsdelivr.net/npm/@fontsource/${slug}/files/${slug}-${face}.woff2`,
      `https://unpkg.com/@fontsource/${slug}/files/${slug}-${face}.woff2`,
    );
  }
  return urls;
}

function variableSourceUrls(family: string, italic = false) {
  const slug = slugFamily(family);
  const subset = scriptSubset(family);
  const faces =
    subset === "latin"
      ? [italic ? "latin-wght-italic" : "latin-wght-normal"]
      : [`${subset}-wght-normal`, italic ? "latin-wght-italic" : "latin-wght-normal"];
  const urls: string[] = [];
  for (const face of faces) {
    urls.push(
      `https://cdn.jsdelivr.net/fontsource/fonts/${slug}:vf@latest/${face}.woff2`,
      `https://cdn.jsdelivr.net/fontsource/fonts/${slug}@latest/${face}.woff2`,
      `https://cdn.jsdelivr.net/npm/@fontsource-variable/${slug}/files/${slug}-${face}.woff2`,
      `https://unpkg.com/@fontsource-variable/${slug}/files/${slug}-${face}.woff2`,
    );
  }
  return urls;
}

function specialSourceUrls(family: string) {
  const slug = slugFamily(family);
  const urls: string[] = [];
  if (slug === "noto-color-emoji") {
    urls.push(
      "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@main/2D/fonts/NotoColorEmoji_WindowsCompatible.ttf",
      "https://raw.githubusercontent.com/googlefonts/noto-emoji/main/2D/fonts/NotoColorEmoji_WindowsCompatible.ttf",
      "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@main/fonts/Noto-COLRv1.ttf",
      "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@main/2D/fonts/NotoColorEmoji.ttf",
      "https://raw.githubusercontent.com/googlefonts/noto-emoji/main/2D/fonts/NotoColorEmoji.ttf",
    );
  } else if (slug === "noto-emoji") {
    urls.push(
      "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notoemoji/NotoEmoji%5Bwght%5D.ttf",
      "https://raw.githubusercontent.com/google/fonts/main/ofl/notoemoji/NotoEmoji%5Bwght%5D.ttf",
    );
  }
  urls.push(
    `https://cdn.jsdelivr.net/fontsource/fonts/${slug}@latest/latin-400-normal.woff2`,
    `https://cdn.jsdelivr.net/npm/@fontsource/${slug}/files/${slug}-latin-400-normal.woff2`,
  );
  return urls;
}

async function loadFaceFromUrls(family: string, urls: string[]) {
  if (typeof document === "undefined") return false;
  for (const url of urls) {
    try {
      const face = new FontFace(family, `url("${url}")`, { display: "block" });
      await face.load();
      document.fonts.add(face);
      specialFaces.set(family, face);
      return true;
    } catch {
      /* next url */
    }
  }
  return false;
}

function dropCssForFont(id: string) {
  for (const [key, link] of [...googleLinks.entries()]) {
    if (!key.startsWith(`${id}:`) && key !== `cover:${id}` && key !== `italic:${id}`) continue;
    try {
      link.remove();
    } catch {
      /* ignore */
    }
    googleLinks.delete(key);
  }
}

function cssKey(id: string, mode: FontLoadMode) {
  return `${id}:${mode}`;
}

/** Library cards use CSS preview. VF woff2 FontFace is inspector/slider `full`. */
export function googlePreviewIsCssOnly(mode: FontLoadMode, special: boolean) {
  return mode === "preview" && !special;
}

/** Prime batch CSS: latin statics only. VF ranges + CJK/emoji in an 18-family CSS2 URL freeze WebView2. */
export function primeGooglePreviewAllows(font: FontRecord) {
  return (
    font.source === "google" &&
    !isSpecialPreviewFont(font) &&
    scriptSubset(font.family) === "latin"
  );
}

async function loadGooglePreviewFromLocal(font: FontRecord): Promise<boolean> {
  if (!googlePreviewMayUseLocalDisk(font)) return false;
  if (typeof document === "undefined") return false;
  const isVf = Boolean(font.variable || font.catalogVariable);
  // GDI-live static families already resolve in WebView2; variable fonts still need an
  // explicit weight-range FontFace so Thin-origin VFs don't lock at wght.def (100).
  if (isVf ? hasLoadedCssFace(font.family, true) : familyLoaded(font.family, scriptProbe(font))) {
    return true;
  }
  if (!(await inTauri()) || !likelyOnDisk(font)) return false;
  return withLocalPreviewSlot(async () => {
    try {
      const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
      const path = await invoke<string>("read_family_font", { family: font.family });
      if (/unifont|cjk|emoji|noto-sans-jp|noto-serif-jp|noto-sans-kr|noto-serif-kr|noto-sans-sc|noto-serif-sc|noto-sans-tc|noto-serif-tc|chiron/i.test(path)) {
        return false;
      }
      const url = convertFileSrc(path, "font");
      const face = new FontFace(font.family, `url(${JSON.stringify(url)})`, {
        display: "swap",
        style: isVf ? vfStyleDescriptor(font) : "normal",
        weight: isVf ? vfWeight(font) : "400",
        ...(isVf ? { stretch: "50% 200%" } : {}),
      });
      await face.load();
      replaceStaticIfVariable(font.family, isVf, isVf ? vfStyleDescriptor(font) : "normal");
      document.fonts.add(face);
      rememberFace(font.family, face);
      return true;
    } catch {
      return false;
    }
  });
}

function ensureCatalogCss(font: FontRecord) {
  return injectGoogleCss(googleCssHref(previewFamilyParam(font, false), "swap"), `cover:${font.id}`, font.family);
}

/** Full-axis Google CSS2 param for Playground/Inspector so opsz, SOFT, WONK, slnt, wdth, wght all animate live. */
function fullVfFamilyParam(font: FontRecord, italic = false): string {
  const family = font.family.replace(/ /g, "+");
  const axes = axesForFont(font).filter((a) => a.max > a.min);
  if (!axes.length) return previewFamilyParam(font, italic);
  // Google CSS2 requires lowercase registered tags sorted alphabetically BEFORE uppercase custom tags sorted alphabetically.
  const sorted = [...axes].sort((a, b) => {
    const aUpper = a.tag === a.tag.toUpperCase();
    const bUpper = b.tag === b.tag.toUpperCase();
    if (aUpper !== bUpper) return aUpper ? 1 : -1;
    return a.tag.localeCompare(b.tag);
  });
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));
  const tags: string[] = [];
  const ranges: string[] = [];
  if (font.italic && !sorted.some((a) => a.tag === "ital")) {
    tags.push("ital");
    ranges.push(italic ? "1" : "0");
  }
  for (const ax of sorted) {
    tags.push(ax.tag);
    ranges.push(`${fmt(ax.min)}..${fmt(ax.max)}`);
  }
  return `family=${family}:${tags.join(",")}@${ranges.join(",")}`;
}

export function loadGoogleFont(
  font: FontRecord,
  mode: FontLoadMode = "preview",
  extraText?: string,
): Promise<void> {
  if (font.source !== "google") return Promise.resolve();
  const special = isSpecialPreviewFont(font);
  const hrefs = catalogCssHrefs(font, mode, false, extraText);
  const wantPreviewHref = mode === "preview" && !special ? hrefs[0] : undefined;
  const have = loadedGoogle.get(font.id);
  if (have === "full") return Promise.resolve();
  const existingLink = googleLinks.get(`cover:${font.id}`);
  if (
    have === mode &&
    (mode !== "preview" || (existingLink && (!wantPreviewHref || existingLink.dataset.href === wantPreviewHref)))
  ) {
    return Promise.resolve();
  }
  const gate = `${font.id}:${mode}`;
  const pending = inflight.get(gate);
  if (pending && (!wantPreviewHref || existingLink?.dataset.href === wantPreviewHref)) return pending;

  const probe = isEmojiFamily(font.family) ? "😀" : scriptProbe(font);
  const wantVf = Boolean(font.variable || font.catalogVariable);
  const defWeight = defaultWeightForFont(font);

  const promise = (async () => {
    // Card preview: CSS only (static + VF range). Do not fetch VF woff2 / parse
    // axes / convertFileSrc a CJK TTF — that hangs Google Fonts scrolling.
    if (googlePreviewIsCssOnly(mode, special)) {
      const sameHref = !wantPreviewHref || googleLinks.get(`cover:${font.id}`)?.dataset.href === wantPreviewHref;
      if (sameHref && (wantVf ? hasLoadedCssFace(font.family, true) : familyLoaded(font.family, probe))) {
        loadedGoogle.set(font.id, "preview");
        return;
      }
      if (await loadGooglePreviewFromLocal(font)) {
        loadedGoogle.set(font.id, "preview");
        return;
      }
      let ok = false;
      for (const href of hrefs) {
        await injectGoogleCss(href, `cover:${font.id}`, font.family);
        await waitForFamily(font.family, probe, 900);
        if (familyLoaded(font.family, probe)) {
          ok = true;
          break;
        }
      }
      if (ok) loadedGoogle.set(font.id, "preview");
      return;
    }
    // Full mode (Playground / Inspector): prefer the actual on-disk variable/color TTF first so
    // fvar axes and color/emoji glyphs render with 100% fidelity and zero network wait.
    if (await loadGoogleFromLocal(font, "full")) {
      dropCssForFont(font.id);
      return;
    }
    if (wantVf && !special) {
      dropCssForFont(font.id);
      const fullHref = googleCssHref(fullVfFamilyParam(font, false), "swap");
      await injectGoogleCss(fullHref, `${cssKey(font.id, "full")}:vf-axes`, font.family);
      await waitForFamily(font.family, probe, 1200);
      if (familyLoaded(font.family, probe)) {
        loadedGoogle.set(font.id, "full");
        return;
      }
      if (await fetchFaceAndCache(font, variableSourceUrls(font.family))) {
        loadedGoogle.set(font.id, "full");
        void ensureCatalogCss(font);
        if (font.italic) void fetchFaceAndCache(font, variableSourceUrls(font.family, true), "italic");
        return;
      }
      const vfHref = googleCssHref(previewFamilyParam(font, false), "swap");
      await injectGoogleCss(vfHref, `${cssKey(font.id, "full")}:${vfHref}`, font.family);
      await waitForFamily(font.family, probe, 1200);
      if (familyLoaded(font.family, probe)) {
        loadedGoogle.set(font.id, "full");
        return;
      }
    }
    const net = special ? specialSourceUrls(font.family) : latinSourceUrls(font.family, false, defWeight);
    const skipSpecialDirectUrl = special && !isEmojiFamily(font.family);
    if (!wantVf && !skipSpecialDirectUrl && (await fetchFaceAndCache(font, net, "normal", defWeight))) {
      loadedGoogle.set(font.id, special || font.variable ? "full" : mode);
      if (!special && !font.variable) {
        if (font.italic) {
          void fetchFaceAndCache(font, latinSourceUrls(font.family, true, defWeight), "italic", defWeight);
        }
        if (mode === "full") {
          for (const w of font.weights) {
            if (w === defWeight) continue;
            void fetchFaceAndCache(font, latinSourceUrls(font.family, false, w), "normal", w);
          }
        }
      }
      return;
    }
    for (const href of hrefs) {
      await injectGoogleCss(href, `${cssKey(font.id, mode)}:${href}`, font.family);
      await waitForFamily(font.family, probe, special ? 2500 : 700);
      if (familyLoaded(font.family, probe)) {
        loadedGoogle.set(font.id, mode);
        return;
      }
    }
    const fallback = await loadFaceFromUrls(
      font.family,
      special ? specialSourceUrls(font.family) : latinSourceUrls(font.family, false, defWeight),
    );
    await waitForFamily(font.family, probe, special ? 2500 : 600);
    if (fallback || familyLoaded(font.family, probe)) {
      loadedGoogle.set(font.id, special ? "full" : mode);
      return;
    }
    if (await loadGoogleFromLocal(font, mode)) {
      loadedGoogle.set(font.id, special ? "full" : mode);
      return;
    }
    if (special) {
      notifyIfUnusual(font, "preview");
      if (!previewFailNotified.has(font.id)) {
        previewFailNotified.add(font.id);
        toast.error(`${font.family} didn’t load in the preview`, {
          description: "Color/emoji fonts need Chrome-class rendering (this window). Retry after Activate, or check the network.",
          duration: 12_000,
        });
      }
      return;
    }
    if (mode === "full") loadedGoogle.set(font.id, "full");
  })().finally(() => {
    inflight.delete(gate);
  });

  inflight.set(gate, promise);
  return promise;
}

export async function loadLocalFont(font: FontRecord): Promise<void> {
  if (font.source !== "local") return;
  if (loadedLocal.has(font.id)) return;
  if (typeof document === "undefined") return;
  const pending = inflight.get(font.id);
  if (pending) return pending;

  const promise = withLocalPreviewSlot(async () => {
    const family = font.cssFamily || font.family;
    const isVf = Boolean(font.variable || font.axes?.length);
    const localItalic = Boolean(font.italic || isItalicOnlyFace(font));
    const weight = isVf ? vfWeight(font) : String(font.weights[0] ?? 400);
    const style = isVf ? vfStyleDescriptor({ ...font, italic: localItalic }) : localItalic ? "italic" : "normal";
    const opts: FontFaceDescriptors = {
      weight,
      style,
      display: "swap",
      ...(isVf ? { stretch: "50% 200%" } : {}),
    };
    if (await inTauri()) {
      try {
        const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
        const diskPath =
          font.originPath ||
          (await invoke<string>("read_family_font", {
            family: font.family,
            ...(localItalic ? { italic: true } : {}),
          }).catch(() => ""));
        if (diskPath) {
          const url = convertFileSrc(diskPath, "font");
          const face = new FontFace(family, `url(${JSON.stringify(url)})`, opts);
          await face.load();
          document.fonts.add(face);
          rememberLocalFace(font.id, face);
          return;
        }
      } catch {
        /* fall back to IndexedDB bytes below */
      }
    }
    const blob = await idbGet(font.id);
    if (!blob) return;
    const buffer = await blob.arrayBuffer();
    const copy = buffer.slice(0);
    const probed = await rememberFileAxes(font, copy);
    const resolvedVf = probed === true || (probed === null && font.variable);
    const resolvedOpts: FontFaceDescriptors = {
      weight: resolvedVf ? vfWeight(font) : String(font.weights[0] ?? 400),
      style: resolvedVf ? vfStyleDescriptor({ ...font, italic: localItalic }) : localItalic ? "italic" : "normal",
      display: "swap",
      ...(resolvedVf ? { stretch: "50% 200%" } : {}),
    };
    try {
      const face = new FontFace(family, copy, resolvedOpts);
      await face.load();
      document.fonts.add(face);
      rememberLocalFace(font.id, face);
      return;
    } catch {
      /* WebView2 sometimes rejects raw buffers; fall back to a blob URL. */
    }
    const url = URL.createObjectURL(new Blob([copy], { type: blob.type || "font/ttf" }));
    try {
      const face = new FontFace(family, `url(${url})`, resolvedOpts);
      await face.load();
      document.fonts.add(face);
      rememberLocalFace(font.id, face, url);
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  })
    .catch(() => {
      if (!previewFailNotified.has(font.id)) {
        previewFailNotified.add(font.id);
        toast.error(`${font.family} didn’t load in the preview`, {
          description: "Delete it and re-upload the TTF or OTF.",
          duration: 12_000,
        });
      }
    })
    .finally(() => {
      inflight.delete(font.id);
    });

  inflight.set(font.id, promise);
  return promise;
}

export function loadFont(
  font: FontRecord,
  mode: FontLoadMode = "preview",
  extraText?: string,
): Promise<void> {
  if (font.source === "system") {
    // Already in the OS font table. Do not inject FontFace from C:\Windows\Fonts —
    // convertFileSrc often fails, and a failed face with the same family name
    // hides the real system specimen.
    return Promise.resolve();
  }
  if (font.source === "local") {
    return font.originPath ? loadPathFont(font) : loadLocalFont(font);
  }
  return loadGoogleFont(font, mode, extraText);
}

async function loadPathFont(font: FontRecord): Promise<void> {
  if (!font.originPath) return;
  if (loadedLocal.has(font.id)) return;
  if (typeof document === "undefined") return;
  const pending = inflight.get(font.id);
  if (pending) return pending;
  const promise = withLocalPreviewSlot(async () => {
    const { convertFileSrc } = await import("@tauri-apps/api/core");
    const url = convertFileSrc(font.originPath!, "font");
    const family = font.cssFamily || font.family;
    const isVf = Boolean(font.variable || font.axes?.length);
    const localItalic = Boolean(font.italic || isItalicOnlyFace(font));
    const face = new FontFace(family, `url(${JSON.stringify(url)})`, {
      display: isSpecialPreviewFont(font) ? "block" : "swap",
      style: isVf ? vfStyleDescriptor({ ...font, italic: localItalic }) : localItalic ? "italic" : "normal",
      weight: isVf ? vfWeight(font) : String(font.weights[0] ?? 400),
      ...(isVf ? { stretch: "50% 200%" } : {}),
    });
    await face.load();
    document.fonts.add(face);
    rememberLocalFace(font.id, face);
  }).catch(() => {
    /* system font still types in other apps */
  });
  inflight.set(font.id, promise);
  try {
    await promise;
  } finally {
    inflight.delete(font.id);
  }
}

async function loadItalicFromDisk(font: FontRecord): Promise<boolean> {
  if (!(await inTauri())) return false;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const { readFile } = await import("@tauri-apps/plugin-fs");
    const path = await invoke<string>("read_family_font", { family: font.family, italic: true });
    const name = path.toLowerCase();
    if (!name.includes("italic") && !name.includes("oblique")) return false;
    const bytes = await readFile(path);
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return faceFromBuffer(font.family, copy, {
      style: "italic",
      variable: font.variable,
      weight: font.variable ? vfWeight(font) : "400",
    });
  } catch {
    return false;
  }
}

export async function loadItalicFace(font: FontRecord): Promise<void> {
  if (font.source === "local") {
    await loadLocalFont(font);
    return;
  }
  if (font.variable) {
    if (await fetchFaceAndCache(font, variableSourceUrls(font.family, true), "italic")) return;
  }
  if (await fetchFaceAndCache(font, latinSourceUrls(font.family, true, 400), "italic", 400)) {
    return;
  }
  await injectGoogleCss(catalogCssHrefs(font, "preview", true)[0]!, `italic:${font.id}`, font.family);
  if (typeof document !== "undefined" && document.fonts?.load) {
    try {
      await document.fonts.load(`italic 48px "${font.cssFamily || font.family}"`);
    } catch {
      /* ignore */
    }
  }
  if (await loadItalicFromDisk(font)) return;
}

export async function loadFontWeight(font: FontRecord, weight: number, italic = false): Promise<void> {
  if (italic) void loadItalicFace(font);
  if (font.variable) {
    await loadFont(font, "full");
  } else if (font.source === "local") {
    await loadLocalFont(font);
  } else {
    await fetchFaceAndCache(
      font,
      latinSourceUrls(font.family, italic, weight),
      italic ? "italic" : "normal",
      weight,
    );
  }
  if (typeof document !== "undefined" && document.fonts?.load) {
    const family = font.cssFamily || font.family;
    try {
      await document.fonts.load(`${weight} ${italic ? "italic" : "normal"} 48px "${family}"`);
    } catch {
      /* ignore */
    }
  }
}

export async function unloadLocalFont(id: string): Promise<void> {
  const entry = localFaces.get(id);
  if (entry) {
    document.fonts.delete(entry.face);
    if (entry.url) URL.revokeObjectURL(entry.url);
    localFaces.delete(id);
  }
  loadedLocal.delete(id);
}

export function cssFamilyStack(font: FontRecord): string {
  return stackFor(font);
}

export function googleCssUrl(fonts: FontRecord[]): string {
  const urls = googleCssUrls(fonts);
  return urls[0] ?? "";
}

export function googleCssUrls(fonts: FontRecord[]): string[] {
  const google = fonts.filter((f) => f.source === "google");
  if (!google.length) return [];
  const chunks: FontRecord[][] = [];
  for (let i = 0; i < google.length; i += 8) chunks.push(google.slice(i, i + 8));
  return chunks.map((chunk) => {
    const params = chunk.map((font) => previewFamilyParam(font, false)).join("&");
    return googleCssHref(params, "swap");
  });
}

/** Batched Google CSS2 preloading for the visible viewport slice. */
export function primeGooglePreview(fonts: FontRecord[], extraText?: string): Promise<void> {
  const google = fonts.filter(primeGooglePreviewAllows);
  if (!google.length || typeof document === "undefined") return Promise.resolve();
  return Promise.all(
    google.map((font) => {
      const href = googlePreviewCssHref(font, false, extraText);
      return href ? injectGoogleCss(href, `cover:${font.id}`, font.family) : Promise.resolve();
    }),
  ).then(() => undefined);
}
