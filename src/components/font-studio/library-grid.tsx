import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckSquare,
  FolderOpen,
  FolderSearch,
  Heart,
  Layers,
  MinusCircle,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  FileSearch,
  SplitSquareHorizontal,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { FontCard } from "./font-card";
import { openMetadataLookupPreview } from "./metadata-lookup-dialog";
import { ActiveSetGuard } from "./active-set-guard";
import { activateSet, confirmDeactivateSet } from "./activate-toggle";
import { UploadsResetDialog } from "./uploads-reset-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { inDesktopShell, isDesktopShellSync } from "@/lib/desktop/open-fonts";
import { activateQueueIds } from "@/lib/fonts/activate-queue.mjs";
import { primeGooglePreview } from "@/lib/fonts/loader";
import { fontMatchesSearch, parseSearchQuery } from "@/lib/fonts/metrics";
import { sendFontsToPlayground } from "@/lib/fonts/playground-bus";
import { loadSystemFonts } from "@/lib/fonts/system-fonts";
import {
  collectionIsWatched,
  filterLibrary,
  folderStatsWithAutoHide,
  poolForScope,
  sortLibrary,
  useFontStore,
} from "@/lib/fonts/store";
import { editWatchedFolderRules, openWatchedFolderInExplorer, rescanWatchedFolder } from "@/lib/fonts/watch-folder";
import { hasFieldCorrection, resolveFontsWithCorrections } from "@/lib/fonts/metadata-lookup";
import { computeVirtualWindow } from "@/lib/fonts/virtual-window";
import type { Collection, FontRecord } from "@/lib/fonts/types";
import { useUiDensity } from "@/lib/ui-density";

const EMPTY_IDS: string[] = [];
const EMPTY_COLS: Collection[] = [];
const EMPTY_FONTS: FontRecord[] = [];

const COL_MIN = 280;

function scopeNeedsActivated(scope: string) {
  return scope === "activated";
}

function useScroller() {
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 960, height: 640, scrollTop: 0 });

  useEffect(() => {
    const boxEl = boxRef.current;
    if (!boxEl) return;
    const scroller = (boxEl.closest("[data-library-scroll]") as HTMLElement | null) ?? boxEl;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const nextWidth = scroller.clientWidth || window.innerWidth;
        const nextHeight = scroller.clientHeight || Math.max(320, window.innerHeight - 220);
        const rawTop = scroller.scrollTop;
        const nextScrollTop = rawTop <= 1 ? 0 : Math.floor(rawTop / 24) * 24;
        setBox((prev) =>
          prev.width === nextWidth && prev.height === nextHeight && prev.scrollTop === nextScrollTop
            ? prev
            : { width: nextWidth, height: nextHeight, scrollTop: nextScrollTop },
        );
      });
    };
    measure();
    const onScroll = () => measure();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", onScroll);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return { boxRef, box };
}

function LibraryBatchBar({
  selectedIds,
  fonts,
  virtualCollectionId,
  onClear,
}: {
  selectedIds: string[];
  fonts: FontRecord[];
  virtualCollectionId?: string | null;
  onClear: () => void;
}) {
  const navigate = useNavigate();
  const collections = useFontStore((s) => s.collections);
  const favorites = useFontStore((s) => s.favorites);
  const activatedSet = useFontStore((s) => s.activatedSet);
  const [colOpen, setColOpen] = useState(false);
  const [newColName, setNewColName] = useState("");

  const selectedFonts = useMemo(() => {
    const byId = new Map(fonts.map((f) => [f.id, f] as const));
    return selectedIds.map((id) => byId.get(id)).filter((f): f is FontRecord => Boolean(f));
  }, [fonts, selectedIds]);

  const activatableIds = useMemo(
    () => selectedFonts.filter((f) => f.source !== "system").map((f) => f.id),
    [selectedFonts],
  );
  const activeSelectedIds = useMemo(
    () => activatableIds.filter((id) => activatedSet.has(id)),
    [activatableIds, activatedSet],
  );
  const virtualCols = useMemo(() => collections.filter((c) => !c.watchPath), [collections]);
  const allFav = selectedIds.length > 0 && selectedIds.every((id) => favorites.includes(id));

  return (
    <div
      data-testid="library-batch-bar"
      className="sticky bottom-4 z-30 mx-auto my-2 flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center gap-1.5 rounded-xl border border-border bg-card/95 px-3 py-2 text-xs shadow-lg backdrop-blur-md"
    >
      <span className="flex items-center gap-1.5 pr-1 font-medium text-foreground">
        <CheckSquare className="size-3.5 text-primary" />
        {selectedIds.length.toLocaleString()} selected
      </span>
      <Button
        type="button"
        size="sm"
        variant="default"
        className="h-7 px-2.5 text-xs"
        disabled={activatableIds.length === 0}
        data-testid="batch-activate-btn"
        onClick={() => {
          activateSet(activatableIds, `${activatableIds.length} selected`);
        }}
      >
        <Power className="size-3.5" />
        Activate
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 px-2.5 text-xs"
        disabled={activeSelectedIds.length === 0}
        data-testid="batch-deactivate-btn"
        onClick={() => {
          void confirmDeactivateSet(activeSelectedIds, `${activeSelectedIds.length} selected`);
        }}
      >
        <Power className="size-3.5 opacity-60" />
        Deactivate
      </Button>
      <Popover open={colOpen} onOpenChange={setColOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            disabled={activatableIds.length === 0}
            data-testid="batch-collection-btn"
          >
            <Layers className="size-3.5" />
            Collection
          </Button>
        </PopoverTrigger>
        <PopoverContent align="center" side="top" className="w-60 p-1.5">
          <form
            className="mb-1.5 flex gap-1 border-b border-border pb-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const name = newColName.trim();
              if (!name) return;
              const store = useFontStore.getState();
              const id = store.addCollection(name);
              for (const fid of activatableIds) store.addToCollection(id, fid);
              setNewColName("");
              setColOpen(false);
              toast.success(`Created "${name}" with ${activatableIds.length} fonts`);
            }}
          >
            <Input
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              placeholder={`New collection (${activatableIds.length})`}
              className="h-7 text-xs"
              data-testid="batch-new-collection-input"
            />
            <Button
              type="submit"
              size="icon-sm"
              variant="secondary"
              className="size-7 shrink-0"
              disabled={!newColName.trim()}
              aria-label="Create collection from selected"
            >
              <Plus className="size-3.5" />
            </Button>
          </form>
          {virtualCols.length > 0 ? (
            <>
              <p className="px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                Add {activatableIds.length} to collection
              </p>
              <div className="max-h-48 space-y-0.5 overflow-y-auto">
                {virtualCols.map((col) => (
                  <button
                    key={col.id}
                    type="button"
                    className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs hover:bg-secondary"
                    onClick={() => {
                      const store = useFontStore.getState();
                      for (const id of activatableIds) store.addToCollection(col.id, id);
                      setColOpen(false);
                      toast.success(`Added ${activatableIds.length} to ${col.name}`);
                    }}
                  >
                    <span className="truncate">{col.name}</span>
                    <span className="ml-2 text-[10px] text-muted-foreground tabular-nums">
                      {col.fontIds.length}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="px-2 py-1 text-[11px] text-muted-foreground">
              Type a name above to create a collection.
            </p>
          )}
        </PopoverContent>
      </Popover>
      {virtualCollectionId ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          data-testid="batch-remove-collection-btn"
          onClick={() => {
            const store = useFontStore.getState();
            for (const id of selectedIds) store.toggleInCollection(virtualCollectionId, id);
            onClear();
            toast.success(`Removed ${selectedIds.length} from collection`);
          }}
        >
          <MinusCircle className="size-3.5" />
          Remove
        </Button>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 px-2.5 text-xs"
        data-testid="batch-favorite-btn"
        onClick={() => {
          const store = useFontStore.getState();
          const favSet = new Set(store.favorites);
          const targets = allFav
            ? selectedIds.filter((id) => favSet.has(id))
            : selectedIds.filter((id) => !favSet.has(id));
          for (const id of targets) store.toggleFavorite(id);
          toast.success(
            allFav
              ? `Removed ${targets.length} from Favorites`
              : `Added ${targets.length} to Favorites`,
          );
        }}
      >
        <Heart className={`size-3.5 ${allFav ? "fill-current text-destructive" : ""}`} />
        {allFav ? "Unfavorite" : "Favorite"}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 px-2.5 text-xs"
        data-testid="batch-compare-btn"
        onClick={() => {
          if (selectedIds.length > 2) {
            toast.message(`Comparing first 2 of ${selectedIds.length} selected in Playground`);
          }
          sendFontsToPlayground({ leftId: selectedIds[0], rightId: selectedIds[1] });
          void navigate({ to: "/playground" });
        }}
      >
        <SplitSquareHorizontal className="size-3.5" />
        Compare
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className="size-7"
        aria-label="Clear selection"
        title="Clear selection (Esc)"
        data-testid="batch-clear-btn"
        onClick={onClear}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}

export function LibraryGrid() {
  const localFonts = useFontStore((s) => s.localFonts);
  const metadataCorrections = useFontStore((s) => s.metadataCorrections);
  const useCorrectedMetadata = useFontStore((s) => s.useCorrectedMetadata);
  const onlyCorrectedMetadata = useFontStore((s) => s.onlyCorrectedMetadata);
  const googleFonts = useFontStore((s) => s.googleFonts);
  const scope = useFontStore((s) => s.scope);
  const query = useFontStore((s) => s.query);
  const deferredQuery = useDeferredValue(query);
  const customTags = useFontStore((s) => s.customTags);
  const preview = useFontStore((s) => s.preview);
  const deferredPreview = useDeferredValue(preview);
  const activated = useFontStore((s) => (scopeNeedsActivated(s.scope) ? s.activated : EMPTY_IDS));
  const favorites = useFontStore((s) => (s.scope === "favorites" ? s.favorites : EMPTY_IDS));
  const collections = useFontStore((s) =>
    s.scope.startsWith("collection:") ? s.collections : EMPTY_COLS,
  );
  const systemFonts = useFontStore((s) =>
    s.scope === "system" || s.scope === "recent" ? s.systemFonts : EMPTY_FONTS,
  );
  const systemBusy = useFontStore((s) => s.systemBusy);
  const hideDupIds = useFontStore((s) => (s.autoHideDuplicates ? s.duplicateHideIds : EMPTY_IDS));
  const facet = useFontStore((s) => s.facet);
  const recentIds = useFontStore((s) => (s.scope === "recent" ? s.recentIds : EMPTY_IDS));
  const { boxRef, box } = useScroller();
  const [uploadsOpen, setUploadsOpen] = useState(false);
  const [desktopShell, setDesktopShell] = useState(isDesktopShellSync);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const anchorIdRef = useRef<string | null>(null);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const list = preview.view === "list";
  const { layout: densityLayout } = useUiDensity();
  const GAP = densityLayout.gap;
  const GRID_H = densityLayout.gridH;
  const LIST_H = densityLayout.listH;
  const sortMode =
    scope === "system" && (preview.sort ?? "name-asc") === "popular" ? "name-asc" : (preview.sort ?? "name-asc");

  useEffect(() => {
    const boxEl = boxRef.current;
    if (!boxEl) return;
    const scroller = (boxEl.closest("[data-library-scroll]") as HTMLElement | null) ?? boxEl;
    scroller.scrollTop = 0;
  }, [boxRef, scope, facet, deferredQuery]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (isDesktopShellSync()) {
        if (alive) setDesktopShell(true);
        return true;
      }
      const next = await inDesktopShell();
      if (alive && next) setDesktopShell(true);
      return next;
    };
    void tick();
    const t1 = window.setTimeout(() => void tick(), 80);
    const t2 = window.setTimeout(() => void tick(), 400);
    return () => {
      alive = false;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  // Activated scope = live activated[] only (never pendingActivate, never downloadBusy freeze).
  const liveIds = useMemo(() => {
    if (!scopeNeedsActivated(scope)) return EMPTY_IDS;
    return activated;
  }, [scope, activated]);

  const rawFonts = useMemo(
    () => {
      const skip = hideDupIds.length ? new Set(hideDupIds) : null;
      const localPool =
        scope === "gfonts" || scope === "google" || scope === "system"
          ? EMPTY_FONTS
          : resolveFontsWithCorrections(localFonts, metadataCorrections, useCorrectedMetadata);
      let list = filterLibrary(
        poolForScope(scope, localPool, googleFonts, systemFonts, liveIds),
        scope,
        deferredQuery,
        favorites,
        liveIds,
        collections,
        customTags,
        facet,
        recentIds,
      );
      if (onlyCorrectedMetadata) {
        const rawById = new Map(localFonts.map((f) => [f.id, f] as const));
        list = list.filter((f) => hasFieldCorrection(metadataCorrections[f.id], rawById.get(f.id) ?? f));
      }
      const next = skip ? list.filter((f) => !skip.has(f.id)) : list;
      return scope === "recent" ? next : sortLibrary(next, sortMode);
    },
    [
      localFonts,
      metadataCorrections,
      useCorrectedMetadata,
      onlyCorrectedMetadata,
      googleFonts,
      systemFonts,
      scope,
      deferredQuery,
      favorites,
      liveIds,
      collections,
      customTags,
      sortMode,
      hideDupIds,
      facet,
      recentIds,
    ],
  );

  const { fonts, cutCounts } = useMemo(() => {
    if (!preview.groupLocalFamilies) {
      return { fonts: rawFonts, cutCounts: null as Map<string, number> | null };
    }
    const counts = new Map<string, number>();
    const best = new Map<string, FontRecord>();
    const score = (f: FontRecord) =>
      (f.variable ? 100 : 0) +
      (!f.italic ? 40 : 0) +
      ((f.weights[0] ?? 400) === 400 ? 20 : 0) -
      Math.abs((f.weights[0] ?? 400) - 400) / 100;
    const out: FontRecord[] = [];
    for (const f of rawFonts) {
      if (f.source !== "local") {
        out.push(f);
        continue;
      }
      const key = f.family.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const prev = best.get(key);
      if (!prev) {
        best.set(key, f);
        out.push(f);
      } else if (score(f) > score(prev)) {
        const idx = out.indexOf(prev);
        if (idx >= 0) out[idx] = f;
        best.set(key, f);
      }
    }
    return { fonts: out, cutCounts: counts };
  }, [rawFonts, preview.groupLocalFamilies]);

  const systemSearchCount = useFontStore((s) => {
    const q = deferredQuery.trim();
    if (scope === "system" || q.length < 2 || fonts.length >= 12 || !s.systemFonts.length) return 0;
    const clauses = parseSearchQuery(q);
    if (!clauses.length) return 0;
    let n = 0;
    for (const f of s.systemFonts) {
      if (fontMatchesSearch(f, clauses, s.customTags)) n += 1;
    }
    return n;
  });

  const inner = Math.max(280, box.width - 24);
  const cols = list ? 1 : Math.max(1, Math.floor((inner + GAP) / (COL_MIN + GAP)));
  const rowH = list ? LIST_H : GRID_H;
  const { totalH, start, end, offsetY } = computeVirtualWindow({
    totalItems: fonts.length,
    cols,
    rowH,
    gap: GAP,
    scrollTop: box.scrollTop,
    viewportH: box.height,
    overscan: 2,
  });
  const shown = fonts.slice(start, end);
  const prefetchEnd = Math.min(fonts.length, end + cols * 3);
  const primeSlice = fonts.slice(start, prefetchEnd);
  const primeIds = primeSlice.map((font) => font.id).join("|");
  const primeSliceRef = useRef(primeSlice);
  primeSliceRef.current = primeSlice;

  useEffect(() => {
    const sample = deferredPreview.sampleText;
    const timer = window.setTimeout(() => {
      void primeGooglePreview(primeSliceRef.current, sample);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [primeIds, deferredPreview.sampleText]);

  useEffect(() => {
    setSelectedIds([]);
  }, [scope]);

  useEffect(() => {
    if (scope === "system") void loadSystemFonts();
  }, [scope]);

  const fontsRef = useRef(fonts);
  fontsRef.current = fonts;
  const colsRef = useRef(cols);
  colsRef.current = cols;
  const rowHRef = useRef(rowH);
  rowHRef.current = rowH;
  const gapRef = useRef(GAP);
  gapRef.current = GAP;
  const focusedIdRef = useRef(focusedId);
  focusedIdRef.current = focusedId;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  const handleCardClick = useCallback((e: MouseEvent<HTMLElement>, fontId: string) => {
    const currentFonts = fontsRef.current;
    if (e.shiftKey) {
      e.preventDefault();
      const anchor = anchorIdRef.current ?? focusedIdRef.current ?? fontId;
      const aIdx = currentFonts.findIndex((f) => f.id === anchor);
      const bIdx = currentFonts.findIndex((f) => f.id === fontId);
      if (aIdx >= 0 && bIdx >= 0) {
        const lo = Math.min(aIdx, bIdx);
        const hi = Math.max(aIdx, bIdx);
        const range = currentFonts.slice(lo, hi + 1).map((f) => f.id);
        setSelectedIds((prev) =>
          e.ctrlKey || e.metaKey ? Array.from(new Set([...prev, ...range])) : range,
        );
      } else {
        setSelectedIds([fontId]);
      }
      setFocusedId(fontId);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setSelectedIds((prev) =>
        prev.includes(fontId) ? prev.filter((id) => id !== fontId) : [...prev, fontId],
      );
      anchorIdRef.current = fontId;
      setFocusedId(fontId);
      return;
    }
    if (selectedIdsRef.current.length > 0) setSelectedIds([]);
    anchorIdRef.current = fontId;
    setFocusedId(fontId);
    useFontStore.getState().selectFont(fontId);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (active) {
        const tag = active.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active.isContentEditable) {
          return;
        }
        if (active.closest("[role='dialog'], [role='menu'], [role='listbox']")) return;
      }

      if (e.key === "Escape") {
        if (selectedIdsRef.current.length > 0) {
          e.preventDefault();
          setSelectedIds([]);
          return;
        }
        if (useFontStore.getState().inspectorOpen) {
          e.preventDefault();
          useFontStore.getState().setInspectorOpen(false);
        }
        return;
      }

      const listFonts = fontsRef.current;
      if (!listFonts.length) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        const cap = 500;
        const picked = listFonts.slice(0, cap).map((f) => f.id);
        setSelectedIds(picked);
        if (listFonts.length > cap) {
          toast.message(`Selected first ${cap} of ${listFonts.length.toLocaleString()} fonts`);
        }
        return;
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "ArrowDown" || e.key === "ArrowUp")
      ) {
        const curIdx = focusedIdRef.current
          ? listFonts.findIndex((f) => f.id === focusedIdRef.current)
          : -1;
        const step =
          e.key === "ArrowRight"
            ? 1
            : e.key === "ArrowLeft"
              ? -1
              : e.key === "ArrowDown"
                ? colsRef.current
                : -colsRef.current;
        const nextIdx =
          curIdx < 0 ? 0 : Math.max(0, Math.min(listFonts.length - 1, curIdx + step));
        const next = listFonts[nextIdx];
        if (!next) return;
        e.preventDefault();
        setFocusedId(next.id);
        anchorIdRef.current = next.id;

        const boxEl = boxRef.current;
        const scroller =
          (boxEl?.closest("[data-library-scroll]") as HTMLElement | null) ?? boxEl;
        if (scroller) {
          const row = Math.floor(nextIdx / Math.max(1, colsRef.current));
          const stride = rowHRef.current + gapRef.current;
          const rowTop = row * stride;
          const rowBottom = rowTop + rowHRef.current;
          if (rowTop < scroller.scrollTop) {
            scroller.scrollTop = Math.max(0, rowTop - gapRef.current);
          } else if (rowBottom > scroller.scrollTop + scroller.clientHeight) {
            scroller.scrollTop = Math.max(0, rowBottom - scroller.clientHeight + gapRef.current);
          }
        }
        if (useFontStore.getState().inspectorOpen) {
          useFontStore.getState().selectFont(next.id);
        }
        return;
      }

      const focusId = focusedIdRef.current;
      if (!focusId || e.ctrlKey || e.metaKey) return;
      const interactiveFocused = Boolean(
        active && (active.tagName === "BUTTON" || active.tagName === "A" || active.getAttribute("role") === "switch"),
      );

      if (e.key === "Enter" && !interactiveFocused) {
        e.preventDefault();
        useFontStore.getState().selectFont(focusId);
        return;
      }

      if (e.key === " " && !interactiveFocused) {
        const target = listFonts.find((f) => f.id === focusId);
        if (target && target.source !== "system") {
          e.preventDefault();
          useFontStore.getState().toggleActivated(target.id);
        }
        return;
      }

      if ((e.key === "f" || e.key === "F") && !interactiveFocused) {
        e.preventDefault();
        useFontStore.getState().toggleFavorite(focusId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [boxRef]);

  const watchedId = scope.startsWith("collection:") ? scope.slice("collection:".length) : null;
  const activeWatched = useMemo(() => {
    if (!watchedId) return undefined;
    const col = collections.find((c) => c.id === watchedId);
    return col && collectionIsWatched(collections, col.id) ? col : undefined;
  }, [watchedId, collections]);

  const watchedIds = useMemo(() => {
    if (!activeWatched) return EMPTY_IDS;
    return folderStatsWithAutoHide(collections, hideDupIds).get(activeWatched.id)?.ids ?? EMPTY_IDS;
  }, [activeWatched, collections, hideDupIds]);

  const watchedActiveCount = useFontStore((s) => {
    if (!watchedIds.length) return 0;
    let n = 0;
    for (const id of watchedIds) {
      if (s.activatedSet.has(id) || s.pendingSet.has(id)) n += 1;
    }
    return n;
  });

  const watchedRemaining = useFontStore((s) =>
    watchedIds.length ? activateQueueIds(watchedIds, s).length : 0,
  );

  const watchedBar = activeWatched ? (
    <div
      data-testid="watched-folder-bar"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 md:px-4"
    >
      <div
        title={activeWatched.watchPath}
        className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"
      >
        <FolderSearch className="size-4 shrink-0 text-primary" />
        <span className="truncate font-medium text-foreground">{activeWatched.name}</span>
        <span className="shrink-0">
          · {watchedIds.length.toLocaleString()} linked · {watchedActiveCount.toLocaleString()}{" "}
          active
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant={watchedRemaining > 0 ? "default" : "outline"}
          className="h-7 px-2.5 text-xs"
          disabled={!watchedIds.length || watchedRemaining === 0}
          data-testid="watched-activate-all"
          onClick={() => activateSet(watchedIds, activeWatched.name)}
        >
          <Power className="size-3.5" />
          {watchedRemaining > 0 && watchedRemaining < watchedIds.length
            ? `Activate remaining (${watchedRemaining.toLocaleString()})`
            : "Activate all"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          disabled={watchedActiveCount === 0}
          data-testid="watched-deactivate-all"
          onClick={() => void confirmDeactivateSet(watchedIds, activeWatched.name)}
        >
          <Power className="size-3.5" />
          Deactivate all
        </Button>
        {activeWatched.watchPath ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2.5 text-xs"
            title={activeWatched.watchPath}
            data-testid="watched-open-folder-btn"
            onClick={() => void openWatchedFolderInExplorer(activeWatched.watchPath!)}
          >
            <FolderOpen className="size-3.5" />
            Open folder
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          data-testid="watched-sync-btn"
          onClick={() => void rescanWatchedFolder(activeWatched.id)}
        >
          <RefreshCw className="size-3.5" />
          Sync / Finish import
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2.5 text-xs"
          data-testid="watched-rules-btn"
          onClick={() => void editWatchedFolderRules(activeWatched.id)}
        >
          <SlidersHorizontal className="size-3.5" />
          Import rules…
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          disabled={!watchedIds.length}
          data-testid="watched-lookup-metadata-btn"
          onClick={() =>
            openMetadataLookupPreview({
              title: `Lookup metadata · ${activeWatched.name}`,
              ids: watchedIds,
            })
          }
        >
          <FileSearch className="size-3.5" />
          Lookup metadata
        </Button>
      </div>
    </div>
  ) : null;

  const uploadedBar =
    scope === "uploaded" ? (
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 md:px-4">
        <p className="text-sm text-muted-foreground">
          {localFonts.length
            ? `${localFonts.length.toLocaleString()} uploaded typeface${localFonts.length === 1 ? "" : "s"}`
            : "No uploaded typefaces"}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {localFonts.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2.5"
              data-testid="local-lookup-metadata-btn"
              onClick={() =>
                openMetadataLookupPreview({
                  title: "Lookup all local metadata",
                })
              }
            >
              <FileSearch className="size-3.5" />
              Lookup metadata
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5"
            data-testid="manage-uploads-btn"
            onClick={() => setUploadsOpen(true)}
          >
            <RotateCcw className="size-3.5" />
            Manage uploads…
          </Button>
        </div>
      </div>
    ) : null;

  const systemBar =
    scope === "system" ? (
      <div className="border-b border-border px-3 py-2 md:px-4">
        <p className="text-sm text-muted-foreground">
          {desktopShell
            ? "Fonts already on this computer (Arial, Calibri, Segoe, …). View and favorite them here. Fonths will not uninstall or deactivate them."
            : "System fonts list here in the installed desktop app — this website has no OS font folder. Fonths will not uninstall them."}
        </p>
      </div>
    ) : null;

  const systemHintBar =
    systemSearchCount > 0 ? (
      <div className="flex items-center justify-center border-b border-border bg-secondary/30 px-3 py-1.5 text-xs">
        <button
          type="button"
          data-testid="system-search-hint"
          onClick={() => useFontStore.getState().setScope("system")}
          className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-foreground transition-colors hover:bg-accent"
        >
          Also {systemSearchCount.toLocaleString()} match{systemSearchCount === 1 ? "" : "es"} in System Fonts →
        </button>
      </div>
    ) : null;

  if (fonts.length === 0) {
    return (
      <div ref={boxRef} className="flex flex-1 flex-col">
        {uploadedBar}
        {watchedBar}
        {systemBar}
        {systemHintBar}
        <div className="fm-empty-pane flex flex-1 flex-col items-center justify-center text-center">
          <p className="font-heading text-3xl">
            {scope === "system" && (systemBusy || desktopShell) && !query.trim()
              ? systemBusy
                ? "Reading system fonts"
                : "Nothing in this drawer"
              : "Nothing in this drawer"}
          </p>
          <p className="mt-2 max-w-sm text-sm text-muted-foreground">
            {scope === "uploaded"
              ? "Drop a folder of TTF, OTF, or WOFF files here, or use Files / Folder in the header."
              : scope === "system"
                ? query.trim()
                  ? "No system fonts match this search. Clear the search box in the header."
                  : systemBusy
                    ? "Reading families already installed on this computer. Fonths will not uninstall them."
                    : desktopShell
                      ? "No typefaces were found among system fonts. Fonths will not uninstall them."
                      : "Arial, Calibri, Segoe and the rest of the OS fonts show here in the installed desktop app — this website has none. Fonths will not uninstall them."
                : scopeNeedsActivated(scope)
                  ? facet
                    ? "No activated typefaces match this filter. Clear the chip above the grid, or pick another license / style / tag."
                    : "Nothing is activated yet. Open All typefaces and click Activate on a card."
                  : "Try another filter, or use Folder to add a whole directory of TTF, OTF, or WOFF files."}
          </p>
        </div>
        <UploadsResetDialog open={uploadsOpen} onOpenChange={setUploadsOpen} />
      </div>
    );
  }

  return (
    <div ref={boxRef} className="flex flex-col">
      <ActiveSetGuard />
      {uploadedBar}
      {watchedBar}
      {systemBar}
      {systemHintBar}
      <div className="relative w-full" style={{ height: totalH }}>
        <div
          className={list ? "fm-library-surface flex flex-col" : "fm-library-surface grid"}
          style={
            list
              ? { transform: `translateY(${offsetY}px)` }
              : {
                  transform: `translateY(${offsetY}px)`,
                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                }
          }
        >
          {shown.map((font) => (
            <FontCard
              key={font.id}
              font={font}
              preview={deferredPreview}
              layout={preview.view}
              selected={selectedSet.has(font.id)}
              focused={focusedId === font.id}
              cutCount={cutCounts && font.source === "local" ? cutCounts.get(font.family.trim().toLowerCase()) : undefined}
              onCardClick={handleCardClick}
            />
          ))}
        </div>
      </div>
      {selectedIds.length > 0 ? (
        <LibraryBatchBar
          selectedIds={selectedIds}
          fonts={fonts}
          virtualCollectionId={watchedId && !activeWatched ? watchedId : null}
          onClear={() => setSelectedIds([])}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-center gap-2 px-4 pb-8 pt-1 text-xs text-muted-foreground">
        <span>
          {fonts.length.toLocaleString()} typeface{fonts.length === 1 ? "" : "s"} · scroll to browse · Ctrl/Shift-click or Ctrl+A to multi-select
        </span>
      </div>
      <UploadsResetDialog open={uploadsOpen} onOpenChange={setUploadsOpen} />
    </div>
  );
}
