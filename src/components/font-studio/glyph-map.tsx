import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CircleHelp, Copy, Delete, Download, Italic, Plus, Power, Ruler, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { FontPicker } from "./font-picker";
import { HelpTip } from "./help-tip";
import { cssFamilyStack, loadFont, loadFontWeight, loadItalicFace } from "@/lib/fonts/loader";
import { copyText } from "@/lib/copy-text";
import { notifyIfUnusual, colorKindOf, shouldWarnColor } from "@/lib/fonts/color-font";
import { downloadGoogleFamilyOnly } from "@/lib/fonts/os-activate";
import { metricsFor } from "@/lib/fonts/metrics";
import { hasRealItalic } from "@/lib/fonts/axes";
import {
  filterCategoriesByScript,
  filterGlyphs,
  glyphDisplay,
  glyphLabel,
  glyphScripts,
  invisibleGlyphBadge,
  loadGlyphAtlas,
  peekGlyphAtlas,
  rawGlyphName,
  unicodeHex,
  type GlyphAtlas,
  type GlyphBlock,
  type GlyphEntry,
} from "@/lib/fonts/glyph-map";
import { findFont, useFontStore } from "@/lib/fonts/store";
import type { FontRecord } from "@/lib/fonts/types";
import { cn } from "@/lib/utils";

const CELL_SIZES = {
  s: 38,
  m: 48,
  l: 64,
} as const;
type CellSizeKey = keyof typeof CELL_SIZES;
type GlyphViewMode = "categories" | "blocks" | "all";
const GLYPH_GAP = 1;
const GLYPH_OVERSCAN_ROWS = 3;
const SECTION_HEADER_H = 34;
const SECTION_GAP = 14;

export function GlyphMap() {
  const localFonts = useFontStore((s) => s.localFonts);
  const googleFonts = useFontStore((s) => s.googleFonts);
  const systemFonts = useFontStore((s) => s.systemFonts);
  const activatedSet = useFontStore((s) => s.activatedSet);
  const diskFamilySet = useFontStore((s) => s.diskFamilySet);
  const storeSelectedId = useFontStore((s) => s.selectedId);
  const toggleActivated = useFontStore((s) => s.toggleActivated);

  const inspectable = useMemo(() => {
    const out: FontRecord[] = [
      ...localFonts,
      ...googleFonts.filter(
        (f) => activatedSet.has(f.id) || diskFamilySet.has(f.family.trim().toLowerCase()),
      ),
      ...systemFonts,
    ];
    out.sort((a, b) => {
      const ra = activatedSet.has(a.id) ? 0 : a.source === "local" ? 1 : a.source === "google" ? 2 : 3;
      const rb = activatedSet.has(b.id) ? 0 : b.source === "local" ? 1 : b.source === "google" ? 2 : 3;
      return ra - rb || a.family.localeCompare(b.family);
    });
    return out;
  }, [localFonts, googleFonts, systemFonts, activatedSet, diskFamilySet]);

  const [fontId, setFontId] = useState(() => {
    if (storeSelectedId && (storeSelectedId.startsWith("s:") || findFont(storeSelectedId, localFonts, googleFonts))) {
      return storeSelectedId;
    }
    return inspectable[0]?.id ?? "";
  });
  const [atlas, setAtlas] = useState<GlyphAtlas | null>(() => (fontId ? peekGlyphAtlas(fontId) : null));
  const [busy, setBusy] = useState(false);
  const [blockLabel, setBlockLabel] = useState("Basic Latin");
  const [selected, setSelected] = useState<GlyphEntry | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [copied, setCopied] = useState("");
  const [viewMode, setViewMode] = useState<GlyphViewMode>("categories");
  const [scriptFilter, setScriptFilter] = useState("all");
  const [pinnedCatId, setPinnedCatId] = useState<string | null>(null);
  const [cellSize, setCellSize] = useState<CellSizeKey>("m");
  const [showGuides, setShowGuides] = useState(true);
  const [previewWeight, setPreviewWeight] = useState<number>(400);
  const [previewItalic, setPreviewItalic] = useState(false);
  const [virt, setVirt] = useState({ scrollTop: 0, height: 420, cols: 8, rowHeight: 49 });
  const gridRef = useRef<HTMLDivElement>(null);
  const cellTarget = CELL_SIZES[cellSize];

  const requestedFont = useMemo(
    () => (storeSelectedId ? findFont(storeSelectedId, localFonts, googleFonts) : undefined),
    [storeSelectedId, localFonts, googleFonts],
  );
  const requestedMissingFromDisk = Boolean(
    requestedFont &&
      requestedFont.source === "google" &&
      !inspectable.some((f) => f.id === requestedFont.id),
  );

  const font = useMemo(
    () =>
      fontId.startsWith("s:")
        ? systemFonts.find((f) => f.id === fontId)
        : findFont(fontId, localFonts, googleFonts),
    [fontId, systemFonts, localFonts, googleFonts],
  );

  useEffect(() => {
    if (requestedFont && inspectable.some((f) => f.id === requestedFont.id) && requestedFont.id === storeSelectedId && fontId !== requestedFont.id) {
      setFontId(requestedFont.id);
    }
  }, [inspectable, requestedFont, storeSelectedId, fontId]);

  useEffect(() => {
    if (font) return;
    if (!inspectable.length) {
      if (fontId) setFontId("");
      return;
    }
    setFontId(inspectable[0]!.id);
  }, [font, inspectable, fontId]);

  const activeFontId = font?.id;
  const fontRef = useRef(font);
  fontRef.current = font;

  useEffect(() => {
    const cur = fontRef.current;
    if (!cur) {
      return;
    }
    setScriptFilter("all");
    setPinnedCatId(null);
    setPreviewWeight(cur.weights?.includes(400) ? 400 : (cur.weights?.[0] ?? 400));
    setPreviewItalic(false);
    if (cur.source !== "system") {
      void loadFont(cur);
    }
    const cached = peekGlyphAtlas(cur.id);
    if (cached) {
      setAtlas(cached);
      setBusy(false);
      setBlockLabel((label) => cached.blocks.some((b) => b.label === label) ? label : cached.blocks[0]?.label ?? "Basic Latin");
        setSelected((prev) => {
          if (prev && cached.glyphs.some((g) => g.cp === prev.cp)) return prev;
          return cached.categories[0]?.glyphs[0] ?? cached.blocks[0]?.glyphs[0] ?? cached.glyphs[0] ?? null;
        });
        return;
      }
      let cancelled = false;
      setBusy(true);
      void loadGlyphAtlas(cur)
        .then((next) => {
          if (cancelled) return;
          setAtlas(next);
          setBlockLabel((label) => next.blocks.some((b) => b.label === label) ? label : next.blocks[0]?.label ?? "Basic Latin");
          setSelected((prev) => {
            if (prev && next.glyphs.some((g) => g.cp === prev.cp)) return prev;
            return next.categories[0]?.glyphs[0] ?? next.blocks[0]?.glyphs[0] ?? next.glyphs[0] ?? null;
          });
          notifyIfUnusual(cur, "glyphs");
          if (!next.glyphs.length && shouldWarnColor(colorKindOf(cur))) {
            const isEmoji = /emoji/i.test(cur.family) || cur.script === "emoji";
            toast.message(`${cur.family} didn’t expose a cmap`, {
              description: isEmoji
                ? "COLRv1 / OpenType-SVG emoji often need the outline fallback. Activate so Documents has the outline sidecar, then open Glyphs again."
                : `Activate ${cur.family} so Fonths can read the local TTF/OTF glyph table from Documents, then open Glyphs again.`,
            });
          }
        })
        .catch(() => {
          if (!cancelled) setAtlas({ glyphs: [], byFont: [], blocks: [], categories: [], fromFile: false, faceName: "" });
        })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFontId]);

  const searchHits = useMemo(
    () => (deferredQuery.trim() && atlas ? filterGlyphs(atlas.glyphs, deferredQuery, viewMode === "all" ? "font" : "unicode") : null),
    [atlas, deferredQuery, viewMode],
  );
  const allCategories = useMemo(() => atlas?.categories ?? [], [atlas]);
  const availableScripts = useMemo(() => glyphScripts(allCategories), [allCategories]);
  const effectiveScript = availableScripts.some((s) => s.id === scriptFilter) ? scriptFilter : "all";
  const categories = useMemo(
    () => filterCategoriesByScript(allCategories, effectiveScript),
    [allCategories, effectiveScript],
  );
  const showStackedCategories = !searchHits && viewMode === "categories";
  const activeBlock: GlyphBlock | null = useMemo(() => {
    if (!atlas || viewMode !== "blocks") return null;
    return atlas.blocks.find((b) => b.label === blockLabel) ?? atlas.blocks[0] ?? null;
  }, [atlas, blockLabel, viewMode]);
  const cells = useMemo(() => {
    if (searchHits) return searchHits;
    if (viewMode === "categories") return atlas?.glyphs ?? [];
    if (viewMode === "blocks") return activeBlock?.glyphs ?? [];
    return atlas?.byFont ?? [];
  }, [searchHits, viewMode, activeBlock, atlas]);

  const categoryLayout = useMemo(() => {
    if (!showStackedCategories || !categories.length) {
      return { totalH: 0, sections: [] as Array<{ id: string; label: string; glyphs: GlyphEntry[]; headerTop: number; gridTop: number; rowCount: number; bottom: number }> };
    }
    let y = 8;
    const sections = categories.map((cat) => {
      const headerTop = y;
      const gridTop = y + SECTION_HEADER_H;
      const rowCount = Math.ceil(cat.glyphs.length / virt.cols);
      const gridH = Math.max(0, rowCount * virt.rowHeight - GLYPH_GAP);
      const bottom = gridTop + gridH + SECTION_GAP;
      y = bottom;
      return { id: cat.id, label: cat.label, glyphs: cat.glyphs, headerTop, gridTop, rowCount, bottom };
    });
    return { totalH: y, sections };
  }, [showStackedCategories, categories, virt.cols, virt.rowHeight]);

  const scrollCategoryId = useMemo(() => {
    if (!categoryLayout.sections.length) return "";
    const threshold = virt.scrollTop + SECTION_HEADER_H + 16;
    let active = categoryLayout.sections[0]!.id;
    for (const sec of categoryLayout.sections) {
      if (sec.headerTop <= threshold) active = sec.id;
      else break;
    }
    return active;
  }, [categoryLayout.sections, virt.scrollTop]);
  const currentCategoryId =
    pinnedCatId && categoryLayout.sections.some((s) => s.id === pinnedCatId)
      ? pinnedCatId
      : scrollCategoryId;

  const overscanPx = GLYPH_OVERSCAN_ROWS * virt.rowHeight;
  const visibleSections = useMemo(() => {
    if (!showStackedCategories) return [];
    const viewTop = Math.max(0, virt.scrollTop - overscanPx);
    const viewBottom = virt.scrollTop + virt.height + overscanPx;
    return categoryLayout.sections
      .filter((sec) => sec.bottom >= viewTop && sec.headerTop <= viewBottom)
      .map((sec) => {
        const firstRow = Math.max(0, Math.floor((viewTop - sec.gridTop) / virt.rowHeight));
        const lastRow = Math.min(sec.rowCount, Math.ceil((viewBottom - sec.gridTop) / virt.rowHeight));
        const start = firstRow * virt.cols;
        const stop = Math.min(sec.glyphs.length, lastRow * virt.cols);
        return {
          ...sec,
          firstRow,
          entries: stop > start ? sec.glyphs.slice(start, stop) : [],
        };
      });
  }, [showStackedCategories, categoryLayout.sections, virt.scrollTop, virt.height, virt.rowHeight, virt.cols, overscanPx]);

  function jumpToCategory(catId: string) {
    setPinnedCatId(catId);
    const sec = categoryLayout.sections.find((s) => s.id === catId);
    const scroller = gridRef.current?.closest("[data-radix-scroll-area-viewport]") as HTMLElement | null;
    if (sec && scroller) {
      scroller.scrollTo({ top: Math.max(0, sec.headerTop - 4), behavior: "smooth" });
    }
  }

  const filterKey = `${fontId}|${viewMode}|${effectiveScript}|${deferredQuery}|${viewMode === "blocks" ? blockLabel : ""}`;

  useEffect(() => {
    setPinnedCatId(null);
    const box = gridRef.current;
    const scroller = box?.closest("[data-radix-scroll-area-viewport]") as HTMLElement | null;
    if (scroller) scroller.scrollTop = 0;
    setVirt((v) => ({ ...v, scrollTop: 0 }));
  }, [filterKey]);

  useEffect(() => {
    const box = gridRef.current;
    if (!box) return;
    const scroller = box.closest("[data-radix-scroll-area-viewport]") as HTMLElement | null;
    let raf = 0;
    const syncLayout = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const hostW = (scroller ?? box).clientWidth || 480;
        const innerW = Math.max(200, hostW - 16);
        const cols = Math.max(4, Math.floor((innerW + GLYPH_GAP) / (cellTarget + GLYPH_GAP)));
        const cellPx = (innerW - (cols - 1) * GLYPH_GAP) / cols;
        const rowHeight = Math.max(36, cellPx + GLYPH_GAP);
        const height = scroller?.clientHeight || Math.max(280, window.innerHeight - 280);
        const scrollTop = scroller?.scrollTop ?? 0;
        setVirt((prev) =>
          prev.scrollTop === scrollTop &&
          prev.height === height &&
          prev.cols === cols &&
          Math.abs(prev.rowHeight - rowHeight) < 0.5
            ? prev
            : { scrollTop, height, cols, rowHeight },
        );
      });
    };
    syncLayout();
    const ro = new ResizeObserver(syncLayout);
    ro.observe(scroller ?? box);
    const onScroll = () => syncLayout();
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, [fontId, viewMode, showStackedCategories, inspectable.length, cellTarget]);

  function append(entry: GlyphEntry) {
    setCopied((s) => s + entry.char);
    setSelected(entry);
  }

  async function copyField() {
    const text = copied || selected?.char || "";
    if (!text) {
      toast.message("Nothing to copy", { description: "Click a glyph, then Select or Copy." });
      return;
    }
    const chars = [...text];
    try {
      await copyText(text);
      toast.success(chars.length === 1 ? `Copied ${unicodeHex(text.codePointAt(0)!)}` : `Copied ${chars.length} characters`);
    } catch {
      toast.error("Clipboard blocked", { description: "Select the field and press Ctrl+C." });
    }
  }

  async function copyToken(value: string, label: string) {
    try {
      await copyText(value);
      toast.success(`Copied ${label}: ${value}`, { id: "fm-glyph-token" });
    } catch {
      toast.error("Clipboard blocked");
    }
  }

  if (!inspectable.length) {
    return (
      <div className="fm-empty-pane flex flex-1 flex-col items-center justify-center gap-3 text-center" data-testid="glyphs-empty">
        <p className="font-heading text-3xl">Character Map</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          Add local font files, download a Google font, or load System fonts to browse every glyph without activating first.
        </p>
        {requestedMissingFromDisk && requestedFont ? (
          <div
            data-testid="glyphs-download-banner"
            className="mt-2 flex flex-wrap items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-xs"
          >
            <span className="text-muted-foreground">
              <strong className="text-foreground">{requestedFont.family}</strong> isn&apos;t downloaded yet.
            </span>
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1.5 text-xs"
              data-testid="glyphs-download-requested-btn"
              onClick={() => void downloadGoogleFamilyOnly(requestedFont.family)}
            >
              <Download className="size-3.5" />
              Download &amp; inspect
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  const stack = font ? cssFamilyStack(font) : undefined;
  const glyphFace = atlas?.faceName
    ? `"${atlas.faceName.replace(/["\\]/g, "")}"`
    : stack;
  const resolvedColorKind = font ? colorKindOf(font) : "none";
  const isEmojiGlyphFont = Boolean(font && (/emoji/i.test(font.family) || font.script === "emoji"));
  const glyphRenderStyle: React.CSSProperties = {
    fontFamily: glyphFace,
    fontSynthesis: "none",
    fontWeight: previewWeight,
    fontStyle: previewItalic ? "italic" : "normal",
    ...(resolvedColorKind !== "none"
      ? {
          fontPalette: "normal",
          ...(isEmojiGlyphFont ? { fontVariantEmoji: "emoji" as const } : {}),
        }
      : isEmojiGlyphFont
        ? { fontVariantEmoji: "text" as const }
        : {}),
  };

  const totalRows = Math.ceil(cells.length / virt.cols);
  const startRow = Math.max(0, Math.floor(virt.scrollTop / virt.rowHeight) - GLYPH_OVERSCAN_ROWS);
  const endRow = Math.min(totalRows, Math.ceil((virt.scrollTop + virt.height) / virt.rowHeight) + GLYPH_OVERSCAN_ROWS);
  const startIdx = startRow * virt.cols;
  const endIdx = Math.min(cells.length, endRow * virt.cols);
  const visibleCells = showStackedCategories ? [] : cells.slice(startIdx, endIdx);
  const padTop = startRow * virt.rowHeight;
  const padBottom = Math.max(0, (totalRows - endRow) * virt.rowHeight);
  const isInactiveFont = Boolean(font && font.source !== "system" && !activatedSet.has(font.id));
  const selectedRawName = selected ? rawGlyphName(selected) : "";
  const selectedDisplayName = selected ? glyphLabel(selected) : "";
  const selectedCssEscape = selected ? `\\${selected.cp.toString(16).toUpperCase()}` : "";
  const selectedHtmlEntity = selected ? `&#x${selected.cp.toString(16)};` : "";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {requestedMissingFromDisk && requestedFont ? (
        <div
          data-testid="glyphs-download-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/40 px-3 py-2 text-xs md:px-4"
        >
          <span className="text-muted-foreground">
            <strong className="text-foreground">{requestedFont.family}</strong> isn&apos;t downloaded yet — download to inspect its full glyph map without activating.
          </span>
          <Button
            type="button"
            size="sm"
            variant="default"
            className="h-7 gap-1.5 text-xs"
            data-testid="glyphs-download-requested-btn"
            onClick={() => void downloadGoogleFamilyOnly(requestedFont.family)}
          >
            <Download className="size-3.5" />
            Download &amp; inspect
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-3 md:px-4">
        <div className="min-w-56 flex-1">
          <Label className="mb-1.5 block">Font</Label>
          <FontPicker value={fontId} onChange={setFontId} label="Font" prefetchAtlas pageSize={48} />
        </div>
        <div className="min-w-48 flex-1">
          <Label className="mb-1.5 block">Search</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, character, or U+0041"
              className="h-11 bg-card pl-8"
              aria-label="Search glyphs"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1 pb-0.5">
          <Label>Size</Label>
          <div className="flex h-11 rounded-md border border-border p-0.5" role="group" aria-label="Glyph cell size">
            {(["s", "m", "l"] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                aria-pressed={cellSize === sz}
                onClick={() => setCellSize(sz)}
                className={cn(
                  "rounded-sm px-2.5 text-xs uppercase",
                  cellSize === sz ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1 pb-0.5">
          <Label>View</Label>
          <div className="flex h-11 rounded-md border border-border p-0.5" role="group" aria-label="Glyph grouping mode">
            {(
              [
                { id: "categories", label: "Categories" },
                { id: "blocks", label: "Blocks" },
                { id: "all", label: "Whole font" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={viewMode === opt.id}
                onClick={() => setViewMode(opt.id)}
                className={cn(
                  "rounded-sm px-2.5 text-xs",
                  viewMode === opt.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        {showStackedCategories && categories.length > 0 ? (
          <div className="flex min-w-44 flex-col gap-1 pb-0.5 md:hidden">
            <Label htmlFor="glyph-category-mobile">Category</Label>
            <select
              id="glyph-category-mobile"
              value={currentCategoryId}
              onChange={(e) => jumpToCategory(e.target.value)}
              className="h-11 rounded-md border border-border bg-card px-2.5 text-xs text-foreground"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label} ({cat.glyphs.length})
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {!deferredQuery.trim() && viewMode === "blocks" && (atlas?.blocks.length ?? 0) > 0 ? (
          <div className="flex min-w-44 flex-col gap-1 pb-0.5 md:hidden">
            <Label htmlFor="glyph-block-mobile">Block</Label>
            <select
              id="glyph-block-mobile"
              value={activeBlock?.label ?? blockLabel}
              onChange={(e) => setBlockLabel(e.target.value)}
              className="h-11 rounded-md border border-border bg-card px-2.5 text-xs text-foreground"
            >
              {(atlas?.blocks ?? []).map((block) => (
                <option key={block.label} value={block.label}>
                  {block.label} ({block.glyphs.length})
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {font && (font.weights.length > 1 || hasRealItalic(font)) ? (
          <div className="flex flex-col gap-1 pb-0.5">
            <Label>Style</Label>
            <div className="flex h-11 items-center gap-1 rounded-md border border-border px-1.5">
              {font.weights.length > 1 ? (
                <select
                  aria-label="Glyph preview weight"
                  value={previewWeight}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setPreviewWeight(next);
                    void loadFontWeight(font, next, previewItalic);
                  }}
                  className="h-8 rounded bg-card px-1.5 font-mono text-xs text-foreground"
                >
                  {font.weights.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              ) : null}
              {hasRealItalic(font) ? (
                <button
                  type="button"
                  aria-pressed={previewItalic}
                  aria-label="Glyph preview italic"
                  onClick={() => {
                    const next = !previewItalic;
                    setPreviewItalic(next);
                    if (next) void loadItalicFace(font);
                  }}
                  className={cn(
                    "flex size-8 items-center justify-center rounded-sm transition-colors",
                    previewItalic ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <Italic className="size-3.5" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        <p className="flex items-center gap-1 pb-2 text-xs text-muted-foreground">
          {busy
            ? "Reading cmap…"
            : atlas
              ? `${atlas.glyphs.length.toLocaleString()} glyphs${atlas.fromFile ? "" : " (from rendered font)"}`
              : ""}
          {atlas && !busy ? (
            <HelpTip
              wide
              label="Hollow square (tofu) = this codepoint is in the file, but this window has nothing to draw (empty outline or color-only). It still counts in the total. We do not fill it with Noto or Segoe — that would fake a glyph. To view it for real: Activate the family, click the cell, Copy, then paste into Word or Notepad."
            >
              <button
                type="button"
                className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
                aria-label="About empty glyph boxes"
              >
                <CircleHelp className="size-3" />
              </button>
            </HelpTip>
          ) : null}
        </p>
        {isInactiveFont && font ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 gap-1.5"
            data-testid="glyphs-activate-btn"
            onClick={() => toggleActivated(font.id)}
          >
            <Power className="size-3.5" />
            Activate
          </Button>
        ) : null}
      </div>

      {showStackedCategories && availableScripts.length >= 2 ? (
        <div
          className="flex flex-wrap items-center gap-1 border-b border-border bg-secondary/20 px-3 py-1.5 md:px-4"
          role="group"
          aria-label="Writing scripts"
        >
          <span className="mr-1 text-[11px] font-medium text-muted-foreground">Script</span>
          <button
            type="button"
            aria-pressed={effectiveScript === "all"}
            onClick={() => setScriptFilter("all")}
            className={cn(
              "rounded px-2 py-0.5 text-xs transition-colors",
              effectiveScript === "all"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            All
          </button>
          {availableScripts.map((sc) => (
            <button
              key={sc.id}
              type="button"
              aria-pressed={effectiveScript === sc.id}
              onClick={() => setScriptFilter(sc.id)}
              className={cn(
                "rounded px-2 py-0.5 text-xs transition-colors",
                effectiveScript === sc.id
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {sc.label}{" "}
              <span className="tabular-nums opacity-70">{sc.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        {showStackedCategories ? (
          <ScrollArea className="hidden w-52 shrink-0 border-r border-border md:block">
            <nav className="flex flex-col py-2 pr-1" aria-label="Glyph categories">
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => jumpToCategory(cat.id)}
                  className={cn(
                    "px-3 py-1.5 text-left text-xs hover:bg-accent",
                    cat.id === currentCategoryId
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="block truncate">{cat.label}</span>
                  <span className="tabular-nums opacity-70">{cat.glyphs.length}</span>
                </button>
              ))}
            </nav>
          </ScrollArea>
        ) : null}
        {!deferredQuery.trim() && viewMode === "blocks" ? (
          <ScrollArea className="hidden w-52 shrink-0 border-r border-border md:block">
            <nav className="flex flex-col py-2 pr-1" aria-label="Unicode blocks">
              {(atlas?.blocks ?? []).map((block) => (
                <button
                  key={block.label}
                  type="button"
                  onClick={() => setBlockLabel(block.label)}
                  className={cn(
                    "px-3 py-1.5 text-left text-xs hover:bg-accent",
                    block.label === activeBlock?.label
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="block truncate">{block.label}</span>
                  <span className="tabular-nums opacity-70">{block.glyphs.length}</span>
                </button>
              ))}
            </nav>
          </ScrollArea>
        ) : null}

        <ScrollArea
          className="min-w-0 flex-1"
          onWheel={() => setPinnedCatId(null)}
          onPointerDown={() => setPinnedCatId(null)}
          onKeyDown={() => setPinnedCatId(null)}
        >
          {showStackedCategories ? (
            <div
              ref={gridRef}
              data-testid="glyphs-grid"
              className="relative w-full"
              style={{ height: categoryLayout.totalH }}
            >
              {visibleSections.map((sec) => (
                <div key={sec.id} className="contents">
                  <div
                    className="absolute inset-x-0 flex items-center justify-between border-b border-border/60 bg-background/95 px-2.5 text-xs font-medium text-foreground"
                    style={{ top: sec.headerTop, height: SECTION_HEADER_H - 4 }}
                  >
                    <span className="truncate">{sec.label}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {sec.glyphs.length.toLocaleString()}
                    </span>
                  </div>
                  {sec.entries.length > 0 ? (
                    <div
                      className="absolute inset-x-0 grid gap-px px-2"
                      style={{
                        top: sec.gridTop + sec.firstRow * virt.rowHeight,
                        gridTemplateColumns: `repeat(${virt.cols}, minmax(0, 1fr))`,
                      }}
                    >
                      {sec.entries.map((entry) => {
                        const badge = invisibleGlyphBadge(entry.cp);
                        return (
                          <button
                            key={`${entry.gid}-${entry.cp}`}
                            type="button"
                            title={`${unicodeHex(entry.cp)} ${glyphLabel(entry)}`}
                            aria-label={`${unicodeHex(entry.cp)} ${glyphLabel(entry)}`}
                            onClick={() => setSelected(entry)}
                            onDoubleClick={() => append(entry)}
                            className={cn(
                              "flex aspect-square items-center justify-center rounded-md hover:bg-accent",
                              badge
                                ? "font-mono text-[10px] tracking-tight text-muted-foreground"
                                : cellSize === "l"
                                  ? "text-3xl"
                                  : cellSize === "s"
                                    ? "text-base"
                                    : "text-xl",
                              selected?.cp === entry.cp ? "bg-primary text-primary-foreground" : "bg-card",
                            )}
                            style={badge ? undefined : glyphRenderStyle}
                          >
                            {badge ? badge : glyphDisplay(entry)}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ paddingTop: padTop, paddingBottom: padBottom }}>
              <div
                ref={gridRef}
                data-testid="glyphs-grid"
                className="grid gap-px p-2"
                style={{ gridTemplateColumns: `repeat(${virt.cols}, minmax(0, 1fr))` }}
              >
                {visibleCells.map((entry) => {
                  const badge = invisibleGlyphBadge(entry.cp);
                  return (
                    <button
                      key={`${entry.gid}-${entry.cp}`}
                      type="button"
                      title={`${unicodeHex(entry.cp)} ${glyphLabel(entry)}`}
                      aria-label={`${unicodeHex(entry.cp)} ${glyphLabel(entry)}`}
                      onClick={() => setSelected(entry)}
                      onDoubleClick={() => append(entry)}
                      className={cn(
                        "flex aspect-square items-center justify-center rounded-md hover:bg-accent",
                        badge
                          ? "font-mono text-[10px] tracking-tight text-muted-foreground"
                          : cellSize === "l"
                            ? "text-3xl"
                            : cellSize === "s"
                              ? "text-base"
                              : "text-xl",
                        selected?.cp === entry.cp ? "bg-primary text-primary-foreground" : "bg-card",
                      )}
                      style={badge ? undefined : glyphRenderStyle}
                    >
                      {badge ? badge : glyphDisplay(entry)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {cells.length ? (
            <p className="px-3 pb-4 text-center text-xs text-muted-foreground">
              {cells.length.toLocaleString()} glyphs
            </p>
          ) : null}
          {!busy && atlas && cells.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-muted-foreground">
              {atlas.glyphs.length
                ? "No glyphs match that search."
                : "Couldn’t read this file. Activate Google families (so TTF/OTF/WOFF land in Documents) or re-upload TTF, OTF, WOFF, WOFF2, or TTC."}
            </p>
          ) : null}
        </ScrollArea>

        <aside className="flex w-full shrink-0 flex-col border-t border-border p-3 lg:w-72 lg:border-l lg:border-t-0 lg:p-4">
          {(() => {
            const selectedBadge = selected ? invisibleGlyphBadge(selected.cp) : null;
            const gm = font ? metricsFor(font) : null;
            const emPx = 64;
            const boxH = 128;
            const baselineY = Math.round(boxH * 0.72);
            const capRatio = gm?.capHeight && gm.upem ? Math.min(0.95, Math.max(0.5, gm.capHeight / gm.upem)) : 0.7;
            const xRatio = gm?.xh ? Math.min(capRatio - 0.05, Math.max(0.25, gm.xh)) : 0.5;
            const capY = Math.round(baselineY - emPx * capRatio);
            const xY = Math.round(baselineY - emPx * xRatio);
            const ascY = Math.round(baselineY - emPx * Math.min(1, capRatio + 0.14));
            const descY = Math.round(baselineY + emPx * 0.24);
            return (
              <div className="relative flex h-32 items-center justify-center overflow-hidden rounded-lg border border-border bg-card">
                {showGuides && !selectedBadge ? (
                  <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                    <div className="absolute inset-x-0 border-t border-dashed border-border/50" style={{ top: ascY }} />
                    <div className="absolute inset-x-0 border-t border-primary/35" style={{ top: capY }}>
                      <span className="absolute right-1.5 -top-3 font-mono text-[8px] uppercase text-primary/70">cap</span>
                    </div>
                    <div className="absolute inset-x-0 border-t border-dashed border-primary/30" style={{ top: xY }}>
                      <span className="absolute right-1.5 -top-3 font-mono text-[8px] text-primary/60">x</span>
                    </div>
                    <div className="absolute inset-x-0 border-t border-foreground/30" style={{ top: baselineY }}>
                      <span className="absolute right-1.5 -top-3 font-mono text-[8px] uppercase text-muted-foreground">base</span>
                    </div>
                    <div className="absolute inset-x-0 border-t border-dashed border-border/50" style={{ top: descY }} />
                  </div>
                ) : null}
                <p
                  className={cn(
                    "relative z-10 leading-none",
                    selectedBadge ? "font-mono text-base tracking-wide text-muted-foreground" : "text-[64px]",
                  )}
                  style={selectedBadge ? undefined : glyphRenderStyle}
                >
                  {selectedBadge ?? (selected ? glyphDisplay(selected) : " ")}
                </p>
                <button
                  type="button"
                  data-testid="glyph-guides-toggle"
                  aria-pressed={showGuides}
                  title="Toggle typographic optical metric guides (ascender, cap, x-height, baseline, descender)"
                  onClick={() => setShowGuides((v) => !v)}
                  className={cn(
                    "absolute right-1.5 top-1.5 z-20 inline-flex h-5 items-center gap-0.5 rounded px-1.5 font-mono text-[9px] transition-colors",
                    showGuides
                      ? "bg-primary/15 text-primary"
                      : "bg-secondary/80 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Ruler className="size-2.5" />
                  Guides
                </button>
              </div>
            );
          })()}
          {selected ? (
            <div className="mt-3 space-y-2.5">
              <p className="text-sm font-semibold leading-snug break-words text-foreground" data-testid="glyph-display-name">
                {selectedDisplayName}
              </p>
              <dl className="space-y-1 text-xs">
                {selectedRawName ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Glyph name</dt>
                    <dd className="flex min-w-0 items-center gap-1 font-mono">
                      <span className="truncate" title={selectedRawName}>
                        {selectedRawName}
                      </span>
                      <button
                        type="button"
                        aria-label="Copy glyph name"
                        title="Copy glyph/ligature name"
                        onClick={() => void copyToken(selectedRawName, "glyph name")}
                        className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <Copy className="size-3" />
                      </button>
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">Unicode</dt>
                  <dd className="flex items-center gap-1 font-mono">
                    <span>{unicodeHex(selected.cp)}</span>
                    <button
                      type="button"
                      aria-label="Copy Unicode"
                      title="Copy Unicode codepoint"
                      onClick={() => void copyToken(unicodeHex(selected.cp), "Unicode")}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <Copy className="size-3" />
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">HTML</dt>
                  <dd className="flex items-center gap-1 font-mono">
                    <span>{selectedHtmlEntity}</span>
                    <button
                      type="button"
                      aria-label="Copy HTML entity"
                      title="Copy HTML entity"
                      onClick={() => void copyToken(selectedHtmlEntity, "HTML")}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <Copy className="size-3" />
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">CSS</dt>
                  <dd className="flex items-center gap-1 font-mono">
                    <span>{selectedCssEscape}</span>
                    <button
                      type="button"
                      aria-label="Copy CSS escape"
                      title="Copy CSS escape"
                      onClick={() => void copyToken(selectedCssEscape, "CSS")}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <Copy className="size-3" />
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">Decimal</dt>
                  <dd className="font-mono">{selected.cp}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">Glyph ID</dt>
                  <dd className="font-mono">{selected.gid}</dd>
                </div>
              </dl>
            </div>
          ) : null}
          <div className="mt-auto space-y-2 pt-4">
            <Label>Characters to copy</Label>
            <Input
              value={copied}
              onChange={(e) => setCopied(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void copyField();
                }
              }}
              className="font-mono"
              style={
                copied && glyphFace
                  ? { fontFamily: `${glyphFace}, ui-monospace, SFMono-Regular, Menlo, monospace` }
                  : undefined
              }
              aria-label="Characters to copy"
            />
            <div className="flex flex-wrap gap-1">
              <Button size="sm" onClick={() => selected && append(selected)} disabled={!selected}>
                <Plus />
                Select
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void copyField()} disabled={!copied && !selected}>
                <Copy />
                Copy
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCopied("")} disabled={!copied}>
                <Delete />
                Clear
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Click a cell, then Copy (or Select to build a string). Categories = grouped sections like Google Fonts. Blocks = Unicode blocks. Whole font = font glyph order.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
