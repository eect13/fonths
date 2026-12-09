import { toast } from "sonner";
import {
  FONT_BY_ID,
  GOOGLE_DIRECTORY,
  GOOGLE_FONTS,
  type SnapshotRow,
  familyKey,
  googleFontId,
  isGoogleCatalog,
  replaceGoogleCatalog,
  replaceGoogleDirectory,
  snapshotToRecord,
} from "./catalog";
import { CATALOG_CACHE_VERSION, healCachedCatalogFont } from "./heal-catalog";
import { guessGoogleColorKind } from "./color-font";
import { idbGet, idbPut } from "./idb";
import { tagsForGoogleFamily } from "./style-tags";
import type { FontRecord } from "./types";
import { APP_VERSION } from "../../version";

const CATALOG_CACHE_ID = "catalog:live";
const BUNDLED_COUNT = GOOGLE_FONTS.length;
const STALE_MS = 24 * 60 * 60 * 1000;
const IDLE_MS = 4_000;
const IDLE_CAP_MS = 8_000;

export type CatalogSyncResult = {
  count: number;
  added: number;
  skipped?: boolean;
  unchanged?: boolean;
  cdnChecked?: number;
  cdnQueued?: number;
  cdnOutdated?: number;
  cdnIncomplete?: number;
};

type CatalogCache = {
  v: 1 | 2 | typeof CATALOG_CACHE_VERSION;
  savedAt: number;
  fonts: FontRecord[];
  directory?: string[];
};

type CatalogSyncSnap = {
  busy: boolean;
  syncedAt: number;
};

let busy = false;
let syncedAt = 0;
let snap: CatalogSyncSnap = { busy: false, syncedAt: 0 };
const listeners = new Set<() => void>();
let inflight: Promise<CatalogSyncResult | null> | null = null;

function emitSync() {
  snap = { busy, syncedAt };
  for (const fn of listeners) fn();
}

export function subscribeCatalogSync(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getCatalogSyncState(): CatalogSyncSnap {
  return snap;
}

function setBusy(value: boolean) {
  if (busy === value) return;
  busy = value;
  emitSync();
}

function markSynced(at: number) {
  if (syncedAt === at) return;
  syncedAt = at;
  emitSync();
}

export { CATALOG_CACHE_VERSION, healCachedCatalogFont } from "./heal-catalog";

function validCachedFonts(fonts: unknown): fonts is FontRecord[] {
  if (!Array.isArray(fonts) || fonts.length < BUNDLED_COUNT) return false;
  return fonts.every((font) => {
    if (!font || typeof font !== "object") return false;
    const rec = font as FontRecord;
    return (
      typeof rec.family === "string" &&
      rec.family.length > 0 &&
      typeof rec.id === "string" &&
      rec.id.startsWith("g:") &&
      typeof rec.category === "string" &&
      Array.isArray(rec.weights)
    );
  });
}

function withOfficialLanes(fonts: FontRecord[], dir: Set<string> = GOOGLE_DIRECTORY): FontRecord[] {
  return fonts
    .filter((font) => dir.has(familyKey(font.family)))
    .map((font) => ({
      ...font,
      catalog: "google" as const,
    }));
}

function applyLiveCatalog(fonts: FontRecord[], dir: Set<string> = GOOGLE_DIRECTORY) {
  const official = withOfficialLanes(fonts, dir).filter(isGoogleCatalog);
  replaceGoogleCatalog(official.length ? official : GOOGLE_FONTS.filter(isGoogleCatalog));
  void import("./store").then(({ useFontStore }) => {
    useFontStore.getState().setGoogleFonts(GOOGLE_FONTS.slice());
    useFontStore.getState().setCatalogLive(true);
  });
}

export async function loadCachedCatalog(): Promise<boolean> {
  try {
    const blob = await idbGet(CATALOG_CACHE_ID);
    if (!blob || typeof blob.text !== "function") return false;
    const parsed = JSON.parse(await blob.text()) as Partial<CatalogCache>;
    if (parsed.v !== 1 && parsed.v !== 2 && parsed.v !== CATALOG_CACHE_VERSION) return false;
    if (!validCachedFonts(parsed.fonts)) return false;
    if (Array.isArray(parsed.directory) && parsed.directory.length >= BUNDLED_COUNT) {
      replaceGoogleDirectory(parsed.directory.filter((s): s is string => typeof s === "string"));
    }
    const bundledVar = new Map(GOOGLE_FONTS.map((font) => [font.family.toLowerCase(), font] as const));
    const fonts = parsed.fonts
      .filter((font) => GOOGLE_DIRECTORY.has(familyKey(font.family)))
      .map((font) => {
        const bundled = bundledVar.get(font.family.toLowerCase());
        const healed = healCachedCatalogFont(font, bundled);
        const category = bundled?.category ?? font.category;
        const isMonoNotoEmoji =
          font.family.trim().toLowerCase() === "noto emoji" && font.colorKind !== "colrv1";
        const colorKind = isMonoNotoEmoji
          ? ("none" as const)
          : font.colorKind && font.colorKind !== "none"
            ? font.colorKind
            : guessGoogleColorKind(font.family);
        const rawTags = isMonoNotoEmoji
          ? (font.tags ?? []).filter((t) => t !== "color")
          : (font.tags ?? []);
        const tags = bundled?.tags ?? tagsForGoogleFamily(font.family, category, rawTags);
        const script = font.script ?? bundled?.script;
        const coversLatin =
          typeof font.coversLatin === "boolean" ? font.coversLatin : bundled?.coversLatin;
        return {
          ...font,
          source: "google" as const,
          id: font.id.startsWith("g:") ? font.id : googleFontId(font.family),
          catalog: "google" as const,
          category,
          tags,
          weights: font.weights?.length ? font.weights : [400],
          catalogVariable: healed.catalogVariable,
          variable: false,
          colorKind,
          ...(script ? { script } : {}),
          ...(typeof coversLatin === "boolean" ? { coversLatin } : {}),
        };
      })
      .filter(isGoogleCatalog);
    applyLiveCatalog(fonts);
    if (typeof parsed.savedAt === "number" && parsed.savedAt > 0) markSynced(parsed.savedAt);
    return true;
  } catch {
    return false;
  }
}

function isValidSnapshotRows(raw: unknown): raw is SnapshotRow[] {
  if (!Array.isArray(raw) || raw.length < 1000) return false;
  return raw.every(
    (row) =>
      Array.isArray(row) &&
      row.length >= 7 &&
      typeof row[0] === "string" &&
      row[0].trim().length > 0 &&
      typeof row[1] === "string" &&
      Array.isArray(row[2]),
  );
}

/** Google Fonts is the only remote catalog. In desktop mode, uses `fetch_live_google_catalog_conditional` (ETag/304) via Rust. */
export async function refreshGoogleCatalog(force = false): Promise<CatalogSyncResult | null> {
  let inTauri = false;
  try {
    const core = await import("@tauri-apps/api/core");
    inTauri = typeof core.isTauri === "function" && core.isTauri();
  } catch {
    inTauri = false;
  }
  if (!inTauri && !force && syncedAt > 0 && Date.now() - syncedAt < STALE_MS) {
    return { count: GOOGLE_FONTS.length, added: 0, skipped: true };
  }
  if (inTauri) {
    try {
      const { fetchLiveGoogleCatalogConditional } = await import("./native-parse");
      const res = await fetchLiveGoogleCatalogConditional(force);
      if (res?.unchanged) {
        markSynced(Date.now());
        return { count: GOOGLE_FONTS.length, added: 0, unchanged: true };
      }
      if (res && isValidSnapshotRows(res.rows)) {
        const prevKeys = new Set(GOOGLE_FONTS.map((f) => familyKey(f.family)));
        const dirList = res.rows.map((r) => r[0]);
        replaceGoogleDirectory(dirList);
        const records = res.rows.map(snapshotToRecord);
        const liveDir = new Set(dirList.map(familyKey));
        applyLiveCatalog(records, liveDir);
        const added = GOOGLE_FONTS.filter((f) => !prevKeys.has(familyKey(f.family))).length;
        const now = Date.now();
        markSynced(now);
        const payload: CatalogCache = {
          v: CATALOG_CACHE_VERSION,
          savedAt: now,
          fonts: GOOGLE_FONTS.slice(),
          directory: dirList,
        };
        await idbPut(
          CATALOG_CACHE_ID,
          new Blob([JSON.stringify(payload)], { type: "application/json" }),
        ).catch(() => undefined);
        return { count: GOOGLE_FONTS.length, added };
      }
      if (force) return null;
    } catch {
      if (force) return null;
    }
  }
  const official = GOOGLE_FONTS.filter(isGoogleCatalog);
  applyLiveCatalog(official);
  markSynced(Date.now());
  return { count: official.length, added: 0 };
}

function notifyCatalog(result: CatalogSyncResult, force: boolean) {
  if (result.skipped) return;
  const summary = `Google Fonts ${result.count.toLocaleString()}`;
  const outdated = result.cdnOutdated ?? 0;
  const incomplete = result.cdnIncomplete ?? 0;
  const needCount = outdated + incomplete;
  const cdnNote =
    result.cdnQueued && result.cdnQueued > 0
      ? `Downloading ${result.cdnQueued.toLocaleString()} updated Google famil${result.cdnQueued === 1 ? "y" : "ies"} from CDN.`
      : needCount > 0
        ? `${outdated} outdated · ${incomplete} incomplete across ${(result.cdnChecked ?? 0).toLocaleString()} downloaded families.`
        : result.cdnChecked && result.cdnChecked > 0
          ? `All ${result.cdnChecked.toLocaleString()} downloaded Google families are current.`
          : "No downloaded Google families need updates.";

  if ((result.cdnQueued ?? 0) === 0 && (result.added > 0 || needCount > 0)) {
    const title =
      result.added > 0 && needCount > 0
        ? `Google Fonts updates ready — ${result.added.toLocaleString()} new, ${needCount.toLocaleString()} local`
        : result.added > 0
          ? `Catalog updated — ${result.added.toLocaleString()} new typeface${result.added === 1 ? "" : "s"}`
          : `${needCount.toLocaleString()} Google font famil${needCount === 1 ? "y" : "ies"} can be updated`;
    toast.message(title, {
      id: "fm-google-sync",
      duration: 18_000,
      description: `${summary}. ${cdnNote}`,
      action: {
        label: "Sync now",
        onClick: () => {
          void syncGoogleCdnFiles(false);
        },
      },
    });
    return;
  }
  if (force || (result.cdnQueued && result.cdnQueued > 0)) {
    toast.message(
      result.cdnQueued && result.cdnQueued > 0
        ? `Updating ${result.cdnQueued.toLocaleString()} Google font famil${result.cdnQueued === 1 ? "y" : "ies"}`
        : "Google Fonts catalog & files are current",
      {
        id: "fm-google-sync",
        description: `${summary}. ${cdnNote}`,
      },
    );
  }
}

/** Explicitly check and re-download outdated or all downloaded Google Fonts from CDN. */
export async function syncGoogleCdnFiles(force = false) {
  const { syncGoogleCdnUpdates } = await import("./native-parse");
  const cdn = await syncGoogleCdnUpdates(force);
  if (!cdn) {
    toast.error("Google CDN file sync requires the Windows desktop app.", { id: "fm-google-cdn" });
    return null;
  }
  if (cdn.queued > 0) {
    toast.success(
      `Queued ${cdn.queued.toLocaleString()} Google famil${cdn.queued === 1 ? "y" : "ies"} for CDN download`,
      {
        id: "fm-google-cdn",
        description: `${cdn.outdated} outdated · ${cdn.incomplete} incomplete out of ${cdn.checked} downloaded.`,
      },
    );
  } else {
    toast.message("Downloaded Google Fonts are up to date", {
      id: "fm-google-cdn",
      description: `Checked ${cdn.checked.toLocaleString()} downloaded Google famil${cdn.checked === 1 ? "y" : "ies"}.`,
    });
  }
  return cdn;
}

export function syncFontCatalog(opts?: {
  force?: boolean;
  notify?: boolean;
  syncFiles?: boolean;
}): Promise<CatalogSyncResult | null> {
  const force = Boolean(opts?.force);
  const notify = Boolean(opts?.notify);
  const syncFiles = Boolean(opts?.syncFiles);
  if (inflight) return inflight;
  setBusy(true);
  inflight = (async () => {
    const result = await refreshGoogleCatalog(force);
    if (!result) {
      if (notify) {
        toast.error("Could not refresh Google Fonts", {
          id: "fm-google-sync",
          description: "Using the shipped list. Try again when you are online.",
        });
      }
      return null;
    }
    if (!result.skipped) {
      try {
        if (syncFiles) {
          const { syncGoogleCdnUpdates } = await import("./native-parse");
          const cdn = await syncGoogleCdnUpdates(force);
          if (cdn) {
            result.cdnChecked = cdn.checked;
            result.cdnQueued = cdn.queued;
            result.cdnOutdated = cdn.outdated;
            result.cdnIncomplete = cdn.incomplete;
          }
        } else {
          // Ask-Before-Sync: read-only revision diff on startup/refresh, never auto-download.
          const { checkGoogleCdnUpdates } = await import("./native-parse");
          const check = await checkGoogleCdnUpdates();
          if (check) {
            result.cdnChecked = check.checked;
            result.cdnOutdated = check.outdated;
            result.cdnIncomplete = check.incomplete;
          }
        }
      } catch {
        /* web preview or offline */
      }
    }
    const needCount = (result.cdnOutdated ?? 0) + (result.cdnIncomplete ?? 0);
    if (result.added > 0 || needCount > 0 || (result.cdnQueued && result.cdnQueued > 0) || notify) {
      notifyCatalog(result, notify);
    }
    if (notify) {
      // Always probe latest release on Refresh; only toast when behind (avoid double noise).
      const rel = await checkLatestGitHubRelease();
      if (rel.updateAvailable && rel.latest) {
        toast.message(`App update available — ${rel.latest}`, {
          description: `Installed ${rel.installed}. ${rel.releaseUrl ?? "See GitHub releases"}.`,
        });
      }
    }
    return result;
  })()
    .catch(() => null)
    .finally(() => {
      inflight = null;
      setBusy(false);
    });
  return inflight;
}

export function scheduleCatalogSync(): () => void {
  let cancelled = false;
  let idleId = 0;
  let timeoutId = 0;
  const start = async () => {
    if (cancelled) return;
    let inTauri = false;
    try {
      const core = await import("@tauri-apps/api/core");
      inTauri = typeof core.isTauri === "function" && core.isTauri();
    } catch {
      inTauri = false;
    }
    if (!inTauri && syncedAt && Date.now() - syncedAt < STALE_MS) return;
    void syncFontCatalog({ force: false, notify: false });
  };
  timeoutId = window.setTimeout(() => {
    if (cancelled) return;
    if (typeof requestIdleCallback === "function") {
      idleId = requestIdleCallback(() => void start(), { timeout: IDLE_CAP_MS });
    } else {
      void start();
    }
  }, IDLE_MS);
  return () => {
    cancelled = true;
    if (idleId && typeof cancelIdleCallback === "function") cancelIdleCallback(idleId);
    if (timeoutId) clearTimeout(timeoutId);
  };
}

export function googleFontLookup(id: string): FontRecord | undefined {
  return FONT_BY_ID.get(id);
}

export type AppReleaseCheck = {
  installed: string;
  latest: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
};

/** Compare installed app version to GitHub latest release tag (v1.0.x). */
export async function checkLatestGitHubRelease(): Promise<AppReleaseCheck> {
  const installed = APP_VERSION;
  const releaseUrl = "https://github.com/eect13/fonths/releases/latest";
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    const res = await fetch("https://api.github.com/repos/eect13/fonths/releases/latest", {
      signal: ctrl.signal,
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { installed, latest: null, updateAvailable: false, releaseUrl };
    }
    const data = (await res.json()) as { tag_name?: string; html_url?: string };
    const tag = (data.tag_name || "").replace(/^v/i, "").trim();
    const latest = tag || null;
    const updateAvailable = Boolean(latest && latest !== installed && latest.localeCompare(installed, undefined, { numeric: true, sensitivity: "base" }) > 0);
    return {
      installed,
      latest,
      updateAvailable,
      releaseUrl: data.html_url || releaseUrl,
    };
  } catch {
    return { installed, latest: null, updateAvailable: false, releaseUrl };
  }
}
