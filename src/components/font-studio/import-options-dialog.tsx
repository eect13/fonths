import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, CircleHelp, FolderInput, FolderSearch, Layers, Search, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HelpTip } from "./help-tip";
import { METADATA_LOOKUP_GUIDE_TIP } from "@/lib/fonts/metadata-lookup";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  activeImportPreset,
  filterImportFiles,
  loadSavedImportRule,
  normalizeExcludedFileKey,
  normalizeImportFamilyKey,
  presetSelection,
  resolveImportOptions,
  selectionFromSavedRule,
  subscribeImportOptions,
  type ClassifiedFontFile,
  type FontFileFormat,
  type FormatDedupeMode,
  type ImportOptionsRequest,
  type ImportOptionsSelection,
  type ImportPresetId,
  type VarStaticMode,
} from "@/lib/fonts/import-options";
import { cn } from "@/lib/utils";

const FORMAT_LABELS: Record<FontFileFormat, { label: string; badge?: string }> = {
  ttf: { label: "TTF" },
  otf: { label: "OTF" },
  ttc: { label: "TTC / OTC" },
  woff2: { label: "WOFF2", badge: "web" },
  woff: { label: "WOFF", badge: "web" },
};

export function ImportOptionsDialog() {
  const [req, setReq] = useState<ImportOptionsRequest | null>(null);
  const [selection, setSelection] = useState<ImportOptionsSelection | null>(null);
  const [fontQuery, setFontQuery] = useState("");
  const deferredQuery = useDeferredValue(fontQuery);
  const [expandedFamilies, setExpandedFamilies] = useState<Set<string>>(new Set());
  const [showAllFamilies, setShowAllFamilies] = useState(false);
  const [showAllConflicts, setShowAllConflicts] = useState(false);
  const [showAllFormatConflicts, setShowAllFormatConflicts] = useState(false);

  useEffect(() => {
    return subscribeImportOptions((next) => {
      setReq(next);
      setFontQuery("");
      setExpandedFamilies(new Set());
      setShowAllFamilies(false);
      setShowAllConflicts(false);
      setShowAllFormatConflicts(false);
      const globalRule = loadSavedImportRule();
      setSelection(
        next
          ? selectionFromSavedRule(
              next.analysis,
              next.initialRule ?? globalRule,
              next.mode,
              !next.initialRule && Boolean(globalRule),
            )
          : null,
      );
    });
  }, []);

  const analysis = req?.analysis ?? null;

  const stubFiles = useMemo(
    () =>
      analysis
        ? analysis.files.map((f) => ({
            name: f.name,
            size: f.size,
            webkitRelativePath: f.relativePath,
          }))
        : [],
    [analysis],
  );

  // Extract primitives so toggling per-family/file checkboxes or autoActivate never rebuilds familyGroups.
  const varStaticMode = selection?.varStaticMode;
  const formatDedupeMode = selection?.formatDedupeMode ?? "prefer-ttf";
  const includeVariable = selection?.includeVariable;
  const includeStatic = selection?.includeStatic;
  const includeItalic = selection?.includeItalic;
  const fmtTtf = selection?.formats.ttf;
  const fmtOtf = selection?.formats.otf;
  const fmtTtc = selection?.formats.ttc;
  const fmtWoff2 = selection?.formats.woff2;
  const fmtWoff = selection?.formats.woff;

  // Group files that pass the current global rule (format/kind/variable/format-dedupe) into families
  // so users can toggle whole families or expand to check/uncheck individual font files.
  const familyGroups = useMemo(() => {
    if (!analysis || varStaticMode === undefined) return [];
    const globalOnlySel: ImportOptionsSelection = {
      varStaticMode,
      formatDedupeMode,
      replaceExistingOpposite: false,
      includeVariable: Boolean(includeVariable),
      includeStatic: Boolean(includeStatic),
      includeItalic: Boolean(includeItalic),
      formats: {
        ttf: Boolean(fmtTtf),
        otf: Boolean(fmtOtf),
        ttc: Boolean(fmtTtc),
        woff2: Boolean(fmtWoff2),
        woff: Boolean(fmtWoff),
      },
      autoActivate: false,
      excludeFamilies: [],
      excludeFiles: [],
    };
    const globalKept = new Set(filterImportFiles(stubFiles, analysis, globalOnlySel).files);
    const byFam = new Map<
      string,
      { key: string; label: string; vfCount: number; staticCount: number; files: ClassifiedFontFile[] }
    >();
    analysis.files.forEach((item, idx) => {
      if (!globalKept.has(stubFiles[idx]!)) return;
      const key = item.conflictFamilyKey || item.familyKey;
      const slot = byFam.get(key) ?? {
        key,
        label: item.familyLabel,
        vfCount: 0,
        staticCount: 0,
        files: [],
      };
      if (item.isVariable) slot.vfCount += 1;
      else slot.staticCount += 1;
      slot.files.push(item);
      byFam.set(key, slot);
    });
    return Array.from(byFam.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [
    analysis,
    stubFiles,
    varStaticMode,
    formatDedupeMode,
    includeVariable,
    includeStatic,
    includeItalic,
    fmtTtf,
    fmtOtf,
    fmtTtc,
    fmtWoff2,
    fmtWoff,
  ]);

  const excludedFamSet = useMemo(
    () =>
      new Set(
        (selection?.excludeFamilies ?? []).map(normalizeImportFamilyKey).filter(Boolean),
      ),
    [selection?.excludeFamilies],
  );

  const excludedFileSet = useMemo(
    () =>
      new Set(
        (selection?.excludeFiles ?? [])
          .map((s) => s.replace(/\\/g, "/").replace(/^\/+/, "").trim().toLowerCase())
          .filter(Boolean),
      ),
    [selection?.excludeFiles],
  );

  const isWatch = req?.mode === "watch";
  const replaceOpposite = Boolean(selection?.replaceExistingOpposite);

  const preview = useMemo(() => {
    if (!analysis || !selection) {
      return { selectedCount: 0, skippedCount: 0, replaceCount: 0 };
    }
    let selectedCount = 0;
    const selectedFamilies = new Set<string>();
    for (const g of familyGroups) {
      const famExcluded =
        excludedFamSet.has(g.key) || g.files.some((f) => excludedFamSet.has(f.familyKey));
      if (famExcluded) continue;
      let groupSelected = 0;
      for (const f of g.files) {
        if (!excludedFileSet.has(normalizeExcludedFileKey(f))) {
          groupSelected += 1;
        }
      }
      if (groupSelected > 0) {
        selectedCount += groupSelected;
        selectedFamilies.add(g.key);
      }
    }
    let replaceCount = 0;
    if (!isWatch && replaceOpposite && selection.varStaticMode !== "both") {
      const replaceIds = new Set<string>();
      for (const c of analysis.varStaticConflicts) {
        if (!selectedFamilies.has(c.familyKey)) continue;
        if (selection.varStaticMode === "variable") {
          for (const id of c.existingStaticIds) replaceIds.add(id);
        } else if (selection.varStaticMode === "static") {
          for (const id of c.existingVariableIds) replaceIds.add(id);
        }
      }
      replaceCount = replaceIds.size;
    }
    return {
      selectedCount,
      skippedCount: Math.max(0, analysis.totalFiles - selectedCount),
      replaceCount,
    };
  }, [analysis, selection, familyGroups, excludedFamSet, excludedFileSet, isWatch, replaceOpposite]);

  const matchingGroups = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return familyGroups;
    return familyGroups.filter(
      (g) =>
        g.label.toLowerCase().includes(q) ||
        g.files.some((f) => f.name.toLowerCase().includes(q)),
    );
  }, [familyGroups, deferredQuery]);

  const open = Boolean(req && analysis && selection);
  if (!open || !req || !analysis || !selection) {
    return (
      <Dialog open={false} onOpenChange={() => undefined}>
        <DialogContent />
      </Dialog>
    );
  }

  const hasConflicts = analysis.varStaticConflicts.length > 0;
  const hasFormatConflicts = analysis.formatConflicts.length > 0;
  const hasCrossLibrary = analysis.varStaticConflicts.some(
    (c) => c.existingVariableIds.length > 0 || c.existingStaticIds.length > 0,
  );
  const anyBatchHasVariable = analysis.varStaticConflicts.some((c) => c.batchVariableCount > 0);
  const sizeKb = Math.max(1, Math.round(analysis.totalBytes / 1024));

  const setVarStaticMode = (mode: VarStaticMode) => {
    setSelection((prev) => (prev ? { ...prev, varStaticMode: mode } : prev));
  };

  const setFormatDedupeMode = (mode: FormatDedupeMode) => {
    setSelection((prev) => (prev ? { ...prev, formatDedupeMode: mode } : prev));
  };

  const toggleFormat = (fmt: FontFileFormat) => {
    setSelection((prev) =>
      prev
        ? { ...prev, formats: { ...prev.formats, [fmt]: !prev.formats[fmt] } }
        : prev,
    );
  };

  const applyPreset = (preset: ImportPresetId) => {
    setSelection((prev) => {
      const next = presetSelection(analysis, preset);
      return prev
        ? { ...next, autoActivate: prev.autoActivate, saveAsDefault: prev.saveAsDefault }
        : next;
    });
  };
  const currentPreset = activeImportPreset(analysis, selection);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resolveImportOptions(null);
      }}
    >
      <DialogContent className="max-w-lg" data-testid="import-options-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderInput className="size-4 text-primary" />
            {isWatch ? "Watch folder import rules" : "Import local fonts"}
          </DialogTitle>
          <DialogDescription>
            {analysis.totalFiles.toLocaleString()} font file
            {analysis.totalFiles === 1 ? "" : "s"} across {analysis.familyCount.toLocaleString()}{" "}
            {analysis.familyCount === 1 ? "family" : "families"}
            {analysis.totalBytes > 0 ? ` (${sizeKb.toLocaleString()} KB)` : ""}.
            {req.folderLabel ? ` Source: ${req.folderLabel}.` : ""}
          </DialogDescription>
        </DialogHeader>

        {/* Clear differentiation between Watch Folder (live link in place) and Upload (copy to library) */}
        <div
          data-testid="import-mode-banner"
          className="flex items-start gap-2.5 rounded-lg border border-border bg-secondary/50 px-3 py-2 text-xs"
        >
          {isWatch ? (
            <FolderSearch className="mt-0.5 size-4 shrink-0 text-primary" />
          ) : (
            <Upload className="mt-0.5 size-4 shrink-0 text-primary" />
          )}
          <div className="min-w-0">
            <div className="font-semibold text-foreground">
              {isWatch
                ? "Watch Folder (Live Link — files stay in place)"
                : "Upload Copy → Documents → Fonths → Uploads"}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {isWatch
                ? "Nothing is copied. Future fonts added to this folder will automatically follow these rules."
                : "Copies selected files into your Fonths library. Does not watch the source folder for future changes."}
            </div>
          </div>
        </div>

        <div className="max-h-[54vh] space-y-3.5 overflow-y-auto pr-1">
          {hasConflicts ? (
            <section className="space-y-2 rounded-lg border border-border bg-secondary/40 p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Layers className="size-3.5 text-primary" />
                Variable &amp; Static files detected ({analysis.varStaticConflicts.length.toLocaleString()}{" "}
                {analysis.varStaticConflicts.length === 1 ? "family" : "families"})
              </div>
              <div
                data-testid="import-conflicts-list"
                className="max-h-44 space-y-1 overflow-y-auto pr-1 text-[11px] text-muted-foreground"
              >
                {(showAllConflicts
                  ? analysis.varStaticConflicts
                  : analysis.varStaticConflicts.slice(0, 80)
                ).map((c) => {
                  const parts: string[] = [];
                  if (c.batchVariableCount) parts.push(`${c.batchVariableCount} variable`);
                  if (c.batchStaticCount) parts.push(`${c.batchStaticCount} static`);
                  if (c.existingVariableIds.length) {
                    parts.push(`${c.existingVariableIds.length} variable already in library`);
                  }
                  if (c.existingStaticIds.length) {
                    parts.push(`${c.existingStaticIds.length} static already in library`);
                  }
                  return (
                    <div key={c.familyKey} className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-medium text-foreground">{c.familyLabel}</span>
                      <span className="shrink-0">{parts.join(" · ")}</span>
                    </div>
                  );
                })}
                {analysis.varStaticConflicts.length > 80 && !showAllConflicts ? (
                  <button
                    type="button"
                    data-testid="import-conflicts-show-all"
                    className="mt-1 w-full rounded border border-border py-1 text-center text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    onClick={() => setShowAllConflicts(true)}
                  >
                    Show all {analysis.varStaticConflicts.length.toLocaleString()} families
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-3">
                {(
                  [
                    {
                      mode: "variable" as const,
                      title: anyBatchHasVariable ? "Variable only" : "Keep Variable",
                      hint: anyBatchHasVariable
                        ? "Recommended · 1 flexible file"
                        : "Skip incoming static",
                    },
                    {
                      mode: "static" as const,
                      title: "Static only",
                      hint: "Fixed-weight files only",
                    },
                    {
                      mode: "both" as const,
                      title: "Both",
                      hint: "Load variable & static",
                    },
                  ]
                ).map((opt) => {
                  const active = selection.varStaticMode === opt.mode;
                  return (
                    <button
                      key={opt.mode}
                      type="button"
                      data-testid={`import-var-mode-${opt.mode}`}
                      onClick={() => setVarStaticMode(opt.mode)}
                      className={cn(
                        "rounded-md border px-2.5 py-2 text-left transition-colors",
                        active
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-background/60 text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                      )}
                    >
                      <div className="text-xs font-semibold leading-tight">{opt.title}</div>
                      <div className="mt-0.5 text-[10px] leading-tight opacity-80">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>

              {hasCrossLibrary && !isWatch && selection.varStaticMode !== "both" ? (
                <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-foreground">
                  <input
                    type="checkbox"
                    className="size-3.5 accent-primary"
                    checked={selection.replaceExistingOpposite}
                    onChange={(e) =>
                      setSelection((prev) =>
                        prev ? { ...prev, replaceExistingOpposite: e.target.checked } : prev,
                      )
                    }
                  />
                  <span>
                    Replace existing{" "}
                    {selection.varStaticMode === "variable" ? "static" : "variable"} faces in
                    library
                    {preview.replaceCount > 0 ? ` (${preview.replaceCount})` : ""}
                  </span>
                </label>
              ) : null}
            </section>
          ) : null}

          {hasFormatConflicts || isWatch ? (
            <section
              data-testid="import-format-conflicts"
              className="space-y-2 rounded-lg border border-border bg-secondary/40 p-3"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Layers className="size-3.5 text-primary" />
                {hasFormatConflicts ? (
                  <>
                    Duplicate formats detected ({analysis.formatConflicts.length.toLocaleString()}{" "}
                    {analysis.formatConflicts.length === 1 ? "family" : "families"})
                  </>
                ) : (
                  "Format priority (same typeface cut)"
                )}
              </div>
              {hasFormatConflicts ? (
                <div
                  data-testid="import-format-conflicts-list"
                  className="max-h-32 space-y-1 overflow-y-auto pr-1 text-[11px] text-muted-foreground"
                >
                  {(showAllFormatConflicts
                    ? analysis.formatConflicts
                    : analysis.formatConflicts.slice(0, 80)
                  ).map((c) => (
                    <div key={c.familyKey} className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-medium text-foreground">{c.familyLabel}</span>
                      <span className="shrink-0 uppercase">
                        {c.formats.join(" · ")}
                        {c.duplicateFaceCount > 1 ? ` (${c.duplicateFaceCount} cuts)` : ""}
                      </span>
                    </div>
                  ))}
                  {analysis.formatConflicts.length > 80 && !showAllFormatConflicts ? (
                    <button
                      type="button"
                      data-testid="import-format-conflicts-show-all"
                      className="mt-1 w-full rounded border border-border py-1 text-center text-[11px] font-medium text-muted-foreground hover:text-foreground"
                      onClick={() => setShowAllFormatConflicts(true)}
                    >
                      Show all {analysis.formatConflicts.length.toLocaleString()} families
                    </button>
                  ) : null}
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  If the same cut appears in multiple formats now or later, keep only the highest-priority format.
                </p>
              )}

              <div className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-3">
                {(
                  [
                    {
                      mode: "prefer-ttf" as const,
                      title: "Prefer TTF",
                      hint: "Recommended · TTF → OTF → WOFF2",
                    },
                    {
                      mode: "prefer-otf" as const,
                      title: "Prefer OTF",
                      hint: "OTF → TTF → WOFF2",
                    },
                    {
                      mode: "keep-all" as const,
                      title: "Keep all",
                      hint: "Load every checked format",
                    },
                  ]
                ).map((opt) => {
                  const active = (selection.formatDedupeMode ?? "prefer-ttf") === opt.mode;
                  return (
                    <button
                      key={opt.mode}
                      type="button"
                      data-testid={`import-format-dedupe-${opt.mode}`}
                      onClick={() => setFormatDedupeMode(opt.mode)}
                      className={cn(
                        "rounded-md border px-2.5 py-2 text-left transition-colors",
                        active
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-background/60 text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                      )}
                    >
                      <div className="text-xs font-semibold leading-tight">{opt.title}</div>
                      <div className="mt-0.5 text-[10px] leading-tight opacity-80">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          <section className="space-y-2.5 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">What to import</span>
              <div className="flex flex-wrap items-center gap-1 text-[11px]" role="group" aria-label="Import presets">
                <button
                  type="button"
                  data-testid="import-preset-smart"
                  aria-pressed={currentPreset === "smart"}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 font-medium transition-colors",
                    currentPreset === "smart"
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => applyPreset("smart")}
                >
                  Smart (Recommended)
                </button>
                {analysis.staticCount > 0 && analysis.hasDesktop ? (
                  <button
                    type="button"
                    data-testid="import-preset-static-desktop"
                    aria-pressed={currentPreset === "static-desktop"}
                    className={cn(
                      "rounded-full px-2.5 py-0.5 font-medium transition-colors",
                      currentPreset === "static-desktop"
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-muted-foreground hover:text-foreground",
                    )}
                    onClick={() => applyPreset("static-desktop")}
                  >
                    Static Desktop
                  </button>
                ) : null}
                <button
                  type="button"
                  data-testid="import-preset-all"
                  aria-pressed={currentPreset === "all"}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 font-medium transition-colors",
                    currentPreset === "all"
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => applyPreset("all")}
                >
                  All Files
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Font kinds
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                {analysis.variableCount > 0 ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-foreground">
                    <input
                      type="checkbox"
                      data-testid="import-kind-variable"
                      className="size-3.5 accent-primary"
                      checked={selection.includeVariable}
                      onChange={(e) =>
                        setSelection((prev) =>
                          prev ? { ...prev, includeVariable: e.target.checked } : prev,
                        )
                      }
                    />
                    <span>Variable ({analysis.variableCount})</span>
                  </label>
                ) : null}
                {analysis.staticCount > 0 ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-foreground">
                    <input
                      type="checkbox"
                      data-testid="import-kind-static"
                      className="size-3.5 accent-primary"
                      checked={selection.includeStatic}
                      onChange={(e) =>
                        setSelection((prev) =>
                          prev ? { ...prev, includeStatic: e.target.checked } : prev,
                        )
                      }
                    />
                    <span>Static ({analysis.staticCount})</span>
                  </label>
                ) : null}
                {analysis.italicCount > 0 ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-foreground">
                    <input
                      type="checkbox"
                      data-testid="import-kind-italic"
                      className="size-3.5 accent-primary"
                      checked={selection.includeItalic}
                      onChange={(e) =>
                        setSelection((prev) =>
                          prev ? { ...prev, includeItalic: e.target.checked } : prev,
                        )
                      }
                    />
                    <span>Italic / Oblique ({analysis.italicCount})</span>
                  </label>
                ) : null}
              </div>
            </div>

            <div className="space-y-1.5 border-t border-border/60 pt-2">
              <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                File formats
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                {analysis.presentFormats.map((fmt) => {
                  const meta = FORMAT_LABELS[fmt];
                  return (
                    <label
                      key={fmt}
                      className="flex cursor-pointer items-center gap-1.5 text-foreground"
                    >
                      <input
                        type="checkbox"
                        data-testid={`import-fmt-${fmt}`}
                        className="size-3.5 accent-primary"
                        checked={selection.formats[fmt]}
                        onChange={() => toggleFormat(fmt)}
                      />
                      <span>
                        {meta.label} ({analysis.formats[fmt]})
                      </span>
                      {meta.badge ? (
                        <span className="rounded bg-secondary px-1 py-0.5 text-[10px] text-muted-foreground">
                          {meta.badge}
                        </span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
              {analysis.hasDesktop && analysis.hasWebOnly ? (
                <p className="text-[11px] text-muted-foreground">
                  Web-only WOFF/WOFF2 formats are unchecked by default because desktop TTF/OTF files
                  are present.
                </p>
              ) : null}
              {(selection.formats.woff2 && analysis.formats.woff2 > 0) ||
              (selection.formats.woff && analysis.formats.woff > 0) ? (
                <p
                  data-testid="import-woff-unpack-note"
                  className="rounded border border-border/60 bg-secondary/40 px-2.5 py-1.5 text-[11px] text-muted-foreground"
                >
                  Web fonts (.woff2 / .woff) are losslessly unpacked into temporary desktop copies when
                  activated for Windows — your original files on disk are never modified. Format
                  priority: TTF &gt; OTF &gt; TTC &gt; WOFF2 &gt; WOFF.
                </p>
              ) : null}
            </div>

              {preview.skippedCount > 0 ? (
                <div className="rounded bg-secondary/60 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  Keeping <strong className="text-foreground">{preview.selectedCount.toLocaleString()}</strong>{" "}
                  · Skipping <strong className="text-foreground">{preview.skippedCount.toLocaleString()}</strong>{" "}
                  file{preview.skippedCount === 1 ? "" : "s"} based on your filters.
                </div>
              ) : null}
            </section>

          {familyGroups.length > 0 ? (() => {
            const MAX_RENDER = 150;
            const visibleGroups = showAllFamilies ? matchingGroups : matchingGroups.slice(0, MAX_RENDER);

            const toggleFamilyChecked = (group: (typeof familyGroups)[number], check: boolean) => {
              const keysToToggle = new Set<string>([
                group.key,
                ...group.files.map((f) => f.familyKey),
              ]);
              const groupFileKeys = new Set(group.files.map((f) => normalizeExcludedFileKey(f)));
              setSelection((prev) => {
                if (!prev) return prev;
                const nextFam = new Set(
                  (prev.excludeFamilies ?? []).map(normalizeImportFamilyKey).filter(Boolean),
                );
                const nextFiles = new Set(
                  (prev.excludeFiles ?? []).map((s) => s.replace(/\\/g, "/").replace(/^\/+/, "").trim().toLowerCase()).filter(Boolean),
                );
                if (check) {
                  for (const k of keysToToggle) nextFam.delete(k);
                  for (const fk of groupFileKeys) nextFiles.delete(fk);
                } else {
                  for (const k of keysToToggle) nextFam.add(k);
                }
                return {
                  ...prev,
                  excludeFamilies: Array.from(nextFam),
                  excludeFiles: Array.from(nextFiles),
                };
              });
            };

            const toggleFileChecked = (file: ClassifiedFontFile, groupKey: string, check: boolean) => {
              const fileKey = normalizeExcludedFileKey(file);
              setSelection((prev) => {
                if (!prev) return prev;
                const nextFam = new Set(
                  (prev.excludeFamilies ?? []).map(normalizeImportFamilyKey).filter(Boolean),
                );
                const nextFiles = new Set(
                  (prev.excludeFiles ?? []).map((s) => s.replace(/\\/g, "/").replace(/^\/+/, "").trim().toLowerCase()).filter(Boolean),
                );
                if (check) {
                  nextFam.delete(groupKey);
                  nextFam.delete(file.familyKey);
                  nextFiles.delete(fileKey);
                } else {
                  nextFiles.add(fileKey);
                }
                return {
                  ...prev,
                  excludeFamilies: Array.from(nextFam),
                  excludeFiles: Array.from(nextFiles),
                };
              });
            };

            return (
              <section
                data-testid="import-fonts-checklist"
                className="space-y-2 rounded-lg border border-border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    Fonts to import ({matchingGroups.length.toLocaleString()})
                  </span>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      data-testid="import-select-all"
                      className="rounded bg-secondary px-2 py-0.5 font-medium text-foreground hover:bg-secondary/80"
                      onClick={() =>
                        setSelection((prev) =>
                          prev ? { ...prev, excludeFamilies: [], excludeFiles: [], clearExcludedFamilies: true } : prev,
                        )
                      }
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      data-testid="import-deselect-all"
                      className="rounded bg-secondary px-2 py-0.5 font-medium text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        setSelection((prev) =>
                          prev
                            ? {
                                ...prev,
                                excludeFamilies: familyGroups.map((g) => g.key),
                              }
                            : prev,
                        )
                      }
                    >
                      Deselect all
                    </button>
                  </div>
                </div>

                {familyGroups.length > 4 ? (
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                    <Input
                      value={fontQuery}
                      onChange={(e) => setFontQuery(e.target.value)}
                      data-testid="import-font-search"
                      placeholder="Filter families or files…"
                      className="h-7 pl-8 text-xs"
                    />
                  </div>
                ) : null}

                <div className="max-h-44 space-y-1 overflow-y-auto pr-1 text-xs">
                  {visibleGroups.map((group) => {
                    const expanded = expandedFamilies.has(group.key);
                    const famExcluded =
                      excludedFamSet.has(group.key) ||
                      group.files.some((f) => excludedFamSet.has(f.familyKey));
                    const activeCount = famExcluded
                      ? 0
                      : group.files.filter((f) => !excludedFileSet.has(normalizeExcludedFileKey(f))).length;
                    const allChecked = activeCount === group.files.length;
                    const partial = activeCount > 0 && activeCount < group.files.length;
                    return (
                      <div key={group.key} className="rounded border border-border/60 bg-background/40">
                        <div className="flex items-center gap-2 px-2 py-1.5">
                          <input
                            type="checkbox"
                            aria-label={`Toggle ${group.label}`}
                            data-testid={`import-family-toggle-${group.key}`}
                            className="size-3.5 accent-primary"
                            checked={allChecked}
                            ref={(el) => {
                              if (el) el.indeterminate = partial;
                            }}
                            onChange={(e) => toggleFamilyChecked(group, e.target.checked)}
                          />
                          <button
                            type="button"
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                            onClick={() =>
                              setExpandedFamilies((prev) => {
                                const next = new Set(prev);
                                if (next.has(group.key)) next.delete(group.key);
                                else next.add(group.key);
                                return next;
                              })
                            }
                          >
                            {expanded ? (
                              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span className="truncate font-medium text-foreground">{group.label}</span>
                            {group.vfCount > 0 ? (
                              <span className="rounded bg-primary/15 px-1 py-0.5 text-[10px] font-medium text-primary">
                                VF
                              </span>
                            ) : null}
                            <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                              {activeCount}/{group.files.length}
                            </span>
                          </button>
                        </div>
                        {expanded ? (
                          <div className="space-y-1 border-t border-border/50 bg-secondary/20 px-3 py-1.5">
                            {group.files.map((file) => {
                              const fKey = normalizeExcludedFileKey(file);
                              const fileChecked = !famExcluded && !excludedFileSet.has(fKey);
                              const kb = Math.max(1, Math.round(file.size / 1024));
                              return (
                                <label
                                  key={`${file.index}:${fKey}`}
                                  className="flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground hover:text-foreground"
                                >
                                  <input
                                    type="checkbox"
                                    className="size-3 accent-primary"
                                    checked={fileChecked}
                                    onChange={(e) =>
                                      toggleFileChecked(file, group.key, e.target.checked)
                                    }
                                  />
                                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                                  <span className="shrink-0 uppercase opacity-75">{file.ext}</span>
                                  <span className="shrink-0 font-mono tabular-nums opacity-75">
                                    {kb.toLocaleString()} KB
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                  {matchingGroups.length > MAX_RENDER && !showAllFamilies ? (
                    <button
                      type="button"
                      className="w-full rounded border border-border py-1 text-center text-[11px] font-medium text-muted-foreground hover:text-foreground"
                      onClick={() => setShowAllFamilies(true)}
                    >
                      Show all {matchingGroups.length.toLocaleString()} families
                    </button>
                  ) : null}
                </div>
              </section>
            );
          })() : null}

          <div className="space-y-1.5 px-1 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                data-testid="import-auto-activate"
                className="size-3.5 accent-primary"
                checked={selection.autoActivate}
                onChange={(e) =>
                  setSelection((prev) =>
                    prev ? { ...prev, autoActivate: e.target.checked } : prev,
                  )
                }
              />
              <span>
                {isWatch
                  ? "Auto-activate fonts in this watched folder"
                  : "Auto-activate imported fonts right away"}
              </span>
            </label>
            <div className="flex items-center gap-1.5">
              <label className="flex cursor-pointer items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  data-testid="import-auto-lookup"
                  className="size-3.5 accent-primary"
                  checked={Boolean(selection.autoLookupMetadata)}
                  onChange={(e) =>
                    setSelection((prev) =>
                      prev ? { ...prev, autoLookupMetadata: e.target.checked } : prev,
                    )
                  }
                />
                <span>
                  Auto-lookup &amp; correct metadata (non-destructive)
                </span>
              </label>
              <HelpTip label={METADATA_LOOKUP_GUIDE_TIP} side="top" wide>
                <button
                  type="button"
                  className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                  aria-label="About non-destructive metadata lookup and untrusted sources"
                >
                  <CircleHelp className="size-3.5" />
                </button>
              </HelpTip>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
              <input
                type="checkbox"
                data-testid="import-save-default"
                className="size-3.5 accent-primary"
                checked={Boolean(selection.saveAsDefault)}
                onChange={(e) =>
                  setSelection((prev) =>
                    prev ? { ...prev, saveAsDefault: e.target.checked } : prev,
                  )
                }
              />
              <span>Remember these smart choices as my default</span>
            </label>
            {isWatch && (req.initialRule?.excludeFamilies?.length ?? 0) > 0 ? (
              <label className="flex cursor-pointer items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  data-testid="import-clear-excluded"
                  className="size-3.5 accent-primary"
                  checked={Boolean(selection.clearExcludedFamilies)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setSelection((prev) =>
                      prev
                        ? {
                            ...prev,
                            clearExcludedFamilies: checked,
                            ...(checked ? { excludeFamilies: [], excludeFiles: [] } : {}),
                          }
                        : prev,
                    );
                  }}
                />
                <span>
                  Include {req.initialRule!.excludeFamilies!.length.toLocaleString()} previously
                  skipped{" "}
                  {req.initialRule!.excludeFamilies!.length === 1 ? "family" : "families"}
                </span>
              </label>
            ) : null}
          </div>
        </div>

        <div className="fm-dialog-footer mt-4">
          <Button type="button" variant="ghost" onClick={() => resolveImportOptions(null)}>
            Cancel
          </Button>
          <Button
            type="button"
            data-testid="import-options-confirm"
            disabled={preview.selectedCount === 0}
            onClick={() => resolveImportOptions(selection)}
          >
            {isWatch ? "Watch & link" : "Import"} {preview.selectedCount.toLocaleString()} of{" "}
            {analysis.totalFiles.toLocaleString()} file
            {analysis.totalFiles === 1 ? "" : "s"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
