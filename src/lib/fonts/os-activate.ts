import { toast } from "sonner";
import { documentsFamilyFolder, FAMILY_NAME_MARKER, GOOGLE_SUBDIR, safeSegment, UPLOADS_SUBDIR } from "./family-folder";
import { inDesktopShell } from "@/lib/desktop/open-fonts";
import { isGoogleCatalog } from "./catalog";
import { firstSettledAllowlistedFamily } from "./gdi-incapable";
import { idbGet } from "./idb";
import { evictFamilyPreview, unloadLocalFont } from "./loader";
import type { FontRecord } from "./types";
import { docsVfSyncOwnsJob } from "./docs-vf-sync-ownership.mjs";
import { openFontCacheRestartPrompt } from "./font-cache-prompt";
import { absorbReadyNames } from "./ready-batch";

export {
  cancelToastKind,
  docsVfSyncOwnsJob,
  isDocsRefreshJobCurrent,
} from "./docs-vf-sync-ownership.mjs";

import type {
  CancelDownloadOpts,
  DiskFamilyInfo,
  DownloadJobState,
  FontsourceOfferResult,
  GdiSessionState,
  ProgressOwner,
  RepairResult,
  SyncDocsResult,
} from "./activation/types";
import {
  clearSessionGdiRefused,
  getGdiSessionState,
  listSessionFamilies,
  rememberSessionFamilies,
  setSessionBootPollStarter,
  tauriInvoke,
  waitSessionBoot,
} from "./activation/session-bridge";
import {
  managedDocumentsRoot,
  openActivatedFolder,
  pruneUnknownFolders,
  scanDiskFamilies,
} from "./activation/disk-ops";

export type {
  CancelDownloadOpts,
  DiskFamilyInfo,
  DownloadJobState,
  FontsourceOfferResult,
  GdiSessionState,
  ProgressOwner,
  RepairResult,
  SyncDocsResult,
};
export {
  clearSessionGdiRefused,
  getGdiSessionState,
  listSessionFamilies,
  managedDocumentsRoot,
  openActivatedFolder,
  pruneUnknownFolders,
  rememberSessionFamilies,
  scanDiskFamilies,
  waitSessionBoot,
};

const EMPTY: DownloadJobState = {
  running: false,
  paused: false,
  mode: "idle",
  owner: "idle",
  done: 0,
  total: 0,
  failed: 0,
  skipped: 0,
  current: "",
  failedNames: [],
  failedDetails: [],
  settledNames: [],
};

let job: DownloadJobState = { ...EMPTY };
const listeners = new Set<() => void>();

let lastRemoveProgressAt = 0;

export function getLastRemoveProgressAt(): number {
  return lastRemoveProgressAt;
}

/** Begin a progress-owned job. Never steal another owner's sticky current/totals. */
function beginOwnedJob(
  owner: Exclude<ProgressOwner, "idle">,
  patch: Partial<DownloadJobState> & { total: number; current?: string },
) {
  const sameOwnerBusy = (job.running || job.paused) && job.owner === owner;
  if ((job.running || job.paused) && job.owner !== owner && job.owner !== "idle") {
    // Another owner is active — do not overwrite their bar (split owners).
    return false;
  }
  // 1.0.206k: download failures must not gate Deactivate Cancel (stale lastFailedNames).
  if (owner === "remove") lastFailedNames = [];
  if (owner === "remove") lastRemoveProgressAt = Date.now();
  job = {
    running: true,
    paused: false,
    mode: owner,
    owner,
    done: sameOwnerBusy ? job.done : 0,
    total: sameOwnerBusy ? Math.max(job.total, patch.total) : patch.total,
    failed: sameOwnerBusy ? job.failed : 0,
    skipped: sameOwnerBusy ? job.skipped : 0,
    current: patch.current ?? "",
    failedNames: sameOwnerBusy ? job.failedNames : [],
    failedDetails: sameOwnerBusy ? job.failedDetails : [],
    settledNames: sameOwnerBusy ? (job.settledNames ?? []) : [],
  };
  markJobClock(true, false);
  emit();
  return true;
}

function finishOwnedJob(owner: ProgressOwner, keepSettled = false) {
  if (job.owner !== owner && job.owner !== "idle" && job.mode !== owner) return;
  const settled = keepSettled ? (job.settledNames ?? []) : [];
  job = {
    ...EMPTY,
    settledNames: settled,
    // settled-idle Done chrome when names remain
    ...(settled.length ? { current: "", mode: "idle" as const, owner: "idle" as const } : {}),
  };
  resetJobClock();
  emit();
}



let clockStarted = 0;
let clockPausedAt = 0;
let clockPausedMs = 0;

function resetJobClock() {
  clockStarted = 0;
  clockPausedAt = 0;
  clockPausedMs = 0;
}

function markJobClock(running: boolean, paused: boolean) {
  const now = Date.now();
  if (!running && !paused) {
    resetJobClock();
    return;
  }
  if (!clockStarted) clockStarted = now;
  if (paused) {
    if (!clockPausedAt) clockPausedAt = now;
    return;
  }
  if (clockPausedAt) {
    clockPausedMs += now - clockPausedAt;
    clockPausedAt = 0;
  }
}

/** Active elapsed ms for ETA — paused time is excluded so Resume does not look like a restart. */
export function getJobClock(): { activeMs: number } {
  if (!clockStarted) return { activeMs: 0 };
  const extra = clockPausedAt ? Date.now() - clockPausedAt : 0;
  return { activeMs: Math.max(0, Date.now() - clockStarted - clockPausedMs - extra) };
}

function notifyDownloadResult(
  done: number,
  failed: number,
  names: string[],
  details: string[],
  settledNames: string[] = [],
) {
  lastFailedNames = names.slice();
  if (settledNames.length) {
    void import("./store").then(({ useFontStore }) => {
      const st = useFontStore.getState();
      st.addSettledFamilies(settledNames);
      st.recordSessionSettled(settledNames);
    });
  }
  if (failed > 0 && names.length) {
    const preview = (details.length ? details : names).slice(0, 4).join("; ");
    const extra = names.length > 4 ? ` +${names.length - 4} more` : "";
    toast.error(
      `${names.length} typeface${names.length === 1 ? "" : "s"} failed — tap Retry`,
      {
        id: "fm-activate-error",
        description: `${preview}${extra}. Tried jsDelivr + unpkg with cache-bust. Close Word/Adobe if locked, or Open folder and delete then Retry.`,
        duration: 24_000,
        action: {
          label: "Open folder",
          onClick: () => void openActivatedFolder(),
        },
      },
    );
    return;
  }
  if (done > 0 || settledNames.length) {
    const settled = settledNames.length;
    void import("./store").then(({ useFontStore, visibleSettledFamilies }) => {
      const st = useFontStore.getState();
      if (settledNames.length) {
        st.addSettledFamilies(settledNames);
        st.recordSessionSettled(settledNames);
      }
      const { googleFonts, activated, diskFamilies, settledFamilies, diskFamilySet, sessionSettledSet } =
        useFontStore.getState();
      const gN = googleFonts.length;
      const liveCount = activated.length;
      const settledN = visibleSettledFamilies(
        settledFamilies,
        diskFamilySet,
        sessionSettledSet,
      ).length;
      const title = `Live ${liveCount.toLocaleString()} · Settled ${settledN.toLocaleString()} · Google ${gN.toLocaleString()} · Disk ${diskFamilies.length.toLocaleString()}`;
      // Prefer hard/soft settle-capable name so toast preview cannot hard-only-lie.
      const allowlisted = firstSettledAllowlistedFamily(settledNames);
      const settledPreview = allowlisted
        ? [allowlisted, ...settledNames.filter((n) => n.toLowerCase() !== allowlisted.toLowerCase())]
            .slice(0, 3)
            .join(", ")
        : settledNames.slice(0, 3).join(", ");
      // 1.0.188: no Try Fontsource download for allowlisted Settled — calm Open folder only.
      const chrome = settled > 0 ? toast.message : toast.success;
      chrome(title, {
        id: "fm-activate-summary",
        description: settled
          ? `${settledPreview || "Settled faces"} on disk · Windows won’t load for apps this session. Not Activated.`
          : "Files: Documents → Fonths → Providers → Google (catalog) & Uploads (local). Intact files were not fetched again.",
        duration: settled ? 16_000 : 8_000,
        action: {
          label: "Open folder",
          onClick: () => void openActivatedFolder(),
        },
      });
    });
  }
}

/** 1.0.188: no-op Settled info — Rust no longer downloads Fontsource for allowlist. */
export async function tryFontsourceGdiOffer(family: string): Promise<FontsourceOfferResult | null> {
  if (!(await inDesktopShell())) return null;
  try {
    const r = await tauriInvoke<FontsourceOfferResult>("try_fontsource_gdi_offer", { family });
    if (!r) return null;
    // Activated only if Add>0 (should not happen — offer does not fetch). Keep honesty.
    if (r.added > 0) {
      const { useFontStore } = await import("./store");
      await commitReadyFamilies([r.family]);
      useFontStore.getState().setSettledFamilies(
        useFontStore.getState().settledFamilies.filter((n) => n.toLowerCase() !== family.toLowerCase()),
      );
      toast.success(`${r.family} Activated`, { description: r.message });
    } else {
      const { useFontStore } = await import("./store");
      const st = useFontStore.getState();
      st.addSettledFamilies([r.family]);
      st.recordSessionSettled([r.family]);
      toast.message(`Settled — ${r.family}`, {
        description: r.message || "On disk · Windows won’t load (not Activated). Fontsource download skipped.",
        duration: 14_000,
      });
    }
    return r;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "offer failed");
    toast.message("Settled", { description: msg });
    return null;
  }
}

let lastFailedNames: string[] = [];
let lastReadyCount = 0;

/** Never lock the document — DownloadBar is non-blocking. Keep clear as a defensive no-op. */
function unlockUi() {
  if (typeof document === "undefined") return;
  document.body.style.pointerEvents = "";
  document.documentElement.style.pointerEvents = "";
}

const READY_FLUSH_MS = 450;
const PROGRESS_EMIT_MS = 300;
let readyCumulative: string[] = [];
let readyFlushTimer = 0;
let lastFlushedReadyLen = 0;
let progressEmitTimer = 0;
let lastProgressEmit = 0;
let lastPayloadSig = "";

function flushReadyFamilies(): Promise<void> {
  if (readyFlushTimer) {
    window.clearTimeout(readyFlushTimer);
    readyFlushTimer = 0;
  }
  const names = readyCumulative;
  if (!names.length) return Promise.resolve();
  const delta = names.slice(lastFlushedReadyLen);
  lastFlushedReadyLen = names.length;
  if (!delta.length) return Promise.resolve();
  return commitReadyFamilies(delta);
}

function queueReadyFamilies(cumulative: string[]) {
  if (!cumulative.length) return;
  readyCumulative = cumulative;
  if (readyFlushTimer) return;
  const delay = lastFlushedReadyLen === 0 ? 16 : READY_FLUSH_MS;
  readyFlushTimer = window.setTimeout(() => {
    readyFlushTimer = 0;
    void flushReadyFamilies();
  }, delay);
}

function resetReadyBatching() {
  if (readyFlushTimer) {
    window.clearTimeout(readyFlushTimer);
    readyFlushTimer = 0;
  }
  readyCumulative = [];
  lastFlushedReadyLen = 0;
  lastReadyCount = 0;
  lastPayloadSig = "";
}

function commitReadyFamilies(names: string[]): Promise<void> {
  if (!names.length) return Promise.resolve();
  return import("./store").then(({ isBootRestoringId, useFontStore }) => {
    const { googleFonts, localFonts, markLiveActivated, pendingSet, activatedSet } =
      useFontStore.getState();
    // Two-lane maps — Google catalog vs local files stay separate.
    const googleByFamily = new Map<string, string>();
    const localIdsByFamily = new Map<string, string[]>();
    for (const font of googleFonts) {
      googleByFamily.set(font.family.toLowerCase(), font.id);
    }
    for (const font of localFonts) {
      const key = font.family.toLowerCase();
      const arr = localIdsByFamily.get(key);
      if (arr) arr.push(font.id);
      else localIdsByFamily.set(key, [font.id]);
    }
    const ids: string[] = [];
    const seenFamily = new Set<string>();
    for (const name of names) {
      const key = name.trim().toLowerCase();
      if (!key || seenFamily.has(key)) continue;
      const gId = googleByFamily.get(key);
      const localList = localIdsByFamily.get(key) ?? [];
      // Prefer explicit queued/active/restoring IDs (including all sibling cuts of a local static
      // family), then Google or first local cut.
      const matchingLocals = localList.filter(
        (id) => pendingSet.has(id) || activatedSet.has(id) || isBootRestoringId(id),
      );
      if (matchingLocals.length > 0) {
        seenFamily.add(key);
        for (const id of matchingLocals) ids.push(id);
      } else if (gId && (pendingSet.has(gId) || activatedSet.has(gId) || isBootRestoringId(gId))) {
        seenFamily.add(key);
        ids.push(gId);
      } else if (gId) {
        seenFamily.add(key);
        ids.push(gId);
      } else if (localList.length > 0) {
        seenFamily.add(key);
        ids.push(localList[0]!);
      }
    }
    if (ids.length) markLiveActivated(ids);
    useFontStore.getState().addDiskFamilies(names);
  });
}

let activeGoogleDispatchCount = 0;
let activeLocalRegisterCount = 0;

/** Flush ready marks (await markLiveActivated) then clear pending — never clear first.
 * Pass familyNames to scope the clear (mixed Activate All: google on-disk finish must not wipe local install-queue pending).
 * With no names, clear pending Google fonts only — never a nuclear clearPendingActivate(). */
async function finalizeReadyAndClearPending(familyNames?: string[]) {
  await flushReadyFamilies();
  if (activeGoogleDispatchCount > 0 || activeLocalRegisterCount > 0) return;
  resetReadyBatching();
  if (familyNames?.length) {
    await clearPendingForFamilyNames(familyNames);
    return;
  }
  const { useFontStore } = await import("./store");
  const { googleFonts, clearPendingActivate, pendingSet } = useFontStore.getState();
  const ids = googleFonts.filter((font) => pendingSet.has(font.id)).map((font) => font.id);
  if (ids.length) clearPendingActivate(ids);
}

/** Direct callers (restore/resume) commit immediately; progress path uses queueReadyFamilies. */
function applyReadyFamilies(names: string[]) {
  if (!names.length) return;
  if (pollTimer || job.running || job.paused) queueReadyFamilies(names);
  else void commitReadyFamilies(names);
}


/** Drop pendingActivate for family names that did not make the registered/live list. */
async function clearPendingForFamilyNames(names: string[]) {
  if (!names.length) return;
  const { useFontStore } = await import("./store");
  const { googleFonts, localFonts, clearPendingActivate, pendingSet } = useFontStore.getState();
  const drop = new Set(names.map((n) => n.trim().toLowerCase()));
  const ids = [...googleFonts, ...localFonts]
    .filter((font) => drop.has(font.family.toLowerCase()) && pendingSet.has(font.id))
    .map((font) => font.id);
  if (ids.length) clearPendingActivate(ids);
}


const MAX_RETRY_ATTEMPTS = 3;
const retryAttempts = new Map<string, number>();

export async function retryFailedDownloads(): Promise<void> {
  if (job.running && job.mode === "download") {
    startGooglePoll("download");
    toast.message("Download already running", {
      description: "Cancel first if you need to stop, then Retry remaining failures.",
    });
    return;
  }
  const names = (lastFailedNames.length ? lastFailedNames : job.failedNames).slice();
  if (!names.length) {
    toast.message("Nothing to retry", {
      description: "No failed families in this session. Delete files in Documents, then Activate again.",
      action: { label: "Open folder", onClick: () => void openActivatedFolder() },
    });
    return;
  }
  const capped: string[] = [];
  const exhausted: string[] = [];
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if ((retryAttempts.get(key) ?? 0) >= MAX_RETRY_ATTEMPTS) exhausted.push(name);
    else capped.push(name);
  }
  if (!capped.length) {
    toast.error("Retry limit reached — stopped", {
      description: `${exhausted.slice(0, 6).join(", ")}${exhausted.length > 6 ? "…" : ""}. Close Word/Adobe, Explorer-delete the family folder (empty = missing), then Activate again.`,
      duration: 28_000,
      action: { label: "Open folder", onClick: () => void openActivatedFolder() },
    });
    return;
  }
  for (const name of capped) {
    const key = name.trim().toLowerCase();
    retryAttempts.set(key, (retryAttempts.get(key) ?? 0) + 1);
  }
  const { useFontStore } = await import("./store");
  const storeState = useFontStore.getState();
  const googleFamSet = new Set(storeState.googleFonts.map((f) => f.family.trim().toLowerCase()));
  const localToRetry: FontRecord[] = [];
  const googleCapped: string[] = [];
  for (const name of capped) {
    const key = name.trim().toLowerCase();
    const matchingLocals = storeState.localFonts.filter(
      (f) => f.family.trim().toLowerCase() === key,
    );
    if (matchingLocals.length > 0 && !googleFamSet.has(key)) {
      localToRetry.push(...matchingLocals);
    } else {
      googleCapped.push(name);
    }
  }
  if (localToRetry.length > 0) {
    const localNameKeys = new Set(localToRetry.map((f) => f.family.trim().toLowerCase()));
    lastFailedNames = exhausted.concat(
      capped.filter((n) => !localNameKeys.has(n.trim().toLowerCase())),
    );
    job = {
      ...job,
      failed: Math.max(0, job.failed - (capped.length - googleCapped.length)),
      failedNames: lastFailedNames,
    };
    emit();
    storeState.setActivatedMany(
      localToRetry.map((f) => f.id),
      true,
    );
    if (!googleCapped.length) return;
  }
  try {
    const added = await tauriInvoke<number>("retry_google_downloads", { families: googleCapped });
    if (added) {
      lastFailedNames = exhausted.slice();
      toast.message("Retrying — re-stage + register (no library wipe)", {
        description: `${added.toLocaleString()} ${added === 1 ? "family" : "families"} (attempt capped at ${MAX_RETRY_ATTEMPTS}). Intact files re-Add; missing faces download without wiping the folder.`,
      });
      startGooglePoll("download");
      return;
    }
    toast.error("Retry did not queue — not a silent success", {
      description:
        googleCapped.slice(0, 6).join(", ") +
        (googleCapped.length > 6 ? "…" : "") +
        ". Folder may still be locked, or already queued. Open Documents, delete the family folder if empty/corrupt, then Retry.",
      duration: 24_000,
      action: { label: "Open folder", onClick: () => void openActivatedFolder() },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "retry failed");
    toast.error("Retry failed", {
      description: msg,
      duration: 24_000,
      action: { label: "Open folder", onClick: () => void openActivatedFolder() },
    });
  }
}

export async function skipFailedDownloads(): Promise<void> {
  const names = (lastFailedNames.length ? lastFailedNames : job.failedNames).slice();
  if (!names.length) return;
  await tauriInvoke<number>("skip_google_failures", { families: names }).catch(() => 0);
  lastFailedNames = [];
  expectKind = "";
  job = { ...EMPTY };
  emit();
  void import("./store").then(({ useFontStore }) => {
    const { googleFonts, localFonts, clearPendingActivate } = useFontStore.getState();
    const drop = new Set(names.map((n) => n.trim().toLowerCase()));
    const ids = [...googleFonts, ...localFonts]
      .filter((font) => drop.has(font.family.toLowerCase()))
      .map((font) => font.id);
    if (ids.length) clearPendingActivate(ids);
  });
  toast.message(`Skipped ${names.length.toLocaleString()} — not downloaded`, {
    description: "They stay in the catalog. Activate one later, or Retry.",
  });
}

export async function restoreSessionFromDisk(families: string[]): Promise<{
  ready: string[];
  missing: string[];
  onDisk: string[];
}> {
  const empty = { ready: [] as string[], missing: [] as string[], onDisk: [] as string[] };
  if (!(await inDesktopShell())) return empty;
  void bindDownloadEvents();
  const plan = await tauriInvoke<{
    ready: string[];
    missing: string[];
    on_disk?: string[];
  }>("plan_google_activation", { families }).catch(() => null);
  const onDisk = plan?.on_disk?.length ? plan.on_disk : (plan?.ready ?? []);
  const readyNames = plan?.ready ?? [];
  if (!readyNames.length) {
    return { ready: [], missing: plan?.missing ?? [], onDisk };
  }
  // Worker + poll — invoke no longer awaits GDI (1.0.165). Catch/start-fail → [].
  const ready = await activateOnDiskAndWait(readyNames);
  if (ready?.length) applyReadyFamilies(ready);
  return { ready: ready ?? [], missing: plan?.missing ?? [], onDisk };
}

export async function resumeGoogleFamilies(families: string[]): Promise<void> {
  if (!families.length) return;
  if (!(await inDesktopShell())) return;
  void bindDownloadEvents();
  const plan = await tauriInvoke<{ ready: string[]; missing: string[] }>("plan_google_activation", {
    families,
  }).catch(() => null);
  const missing = plan?.missing ?? families;
  if (plan?.ready.length) {
    // Same honesty — start-fail / timeout → [] (no false live).
    const ready = await activateOnDiskAndWait(plan.ready);
    if (ready?.length) applyReadyFamilies(ready);
  }
  if (!missing.length) return;
  // 1.0.205/206: parallel intents (same as Activate). Missing store row → catalog
  // "other" / disk stamp / planned — never blind "google" (wrong-pipes Fontsource).
  const { useFontStore } = await import("./store");
  const { GOOGLE_FONTS } = await import("./catalog");
  const { googleFonts, localFonts } = useFontStore.getState();
  const byFamily = new Map<string, FontRecord>();
  for (const font of [...googleFonts, ...localFonts, ...GOOGLE_FONTS]) {
    const key = font.family.trim().toLowerCase();
    if (!byFamily.has(key)) byFamily.set(key, font);
  }
  const resumeFamilies: string[] = [];
  const intents: Array<"google" | "fontsource" | "local"> = [];
  for (const name of missing) {
    const font = byFamily.get(name.trim().toLowerCase());
    if (font) {
      resumeFamilies.push(name);
      intents.push(fetchIntentFor(font));
      continue;
    }
    const resolved = await tauriInvoke<string | null>("resolve_family_fetch_intent", {
      family: name,
    }).catch(() => null);
    if (resolved === "google" || resolved === "fontsource" || resolved === "local") {
      resumeFamilies.push(name);
      intents.push(resolved);
      continue;
    }
    // Ambiguous — skip rather than wrong-pipe Fontsource vs Google.
  }
  if (!resumeFamilies.length) return;
  const added = await tauriInvoke<number>("start_google_downloads", {
    families: resumeFamilies,
    intents,
  }).catch(() => 0);
  if (added) startGooglePoll("download");
}

/** 1.0.206u: Refresh Documents — purge redundant statics when intact VF present. */
export async function syncDocumentsVfPolicy(): Promise<SyncDocsResult | null> {
  if (!(await inDesktopShell())) return null;
  // Cancel from Refreshing toast before invoke: sticky pending, do not start Rust.
  if (docsVfSyncCancelPending && !docsVfSyncActive) {
    docsVfSyncCancelPending = false;
    return {
      familiesSeen: 0,
      familiesPurged: 0,
      staticsDeleted: 0,
      locked: 0,
      cancelled: true,
      cancelArrivedLate: false,
    };
  }
  // Arm sticky BEFORE beginOwnedJob so Cancel during shared "Scanning Documents…" is docs-owned.
  docsVfSyncActive = true;
  docsVfSyncSessionLive = true;
  docsVfSyncCancelPending = false;
  docsVfSyncCancelToasted = false;
  if (!beginOwnedJob("download", { total: 1, current: "Scanning Documents…" })) {
    docsVfSyncActive = false;
    docsVfSyncSessionLive = false;
    toast.message("Busy", {
      description: "Activate/download already running — Cancel or wait, then Refresh again.",
    });
    return null;
  }
  // Cancel raced after arm / before job paint — do not run Rust.
  if (docsVfSyncCancelPending) {
    docsVfSyncActive = false;
    docsVfSyncSessionLive = false;
    docsVfSyncCancelPending = false;
    finishOwnedJob("download");
    return {
      familiesSeen: 0,
      familiesPurged: 0,
      staticsDeleted: 0,
      locked: 0,
      cancelled: true,
      cancelArrivedLate: false,
    };
  }
  startGooglePoll("download");
  try {
    const raw = await tauriInvoke<{
      familiesSeen?: number;
      families_seen?: number;
      familiesPurged?: number;
      families_purged?: number;
      staticsDeleted?: number;
      statics_deleted?: number;
      locked?: number;
      cancelled?: boolean;
    }>("sync_documents_vf_policy");
    if (!raw) return null;
    // 1.0.206ad: yield so a concurrent pointerdown can arm pending before we classify
    // (settle-then-click race → never toast success when cancel already queued).
    await Promise.resolve();
    // 1.0.206aa amend: only raw.cancelled may mean "Documents refresh cancelled".
    // Sticky pending + finished Rust → cancelArrivedLate (honest late toast), never soft-lie OR.
    const cancelled = Boolean(raw.cancelled);
    const cancelArrivedLate = !cancelled && docsVfSyncCancelPending;
    const result = {
      familiesSeen: raw.familiesSeen ?? raw.families_seen ?? 0,
      familiesPurged: raw.familiesPurged ?? raw.families_purged ?? 0,
      staticsDeleted: raw.staticsDeleted ?? raw.statics_deleted ?? 0,
      locked: raw.locked ?? 0,
      cancelled,
      cancelArrivedLate,
    };
    // Never clear sticky on a path that looks like success if pending is set.
    if (!cancelled && !cancelArrivedLate && !docsVfSyncCancelPending) {
      docsVfSyncCancelPending = false;
      docsVfSyncCancelToasted = false;
    }
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "sync failed");
    toast.error("Could not refresh Documents", { id: "sync-docs-vf", description: msg });
    docsVfSyncCancelPending = false;
    docsVfSyncCancelToasted = false;
    return null;
  } finally {
    // Clear active + session-live — Escape after settle must no-op (no success overwrite).
    // Sticky pending/toasted outlive this so late-cancel classification still works.
    docsVfSyncActive = false;
    docsVfSyncSessionLive = false;
    finishOwnedJob("download");
  }
}

/** Keep library diskFamilies in sync with Documents\Fonths (incl. empty folder cleanup). */
export async function syncManagedDocumentsRoot(): Promise<DiskFamilyInfo[]> {
  const rows = await scanDiskFamilies();
  const names = rows.map((r) => r.name);
  void import("./store").then(({ useFontStore }) => {
    const store = useFontStore.getState();
    store.setDiskFamilies(names);
    // Variable badge/facet = intact on-disk *-variable-* only (never catalog alone).
    // Empty `rows` clears stale diskHealth / settledFamilies / sessionSettledFamilies.
    store.applyDiskStatusHonesty(rows);
  });
  void import("./loader").then(({ noteDiskFamilies }) => {
    noteDiskFamilies(names);
  });
  return rows;
}

function toastNameHealLocked(locked: number, healed = 0) {
  const faces = `${locked.toLocaleString()} face${locked === 1 ? "" : "s"} locked`;
  const healedBit =
    healed > 0 ? `Healed ${healed.toLocaleString()}; ${locked.toLocaleString()} locked skipped. ` : "";
  toast.error(`${faces} — deactivate fonts or quit Adobe/Word, then Repair`, {
    description: `${healedBit}Illustrator, fontdrvhost, or another app is holding mashed TTFs. Quit those apps (or Deactivate), then Repair again.`,
    duration: 24_000,
    action: { label: "Open folder", onClick: () => void openActivatedFolder() },
  });
}

function toastSessionRecoveryLocked(locked: number, attempted = 0) {
  const faces = `${locked.toLocaleString()} face${locked === 1 ? "" : "s"} still write-locked`;
  const attemptedBit =
    attempted > 0 ? ` after Remove (attempted ${attempted.toLocaleString()})` : "";
  toast.error(`Session recovery: ${faces}`, {
    description: `Prior quit left Win32 session stage files held by fontdrvhost/Adobe${attemptedBit}. Keep Headless Background Daemon ON in Settings (or Deactivate-all / reboot) so files stay unlocked.`,
    duration: 28_000,
    action: { label: "Open folder", onClick: () => void openActivatedFolder() },
  });
}

function toastGdiPressure(objects: number, quota: number, message?: string) {
  const n = Math.max(0, objects);
  const cap = quota > 0 ? quota : 10_000;
  toast.message(`Win32 handle quota ${n.toLocaleString()} / ${cap.toLocaleString()}`, {
    id: "gdi-pressure",
    description:
      message ||
      "Windows per-process handle ceiling is 10,000, not one per activated family. Deactivate some typefaces if this window hitches. Live marks stay honest.",
    duration: 16_000,
  });
}

function toastFontCacheHeld(locked: number, accessDenied = false, holders: string[] = []) {
  const n = Math.max(locked, accessDenied ? 1 : 0);
  const holderSuffix = holders.length ? ` · held by ${holders.join(", ")}` : "";
  toast.error(
    `Font Cache still holding ${n.toLocaleString()} files${holderSuffix}`,
    {
      description: holders.length
        ? `Close ${holders.join(", ")} (or retry as admin / reboot) so locked font files release cleanly.`
        : accessDenied
          ? "Windows Font Cache service restart needs elevation. Run Fonths as admin once after Deactivate, or reboot so Documents TTFs unlock."
          : "svchost (LOCAL SERVICE / Font Cache) is still holding Documents TTFs after Deactivate. Retry Deactivate as admin, or reboot.",
      duration: 28_000,
      action: { label: "Open folder", onClick: () => void openActivatedFolder() },
    },
  );
}

export async function repairIncompleteFamilies(families: string[] = []): Promise<number> {
  if (!(await inDesktopShell())) return 0;
  void bindDownloadEvents();
  try {
    const result =
      (await tauriInvoke<RepairResult>("repair_incomplete_families", { families })) ?? {
        queued: 0,
        healed: 0,
        locked: 0,
        write_failed: 0,
        var_ensured: 0,
      };
    const locked = (result.locked ?? 0) + (result.write_failed ?? 0);
    const healed = result.healed ?? 0;
    const queued = result.queued ?? 0;
    const varEnsured = result.var_ensured ?? 0;
    const work = queued + healed + varEnsured;

    if (locked > 0) {
      toastNameHealLocked(locked, healed);
    }
    if (queued > 0) {
      toast.message("Repairing incomplete families", {
        description: `${queued.toLocaleString()} ${queued === 1 ? "family" : "families"} — re-fetching missing faces.${
          healed ? ` Also healed ${healed.toLocaleString()} name${healed === 1 ? "" : "s"}.` : ""
        }`,
      });
      startGooglePoll("download");
    } else if (healed > 0 && locked === 0) {
      toast.success(
        `Healed ${healed.toLocaleString()} face name${healed === 1 ? "" : "s"}`,
        {
          description: varEnsured
            ? `Also ensured ${varEnsured.toLocaleString()} catalog variable face${varEnsured === 1 ? "" : "s"}.`
            : "Illustrator-friendly family/style split rewritten in place.",
        },
      );
    } else if (varEnsured > 0 && locked === 0) {
      toast.success(
        `Ensured ${varEnsured.toLocaleString()} variable face${varEnsured === 1 ? "" : "s"}`,
        { description: "Catalog vars added to complete folders." },
      );
    } else if (work === 0 && locked === 0) {
      toast.message("Nothing to repair", {
        description: "Every on-disk family has a .complete marker, or Documents is empty.",
      });
    }
    return work + locked;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "repair failed");
    toast.error("Repair failed", {
      description: msg,
      action: { label: "Open folder", onClick: () => void openActivatedFolder() },
    });
    return 0;
  }
}

/**
 * Download a Google Fonts family to `Documents\Fonths\Providers\Google` without activating it
 * in Windows. Uses Rust's existing `repair_files_only` path so inactive fonts stay inactive.
 */
export async function downloadGoogleFamilyOnly(family: string): Promise<boolean> {
  const clean = family.trim();
  if (!clean) return false;
  if (!(await inDesktopShell())) {
    toast.message("Download requires the Windows desktop app", {
      description: "Web preview streams Google Fonts directly from Google's CDN.",
    });
    return false;
  }
  void bindDownloadEvents();
  toast.message(`Downloading ${clean} to library (inactive)…`, {
    id: `fm-dl-only-${clean.toLowerCase()}`,
    description: "Files will be saved offline without activating in Windows.",
  });
  try {
    const result = await tauriInvoke<RepairResult>("repair_incomplete_families", {
      families: [clean],
    });
    const queued = result?.queued ?? 0;
    if (queued > 0) {
      startGooglePoll("download");
      void syncManagedDocumentsRoot();
      return true;
    }
    await syncManagedDocumentsRoot();
    toast.success(`${clean} is ready on disk (inactive)`, {
      id: `fm-dl-only-${clean.toLowerCase()}`,
      description: "Available offline for inspection and glyph browsing.",
    });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "download failed");
    toast.error(`Could not download ${clean}`, {
      id: `fm-dl-only-${clean.toLowerCase()}`,
      description: msg,
    });
    return false;
  }
}

function emit() {
  job = { ...job };
  listeners.forEach((fn) => fn());
}

/** Clear the progress bar only — store settledFamilies stay. Settled-idle Done / auto-hide. */
export function dismissDownloadBar() {
  job = { ...EMPTY };
  resetJobClock();
  emit();
}

export function getDownloadJob(): DownloadJobState {
  return job;
}

export function subscribeDownloadJob(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function yieldUi() {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function slugFamily(family: string) {
  return family
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}


type OnDiskProgressSnap = {
  running: boolean;
  paused?: boolean;
  done: number;
  total: number;
  failed: number;
  current: string;
  failed_names?: string[];
  failed_details?: string[];
  ready_names?: string[];
  settled_names?: string[];
  skipped?: number;
  kind?: string;
};

/**
 * 1.0.165: activate_families_on_disk returns immediately (Ok([]) = accepted).
 * GDI register runs on a Rust worker; live marks come from progress ready_names.
 * Invoke throw/reject still means nothing started → [] (honesty).
 */
async function startActivateOnDisk(families: string[]): Promise<boolean> {
  if (!families.length) return false;
  void bindDownloadEvents();
  try {
    await tauriInvoke<string[]>("activate_families_on_disk", { families });
    return true;
  } catch {
    return false;
  }
}

/** Poll until on-disk register worker idles; return ready_names (pending-until-GDI). */
async function waitForOnDiskRegisterIdle(timeoutMs = 30 * 60_000): Promise<string[]> {
  const start = Date.now();
  let sawRunning = false;
  while (Date.now() - start < timeoutMs) {
    try {
      const p = await tauriInvoke<OnDiskProgressSnap>("google_download_progress");
      if (p.running || p.paused) sawRunning = true;
      applyPayload(p);
      if (sawRunning && !p.running && !p.paused) {
        return (p.ready_names ?? []).slice();
      }
      if (
        !p.running &&
        !p.paused &&
        p.kind === "download" &&
        p.total > 0 &&
        p.done + p.failed >= p.total &&
        ((p.ready_names?.length ?? 0) > 0 || (p.failed_names?.length ?? 0) > 0)
      ) {
        return (p.ready_names ?? []).slice();
      }
    } catch {
      /* ignore */
    }
    await new Promise<void>((r) => window.setTimeout(r, 200));
  }
  return [];
}

/** Start worker + wait for ready_names (restore / single-family / resume). */
async function activateOnDiskAndWait(families: string[]): Promise<string[]> {
  if (!families.length) return [];
  beginOwnedJob("register", { total: families.length, current: "Checking disk…" });
  startGooglePoll("register");
  const started = await startActivateOnDisk(families);
  if (!started) {
    finishOwnedJob("register");
    return [];
  }
  return waitForOnDiskRegisterIdle();
}


const installedCache = new Set<string>();

function cacheHas(family: string) {
  return installedCache.has(family.toLowerCase());
}


async function writeAndRegister(
  family: string,
  fileName: string,
  bytes: Uint8Array,
  source: "google" | "local" = "local",
  register = true,
): Promise<string> {
  // Card 36: non-ASCII families get their own u-<hash> folder (same as Rust).
  // FontBase-style separation: Google Fonts under Google/, uploaded/added files under Uploads/.
  const fam = documentsFamilyFolder(family);
  const container = source === "local" ? UPLOADS_SUBDIR : GOOGLE_SUBDIR;
  const file = safeSegment(fileName);
  const { mkdir, writeFile, exists, stat } = await import("@tauri-apps/plugin-fs");
  const { join } = await import("@tauri-apps/api/path");
  // c263: the backend's library root (sandbox-aware), never a hard-coded Documents path.
  const root = await managedDocumentsRoot();
  if (!root) throw new Error("Fonths library folder unavailable");
  const dir = await join(root, container, fam);
  const abs = await join(dir, file);
  await mkdir(dir, { recursive: true });
  let skipWrite = false;
  try {
    if (await exists(abs)) {
      const info = await stat(abs);
      skipWrite = info.size === bytes.byteLength && info.size >= 1000;
    }
  } catch {
    skipWrite = false;
  }
  if (!skipWrite) {
    await writeFile(abs, bytes);
  }
  if (fam !== safeSegment(family)) {
    const marker = await join(dir, FAMILY_NAME_MARKER);
    await writeFile(marker, new TextEncoder().encode(family.trim())).catch(() => undefined);
  }
  const sourceMarker = await join(dir, ".download-source");
  await writeFile(sourceMarker, new TextEncoder().encode(source)).catch(() => undefined);
  if (register) {
    await tauriInvoke("register_font_path", { path: abs, family });
    installedCache.add(family.toLowerCase());
  }
  return abs;
}

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength > 1000 ? buf : null;
  } catch {
    return null;
  }
}

/** Build static ital,wght@0|1,w CSS2 axis (mirrors Rust static_weight_axis). */
function staticWeightAxis() {
  const pairs: string[] = [];
  for (const ital of [0, 1]) {
    for (const w of [100, 200, 300, 400, 500, 600, 700, 800, 900]) {
      pairs.push(`${ital},${w}`);
    }
  }
  return `ital,wght@${pairs.join(";")}`;
}

function parseCssTtfFaces(css: string): { style: string; weight: string; url: string }[] {
  const best = new Map<string, { rank: number; style: string; weight: string; url: string }>();
  for (const block of css.split("@font-face")) {
    const urlMatch = block.match(/url\((['"]?)(https:\/\/[^)'"]+?\.(?:ttf|otf))\1\)/i);
    if (!urlMatch || /\.woff/i.test(urlMatch[2])) continue;
    const style = (block.match(/font-style:\s*([^;]+)/i)?.[1] ?? "normal").trim().toLowerCase();
    const weight = (block.match(/font-weight:\s*([^;]+)/i)?.[1] ?? "400").trim().replace(/\s+/g, "-");
    const lower = block.toLowerCase();
    let rank = 1;
    if (/u\+4e00|chinese|japanese|korean/.test(lower)) rank = 3;
    else if (!/unicode-range/.test(block)) rank = 2;
    else if (/U\+0000/.test(block)) rank = 0;
    const key = `${style}|${weight}`;
    const prev = best.get(key);
    if (!prev || rank > prev.rank) best.set(key, { rank, style, weight, url: urlMatch[2] });
  }
  return [...best.values()]
    .sort((a, b) => a.style.localeCompare(b.style) || a.weight.localeCompare(b.weight))
    .slice(0, 24);
}

/** Google CSS2 desktop TTFs first (Mozilla UA). Discover richest axis listing, then fetch. */
async function googleCssTtfFiles(family: string, slug: string) {
  // Caller gates on isGoogleCatalog; still safe if mis-invoked for catalog:other.
  // Match Rust discover_richest_google_listing: static ital,wght@… then bare.
  // Skip variable 100..900 axes — they 400-sweep for some CJK (Chiron).
  const axes = [staticWeightAxis(), ""];
  let best: { style: string; weight: string; url: string }[] = [];
  let bestRank = -1;
  for (const axis of axes) {
    const param = family.replace(/ /g, "+");
    const href = axis
      ? `https://fonts.googleapis.com/css2?family=${param}:${axis}&display=swap`
      : `https://fonts.googleapis.com/css2?family=${param}&display=swap`;
    try {
      const res = await fetch(href, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (!res.ok) continue;
      const css = await res.text();
      if (css.length < 32 || !css.includes("@font-face")) continue;
      const listed = parseCssTtfFaces(css);
      if (!listed.length) continue;
      const rank = !axis ? 0 : axis.startsWith("ital,wght@") ? 3 : 1;
      if (listed.length > best.length || (listed.length === best.length && rank > bestRank)) {
        best = listed;
        bestRank = rank;
      }
      if (rank >= 3 && best.length >= 2) break;
    } catch {
      /* try next axis */
    }
  }
  const files: { fileName: string; data: Uint8Array }[] = [];
  // Cap concurrent browser downloads to avoid buffering many CJK faces at once.
  const queue = best.slice();
  const workers = Math.min(2, queue.length);
  async function worker() {
    while (queue.length) {
      const face = queue.shift();
      if (!face) return;
      const data = await fetchBytes(face.url);
      if (data) files.push({ fileName: `${slug}-${face.weight}-${face.style}.ttf`, data });
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return files;
}


/** Activate fetch intent: google | local — clean separation. */
export function fetchIntentFor(font: FontRecord): "google" | "local" {
  if (font.source === "local") return "local";
  if (isGoogleCatalog(font)) return "google";
  return "local";
}

async function googleEmojiTtfFiles(font: FontRecord, slug: string) {
  const colorEmoji = slug === "noto-color-emoji" || /noto color emoji/i.test(font.family);
  const outlineEmoji = slug === "noto-emoji" || /^noto emoji$/i.test(font.family.trim());
  const softEmojiStubGate = colorEmoji || outlineEmoji;
  const urls = colorEmoji
    ? [
        "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@main/2D/fonts/NotoColorEmoji_WindowsCompatible.ttf",
        "https://raw.githubusercontent.com/googlefonts/noto-emoji/main/2D/fonts/NotoColorEmoji_WindowsCompatible.ttf",
        "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@main/2D/fonts/NotoColorEmoji.ttf",
        "https://raw.githubusercontent.com/googlefonts/noto-emoji/main/2D/fonts/NotoColorEmoji.ttf",
        "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@main/fonts/NotoColorEmoji.ttf",
      ]
    : outlineEmoji
      ? [
          "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notoemoji/NotoEmoji%5Bwght%5D.ttf",
          "https://raw.githubusercontent.com/google/fonts/main/ofl/notoemoji/NotoEmoji%5Bwght%5D.ttf",
          "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@main/fonts/NotoEmoji-Regular.ttf",
        ]
      : [];
  for (const url of urls) {
    const data = await fetchBytes(url);
    if (data && softEmojiStubGate && data.byteLength < 256 * 1024) continue;
    if (data) {
      const fileName = colorEmoji ? `${slug}.ttf` : `${slug}-emoji-400-normal.ttf`;
      return [{ fileName, data }];
    }
  }
  return [];
}

async function googleTtfFiles(font: FontRecord, _lean: boolean) {
  const slug = slugFamily(font.family);
  const intent = fetchIntentFor(font);
  if (intent === "google") {
    if (slug === "noto-color-emoji" || slug === "noto-emoji" || /noto (?:color )?emoji/i.test(font.family)) {
      const emojiFiles = await googleEmojiTtfFiles(font, slug);
      if (emojiFiles.length) return emojiFiles;
    }
    return isGoogleCatalog(font) ? await googleCssTtfFiles(font.family, slug) : [];
  }
  return [];
}

async function localFiles(font: FontRecord) {
  const blob = await idbGet(font.id);
  if (!blob) return [];
  const data = new Uint8Array(await blob.arrayBuffer());
  if (!data.byteLength) return [];
  return [{ fileName: font.fileName || `${slugFamily(font.family)}.ttf`, data }];
}

let batchId = 0;
let workers = 0;
const MAX_WORKERS = 2;
type InstallTask = { font: FontRecord; lean: boolean; resolve?: (ok: boolean) => void };
const installQueue: InstallTask[] = [];
const removeQueue: FontRecord[] = [];
function drainInstallQueue(ok = false) {
  while (installQueue.length) {
    const task = installQueue.shift();
    task?.resolve?.(ok);
  }
}
/** Bulk Deactivate batch — Off only after unload prefix (1.0.206j). Not all at spawn. */
let removeBatchIds: string[] = [];
let removeBatchFamilies: string[] = [];
let removeBatchTokens: string[] = [];
const removeBatchConfirmed = new Set<string>();

function removeTokenForFont(font: FontRecord): string {
  return font.source === "local" && (font.originPath || font.fileName)
    ? `id:${font.id}`
    : font.family;
}

function beginRemoveBatch(fonts: FontRecord[]) {
  removeBatchIds = fonts.map((f) => f.id);
  removeBatchFamilies = fonts.map((f) => f.family);
  removeBatchTokens = fonts.map(removeTokenForFont);
  removeBatchConfirmed.clear();
}

function clearRemoveBatch() {
  removeBatchIds = [];
  removeBatchFamilies = [];
  removeBatchTokens = [];
  removeBatchConfirmed.clear();
}

/** Confirm Off for unloaded family names or exact per-cut tokens (ready_names / done prefix). */
async function confirmRemoveUnloaded(names: string[]) {
  if (!names.length || !removeBatchIds.length) return;
  const want = new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const ids: string[] = [];
  const fams: string[] = [];
  for (let i = 0; i < removeBatchIds.length; i += 1) {
    const fam = removeBatchFamilies[i]!;
    const id = removeBatchIds[i]!;
    const tok = removeBatchTokens[i] ?? fam;
    if (!want.has(tok.trim().toLowerCase()) && !want.has(fam.trim().toLowerCase())) continue;
    if (removeBatchConfirmed.has(id)) continue;
    removeBatchConfirmed.add(id);
    ids.push(id);
    fams.push(fam);
  }
  if (!ids.length) return;
  const { useFontStore } = await import("./store");
  useFontStore.getState().confirmDeactivated(ids);
  const st = useFontStore.getState();
  for (const fam of fams) {
    const key = fam.trim().toLowerCase();
    const stillActive = [...st.localFonts, ...st.googleFonts].some(
      (f) => f.family.trim().toLowerCase() === key && st.activatedSet.has(f.id),
    );
    if (!stillActive) installedCache.delete(key);
  }
}

/** Index fallback when ready_names empty (older path): first `done` families/cuts. */
async function confirmRemovePrefixByDone(done: number) {
  if (!removeBatchIds.length || done <= 0) return;
  const n = Math.min(done, removeBatchTokens.length);
  await confirmRemoveUnloaded(removeBatchTokens.slice(0, n));
}

/** Never-unloaded: clear pending-off so chrome stays Live (matches Cancel toast). */
async function restoreRemoveRemainderLive(extraIds: string[] = []) {
  const { useFontStore } = await import("./store");
  const remainder = [
    ...removeBatchIds.filter((id) => !removeBatchConfirmed.has(id)),
    ...extraIds,
  ];
  const uniq = Array.from(new Set(remainder));
  if (uniq.length) useFontStore.getState().clearPendingDeactivate(uniq);
  clearRemoveBatch();
  return uniq;
}

let lastPaint = 0;
let pollTimer = 0;
let rustSeenRunning = false;
let ignoreProgress = false;
/** 1.0.206w: Refresh Documents owns cancel toast (sticky — survives finally clearing active). */
let docsVfSyncActive = false;
/**
 * 1.0.206af: true from Refresh arm until syncDocumentsVfPolicy finally (covers Scanning
 * before Cancel chrome paints). Escape/tray use this so cancel IPC can fire mid-job.
 */
let docsVfSyncSessionLive = false;
/** Set when Cancel hits while docs sync owns the bar; survives docsVfSyncActive=false in finally. */
let docsVfSyncCancelPending = false;
/** Set if cancel path toasted docs-cancel early — callers must not double-toast. */
let docsVfSyncCancelToasted = false;
/**
 * 1.0.206ab: download-bar sets true while docs Cancel identity is painted.
 * Cancel must treat chrome as docs even if sticky/ownsJob raced false.
 */
let docsCancelChromePresented = false;
/** Teardown scheduled once per arm (a second click must not double-schedule). */
let docsCancelTeardownScheduled = false;
/** Cancel IPC already fired for this arm (pointerdown beats purge; teardown must not re-fire). */
let docsCancelIpcFired = false;
let expectKind: "" | "download" | "register" | "remove" = "";

/** Arm sticky docs ownership before opening Refreshing Documents toast Cancel (Should). */
export function armDocsVfSyncOwnership() {
  docsVfSyncActive = true;
  docsVfSyncSessionLive = true;
  docsVfSyncCancelPending = false;
  docsVfSyncCancelToasted = false;
  docsCancelTeardownScheduled = false;
  docsCancelIpcFired = false;
}

/** True while Refresh Documents owns the progress bar (sticky primary; docs-only current belt). */
export function isDocsVfSyncJob(): boolean {
  // 1.0.206ag: sessionLive keeps Cancel chrome / ownership during Scanning before latch.
  return (
    docsVfSyncSessionLive ||
    docsVfSyncOwnsJob({
      docsVfSyncActive,
      docsVfSyncCancelPending,
      current: job.current ?? "",
    })
  );
}

/**
 * Caller on cancelled result: if cancel already toasted, skip; always clears sticky pending.
 * 206w amend: prefer docs-cancel toast when Rust confirms cancelled — cancelDownloadQueue
 * suppresses Download cancelled only; callers toast on cancelled (avoid cancel-then-success flip).
 */
export function didDocsVfSyncCancelToast(): boolean {
  const toasted = docsVfSyncCancelToasted;
  docsVfSyncCancelToasted = false;
  docsVfSyncCancelPending = false;
  return toasted;
}

/** Drop sticky docs-cancel pending (Refresh handler `finally` — never leave pending for later Cancel). */
export function clearDocsVfSyncCancelPending() {
  docsVfSyncCancelPending = false;
  docsVfSyncCancelToasted = false;
  docsCancelTeardownScheduled = false;
  docsCancelIpcFired = false;
  docsVfSyncSessionLive = false;
}

/** True after the docs Cancel button armed this refresh (a second click is a no-op). */
export function isDocsCancelArmed(): boolean {
  return docsVfSyncCancelPending && docsCancelTeardownScheduled;
}

export function peekDocsVfSyncCancelPending(): boolean {
  return docsVfSyncCancelPending;
}

/** True from Refresh arm until sync await finally — Escape/tray mid-job window. */
export function isDocsVfSyncSessionLive(): boolean {
  return docsVfSyncSessionLive;
}

/**
 * 1.0.206af: Escape/tray hatch — arm docs Cancel while session live (incl. Scanning
 * before Cancel chrome paints). After settle (sessionLive false) → false (no success overwrite).
 */
export function cancelDocsVfSyncFromShortcut(): boolean {
  if (
    !docsVfSyncSessionLive &&
    !docsCancelChromePresented &&
    !docsVfSyncActive &&
    !docsVfSyncCancelPending &&
    !isDocsVfSyncJob()
  ) {
    return false;
  }
  cancelDownloadQueue({ fromDocsCancelChrome: true });
  return true;
}

/** download-bar: docs Cancel Name/id is currently painted (cancellable). */
export function setDocsCancelChromePresented(presented: boolean) {
  docsCancelChromePresented = Boolean(presented);
}

const DOCS_REFRESH_TOAST_ID = "sync-docs-vf";

/** Replace stuck "Refreshing Documents folder…" so Cancel never leaves it forever (206ac). */
function replaceDocsRefreshingToastWithCancelling() {
  try {
    toast.dismiss(DOCS_REFRESH_TOAST_ID);
    toast.message("Cancelling Documents refresh…", {
      id: DOCS_REFRESH_TOAST_ID,
      description: "Stopping purge — waiting for confirmation.",
      duration: 120_000,
    });
  } catch {
    /* toast unavailable */
  }
}

function emitProgress(force = false) {
  if (force) {
    if (progressEmitTimer) {
      window.clearTimeout(progressEmitTimer);
      progressEmitTimer = 0;
    }
    lastProgressEmit = Date.now();
    emit();
    return;
  }
  const now = Date.now();
  if (now - lastProgressEmit >= PROGRESS_EMIT_MS) {
    lastProgressEmit = now;
    emit();
    return;
  }
  if (!progressEmitTimer) {
    progressEmitTimer = window.setTimeout(() => {
      progressEmitTimer = 0;
      lastProgressEmit = Date.now();
      emit();
    }, PROGRESS_EMIT_MS - (now - lastProgressEmit));
  }
}

function applyPayload(p: {
  running: boolean;
  paused?: boolean;
  done: number;
  total: number;
  failed: number;
  current: string;
  failed_names?: string[];
  failed_details?: string[];
  ready_names?: string[];
  settled_names?: string[];
  skipped?: number;
  kind?: string;
}) {
  if (ignoreProgress) return;
  const readyLen = p.ready_names?.length ?? 0;
  const payloadKind = p.kind === "remove" || p.kind === "download" || p.kind === "register" ? p.kind : "";
  // Register is on-disk Add — same Rust download progress channel, distinct owner.
  const registering =
    payloadKind === "register" ||
    (payloadKind === "download" && /registering/i.test(p.current ?? "")) ||
    (expectKind === "register");
  if (expectKind === "register" && payloadKind === "download") {
    /* register polls share download channel — allow */
  } else if (expectKind && payloadKind && payloadKind !== expectKind && !(expectKind === "register" && payloadKind === "download")) {
    return;
  }
  if (expectKind && !payloadKind && !p.running && !p.paused) return;
  if (payloadKind === "remove" && p.running) {
    // Heartbeat even across unchanged payloads ("Updating Windows…") so 8s stuck timer stays accurate.
    lastRemoveProgressAt = Date.now();
  }
  const kind: ProgressOwner =
    payloadKind === "remove" || expectKind === "remove" || job.mode === "remove"
      ? "remove"
      : registering
        ? "register"
        : payloadKind === "download" || expectKind === "download"
          ? "download"
          : job.owner !== "idle"
            ? job.owner
            : "download";
  const sig = [
    p.running ? 1 : 0,
    p.paused ? 1 : 0,
    p.done,
    p.total,
    p.failed,
    p.skipped ?? 0,
    readyLen,
    p.failed_names?.length ?? 0,
    p.settled_names?.length ?? 0,
    (p.failed_details ?? []).length,
    (p.failed_details ?? []).at(-1) ?? "",
    p.current,
    kind,
  ].join("|");
  // Never let a stale idle/zero snapshot wipe a live or paused bar back to 0%.
  if (
    (job.running || job.paused) &&
    job.total > 0 &&
    p.total === 0 &&
    !p.running &&
    !p.paused
  ) {
    return;
  }
  if (sig === lastPayloadSig) return;
  lastPayloadSig = sig;
  const rustIdle = !p.running && !p.paused;
  if (rustIdle && pollTimer) {
    const thisJobDone =
      rustSeenRunning ||
      (Boolean(payloadKind) &&
        payloadKind === expectKind &&
        p.total > 0 &&
        p.done + p.failed >= p.total);
    if (!thisJobDone) return;
  }
  const prevRunning = job.running;
  const prevPaused = job.paused;
  const wasRunning = job.running || job.paused;
  const done = job.paused && p.done < job.done && p.total === job.total ? job.done : p.done;
  const skipped = job.paused
    ? Math.max(p.skipped ?? 0, job.skipped)
    : (p.skipped ?? 0);
  const active = Boolean(p.running || p.paused);
  const isRestoreSnap = /restoring/i.test(p.current ?? "");
  const total = isRestoreSnap
    ? Math.max(p.total, Math.min(done, p.total || done))
    : Math.max(p.total, done, job.paused && job.total === p.total ? job.total : 0);
  const clampedDone = total > 0 ? Math.min(Math.max(0, done), total) : Math.max(0, done);
  job = {
    running: p.running,
    paused: Boolean(p.paused),
    mode: active ? kind : "idle",
    owner: active ? kind : "idle",
    done: clampedDone,
    total,
    failed: p.failed,
    skipped,
    // 1.0.187: never `p.current || job.current` — Rust empty clear must stick (settled-idle hang).
    // 1.0.204: idle finish always clears current so Registering… cannot stick after job idle.
    current: active ? (p.current ?? "") : "",
    failedNames: p.failed_names ?? [],
    failedDetails: p.failed_details ?? [],
    settledNames: p.settled_names ?? [],
  };
  markJobClock(job.running, job.paused);
  const forceEmit =
    Boolean(p.running) !== Boolean(prevRunning) ||
    Boolean(p.paused) !== Boolean(prevPaused) ||
    (!p.running && !p.paused && wasRunning);
  emitProgress(forceEmit);
  unlockUi();
  if (kind !== "remove") {
    const merged = absorbReadyNames(readyCumulative, p.ready_names ?? []);
    readyCumulative = merged;
    if (merged.length > lastReadyCount) {
      lastReadyCount = merged.length;
      queueReadyFamilies(merged);
    }
  }
  // 1.0.206j: remove ready_names = unloaded prefix — confirm Off progressively (not all at spawn).
  if (kind === "remove") {
    lastRemoveProgressAt = Date.now();
  }
  if (kind === "remove" && removeBatchIds.length) {
    if (readyLen) void confirmRemoveUnloaded(p.ready_names ?? []);
    else if (p.done > 0) void confirmRemovePrefixByDone(p.done);
  }
  if (p.running || p.paused) rustSeenRunning = true;
  if (
    rustIdle &&
    pollTimer &&
    (rustSeenRunning ||
      (Boolean(payloadKind) && payloadKind === expectKind && p.total > 0 && p.done + p.failed >= p.total))
  ) {
    window.clearInterval(pollTimer);
    pollTimer = 0;
    rustSeenRunning = false;
    expectKind = "";
    if (kind !== "remove" && p.ready_names?.length) {
      readyCumulative = absorbReadyNames(readyCumulative, p.ready_names);
    }
    emitProgress(true);
    if (kind === "remove") {
      const cancelled =
        (p.total > 0 && p.done < p.total) || /cancel/i.test(String(p.current ?? ""));
      const unloaded = (p.ready_names?.length ? p.ready_names : removeBatchTokens.slice(0, p.done)).slice();
      void (async () => {
        await confirmRemoveUnloaded(unloaded);
        if (cancelled) {
          await restoreRemoveRemainderLive();
          // Cancel toast owned by cancelDownloadQueue when user clicked Cancel.
        } else {
          // Full finish — confirm any stragglers in batch, then clear.
          if (removeBatchTokens.length) await confirmRemoveUnloaded(removeBatchTokens);
          const n = Math.max(unloaded.length, p.done, removeBatchConfirmed.size);
          clearRemoveBatch();
          if (n > 0) {
            toast.success(`Deactivated ${n.toLocaleString()} — files kept in Documents`, {
              id: "fm-deactivate-summary",
              description: n > 8 ? "Windows is catching up in the background." : undefined,
            });
          }
        }
        finishOwnedJob("remove");
      })();
      return;
    }
    // Scope to this google job — commit all ready/settled marks BEFORE showing the summary toast
    // so Live / Settled / Disk counts reflect the finalized state rather than pre-flush stale counts.
    const doneCount = p.done;
    const failedCount = p.failed;
    const failedNames = (p.failed_names ?? []).slice();
    const failedDetails = (p.failed_details ?? []).slice();
    const settledNames = (p.settled_names ?? []).slice();
    const pendingToClear = [...readyCumulative, ...failedNames, ...settledNames];
    void (async () => {
      await finalizeReadyAndClearPending(pendingToClear);
      notifyDownloadResult(doneCount, failedCount, failedNames, failedDetails, settledNames);
    })();
  }
}

async function pollRustProgress() {
  try {
    const p = await tauriInvoke<{
      running: boolean;
      paused?: boolean;
      done: number;
      total: number;
      failed: number;
      current: string;
      failed_names?: string[];
      failed_details?: string[];
      ready_names?: string[];
      settled_names?: string[];
      skipped?: number;
      kind?: string;
    }>("google_download_progress");
    applyPayload(p);
  } catch {
    /* ignore */
  }
}

let eventsBound = false;
/** Bind desktop event listeners early (hydrate) so startup session-recovery toasts are not lost. */
export async function bindDownloadEvents() {
  if (eventsBound) return;
  eventsBound = true;
  if (!(await inDesktopShell())) return;
  try {
    const { listen } = await import("@tauri-apps/api/event");
    await listen("font-download", (ev) => {
      applyPayload(ev.payload as Parameters<typeof applyPayload>[0]);
    });
    // 1.0.206af: tray "Cancel Documents refresh" → same JS arm/toast path as Escape.
    await listen("docs-vf-cancel-requested", () => {
      cancelDocsVfSyncFromShortcut();
    });
    await listen("name-heal", (ev) => {
      const p = ev.payload as { healed?: number; locked?: number; write_failed?: number };
      const locked = (p.locked ?? 0) + (p.write_failed ?? 0);
      // Activate/download heal path — fail loud when Illustrator/fontdrvhost holds TTFs.
      if (locked > 0) {
        toastNameHealLocked(locked, p.healed ?? 0);
      }
    });
    await listen("session-recovery", (ev) => {
      const p = ev.payload as { locked?: number; attempted?: number };
      const locked = p.locked ?? 0;
      if (locked > 0) {
        toastSessionRecoveryLocked(locked, p.attempted ?? 0);
      }
    });
    await listen("font-cache-held", (ev) => {
      const p = ev.payload as { locked?: number; access_denied?: boolean; holders?: string[] };
      const locked = p.locked ?? 0;
      if (locked > 0 || p.access_denied) {
        toastFontCacheHeld(locked, !!p.access_denied, Array.isArray(p.holders) ? p.holders : []);
      }
    });
    await listen("font-cache-lock-prompt", (ev) => {
      const p = ev.payload as {
        locked?: number;
        files?: string[];
        holders?: string[];
        context?: "deactivate" | "startup-recovery" | "cache-clean" | "manual";
        reason?: string;
      };
      void import("./store").then(({ useFontStore }) => {
        if (useFontStore.getState().desktopPrefs.neverPromptFontCacheRestart) return;
        openFontCacheRestartPrompt({
          title: "Restart Windows Font Cache service?",
          reason:
            p.reason ||
            "Windows Font Cache service (svchost / FontCache) is holding a deactivated font file.",
          files: Array.isArray(p.files) ? p.files : undefined,
          holders: Array.isArray(p.holders) ? p.holders : undefined,
          locked: p.locked,
          context: p.context ?? "deactivate",
        });
      });
    });
    await listen("gdi-pressure", (ev) => {
      const p = ev.payload as { objects?: number; quota?: number; message?: string };
      const objects = p.objects ?? 0;
      if (objects > 0) toastGdiPressure(objects, p.quota ?? 10_000, p.message);
    });
  } catch {
    eventsBound = false;
  }
}

function docsProgressPollMs() {
  // Docs refresh stays slow so Cancel stays hittable.
  if (isDocsVfSyncJob()) return 1000;
  // Events carry the moving bar and only the new ready names.
  // The poll is the full-list catch-up. Every 400ms of ~2,000 names froze the WebView mid-catalog.
  return eventsBound ? 2500 : 400;
}

function ensureGooglePoll() {
  void bindDownloadEvents();
  ignoreProgress = false;
  unlockUi();
  if (pollTimer) return;
  rustSeenRunning = rustSeenRunning || job.running || job.paused;
  pollTimer = window.setInterval(() => void pollRustProgress(), docsProgressPollMs());
  void pollRustProgress();
}

function startGooglePoll(kind?: "download" | "register" | "remove") {
  const sameActiveKind =
    Boolean(kind) &&
    expectKind === kind &&
    Boolean(pollTimer) &&
    (job.running || job.paused);
  if (kind) {
    expectKind = kind;
    lastPayloadSig = "";
  }
  void bindDownloadEvents();
  ignoreProgress = false;
  unlockUi();
  if (!sameActiveKind) {
    // New job only — Resume or multi-wave append must not reset ready marks or the percent clock.
    const restartFlush = flushReadyFamilies();
    resetReadyBatching();
    void restartFlush;
  }
  if (!(job.running || job.paused)) rustSeenRunning = false;
  if (pollTimer && !sameActiveKind) {
    window.clearInterval(pollTimer);
    pollTimer = 0;
  }
  ensureGooglePoll();
}

function paint(force = false) {
  markJobClock(job.running, job.paused);
  const now = Date.now();
  if (!force && now - lastPaint < 400) return;
  lastPaint = now;
  emit();
}

let removeWorkerActive = false;
let removePumpOwnsBar = false;

function finishIfIdle() {
  if (installQueue.length || removeQueue.length || workers > 0 || removeWorkerActive) return;
  const wasRemove = job.mode === "remove" || job.owner === "remove";
  const snapshot = { ...job, running: false, mode: "idle" as const, owner: "idle" as const, current: "" };
  job = snapshot;
  markJobClock(false, false);
  emit();
  unlockUi();
  if (snapshot.total > 0 && snapshot.done + snapshot.failed > 0) {
    if (wasRemove) {
      toast.success(`Deactivated ${snapshot.done.toLocaleString()} — files kept in Documents`, {
        id: "fm-deactivate-summary",
      });
    } else {
      notifyDownloadResult(snapshot.done, snapshot.failed, snapshot.failedNames, snapshot.failedDetails, snapshot.settledNames ?? []);
    }
  }
}

async function installOne(font: FontRecord, lean: boolean) {
  // Local/watched fonts are one record per file (TTC faces or sibling Bold/Semibold cuts share
  // a family name), so never skip sibling cuts via `cacheHas(font.family)`.
  const perFaceLocal = font.source === "local";
  if (!perFaceLocal && cacheHas(font.family)) return;
  if (font.originPath) {
    await tauriInvoke("register_font_path", { path: font.originPath, family: font.family });
    installedCache.add(font.family.toLowerCase());
    return;
  }
  if (font.source === "local") {
    const files = await localFiles(font);
    if (!files.length) throw new Error("Uploaded file is not in the library yet.");
    for (const file of files) {
      await writeAndRegister(font.family, file.fileName, file.data, "local");
    }
    return;
  }
  const files = await googleTtfFiles(font, lean);
  if (!files.length) throw new Error(`Could not download ${font.family}`);
  for (const file of files) {
    await writeAndRegister(font.family, file.fileName, file.data, "google");
  }
}

async function pumpInstall(myBatch: number) {
  workers += 1;
  while (myBatch === batchId) {
    while (job.paused && myBatch === batchId) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 200));
    }
    if (myBatch !== batchId) break;
    const next = installQueue.shift();
    if (!next) break;
    const nextMode = next.font.source === "local" ? "register" : "download";
    job = {
      ...job,
      current: next.font.family,
      running: true,
      mode: nextMode,
      owner: job.owner === "idle" ? nextMode : job.owner,
    };
    paint();
    try {
      await installOne(next.font, next.lean);
      job = { ...job, done: job.done + 1 };
      // Local/upload path used to set activated[] up front — mark live only after register.
      const { useFontStore } = await import("./store");
      useFontStore.getState().markLiveActivated([next.font.id]);
      next.resolve?.(true);
    } catch (err) {
      console.error(err);
      const detail = err instanceof Error ? `${next.font.family} — ${err.message}` : next.font.family;
      const names = job.failedNames.includes(next.font.family)
        ? job.failedNames
        : [...job.failedNames, next.font.family];
      const details = job.failedDetails.includes(detail) ? job.failedDetails : [...job.failedDetails, detail];
      job = { ...job, failed: job.failed + 1, failedNames: names, failedDetails: details };
      lastFailedNames = names;
      const { useFontStore } = await import("./store");
      useFontStore.getState().clearPendingActivate([next.font.id]);
      next.resolve?.(false);
    }
    paint();
    unlockUi();
    await yieldUi();
  }
  workers -= 1;
  if (myBatch === batchId) finishIfIdle();
}

function kickInstall() {
  const myBatch = batchId;
  if (!installQueue.length && workers === 0) {
    finishIfIdle();
    return;
  }
  const need = Math.max(0, Math.min(MAX_WORKERS, installQueue.length) - workers);
  for (let i = 0; i < need; i += 1) void pumpInstall(myBatch);
}

async function unloadSingleFontDirect(font: FontRecord): Promise<void> {
  const { useFontStore } = await import("./store");
  const st = useFontStore.getState();
  const famKey = font.family.trim().toLowerCase();
  const queuedSameFam = removeQueue.some((q) => q.family.trim().toLowerCase() === famKey);
  const hasSiblingLive =
    !queuedSameFam &&
    [...st.localFonts, ...st.googleFonts].some(
      (f) => f.id !== font.id && f.family.trim().toLowerCase() === famKey && st.activatedSet.has(f.id),
    );
  if (!hasSiblingLive) evictFamilyPreview(font.family);
  if (font.source === "local") await unloadLocalFont(font.id).catch(() => undefined);
  if (font.source === "local" && (font.originPath || font.fileName)) {
    await tauriInvoke("unload_font_cut", {
      family: font.family,
      originPath: font.originPath ?? null,
      fileName: font.fileName ?? null,
    });
  } else {
    await tauriInvoke("unload_font_family", { family: font.family });
  }
  if (!hasSiblingLive) installedCache.delete(famKey);
  st.confirmDeactivated([font.id]);
}

export async function unloadFontsSyncOnSystem(fonts: FontRecord[]): Promise<void> {
  const targets = fonts.filter((f) => f.source !== "system");
  if (!targets.length) return;
  const { useFontStore } = await import("./store");
  if (!(await inDesktopShell())) {
    useFontStore.getState().confirmDeactivated(targets.map((f) => f.id));
    return;
  }
  await dropDownloadFamilies(Array.from(new Set(targets.map((f) => f.family))));
  for (const font of targets) {
    await unloadSingleFontDirect(font);
  }
}

async function pumpRemove(myBatch: number) {
  if (removeWorkerActive) return;
  removeWorkerActive = true;
  const ownsBar =
    !job.running && !job.paused && job.owner === "idle" && removeBatchIds.length === 0;
  removePumpOwnsBar = ownsBar;
  if (ownsBar && removeQueue.length) {
    beginOwnedJob("remove", {
      total: removeQueue.length,
      current: removeQueue[0]?.family ?? "",
    });
  }
  try {
    while (myBatch === batchId) {
      while (job.paused && myBatch === batchId) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 200));
      }
      if (myBatch !== batchId) break;
      const font = removeQueue.shift();
      if (!font) break;
      if (removePumpOwnsBar) {
        const neededTotal = job.done + job.failed + removeQueue.length + 1;
        job = {
          ...job,
          running: true,
          mode: "remove",
          owner: "remove",
          total: Math.max(job.total, neededTotal),
          current: font.family,
        };
        paint(true);
      }
      lastRemoveProgressAt = Date.now();
      try {
        await unloadSingleFontDirect(font);
        lastRemoveProgressAt = Date.now();
        if (removePumpOwnsBar) {
          job = { ...job, done: job.done + 1 };
        }
      } catch {
        lastRemoveProgressAt = Date.now();
        if (removePumpOwnsBar) {
          job = { ...job, failed: job.failed + 1 };
        }
        const { useFontStore } = await import("./store");
        // Unload failed — clear pending-off so user can retry; keep Live honest.
        useFontStore.getState().clearPendingDeactivate([font.id]);
      }
      await yieldUi();
    }
  } finally {
    const wasOwner = removePumpOwnsBar;
    removeWorkerActive = false;
    removePumpOwnsBar = false;
    if (wasOwner && myBatch === batchId) finishIfIdle();
  }
}

/**
 * Tear down progress bar / poll for docs Cancel (IPC already fired in armDocsCancelFromChrome).
 * Deferred off Invoke stack — sync emit during Invoke hung WebView on 206ab.
 */
function finishDocsCancelTeardown() {
  batchId += 1;
  drainInstallQueue(false);
  removeQueue.splice(0, removeQueue.length);
  workers = 0;
  const keepFailed = (lastFailedNames.length ? lastFailedNames : job.failedNames).slice();
  const keepDetails = job.failedDetails.slice();
  ignoreProgress = true;
  expectKind = "";
  job = {
    ...EMPTY,
    failed: keepFailed.length,
    failedNames: keepFailed,
    failedDetails: keepDetails,
  };
  lastFailedNames = keepFailed;
  markJobClock(false, false);
  emit();
  unlockUi();
  if (pollTimer) {
    window.clearInterval(pollTimer);
    pollTimer = 0;
    rustSeenRunning = false;
  }
  window.setTimeout(() => {
    ignoreProgress = false;
  }, 600);
  void finalizeReadyAndClearPending();
  if (!docsCancelIpcFired) {
    docsCancelIpcFired = true;
    void tauriInvoke("cancel_documents_refresh").catch(() => undefined);
  }
}

/**
 * 1.0.207: arm docs Cancel once from the in-app button, in-window Escape, or tray.
 * Sync: sticky pending + Cancelling toast + immediate `cancel_documents_refresh`.
 * Deferred: bar teardown via setTimeout(0) (sync teardown during a click hung the WebView).
 * A second call is a no-op.
 */
function armDocsCancelFromChrome(): boolean {
  if (docsVfSyncCancelPending && docsCancelTeardownScheduled) {
    return false;
  }
  docsVfSyncCancelPending = true;
  // Keep sessionLive true until sync finally — Escape idempotent mid-await.
  docsVfSyncActive = false;
  replaceDocsRefreshingToastWithCancelling();
  // Fire cancel IPC NOW — do not wait for setTimeout (206ac deferred IPC lost the mouse race).
  if (!docsCancelIpcFired) {
    docsCancelIpcFired = true;
    void tauriInvoke("cancel_documents_refresh").catch(() => undefined);
  }
  if (!docsCancelTeardownScheduled) {
    docsCancelTeardownScheduled = true;
    window.setTimeout(() => finishDocsCancelTeardown(), 0);
  }
  return true;
}

/** Monotonic counter bumped on Cancel All so multi-wave front-end loops stop immediately. */
let activateCancelEpoch = 0;

export function getActivateCancelEpoch(): number {
  return activateCancelEpoch;
}

/** Cancel only one currently queued/active family while keeping the rest of the queue running. */
export async function cancelSingleQueuedFamily(family: string): Promise<boolean> {
  const clean = family
    .replace(/^(Registering|Downloading|Restoring)\s+/i, "")
    .trim();
  if (!clean || /^(\d+\/\d+|Stopping|Checking)/i.test(clean)) return false;
  const idx = installQueue.findIndex((f) => f.font.family.toLowerCase() === clean.toLowerCase());
  if (idx >= 0) {
    const [removedTask] = installQueue.splice(idx, 1);
    removedTask?.resolve?.(false);
  }
  if (await inDesktopShell()) {
    await tauriInvoke("drop_google_download_families", { families: [clean] }).catch(() => undefined);
  }
  const { useFontStore } = await import("./store");
  const st = useFontStore.getState();
  const ids = [...st.googleFonts, ...st.localFonts]
    .filter((f) => f.family.toLowerCase() === clean.toLowerCase())
    .map((f) => f.id);
  if (ids.length) st.clearPendingActivate(ids);
  toast.message(`Cancelled "${clean}"`, {
    description: "Remaining queued fonts continue running.",
  });
  return true;
}

export function cancelDownloadQueue(opts?: CancelDownloadOpts) {
  // 1.0.206w: snapshot BEFORE clearing job / before sync finally races active→false.
  const currentSnap = job.current ?? "";
  // Orphaned sticky while a live non-docs job runs: drop docs ownership so Activate/Deactivate Cancel works.
  if (
    docsVfSyncCancelPending &&
    !docsVfSyncActive &&
    !docsCancelChromePresented &&
    !(opts?.fromDocsCancelChrome) &&
    (job.running || job.paused)
  ) {
    docsVfSyncCancelPending = false;
  }
  // 1.0.206ab: if bar shows docs Cancel chrome, always docs — do not depend on sticky/ownsJob alone.
  const wasDocsVfSync =
    Boolean(opts?.fromDocsCancelChrome) ||
    docsCancelChromePresented ||
    docsVfSyncOwnsJob({
      docsVfSyncActive,
      docsVfSyncCancelPending,
      current: currentSnap,
    });
  // Idempotent: already armed — a second click must not double IPC/teardown.
  if (wasDocsVfSync && docsVfSyncCancelPending && docsCancelTeardownScheduled) {
    return;
  }
  // Idempotent second docs Cancel when bar already torn down (job idle + pending).
  if (!job.running && !job.paused && docsVfSyncCancelPending && wasDocsVfSync) {
    replaceDocsRefreshingToastWithCancelling();
    return;
  }
  const wasRestore = !wasDocsVfSync && /restoring/i.test(currentSnap);
  if (wasDocsVfSync) {
    armDocsCancelFromChrome();
    return;
  }
  activateCancelEpoch += 1;
  batchId += 1;
  drainInstallQueue(false);
  const queuedRemove = removeQueue.splice(0, removeQueue.length);
  workers = 0;
  const wasRemove =
    job.mode === "remove" || job.owner === "remove" || removeBatchIds.length > 0 || queuedRemove.length > 0;
  const doneSnap = wasRemove ? Math.max(0, job.done) : 0;
  const keepFailed = (lastFailedNames.length ? lastFailedNames : job.failedNames).slice();
  const keepDetails = job.failedDetails.slice();
  ignoreProgress = true;
  expectKind = "";
  // Cancel always stops the queue; keep failures so Retry stays visible.
  job = {
    ...EMPTY,
    failed: keepFailed.length,
    failedNames: keepFailed,
    failedDetails: keepDetails,
  };
  lastFailedNames = keepFailed;
  markJobClock(false, false);
  emit();
  unlockUi();
  if (pollTimer) {
    window.clearInterval(pollTimer);
    pollTimer = 0;
    rustSeenRunning = false;
  }
  const cancelBatch = batchId;
  // Flush+mark any queued ready families before clearPending; reset timer/cumulative with that.
  void finalizeReadyAndClearPending();
  void tauriInvoke("cancel_google_downloads")
    .catch(() => undefined)
    .finally(() => {
      window.setTimeout(() => {
        if (batchId === cancelBatch) ignoreProgress = false;
      }, 1_200);
    });
  // Stop any running local-upload import job too so Cancel stops ALL active operations.
  void import("./store")
    .then(({ useFontStore }) => {
      if (useFontStore.getState().uploadJob.active) {
        useFontStore.getState().cancelUpload();
      }
    })
    .catch(() => undefined);
  // 1.0.206j: Cancel Deactivate — confirm Off only for unloaded prefix; restore Live for remainder.
  // Toast must match store (no "stay Live" if already confirmDeactivated-all at spawn).
  // 1.0.206k: wasRemove always runs prefix confirm + restoreRemoveRemainderLive — independent of
  // keepFailed (stale Activate lastFailedNames must not skip Live restore or steal toast).
  void (async () => {
    let description: string;
    if (wasRemove) {
      const { useFontStore } = await import("./store");
      await confirmRemovePrefixByDone(doneSnap);
      const extra = queuedRemove.map((f) => f.id);
      const unloadedN = Math.max(doneSnap, removeBatchConfirmed.size);
      const remainder = await restoreRemoveRemainderLive(extra);
      const liveRemain = remainder.filter((id) => useFontStore.getState().activatedSet.has(id)).length;
      if (liveRemain > 0) {
        description =
          "Already-unloaded stay Off; Cancel stops further Removes — remaining stay Live.";
      } else if (unloadedN > 0) {
        description = `Unloaded ${unloadedN.toLocaleString()} Off; nothing left pending.`;
      } else {
        description = "No Removes finished — Live unchanged.";
      }
    } else if (keepFailed.length) {
      description = `${keepFailed.length.toLocaleString()} failed still listed — Retry, Skip, or Open folder.`;
    } else if (wasRestore) {
      description = "Already-restored faces stay Live; Cancel stops further session Adds.";
    } else {
      description = "Fonts already saved stay in Documents → Fonths.";
    }
    // 1.0.206w: session GDI restore Cancel is not a download — honest title (optional honesty).
    const title = wasRemove
      ? "Deactivate cancelled"
      : wasRestore
        ? "Session restore cancelled"
        : "Download cancelled";
    toast.message(title, {
      id: "fm-queue-state",
      description,
      action: { label: "Open folder", onClick: () => void openActivatedFolder() },
    });
  })();
}

export function pauseDownloadQueue() {
  if (!job.running && !job.paused) return;
  job = { ...job, paused: true, running: true };
  markJobClock(true, true);
  emit();
  void tauriInvoke("pause_google_downloads").catch(() => undefined);
  toast.message("Paused", {
    id: "fm-queue-state",
    description: `${Math.round((100 * job.done) / Math.max(1, job.total))}% held. Resume continues from here — it does not restart.`,
  });
}

export function resumeDownloadQueue() {
  if (!job.paused && !job.running) return;
  job = { ...job, paused: false, running: true };
  markJobClock(true, false);
  emit();
  void tauriInvoke("resume_google_downloads").catch(() => undefined);
  ensureGooglePoll();
  toast.message("Resumed", { id: "fm-queue-state", description: "Same queue, same percent." });
}

const uploadQueue: {
  family: string;
  fileName: string;
  bytes: Uint8Array;
  autoActivate: boolean;
  fontId?: string;
}[] = [];
let uploadPumping = false;
let uploadsSaved = 0;
let uploadQueuePaused = false;
let uploadQueueCancelled = false;

export function setUploadQueuePaused(paused: boolean) {
  uploadQueuePaused = paused;
  if (!paused && !uploadQueueCancelled && uploadQueue.length > 0) {
    void pumpUploads();
  }
}

export function cancelUploadDiskQueue() {
  uploadQueueCancelled = true;
  uploadQueuePaused = false;
  uploadQueue.length = 0;
}

async function pumpUploads() {
  if (uploadPumping) return;
  uploadPumping = true;
  try {
    let anyRegistered = false;
    while (uploadQueue.length) {
      if (uploadQueuePaused) {
        return;
      }
      if (uploadQueueCancelled) {
        uploadQueue.length = 0;
        break;
      }
      const item = uploadQueue.shift();
      if (!item) break;
      try {
        await writeAndRegister(item.family, item.fileName, item.bytes, "local", item.autoActivate);
        if (item.autoActivate) {
          anyRegistered = true;
          if (item.fontId) {
            const { useFontStore } = await import("./store");
            useFontStore.getState().markLiveActivated([item.fontId]);
          }
        }
        uploadsSaved += 1;
      } catch (err) {
        console.error(err);
        if (item.fontId) {
          const { useFontStore } = await import("./store");
          useFontStore.getState().clearPendingActivate([item.fontId]);
        }
      }
      await yieldUi();
    }
    if (uploadsSaved) {
      if (anyRegistered) {
        await tauriInvoke("flush_font_cache").catch(() => undefined);
      }
      toast.success(
        uploadsSaved === 1 ? "Font saved to library" : `${uploadsSaved} fonts saved to library`,
        {
          id: "fm-upload-saved",
          description: anyRegistered
            ? "Saved and activated for Word, Adobe, and Figma. Deactivating unloads without deleting files."
            : "Saved to library (inactive — Auto-activate was off).",
          action: { label: "Open Folder", onClick: () => void openActivatedFolder("uploads") },
        },
      );
      uploadsSaved = 0;
    }
  } finally {
    uploadPumping = false;
  }
}

export async function saveUploadToDisk(opts: {
  family: string;
  fileName: string;
  buffer: ArrayBuffer;
  autoActivate?: boolean;
  fontId?: string;
}): Promise<void> {
  if (!(await inDesktopShell())) return;
  uploadQueueCancelled = false;
  uploadQueue.push({
    family: opts.family,
    fileName: opts.fileName,
    bytes: new Uint8Array(opts.buffer),
    autoActivate: opts.autoActivate !== false,
    fontId: opts.fontId,
  });
  if (!uploadQueuePaused) void pumpUploads();
}

const webPreviewTold = new Set<string>();

function tellWebPreview(font?: FontRecord) {
  const google = Boolean(font && isGoogleCatalog(font));
  const kind = !font ? "local" : google ? "google" : "local";
  if (webPreviewTold.has(kind)) return;
  webPreviewTold.add(kind);
  toast.message(
    google
      ? "This website previews Google Fonts in the browser"
      : "This website previews in the browser",
    {
      description: google
        ? "Files stay on Google Fonts. Use the desktop app to download TTFs into Documents and register them for Word or Adobe."
        : "Use the desktop app to download TTFs into Documents and register them for Word or Adobe.",
      duration: 12_000,
    },
  );
}

async function markPreviewLive(ids: string[]) {
  if (!ids.length) return;
  const { useFontStore } = await import("./store");
  useFontStore.getState().markLiveActivated(ids);
}

function bumpDownloadJobForFamily(family: string) {
  if (job.running && (job.mode === "download" || job.owner === "download")) {
    if (!job.current) {
      job = { ...job, current: family };
      emit();
    }
    return;
  }
  if (job.paused && (job.mode === "download" || job.owner === "download")) return;
  beginOwnedJob("download", { total: 1, current: family });
}

/** Single-card Activate must merge into the bulk worker — never wait for a sibling family's idle. */
export function googleCardActivateWaitsForIdle() {
  return false;
}

async function queueGoogleFamilyDownload(
  family: string,
  intent: "google" | "fontsource" | "local" = "google",
): Promise<void> {
  void bindDownloadEvents();
  bumpDownloadJobForFamily(family);
  startGooglePoll("download");
  const added = await tauriInvoke<number>("start_google_downloads", {
    families: [family],
    intents: [intent],
  }).catch(() => 0);
  if (!added) void startActivateOnDisk([family]);
}

export async function installFontOnSystem(font: FontRecord): Promise<boolean> {
  if (font.source === "system") return true;
  if (!(await inDesktopShell())) {
    await markPreviewLive([font.id]);
    tellWebPreview(font);
    return true;
  }
  if (font.source === "google") {
    await queueGoogleFamilyDownload(font.family, fetchIntentFor(font));
    return true;
  }
  if (!(job.running && (job.mode === "download" || job.owner === "download" || job.mode === "register" || job.owner === "register")) && !(job.paused && (job.mode === "download" || job.owner === "download"))) {
    beginOwnedJob("register", { total: 1, current: font.family });
  }
  return new Promise<boolean>((resolve) => {
    installQueue.push({ font, lean: false, resolve });
    kickInstall();
  });
}

/** Drop a family's download/register queue slot so Deactivate is not buried behind the job. */
export async function dropDownloadFamilies(families: string[]): Promise<void> {
  if (!families.length) return;
  const keys = new Set(families.map((n) => n.trim().toLowerCase()).filter(Boolean));
  for (let i = installQueue.length - 1; i >= 0; i -= 1) {
    if (keys.has(installQueue[i]!.font.family.toLowerCase())) installQueue.splice(i, 1);
  }
  if (!(await inDesktopShell())) return;
  try {
    await tauriInvoke("drop_google_download_families", { families });
  } catch {
    /* older installer — cancel-all is too heavy; Remove still runs */
  }
}

export async function uninstallFontOnSystem(font: FontRecord): Promise<void> {
  if (font.source === "system") return;
  if (!(await inDesktopShell())) {
    // Website has no GDI. The bulk path confirms Off; this single-font path
    // used to return first and leave the button on "Deactivating" plus a
    // Windows "Still unloading" toast.
    await syncFontsOnSystem([font], false);
    return;
  }
  // If any download/register/remove job is already active, serialize through removeQueue +
  // pumpRemove so rapid clicks never clobber an active batch or race against progress.
  if (job.running || job.paused) {
    await dropDownloadFamilies([font.family]);
    removeQueue.push(font);
    void pumpRemove(batchId);
    return;
  }
  await syncFontsOnSystem([font], false);
}

function invokeError(err: unknown): string {
  if (typeof err === "string" && err.trim()) return err;
  if (err instanceof Error && err.message.trim()) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    const m = String((err as { message: unknown }).message ?? "").trim();
    if (m) return m;
  }
  return "delete failed";
}

/** Delete family folder from Documents after unload. Surfaces locks — no silent success. */
export async function deleteFontFiles(
  font: FontRecord,
  opts?: { silent?: boolean; skipStoreUpdate?: boolean },
): Promise<boolean> {
  if (font.source === "system") {
    if (!opts?.silent) {
      toast.message("System fonts are read-only", {
        description: "Fonths never deletes C:\\Windows\\Fonts.",
      });
    }
    return false;
  }
  if (!(await inDesktopShell())) {
    if (!opts?.silent) {
      toast.message("Delete files needs the desktop app");
    }
    return false;
  }
  const { useFontStore } = await import("./store");
  const permanent = (useFontStore.getState().desktopPrefs.deleteMode ?? "recycle") === "permanent";
  try {
    await tauriInvoke("uninstall_font_family", { family: font.family });
    installedCache.delete(font.family.toLowerCase());
    if (!opts?.skipStoreUpdate) {
      const s = useFontStore.getState();
      s.setActivatedMany([font.id], false);
      const next = s.diskFamilies.filter((n) => n.toLowerCase() !== font.family.toLowerCase());
      s.setDiskFamilies(next);
      s.removeSettledFamilies([font.family]);
    }
    if (!opts?.silent) {
      const local = font.source === "local";
      toast.success(
        permanent ? `Permanently deleted ${font.family}` : `Moved ${font.family} to the Recycle Bin`,
        {
          id: `recycle-${font.id}`,
          description: permanent
            ? local
              ? "Removed from library and disk."
              : "Deleted from disk. Catalog entry stays."
            : local
              ? "Removed from the library. Restore from Recycle Bin if you need it back."
              : "Restore from Recycle Bin if you need the files back. Catalog entry stays.",
        },
      );
    }
    return true;
  } catch (err) {
    if (!opts?.silent) {
      toast.error(
        permanent
          ? `Could not delete ${font.family}`
          : `Could not move ${font.family} to the Recycle Bin`,
        {
          id: `recycle-${font.id}`,
          description: invokeError(err),
          duration: 20_000,
          action: { label: "Open folder", onClick: () => void openActivatedFolder() },
        },
      );
    }
    return false;
  }
}

export async function removeUploadFromDisk(
  font: FontRecord,
  keepSiblingFaces = false,
  opts?: { silent?: boolean; skipStoreUpdate?: boolean },
): Promise<boolean> {
  if (font.source === "system" || font.originPath) return true;
  if (!(await inDesktopShell())) return true;
  if (keepSiblingFaces && font.fileName) {
    try {
      await tauriInvoke("remove_library_file", {
        family: font.family,
        fileName: font.fileName,
      });
      if (!opts?.silent) {
        toast.success(`Removed ${font.fileName} from Documents`, {
          id: `recycle-${font.id}`,
        });
      }
      return true;
    } catch (err) {
      if (!opts?.silent) {
        toast.error(`Could not remove ${font.fileName}`, {
          id: `recycle-${font.id}`,
          description: invokeError(err),
          duration: 20_000,
          action: { label: "Open folder", onClick: () => void openActivatedFolder() },
        });
      }
      return false;
    }
  }
  return deleteFontFiles(font, opts);
}

/**
 * Batched, throttled disk cleanup for bulk upload removal / collection delete / library reset.
 * Unloads GDI in ONE call, deletes unique uploaded family folders sequentially (yielding to the UI),
 * never touches watched-folder `originPath` files or system fonts, updates Zustand ONCE, and emits
 * at most ONE summary error toast if any files were locked.
 */
export async function removeUploadsBatchFromDisk(
  fonts: FontRecord[],
  opts?: { keepFamilies?: Set<string> },
): Promise<{ deleted: number; failed: number; failedFamilies: string[] }> {
  const uploaded = fonts.filter((f) => f.source !== "system" && !f.originPath);
  if (!uploaded.length) return { deleted: 0, failed: 0, failedFamilies: [] };
  if (!(await inDesktopShell())) {
    return { deleted: uploaded.length, failed: 0, failedFamilies: [] };
  }

  const keepFamilies = opts?.keepFamilies;
  const wholeFamilies = new Map<string, string>();
  const singleFiles: { family: string; fileName: string }[] = [];
  const seenFile = new Set<string>();

  for (const font of uploaded) {
    const famKey = font.family.trim().toLowerCase();
    if (!famKey) continue;
    if (keepFamilies?.has(famKey) && font.fileName) {
      const fkey = `${famKey}\u0000${font.fileName.toLowerCase()}`;
      if (!seenFile.has(fkey)) {
        seenFile.add(fkey);
        singleFiles.push({ family: font.family, fileName: font.fileName });
      }
    } else if (!wholeFamilies.has(famKey)) {
      wholeFamilies.set(famKey, font.family);
    }
  }

  const familyList = Array.from(wholeFamilies.values());
  if (familyList.length) {
    // One batched GDI unload + single WM_FONTCHANGE broadcast before deleting files.
    await tauriInvoke("unload_font_families", { families: familyList }).catch(() => undefined);
  }

  let deleted = 0;
  let failed = 0;
  const failedFamilies: string[] = [];
  const clearedFamilyKeys = new Set<string>();

  for (let i = 0; i < familyList.length; i += 1) {
    const family = familyList[i]!;
    try {
      await tauriInvoke("uninstall_font_family", { family });
      const key = family.toLowerCase();
      installedCache.delete(key);
      clearedFamilyKeys.add(key);
      deleted += 1;
    } catch {
      failed += 1;
      failedFamilies.push(family);
    }
    if ((i + 1) % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  for (let i = 0; i < singleFiles.length; i += 1) {
    const item = singleFiles[i]!;
    try {
      await tauriInvoke("remove_library_file", {
        family: item.family,
        fileName: item.fileName,
      });
      deleted += 1;
    } catch {
      failed += 1;
      if (!failedFamilies.includes(item.family)) failedFamilies.push(item.family);
    }
    if ((i + 1) % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  if (clearedFamilyKeys.size) {
    const { useFontStore } = await import("./store");
    const s = useFontStore.getState();
    const nextDisk = s.diskFamilies.filter((n) => !clearedFamilyKeys.has(n.toLowerCase()));
    if (nextDisk.length !== s.diskFamilies.length) {
      s.setDiskFamilies(nextDisk);
    }
    s.removeSettledFamilies(Array.from(clearedFamilyKeys));
  }

  if (failed > 0) {
    const sample = failedFamilies.slice(0, 3).join(", ");
    const more = failedFamilies.length > 3 ? ` +${failedFamilies.length - 3} more` : "";
    toast.error(
      `Could not delete ${failed} font ${failed === 1 ? "folder" : "folders"} on disk`,
      {
        id: "batch-delete-disk-error",
        description: `${sample}${more}. Close apps holding the files, or remove them manually.`,
        duration: 15_000,
        action: { label: "Open folder", onClick: () => void openActivatedFolder() },
      },
    );
  }

  return { deleted, failed, failedFamilies };
}

type RegisterBatchResult = {
  registeredIds?: string[];
  registered_ids?: string[];
  failedIds?: string[];
  failed_ids?: string[];
  failedDetails?: string[];
  failed_details?: string[];
};

const LOCAL_REGISTER_WAVE = 64;

/**
 * Activate a batch of local/watched fonts in grouped Rust `register_font_paths` calls
 * (single HKCU sync, single session write, single WM_FONTCHANGE broadcast per wave of 64).
 */
export async function registerLocalBatchOnSystem(
  fonts: FontRecord[],
  opts?: { manageJob?: boolean; batchEpoch?: number },
): Promise<{ registeredIds: string[]; failedIds: string[]; failedDetails: string[] }> {
  const registeredIds: string[] = [];
  const failedIds: string[] = [];
  const failedDetails: string[] = [];
  if (!fonts.length) return { registeredIds, failedIds, failedDetails };
  if (!(await inDesktopShell())) {
    const ids = fonts.map((f) => f.id);
    await markPreviewLive(ids);
    return { registeredIds: ids, failedIds, failedDetails };
  }

  const manageJob = opts?.manageJob !== false;
  const startBatch = opts?.batchEpoch ?? batchId;
  activeLocalRegisterCount += 1;
  try {
    const { useFontStore } = await import("./store");
    const readyItems: Array<{ id: string; path: string; family: string; font: FontRecord }> = [];
    for (const font of fonts) {
      if (batchId !== startBatch) break;
      if (font.originPath) {
        readyItems.push({ id: font.id, path: font.originPath, family: font.family, font });
        continue;
      }
      try {
        const files = await localFiles(font);
        if (!files.length) {
          failedIds.push(font.id);
          failedDetails.push(`${font.family} — Uploaded file is not in the library yet.`);
          continue;
        }
        const diskPath = await writeAndRegister(font.family, files[0]!.fileName, files[0]!.data, "local", false);
        readyItems.push({ id: font.id, path: diskPath, family: font.family, font });
      } catch (err) {
        failedIds.push(font.id);
        const msg = err instanceof Error ? err.message : String(err ?? "staging failed");
        failedDetails.push(`${font.family} — ${msg}`);
      }
    }

    if (failedIds.length) {
      useFontStore.getState().clearPendingActivate(failedIds);
      if (manageJob) {
        const failedNames = Array.from(
          new Set(fonts.filter((f) => failedIds.includes(f.id)).map((f) => f.family)),
        );
        job = {
          ...job,
          failed: job.failed + failedIds.length,
          failedNames: Array.from(new Set([...job.failedNames, ...failedNames])),
          failedDetails: [...job.failedDetails, ...failedDetails],
        };
        lastFailedNames = job.failedNames.slice();
        paint();
      }
    }

    for (let i = 0; i < readyItems.length; i += LOCAL_REGISTER_WAVE) {
      while (job.paused && batchId === startBatch) {
        await new Promise<void>((r) => window.setTimeout(r, 200));
      }
      if (batchId !== startBatch) break;
      const wave = readyItems.slice(i, i + LOCAL_REGISTER_WAVE);
      const lastName = wave.at(-1)?.family ?? "";
      if (manageJob) {
        job = { ...job, running: true, mode: "register", current: lastName };
        paint();
      }
      try {
        const res = await tauriInvoke<RegisterBatchResult>("register_font_paths", {
          items: wave.map((w) => ({ id: w.id, path: w.path, family: w.family })),
        });
        const regIds = res.registeredIds ?? res.registered_ids ?? [];
        const waveFailIds = res.failedIds ?? res.failed_ids ?? [];
        const waveFailDetails = res.failedDetails ?? res.failed_details ?? [];
        if (regIds.length) {
          const regSet = new Set(regIds);
          for (const w of wave) {
            if (regSet.has(w.id)) installedCache.add(w.family.toLowerCase());
          }
          registeredIds.push(...regIds);
          useFontStore.getState().markLiveActivated(regIds);
        }
        if (waveFailIds.length) {
          const failSet = new Set(waveFailIds);
          failedIds.push(...waveFailIds);
          failedDetails.push(...waveFailDetails);
          useFontStore.getState().clearPendingActivate(waveFailIds);
          const waveFailNames = Array.from(
            new Set(wave.filter((w) => failSet.has(w.id)).map((w) => w.family)),
          );
          if (manageJob) {
            job = {
              ...job,
              failed: job.failed + waveFailIds.length,
              failedNames: Array.from(new Set([...job.failedNames, ...waveFailNames])),
              failedDetails: [...job.failedDetails, ...waveFailDetails],
            };
            lastFailedNames = job.failedNames.slice();
          }
        }
        if (manageJob) {
          job = { ...job, done: job.done + regIds.length };
          paint(true);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? "registration failed");
        const waveIds = wave.map((w) => w.id);
        const waveNames = Array.from(new Set(wave.map((w) => w.family)));
        const waveDetails = wave.map((w) => `${w.family} — ${msg}`);
        failedIds.push(...waveIds);
        failedDetails.push(...waveDetails);
        useFontStore.getState().clearPendingActivate(waveIds);
        if (manageJob) {
          job = {
            ...job,
            failed: job.failed + waveIds.length,
            failedNames: Array.from(new Set([...job.failedNames, ...waveNames])),
            failedDetails: [...job.failedDetails, ...waveDetails],
          };
          lastFailedNames = job.failedNames.slice();
          paint(true);
        }
      }
      await yieldUi();
    }
    return { registeredIds, failedIds, failedDetails };
  } finally {
    activeLocalRegisterCount = Math.max(0, activeLocalRegisterCount - 1);
  }
}

/** Tear down remove poll timer/ownership on synchronous completion or fallback. */
function stopRemovePollAndFinish() {
  if (pollTimer && expectKind === "remove") {
    window.clearInterval(pollTimer);
    pollTimer = 0;
  }
  rustSeenRunning = false;
  expectKind = "";
  finishOwnedJob("remove");
}

/** Settle a remove batch synchronously when Rust ran unload_now inside spawn_blocking. */
async function settleSyncUnloadedBatch() {
  const tokens = removeBatchTokens.slice();
  await confirmRemoveUnloaded(tokens);
  const n = Math.max(tokens.length, removeBatchConfirmed.size);
  clearRemoveBatch();
  stopRemovePollAndFinish();
  if (n > 0) {
    toast.success(`Deactivated ${n.toLocaleString()} — files kept in Documents`, {
      id: "fm-deactivate-summary",
    });
  }
}

export async function syncFontOnSystem(font: FontRecord, on: boolean): Promise<void> {
  if (on) await installFontOnSystem(font);
  else await uninstallFontOnSystem(font);
}

export async function syncFontsOnSystem(fonts: FontRecord[], on: boolean): Promise<void> {
  fonts = fonts.filter((font) => font.source !== "system");
  if (!fonts.length) return;
  if (!(await inDesktopShell())) {
    if (on) {
      await markPreviewLive(fonts.map((font) => font.id));
      if (fonts.length === 1) tellWebPreview(fonts[0]);
    } else {
      const { useFontStore } = await import("./store");
      useFontStore.getState().confirmDeactivated(fonts.map((f) => f.id));
    }
    return;
  }
  unlockUi();
  if (!on) {
    const localCuts = fonts.filter((f) => f.source === "local" && (f.originPath || f.fileName));
    const wholeFonts = fonts.filter((f) => !(f.source === "local" && (f.originPath || f.fileName)));
    const names = Array.from(
      new Set(wholeFonts.map((f) => f.family.trim()).filter(Boolean)),
    );
    const cuts = localCuts.map((f) => ({
      token: `id:${f.id}`,
      family: f.family,
      originPath: f.originPath ?? null,
      fileName: f.fileName ?? null,
    }));
    const offIdSet = new Set(fonts.map((f) => f.id));
    const { useFontStore } = await import("./store");
    const storeSnap = useFontStore.getState();
    const evicted = new Set<string>();
    for (const font of fonts) {
      const famKey = font.family.trim().toLowerCase();
      if (famKey && !evicted.has(famKey)) {
        const siblingRemains = [...storeSnap.localFonts, ...storeSnap.googleFonts].some(
          (f) => !offIdSet.has(f.id) && f.family.trim().toLowerCase() === famKey && storeSnap.activatedSet.has(f.id),
        );
        if (!siblingRemains) {
          evicted.add(famKey);
          evictFamilyPreview(font.family);
        }
      }
      if (font.source === "local") {
        void unloadLocalFont(font.id);
      }
    }
    // Drop any in-flight download slots for these families first.
    await dropDownloadFamilies(Array.from(new Set(fonts.map((f) => f.family))));
    const totalOff = names.length + cuts.length;
    // Never steal any running bar (including an active remove batch or queued single removes).
    const busyAny = job.running || job.paused || removeBatchIds.length > 0 || removeWorkerActive;
    const canOwn =
      !busyAny &&
      beginOwnedJob("remove", {
        total: totalOff,
        current: names[0] ?? cuts[0]?.family ?? "",
      });
    // When any job/batch already holds the bar, serialize through removeQueue so batches never clobber.
    if (!canOwn) {
      for (const font of fonts) {
        if (!removeQueue.some((q) => q.id === font.id)) removeQueue.push(font);
      }
      void pumpRemove(batchId);
      unlockUi();
      return;
    }
    beginRemoveBatch(fonts);
    // Prepare listener filter before spawning Rust work, but only start polling AFTER
    // unload_font_families returns so pollRustProgress never reads a pre-invoke idle snapshot.
    expectKind = "remove";
    lastPayloadSig = "";
    rustSeenRunning = false;
    ignoreProgress = false;
    void bindDownloadEvents();
    try {
      // unload_font_families returns at spawn — GDI runs on a worker. Do NOT confirm all Off here.
      const started = await tauriInvoke<number>("unload_font_families", {
        families: names,
        ...(cuts.length ? { cuts } : {}),
      });
      if (started === 0) {
        // Bulk download/register owned Rust bulk().progress, so unload_now ran synchronously.
        await settleSyncUnloadedBatch();
      } else {
        startGooglePoll("remove");
      }
      // Otherwise poll / ready_names drive prefix confirmDeactivated; Cancel restores remainder Live.
    } catch {
      stopRemovePollAndFinish();
      clearRemoveBatch();
      for (const font of fonts) {
        if (!removeQueue.some((q) => q.id === font.id)) removeQueue.push(font);
      }
      void pumpRemove(batchId);
    }
    unlockUi();
    return;
  }
  const google = fonts.filter((font) => font.source === "google");
  const local = fonts.filter((font) => font.source === "local");
  const myBatch = batchId;
  let localPromise: Promise<{ registeredIds: string[]; failedIds: string[]; failedDetails: string[] }> | null =
    null;
  if (local.length) {
    if (!google.length && !(job.running && (job.mode === "download" || job.owner === "download"))) {
      const mergeRegister = job.running && (job.mode === "register" || job.owner === "register");
      beginOwnedJob("register", {
        total: (mergeRegister ? job.total : 0) + local.length,
        current: local[0]?.family ?? "",
      });
    }
    localPromise = registerLocalBatchOnSystem(local, {
      manageJob: !google.length,
      batchEpoch: myBatch,
    });
  }
  if (google.length) {
    const names = google.map((font) => font.family);
    const intents = google.map((font) => fetchIntentFor(font));
    if (!(job.running && (job.mode === "download" || job.owner === "download"))) {
      beginOwnedJob("download", { total: names.length, current: "Scanning Documents…" });
    }
    toast.message("Scanning Documents first", {
      id: "scanning-documents-first",
      description: `${names.length.toLocaleString()} families. Intact files register only; missing files download up to three at a time.`,
    });
    let added = 0;
    let startFailed = false;
    activeGoogleDispatchCount += 1;
    startGooglePoll("download");
    try {
      added = await tauriInvoke<number>("start_google_downloads", { families: names, intents });
    } catch {
      // Invoke fail/timeout — fall back to sync on-disk register (no false live).
      startFailed = true;
      added = 0;
    } finally {
      activeGoogleDispatchCount = Math.max(0, activeGoogleDispatchCount - 1);
    }
    if (myBatch !== batchId) return;
    if (!added) {
      // Ok(0) often means already queued in a running bulk job — leave the poll alone.
      // Sync-register when start failed, or when Rust is idle (nothing else owns the bar).
      let bulkRunning = false;
      if (!startFailed) {
        try {
          const p = await tauriInvoke<{ running: boolean; paused?: boolean }>("google_download_progress");
          bulkRunning = Boolean(p.running || p.paused);
        } catch {
          bulkRunning = false;
        }
      }
      if (myBatch !== batchId) return;
      if (bulkRunning) {
        /* poll drives progress / ready_names */
      } else {
        // 1.0.165: spawn Rust worker; do not await multi-minute GDI on invoke.
        // Ok([]) = accepted — poll/event drives % + ready_names + finalize.
        // Invoke fail (no worker) → nothing live, clear pending (honesty).
        if (!(job.running || job.paused)) {
          beginOwnedJob("register", { total: names.length, current: "Checking disk…" });
        }
        startGooglePoll("register");
        const started = await startActivateOnDisk(names);
        if (!started) {
          lastFailedNames = names.slice();
          const details = names.map(
            (n) => `${n} — on disk but Win32 Session Table registration failed or timed out`,
          );
          job = {
            ...job,
            running: false,
            paused: false,
            done: 0,
            skipped: 0,
            failed: names.length,
            failedNames: names.slice(),
            failedDetails: details,
            total: Math.max(job.total, names.length),
            current: "",
            mode: "idle",
            owner: "idle",
          };
          markJobClock(false, false);
          emit();
          notifyDownloadResult(0, names.length, names, details);
          await clearPendingForFamilyNames(names);
        }
        /* else: poll applyPayload marks live from ready_names; finalize on idle */
      }
    }
  }
  if (localPromise) {
    await localPromise;
    if (myBatch === batchId && !google.length && !pollTimer) {
      finishIfIdle();
    } else if (myBatch === batchId && google.length && !pollTimer && activeGoogleDispatchCount === 0) {
      await finalizeReadyAndClearPending();
    }
  }
}

setSessionBootPollStarter(() => startGooglePoll("register"));
