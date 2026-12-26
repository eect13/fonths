import {
  Activity,
  AlertTriangle,
  Cpu,
  Download,
  Eraser,
  FolderOpen,
  Lock,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  applyDesktopPrefs,
  type ActivationMode,
  type CacheCleanScope,
  type DeleteMode,
} from "@/lib/desktop/prefs";
import { syncGoogleCdnFiles } from "@/lib/fonts/google-api";
import {
  cancelFontCacheClean,
  cleanFontCaches,
  getDiagnosticsSnapshot,
  getDWriteEngineInfo,
  listenFontCacheProgress,
  purgeNonGoogleFonts,
  reconcileHkcuSession,
  scanFontCaches,
  verifyAllGoogleFiles,
  type DiagnosticsSnapshot,
  type DWriteEngineInfo,
  type FontCacheProgressEvent,
  type FontCacheScanResult,
  type GoogleIntegrityReport,
  type PurgeNonGoogleResult,
} from "@/lib/fonts/native-parse";
import {
  openFontCacheRestartPrompt,
  subscribeFontCacheRestarted,
} from "@/lib/fonts/font-cache-prompt";
import { refreshWatchedFolders } from "@/lib/fonts/watch-folder";
import {
  armDocsVfSyncOwnership,
  clearDocsVfSyncCancelPending,
  didDocsVfSyncCancelToast,
  getGdiSessionState,
  openActivatedFolder,
  peekDocsVfSyncCancelPending,
  repairIncompleteFamilies,
  syncDocumentsVfPolicy,
  syncManagedDocumentsRoot,
  type GdiSessionState,
} from "@/lib/fonts/os-activate";
import { docsCancelToastAction } from "@/lib/fonts/docs-cancel-toast-action";
import { exportLibraryBackup, importLibraryBackup } from "@/lib/fonts/backup";
import { formatBytes } from "@/lib/fonts/hash";
import { useFontStore, visibleSettledFamilies } from "@/lib/fonts/store";
import { APP_VERSION } from "@/version";
import { toast } from "sonner";
import { useUiDensity, type UiDensity } from "@/lib/ui-density";

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function DesktopSettings() {
  const prefs = useFontStore((s) => s.desktopPrefs);
  const setDesktopPrefs = useFontStore((s) => s.setDesktopPrefs);
  const liveCount = useFontStore((s) => s.activated.length);
  const googleCount = useFontStore((s) => s.googleFonts.length);
  const uploadCount = useFontStore((s) => s.localFonts.length);
  const diskCount = useFontStore((s) => s.diskFamilies.length);
  const settledFamilies = useFontStore((s) => s.settledFamilies);
  const diskFamilySet = useFontStore((s) => s.diskFamilySet);
  const sessionSettledSet = useFontStore((s) => s.sessionSettledSet);
  const visibleSettled = visibleSettledFamilies(settledFamilies, diskFamilySet, sessionSettledSet);
  const offlineWatchIds = useFontStore((s) => s.offlineWatchIds);
  const diskHealth = useFontStore((s) => s.diskHealth);
  const { density, setDensity } = useUiDensity();
  const [open, setOpen] = useState(false);
  const [engineInfo, setEngineInfo] = useState<DWriteEngineInfo | null>(null);
  const [gdiState, setGdiState] = useState<GdiSessionState | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsSnapshot | null>(null);
  const [refreshingDiag, setRefreshingDiag] = useState(false);
  const [reconcilingHkcu, setReconcilingHkcu] = useState(false);
  const [optimizeConfirmOpen, setOptimizeConfirmOpen] = useState(false);
  const [cacheStage, setCacheStage] = useState<"idle" | "scanning" | "cleaning">("idle");
  const [cancellingCacheClean, setCancellingCacheClean] = useState(false);
  const [cacheProgress, setCacheProgress] = useState<FontCacheProgressEvent | null>(null);
  const [cachePreview, setCachePreview] = useState<FontCacheScanResult | null>(null);
  const [syncingCdn, setSyncingCdn] = useState(false);
  const [verifyingGoogle, setVerifyingGoogle] = useState(false);
  const [repairingIncomplete, setRepairingIncomplete] = useState(false);
  const [verifyReport, setVerifyReport] = useState<GoogleIntegrityReport | null>(null);
  const [purgingNonGoogle, setPurgingNonGoogle] = useState(false);
  const [purgePreview, setPurgePreview] = useState<PurgeNonGoogleResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateResult, setUpdateResult] = useState<{
    status: "up-to-date" | "available" | "error";
    latestVersion?: string;
    url?: string;
    message: string;
  } | null>(null);

  const handleCheckUpdates = useCallback(async () => {
    setCheckingUpdates(true);
    try {
      const res = await fetch("https://api.github.com/repos/eect13/fonths/releases/latest", {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
      const data = (await res.json()) as { tag_name?: string; html_url?: string };
      const tag = String(data.tag_name ?? "").trim();
      const latest = tag.replace(/^v/i, "");
      if (!latest) throw new Error("Missing release tag");
      const rawUrl = String(data.html_url ?? "");
      const safeUrl = rawUrl.startsWith("https://github.com/eect13/fonths/")
        ? rawUrl
        : "https://github.com/eect13/fonths/releases/latest";
      if (compareSemver(latest, APP_VERSION) > 0) {
        setUpdateResult({
          status: "available",
          latestVersion: latest,
          url: safeUrl,
          message: `Update available: v${latest} (current ${APP_VERSION})`,
        });
      } else {
        setUpdateResult({
          status: "up-to-date",
          latestVersion: latest,
          url: safeUrl,
          message: `Up to date (${APP_VERSION})`,
        });
      }
    } catch {
      setUpdateResult({
        status: "error",
        message: "Could not reach GitHub Releases to check for updates.",
      });
    } finally {
      setCheckingUpdates(false);
    }
  }, []);

  const {
    closeToTray,
    startWithWindows,
    startMinimized = false,
    preferStaticFaces,
    fastSessionResume,
    deleteMode = "recycle",
    hkcuRegistrySync = true,
    activationMode = "instant-zero-ram",
    cacheCleanScope = "standard",
    neverPromptFontCacheRestart = false,
  } = prefs;
  const zeroRamLocked = activationMode === "instant-zero-ram";
  const effectiveHkcu = zeroRamLocked ? true : hkcuRegistrySync !== false;

  useEffect(() => {
    void applyDesktopPrefs({
      closeToTray,
      startWithWindows,
      startMinimized,
      preferStaticFaces,
      fastSessionResume,
      deleteMode,
      hkcuRegistrySync: effectiveHkcu,
      activationMode,
      neverPromptFontCacheRestart,
    });
  }, [
    closeToTray,
    startWithWindows,
    startMinimized,
    preferStaticFaces,
    fastSessionResume,
    deleteMode,
    effectiveHkcu,
    activationMode,
    neverPromptFontCacheRestart,
  ]);

  const refreshDiagnostics = useCallback(async (scope: CacheCleanScope = cacheCleanScope) => {
    setRefreshingDiag(true);
    try {
      const [info, gdi, snap] = await Promise.all([
        getDWriteEngineInfo(),
        getGdiSessionState(),
        getDiagnosticsSnapshot(scope),
      ]);
      if (info) setEngineInfo(info);
      if (gdi) setGdiState(gdi);
      setDiagnostics(snap);
    } finally {
      setRefreshingDiag(false);
    }
  }, [cacheCleanScope]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const [info, gdi, snap] = await Promise.all([
        getDWriteEngineInfo(),
        getGdiSessionState(),
        getDiagnosticsSnapshot(cacheCleanScope),
      ]);
      if (!cancelled) {
        if (info) setEngineInfo(info);
        if (gdi) setGdiState(gdi);
        setDiagnostics(snap);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, cacheCleanScope]);

  useEffect(() => {
    if (!open) return;
    return subscribeFontCacheRestarted(() => {
      void refreshDiagnostics(cacheCleanScope);
    });
  }, [open, cacheCleanScope, refreshDiagnostics]);

  const densityOpts: { id: UiDensity; label: string; hint: string }[] = [
    { id: "comfortable", label: "Comfortable", hint: "Roomy cards and rows" },
    { id: "compact", label: "Compact", hint: "Tighter density across library and dialogs" },
  ];

  const deleteModeOpts: { id: DeleteMode; label: string; hint: string }[] = [
    { id: "recycle", label: "Recycle Bin", hint: "Move deleted library fonts to Windows Recycle Bin" },
    { id: "permanent", label: "Permanent Delete", hint: "Permanently remove deleted library fonts immediately" },
  ];

  const cacheScopeOpts: { id: CacheCleanScope; label: string; hint: string }[] = [
    {
      id: "minimal",
      label: "Minimal",
      hint: "Orphaned gdi-maps stage files, stale HKCU entries, and AdobeFnt*.lst indexes only.",
    },
    {
      id: "standard",
      label: "Standard",
      hint: "Recommended: Minimal + Adobe CoolType (CT Font Cache / TypeSupport) & Microsoft DirectWrite/Office FontCache indexes + Windows font change broadcast.",
    },
    {
      id: "deep",
      label: "Deep Safe",
      hint: "Standard + rebuildable Adobe CoreSync/Typekit cache indexes (never deletes real font binaries, presets, or brushes).",
    },
  ];

  const activationModeOpts: { id: ActivationMode; label: string; hint: string }[] = [
    {
      id: "instant-zero-ram",
      label: "Zero-RAM Instant",
      hint: "Keep active fonts registered via native Windows HKCU per-user Fonts + isolated stage copies, exit Fonths with 0 MB RAM and 0 background processes, and adopt in <20 ms on reopen.",
    },
    {
      id: "daemon-tray",
      label: "Headless Tray Daemon",
      hint: "Hand active fonts off to the ~6 MB pure-Rust system tray daemon when closing the window.",
    },
    {
      id: "session-only",
      label: "Temporary Session Only",
      hint: "Unload all active fonts and remove temporary HKCU entries whenever the window closes.",
    },
  ];
  const activeModeHint = activationModeOpts.find((o) => o.id === activationMode)?.hint ?? "";
  const activeCacheScopeHint = cacheScopeOpts.find((o) => o.id === cacheCleanScope)?.hint ?? "";

  const handleScanFontCaches = async () => {
    setCacheStage("scanning");
    try {
      const scan = await scanFontCaches(cacheCleanScope);
      if (!scan) {
        toast.error("Font cache hygiene is only available in the Windows desktop app.");
        return;
      }
      if (scan.totalFiles === 0 && scan.staleHkcuCount === 0) {
        toast.success("Font caches are already clean.", { id: "fm-temp-clean" });
        await refreshDiagnostics(cacheCleanScope);
        return;
      }
      setCacheProgress(null);
      setCancellingCacheClean(false);
      setCachePreview(scan);
    } finally {
      setCacheStage("idle");
    }
  };

  const handleConfirmCleanCaches = async () => {
    setCacheStage("cleaning");
    setCancellingCacheClean(false);
    const totalCleanable = cachePreview?.cleanableFiles ?? 0;
    setCacheProgress({
      phase: "cleaning",
      providerId: "",
      providerLabel: "Starting font cache cleanup…",
      done: 0,
      total: totalCleanable,
      deletedFiles: 0,
      failedFiles: 0,
      freedBytes: 0,
      prunedHkcu: 0,
      currentItem: "",
    });
    const unlisten = await listenFontCacheProgress((ev) => {
      setCacheProgress(ev);
    });
    try {
      const res = await cleanFontCaches(cacheCleanScope);
      if (!res) return;
      const freed = formatBytes(res.freedBytes);
      const hkcuNote =
        res.prunedHkcu > 0 ? ` · ${res.prunedHkcu} stale HKCU key${res.prunedHkcu === 1 ? "" : "s"}` : "";
      const skippedNote = res.skippedRunningProviders.length
        ? `Skipped while open: ${res.skippedRunningProviders.join(", ")}.`
        : undefined;
      if (res.cancelled) {
        toast.message(
          `Cancelled — tidied ${res.deletedFiles} file${res.deletedFiles === 1 ? "" : "s"} (${freed}${hkcuNote}) before cancel`,
          { id: "fm-temp-clean", description: skippedNote },
        );
      } else if (res.failedFiles > 0) {
        toast.error(
          `Tidied ${res.deletedFiles} cache file${res.deletedFiles === 1 ? "" : "s"} (${freed}${hkcuNote}; ${res.failedFiles} locked)`,
          { id: "fm-temp-clean", description: skippedNote },
        );
      } else {
        toast.success(
          `Tidied ${res.deletedFiles} font cache file${res.deletedFiles === 1 ? "" : "s"} (${freed}${hkcuNote}).`,
          {
            id: "fm-temp-clean",
            description:
              skippedNote ??
              (res.restartedWindowsFontCache
                ? "Refreshed Windows Font Cache service & notified running apps."
                : res.broadcastSent
                  ? "Notified running design and office apps."
                  : undefined),
          },
        );
      }
      setCachePreview(null);
      await refreshDiagnostics(cacheCleanScope);
    } finally {
      unlisten();
      setCacheStage("idle");
      setCancellingCacheClean(false);
      setCacheProgress(null);
    }
  };

  const handleSyncGoogleCdn = async () => {
    setSyncingCdn(true);
    try {
      await syncGoogleCdnFiles(false);
    } finally {
      setSyncingCdn(false);
    }
  };

  const handleRepairIncomplete = async () => {
    if (repairingIncomplete) return;
    setRepairingIncomplete(true);
    try {
      await repairIncompleteFamilies();
      await syncManagedDocumentsRoot().catch(() => undefined);
      await refreshDiagnostics(cacheCleanScope);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not repair incomplete Google families.");
    } finally {
      setRepairingIncomplete(false);
    }
  };

  const handleVerifyGoogleFiles = async () => {
    setVerifyingGoogle(true);
    try {
      const report = await verifyAllGoogleFiles();
      if (!report) {
        toast.error("Google integrity verification is only available in the Windows desktop app.");
        return;
      }
      if (report.checkedFamilies === 0) {
        toast.message("No downloaded Google Fonts folders found to verify.", { id: "fm-google-verify" });
        return;
      }
      if (report.issueCount === 0) {
        toast.success(
          `Verified ${report.checkedFiles.toLocaleString()} SFNT files across ${report.checkedFamilies.toLocaleString()} Google families — all healthy.`,
          { id: "fm-google-verify" },
        );
        return;
      }
      await syncManagedDocumentsRoot().catch(() => undefined);
      setVerifyReport(report);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not verify Google Fonts files.");
    } finally {
      setVerifyingGoogle(false);
    }
  };

  const handleScanNonGoogle = async () => {
    setPurgingNonGoogle(true);
    try {
      const keep = useFontStore.getState().googleFonts.map((f) => f.family);
      const preview = await purgeNonGoogleFonts(keep, true);
      if (!preview) {
        toast.error("Purge non-Google is only available in the Windows desktop app.");
        return;
      }
      if (preview.candidates.length === 0) {
        toast.success("Providers → Google is clean — no non-Google folders found.", {
          id: "fm-purge-nongoogle",
          description: "Your local & watched folders are kept separate and untouched.",
        });
        return;
      }
      setPurgePreview(preview);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not scan for non-Google folders.");
    } finally {
      setPurgingNonGoogle(false);
    }
  };

  const handleConfirmPurgeNonGoogle = async () => {
    setPurgingNonGoogle(true);
    setPurgePreview(null);
    try {
      const keep = useFontStore.getState().googleFonts.map((f) => f.family);
      const res = await purgeNonGoogleFonts(keep, false);
      if (!res) return;
      if (res.removed > 0) {
        await syncManagedDocumentsRoot().catch(() => undefined);
      }
      if (res.failed > 0) {
        toast.error(
          `Purged ${res.removed} non-Google folder${res.removed === 1 ? "" : "s"} (${res.failed} locked)`,
          { id: "fm-purge-nongoogle" },
        );
      } else {
        toast.success(
          res.permanent
            ? `Permanently purged ${res.removed} non-Google folder${res.removed === 1 ? "" : "s"}.`
            : `Moved ${res.removed} non-Google folder${res.removed === 1 ? "" : "s"} to Recycle Bin.`,
          {
            id: "fm-purge-nongoogle",
            description: "Local and watched folders were left untouched.",
          },
        );
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Purge non-Google failed.");
    } finally {
      setPurgingNonGoogle(false);
    }
  };

  const cleanableFiles = diagnostics?.cleanableCacheFiles ?? diagnostics?.detectedCacheFiles ?? 0;
  const cleanableBytes = diagnostics?.cleanableCacheBytes ?? diagnostics?.detectedCacheBytes ?? 0;
  const blockedFiles = diagnostics?.blockedCacheFiles ?? 0;
  const blockedBytes = diagnostics?.blockedCacheBytes ?? 0;
  const staleHkcu = diagnostics?.staleHkcuCount ?? 0;
  const orphanStage = diagnostics?.orphanedStageFiles ?? 0;
  const orphanBytes = diagnostics?.orphanedStageBytes ?? 0;
  const gdiObjs = diagnostics?.gdiObjects ?? gdiState?.gdiObjects ?? 0;
  const gdiHigh = gdiObjs >= 8_000;
  const healthIssues: {
    id: string;
    label: string;
    actionLabel?: string;
    testId?: string;
    onAction?: () => void;
  }[] = [];
  if (offlineWatchIds.length > 0) {
    healthIssues.push({
      id: "offline-watch",
      label: `${offlineWatchIds.length} watched folder${offlineWatchIds.length === 1 ? " is" : "s are"} currently offline/unplugged (fonts preserved)`,
      actionLabel: "Retry Sync",
      onAction: () => void refreshWatchedFolders(),
    });
  }
  if (staleHkcu > 0) {
    healthIssues.push({
      id: "stale-hkcu",
      label: `${staleHkcu.toLocaleString()} stale Fonths HKCU font registry key${staleHkcu === 1 ? "" : "s"} detected`,
      actionLabel: reconcilingHkcu ? "Reconciling…" : "Reconcile HKCU",
      onAction: () => {
        if (reconcilingHkcu) return;
        setReconcilingHkcu(true);
        void reconcileHkcuSession()
          .then((res) => {
            if (res) {
              toast.success(
                `Reconciled HKCU registry (${res.pruned} stale pruned, ${res.synced} synced)`,
                { id: "fm-hkcu-reconcile" },
              );
            }
            return refreshDiagnostics(cacheCleanScope);
          })
          .catch((err) => {
            toast.error(
              err instanceof Error ? err.message : "Failed to reconcile HKCU registry.",
              { id: "fm-hkcu-reconcile" },
            );
          })
          .finally(() => setReconcilingHkcu(false));
      },
    });
  }
  if (orphanStage > 0) {
    healthIssues.push({
      id: "orphan-stage",
      label: `${orphanStage.toLocaleString()} orphaned stage file${orphanStage === 1 ? "" : "s"} in gdi-maps (${formatBytes(orphanBytes)})`,
      actionLabel: "Tidy Caches",
      onAction: () => void handleScanFontCaches(),
    });
  }
  if (diskHealth.corrupt > 0 || diskHealth.incomplete > 0) {
    const repairTotal = diskHealth.incomplete + diskHealth.corrupt;
    healthIssues.push({
      id: "disk-integrity",
      label: `${diskHealth.incomplete} incomplete · ${diskHealth.corrupt} corrupt face${diskHealth.corrupt === 1 ? "" : "s"} in Google folder`,
      actionLabel: repairingIncomplete
        ? "Repairing…"
        : `Repair ${repairTotal.toLocaleString()} incomplete`,
      testId: "diagnostics-repair-incomplete-btn",
      onAction: () => void handleRepairIncomplete(),
    });
  }
  if (gdiHigh) {
    healthIssues.push({
      id: "gdi-pressure",
      label: `GDI handles near 10,000 quota (${gdiObjs.toLocaleString()}) — consider deactivating unused families`,
    });
  }
  const startupStatus = diagnostics?.startupTaskStatus;
  if (startupStatus && startupStatus !== "sandbox" && startupStatus !== "unknown") {
    if (startWithWindows && startupStatus === "none") {
      healthIssues.push({
        id: "startup-missing",
        label: "Start with Windows is ON, but no Windows startup entry is registered",
        actionLabel: "Re-apply",
        onAction: () => {
          void applyDesktopPrefs(useFontStore.getState().desktopPrefs, { force: true }).then(() => {
            toast.success("Startup task sync requested", { id: "fm-startup-sync" });
            window.setTimeout(() => void refreshDiagnostics(cacheCleanScope), 450);
          });
        },
      });
    } else if (!startWithWindows && (startupStatus === "task_scheduler" || startupStatus === "startup_folder")) {
      healthIssues.push({
        id: "startup-leftover",
        label: "Start with Windows is OFF, but a Windows startup entry still exists",
        actionLabel: "Remove",
        onAction: () => {
          void applyDesktopPrefs(useFontStore.getState().desktopPrefs, { force: true }).then(() => {
            toast.success("Startup entry removal requested", { id: "fm-startup-sync" });
            window.setTimeout(() => void refreshDiagnostics(cacheCleanScope), 450);
          });
        },
      });
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label="Settings" data-testid="settings-open">
          <Settings />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto pb-8">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            Appearance, startup, deletion behavior, Google CDN updates, cache hygiene, and Fontations + HarfRust diagnostics.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="general" className="w-full" data-testid="settings-tabs">
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="general" data-testid="settings-tab-general" className="text-xs sm:text-sm">
              General
            </TabsTrigger>
            <TabsTrigger value="library" data-testid="settings-tab-library" className="text-xs sm:text-sm">
              Library &amp; Sync
            </TabsTrigger>
            <TabsTrigger value="cache" data-testid="settings-tab-cache" className="text-xs sm:text-sm">
              Cache Hygiene
            </TabsTrigger>
            <TabsTrigger
              value="diagnostics"
              data-testid="settings-tab-diagnostics"
              className="gap-1.5 text-xs sm:text-sm"
            >
              Diagnostics
              {healthIssues.length > 0 ? (
                <span className="inline-flex size-2 rounded-full bg-amber-500" aria-hidden="true" />
              ) : null}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="general" className="space-y-3" data-testid="settings-panel-general">
            {/* Appearance */}
            <div className="fm-settings-stack fm-settings-row rounded-md bg-secondary">
              <div className="min-w-0">
                <p className="text-sm font-medium">Density</p>
                <p className="text-xs text-muted-foreground">
                  Spacing for cards, rows, and dialogs. Saved on this device.
                </p>
              </div>
              <div className="fm-settings-opts flex flex-wrap" role="group" aria-label="UI density">
                {densityOpts.map((opt) => (
                  <Button
                    key={opt.id}
                    type="button"
                    size="sm"
                    variant={density === opt.id ? "default" : "outline"}
                    aria-label={opt.label}
                    aria-pressed={density === opt.id}
                    title={opt.hint}
                    data-testid={`density-${opt.id}`}
                    onClick={() => setDensity(opt.id)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>

            {/* Activation Mode & Startup */}
            <div className="space-y-2" data-testid="background-mode-card">
              <div className="fm-settings-group rounded-md bg-secondary/70 p-2.5 text-sm space-y-2">
                <div>
                  <p className="font-medium">Activation Mode &amp; Window Close</p>
                  <p className="text-xs text-muted-foreground">{activeModeHint}</p>
                </div>
                <div className="fm-settings-opts flex flex-wrap" role="group" aria-label="Activation mode" data-testid="activation-mode-group">
                  {activationModeOpts.map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={activationMode === opt.id ? "default" : "outline"}
                      aria-label={opt.label}
                      aria-pressed={activationMode === opt.id}
                      title={opt.hint}
                      data-testid={`activation-mode-${opt.id}`}
                      onClick={() =>
                        setDesktopPrefs({
                          activationMode: opt.id,
                          closeToTray: opt.id !== "session-only",
                          ...(opt.id === "instant-zero-ram" ? { hkcuRegistrySync: true } : {}),
                        })
                      }
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              </div>
              <label className="fm-settings-row flex items-center justify-between gap-3 rounded-md bg-secondary text-sm">
                <div>
                  <p className="font-medium">Start with Windows</p>
                  <p className="text-xs text-muted-foreground">
                    Launch Fonths automatically when you sign in (uses Task Scheduler when elevated).
                  </p>
                </div>
                <Switch
                  checked={prefs.startWithWindows}
                  onCheckedChange={(on) => setDesktopPrefs({ startWithWindows: on })}
                />
              </label>
              <label className="fm-settings-row flex items-center justify-between gap-3 rounded-md bg-secondary text-sm">
                <div>
                  <p className="font-medium">Start minimized in background</p>
                  <p className="text-xs text-muted-foreground">
                    {zeroRamLocked
                      ? "Start silently at Windows login without opening the window. In Zero-RAM Instant mode, active HKCU fonts are already live at login."
                      : "Launch the pure-Rust headless daemon (`--daemon`) at Windows login to activate your saved fonts immediately without opening WebView2."}
                  </p>
                </div>
                <Switch
                  data-testid="start-minimized-switch"
                  checked={Boolean(prefs.startMinimized)}
                  onCheckedChange={(on) => setDesktopPrefs({ startMinimized: on })}
                />
              </label>
            </div>

            {/* Smart Deletion */}
            <div className="fm-settings-stack fm-settings-row rounded-md bg-secondary" data-testid="delete-mode-card">
              <div className="min-w-0">
                <p className="text-sm font-medium flex items-center gap-1.5">
                  <Trash2 className="size-3.5" />
                  Delete behavior
                </p>
                <p className="text-xs text-muted-foreground">
                  Choose whether deleting library fonts moves them to the Recycle Bin or permanently removes them. Temporary/preview fonts are always permanently deleted automatically.
                </p>
              </div>
              <div className="fm-settings-opts flex flex-wrap" role="group" aria-label="Delete behavior">
                {deleteModeOpts.map((opt) => (
                  <Button
                    key={opt.id}
                    type="button"
                    size="sm"
                    variant={deleteMode === opt.id ? (opt.id === "permanent" ? "destructive" : "default") : "outline"}
                    aria-pressed={deleteMode === opt.id}
                    title={opt.hint}
                    data-testid={`delete-mode-${opt.id}`}
                    onClick={() => setDesktopPrefs({ deleteMode: opt.id })}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="library" className="space-y-3" data-testid="settings-panel-library">
            {/* Font Engine & Library Folders */}
            <div className="fm-settings-stack fm-settings-row rounded-md bg-secondary" data-testid="dwrite-engine-card">
              <div className="min-w-0">
                <p className="text-sm font-medium flex items-center gap-1.5">
                  <Cpu className="size-3.5" />
                  Font Engine (Fontations + HarfRust)
                  {engineInfo?.elevated ? (
                    <span className="inline-flex items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                      <ShieldCheck className="size-3" />
                      Admin
                    </span>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {engineInfo
                    ? `${engineInfo.engine} · Win32 Session Table (${engineInfo.activationMode}) · System Fonts protected (${engineInfo.systemFontCount.toLocaleString()} installed in Windows\\Fonts)`
                    : "Pure-Rust Fontations (read-fonts + skrifa + harfrust) + font:// protocol with Win32 Session Table activation. System Fonts remain protected."}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Google: {googleCount.toLocaleString()} catalog · Watched: {uploadCount.toLocaleString()} · On disk: {diskCount.toLocaleString()} · Active: {liveCount.toLocaleString()}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label="Open Library folder"
                  onClick={() => void openActivatedFolder()}
                >
                  <FolderOpen className="size-3.5 mr-1" />
                  Fonths
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label="Open Google Fonts folder"
                  data-testid="open-google-folder-btn"
                  onClick={() => void openActivatedFolder("google")}
                >
                  <FolderOpen className="size-3.5 mr-1" />
                  Providers\Google
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={syncingCdn}
                  data-testid="sync-google-cdn-btn"
                  onClick={() => void handleSyncGoogleCdn()}
                >
                  <RefreshCw className={`size-3.5 mr-1 ${syncingCdn ? "animate-spin" : ""}`} />
                  {syncingCdn ? "Syncing CDN…" : "Update Google files"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={verifyingGoogle || syncingCdn}
                  data-testid="verify-google-files-btn"
                  title="Parse every downloaded Google TTF/OTF header and OpenType table directory to catch corrupt or incomplete files"
                  onClick={() => void handleVerifyGoogleFiles()}
                >
                  <ShieldCheck className="size-3.5 mr-1" />
                  {verifyingGoogle ? "Verifying…" : "Verify integrity"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={purgingNonGoogle}
                  data-testid="purge-non-google-btn"
                  onClick={() => void handleScanNonGoogle()}
                >
                  <Eraser className="size-3.5 mr-1" />
                  {purgingNonGoogle ? "Scanning…" : "Purge non-Google"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label="Optimize Library (replace redundant static fonts with Variable TTF)"
                  title="Replace redundant static weights with 1 Variable TTF per family to cut file count and speed up activation"
                  data-testid="refresh-documents-settings"
                  onClick={() => setOptimizeConfirmOpen(true)}
                >
                  <Zap className="size-3.5 mr-1" />
                  Optimize Library
                </Button>
              </div>
            </div>

            {/* Win32 Session Table & Font Format Policy */}
            <div className="space-y-2" data-testid="gdi-restore-card">
              <label className="fm-settings-row flex items-center justify-between gap-3 rounded-md bg-secondary text-sm">
                <div>
                  <p className="font-medium flex items-center gap-1.5">
                    <Zap className="size-3.5" />
                    Fast Win32 Session Table restore
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Automatic on reopen — Isolated copy session stage stays ready so the next launch restores fast without locking your source files, skipping deep SFNT re-checks on verified folders.
                  </p>
                </div>
                <Switch
                  data-testid="fast-gdi-restore-switch"
                  checked={prefs.fastSessionResume !== false}
                  onCheckedChange={(on) => setDesktopPrefs({ fastSessionResume: on })}
                />
              </label>
              <label className="fm-settings-row flex items-center justify-between gap-3 rounded-md bg-secondary text-sm">
                <div>
                  <p className="font-medium">Prefer static fonts (compatibility mode)</p>
                  <p className="text-xs text-muted-foreground">
                    Download and register separate static weights instead of 1 Variable TTF per family. Turn ON if older apps struggle with variable fonts; leave OFF for 4–8× faster activation.
                  </p>
                </div>
                <Switch
                  data-testid="prefer-static-faces-switch"
                  checked={Boolean(prefs.preferStaticFaces)}
                  onCheckedChange={(on) => setDesktopPrefs({ preferStaticFaces: on })}
                />
              </label>
              <label className="fm-settings-row flex items-center justify-between gap-3 rounded-md bg-secondary text-sm">
                <div>
                  <p className="font-medium flex items-center gap-1.5">
                    HKCU per-user font registry sync
                    {zeroRamLocked ? (
                      <span className="inline-flex items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                        <Lock className="size-2.5" />
                        Locked ON
                      </span>
                    ) : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {zeroRamLocked
                      ? "Required and locked ON in Zero-RAM Instant mode so active fonts stay live across Creative, Office, and Browser apps at 0 MB RAM."
                      : "Mirror temporary session fonts under HKCU\\...\\Fonts so Photoshop, Illustrator, Figma, Affinity, Corel, and Office detect them instantly."}
                  </p>
                </div>
                <Switch
                  data-testid="hkcu-registry-sync-switch"
                  disabled={zeroRamLocked}
                  checked={effectiveHkcu}
                  onCheckedChange={(on) => {
                    if (!zeroRamLocked) setDesktopPrefs({ hkcuRegistrySync: on });
                  }}
                />
              </label>
            </div>

            {/* Backup & Restore */}
            <div className="fm-settings-stack fm-settings-row rounded-md bg-secondary" data-testid="backup-restore-card">
              <div className="min-w-0">
                <p className="text-sm font-medium">Backup & Restore</p>
                <p className="text-xs text-muted-foreground">
                  Export or restore your Favorites, Collections, Custom Tags, Metadata Lookup corrections, ignored watched paths, OpenType feature choices, duplicate hiding, and desktop settings as a JSON file.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="export-backup-btn"
                  onClick={() => void exportLibraryBackup()}
                >
                  <Download className="size-3.5 mr-1" />
                  Export backup
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="import-backup-btn"
                  onClick={() => void importLibraryBackup()}
                >
                  <Upload className="size-3.5 mr-1" />
                  Import backup
                </Button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="cache" className="space-y-3" data-testid="settings-panel-cache">
            {/* Universal Font Cache Hygiene */}
            <div className="fm-settings-stack fm-settings-row rounded-md bg-secondary" data-testid="font-cache-hygiene-card">
              <div className="min-w-0">
                <p className="text-sm font-medium flex items-center gap-1.5">
                  <Sparkles className="size-3.5" />
                  Font Cache Hygiene
                </p>
                <p className="text-xs text-muted-foreground">{activeCacheScopeHint}</p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="fm-settings-opts flex flex-wrap" role="group" aria-label="Cache cleanup scope">
                  {cacheScopeOpts.map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={cacheCleanScope === opt.id ? "default" : "outline"}
                      aria-pressed={cacheCleanScope === opt.id}
                      title={opt.hint}
                      data-testid={`cache-scope-${opt.id}`}
                      onClick={() => setDesktopPrefs({ cacheCleanScope: opt.id })}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={cacheStage !== "idle"}
                  data-testid="clean-temp-cache-btn"
                  onClick={() => void handleScanFontCaches()}
                >
                  <Trash2 className="size-3.5 mr-1" />
                  {cacheStage === "scanning"
                    ? "Scanning…"
                    : cacheStage === "cleaning"
                      ? "Cleaning…"
                      : "Tidy Font Caches"}
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-background/50 px-2.5 py-2 text-xs text-muted-foreground">
                <div>
                  Cleanable ({cacheCleanScope}):{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    {cleanableFiles.toLocaleString()} files ({formatBytes(cleanableBytes)})
                  </span>
                  {blockedFiles > 0 ? (
                    <span className="ml-2 text-amber-500">
                      · {blockedFiles.toLocaleString()} locked by running apps
                    </span>
                  ) : null}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  onClick={() =>
                    openFontCacheRestartPrompt({
                      title: "Restart Windows Font Cache service?",
                      reason:
                        "Manually flush Windows FontCache service locks and refresh system font handles across apps.",
                      context: "manual",
                    })
                  }
                >
                  <RefreshCw className="size-3 mr-1" />
                  Restart Font Cache…
                </Button>
              </div>
              <label className="flex items-center justify-between gap-3 pt-1 text-xs text-muted-foreground">
                <div>
                  <span className="font-medium text-foreground">
                    Never prompt or restart Windows Font Cache
                  </span>
                  <p className="text-[11px] text-muted-foreground">
                    Disable automatic lock prompts when svchost/FontCache holds a deactivated font (you can still restart manually above).
                  </p>
                </div>
                <Switch
                  data-testid="never-prompt-fontcache-switch"
                  checked={Boolean(neverPromptFontCacheRestart)}
                  onCheckedChange={(on) => setDesktopPrefs({ neverPromptFontCacheRestart: on })}
                />
              </label>
            </div>
          </TabsContent>

          <TabsContent value="diagnostics" className="space-y-3" data-testid="settings-panel-diagnostics">
            {/* Live Diagnostics & Health */}
            <div className="fm-settings-stack fm-settings-row rounded-md bg-secondary" data-testid="diagnostics-health-card">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    <Activity className="size-3.5" />
                    Diagnostics &amp; Health
                  </p>
                  <span
                    data-testid="diagnostics-health-badge"
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      healthIssues.length === 0
                        ? "bg-emerald-500/15 text-emerald-500"
                        : "bg-amber-500/15 text-amber-500"
                    }`}
                  >
                    {healthIssues.length === 0
                      ? "Healthy"
                      : `${healthIssues.length} issue${healthIssues.length === 1 ? "" : "s"}`}
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  disabled={refreshingDiag}
                  data-testid="diagnostics-refresh-btn"
                  onClick={() => void refreshDiagnostics(cacheCleanScope)}
                >
                  <RefreshCw className={`size-3 mr-1 ${refreshingDiag ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-3">
                <div>
                  Mode:{" "}
                  <span className="font-mono text-foreground">
                    {diagnostics?.activationMode ?? activationMode}
                  </span>
                </div>
                <div>
                  HKCU entries:{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    {(diagnostics?.hkcuEntryCount ?? 0).toLocaleString()}
                  </span>
                </div>
                <div>
                  Session faces:{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    {(diagnostics?.liveFaceCount ?? gdiState?.liveFaceCount ?? 0).toLocaleString()}
                  </span>
                </div>
                <div>
                  GDI handles:{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    {gdiObjs.toLocaleString()} /{" "}
                    {(diagnostics?.gdiQuota ?? gdiState?.gdiQuota ?? 10000).toLocaleString()}
                  </span>
                </div>
                <div>
                  Stage (gdi-maps):{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    {(diagnostics?.gdiMapsFileCount ?? 0).toLocaleString()} ({formatBytes(diagnostics?.gdiMapsBytes ?? 0)})
                  </span>
                </div>
                <div>
                  RAM caches:{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    font:// {diagnostics?.protocolCacheEntries ?? 0} ({formatBytes(diagnostics?.protocolCacheBytes ?? 0)}) · Fontations {diagnostics?.rendererCacheEntries ?? 0} ({formatBytes(diagnostics?.rendererCacheBytes ?? 0)})
                  </span>
                </div>
                <div>
                  Windows FontCache:{" "}
                  <span className="font-mono text-foreground">
                    {diagnostics?.fontCacheServiceStatus ?? "unknown"}
                  </span>
                </div>
                <div>
                  Startup:{" "}
                  <span className="font-mono text-foreground">
                    {diagnostics?.startupTaskStatus ?? (prefs.startWithWindows ? "enabled" : "none")}
                  </span>
                </div>
                <div className="col-span-2 sm:col-span-3" data-testid="diagnostics-settled-row">
                  Settled (Add=0):{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    {visibleSettled.length.toLocaleString()}
                  </span>
                  {visibleSettled.length > 0 ? (
                    <span className="ml-1.5 text-muted-foreground">
                      ({visibleSettled.slice(0, 6).join(", ")}
                      {visibleSettled.length > 6 ? ` +${visibleSettled.length - 6} more` : ""})
                    </span>
                  ) : (
                    <span className="ml-1.5 text-muted-foreground">(none)</span>
                  )}
                </div>
                <div className="col-span-2 sm:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div>
                    Cleanable caches ({cacheCleanScope}):{" "}
                    <span className="font-mono text-foreground tabular-nums">
                      {cleanableFiles.toLocaleString()} files ({formatBytes(cleanableBytes)})
                    </span>
                    {blockedFiles > 0 ? (
                      <span className="ml-2 text-amber-500">
                        · Blocked open apps: {blockedFiles.toLocaleString()} files ({formatBytes(blockedBytes)}
                        {diagnostics?.runningBlockedProviders?.length
                          ? ` — ${diagnostics.runningBlockedProviders.join(", ")}`
                          : ""})
                      </span>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px]"
                    data-testid="manual-restart-fontcache-btn"
                    onClick={() =>
                      openFontCacheRestartPrompt({
                        title: "Restart Windows Font Cache service?",
                        reason:
                          "Manually flush Windows FontCache service locks and refresh system font handles across apps.",
                        context: "manual",
                      })
                    }
                  >
                    <RefreshCw className="size-3 mr-1" />
                    Restart Font Cache…
                  </Button>
                </div>
              </div>
              {healthIssues.length > 0 ? (
                <div
                  className="mt-1 space-y-1 rounded border border-amber-500/30 bg-amber-500/5 p-2 text-xs"
                  data-testid="diagnostics-health-issues"
                >
                  {healthIssues.map((issue) => (
                    <div key={issue.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-foreground">{issue.label}</span>
                      {issue.actionLabel && issue.onAction ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[11px]"
                          data-testid={issue.testId}
                          onClick={issue.onAction}
                        >
                          {issue.actionLabel}
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {diagnostics?.elevated ? (
                <p className="text-[11px] text-muted-foreground">
                  Running with Administrator privileges (Windows UIPI blocks drag-and-drop from non-elevated Explorer windows — use Add fonts or Watched Folders).
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                <div className="text-xs text-muted-foreground" data-testid="settings-update-status">
                  {updateResult ? (
                    updateResult.status === "available" && updateResult.url ? (
                      <a
                        href={updateResult.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-emerald-500 underline underline-offset-2"
                      >
                        {updateResult.message}
                      </a>
                    ) : (
                      <span
                        className={
                          updateResult.status === "up-to-date"
                            ? "text-emerald-500"
                            : "text-amber-500"
                        }
                      >
                        {updateResult.message}
                      </span>
                    )
                  ) : (
                    <span>Current version: {APP_VERSION}</span>
                  )}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  disabled={checkingUpdates}
                  data-testid="settings-check-updates-btn"
                  onClick={() => void handleCheckUpdates()}
                >
                  <RefreshCw className={`size-3 mr-1 ${checkingUpdates ? "animate-spin" : ""}`} />
                  {checkingUpdates ? "Checking…" : "Check for updates"}
                </Button>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>

      <Dialog open={optimizeConfirmOpen} onOpenChange={setOptimizeConfirmOpen}>
        <DialogContent data-testid="optimize-library-confirm-dialog">
          <DialogHeader>
            <DialogTitle>Optimize Google Library to Variable TTFs?</DialogTitle>
            <DialogDescription>
              Replaces redundant static weight files in <code className="font-mono">Documents\Fonths\Providers\Google</code> when an intact Variable TTF is present. Your uploaded files in <code className="font-mono">Uploads</code> and watched folders are never modified.
            </DialogDescription>
          </DialogHeader>
          {preferStaticFaces ? (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-500">
              <strong>Prefer static fonts (compatibility mode)</strong> is currently ON. Turn it OFF first before removing static weights.
            </div>
          ) : null}
          <div className="fm-dialog-footer">
            <Button type="button" variant="ghost" onClick={() => setOptimizeConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={Boolean(preferStaticFaces)}
              data-testid="optimize-library-confirm-btn"
              onClick={() => {
                setOptimizeConfirmOpen(false);
                void (async () => {
                  try {
                    armDocsVfSyncOwnership();
                    toast.message("Refreshing Documents folder…", {
                      id: "sync-docs-vf",
                      description: "Cancel from the progress bar if needed.",
                      duration: 8_000,
                      action: docsCancelToastAction(),
                    });
                    const result = await syncDocumentsVfPolicy();
                    if (!result) return;
                    if (result.cancelled) {
                      if (!didDocsVfSyncCancelToast()) {
                        toast.message("Documents refresh cancelled", {
                          id: "sync-docs-vf",
                          description: `Checked ${result.familiesSeen.toLocaleString()} folders · removed ${result.staticsDeleted.toLocaleString()} statics before cancel.`,
                        });
                      }
                      try {
                        await syncManagedDocumentsRoot();
                      } catch {
                        /* best-effort */
                      }
                      return;
                    }
                    if (result.cancelArrivedLate) {
                      didDocsVfSyncCancelToast();
                      const n = result.staticsDeleted;
                      toast.message(
                        n === 0
                          ? "Cancel arrived after Documents refresh finished — no redundant statics removed"
                          : `Cancel arrived after Documents refresh finished — ${n.toLocaleString()} redundant statics removed`,
                        {
                          id: "sync-docs-vf",
                          description: `${result.familiesSeen.toLocaleString()} folders checked before Cancel landed.`,
                        },
                      );
                      try {
                        await syncManagedDocumentsRoot();
                      } catch {
                        /* best-effort */
                      }
                      return;
                    }
                    try {
                      await syncManagedDocumentsRoot();
                    } catch {
                      toast.error("Documents refreshed but library rescan failed", {
                        id: "sync-docs-vf",
                      });
                      return;
                    }
                    if (peekDocsVfSyncCancelPending()) {
                      didDocsVfSyncCancelToast();
                      const n = result.staticsDeleted;
                      toast.message(
                        n === 0
                          ? "Cancel arrived after Documents refresh finished — no redundant statics removed"
                          : `Cancel arrived after Documents refresh finished — ${n.toLocaleString()} redundant statics removed`,
                        {
                          id: "sync-docs-vf",
                          description: `${result.familiesSeen.toLocaleString()} folders checked before Cancel landed.`,
                        },
                      );
                      return;
                    }
                    if (result.locked > 0) {
                      toast.error(
                        `${result.locked.toLocaleString()} face${result.locked === 1 ? "" : "s"} locked — deactivate fonts or quit Adobe/Word, then Repair`,
                        {
                          id: "sync-docs-vf-locked",
                          description: "Another app is locking static TTFs during Refresh.",
                          duration: 24_000,
                        },
                      );
                    }
                    toast.success(
                      `Documents refreshed — ${result.staticsDeleted.toLocaleString()} redundant statics removed`,
                      {
                        id: "sync-docs-vf",
                        description: `${result.familiesSeen.toLocaleString()} folders · ${result.familiesPurged.toLocaleString()} VF families updated.`,
                        duration: 12_000,
                      },
                    );
                  } finally {
                    clearDocsVfSyncCancelPending();
                  }
                })();
              }}
            >
              Optimize Library
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(cachePreview)}
        onOpenChange={(next) => {
          if (!next && cacheStage !== "cleaning") setCachePreview(null);
        }}
      >
        <DialogContent data-testid="font-cache-preview-dialog">
          <DialogHeader>
            <DialogTitle>
              {cacheStage === "cleaning"
                ? "Tidying font caches…"
                : `Tidy ${cachePreview?.cleanableFiles.toLocaleString() ?? 0} font cache file${(cachePreview?.cleanableFiles ?? 0) === 1 ? "" : "s"}${
                    cachePreview?.staleHkcuCount
                      ? ` + ${cachePreview.staleHkcuCount} stale HKCU key${cachePreview.staleHkcuCount === 1 ? "" : "s"}`
                      : ""
                  }?`}
            </DialogTitle>
            <DialogDescription>
              Scope: {cachePreview?.scope ?? cacheCleanScope}. Only rebuildable cache indexes and orphaned stage files are removed; active fonts, presets, brushes, and plugins are never touched.
            </DialogDescription>
          </DialogHeader>
          {cacheStage === "cleaning" && cacheProgress ? (
            <div
              className="space-y-2 rounded-md border border-border bg-secondary/40 p-3 text-xs"
              data-testid="font-cache-progress-card"
            >
              <div className="flex items-center justify-between gap-2 font-medium text-foreground">
                <span className="truncate">{cacheProgress.providerLabel || "Tidying caches…"}</span>
                <span className="tabular-nums text-muted-foreground">
                  {cacheProgress.done.toLocaleString()} / {Math.max(cacheProgress.total, cacheProgress.done).toLocaleString()}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  data-testid="font-cache-progress-bar"
                  className="h-full rounded-full bg-primary transition-all duration-150"
                  style={{
                    width: `${
                      cacheProgress.phase === "flushing" || cacheProgress.phase === "done"
                        ? 100
                        : cacheProgress.total > 0
                          ? Math.min(100, Math.round((cacheProgress.done / cacheProgress.total) * 100))
                          : 10
                    }%`,
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground tabular-nums">
                <span>
                  Deleted {cacheProgress.deletedFiles.toLocaleString()} · Freed {formatBytes(cacheProgress.freedBytes)}
                  {cacheProgress.failedFiles > 0 ? ` · ${cacheProgress.failedFiles} locked` : ""}
                </span>
                {cacheProgress.currentItem ? (
                  <span className="max-w-[16rem] truncate font-mono">{cacheProgress.currentItem}</span>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="fm-scroll max-h-56 space-y-1.5 overflow-y-auto rounded-md border border-border bg-secondary/40 p-2.5 text-xs">
              {cachePreview?.providers
                .filter((p) => p.fileCount > 0 || p.staleHkcuCount > 0)
                .map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded bg-background/60 px-2 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{p.label}</p>
                      <p className="text-muted-foreground">
                        {p.fileCount.toLocaleString()} file{p.fileCount === 1 ? "" : "s"} ({formatBytes(p.bytes)})
                        {p.staleHkcuCount > 0 ? ` · ${p.staleHkcuCount} stale HKCU` : ""}
                      </p>
                    </div>
                    {p.blockedByRunningApp ? (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
                        <AlertTriangle className="size-3" />
                        Open: {p.runningProcesses.join(", ")} (will skip)
                      </span>
                    ) : null}
                  </div>
                ))}
            </div>
          )}
          <div className="fm-dialog-footer">
            {cacheStage === "cleaning" ? (
              <Button
                type="button"
                variant="outline"
                data-testid="font-cache-cancel-btn"
                disabled={cancellingCacheClean}
                onClick={() => {
                  setCancellingCacheClean(true);
                  void cancelFontCacheClean();
                }}
              >
                {cancellingCacheClean ? "Cancelling…" : "Cancel"}
              </Button>
            ) : (
              <>
                <Button type="button" variant="ghost" onClick={() => setCachePreview(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  data-testid="font-cache-confirm-btn"
                  disabled={
                    !cachePreview ||
                    (cachePreview.cleanableFiles === 0 && cachePreview.staleHkcuCount === 0)
                  }
                  onClick={() => void handleConfirmCleanCaches()}
                >
                  Tidy cleanable caches ({formatBytes(cachePreview?.cleanableBytes ?? 0)})
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(purgePreview)} onOpenChange={(next) => !next && setPurgePreview(null)}>
        <DialogContent data-testid="purge-non-google-dialog">
          <DialogHeader>
            <DialogTitle>
              Purge {purgePreview?.candidates.length ?? 0} non-Google folder
              {(purgePreview?.candidates.length ?? 0) === 1 ? "" : "s"}?
            </DialogTitle>
            <DialogDescription>
              {purgePreview?.permanent
                ? "Permanent Delete mode is active. These non-Google folders under Documents\\Fonths will be permanently deleted. Your Uploads folder and C:\\Windows\\Fonts are never touched."
                : "Recycle Bin mode is active. These non-Google folders under Documents\\Fonths will move to the Recycle Bin. Your Uploads folder and C:\\Windows\\Fonts are never touched."}
            </DialogDescription>
          </DialogHeader>
          {purgePreview?.candidates.length ? (
            <div className="fm-scroll max-h-40 overflow-y-auto rounded-md border border-border bg-secondary/40 p-2 text-xs text-muted-foreground">
              {purgePreview.candidates.slice(0, 40).join(", ")}
              {purgePreview.candidates.length > 40
                ? ` +${purgePreview.candidates.length - 40} more`
                : ""}
            </div>
          ) : null}
          <div className="fm-dialog-footer">
            <Button type="button" variant="ghost" onClick={() => setPurgePreview(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              data-testid="purge-non-google-confirm"
              onClick={() => void handleConfirmPurgeNonGoogle()}
            >
              {purgePreview?.permanent ? "Permanently purge" : "Move to Recycle Bin"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(verifyReport)} onOpenChange={(next) => !next && setVerifyReport(null)}>
        <DialogContent data-testid="verify-google-report-dialog">
          <DialogHeader>
            <DialogTitle>
              Found {verifyReport?.issueCount ?? 0} Google famil{(verifyReport?.issueCount ?? 0) === 1 ? "y" : "ies"} with integrity issues
            </DialogTitle>
            <DialogDescription>
              Deep-verified {(verifyReport?.checkedFiles ?? 0).toLocaleString()} font files across{" "}
              {(verifyReport?.checkedFamilies ?? 0).toLocaleString()} families (
              {(verifyReport?.healthyFamilies ?? 0).toLocaleString()} healthy).
            </DialogDescription>
          </DialogHeader>
          <div className="fm-scroll max-h-60 space-y-1.5 overflow-y-auto rounded-md border border-border bg-secondary/40 p-2.5 text-xs">
            {verifyReport?.issues.map((issue) => (
              <div key={issue.family} className="rounded bg-background/60 px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{issue.family}</span>
                  <span className="font-mono text-[11px] text-amber-500">
                    {issue.corruptFiles > 0 ? `${issue.corruptFiles} corrupt` : `${issue.intactFiles} intact`}
                  </span>
                </div>
                <p className="mt-0.5 text-muted-foreground">{issue.reason}</p>
                {issue.brokenFiles.length > 0 ? (
                  <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                    {issue.brokenFiles.slice(0, 3).join("; ")}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
          <div className="fm-dialog-footer">
            <Button type="button" variant="ghost" onClick={() => setVerifyReport(null)}>
              Close
            </Button>
            <Button
              type="button"
              data-testid="verify-google-repair-btn"
              disabled={syncingCdn}
              onClick={() => {
                const targets = (verifyReport?.issues ?? []).map((i) => i.family);
                setVerifyReport(null);
                if (!targets.length) return;
                setSyncingCdn(true);
                void repairIncompleteFamilies(targets)
                  .then(() => syncManagedDocumentsRoot().catch(() => undefined))
                  .finally(() => setSyncingCdn(false));
              }}
            >
              Repair affected ({verifyReport?.issueCount ?? 0})
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
