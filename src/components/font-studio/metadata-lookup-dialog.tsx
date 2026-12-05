import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CircleHelp, ExternalLink, Globe, Search, Sparkles } from "lucide-react";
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
import { HelpTip } from "./help-tip";
import { fontDisplayName } from "@/lib/fonts/axes";
import {
  hasFieldCorrection,
  METADATA_LOOKUP_GUIDE_TIP,
  previewBatchMetadataLookup,
  TRUSTED_WEB_PROVIDERS,
} from "@/lib/fonts/metadata-lookup";
import { openTrustedFontSearch } from "@/lib/fonts/native-parse";
import { useFontStore } from "@/lib/fonts/store";
import type { FontMetadataCorrection } from "@/lib/fonts/types";
import { cn } from "@/lib/utils";

export interface MetadataLookupPreviewRequest {
  title: string;
  ids?: string[];
}

type Listener = (req: MetadataLookupPreviewRequest | null) => void;
let currentReq: MetadataLookupPreviewRequest | null = null;
const listeners = new Set<Listener>();

function emit(next: MetadataLookupPreviewRequest | null) {
  currentReq = next;
  for (const fn of listeners) fn(next);
}

/** Open the non-destructive Batch / Watched Folder Metadata Lookup preview dialog. */
// eslint-disable-next-line react-refresh/only-export-components
export function openMetadataLookupPreview(req: MetadataLookupPreviewRequest) {
  emit(req);
}

function sourceBadgeLabel(source: FontMetadataCorrection["source"]) {
  if (source === "google-catalog") return "Google Fonts";
  if (source === "curated-catalog") return "Curated catalog";
  if (source === "trusted-web") return "Trusted web";
  if (source === "manual") return "Manual override";
  return "OpenType rules";
}

export function MetadataLookupDialog() {
  const [req, setReq] = useState<MetadataLookupPreviewRequest | null>(currentReq);
  const [tab, setTab] = useState<"changes" | "untrusted" | "unmatched">("changes");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [deselected, setDeselected] = useState<Set<string>>(new Set());
  const [webBusy, setWebBusy] = useState(false);

  const localFonts = useFontStore((s) => s.localFonts);
  const googleFonts = useFontStore((s) => s.googleFonts);
  const metadataCorrections = useFontStore((s) => s.metadataCorrections);
  const applyMetadataCorrectionsBatch = useFontStore((s) => s.applyMetadataCorrectionsBatch);
  const lookupWebMetadataForIds = useFontStore((s) => s.lookupWebMetadataForIds);
  const resetMetadataCorrections = useFontStore((s) => s.resetMetadataCorrections);

  useEffect(() => {
    const fn: Listener = (next) => {
      setReq(next);
      setTab("changes");
      setSearch("");
      setDeselected(new Set());
      setWebBusy(false);
    };
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);

  const preview = useMemo(() => {
    if (!req) return null;
    const onlyIds = req.ids?.length ? new Set(req.ids) : undefined;
    return previewBatchMetadataLookup(localFonts, googleFonts, metadataCorrections, onlyIds);
  }, [req, localFonts, googleFonts, metadataCorrections]);

  const filteredItems = useMemo(() => {
    if (!preview) return [];
    const base =
      tab === "untrusted"
        ? preview.items.filter((it) => Boolean(it.untrustedSource))
        : tab === "changes"
          ? preview.items
          : [];
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (it) =>
        it.font.family.toLowerCase().includes(q) ||
        fontDisplayName(it.font).toLowerCase().includes(q) ||
        (it.untrustedSource?.toLowerCase().includes(q) ?? false) ||
        (it.correction.foundry?.toLowerCase().includes(q) ?? false),
    );
  }, [preview, tab, deferredSearch]);

  const filteredUnmatched = useMemo(() => {
    if (!preview || tab !== "unmatched") return [];
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return preview.unmatchedFonts;
    return preview.unmatchedFonts.filter(
      (f) =>
        f.family.toLowerCase().includes(q) ||
        fontDisplayName(f).toLowerCase().includes(q) ||
        (f.foundry?.toLowerCase().includes(q) ?? false),
    );
  }, [preview, tab, deferredSearch]);

  const checkedItems = useMemo(() => {
    if (!preview) return [];
    return preview.items.filter(
      (it) => !deselected.has(it.font.id) && (it.diff.length > 0 || Boolean(it.untrustedSource)),
    );
  }, [preview, deselected]);

  const scopedExistingCount = useMemo(() => {
    const scopeIds = req?.ids?.length ? new Set(req.ids) : null;
    let count = 0;
    for (const [id, entry] of Object.entries(metadataCorrections)) {
      if (scopeIds && !scopeIds.has(id)) continue;
      if (hasFieldCorrection(entry) || Boolean(entry.untrustedSource)) count += 1;
    }
    return count;
  }, [req?.ids, metadataCorrections]);

  function close() {
    emit(null);
  }

  function handleApply() {
    if (!checkedItems.length) {
      close();
      return;
    }
    const batch: Record<string, FontMetadataCorrection> = {};
    for (const item of checkedItems) {
      batch[item.font.id] = item.correction;
    }
    const applied = applyMetadataCorrectionsBatch(batch);
    const untrustedChecked = checkedItems.filter((it) => Boolean(it.untrustedSource)).length;
    toast.success(`Applied ${applied.toLocaleString()} metadata correction${applied === 1 ? "" : "s"}`, {
      id: "metadata-lookup-applied",
      description: `${untrustedChecked ? `${untrustedChecked.toLocaleString()} untrusted source warning${untrustedChecked === 1 ? "" : "s"} · ` : ""}Original files and parsed metadata stay untouched.`,
    });
    close();
  }

  function handleCheckLiveWeb() {
    if (!preview || webBusy) return;
    const ids = (preview.unmatchedFonts.length ? preview.unmatchedFonts.map((f) => f.id) : req?.ids) ?? [];
    setWebBusy(true);
    void lookupWebMetadataForIds(ids.length ? ids : undefined)
      .then((res) => {
        if (res.corrected > 0) {
          toast.success(
            `Verified ${res.corrected.toLocaleString()} font${res.corrected === 1 ? "" : "s"} online`,
            {
              description: "Updated via official Google Fonts & Fontsource APIs. Review changes above.",
            },
          );
        } else {
          toast.message("No additional matches found via live web APIs", {
            description: "Check the Unmatched tab to verify remaining fonts on trusted foundries.",
          });
        }
      })
      .finally(() => setWebBusy(false));
  }

  return (
    <Dialog open={Boolean(req)} onOpenChange={(next) => !next && close()}>
      <DialogContent className="max-w-2xl" data-testid="metadata-lookup-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <span>{req?.title ?? "Metadata lookup preview"}</span>
            <HelpTip label={METADATA_LOOKUP_GUIDE_TIP} side="bottom" wide>
              <button
                type="button"
                className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                aria-label="About non-destructive metadata lookup and untrusted sources"
              >
                <CircleHelp className="size-3.5" />
              </button>
            </HelpTip>
          </DialogTitle>
          <DialogDescription>
            {preview
              ? `Scanned ${preview.scanned.toLocaleString()} font${preview.scanned === 1 ? "" : "s"} · ${preview.corrected.toLocaleString()} field update${preview.corrected === 1 ? "" : "s"}${preview.untrusted ? ` · ${preview.untrusted.toLocaleString()} untrusted source warning${preview.untrusted === 1 ? "" : "s"}` : ""}. Review changes below — originals and personal notes are preserved.`
              : "Review non-destructive metadata improvements before applying."}
          </DialogDescription>
        </DialogHeader>

        {preview ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-md bg-secondary p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTab("changes")}
                  className={cn(
                    "h-7 rounded px-2.5 font-medium transition-colors",
                    tab === "changes"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Changes ({preview.items.length.toLocaleString()})
                </button>
                {preview.untrusted > 0 ? (
                  <button
                    type="button"
                    onClick={() => setTab("untrusted")}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded px-2.5 font-medium transition-colors",
                      tab === "untrusted"
                        ? "bg-background text-amber-600 shadow-sm dark:text-amber-300"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <AlertTriangle className="size-3" />
                    Untrusted warnings ({preview.untrusted.toLocaleString()})
                  </button>
                ) : null}
                {preview.unmatchedFonts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setTab("unmatched")}
                    className={cn(
                      "h-7 rounded px-2.5 font-medium transition-colors",
                      tab === "unmatched"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Unmatched ({preview.unmatchedFonts.length.toLocaleString()})
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={webBusy || preview.scanned === 0}
                  data-testid="metadata-lookup-web-btn"
                  className="h-7 px-2 text-[11px]"
                  onClick={handleCheckLiveWeb}
                >
                  <Globe className="size-3" />
                  {webBusy ? "Checking web…" : "Check live web APIs"}
                </Button>
                {tab !== "unmatched" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setDeselected(new Set())}
                      disabled={preview.items.length === 0}
                      className="rounded bg-secondary px-2 py-1 font-medium text-foreground hover:bg-secondary/80 disabled:opacity-40"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeselected(new Set(preview.items.map((it) => it.font.id)))}
                      disabled={preview.items.length === 0}
                      className="rounded bg-secondary px-2 py-1 font-medium text-muted-foreground hover:text-foreground disabled:opacity-40"
                    >
                      Deselect all
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {preview.items.length > 4 || preview.unmatchedFonts.length > 4 ? (
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter fonts, foundries, or source warnings…"
                  className="h-7 pl-8 text-xs"
                />
              </div>
            ) : null}

            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {tab === "unmatched" ? (
                filteredUnmatched.length === 0 ? (
                  <div className="rounded-md border border-border/60 bg-secondary/30 px-4 py-8 text-center text-xs text-muted-foreground">
                    No unmatched fonts in this filter.
                  </div>
                ) : (
                  filteredUnmatched.slice(0, 80).map((font) => (
                    <div
                      key={font.id}
                      className="space-y-1.5 rounded-md border border-border/70 bg-secondary/25 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">{fontDisplayName(font)}</span>
                        {font.foundry ? (
                          <span className="text-[11px] text-muted-foreground">{font.foundry}</span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {TRUSTED_WEB_PROVIDERS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => void openTrustedFontSearch(p.id, font.family)}
                            className="inline-flex h-6 items-center gap-1 rounded border border-border/80 bg-background/60 px-2 text-[10px] text-muted-foreground hover:border-border hover:text-foreground"
                          >
                            <span>{p.label}</span>
                            <ExternalLink className="size-2.5 opacity-70" />
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )
              ) : filteredItems.length === 0 ? (
                <div className="rounded-md border border-border/60 bg-secondary/30 px-4 py-8 text-center text-xs text-muted-foreground">
                  {preview.items.length === 0
                    ? "All scanned fonts already have accurate offline metadata."
                    : "No matching items for the current filter."}
                </div>
              ) : (
                filteredItems.slice(0, 120).map((item) => {
                  const checked = !deselected.has(item.font.id);
                  return (
                    <div
                      key={item.font.id}
                      className="space-y-1.5 rounded-md border border-border/70 bg-secondary/25 px-3 py-2 text-xs"
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-3.5 accent-primary"
                          checked={checked}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setDeselected((prev) => {
                              const next = new Set(prev);
                              if (on) next.delete(item.font.id);
                              else next.add(item.font.id);
                              return next;
                            });
                          }}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-foreground">
                              {fontDisplayName(item.font)}
                            </span>
                            <Badge variant="outline" className="text-[10px]">
                              {sourceBadgeLabel(item.correction.source)}
                            </Badge>
                            {item.untrustedSource ? (
                              <Badge
                                variant="outline"
                                className="border-amber-500/50 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                              >
                                {item.untrustedSource} warning
                              </Badge>
                            ) : null}
                          </div>

                          {item.diff.length > 0 ? (
                            <div className="grid gap-1 pt-0.5">
                              {item.diff.map((row) => (
                                <div
                                  key={row.field}
                                  className="flex flex-wrap items-center gap-1.5 text-[11px]"
                                >
                                  <span className="w-14 shrink-0 font-medium text-muted-foreground">
                                    {row.label}
                                  </span>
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
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-muted-foreground">{row.before}</span>
                                      <span className="text-muted-foreground/70">→</span>
                                      <span className="font-medium text-foreground">{row.after}</span>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : item.correction.reason ? (
                            <p className="text-[11px] text-muted-foreground">
                              {item.correction.reason}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              {tab !== "unmatched" && filteredItems.length > 120 ? (
                <p className="py-1 text-center text-[11px] text-muted-foreground">
                  Showing 120 of {filteredItems.length.toLocaleString()} items — Apply applies all{" "}
                  {checkedItems.length.toLocaleString()} selected fonts.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="fm-dialog-footer mt-4 flex items-center justify-between gap-2">
          <div>
            {scopedExistingCount > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={() => {
                  const n = resetMetadataCorrections(req?.ids);
                  toast.success(
                    `Reset ${n.toLocaleString()} correction${n === 1 ? "" : "s"} — originals restored and notes kept.`,
                  );
                  close();
                }}
              >
                {req?.ids?.length
                  ? `Reset folder (${scopedExistingCount.toLocaleString()})`
                  : `Reset all (${scopedExistingCount.toLocaleString()})`}
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              type="button"
              data-testid="metadata-lookup-apply-btn"
              disabled={!checkedItems.length}
              onClick={handleApply}
            >
              Apply {checkedItems.length.toLocaleString()} correction
              {checkedItems.length === 1 ? "" : "s"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
