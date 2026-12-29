import { SlidersHorizontal, X } from "lucide-react";
import { useDeferredValue, useMemo } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { filterLibrary, poolForScope, useFontStore } from "@/lib/fonts/store";
import { hasFieldCorrection, resolveFontsWithCorrections } from "@/lib/fonts/metadata-lookup";
import type { LibraryFacet } from "@/lib/fonts/types";
import { CATEGORY_LABEL, LICENSE_LABEL, isFacetScope } from "@/lib/fonts/types";
import { SEARCH_PRESETS, countSearchPresets, queryHasToken, toggleSearchPreset } from "@/lib/fonts/metrics";
import { cn } from "@/lib/utils";

function facetLabel(facet: LibraryFacet) {
  if (facet.startsWith("license:")) return LICENSE_LABEL[facet.slice(8) as keyof typeof LICENSE_LABEL] ?? facet;
  if (facet.startsWith("category:")) return CATEGORY_LABEL[facet.slice(9) as keyof typeof CATEGORY_LABEL] ?? facet;
  if (facet.startsWith("tag:")) return facet.slice(4);
  return facet;
}

const EMPTY_IDS: string[] = [];
const INLINE_PRESET_IDS = new Set(["variable", "italic"]);
const GROUP_ORDER = ["xh", "contrast", "weight", "width", "opsz"] as const;
const GROUP_LABEL: Record<string, string> = {
  xh: "X-height",
  contrast: "Contrast",
  weight: "Weight",
  width: "Width",
  opsz: "Optical size",
};

/** Compact SuperSearch bar: inline toggles + Filters popover for metric presets (hides 0% and 100% no-op chips). */
export function SearchChips() {
  const query = useFontStore((s) => s.query);
  const setQuery = useFontStore((s) => s.setQuery);
  const facet = useFontStore((s) => s.facet);
  const setFacet = useFontStore((s) => s.setFacet);
  const facetOn = isFacetScope(facet);
  const scope = useFontStore((s) => s.scope);
  const localFonts = useFontStore((s) => s.localFonts);
  const metadataCorrections = useFontStore((s) => s.metadataCorrections);
  const useCorrectedMetadata = useFontStore((s) => s.useCorrectedMetadata);
  const onlyCorrectedMetadata = useFontStore((s) => s.onlyCorrectedMetadata);
  const setOnlyCorrectedMetadata = useFontStore((s) => s.setOnlyCorrectedMetadata);
  const googleFonts = useFontStore((s) => s.googleFonts);
  const systemFonts = useFontStore((s) => s.systemFonts);
  const customTags = useFontStore((s) => s.customTags);
  const favorites = useFontStore((s) => s.favorites);
  const collections = useFontStore((s) => s.collections);
  const activated = useFontStore((s) => s.activated);
  const recentIds = useFontStore((s) => s.recentIds);
  const autoHideDuplicates = useFontStore((s) => s.autoHideDuplicates);
  const duplicateHideIds = useFontStore((s) => s.duplicateHideIds);
  const deferredLocal = useDeferredValue(localFonts);
  const deferredGoogle = useDeferredValue(googleFonts);

  const { counts, poolTotal } = useMemo(() => {
    const skipLocals = scope === "gfonts" || scope === "google" || scope === "system";
    const liveIds = scope === "activated" ? activated : EMPTY_IDS;
    const localPool = skipLocals
      ? []
      : resolveFontsWithCorrections(deferredLocal, metadataCorrections, useCorrectedMetadata);
    const pool = poolForScope(scope, localPool, deferredGoogle, systemFonts, liveIds);
    let baseList = filterLibrary(pool, scope, "", favorites, liveIds, collections, customTags, facet, recentIds);
    if (onlyCorrectedMetadata) {
      const rawById = new Map(deferredLocal.map((f) => [f.id, f] as const));
      baseList = baseList.filter((f) => hasFieldCorrection(metadataCorrections[f.id], rawById.get(f.id) ?? f));
    }
    if (autoHideDuplicates && duplicateHideIds.length) {
      const hidden = new Set(duplicateHideIds);
      baseList = baseList.filter((f) => !hidden.has(f.id));
    }
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return { counts: countSearchPresets(baseList, customTags), poolTotal: baseList.length };
    }
    // When filters are already active, intersect counts against the active query so chip numbers
    // show exact remaining matches (removing each chip's own token when that chip is already ON).
    const out: Record<string, number> = {};
    const totals: Record<string, number> = {};
    for (const preset of SEARCH_PRESETS) {
      const active = queryHasToken(trimmedQuery, preset.token);
      const effectiveQuery = active ? toggleSearchPreset(trimmedQuery, preset.token).trim() : trimmedQuery;
      const scoped = effectiveQuery
        ? filterLibrary(baseList, scope, effectiveQuery, favorites, liveIds, collections, customTags, facet, recentIds)
        : baseList;
      out[preset.id] = countSearchPresets(scoped, customTags)[preset.id] ?? 0;
      totals[preset.id] = scoped.length;
    }
    return { counts: out, poolTotal: totals };
  }, [
    query,
    scope,
    facet,
    deferredLocal,
    metadataCorrections,
    useCorrectedMetadata,
    onlyCorrectedMetadata,
    deferredGoogle,
    systemFonts,
    customTags,
    favorites,
    collections,
    activated,
    recentIds,
    autoHideDuplicates,
    duplicateHideIds,
  ]);

  const totalFor = (id: string) => (typeof poolTotal === "number" ? poolTotal : (poolTotal[id] ?? 0));
  const isMeaningful = (id: string, token: string) => {
    if (queryHasToken(query, token)) return true;
    const n = counts[id] ?? 0;
    const total = totalFor(id);
    return n > 0 && n < total;
  };

  const inlineChips = SEARCH_PRESETS.filter(
    (chip) => INLINE_PRESET_IDS.has(chip.id) && isMeaningful(chip.id, chip.token),
  );
  const metricChips = SEARCH_PRESETS.filter((chip) => !INLINE_PRESET_IDS.has(chip.id));
  const activeMetricChips = metricChips.filter((chip) => queryHasToken(query, chip.token));
  const visibleMetricGroups: { group: string; label: string; chips: typeof metricChips }[] = GROUP_ORDER.map(
    (group) => ({
      group,
      label: GROUP_LABEL[group] ?? group,
      chips: metricChips.filter((chip) => chip.group === group && isMeaningful(chip.id, chip.token)),
    }),
  ).filter((g) => g.chips.length > 0);
  const ungroupedMetrics = metricChips.filter(
    (chip) => (!chip.group || !GROUP_ORDER.includes(chip.group as (typeof GROUP_ORDER)[number])) && isMeaningful(chip.id, chip.token),
  );
  if (ungroupedMetrics.length > 0) {
    visibleMetricGroups.push({ group: "other", label: "More", chips: ungroupedMetrics });
  }
  const hasAvailableMetricFilters = visibleMetricGroups.length > 0;

  if (!inlineChips.length && !hasAvailableMetricFilters && !activeMetricChips.length && !facetOn && !onlyCorrectedMetadata) {
    return null;
  }

  function clearMetricFilters() {
    let next = query;
    for (const chip of activeMetricChips) {
      next = toggleSearchPreset(next, chip.token);
    }
    setQuery(next);
  }

  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="SuperSearch">
      {inlineChips.map((chip) => {
        const on = queryHasToken(query, chip.token);
        const n = counts[chip.id] ?? 0;
        return (
          <button
            key={chip.id}
            type="button"
            aria-pressed={on}
            title={chip.hint}
            onClick={() => setQuery(toggleSearchPreset(query, chip.token))}
            className={cn(
              "inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors duration-150",
              on
                ? "bg-primary text-primary-foreground"
                : "bg-secondary text-muted-foreground hover:text-foreground",
            )}
          >
            {chip.label}
            {n > 0 ? (
              <span className={cn("tabular-nums", on ? "text-primary-foreground/85" : "text-foreground")}>
                {n.toLocaleString()}
              </span>
            ) : null}
          </button>
        );
      })}
      {hasAvailableMetricFilters ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="search-filters-btn"
              aria-label={
                activeMetricChips.length > 0
                  ? `Metric filters (${activeMetricChips.length} active)`
                  : "Metric filters"
              }
              className={cn(
                "inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors duration-150",
                activeMetricChips.length > 0
                  ? "bg-secondary text-foreground ring-1 ring-border"
                  : "bg-secondary text-muted-foreground hover:text-foreground",
              )}
            >
              <SlidersHorizontal className="size-3" />
              <span>Filters</span>
              {activeMetricChips.length > 0 ? (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] tabular-nums text-primary-foreground">
                  {activeMetricChips.length}
                </span>
              ) : null}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 space-y-2.5 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-foreground">Metric filters</p>
              {activeMetricChips.length > 0 ? (
                <button
                  type="button"
                  onClick={clearMetricFilters}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              ) : null}
            </div>
            {visibleMetricGroups.map((section) => (
              <div key={section.group} className="space-y-1">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {section.label}
                </p>
                <div className="flex flex-wrap gap-1">
                  {section.chips.map((chip) => {
                    const on = queryHasToken(query, chip.token);
                    const n = counts[chip.id] ?? 0;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        aria-pressed={on}
                        title={chip.hint}
                        onClick={() => setQuery(toggleSearchPreset(query, chip.token))}
                        className={cn(
                          "inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors duration-150",
                          on
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {chip.label}
                        {n > 0 ? (
                          <span className={cn("tabular-nums", on ? "text-primary-foreground/85" : "text-foreground")}>
                            {n.toLocaleString()}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </PopoverContent>
        </Popover>
      ) : null}
      {activeMetricChips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          aria-pressed
          title={chip.hint}
          onClick={() => setQuery(toggleSearchPreset(query, chip.token))}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-primary px-2.5 text-[11px] font-medium text-primary-foreground"
        >
          {chip.label}
          <X className="size-3" />
        </button>
      ))}
      {facetOn ? (
        <button
          type="button"
          aria-pressed
          onClick={() => setFacet("")}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-primary px-2.5 text-[11px] font-medium text-primary-foreground"
        >
          {facetLabel(facet)}
          <X className="size-3" />
        </button>
      ) : null}
      {onlyCorrectedMetadata ? (
        <button
          type="button"
          aria-pressed
          data-testid="chip-only-corrected"
          onClick={() => setOnlyCorrectedMetadata(false)}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-primary px-2.5 text-[11px] font-medium text-primary-foreground"
        >
          Corrected metadata
          <X className="size-3" />
        </button>
      ) : null}
    </div>
  );
}
