import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronDown,
  CircleHelp,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FolderOpen,
  Globe,
  Grid3x3,
  Heart,
  Power,
  RotateCcw,
  FileSearch,
  SplitSquareHorizontal,
  Trash2,
  X,
} from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { exportLinkTag, formatInspectorCss } from "@/lib/fonts/css-export";
import { formatBytes } from "@/lib/fonts/hash";
import { cssFamilyStack, evictFamilyPreview, loadFont, loadFontWeight, loadItalicFace } from "@/lib/fonts/loader";
import { sendFontsToPlayground } from "@/lib/fonts/playground-bus";
import { synthesisForFont } from "@/lib/fonts/synthesis";
import { isFamilyVisiblySettled } from "@/lib/fonts/settled-visibility";
import { isKnownGdiSessionIncapable, isSoftGdiTryAddFirst } from "@/lib/fonts/gdi-incapable";
import { findFont, folderTree, collectionIsWatched, softSettledRetryAlreadyTried, tagsFor, useFontStore } from "@/lib/fonts/store";
import { useLiveAxes } from "@/lib/fonts/live-axes";
import { fontLicense } from "@/lib/fonts/license";
import { contrastLabel, formatXh, metricsFor, queryHasToken, toggleSearchToken, widthClassLabel } from "@/lib/fonts/metrics";
import { CATEGORY_LABEL, CATEGORY_ORDER, LICENSE_HINT, LICENSE_LABEL, LICENSE_OPTIONS } from "@/lib/fonts/types";
import {
  applyMetadataCorrection,
  computeMetadataDiff,
  hasFieldCorrection,
  hasVisibleCorrection,
  METADATA_LOOKUP_GUIDE_TIP,
  TRUSTED_WEB_PROVIDERS,
} from "@/lib/fonts/metadata-lookup";
import { openTrustedFontSearch } from "@/lib/fonts/native-parse";
import {
  axesForFont,
  defaultAxisValues,
  defaultWeightForFont,
  fontDisplayName,
  formatFvar,
  hasRealItalic,
  instancesForFont,
  isItalicOnlyFace,
  italicPreviewStyle,
  previewAxisValues,
  previewWghtAxis,
  realItalicAxes,
  variationStyle,
} from "@/lib/fonts/axes";
import { AxisSliders } from "./axis-sliders";
import { HelpTip } from "./help-tip";
import { LicenseBadge } from "./license-badge";
import { cn } from "@/lib/utils";
import { isEmojiFamily, previewSample } from "@/lib/fonts/emoji";
import { scriptBadgeCode, scriptDir, scriptKindOf, scriptLang } from "@/lib/fonts/scripts";
import { arabicPreviewLines } from "@/lib/fonts/arabic-preview";
import { ArabicPreviewText } from "./arabic-preview-text";
import { colorKindLabel, colorKindOf, windowsColorNote } from "@/lib/fonts/color-font";
import {
  DEFAULT_ON,
  FEATURE_DEMO,
  HIDDEN as HIDDEN_OT_TAGS,
  featureStyle,
  labelForFeature,
  togglesFor,
} from "@/lib/fonts/ot-features";
import { downloadGoogleFamilyOnly, openActivatedFolder, deleteFontFiles } from "@/lib/fonts/os-activate";
import { openSystemFontsFolder } from "@/lib/fonts/system-fonts";
import { isDesktopShellSync } from "@/lib/desktop/open-fonts";
import { copyText } from "@/lib/copy-text";
import { idbGet, previewCacheId } from "@/lib/fonts/idb";
import { familyFontFiles, forgetFamilyFontFiles } from "@/lib/fonts/skia-engine";
import { SkiaFontCanvas } from "./skia-font-canvas";

const PREVIEW_THEME_CLASS: Record<"paper" | "ink" | "newsprint" | "blueprint", string> = {
  paper: "bg-paper text-ink",
  ink: "bg-ink text-paper",
  newsprint: "bg-newsprint text-newsprint-fg",
  blueprint: "bg-blueprint text-blueprint-fg",
};

type PreviewMode = "sample" | "weights" | "opentype" | "custom";

const WEIGHT_NAMES: Record<number, string> = {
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

function weightName(w: number): string {
  const rounded = Math.round(w / 100) * 100;
  return WEIGHT_NAMES[w] ?? WEIGHT_NAMES[rounded] ?? `W${Math.round(w)}`;
}

export function FontInspector() {
  const open = useFontStore((s) => s.inspectorOpen);
  const selectedId = useFontStore((s) => s.selectedId);
  const localFonts = useFontStore((s) => s.localFonts);
  const googleFonts = useFontStore((s) => s.googleFonts);
  const systemFonts = useFontStore((s) => s.systemFonts);
  const diskFamilySet = useFontStore((s) => s.diskFamilySet);
  const settledFamilySet = useFontStore((s) => s.settledFamilySet);
  const sessionSettledSet = useFontStore((s) => s.sessionSettledSet);
  const setInspectorOpen = useFontStore((s) => s.setInspectorOpen);
  const selectFont = useFontStore((s) => s.selectFont);
  const collections = useFontStore((s) => s.collections);
  const toggleInCollection = useFontStore((s) => s.toggleInCollection);
  const setLicense = useFontStore((s) => s.setLicense);
  const toggleActivated = useFontStore((s) => s.toggleActivated);
  const toggleFavorite = useFontStore((s) => s.toggleFavorite);
  const addTag = useFontStore((s) => s.addTag);
  const removeTag = useFontStore((s) => s.removeTag);
  const removeLocalFont = useFontStore((s) => s.removeLocalFont);
  const ignoreWatchedFont = useFontStore((s) => s.ignoreWatchedFont);
  const customTags = useFontStore((s) => s.customTags);
  const isOn = useFontStore((s) =>
    selectedId ? s.activatedSet.has(selectedId) || s.pendingSet.has(selectedId) : false,
  );
  const isFav = useFontStore((s) => (selectedId ? s.favorites.includes(selectedId) : false));
  const preview = useFontStore((s) => s.preview);
  const storedAxes = useLiveAxes(selectedId);
  const setPreviewAxis = useFontStore((s) => s.setPreviewAxis);
  const setFeaturePref = useFontStore((s) => s.setFeaturePref);
  const query = useFontStore((s) => s.query);
  const setQuery = useFontStore((s) => s.setQuery);
  const metadataCorrections = useFontStore((s) => s.metadataCorrections);
  const useCorrectedMetadata = useFontStore((s) => s.useCorrectedMetadata);
  const setUseCorrectedMetadata = useFontStore((s) => s.setUseCorrectedMetadata);
  const lookupFontMetadataOne = useFontStore((s) => s.lookupFontMetadataOne);
  const lookupWebMetadataForIds = useFontStore((s) => s.lookupWebMetadataForIds);
  const setMetadataCorrection = useFontStore((s) => s.setMetadataCorrection);
  const resetMetadataCorrections = useFontStore((s) => s.resetMetadataCorrections);

  const rawFont = selectedId ? findFont(selectedId, localFonts, googleFonts) : undefined;
  const correction = rawFont ? metadataCorrections[rawFont.id] : undefined;
  const font = rawFont ? applyMetadataCorrection(rawFont, metadataCorrections, useCorrectedMetadata) : undefined;
  const [tagDraft, setTagDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState(correction?.note ?? "");
  const [webBusy, setWebBusy] = useState(false);
  const [features, setFeatures] = useState<Record<string, boolean>>({});
  const [previewMode, setPreviewMode] = useState<PreviewMode>("sample");
  const [customSample, setCustomSample] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);

  const [italicOn, setItalicOn] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<"local" | "watched" | "google" | null>(null);
  const [parsedTags, setParsedTags] = useState<string[] | undefined>();
  const [otParsed, setOtParsed] = useState(false);
  const [skiaPaths, setSkiaPaths] = useState<string[]>([]);
  const [canvasColorFallback, setCanvasColorFallback] = useState(false);
  const fontRef = useRef(font);
  fontRef.current = font;
  const previewItalicRef = useRef(Boolean(preview.italic));
  previewItalicRef.current = Boolean(preview.italic);
  const activeFontId = font?.id;
  const diskHasFamily = font ? diskFamilySet.has(font.family.trim().toLowerCase()) : false;
  const isSettled = font
    ? !isOn && isFamilyVisiblySettled(font.family, settledFamilySet, diskFamilySet, sessionSettledSet)
    : false;
  const softSettled = isSettled && font ? isSoftGdiTryAddFirst(font.family) : false;
  const hardSettled = isSettled && font ? isKnownGdiSessionIncapable(font.family) : false;
  const softRetryUsed = softSettled && font ? softSettledRetryAlreadyTried(font.family) : false;

  useEffect(() => {
    setNoteDraft(correction?.note ?? "");
  }, [activeFontId, correction?.note]);

  useEffect(() => {
    const cur = fontRef.current;
    if (!cur) return;
    let cancelled = false;
    void loadFont(cur, "full");
    setConfirmDelete(null);
    const wantItalic = isItalicOnlyFace(cur) || (hasRealItalic(cur) && previewItalicRef.current);
    setItalicOn(wantItalic);
    setFeatures(useFontStore.getState().featurePrefs[cur.id] ?? {});
    setTagDraft("");
    setParsedTags(cur.otFeatures);
    setOtParsed(cur.otFeatures !== undefined);
    setSkiaPaths([]);
    setCanvasColorFallback(false);

    const id = cur.id;
    const family = cur.family;
    void (async () => {
      try {
        const { nativeFamilyLayout, fontMetricsFromLayout } = await import(
          "@/lib/fonts/native-parse"
        );
        const layout = await nativeFamilyLayout(family);
        if (layout) {
          const tags = layout.otFeatures ?? [];
          if (!cancelled) {
            setParsedTags(tags);
            setOtParsed(true);
          }
          const store = useFontStore.getState();
          if (layout.axes?.length) store.patchFontAxes(id, layout.axes);
          const metrics = fontMetricsFromLayout(layout);
          if (metrics) store.patchFontMetrics(id, metrics);
          if (tags.length || layout.glyphCount) {
            store.applyBulkMetadataIndex([
              {
                family,
                widthClass: layout.metrics?.widthClass ?? 5,
                glyphCount: layout.glyphCount ?? 0,
                otFeatures: tags,
                axes: layout.axes ?? [],
                variable: layout.variable ?? false,
                ...(layout.metrics ? { metrics: layout.metrics } : {}),
              },
            ]);
          }
          return;
        }
        let buf: ArrayBuffer | null = null;
        const blob = (await idbGet(id)) || (await idbGet(previewCacheId(id)));
        if (blob) buf = await blob.arrayBuffer();
        if (!buf) {
          if (!cancelled) setOtParsed(true);
          return;
        }
        const { otFeaturesFromBuffer } = await import("@/lib/fonts/parse-font");
        const tags = await otFeaturesFromBuffer(buf);
        if (!cancelled) {
          setParsedTags(tags);
          setOtParsed(true);
        }
      } catch {
        if (!cancelled) setOtParsed(true);
        /* CSS toggles still apply */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFontId]);

  const activeOriginPath = font?.originPath;
  const activeSource = font?.source;
  const activeFamily = font?.family;

  useEffect(() => {
    const cur = fontRef.current;
    if (!cur || !isDesktopShellSync()) {
      setSkiaPaths([]);
      return;
    }
    let cancelled = false;
    const famKey = cur.family.trim().toLowerCase();
    const collected: string[] = [];
    if (cur.originPath) collected.push(cur.originPath);
    if (!isItalicOnlyFace(cur)) {
      const st = useFontStore.getState();
      const siblings = cur.source === "system" ? st.systemFonts : st.localFonts;
      for (const s of siblings) {
        if (s.originPath && s.family.trim().toLowerCase() === famKey && !collected.includes(s.originPath)) {
          collected.push(s.originPath);
        }
      }
    }
    if (collected.length > 0) {
      setSkiaPaths(collected);
      return () => {
        cancelled = true;
      };
    }
    void (async () => {
      try {
        if (diskHasFamily || isOn) forgetFamilyFontFiles(cur.family);
        const files = await familyFontFiles(cur.family);
        if (!cancelled && files.length > 0) {
          setSkiaPaths(files);
          return;
        }
        const { nativeFamilyPreviewInfo } = await import("@/lib/fonts/native-parse");
        const previewInfo = await nativeFamilyPreviewInfo(cur.family, previewItalicRef.current);
        if (!cancelled && previewInfo?.path) {
          setSkiaPaths([previewInfo.path]);
        }
      } catch {
        /* DOM preview remains active when font is catalog-only */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFontId, activeFamily, activeSource, activeOriginPath, diskHasFamily, isOn]);

  useEffect(() => {
    const cur = fontRef.current;
    if (!cur || isItalicOnlyFace(cur)) return;
    const on = Boolean(preview.italic) && hasRealItalic(cur);
    setItalicOn(on);
    if (on) void loadItalicFace(cur);
  }, [activeFontId, preview.italic]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") setInspectorOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setInspectorOpen]);

  useEffect(() => {
    const cur = fontRef.current;
    if (!cur || !italicOn) return;
    void loadItalicFace(cur);
  }, [activeFontId, italicOn]);

  useEffect(() => {
    const cur = fontRef.current;
    if (!cur) return;
    const curAxes = axesForFont(cur);
    const hasWght = curAxes.some((a) => a.tag === "wght");
    const st = useFontStore.getState();
    const fam = cur.family.trim().toLowerCase();
    const sibs =
      curAxes.length === 0 && (cur.source === "local" || cur.source === "system")
        ? (cur.source === "system" ? st.systemFonts : st.localFonts).filter(
            (f) => f.family.trim().toLowerCase() === fam && axesForFont(f).length === 0,
          )
        : [];
    const canShowWeights = sibs.length > 1 || (curAxes.length === 0 && cur.weights.length > 1) || hasWght;
    if (!canShowWeights && previewMode === "weights") {
      setPreviewMode("sample");
      return;
    }
    if (previewMode !== "weights") return;
    if (sibs.length > 1) {
      for (const s of sibs.slice(0, 24)) {
        void loadFont(s, "full");
      }
    } else if (curAxes.length === 0 && cur.weights.length > 1) {
      for (const w of cur.weights) {
        void loadFontWeight(cur, w, italicOn);
      }
    }
  }, [activeFontId, previewMode, italicOn]);

  const layoutTags = parsedTags ?? font?.otFeatures;
  const userOtTags = useMemo(
    () => (layoutTags ?? []).filter((t) => !HIDDEN_OT_TAGS.has(t)),
    [layoutTags],
  );
  const otToggleTags = useMemo(() => {
    if (!otParsed || userOtTags.length === 0) return [];
    return togglesFor(layoutTags);
  }, [otParsed, userOtTags.length, layoutTags]);

  const featureCss = useMemo(
    () => featureStyle(features, otToggleTags),
    [features, otToggleTags],
  );
  const skiaFeatures = useMemo(() => {
    const map: Record<string, number> = {};
    for (const tag of otToggleTags) {
      const val = features[tag];
      if (typeof val === "boolean") map[tag] = val ? 1 : 0;
      else if (DEFAULT_ON.has(tag)) map[tag] = 1;
    }
    return map;
  }, [features, otToggleTags]);

  if (!open) return null;

  if (!font) {
    return (
      <>
        <button
          type="button"
          className="absolute inset-0 z-20 bg-background/60 md:hidden"
          aria-label="Close inspector"
          onClick={() => setInspectorOpen(false)}
        />
        <aside className="fm-inspector fixed inset-y-0 right-0 z-30 flex h-full w-full min-w-0 flex-col overflow-hidden border-l border-border bg-card shadow-border md:static md:inset-auto md:z-auto md:w-inspector md:shrink-0">
          <div className="fm-inspector-head flex justify-end">
            <Button size="icon-sm" variant="ghost" aria-label="Close inspector" onClick={() => setInspectorOpen(false)}>
              <X />
            </Button>
          </div>
        </aside>
      </>
    );
  }

  const stack = cssFamilyStack(font);
  const specimenLines = previewMode === "sample" ? arabicPreviewLines(font, preview.sampleText) : null;
  const axes = axesForFont(font);
  const instances = instancesForFont(font);
  const { ital: italAxis, slnt: slntAxis } = realItalicAxes(font);
  const hasSlantOrItalAxis = Boolean(slntAxis || italAxis);
  const effectiveItalicOn =
    slntAxis && typeof storedAxes?.slnt === "number"
      ? Math.abs(storedAxes.slnt) >= 0.05
      : italAxis && typeof storedAxes?.ital === "number"
        ? storedAxes.ital >= 0.5
        : italicOn;
  const cardWeight = storedAxes?.wght ?? defaultWeightForFont(font);
  const liveAxes = previewAxisValues(font, storedAxes, cardWeight, effectiveItalicOn);
  const weight = liveAxes.wght ?? cardWeight;
  const italicCss = italicPreviewStyle(font, effectiveItalicOn);
  const italicOnly = isItalicOnlyFace(font);
  // Variable fonts with `ital` or `slnt` already expose their italic/slant axis in AxisSliders;
  // avoid showing a second duplicate Italic switch. Single-cut Roman fonts without italic keep
  // clean omission unless Local desktop specimen inspection wants synthetic oblique preview.
  const showStandaloneItalic =
    !italAxis &&
    !slntAxis &&
    !italicOnly &&
    (hasRealItalic(font) || (font.source === "local" && skiaPaths.length > 0));
  const canItalic = (hasRealItalic(font) || skiaPaths.length > 0) && !italicOnly;
  const obliqueFallback = !hasRealItalic(font) && !italicOnly && skiaPaths.length > 0;
  const axisStyle = variationStyle(
    {
      ...liveAxes,
      ...(axes.some((a) => a.tag === "wght") ? {} : { wght: weight }),
    },
    axes,
  );
  const resolvedFontStyle =
    font.variable && hasSlantOrItalAxis && axisStyle.fontStyle
      ? axisStyle.fontStyle
      : (italicCss.fontStyle ?? "normal");
  const tags = tagsFor(font, customTags);
  const searchMetrics = metricsFor(font);
  const searchChips: { label: string; token: string; title: string }[] = [];
  {
    const xh = formatXh(searchMetrics.xh);
    const ctr = contrastLabel(searchMetrics.contrast);
    const width = widthClassLabel(searchMetrics.widthClass);
    if (xh) searchChips.push({ label: `xh ${xh}`, token: `xh:${xh}-${xh}`, title: "OS/2 sxHeight / UPM" });
    if (ctr) {
      searchChips.push({
        label: `${ctr} contrast`,
        token: `contrast:${ctr}`,
        title: "Latin-Text PANOSE, not a stem raster",
      });
    }
    searchChips.push({
      label: `weight ${searchMetrics.weightClass}`,
      token: `weight:${searchMetrics.weightClass}`,
      title: "OS/2 usWeightClass or catalog weights",
    });
    if (width) {
      searchChips.push({
        label: width,
        token: `width:${searchMetrics.widthClass}-${searchMetrics.widthClass}`,
        title: "OS/2 usWidthClass",
      });
    }
    searchChips.push({ label: `UPM ${searchMetrics.upem}`, token: "", title: "head unitsPerEm" });
    for (const axis of axes) {
      const lo = formatFvar(axis.min);
      const hi = formatFvar(axis.max);
      searchChips.push({
        label: `${axis.tag} ${lo}–${hi}`,
        token: `${axis.tag}:${lo}-${hi}`,
        title: `fvar ${axis.name || axis.tag}`,
      });
    }
    const highlightOt = ["smcp", "liga", "dlig", "calt", "tnum", "onum", "zero", "frac", "swsh", "ss01", "ss02"];
    const presentOt = (layoutTags ?? []).filter((t) => highlightOt.includes(t)).slice(0, 5);
    for (const tag of presentOt) {
      searchChips.push({
        label: `ot:${tag}`,
        token: `ot:${tag}`,
        title: `Filter library by OpenType feature '${tag}'`,
      });
    }
  }

  const defaultAxesMap = defaultAxisValues(axes, instances);
  const axesDirty = axes.some(
    (a) => Math.abs((liveAxes[a.tag] ?? a.def) - (defaultAxesMap[a.tag] ?? a.def)) > 0.02,
  );
  const weightDirty = axes.length === 0 && font.weights.length > 1 && weight !== defaultWeightForFont(font);
  const featuresDirty = Object.entries(features).some(([tag, val]) => val !== DEFAULT_ON.has(tag));
  const previewDirty =
    axesDirty || weightDirty || featuresDirty || (previewMode === "custom" && customSample.trim().length > 0);

  const displayName = fontDisplayName(font);
  const isWatched = font.source === "local" && Boolean(font.originPath);
  const previewWght = previewWghtAxis(font);
  const isCatalogVfOnly = Boolean(font.catalogVariable && axes.length === 0);
  const sourceLabel =
    font.source === "google"
      ? "Google Fonts"
      : font.source === "system"
        ? "System"
        : isWatched
          ? "Watched folder"
          : "Local upload";
  const weightSummary =
    axes.length > 0 || font.variable
      ? `${axes.length || 1} axis`
      : isCatalogVfOnly
        ? font.weights.length > 1
          ? `Variable · ${font.weights.length} weights`
          : "Variable"
        : font.weights.length > 1
          ? `${font.weights.length} weights`
          : `${font.weights[0] ?? 400}`;

  const virtualCollections = folderTree(collections).filter(
    (row) => !collectionIsWatched(collections, row.folder.id),
  );
  const watchedMemberships = folderTree(collections).filter(
    (row) => collectionIsWatched(collections, row.folder.id) && row.folder.fontIds.includes(font.id),
  );

  const previewText =
    previewMode === "opentype"
      ? FEATURE_DEMO
      : previewMode === "custom"
        ? customSample.trim() || previewSample(font, preview.sampleText)
        : previewSample(font, preview.sampleText);

  const previewFontSize = Math.max(16, Math.min(48, Math.round((preview.fontSize || 36) * 0.65)));

  const detailsSummaryBits: string[] = [`UPM ${searchMetrics.upem}`];
  if (font.glyphCount) detailsSummaryBits.push(`${font.glyphCount} glyphs`);
  if (font.fileSize) detailsSummaryBits.push(formatBytes(font.fileSize));

  const famLower = font.family.trim().toLowerCase();
  const siblingCuts =
    axes.length === 0 && (font.source === "local" || font.source === "system")
      ? (font.source === "system" ? systemFonts : localFonts)
          .filter(
            (f) =>
              f.family.trim().toLowerCase() === famLower &&
              axesForFont(f).length === 0,
          )
          .slice()
          .sort(
            (a, b) =>
              (a.weights[0] ?? 400) - (b.weights[0] ?? 400) ||
              Number(a.italic) - Number(b.italic) ||
              a.id.localeCompare(b.id),
          )
      : [];
  const staticPrimaryWeight = font.weights[0] ?? weight ?? 400;
  const wghtAxis = axes.find((a) => a.tag === "wght");
  const weightPreviewRows = (() => {
    if (siblingCuts.length > 1) {
      return siblingCuts.map((sib) => {
        const w = sib.weights[0] ?? 400;
        const full = fontDisplayName(sib);
        const label =
          full && full.toLowerCase() !== sib.family.trim().toLowerCase()
            ? `${w} · ${full.slice(sib.family.length).replace(/^[\s\-–]+/, "") || weightName(w)}`
            : `${w} · ${weightName(w)}${sib.italic ? " Italic" : ""}`;
        return {
          key: sib.id,
          label,
          weight: w,
          italic: Boolean(sib.italic),
          cutFont: sib,
          active: sib.id === font.id,
        };
      });
    }
    if (wghtAxis) {
      const steps = [100, 200, 300, 400, 500, 600, 700, 800, 900].filter(
        (w) => w >= wghtAxis.min && w <= wghtAxis.max,
      );
      const list =
        steps.length > 0
          ? steps
          : Array.from(new Set([wghtAxis.min, wghtAxis.def, wghtAxis.max])).sort((a, b) => a - b);
      return list.map((w) => ({
        key: `wght:${w}`,
        label: `${Math.round(w)} · ${weightName(w)}${effectiveItalicOn ? " Italic" : ""}`,
        weight: w,
        italic: effectiveItalicOn,
        cutFont: undefined,
        active: Math.abs(weight - w) < 15,
      }));
    }
    if (font.weights.length > 1) {
      const unique = Array.from(new Set(font.weights)).sort((a, b) => a - b);
      return unique.map((w) => ({
        key: `w:${w}`,
        label: `${w} · ${weightName(w)}${effectiveItalicOn ? " Italic" : ""}`,
        weight: w,
        italic: effectiveItalicOn,
        cutFont: undefined,
        active: weight === w,
      }));
    }
    return [];
  })();
  const hasWeightPreview = weightPreviewRows.length > 1;
  const hasTypographyControls = true;

  function handleCopyCss() {
    if (!font) return;
    const css = formatInspectorCss({
      family: font.family,
      category: font.category,
      weight: font.variable ? (axisStyle.fontWeight ?? weight) : weight,
      fontStyle: resolvedFontStyle,
      fontStretch: font.variable ? axisStyle.fontStretch : undefined,
      fontVariationSettings: font.variable
        ? axisStyle.fontVariationSettings
        : italicCss.fontVariationSettings,
      fontOpticalSizing: font.variable ? axisStyle.fontOpticalSizing : undefined,
      fontFeatureSettings: featureCss.fontFeatureSettings,
    });
    void copyText(css).then(
      () => toast.success("CSS copied", { id: "fm-copy-css" }),
      () => toast.error("Clipboard blocked — copy from Export CSS", { id: "fm-copy-css" }),
    );
  }

  function handleResetPreview() {
    if (!font) return;
    for (const axis of axes) {
      setPreviewAxis(font.id, axis.tag, defaultAxesMap[axis.tag] ?? axis.def);
    }
    if (axes.length === 0 && font.weights.length > 1) {
      setPreviewAxis(font.id, "wght", defaultWeightForFont(font));
    }
    for (const tag of Object.keys(features)) {
      setFeaturePref(font.id, tag, DEFAULT_ON.has(tag));
    }
    setFeatures({});
    setCustomSample("");
    if (previewMode === "custom") setPreviewMode("sample");
  }

  return (
    <>
      <button
        type="button"
        className="absolute inset-0 z-20 bg-background/60 md:hidden"
        aria-label="Close inspector"
        onClick={() => setInspectorOpen(false)}
      />
      <aside className="fm-inspector fixed inset-y-0 right-0 z-30 flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden border-l border-border bg-card shadow-border md:static md:inset-auto md:z-auto md:w-inspector md:shrink-0">
        {/* Zone 1: Sticky Header + Single Unified Live Preview */}
        <div className="shrink-0 border-b border-border bg-card">
          <div className="fm-inspector-head flex items-start justify-between gap-2 pb-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2
                  className="font-heading min-w-0 max-w-full overflow-hidden text-lg leading-snug break-words text-foreground"
                  style={{ overflowWrap: "anywhere" }}
                >
                  {displayName}
                </h2>
                {font.variable ? (
                  <Badge variant="outline" className="shrink-0 text-[10px]">
                    VF
                  </Badge>
                ) : null}
                {isSettled ? (
                  <Badge
                    variant="outline"
                    data-testid="inspector-settled-badge"
                    className="shrink-0 border-muted-foreground/40 px-1.5 text-[10px] text-muted-foreground"
                    title={
                      softRetryUsed
                        ? "Settled after AddFontResourceExW returned 0 — Retry already used this process"
                        : "On disk · Windows AddFontResourceExW returned 0 (not Activated)"
                    }
                  >
                    Settled
                  </Badge>
                ) : null}
                {italicOnly ? (
                  <Badge variant="outline" className="shrink-0 text-[10px]">
                    Italic
                  </Badge>
                ) : null}
                {(() => {
                  const ck = colorKindOf(font);
                  const emoji =
                    isEmojiFamily(font.family) ||
                    font.script === "emoji" ||
                    (font.tags ?? []).includes("emoji");
                  const sk = scriptKindOf(font);
                  const sc = scriptBadgeCode(sk);
                  return (
                    <>
                      {ck !== "none" && emoji ? (
                        <Badge
                          variant="outline"
                          className="shrink-0 border-amber-500/40 px-1.5 text-[10px] text-amber-600 dark:text-amber-400"
                          title={colorKindLabel(ck)}
                        >
                          Color Emoji
                        </Badge>
                      ) : ck !== "none" ? (
                        <Badge
                          variant="outline"
                          className="shrink-0 border-amber-500/40 px-1.5 text-[10px] text-amber-600 dark:text-amber-400"
                          title={colorKindLabel(ck)}
                        >
                          Color
                        </Badge>
                      ) : emoji ? (
                        <Badge variant="outline" className="shrink-0 px-1.5 text-[10px] text-muted-foreground">
                          Emoji
                        </Badge>
                      ) : null}
                      {font.category === "icons" && !emoji ? (
                        <Badge variant="outline" className="shrink-0 px-1.5 text-[10px] text-muted-foreground">
                          Icons
                        </Badge>
                      ) : null}
                      {sc && sc !== "Emoji" && sc !== "★" ? (
                        <Badge
                          variant="outline"
                          className="shrink-0 px-1.5 text-[10px] text-muted-foreground"
                          title={`Primary script: ${sk}`}
                        >
                          {sc}
                        </Badge>
                      ) : null}
                    </>
                  );
                })()}
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                <span>{sourceLabel}</span>
                <span>·</span>
                <span>{weightSummary}</span>
                {scriptLang(font) ? (
                  <>
                    <span>·</span>
                    <span>{scriptLang(font)}</span>
                  </>
                ) : null}
                <span>·</span>
                <span>{LICENSE_LABEL[fontLicense(font)]}</span>
              </p>
            </div>
            <Button
              size="icon-sm"
              variant="ghost"
              className="shrink-0"
              aria-label="Close inspector"
              onClick={() => setInspectorOpen(false)}
            >
              <X />
            </Button>
          </div>

          <div className="px-[var(--fm-inspector-pad)] pb-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div
                className="flex min-w-0 items-center gap-0.5 rounded-md bg-secondary p-0.5"
                role="tablist"
                aria-label="Inspector preview specimen"
              >
                {(
                  [
                    { id: "sample" as const, label: "Sample" },
                    ...(hasWeightPreview ? [{ id: "weights" as const, label: "Weights" }] : []),
                    { id: "opentype" as const, label: "OpenType" },
                    { id: "custom" as const, label: "Custom" },
                  ]
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    role="tab"
                    aria-selected={previewMode === mode.id}
                    data-testid={`inspector-preview-mode-${mode.id}`}
                    onClick={() => setPreviewMode(mode.id)}
                    className={cn(
                      "h-6 rounded px-1.5 text-[10px] font-medium transition-colors",
                      previewMode === mode.id
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-0">
                {previewDirty ? (
                  <HelpTip label="Reset preview overrides">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="size-6"
                      aria-label="Reset preview overrides"
                      onClick={handleResetPreview}
                    >
                      <RotateCcw className="size-3.5" />
                    </Button>
                  </HelpTip>
                ) : null}
                <HelpTip label="Copy CSS rules">
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="size-6"
                    aria-label="Copy CSS"
                    onClick={handleCopyCss}
                  >
                    <Copy className="size-3.5" />
                  </Button>
                </HelpTip>
                {font.source === "google" ? (
                  <HelpTip label="Copy Google Fonts <link>">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="size-6"
                      aria-label="Copy Google Fonts link"
                      data-testid="inspector-copy-google-link"
                      onClick={() => {
                        const tag = exportLinkTag([font]);
                        void copyText(tag).then(
                          () => toast.success("Google Fonts <link> copied", { id: "fm-copy-glink" }),
                          () => toast.error("Clipboard blocked", { id: "fm-copy-glink" }),
                        );
                      }}
                    >
                      <Globe className="size-3.5" />
                    </Button>
                  </HelpTip>
                ) : null}
                <HelpTip label="Compare in Playground">
                  <Link
                    to="/playground"
                    aria-label="Compare in Playground"
                    data-testid="inspector-compare-playground"
                    onClick={() => sendFontsToPlayground({ leftId: font.id })}
                    className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground no-underline hover:bg-accent hover:text-foreground"
                  >
                    <SplitSquareHorizontal className="size-3.5" />
                  </Link>
                </HelpTip>
                <HelpTip label="Open full glyph map">
                  <Link
                    to="/glyphs"
                    aria-label="Full glyph map"
                    className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground no-underline hover:bg-accent hover:text-foreground"
                  >
                    <Grid3x3 className="size-3.5" />
                  </Link>
                </HelpTip>
              </div>
            </div>

            {previewMode === "weights" && hasWeightPreview ? (
              <div
                data-testid="inspector-weights-preview"
                className={cn(
                  "fm-spec mt-2 max-h-48 min-w-0 max-w-full space-y-2 overflow-x-hidden overflow-y-auto rounded-lg px-3.5 py-2.5",
                  PREVIEW_THEME_CLASS[preview.theme],
                )}
              >
                {weightPreviewRows.map((row) => {
                  const rowFont = row.cutFont ?? font;
                  const rowStack = cssFamilyStack(rowFont);
                  const rowVarStyle = font.variable
                    ? variationStyle({ ...liveAxes, wght: row.weight }, axes)
                    : undefined;
                  const rowSize = Math.max(15, Math.min(26, Math.round(previewFontSize * 0.78)));
                  const rowText = previewSample(rowFont, preview.sampleText);
                  return (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() => {
                        if (row.cutFont) {
                          if (row.cutFont.id !== font.id) selectFont(row.cutFont.id);
                          return;
                        }
                        setPreviewAxis(font.id, "wght", row.weight);
                        void loadFontWeight(font, row.weight, row.italic);
                      }}
                      className={cn(
                        "block w-full rounded px-2 py-1 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/5",
                        row.active && "ring-1 ring-primary/50 bg-black/5 dark:bg-white/5",
                      )}
                    >
                      <div className="font-mono text-[10px] leading-none opacity-65">
                        {row.label}
                      </div>
                      <p
                        className="mt-1 truncate leading-snug"
                        dir={scriptDir(rowFont)}
                        lang={scriptLang(rowFont)}
                        style={{
                          fontFamily: rowStack,
                          fontSize: `${rowSize}px`,
                          letterSpacing: `${preview.letterSpacing}em`,
                          ...featureCss,
                          fontWeight: font.variable ? (rowVarStyle?.fontWeight ?? row.weight) : row.weight,
                          fontStyle: row.italic ? "italic" : "normal",
                          fontStretch: font.variable ? rowVarStyle?.fontStretch : undefined,
                          fontVariationSettings: font.variable
                            ? rowVarStyle?.fontVariationSettings
                            : undefined,
                          fontOpticalSizing: font.variable
                            ? rowVarStyle?.fontOpticalSizing
                            : undefined,
                        }}
                      >
                        {rowText}
                      </p>
                    </button>
                  );
                })}
              </div>
            ) : previewMode === "custom" ? (
              <Input
                value={customSample}
                onChange={(e) => setCustomSample(e.target.value)}
                placeholder={previewSample(font, preview.sampleText)}
                aria-label="Custom preview text"
                className="mt-2 h-8 text-xs"
              />
            ) : null}

            {previewMode === "weights" && hasWeightPreview ? null : skiaPaths.length > 0 && !specimenLines && colorKindOf(font) === "none" && !canvasColorFallback ? (
              <div
                className={cn(
                  "fm-spec mt-2 max-h-40 min-w-0 max-w-full overflow-x-hidden overflow-y-auto rounded-lg px-3.5 py-3",
                  PREVIEW_THEME_CLASS[preview.theme],
                )}
                data-testid="inspector-skia-preview"
              >
                <SkiaFontCanvas
                  slot="inspector-main"
                  fontPaths={skiaPaths}
                  text={previewText}
                  fontSize={previewFontSize}
                  minHeight={52}
                  maxHeight={148}
                  themeKey={preview.theme}
                  features={skiaFeatures}
                  variations={font.variable ? liveAxes : undefined}
                  weight={font.variable ? (axisStyle.fontWeight ?? weight) : weight}
                  italic={effectiveItalicOn}
                  align={previewMode === "opentype" ? "left" : preview.align}
                  lineHeight={preview.lineHeight}
                  letterSpacing={preview.letterSpacing}
                  onColorFallback={() => setCanvasColorFallback(true)}
                />
              </div>
            ) : (
              <p
                data-testid="inspector-skia-preview"
                className={cn(
                  "fm-spec mt-2 max-h-40 min-w-0 max-w-full overflow-x-hidden overflow-y-auto break-words rounded-lg px-3.5 py-3 text-xl leading-snug",
                  PREVIEW_THEME_CLASS[preview.theme],
                  effectiveItalicOn && hasRealItalic(font) ? "fm-spec-italic" : "fm-spec-roman",
                  font.variable ? "fm-spec-variable" : "fm-spec-static",
                  effectiveItalicOn && hasRealItalic(font) ? "fm-spec-real" : null,
                  previewMode !== "opentype" && preview.align === "center" && "text-center",
                  previewMode !== "opentype" && preview.align === "right" && "text-right",
                )}
                dir={previewMode === "opentype" ? "ltr" : scriptDir(font)}
                lang={previewMode === "opentype" ? "en" : scriptLang(font)}
                style={{
                  fontFamily: stack,
                  fontSize: `${previewFontSize}px`,
                  lineHeight: preview.lineHeight,
                  letterSpacing: `${preview.letterSpacing}em`,
                  ...featureCss,
                  fontWeight: font.variable ? (axisStyle.fontWeight ?? weight) : weight,
                  fontStyle: resolvedFontStyle,
                  fontStretch: font.variable ? axisStyle.fontStretch : undefined,
                  // Variable: always variationStyle FVS (opsz + custom). italicPreviewStyle
                  // must not win — its old full-tuple FVS clobbered opsz and put wght in FVS.
                  fontVariationSettings: font.variable
                    ? axisStyle.fontVariationSettings
                    : italicCss.fontVariationSettings,
                  fontOpticalSizing: font.variable ? axisStyle.fontOpticalSizing : undefined,
                  fontSynthesis: italicCss.fontSynthesis ?? synthesisForFont(font, {
                    italicOn: effectiveItalicOn,
                    weight: font.variable ? (axisStyle.fontWeight ?? weight) : weight,
                    smcp: Boolean(features.smcp),
                  }),
                  ...(colorKindOf(font) !== "none"
                    ? {
                        fontPalette: "normal",
                        ...(/emoji/i.test(font.family) || font.script === "emoji"
                          ? { fontVariantEmoji: "emoji" as const }
                          : {}),
                      }
                    : /emoji/i.test(font.family) || font.script === "emoji"
                      ? { fontVariantEmoji: "text" as const }
                      : {}),
                }}
              >
                {specimenLines ? <ArabicPreviewText lines={specimenLines} /> : previewText}
              </p>
            )}
          </div>
        </div>

        {/* Zones 2-5: Scrollable Inspector Controls */}
        <ScrollArea
          className="min-h-0 flex-1"
          viewportClassName="[&>div]:!block [&>div]:min-w-0 [&>div]:max-w-full"
        >
          <div className="fm-inspector-body min-w-0 max-w-full space-y-5 overflow-x-hidden py-4 pb-10">
            {/* Zone 2: Primary Action Bar */}
            <div className="flex flex-wrap gap-2">
              {font.source === "system" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs text-muted-foreground">
                    System font — already installed in Windows. Read-only here.
                  </p>
                  <HelpTip label="Open C:\\Windows\\Fonts">
                    <Button size="sm" variant="ghost" onClick={() => void openSystemFontsFolder()}>
                      <FolderOpen />
                      Folder
                    </Button>
                  </HelpTip>
                </div>
              ) : (
                <>
                  <HelpTip
                    label={
                      isOn
                        ? "Deactivate: unload from Word/Adobe. Files stay on disk."
                        : isSettled
                          ? hardSettled || softRetryUsed
                            ? "On disk · Windows AddFontResourceExW returned 0 (not Activated)."
                            : "On disk · Windows AddFontResourceExW returned 0. Click to retry Add once this session."
                          : "Activate: register so other apps can use it immediately."
                    }
                  >
                    <Button
                      size="sm"
                      data-testid="inspector-activate-btn"
                      variant={isOn ? "default" : "outline"}
                      disabled={isSettled && (hardSettled || softRetryUsed)}
                      onClick={() => toggleActivated(font.id)}
                    >
                      <Power />
                      {isOn
                        ? "Deactivate"
                        : isSettled
                          ? hardSettled || softRetryUsed
                            ? "Settled (Add=0)"
                            : "Retry Add"
                          : "Activate"}
                    </Button>
                  </HelpTip>
                  <HelpTip label={isFav ? "Remove from favorites" : "Keep this face in Favorites"}>
                    <Button
                      size="sm"
                      variant={isFav ? "secondary" : "ghost"}
                      onClick={() => toggleFavorite(font.id)}
                    >
                      <Heart className={isFav ? "fill-current" : undefined} />
                      Favorite
                    </Button>
                  </HelpTip>
                  {!isWatched ? (
                    <HelpTip
                      label={
                        font.source === "google"
                          ? "Open Documents / Fonths / Providers / Google"
                          : "Open Documents / Fonths / Uploads"
                      }
                    >
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void openActivatedFolder(font.source === "google" ? "google" : "uploads")}
                      >
                        <FolderOpen />
                        Folder
                      </Button>
                    </HelpTip>
                  ) : null}
                  {font.source === "local" && isWatched ? (
                    <HelpTip label="Hide from Fonths without deleting the original file in your watched folder.">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label="Hide from library"
                        onClick={() => setConfirmDelete("watched")}
                      >
                        <EyeOff />
                        Hide
                      </Button>
                    </HelpTip>
                  ) : null}
                  {font.source === "local" && !isWatched ? (
                    <HelpTip label="Move the uploaded file to the Recycle Bin (library + Documents). Deactivate only unloads it from other apps.">
                      <Button
                        size="sm"
                        variant="destructive"
                        aria-label="Delete font"
                        onClick={() => setConfirmDelete("local")}
                      >
                        <Trash2 />
                        Delete
                      </Button>
                    </HelpTip>
                  ) : null}
                  {font.source === "google" && isDesktopShellSync() && !diskHasFamily && !isOn ? (
                    <HelpTip label="Download full font files to Documents for offline inspection and Glyphs without activating in Windows.">
                      <Button
                        size="sm"
                        variant="outline"
                        data-testid="inspector-download-only-btn"
                        onClick={() => void downloadGoogleFamilyOnly(font.family)}
                      >
                        <Download />
                        Download
                      </Button>
                    </HelpTip>
                  ) : null}
                  {font.source === "google" ? (
                    <HelpTip label="Open specimen page on fonts.google.com">
                      <Button
                        size="sm"
                        variant="ghost"
                        data-testid="inspector-google-specimen-link"
                        onClick={() => void openTrustedFontSearch("google", font.family)}
                      >
                        <ExternalLink />
                        Google Fonts
                      </Button>
                    </HelpTip>
                  ) : null}
                  {font.source === "google" && (diskHasFamily || isOn) ? (
                    <HelpTip label="Remove downloaded files from Documents / Fonths / Providers / Google. The family stays in Google Fonts.">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmDelete("google")}
                      >
                        <Trash2 />
                        Delete files
                      </Button>
                    </HelpTip>
                  ) : null}
                </>
              )}
            </div>

            {/* Zone 3: Adaptive Typography & OpenType */}
            {hasTypographyControls ? (
              <div className="space-y-4">
                {axes.length ? (
                  <section className="space-y-2">
                    <Label>Variable axes</Label>
                    {font.varStorage ? (
                      <p className="text-xs text-muted-foreground">{font.varStorage}</p>
                    ) : null}
                    <AxisSliders
                      axes={axes}
                      values={liveAxes}
                      instances={instances}
                      italicTestId={italAxis ? "inspector-italic-switch" : undefined}
                      onChange={(tag, value) => {
                        setPreviewAxis(font.id, tag, value);
                        if (tag === "wght") {
                          void loadFontWeight(font, Math.round(value), effectiveItalicOn);
                        }
                        if (tag === "ital") setItalicOn(value >= 0.5);
                        if (tag === "slnt") setItalicOn(Math.abs(value) >= 0.05);
                      }}
                    />
                  </section>
                ) : isCatalogVfOnly ? (
                  <section className="space-y-2" data-testid="inspector-catalog-vf-section">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label>Weight &amp; axes</Label>
                      <span
                        className="text-[11px] text-muted-foreground"
                        data-testid="inspector-catalog-vf-hint"
                      >
                        Variable on Google · Activate or Download for full axes
                      </span>
                    </div>
                    {previewWght ? (
                      <AxisSliders
                        axes={[previewWght]}
                        values={{ wght: weight }}
                        onChange={(tag, value) => {
                          setPreviewAxis(font.id, tag, value);
                          if (tag === "wght") {
                            void loadFontWeight(font, Math.round(value), effectiveItalicOn);
                          }
                        }}
                      />
                    ) : null}
                    {font.weights.length > 1 ? (
                      <div className="flex flex-wrap gap-1">
                        {font.weights.map((w) => (
                          <button
                            key={w}
                            type="button"
                            title={`${weightName(w)} (${w})`}
                            onClick={() => {
                              setPreviewAxis(font.id, "wght", w);
                              void loadFontWeight(font, w, effectiveItalicOn);
                            }}
                            className={cn(
                              "h-7 min-w-9 rounded-md px-2 font-mono text-xs tabular-nums",
                              Math.abs(weight - w) < 15
                                ? "bg-primary text-primary-foreground"
                                : "bg-secondary text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {w}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : font.weights.length > 1 ? (
                  <section className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label>Weight &amp; axes</Label>
                      <span className="text-[11px] text-muted-foreground">Static · no variable axes</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {font.weights.map((w) => (
                        <button
                          key={w}
                          type="button"
                          title={`${weightName(w)} (${w})`}
                          onClick={() => {
                            setPreviewAxis(font.id, "wght", w);
                            void loadFontWeight(font, w, effectiveItalicOn);
                          }}
                          className={cn(
                            "h-8 min-w-10 rounded-md px-2 font-mono text-xs tabular-nums",
                            weight === w ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {w}
                        </button>
                      ))}
                    </div>
                  </section>
                ) : siblingCuts.length > 1 ? (
                  <section className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label>Weight &amp; axes</Label>
                      <span className="text-[11px] text-muted-foreground">
                        {siblingCuts.length} static cuts · no variable axes
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {siblingCuts.map((sib) => {
                        const sw = sib.weights[0] ?? 400;
                        const active = sib.id === font.id;
                        return (
                          <button
                            key={sib.id}
                            type="button"
                            title={fontDisplayName(sib)}
                            onClick={() => {
                              if (!active) selectFont(sib.id);
                            }}
                            className={cn(
                              "h-8 min-w-10 rounded-md px-2 font-mono text-xs tabular-nums",
                              active
                                ? "bg-primary text-primary-foreground"
                                : "bg-secondary text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {sw}
                            {sib.italic ? "i" : ""}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ) : (
                  <section className="space-y-1.5" data-testid="inspector-static-weight-info">
                    <div className="flex items-center justify-between gap-2">
                      <Label>Weight &amp; axes</Label>
                      <span className="text-[11px] text-muted-foreground">Static · no variable axes</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 rounded-md bg-secondary/70 px-3 py-2 text-xs">
                      <Badge variant="outline" className="font-mono tabular-nums">
                        {staticPrimaryWeight} · {weightName(staticPrimaryWeight)}
                        {font.italic ? " Italic" : ""}
                      </Badge>
                      <span className="text-muted-foreground">Single static weight</span>
                    </div>
                  </section>
                )}

                {showStandaloneItalic ? (
                  <label className="flex h-10 items-center justify-between rounded-md bg-secondary px-3 text-sm">
                    <span>{obliqueFallback ? "Italic (oblique preview)" : "Italic"}</span>
                    <Switch
                      data-testid="inspector-italic-switch"
                      checked={effectiveItalicOn}
                      disabled={!canItalic}
                      title={
                        obliqueFallback
                          ? "Synthetic oblique preview via Fontations + HarfRust (no italic font file)"
                          : "Toggle italic"
                      }
                      onCheckedChange={(on) => {
                        if (!canItalic) return;
                        setItalicOn(on);
                        if (on) void loadItalicFace(font);
                      }}
                    />
                  </label>
                ) : null}

                {!otParsed ? (
                  <p className="text-xs text-muted-foreground">Reading OpenType features…</p>
                ) : otToggleTags.length > 0 ? (
                  <section className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label>OpenType features</Label>
                      {previewMode !== "opentype" ? (
                        <button
                          type="button"
                          onClick={() => setPreviewMode("opentype")}
                          className="text-xs text-muted-foreground hover:text-foreground hover:underline"
                        >
                          Test fi fl 1/2
                        </button>
                      ) : (
                        <span className="text-[11px] text-primary">Showing in preview</span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {otToggleTags.map((tag) => (
                        <label
                          key={tag}
                          className="flex h-9 min-w-0 items-center justify-between gap-2 rounded-md bg-secondary px-2.5 text-xs"
                        >
                          <span className="truncate" title={tag}>
                            {labelForFeature(tag)}
                          </span>
                          <Switch
                            checked={features[tag] ?? DEFAULT_ON.has(tag)}
                            onCheckedChange={(checked) => {
                              setFeatures((prev) => ({ ...prev, [tag]: checked }));
                              setFeaturePref(font.id, tag, checked);
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </section>
                ) : null}

                {colorKindOf(font) !== "none" ? (
                  <section className="space-y-1.5 rounded-md bg-secondary/60 px-3 py-2.5">
                    <Label className="text-xs">Color font · {colorKindLabel(colorKindOf(font))}</Label>
                    <p className="text-xs text-muted-foreground">{windowsColorNote(colorKindOf(font), font.source, font.family)}</p>
                  </section>
                ) : null}
              </div>
            ) : null}

            <Separator />

            {/* Zone 4: Organization & Compact License */}
            <div className="space-y-4">
              <section className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>Collections</Label>
                  <span className="text-[11px] text-muted-foreground">Virtual groups</span>
                </div>
                {virtualCollections.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Create virtual groups from Collections in the sidebar.</p>
                ) : (
                  <div className="space-y-1">
                    {virtualCollections.map(({ folder, depth }) => (
                      <label
                        key={folder.id}
                        className="flex h-9 min-w-0 items-center justify-between gap-2 rounded-md px-2 text-sm hover:bg-accent"
                        style={{ paddingLeft: 8 + depth * 12 }}
                      >
                        <span className="truncate">{folder.name}</span>
                        <Switch
                          checked={folder.fontIds.includes(font.id)}
                          onCheckedChange={() => toggleInCollection(folder.id, font.id)}
                        />
                      </label>
                    ))}
                  </div>
                )}
              </section>

              {isWatched || watchedMemberships.length > 0 ? (
                <section className="space-y-1.5 rounded-md border border-border/70 bg-secondary/50 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs">Watched folder (on disk)</Label>
                    {font.originPath ? (
                      <button
                        type="button"
                        onClick={() => {
                          void copyText(font.originPath!).then(
                            () => toast.success("Path copied"),
                            () => undefined,
                          );
                        }}
                        className="text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                      >
                        Copy path
                      </button>
                    ) : null}
                  </div>
                  {watchedMemberships.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {watchedMemberships.map(({ folder }) => (
                        <Badge key={folder.id} variant="outline" className="text-[11px]">
                          {folder.name}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                  {font.originPath ? (
                    <p className="truncate font-mono text-[11px] text-muted-foreground" title={font.originPath}>
                      {font.originPath}
                    </p>
                  ) : null}
                </section>
              ) : null}

              <section className="space-y-2">
                <Label>Tags</Label>
                <div className="flex flex-wrap gap-1">
                  {tags.map((tag) => {
                    const tagToken = /\s/.test(tag) ? `tag:"${tag}"` : `tag:${tag}`;
                    const active = queryHasToken(query, tagToken);
                    const isCustom = (customTags[font.id] ?? []).some((t) => t.toLowerCase() === tag.toLowerCase());
                    return (
                      <Badge key={tag} variant={active ? "on" : "outline"} className="gap-1">
                        <button
                          type="button"
                          onClick={() => setQuery(toggleSearchToken(query, tagToken))}
                          title={`Filter by ${tagToken}`}
                          className="cursor-pointer hover:underline"
                        >
                          {tag}
                        </button>
                        {isCustom ? (
                          <button
                            type="button"
                            aria-label={`Remove ${tag}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeTag(font.id, tag);
                            }}
                          >
                            <X className="size-3" />
                          </button>
                        ) : null}
                      </Badge>
                    );
                  })}
                </div>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addTag(font.id, tagDraft);
                    setTagDraft("");
                  }}
                >
                  <Input
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    placeholder="Add tags (comma-separated)"
                    className="h-8 text-xs"
                  />
                  <Button type="submit" size="sm" variant="secondary" disabled={!tagDraft.trim()}>
                    Add
                  </Button>
                </form>
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>License</Label>
                  <LicenseBadge license={fontLicense(font)} licenseName={font.licenseName} />
                </div>
                {font.source === "local" ? (
                  <>
                    <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Font license">
                      {LICENSE_OPTIONS.map((id) => (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={fontLicense(font) === id}
                          onClick={() => setLicense(font.id, id)}
                          className={cn(
                            "h-7 rounded-md border px-2.5 text-xs font-medium transition-colors duration-150",
                            fontLicense(font) === id
                              ? "border-ring bg-accent text-foreground"
                              : "border-border bg-secondary text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {LICENSE_LABEL[id]}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs leading-snug text-muted-foreground">
                      {font.licenseName || LICENSE_HINT[fontLicense(font)]}
                    </p>
                  </>
                ) : (
                  <p className="text-xs leading-snug text-muted-foreground">
                    {font.licenseName || LICENSE_HINT[fontLicense(font)]}
                  </p>
                )}
              </section>

              {rawFont && rawFont.source === "local" ? (
                <section
                  className="space-y-2 rounded-md border border-border/70 bg-secondary/40 px-3 py-2.5"
                  data-testid="inspector-metadata-lookup"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <Label className="text-xs">Metadata lookup &amp; notes</Label>
                      <HelpTip label={METADATA_LOOKUP_GUIDE_TIP} side="left" wide>
                        <button
                          type="button"
                          className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                          aria-label="About non-destructive metadata lookup and untrusted sources"
                        >
                          <CircleHelp className="size-3.5" />
                        </button>
                      </HelpTip>
                    </div>
                    {hasVisibleCorrection(correction) ? (
                      <div className="flex items-center gap-1">
                        <Badge variant={useCorrectedMetadata ? "on" : "outline"} className="text-[10px]">
                          {correction?.source === "google-catalog"
                            ? "Google match"
                            : correction?.source === "curated-catalog"
                              ? "Curated catalog"
                              : correction?.source === "trusted-web"
                                ? "Trusted web"
                                : correction?.source === "manual"
                                  ? "Manual override"
                                  : "Auto-corrected"}
                        </Badge>
                        <button
                          type="button"
                          data-testid="inspector-toggle-corrected-btn"
                          onClick={() => setUseCorrectedMetadata(!useCorrectedMetadata)}
                          title="Toggle between corrected and 100% original parsed metadata"
                          className={cn(
                            "rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                            useCorrectedMetadata
                              ? "border-primary/40 bg-primary/10 text-primary hover:bg-primary/20"
                              : "border-border bg-background/70 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {useCorrectedMetadata ? "Corrected" : "Original"}
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-7 px-2.5 text-xs"
                      data-testid="inspector-lookup-metadata-btn"
                      onClick={() => {
                        const res = lookupFontMetadataOne(rawFont.id);
                        if (res.changed) {
                          toast.success(`Updated ${displayName}`, {
                            description:
                              res.reason ||
                              "Applied non-destructive metadata correction. Original metadata kept.",
                          });
                        } else {
                          toast.message(`No offline changes needed for ${displayName}`);
                        }
                      }}
                    >
                      <FileSearch className="size-3" />
                      Lookup metadata
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      disabled={webBusy}
                      data-testid="inspector-web-lookup-btn"
                      onClick={() => {
                        setWebBusy(true);
                        void lookupWebMetadataForIds([rawFont.id])
                          .then((res) => {
                            if (res.corrected > 0) {
                              toast.success(`Verified ${displayName} online`, {
                                description: "Applied non-destructive trusted web metadata. Original metadata kept.",
                              });
                            } else {
                              toast.message(`No verified live web match for ${displayName}`, {
                                description: "Use the trusted source links below to inspect foundry & license directly.",
                              });
                            }
                          })
                          .finally(() => setWebBusy(false));
                      }}
                    >
                      <Globe className="size-3" />
                      {webBusy ? "Checking…" : "Check live web"}
                    </Button>
                    {hasFieldCorrection(correction, rawFont) || correction?.untrustedSource ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        data-testid="inspector-reset-metadata-btn"
                        onClick={() => {
                          resetMetadataCorrections([rawFont.id]);
                          toast.success(
                            correction?.note
                              ? `Restored original metadata for ${displayName} (personal note kept)`
                              : `Restored original metadata for ${displayName}`,
                          );
                        }}
                      >
                        <RotateCcw className="size-3" />
                        Reset to original
                      </Button>
                    ) : null}
                  </div>

                  <div className="space-y-1 pt-0.5">
                    <span className="text-[10px] font-medium text-muted-foreground">
                      Verify on trusted web sources
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {TRUSTED_WEB_PROVIDERS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void openTrustedFontSearch(p.id, rawFont.family)}
                          className="inline-flex h-6 items-center gap-1 rounded border border-border/80 bg-background/60 px-2 text-[10px] text-muted-foreground transition-colors hover:border-border hover:text-foreground"
                        >
                          <span>{p.label}</span>
                          <ExternalLink className="size-2.5 opacity-70" />
                        </button>
                      ))}
                    </div>
                  </div>

                  {correction?.reason ? (
                    <p className="text-[11px] leading-snug text-muted-foreground">{correction.reason}</p>
                  ) : null}

                  {(() => {
                    const diffRows = computeMetadataDiff(rawFont, correction);
                    if (!diffRows.length) return null;
                    return (
                      <div
                        className="space-y-1 rounded border border-border/60 bg-background/50 px-2 py-1.5"
                        data-testid="inspector-metadata-diff"
                      >
                        <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          Original → Corrected
                        </p>
                        {diffRows.map((row) => (
                          <div
                            key={row.field}
                            className="flex flex-wrap items-center gap-1.5 text-[11px]"
                          >
                            <span className="w-12 shrink-0 text-muted-foreground">{row.label}</span>
                            {row.field === "tags" ? (
                              <div className="flex flex-wrap items-center gap-1">
                                {(row.addedTags ?? []).map((t) => (
                                  <span
                                    key={`+${t}`}
                                    className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300"
                                  >
                                    +{t}
                                  </span>
                                ))}
                                {(row.removedTags ?? []).map((t) => (
                                  <span
                                    key={`-${t}`}
                                    className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground line-through"
                                  >
                                    -{t}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-muted-foreground">{row.before}</span>
                                <span className="text-muted-foreground/70">→</span>
                                <span className="font-medium text-foreground">{row.after}</span>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  {correction?.untrustedSource ? (
                    <p className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] leading-snug text-amber-700 dark:text-amber-300">
                      Source warning: {correction.untrustedSource} packs often ship dummy PANOSE or
                      personal-use licenses — avoid relying on embedded file metadata without checking.
                    </p>
                  ) : null}

                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Style category (non-destructive)
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {CATEGORY_ORDER.map((cat) => {
                        const currentCat = useCorrectedMetadata
                          ? (correction?.category ?? rawFont.category)
                          : rawFont.category;
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() =>
                              setMetadataCorrection(rawFont.id, {
                                category: cat === rawFont.category ? undefined : cat,
                                source: "manual",
                              })
                            }
                            className={cn(
                              "h-6 rounded border px-2 text-[11px] transition-colors",
                              currentCat === cat
                                ? "border-ring bg-accent font-medium text-foreground"
                                : "border-border bg-background/60 text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {CATEGORY_LABEL[cat]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <form
                    className="flex gap-1.5 pt-0.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setMetadataCorrection(rawFont.id, { note: noteDraft, source: "manual" });
                      toast.success("Note saved");
                    }}
                  >
                    <Input
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onBlur={() => {
                        if ((correction?.note ?? "") !== noteDraft.trim()) {
                          setMetadataCorrection(rawFont.id, { note: noteDraft, source: "manual" });
                        }
                      }}
                      data-testid="inspector-metadata-note-input"
                      placeholder="Personal note (e.g. avoid re-download site, foundry)…"
                      className="h-7 text-xs"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="secondary"
                      className="h-7 px-2 text-xs"
                      disabled={(correction?.note ?? "") === noteDraft.trim()}
                    >
                      Save
                    </Button>
                  </form>
                </section>
              ) : null}
            </div>

            <Separator />

            {/* Zone 5: Collapsible Details & SuperSearch Metrics */}
            <section className="space-y-2">
              <button
                type="button"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left hover:text-foreground"
              >
                <span className="text-sm font-medium text-foreground">Details &amp; Metrics</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="truncate">{detailsSummaryBits.join(" · ")}</span>
                  <ChevronDown
                    className={cn(
                      "size-4 shrink-0 transition-transform duration-150",
                      detailsOpen && "rotate-180",
                    )}
                  />
                </span>
              </button>

              {detailsOpen ? (
                <div className="space-y-3 pt-1">
                  <div className="space-y-1.5">
                    <Label className="text-xs">SuperSearch</Label>
                    <p className="text-[11px] text-muted-foreground">
                      {font.metrics
                        ? searchMetrics.xh == null && searchMetrics.contrast == null
                          ? "Parsed by Fontations OS/2 + head. Tap a chip to filter."
                          : "From Fontations OS/2 + head. Tap a chip to filter."
                        : "xh/contrast parsed after download or file load. Tap a chip to filter."}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {searchChips.map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          disabled={!chip.token}
                          title={chip.title}
                          onClick={() => {
                            if (!chip.token) return;
                            setQuery(toggleSearchToken(query, chip.token));
                          }}
                          className="inline-flex h-6 items-center rounded-full bg-secondary px-2.5 text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-70"
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1 text-xs text-muted-foreground">
                    {!font.variable && font.fullName && font.fullName !== font.family ? (
                      <p className="break-words">Name · {font.fullName}</p>
                    ) : null}
                    <p className="break-words">Family · {font.family}</p>
                    {font.foundry ? <p className="break-words">Foundry · {font.foundry}</p> : null}
                    {font.designer && font.designer !== font.foundry ? (
                      <p className="break-words">Designer · {font.designer}</p>
                    ) : null}
                    {font.copyright ? (
                      <p className="line-clamp-2 break-words" title={font.copyright}>
                        Copyright · {font.copyright}
                      </p>
                    ) : null}
                    {font.originPath ? (
                      <p className="truncate" title={font.originPath}>
                        Path · {font.originPath}
                      </p>
                    ) : null}
                    {font.fileName ? <p className="break-words">File · {font.fileName}</p> : null}
                    {font.fileSize ? <p>Size · {formatBytes(font.fileSize)}</p> : null}
                    {font.glyphCount ? <p>Glyphs · {font.glyphCount}</p> : null}
                    {font.version ? <p className="break-words">Version · {font.version}</p> : null}
                    {font.checksum ? (
                      <p className="truncate font-mono">SHA · {font.checksum.slice(0, 16)}</p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </ScrollArea>
      </aside>

      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(next) => {
          if (!next) setConfirmDelete(null);
        }}
      >
        <DialogContent data-testid="inspector-delete-dialog">
          {(() => {
            const permanent = useFontStore.getState().desktopPrefs.deleteMode === "permanent";
            return (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {confirmDelete === "watched"
                      ? `Hide ${displayName} from library?`
                      : permanent
                        ? `Permanently delete ${displayName}?`
                        : confirmDelete === "local"
                          ? `Move ${displayName} to Recycle Bin?`
                          : `Move ${displayName} files to Recycle Bin?`}
                  </DialogTitle>
                  <DialogDescription>
                    {confirmDelete === "watched"
                      ? `"${displayName}" lives in a watched folder (${font.originPath}). Hiding it removes it from Fonths and skips it on watch scans — your original file on disk stays untouched.`
                      : permanent
                        ? confirmDelete === "local"
                          ? "Permanent Delete mode is active. This immediately removes the font file from your library and Documents / Fonths and cannot be undone."
                          : "Permanent Delete mode is active. Downloaded files in Documents / Fonths / Providers / Google will be permanently deleted (the Google Fonts catalog entry stays)."
                        : confirmDelete === "local"
                          ? "Recycle Bin mode is active. The font file in your library and Documents / Fonths will move to the Recycle Bin so you can restore it later."
                          : "Recycle Bin mode is active. Downloaded files in Documents / Fonths / Providers / Google will move to the Recycle Bin. The Google Fonts catalog entry stays."}
                  </DialogDescription>
                </DialogHeader>
                <div className="mt-5 flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="inspector-delete-cancel"
                    onClick={() => setConfirmDelete(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    data-testid="inspector-delete-confirm"
                    onClick={() => {
                      const mode = confirmDelete;
                      setConfirmDelete(null);
                      evictFamilyPreview(font.family);
                      if (mode === "watched") {
                        void ignoreWatchedFont(font.id);
                        setInspectorOpen(false);
                      } else if (mode === "local") {
                        void removeLocalFont(font.id);
                        setInspectorOpen(false);
                      } else if (mode === "google") {
                        void deleteFontFiles(font);
                      }
                    }}
                  >
                    {confirmDelete === "watched"
                      ? "Hide / Ignore"
                      : permanent
                        ? "Permanently Delete"
                        : "Move to Recycle Bin"}
                  </Button>
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
    </>
  );
}
