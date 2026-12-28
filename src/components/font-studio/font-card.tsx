import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Check, Code2, Copy, Download, Eye, EyeOff, FileSearch, FolderOpen, Globe, GripVertical, HardDrive, Heart, Italic, Layers, Power, SplitSquareHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { cssFamilyStack, evictFamilyPreview, loadFont, loadFontWeight, loadItalicFace, pinCss, subscribeFontReady, unpinCss } from "@/lib/fonts/loader";
import { exportLinkTag } from "@/lib/fonts/css-export";
import { isDesktopShellSync } from "@/lib/desktop/open-fonts";
import { downloadGoogleFamilyOnly, openActivatedFolder } from "@/lib/fonts/os-activate";
import { sendFontsToPlayground } from "@/lib/fonts/playground-bus";
import { openContextMenu, type ContextMenuEntry } from "@/lib/context-menu-bus";
import { axesForFont, axisStep, defaultWeightForFont, fontDisplayName, formatFvar, hasRealItalic, isItalicOnlyFace, italicPreviewStyle, previewAxisValues, previewWghtAxis, variationStyle } from "@/lib/fonts/axes";
import { isEmojiFamily, previewSample } from "@/lib/fonts/emoji";
import { colorKindLabel, colorKindOf } from "@/lib/fonts/color-font";
import { scriptBadgeCode, scriptDir, scriptKindOf, scriptLang } from "@/lib/fonts/scripts";
import { arabicPreviewLines } from "@/lib/fonts/arabic-preview";
import { ArabicPreviewText } from "./arabic-preview-text";
import { noteFamilyVisible } from "@/lib/fonts/visible-families";
import { isKnownGdiSessionIncapable, isSoftGdiTryAddFirst } from "@/lib/fonts/gdi-incapable";
import { isFamilyVisiblySettled } from "@/lib/fonts/settled-visibility";
import { softSettledRetryAlreadyTried, useFontStore } from "@/lib/fonts/store";
import { useLiveAxes } from "@/lib/fonts/live-axes";
import type { FontRecord, PreviewSettings } from "@/lib/fonts/types";
import { cn } from "@/lib/utils";

const ALIGN: Record<NonNullable<PreviewSettings["align"]>, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

const THEME: Record<PreviewSettings["theme"], string> = {
  paper: "bg-paper text-ink",
  ink: "bg-ink text-paper",
  newsprint: "bg-newsprint text-newsprint-fg",
  blueprint: "bg-blueprint text-blueprint-fg",
};

const SURFACE_BG: Record<PreviewSettings["theme"], string> = {
  paper: "var(--color-paper)",
  ink: "var(--color-ink)",
  newsprint: "var(--color-newsprint)",
  blueprint: "var(--color-blueprint)",
};

function isolate(e: MouseEvent | PointerEvent) {
  e.stopPropagation();
}

function paintWeight(el: HTMLElement, weight: number, fvs?: string, fontStyle?: string) {
  const w = String(Math.round(weight));
  el.style.fontWeight = w;
  if (fvs && fvs !== "normal") el.style.fontVariationSettings = fvs;
  else el.style.removeProperty("font-variation-settings");
  if (fontStyle) el.style.fontStyle = fontStyle;
  el.dataset.wght = w;
}

/** Shrink-to-fit listens to size/family/copy — never to weight, or heavier glyphs get smaller and cancel the axis. */
const FitSpecimen = memo(function FitSpecimen({
  ready,
  loaded,
  className,
  style,
  dir,
  lang,
  weight,
  fvs,
  children,
  fitKey,
  specRef,
  trueSize = false,
  onFitPx,
}: {
  ready: boolean;
  loaded?: boolean;
  className?: string;
  style: CSSProperties;
  dir?: string;
  lang?: string;
  weight?: number;
  fvs?: string;
  children: ReactNode;
  /** The specimen's text, so the auto-fit reruns on text changes, not on every render. */
  fitKey: string;
  specRef: RefObject<HTMLParagraphElement | null>;
  trueSize?: boolean;
  onFitPx?: (px: number | null) => void;
}) {
  const maxSize = typeof style.fontSize === "number" ? style.fontSize : Number.parseFloat(String(style.fontSize ?? 36));
  const fittedPx = useRef(0);
  const lastFitKeyRef = useRef("");
  const [faceTick, setFaceTick] = useState(0);

  useEffect(() => {
    if (!ready) return;
    const fam = String(style.fontFamily ?? "")
      .split(",")[0]
      ?.replace(/^["']|["']$/g, "")
      .trim();
    if (!fam) return;
    // c263 (Zen Old Mincho clip): CJK families load in unicode-range chunks; check()
    // with no text went true on the first (space) chunk, so the fit never re-ran when
    // the glyph chunks landed. Ask about the specimen text itself.
    const sample = fitKey.slice(0, 64) || " ";
    return subscribeFontReady(fam, sample, () => setFaceTick((n) => n + 1));
  }, [ready, style.fontFamily, fitKey]);

  useLayoutEffect(() => {
    const el = specRef.current;
    if (!el || weight == null) return;
    paintWeight(el, weight, fvs || undefined, typeof style.fontStyle === "string" ? style.fontStyle : undefined);
    if (fittedPx.current > 0) el.style.fontSize = `${fittedPx.current}px`;
  }, [specRef, weight, fvs, style.fontStyle]);

  useEffect(() => {
    const el = specRef.current;
    if (!el || !ready) return;
    let cancelled = false;
    let resizeObs: ResizeObserver | null = null;
    const runFit = () => {
      if (cancelled) return;
      const startSize = Number.isFinite(maxSize) && maxSize > 0 ? maxSize : 36;
      const pane = el.parentElement;
      let budget = el.clientHeight;
      if (pane) {
        const cs = getComputedStyle(pane);
        budget =
          pane.clientHeight - (Number.parseFloat(cs.paddingTop) || 0) - (Number.parseFloat(cs.paddingBottom) || 0);
      }
      const safeBudget = Math.max(0, budget - 2);
      const key = `${startSize}|${trueSize ? "1" : "0"}|${fitKey}|${faceTick}|${String(style.fontFamily)}|${String(style.fontStyle)}|${String(style.textTransform)}|${String(style.lineHeight)}|${String(style.letterSpacing)}|${el.clientWidth}|${Math.round(safeBudget)}`;
      if (key === lastFitKeyRef.current && fittedPx.current > 0 && (trueSize || el.scrollHeight <= safeBudget)) {
        el.style.fontSize = `${fittedPx.current}px`;
        return;
      }
      el.style.fontSize = `${startSize}px`;
      let chosen = startSize;
      const minFitPx = 11;
      if (!trueSize && el.scrollHeight > safeBudget && startSize > minFitPx && safeBudget > 0) {
        let lo = minFitPx;
        let hi = startSize;
        chosen = lo;
        for (let step = 0; step < 7; step += 1) {
          const mid = (lo + hi) * 0.5;
          el.style.fontSize = `${mid}px`;
          if (el.scrollHeight <= safeBudget) {
            chosen = mid;
            lo = mid;
          } else {
            hi = mid;
          }
        }
        chosen = Math.floor(chosen * 2) / 2;
        el.style.fontSize = `${chosen}px`;
      }
      fittedPx.current = chosen;
      lastFitKeyRef.current = key;
      if (!trueSize && chosen < startSize - 1) onFitPx?.(Math.round(chosen));
      else onFitPx?.(null);
    };
    const raf = window.requestAnimationFrame(runFit);
    if (el.parentElement && typeof ResizeObserver !== "undefined") {
      resizeObs = new ResizeObserver(() => {
        if (!cancelled) window.requestAnimationFrame(runFit);
      });
      resizeObs.observe(el.parentElement);
    }
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      resizeObs?.disconnect();
    };
  }, [ready, loaded, faceTick, fitKey, maxSize, trueSize, onFitPx, style.fontFamily, style.fontStyle, style.textTransform, style.lineHeight, style.letterSpacing, specRef]);

  return (
    <p
      ref={specRef}
      className={className}
      dir={dir}
      lang={lang}
      data-wght={weight != null ? String(Math.round(weight)) : undefined}
      style={style}
    >
      {children}
    </p>
  );
});

type PreloadHandlers = {
  onEnter: () => void;
  onLeave: () => void;
};

type PreloadPool = {
  io: IntersectionObserver;
  map: WeakMap<Element, PreloadHandlers>;
};

type VisPool = {
  io: IntersectionObserver;
  map: WeakMap<Element, (visible: boolean) => void>;
};

const preloadPools = new WeakMap<Element, PreloadPool>();
const visPools = new WeakMap<Element, VisPool>();
let fallbackPreloadPool: PreloadPool | null = null;
let fallbackVisPool: VisPool | null = null;

function getPreloadPool(root: HTMLElement | null): PreloadPool | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (root) {
    const existing = preloadPools.get(root);
    if (existing) return existing;
  } else if (fallbackPreloadPool) {
    return fallbackPreloadPool;
  }
  const map = new WeakMap<Element, PreloadHandlers>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const h = map.get(entry.target);
        if (!h) continue;
        if (entry.isIntersecting) h.onEnter();
        else h.onLeave();
      }
    },
    { root, rootMargin: "320px" },
  );
  const pool = { io, map };
  if (root) preloadPools.set(root, pool);
  else fallbackPreloadPool = pool;
  return pool;
}

function getVisPool(root: HTMLElement | null): VisPool | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (root) {
    const existing = visPools.get(root);
    if (existing) return existing;
  } else if (fallbackVisPool) {
    return fallbackVisPool;
  }
  const map = new WeakMap<Element, (visible: boolean) => void>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const cb = map.get(entry.target);
        if (!cb) continue;
        cb(Boolean(entry.isIntersecting && entry.intersectionRatio >= 0.35));
      }
    },
    { root, rootMargin: "0px", threshold: [0, 0.35] },
  );
  const pool = { io, map };
  if (root) visPools.set(root, pool);
  else fallbackVisPool = pool;
  return pool;
}

export const FontCard = memo(function FontCard({
  font,
  preview,
  layout,
  selected = false,
  focused = false,
  cutCount,
  onCardClick,
}: {
  font: FontRecord;
  preview: PreviewSettings;
  layout: "grid" | "list";
  selected?: boolean;
  focused?: boolean;
  cutCount?: number;
  onCardClick?: (e: MouseEvent<HTMLElement>, fontId: string) => void;
}) {
  const navigate = useNavigate();
  const ref = useRef<HTMLElement>(null);
  const specRef = useRef<HTMLParagraphElement>(null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [fitPx, setFitPx] = useState<number | null>(null);
  const [italicOn, setItalicOn] = useState(isItalicOnlyFace(font) || Boolean(preview.italic));
  const [axisHeld, setAxisHeld] = useState(false);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const vfPrimed = useRef(false);
  const activated = useFontStore((s) => s.activatedSet.has(font.id));
  const famKey = font.family.trim().toLowerCase();
  const onDisk = useFontStore((s) => font.source === "google" && s.diskFamilySet.has(famKey));
  const settledInStore = useFontStore((s) =>
    isFamilyVisiblySettled(font.family, s.settledFamilySet, s.diskFamilySet, s.sessionSettledSet),
  );
  const hardIncapable = isKnownGdiSessionIncapable(font.family);
  const settled = settledInStore && !activated;
  const softSettled = settled && isSoftGdiTryAddFirst(font.family);
  const hardSettled = settled && hardIncapable;
  const softRetryUsed = softSettled && softSettledRetryAlreadyTried(font.family);
  const settledBadgeTitle = softSettled
    ? softRetryUsed
      ? "Settled after Add=0 — Retry already used this process (not Live)"
      : "Settled after Add=0 — Power = Retry Add (one try this process)"
    : "On disk · Windows won’t load (not Activated)";
  const settledPowerTitle = softSettled
    ? softRetryUsed
      ? "Settled — Retry already used this process (not Live)"
      : "Settled — Retry Add (one try this process)"
    : hardSettled
      ? "Settled — Windows won’t load (not Activated)"
      : "Settled — on disk · Windows won’t load (not Activated)";
  const pending = useFontStore((s) => s.pendingSet.has(font.id));
  const pendingOff = useFontStore((s) => s.pendingDeactivateSet.has(font.id));
  const unloadStuck = useFontStore((s) => s.unloadStuckSet.has(font.id));
  const favorite = useFontStore((s) => s.favorites.includes(font.id));
  const hasCollections = useFontStore((s) => s.collections.length > 0);
  const toggleActivated = useFontStore((s) => s.toggleActivated);
  const toggleFavorite = useFontStore((s) => s.toggleFavorite);
  const selectFont = useFontStore((s) => s.selectFont);
  const setPreviewAxis = useFontStore((s) => s.setPreviewAxis);
  const storedAxes = useLiveAxes(font.id);
  const globalPreviewWeight = preview.previewWeight ?? null;
  const cardWghtAxis = axesForFont(font).find((a) => a.tag === "wght") ?? previewWghtAxis(font);
  const globalWeightMapped =
    globalPreviewWeight != null
      ? cardWghtAxis
        ? Math.min(cardWghtAxis.max, Math.max(cardWghtAxis.min, globalPreviewWeight))
        : font.weights.length
          ? [...font.weights].sort(
              (a, b) => Math.abs(a - globalPreviewWeight) - Math.abs(b - globalPreviewWeight) || a - b,
            )[0]!
          : globalPreviewWeight
      : null;
  const cardWeight = storedAxes?.wght ?? globalWeightMapped ?? defaultWeightForFont(font);
  const fontRef = useRef(font);
  fontRef.current = font;
  const sampleTextRef = useRef(preview.sampleText);
  sampleTextRef.current = preview.sampleText;
  const italicOnly = isItalicOnlyFace(font);
  const realItalic = hasRealItalic(font);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cssKey = `cover:${font.id}`;
    const root = el.closest("[data-library-scroll]") as HTMLElement | null;
    const preloadPool = getPreloadPool(root);
    const visPool = getVisPool(root);
    let dwellTimer: number | null = null;
    let loadStarted = false;

    const clearDwell = () => {
      if (dwellTimer !== null) {
        window.clearTimeout(dwellTimer);
        dwellTimer = null;
      }
    };

    const handleEnter = () => {
      pinCss(cssKey);
      setReady(true);
      const current = fontRef.current;
      if (current.source === "system") {
        setLoaded(true);
        return;
      }
      if (loadStarted || dwellTimer !== null) return;
      dwellTimer = window.setTimeout(() => {
        dwellTimer = null;
        loadStarted = true;
        const font = fontRef.current;
        void loadFont(font, "preview", sampleTextRef.current).finally(() => setLoaded(true));
      }, 60);
    };

    const handleLeave = () => {
      clearDwell();
      unpinCss(cssKey);
    };

    if (preloadPool) {
      preloadPool.map.set(el, { onEnter: handleEnter, onLeave: handleLeave });
      preloadPool.io.observe(el);
    }
    if (visPool) {
      visPool.map.set(el, (visible) => {
        noteFamilyVisible(font.family, visible);
      });
      visPool.io.observe(el);
    }

    return () => {
      clearDwell();
      noteFamilyVisible(font.family, false);
      unpinCss(cssKey);
      if (preloadPool) {
        preloadPool.map.delete(el);
        preloadPool.io.unobserve(el);
      }
      if (visPool) {
        visPool.map.delete(el);
        visPool.io.unobserve(el);
      }
    };
  }, [font.id, font.family]);

  useEffect(() => {
    if (italicOnly) {
      setItalicOn(true);
      return;
    }
    if (!realItalic) {
      setItalicOn(false);
      return;
    }
    setItalicOn(Boolean(preview.italic));
  }, [preview.italic, italicOnly, realItalic]);

  useEffect(() => {
    if (!italicOn) return;
    void loadItalicFace(fontRef.current);
  }, [italicOn, font.id]);

  useEffect(() => {
    if (!ready || globalWeightMapped == null || font.source !== "google") return;
    if (globalWeightMapped !== defaultWeightForFont(font) && !font.variable && !font.catalogVariable) {
      void loadFontWeight(fontRef.current, globalWeightMapped, italicOn);
    }
  }, [ready, globalWeightMapped, font, italicOn]);

  const stack = cssFamilyStack(font);
  const axes = axesForFont(font);
  const wghtAxis = axes.find((a) => a.tag === "wght") ?? previewWghtAxis(font);
  const slntAxis = axes.find((a) => a.tag === "slnt");
  const italAxis = axes.find((a) => a.tag === "ital");
  const hasSlantOrItalAxis = Boolean(slntAxis || italAxis);
  const cardSlant =
    slntAxis
      ? typeof storedAxes?.slnt === "number" && Number.isFinite(storedAxes.slnt)
        ? storedAxes.slnt
        : italicOn
          ? slntAxis.min < 0
            ? slntAxis.min
            : slntAxis.max
          : slntAxis.min <= 0 && slntAxis.max >= 0
            ? 0
            : slntAxis.def
      : 0;
  const effectiveItalicOn =
    slntAxis && typeof storedAxes?.slnt === "number"
      ? Math.abs(storedAxes.slnt) >= 0.05
      : italAxis && typeof storedAxes?.ital === "number"
        ? storedAxes.ital >= 0.5
        : italicOn;
  const catalogVf = Boolean(font.catalogVariable || font.variable);
  const align = ALIGN[preview.align ?? "left"];
  const metaTone =
    preview.theme === "paper" || preview.theme === "newsprint"
      ? "border-ink/10 bg-ink/5"
      : "border-paper/10 bg-paper/5";
  const italicCss = italicPreviewStyle(font, effectiveItalicOn);
  const axisValues = catalogVf ? previewAxisValues(font, storedAxes, cardWeight, effectiveItalicOn) : null;
  // Keep card optical-sizing: auto (tracks preview font-size) until the user
  // overrides opsz via the Optical size slider — then FVS opsz + none.
  const userOpsz = typeof storedAxes?.opsz === "number";
  const styleAxes = userOpsz ? axes : axes.filter((a) => a.tag !== "opsz");
  const styleValues =
    axisValues && !userOpsz
      ? Object.fromEntries(Object.entries(axisValues).filter(([tag]) => tag !== "opsz"))
      : axisValues;
  const vs = styleValues ? variationStyle(styleValues, styleAxes) : null;
  const specimenDir = scriptDir(font);
  const specimenLang = scriptLang(font);
  const arabicLines = arabicPreviewLines(font, preview.sampleText);
  const specimenText = previewSample(font, preview.sampleText);
  const fitKey = arabicLines
    ? `${arabicLines.primary.text}\n${arabicLines.secondary?.text ?? ""}`
    : specimenText;
  const paintFvs = vs?.fontVariationSettings ?? italicCss.fontVariationSettings;
  const paintWeightN = vs?.fontWeight ?? (catalogVf ? cardWeight : defaultWeightForFont(font));
  const resolvedFontStyle = hasSlantOrItalAxis && vs?.fontStyle ? vs.fontStyle : (italicCss.fontStyle ?? vs?.fontStyle);
  const resolvedColorKind = colorKindOf(font);
  const specimenStyle: CSSProperties = {
    fontFamily: stack,
    fontSize: layout === "list" ? Math.min(preview.fontSize, 48) : preview.fontSize,
    lineHeight: preview.lineHeight,
    letterSpacing: `${preview.letterSpacing}em`,
    textTransform: preview.textTransform && preview.textTransform !== "none" ? preview.textTransform : undefined,
    fontStyle: resolvedFontStyle,
    fontWeight: paintWeightN,
    fontVariationSettings: paintFvs,
    fontStretch: vs?.fontStretch,
    fontSynthesis: catalogVf ? "none" : italicCss.fontSynthesis,
    fontOpticalSizing: vs?.fontOpticalSizing ?? (catalogVf ? "auto" : undefined),
    ...(resolvedColorKind !== "none"
      ? {
          fontPalette: "normal",
          ...(/emoji/i.test(font.family) || font.script === "emoji"
            ? { fontVariantEmoji: "emoji" as const }
            : {}),
        }
      : /emoji/i.test(font.family) || font.script === "emoji"
        ? { fontVariantEmoji: "text" as const }
        : {}),
  };

  function applyAxis(tag: string, n: number) {
    if (!Number.isFinite(n)) return;
    if (tag === "wght" || tag === "slnt") {
      const el = specRef.current;
      if (el) {
        const next = { ...(styleValues ?? axisValues ?? {}), [tag]: n };
        const nextStyle = variationStyle(next, styleAxes);
        paintWeight(
          el,
          nextStyle.fontWeight ?? cardWeight,
          nextStyle.fontVariationSettings,
          tag === "slnt" ? nextStyle.fontStyle : undefined,
        );
      }
    }
    if (tag === "slnt") {
      setItalicOn(Math.abs(n) >= 0.05);
    } else if (tag === "ital") {
      setItalicOn(n >= 0.5);
    }
    setPreviewAxis(font.id, tag, n);
    if (catalogVf && !vfPrimed.current) {
      vfPrimed.current = true;
      // Disk VF: FontFace full. Catalog VF: CSS2 wght range already in preview.
      if (font.variable) void loadFont(font, "full");
    }
  }

  const axisPop =
    wghtAxis || (slntAxis && slntAxis.max > slntAxis.min) ? (
      <div
        data-no-drag
        data-open={axisHeld ? "true" : undefined}
        className="fm-axis-pop absolute inset-x-3 bottom-2 z-30 flex flex-col gap-1 rounded-lg px-2.5 py-1.5"
        style={{ "--fm-card-surface": SURFACE_BG[preview.theme] } as CSSProperties}
        onPointerDown={(e) => {
          isolate(e);
          setAxisHeld(true);
        }}
        onPointerUpCapture={() => setAxisHeld(false)}
        onPointerCancel={() => setAxisHeld(false)}
        onMouseDown={isolate}
        onClick={isolate}
        onDragStart={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {wghtAxis ? (
          <div className="flex items-center gap-2">
            <span className="shrink-0 font-mono text-[9px] uppercase tracking-wider opacity-55">
              wght
            </span>
            <Slider
              min={wghtAxis.min}
              max={wghtAxis.max}
              step={1}
              value={[cardWeight]}
              aria-label={`${font.family} weight`}
              onValueChange={([n]) => applyAxis("wght", n)}
            />
            <span className="w-8 shrink-0 text-right font-mono text-[10px] tabular-nums opacity-75">
              {Math.round(cardWeight)}
            </span>
          </div>
        ) : null}
        {slntAxis && slntAxis.max > slntAxis.min ? (
          <div className="flex items-center gap-2">
            <span className="shrink-0 font-mono text-[9px] uppercase tracking-wider opacity-55">
              slnt
            </span>
            <Slider
              min={slntAxis.min}
              max={slntAxis.max}
              step={axisStep(slntAxis)}
              value={[cardSlant]}
              aria-label={`${font.family} slant`}
              onValueChange={([n]) => applyAxis("slnt", n)}
            />
            <span className="w-8 shrink-0 text-right font-mono text-[10px] tabular-nums opacity-75">
              {formatFvar(cardSlant, 0.1)}°
            </span>
          </div>
        ) : null}
      </div>
    ) : null;

  const italicBtn = isItalicOnlyFace(font) ? (
    <button
      type="button"
      title="Italic file"
      aria-label="Italic file"
      aria-pressed
      className="relative z-20 inline-flex size-6 shrink-0 items-center justify-center rounded border border-current bg-current/15"
    >
      <Italic className="size-3" />
    </button>
  ) : hasRealItalic(font) ? (
    <button
      type="button"
      title={effectiveItalicOn ? "Preview roman" : "Preview italic"}
      aria-label={effectiveItalicOn ? "Preview roman" : "Preview italic"}
      aria-pressed={effectiveItalicOn}
      onPointerDown={isolate}
      onClick={(e) => {
        isolate(e);
        const next = !effectiveItalicOn;
        setItalicOn(next);
        const ital = axes.find((a) => a.tag === "ital");
        const slnt = axes.find((a) => a.tag === "slnt");
        if (ital) applyAxis("ital", next ? 1 : 0);
        if (slnt) {
          applyAxis(
            "slnt",
            next ? (slnt.min < 0 ? slnt.min : slnt.max) : slnt.min <= 0 && slnt.max >= 0 ? 0 : slnt.def,
          );
        }
      }}
      className={cn(
        "relative z-20 inline-flex size-6 shrink-0 items-center justify-center rounded border",
        effectiveItalicOn ? "border-current bg-current/15" : "border-current/30",
      )}
    >
      <Italic className="size-3" />
    </button>
  ) : (
    <button
      type="button"
      title="No italic face"
      aria-label="No italic face"
      disabled
      className="relative z-20 inline-flex size-6 shrink-0 items-center justify-center rounded border border-current/15 opacity-35"
    >
      <Italic className="size-3" />
    </button>
  );

  const vfBadge =
    font.variable ? (
      <Badge
        variant="outline"
        className="shrink-0 px-1.5 text-[10px] text-muted-foreground"
        title="Variable font"
      >
        VF
      </Badge>
    ) : null;

  const colorKind = colorKindOf(font);
  const isEmoji =
    isEmojiFamily(font.family) || font.script === "emoji" || (font.tags ?? []).includes("emoji");
  const scriptKind = scriptKindOf(font);
  const scriptCode = scriptBadgeCode(scriptKind);
  const colorBadge =
    colorKind !== "none" && isEmoji ? (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap border-amber-500/40 px-1.5 text-[10px] text-amber-600 dark:text-amber-400"
        title={colorKindLabel(colorKind)}
      >
        Color Emoji
      </Badge>
    ) : colorKind !== "none" ? (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap border-amber-500/40 px-1.5 text-[10px] text-amber-600 dark:text-amber-400"
        title={colorKindLabel(colorKind)}
      >
        Color
      </Badge>
    ) : isEmoji ? (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap px-1.5 text-[10px] text-muted-foreground"
        title="Monochrome emoji font"
      >
        Emoji
      </Badge>
    ) : null;
  const iconsBadge =
    font.category === "icons" && !isEmoji ? (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap px-1.5 text-[10px] text-muted-foreground"
        title="Icon / symbol font"
      >
        Icons
      </Badge>
    ) : null;
  const scriptBadge =
    scriptCode && scriptCode !== "Emoji" && scriptCode !== "★" ? (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap px-1.5 text-[10px] text-muted-foreground"
        title={`Primary script: ${scriptKind}`}
      >
        {scriptCode}
      </Badge>
    ) : null;

  // Card 36: Chromium draws OpenType-SVG glyphs as plain outlines — say so on the
  // card with the existing outline Badge, not a new look.
  const svgHint =
    font.colorKind === "svg" ? (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap border-muted-foreground/40 text-muted-foreground"
        title="OpenType-SVG color: this preview draws plain outlines. Adobe apps show the color."
      >
        Outline preview
      </Badge>
    ) : null;

  const fitBadge =
    fitPx != null && !preview.trueSize ? (
      <span
        data-testid="card-fit-badge"
        className="shrink-0 whitespace-nowrap font-mono text-[9px] text-muted-foreground/80"
        title={`Auto-shrunk from ${preview.fontSize}px to ${fitPx}px to fit card — enable True size in ⋯ to compare exact optical scale`}
      >
        fit {fitPx}px
      </span>
    ) : null;
  const cutBadge =
    cutCount && cutCount > 1 ? (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap px-1.5 text-[10px] text-muted-foreground"
        data-testid="card-cut-count"
        title={`${cutCount} grouped cuts — click to view all weights in Inspector`}
      >
        {cutCount} cuts
      </Badge>
    ) : null;
  const onDiskBadge =
    onDisk && !activated ? (
      <span
        data-testid="card-on-disk-icon"
        title="Downloaded on disk — offline ready"
        className="inline-flex shrink-0 items-center text-muted-foreground/80"
      >
        <HardDrive className="size-3" />
      </span>
    ) : null;

  const specimen = (
    <FitSpecimen
      ready={ready}
      loaded={loaded}
      specRef={specRef}
      weight={paintWeightN}
      fvs={typeof paintFvs === "string" ? paintFvs : undefined}
      trueSize={Boolean(preview.trueSize)}
      onFitPx={setFitPx}
      className={cn(
        "fm-spec fm-spec-fit w-full transition-opacity duration-200",
        effectiveItalicOn ? "fm-spec-italic" : "fm-spec-roman",
        font.variable ? "fm-spec-variable" : "fm-spec-static",
        effectiveItalicOn && hasRealItalic(font) ? "fm-spec-real" : null,
        align,
        loaded ? "opacity-100" : "opacity-80",
      )}
      dir={specimenDir}
      lang={specimenLang}
      style={specimenStyle}
      fitKey={fitKey}
    >
      {arabicLines ? <ArabicPreviewText lines={arabicLines} /> : specimenText}
    </FitSpecimen>
  );

  const isRtlSpecimen = specimenDir === "rtl" || Boolean(arabicLines);
  const specimenPane = (
    <div
      className={cn(
        "fm-spec-pane px-4",
        layout === "list" ? "fm-spec-list" : "fm-spec-grid",
        layout !== "list" && isRtlSpecimen && "fm-spec-rtl",
      )}
      style={{ contain: "layout style" }}
    >
      {specimen}
      {axisPop}
    </div>
  );

  function handleCardContextMenu(e: MouseEvent<HTMLElement>) {
    e.preventDefault();
    e.stopPropagation();
    const state = useFontStore.getState();
    const displayName = fontDisplayName(font);
    const items: ContextMenuEntry[] = [
      { kind: "label", text: displayName },
    ];
    if (font.source !== "system") {
      items.push({
        kind: "item",
        label: pendingOff ? "Deactivating…" : activated ? "Deactivate" : pending ? "Queued…" : "Activate",
        icon: <Power className="size-3.5" />,
        disabled: pending || pendingOff,
        onSelect: () => toggleActivated(font.id),
      });
    }
    if (font.source === "google" && isDesktopShellSync() && !onDisk && !activated) {
      items.push({
        kind: "item",
        label: "Download only (keep inactive)",
        icon: <Download className="size-3.5" />,
        onSelect: () => void downloadGoogleFamilyOnly(font.family),
      });
    }
    items.push(
      {
        kind: "item",
        label: "Open Inspector",
        icon: <Eye className="size-3.5" />,
        onSelect: () => selectFont(font.id),
      },
      {
        kind: "item",
        label: "Compare in Playground",
        icon: <SplitSquareHorizontal className="size-3.5" />,
        onSelect: () => {
          sendFontsToPlayground({ leftId: font.id });
          void navigate({ to: "/playground" });
        },
      },
      {
        kind: "item",
        label: favorite ? "Remove from Favorites" : "Add to Favorites",
        icon: <Heart className={cn("size-3.5", favorite && "fill-current text-destructive")} />,
        onSelect: () => toggleFavorite(font.id),
      },
    );

    const virtualCols = state.collections.filter((c) => !c.watchPath).slice(0, 6);
    if (virtualCols.length > 0 && font.source !== "system") {
      items.push({ kind: "separator" }, { kind: "label", text: "Collections" });
      for (const col of virtualCols) {
        const member = col.fontIds.includes(font.id);
        items.push({
          kind: "item",
          label: col.name,
          icon: <Layers className="size-3.5" />,
          checked: member,
          onSelect: () => {
            useFontStore.getState().toggleInCollection(col.id, font.id);
            toast.success(member ? `Removed from ${col.name}` : `Added to ${col.name}`);
          },
        });
      }
    }

    items.push(
      { kind: "separator" },
      {
        kind: "item",
        label: "Copy Family Name",
        icon: <Copy className="size-3.5" />,
        onSelect: () => {
          void navigator.clipboard?.writeText(font.family);
          toast.success(`Copied "${font.family}"`);
        },
      },
      {
        kind: "item",
        label: "Copy CSS font-family",
        icon: <Code2 className="size-3.5" />,
        onSelect: () => {
          const css = `font-family: ${stack};`;
          void navigator.clipboard?.writeText(css);
          toast.success("Copied CSS font-family");
        },
      },
      ...(font.source === "google"
        ? [
            {
              kind: "item" as const,
              label: "Copy Google <link>",
              icon: <Globe className="size-3.5" />,
              onSelect: () => {
                void navigator.clipboard?.writeText(exportLinkTag([font]));
                toast.success("Copied Google Fonts <link>");
              },
            },
          ]
        : []),
    );

    if (isDesktopShellSync() && font.source !== "system") {
      items.push({
        kind: "item",
        label: font.source === "local" ? "Open Fonths Folder" : "Open Google Fonts Folder",
        icon: <FolderOpen className="size-3.5" />,
        onSelect: () => {
          void openActivatedFolder(font.source === "local" ? undefined : "google");
        },
      });
    }

    if (font.source === "local") {
      const permanent = state.desktopPrefs.deleteMode === "permanent";
      const watched = Boolean(font.originPath);
      items.push(
        { kind: "separator" },
        {
          kind: "item",
          label: "Lookup metadata",
          icon: <FileSearch className="size-3.5" />,
          onSelect: () => {
            const res = useFontStore.getState().lookupFontMetadataOne(font.id);
            if (res.changed) {
              toast.success(`Updated ${displayName}`, {
                description: res.reason || "Applied non-destructive metadata correction. Original metadata kept.",
              });
            } else {
              toast.message(`No metadata changes needed for ${displayName}`);
            }
          },
        },
        {
          kind: "item",
          label: watched
            ? "Hide / Ignore from Library"
            : permanent
              ? "Delete Permanently"
              : "Move to Recycle Bin",
          icon: watched ? <EyeOff className="size-3.5" /> : <Trash2 className="size-3.5" />,
          destructive: true,
          onSelect: () => setRemoveConfirmOpen(true),
        },
      );
    }

    openContextMenu(e.clientX, e.clientY, items);
  }

  return (
    <>
      <article
        ref={ref}
      data-font-card-family={font.family}
      data-font-card-id={font.id}
      data-selected={selected ? "true" : undefined}
      data-focused={focused ? "true" : undefined}
      // Pointer clicks anywhere on the card (specimen included) bubble here; inner
      // controls isolate(). Keyboard and screen readers use the Open button below.
      onClick={(e) => (onCardClick ? onCardClick(e, font.id) : selectFont(font.id))}
      onContextMenu={handleCardContextMenu}
      className={cn(
        "fm-font-card group relative w-full overflow-hidden rounded-xl text-left shadow-border",
        layout === "list" ? "fm-layout-list flex flex-col" : "fm-layout-grid flex flex-col",
        THEME[preview.theme],
        selected && "ring-2 ring-primary ring-offset-1 ring-offset-background",
        !selected && focused && "ring-1 ring-ring/70",
      )}
    >
      <button
        type="button"
        className="fm-card-open absolute inset-0 z-0 cursor-pointer focus-visible:outline-none"
        aria-label={`Open ${fontDisplayName(font)}`}
      />
      {selected ? (
        <span
          aria-hidden="true"
          data-testid="card-selected-badge"
          className="pointer-events-none absolute left-2 top-2 z-30 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm"
        >
          <Check className="size-3.5" />
        </span>
      ) : null}
      {hasCollections ? (
        <button
          type="button"
          draggable
          title="Drag to a collection"
          aria-label="Drag to a collection"
          className={cn(
            "absolute top-2 z-30 flex size-7 cursor-grab items-center justify-center rounded-full bg-background/80 text-muted-foreground opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 active:cursor-grabbing",
            selected ? "left-9" : "left-2",
          )}
          onPointerDown={isolate}
          onClick={(e) => e.stopPropagation()}
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.setData("application/x-font-id", font.id);
            e.dataTransfer.setData("text/plain", font.id);
            e.dataTransfer.effectAllowed = "copy";
          }}
        >
          <GripVertical className="size-3.5" />
        </button>
      ) : null}

      {layout === "list" ? (
        <>
          <div className={cn("fm-card-meta flex w-full min-w-0 shrink-0 items-center gap-1.5 border-b px-3 pr-20", metaTone)}>
            <span className="min-w-0 truncate text-sm font-medium">{fontDisplayName(font)}</span>
            {italicBtn}
            <span className="ml-auto flex min-w-0 items-center gap-1.5">
              {fitBadge}
              {onDiskBadge}
              {cutBadge}
              {vfBadge}
              {colorBadge}
              {iconsBadge}
              {scriptBadge}
              {settled ? (
                <Badge
                  variant="outline"
                  className="border-muted-foreground/40 text-muted-foreground"
                  title={settledBadgeTitle}
                >
                  Settled
                </Badge>
              ) : font.source === "local" ? (
                <Badge variant="outline">Local</Badge>
              ) : null}
              {svgHint}
            </span>
          </div>
          {specimenPane}
        </>
      ) : (
        <>
          {specimenPane}
          <div className={cn("fm-card-meta flex w-full min-w-0 shrink-0 items-center gap-1.5 border-t px-3", metaTone)}>
            <span className="min-w-0 truncate text-sm font-medium">{fontDisplayName(font)}</span>
            {italicBtn}
            <span className="ml-auto flex min-w-0 items-center gap-1.5">
              {fitBadge}
              {onDiskBadge}
              {cutBadge}
              {vfBadge}
              {colorBadge}
              {iconsBadge}
              {scriptBadge}
              {settled ? (
                <Badge
                  variant="outline"
                  className="border-muted-foreground/40 text-muted-foreground"
                  title={settledBadgeTitle}
                >
                  Settled
                </Badge>
              ) : font.source === "local" ? (
                <Badge variant="outline">Local</Badge>
              ) : null}
              {svgHint}
            </span>
          </div>
        </>
      )}

      <div className="absolute right-1.5 top-1.5 z-20 flex gap-1">
        <button
          type="button"
          title={favorite ? "Remove from favorites" : "Add to favorites"}
          aria-label={favorite ? "Remove favorite" : "Favorite"}
          onPointerDown={isolate}
          onClick={(e) => {
            isolate(e);
            toggleFavorite(font.id);
          }}
          className={cn(
            "flex size-8 items-center justify-center rounded-full bg-background/80 text-foreground backdrop-blur-sm",
            favorite && "text-destructive",
          )}
        >
          <Heart className={cn("size-3.5", favorite && "fill-current")} />
        </button>
        {font.source === "system" ? (
          <span
            title="System font — already installed. Read-only."
            className="flex size-8 items-center justify-center rounded-full bg-background/80 text-[10px] font-medium uppercase tracking-wide text-muted-foreground backdrop-blur-sm"
          >
            OS
          </span>
        ) : (
        <button
          type="button"
          title={
            pendingOff
              ? unloadStuck
              ? "Still unloading — Word may be locking; retry Deactivate"
              : "Deactivating — waiting for Windows unload"
              : activated
                ? "Deactivate — hide from other apps, keep files"
                : settled
                  ? settledPowerTitle
                  : pending
                    ? "Queued"
                    : isDesktopShellSync()
                      ? "Activate"
                      : "Mark on. Word and Adobe only see session fonts in the desktop app."
          }
          aria-label={
            pendingOff ? (unloadStuck ? "Still unloading" : "Deactivating") : activated ? "Deactivate" : pending ? "Queued" : "Activate"
          }
          disabled={pending || pendingOff}
          onPointerDown={isolate}
          onClick={(e) => {
            isolate(e);
            toggleActivated(font.id);
          }}
          className={cn(
            "flex size-8 items-center justify-center rounded-full bg-background/80 text-foreground backdrop-blur-sm",
            activated && !pendingOff && "bg-primary text-primary-foreground",
            pending && !activated && "animate-pulse bg-primary/40 text-primary-foreground",
            pendingOff && activated && "animate-pulse bg-primary/60 text-primary-foreground",
          )}
        >
          <Power className="size-3.5" />
        </button>
        )}
      </div>
      </article>
      {font.source === "local" ? (
        <Dialog open={removeConfirmOpen} onOpenChange={setRemoveConfirmOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {font.originPath
                  ? "Hide / ignore font from library?"
                  : useFontStore.getState().desktopPrefs.deleteMode === "permanent"
                    ? "Permanently delete font?"
                    : "Move font to Recycle Bin?"}
              </DialogTitle>
              <DialogDescription>
                {font.originPath
                  ? `"${fontDisplayName(font)}" lives in a watched folder (${font.originPath}). Hiding it removes it from Fonths and skips it on watch polls — the file on disk is never deleted.`
                  : useFontStore.getState().desktopPrefs.deleteMode === "permanent"
                    ? `This will permanently delete "${fontDisplayName(font)}" from disk and remove it from your library. This cannot be undone.`
                    : `This will move "${fontDisplayName(font)}" to the Windows Recycle Bin and remove it from your library.`}
              </DialogDescription>
            </DialogHeader>
            <div className="fm-dialog-footer">
              <Button type="button" variant="ghost" onClick={() => setRemoveConfirmOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setRemoveConfirmOpen(false);
                  evictFamilyPreview(font.family);
                  if (font.originPath) {
                    void useFontStore.getState().ignoreWatchedFont(font.id);
                  } else {
                    void useFontStore.getState().removeLocalFont(font.id);
                  }
                }}
              >
                {font.originPath
                  ? "Hide / Ignore"
                  : useFontStore.getState().desktopPrefs.deleteMode === "permanent"
                    ? "Delete permanently"
                    : "Move to Recycle Bin"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
});
