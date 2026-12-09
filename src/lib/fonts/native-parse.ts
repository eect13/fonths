/** Desktop Rust parser (ttf-parser + sha2). Web keeps sfnt.ts / SubtleCrypto.
 *  Pass Uint8Array — never Array.from (JSON-boxes every byte). */

import { metricsFromTables } from "./metrics";
import { snapAxes } from "./axes";
import type { SnapshotRow } from "./catalog";
import type { FontMetrics } from "./types";
import { CMAP_GLYPH_CAP, shouldUseIpcCmap, shouldUseIpcLayout } from "./wasm-parse";

export type NativeGlyph = { cp: number; gid: number; name: string; unicodeName?: string };
export type NativeAxis = { tag: string; name: string; min: number; max: number; def: number };
export type NativeMetrics = {
  upem: number;
  weightClass: number;
  widthClass: number;
  xHeight?: number;
  capHeight?: number;
  panose?: number[];
  familyClass?: number;
  isFixedPitch?: boolean;
};
export type NativeLayout = {
  axes: NativeAxis[];
  otFeatures: string[];
  variable: boolean;
  glyphCount: number;
  metrics?: NativeMetrics;
};

export function fontMetricsFromLayout(layout: NativeLayout): FontMetrics | undefined {
  if (!layout.metrics) return undefined;
  return metricsFromTables({
    upem: layout.metrics.upem,
    weightClass: layout.metrics.weightClass,
    widthClass: layout.metrics.widthClass,
    xHeight: layout.metrics.xHeight,
    capHeight: layout.metrics.capHeight,
    panose: layout.metrics.panose,
    sFamilyClass: layout.metrics.familyClass,
    isFixedPitch: layout.metrics.isFixedPitch,
  });
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  try {
    const api = await import("@tauri-apps/api/core");
    if (typeof api.isTauri === "function" && !api.isTauri()) return null;
    return await api.invoke<T>(cmd, args);
  } catch {
    return null;
  }
}

function bytesArg(buffer: ArrayBuffer | Uint8Array) {
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}

function snapLayout(layout: NativeLayout): NativeLayout {
  return { ...layout, axes: layout.axes?.length ? snapAxes(layout.axes) : layout.axes };
}

export async function nativeFamilyCmap(family: string): Promise<NativeGlyph[] | null> {
  const rows = await invoke<NativeGlyph[]>("parse_family_cmap", { family });
  return rows ? rows.slice(0, CMAP_GLYPH_CAP) : null;
}

export async function nativeFamilyLayout(family: string): Promise<NativeLayout | null> {
  const layout = await invoke<NativeLayout>("parse_family_layout", { family });
  return layout ? snapLayout(layout) : null;
}

export async function nativeLayoutFromBytes(buffer: ArrayBuffer): Promise<NativeLayout | null> {
  const faces = await nativeLayoutsFromBytes(buffer);
  if (faces?.length) {
    return faces.reduce((best, face) =>
      face.glyphCount > best.glyphCount || (face.glyphCount === best.glyphCount && face.axes.length > best.axes.length)
        ? face
        : best,
    );
  }
  if (!shouldUseIpcLayout(buffer.byteLength)) return null;
  const layout = await invoke<NativeLayout>("parse_font_layout", { bytes: bytesArg(buffer) });
  return layout ? snapLayout(layout) : null;
}

export async function nativeLayoutsFromBytes(buffer: ArrayBuffer): Promise<NativeLayout[] | null> {
  if (!shouldUseIpcLayout(buffer.byteLength)) return null;
  const faces = await invoke<NativeLayout[]>("parse_font_layouts", { bytes: bytesArg(buffer) });
  return faces?.map(snapLayout) ?? null;
}

export async function nativeCmapFromBytes(buffer: ArrayBuffer): Promise<NativeGlyph[] | null> {
  if (!shouldUseIpcCmap(buffer.byteLength)) return null;
  const rows = await invoke<NativeGlyph[]>("parse_font_cmap", { bytes: bytesArg(buffer) });
  return rows?.length ? rows.slice(0, CMAP_GLYPH_CAP) : null;
}

export async function nativeCmapFromPath(path: string): Promise<NativeGlyph[] | null> {
  const clean = path.trim();
  if (!clean) return null;
  const rows = await invoke<NativeGlyph[]>("parse_font_cmap_path", { path: clean });
  return rows?.length ? rows.slice(0, CMAP_GLYPH_CAP) : null;
}

export async function nativeHashBytes(buffer: ArrayBuffer): Promise<string | null> {
  if (buffer.byteLength > 400_000) return null;
  return invoke<string>("hash_bytes", { bytes: bytesArg(buffer) });
}

export async function nativeHashPath(path: string): Promise<string | null> {
  return invoke<string>("hash_font_path", { path });
}

export async function nativeHashFontPaths(paths: string[]): Promise<Record<string, string> | null> {
  const clean = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
  if (!clean.length) return {};
  const pairs = await invoke<[string, string][]>("hash_font_paths", { paths: clean });
  if (!Array.isArray(pairs)) return null;
  const out: Record<string, string> = {};
  for (const [path, digest] of pairs) {
    if (path && digest) out[path] = digest;
  }
  return out;
}

export type NativeIndexFace = {
  path: string;
  fileName: string;
  fileSize: number;
  family: string;
  fullName: string;
  weight: number;
  italic: boolean;
  variable: boolean;
  axes: NativeAxis[];
  metrics?: NativeMetrics;
  checksum: string;
  glyphCount: number;
  otFeatures: string[];
  /** Face in a TTC/OTC (0 for single fonts). */
  faceIndex?: number;
  version?: string;
  foundry?: string;
  designer?: string;
  copyright?: string;
  licenseText?: string;
};

/** Desktop watch/20k: ttf-parser on disk. No File buffers in JS. WOFF2 omitted. */
export async function indexFontPaths(paths: string[]): Promise<NativeIndexFace[]> {
  if (!paths.length) return [];
  const rows = await invoke<NativeIndexFace[]>("index_font_paths", { paths });
  if (!rows?.length) return [];
  return rows.map((row) => ({
    ...row,
    axes: row.axes?.length ? snapAxes(row.axes) : [],
  }));
}

export async function nativeDiffBytes(
  left: Uint8Array,
  right: Uint8Array,
): Promise<{ near: boolean; diffs: number } | null> {
  if (left.byteLength > 8_000_000 || right.byteLength > 8_000_000) return null;
  return invoke<{ near: boolean; diffs: number }>("diff_font_bytes", {
    left: bytesArg(left),
    right: bytesArg(right),
  });
}

export type NativeFamilyPreviewInfo = {
  path: string;
  layout?: NativeLayout | null;
};

const previewInfoCache = new Map<string, NativeFamilyPreviewInfo>();

export async function nativeFamilyPreviewInfo(
  family: string,
  italic = false,
): Promise<NativeFamilyPreviewInfo | null> {
  const key = `${family.trim().toLowerCase()}|${italic ? 1 : 0}`;
  const cached = previewInfoCache.get(key);
  if (cached) return cached;
  const info = await invoke<NativeFamilyPreviewInfo>("read_family_preview_info", {
    family,
    italic,
  });
  if (!info?.path) return null;
  const normalized: NativeFamilyPreviewInfo = {
    path: info.path,
    layout: info.layout ? snapLayout(info.layout) : null,
  };
  previewInfoCache.set(key, normalized);
  return normalized;
}

export type DWriteEngineInfo = {
  engine: string;
  available: boolean;
  activationMode: string;
  systemFontsReadOnly: boolean;
  systemFontCount: number;
  platform: string;
  elevated?: boolean;
};

export type DWriteInspectResult = {
  supported: boolean;
  faceCount: number;
  fileType: string;
  faceType: string;
  isVariable: boolean;
  typographicFamily?: string | null;
  win32Family?: string | null;
  fullName?: string | null;
  weight: number;
  italic: boolean;
  hresultCode?: number | null;
  errorReason?: string | null;
};

export async function getDWriteEngineInfo(): Promise<DWriteEngineInfo | null> {
  return invoke<DWriteEngineInfo>("dwrite_engine_info");
}

export async function inspectFontDWrite(path: string): Promise<DWriteInspectResult | null> {
  return invoke<DWriteInspectResult>("dwrite_inspect_font", { path });
}

export type LeftoverStageFile = {
  path: string;
  fileName: string;
  bytes: number;
  modifiedMs: number;
  family?: string | null;
  reason: string;
};

export type RecycleStageFailure = {
  path: string;
  error: string;
};

export type RecycleLeftoversResult = {
  requested: number;
  recycled: number;
  failed: RecycleStageFailure[];
};

export async function listLeftoverStageFiles(): Promise<LeftoverStageFile[] | null> {
  return invoke<LeftoverStageFile[]>("list_leftover_stage_files");
}

export async function recycleLeftoverStageFiles(
  paths: string[],
): Promise<RecycleLeftoversResult | null> {
  return invoke<RecycleLeftoversResult>("recycle_leftover_stage_files", { paths });
}

export type TempStageCleanupResult = {
  scanned: number;
  deleted: number;
  failed: number;
};

export async function cleanupTempStageFiles(): Promise<TempStageCleanupResult | null> {
  return invoke<TempStageCleanupResult>("cleanup_temp_stage_files");
}

export type ConditionalCatalogResult = {
  unchanged: boolean;
  rows: SnapshotRow[];
  etag: string | null;
  lastModified: string | null;
};

export async function fetchLiveGoogleCatalogConditional(
  force = false,
): Promise<ConditionalCatalogResult | null> {
  return invoke<ConditionalCatalogResult>("fetch_live_google_catalog_conditional", { force });
}

export type GoogleCdnCheckResult = {
  checked: number;
  outdated: number;
  incomplete: number;
  upToDate: number;
  outdatedFamilies: string[];
  incompleteFamilies: string[];
};

export async function checkGoogleCdnUpdates(): Promise<GoogleCdnCheckResult | null> {
  return invoke<GoogleCdnCheckResult>("check_google_cdn_updates");
}

export type GoogleCdnSyncResult = {
  checked: number;
  outdated: number;
  incomplete: number;
  queued: number;
  upToDate: number;
  familiesQueued: string[];
};

export async function syncGoogleCdnUpdates(force = false): Promise<GoogleCdnSyncResult | null> {
  return invoke<GoogleCdnSyncResult>("sync_google_cdn_updates", { force });
}

export type PurgeNonGoogleResult = {
  candidates: string[];
  removed: number;
  failed: number;
  permanent: boolean;
};

export async function purgeNonGoogleFonts(
  keep: string[],
  dryRun = false,
): Promise<PurgeNonGoogleResult | null> {
  return invoke<PurgeNonGoogleResult>("purge_non_google_fonts", { keep, dryRun });
}

export type IndexedFamilyMeta = {
  family: string;
  xHeightRatio?: number;
  contrastRatio?: number;
  widthClass: number;
  isFixedPitch?: boolean;
  glyphCount: number;
  otFeatures: string[];
  axes: NativeAxis[];
  variable: boolean;
  metrics?: NativeMetrics;
};

export async function indexDownloadedMetadata(
  extraPaths?: [string, string][],
): Promise<IndexedFamilyMeta[] | null> {
  const args = extraPaths?.length ? { extraPaths } : undefined;
  const rows = await invoke<IndexedFamilyMeta[]>("index_downloaded_metadata", args);
  if (!Array.isArray(rows)) return null;
  return rows.map((row) => ({
    ...row,
    axes: row.axes?.length ? snapAxes(row.axes) : row.axes,
  }));
}

export async function diffFontPaths(
  pathA: string,
  pathB: string,
): Promise<{ near: boolean; diffs: number } | null> {
  return invoke<{ near: boolean; diffs: number }>("diff_font_paths", { pathA, pathB });
}

export type CacheCleanScope = "minimal" | "standard" | "deep";

export type CacheProviderPreview = {
  id: string;
  label: string;
  fileCount: number;
  bytes: number;
  staleHkcuCount: number;
  runningProcesses: string[];
  blockedByRunningApp: boolean;
  requiresAdmin: boolean;
  samplePaths: string[];
};

export type FontCacheScanResult = {
  scope: CacheCleanScope;
  totalFiles: number;
  totalBytes: number;
  cleanableFiles: number;
  cleanableBytes: number;
  staleHkcuCount: number;
  runningBlockedProviders: string[];
  providers: CacheProviderPreview[];
};

export type FontCacheCleanResult = {
  scope: CacheCleanScope;
  deletedFiles: number;
  freedBytes: number;
  failedFiles: number;
  prunedHkcu: number;
  skippedRunningProviders: string[];
  restartedWindowsFontCache: boolean;
  broadcastSent: boolean;
  cancelled?: boolean;
};

export type FontCacheProgressEvent = {
  phase: "scanning" | "cleaning" | "flushing" | "done" | "cancelled";
  providerId: string;
  providerLabel: string;
  done: number;
  total: number;
  deletedFiles: number;
  failedFiles: number;
  freedBytes: number;
  prunedHkcu: number;
  currentItem: string;
};

export type DiagnosticsSnapshot = {
  activationMode: string;
  hkcuEntryCount: number;
  liveFamilyCount: number;
  liveFaceCount: number;
  gdiObjects: number;
  gdiQuota: number;
  gdiMapsFileCount: number;
  gdiMapsBytes: number;
  protocolCacheEntries: number;
  protocolCacheBytes: number;
  rendererCacheEntries: number;
  rendererCacheBytes: number;
  detectedCacheFiles: number;
  detectedCacheBytes: number;
  cleanableCacheFiles: number;
  cleanableCacheBytes: number;
  blockedCacheFiles: number;
  blockedCacheBytes: number;
  runningBlockedProviders: string[];
  staleHkcuCount: number;
  orphanedStageFiles: number;
  orphanedStageBytes: number;
  fontCacheServiceStatus: string;
  startupTaskStatus: string;
  elevated: boolean;
};

export type FontCacheRestartResponse = {
  restarted: boolean;
  outcome: string;
  message: string;
};

export type ReconcileHkcuResult = {
  synced: number;
  pruned: number;
  hkcuEntryCount: number;
};

export type GoogleIntegrityIssue = {
  family: string;
  reason: string;
  intactFiles: number;
  corruptFiles: number;
  brokenFiles: string[];
};

export type GoogleIntegrityReport = {
  checkedFamilies: number;
  checkedFiles: number;
  healthyFamilies: number;
  issueCount: number;
  issues: GoogleIntegrityIssue[];
};

export async function verifyAllGoogleFiles(): Promise<GoogleIntegrityReport | null> {
  return invoke<GoogleIntegrityReport>("verify_all_google_files");
}

export async function scanFontCaches(
  scope: CacheCleanScope = "standard",
): Promise<FontCacheScanResult | null> {
  return invoke<FontCacheScanResult>("scan_font_caches", { scope });
}

export async function cleanFontCaches(
  scope: CacheCleanScope = "standard",
): Promise<FontCacheCleanResult | null> {
  return invoke<FontCacheCleanResult>("clean_font_caches", { scope });
}

export async function cancelFontCacheClean(): Promise<void> {
  await invoke<void>("cancel_font_cache_clean");
}

export async function restartWindowsFontCache(): Promise<FontCacheRestartResponse | null> {
  return invoke<FontCacheRestartResponse>("restart_windows_font_cache");
}

export async function reconcileHkcuSession(): Promise<ReconcileHkcuResult | null> {
  return invoke<ReconcileHkcuResult>("reconcile_hkcu_session");
}

export async function listenFontCacheProgress(
  onProgress: (ev: FontCacheProgressEvent) => void,
): Promise<() => void> {
  try {
    const core = await import("@tauri-apps/api/core");
    if (typeof core.isTauri === "function" && !core.isTauri()) {
      return () => undefined;
    }
    const { listen } = await import("@tauri-apps/api/event");
    return await listen<FontCacheProgressEvent>("font-cache-progress", (e) => {
      if (e.payload) onProgress(e.payload);
    });
  } catch {
    return () => undefined;
  }
}

export interface WebFontMetadataHit {
  queryFamily: string;
  matchedFamily: string;
  category?: string;
  license?: string;
  licenseName?: string;
  foundry?: string;
  designer?: string;
  tags: string[];
  provider: string;
  verifiedAt: string;
}

export async function lookupWebFontMetadataNative(
  families: string[],
): Promise<WebFontMetadataHit[]> {
  if (!families.length) return [];
  const res = await invoke<WebFontMetadataHit[]>("lookup_web_font_metadata", { families });
  return Array.isArray(res) ? res : [];
}

const TRUSTED_WEB_URLS: Record<string, (enc: string) => string> = {
  fontsinuse: (enc) => `https://fontsinuse.com/search?terms=${enc}`,
  google: (enc) => `https://fonts.google.com/?query=${enc}`,
  fontshare: (enc) => `https://www.fontshare.com/?q=${enc}`,
  adobe: (enc) => `https://fonts.adobe.com/search?query=${enc}`,
  myfonts: (enc) => `https://www.myfonts.com/search?query=${enc}`,
};

export async function openTrustedFontSearch(
  provider: "fontsinuse" | "google" | "fontshare" | "adobe" | "myfonts",
  query: string,
): Promise<void> {
  const clean = query.trim();
  if (!clean) return;
  const nativeUrl = await invoke<string>("open_trusted_web_search", { provider, query: clean });
  if (nativeUrl) return;
  const builder = TRUSTED_WEB_URLS[provider];
  if (builder && typeof window !== "undefined") {
    window.open(builder(encodeURIComponent(clean)), "_blank", "noopener,noreferrer");
  }
}

export async function getDiagnosticsSnapshot(
  scope: CacheCleanScope = "standard",
): Promise<DiagnosticsSnapshot | null> {
  return invoke<DiagnosticsSnapshot>("get_diagnostics_snapshot", { scope });
}
