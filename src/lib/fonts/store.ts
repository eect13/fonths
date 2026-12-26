import { toast } from "sonner";
import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import { createPersistStorage, storageErrorMessage } from "./persist-storage";
import { GOOGLE_FONTS } from "./catalog";
import { notifyIfUnusual } from "./color-font";
import { isKnownGdiSessionIncapable, isSoftGdiTryAddFirst } from "./gdi-incapable";
import { idbDelete, idbPutMany } from "./idb";
import { evictFamilyPreview, loadFont, setActivatedFamilyProvider, unloadLocalFont } from "./loader";
import { inferLocalStyle } from "./style-tags";
import { bindAxesPersist, deleteLiveAxes, setLiveAxis } from "./live-axes";
import {
  filterOutSystemFontCollisions,
  findSystemFontCollision,
  requestSystemFontCollisionChoice,
} from "./system-collision";
import {
  cancelDownloadQueue,
  cancelSingleQueuedFamily,
  clearSessionGdiRefused,
  getDownloadJob,
  getLastRemoveProgressAt,
  removeUploadFromDisk,
  removeUploadsBatchFromDisk,
  saveUploadToDisk,
  syncFontOnSystem,
  syncFontsOnSystem,
  uninstallFontOnSystem,
  unloadFontsSyncOnSystem,
} from "./os-activate";
import { saveLocalFontsMeta, scheduleSaveLocalFontsMeta } from "./persist-local";
import type {
  Collection,
  FontLicense,
  FontMetadataCorrection,
  FontMetrics,
  FontRecord,
  LibraryFacet,
  LibraryScope,
  PreviewSettings,
} from "./types";
import {
  applyWebMetadataHits,
  hasFieldCorrection,
  hasVisibleCorrection,
  lookupAllLocalMetadata as computeBatchMetadataLookup,
  lookupFontMetadata,
} from "./metadata-lookup";
import { DEFAULT_PREVIEW, isFacetScope } from "./types";
import { refineLicense, coerceLicense } from "./license";
import { fontMime } from "./fs-drop";
import { coerceDesktopPrefs, DEFAULT_DESKTOP_PREFS, type DesktopPrefs } from "@/lib/desktop/prefs";
import { isDesktopShellSync } from "@/lib/desktop/open-fonts";
import { mergeMetrics, setDiskFamilyProvider, setSettledFamilyProvider } from "./metrics";
import { computeLocalCutSlot, localSlotsCollide } from "./cut-slot";
import { fontMetricsFromLayout, lookupWebFontMetadataNative, type IndexedFamilyMeta } from "./native-parse";
import { snapAxes } from "./axes";
import {
  familyDuplicateHideIds,
  findDuplicates,
  hideIdsFromDuplicateGroups,
  pickKeepFont,
} from "./store/duplicate-engine";
import {
  collectFolderFontIds,
  collectFolderTreeIds,
  collectionIsWatched,
  folderDeleteImpact,
  folderFontStats,
  folderStatsWithAutoHide,
  folderTree,
  wouldCreateCycle,
} from "./store/folder-helpers";
import {
  allFonts,
  filterLibrary,
  findFont,
  matchesQuery,
  poolForScope,
  setSystemFontProvider,
  sortLibrary,
  tagsFor,
} from "./store/library-query";

export {
  allFonts,
  collectionIsWatched,
  collectFolderFontIds,
  collectFolderTreeIds,
  familyDuplicateHideIds,
  filterLibrary,
  findDuplicates,
  findFont,
  folderDeleteImpact,
  folderFontStats,
  folderStatsWithAutoHide,
  folderTree,
  hideIdsFromDuplicateGroups,
  matchesQuery,
  pickKeepFont,
  poolForScope,
  sortLibrary,
  tagsFor,
};

const STORAGE_KEY = "font-manager:v1";
/** Persist version. v1 key kept so existing libraries don't vanish. v3 adds facet. */

/** False until rehydrate finishes. Earlier writes saved the empty defaults over the library. */
let persistReady = false;
/** Set when the saved library failed to load: writes stay off for the session. */
let persistBlocked = false;

/** Saved library failed to load — never let this session's defaults overwrite it. */
export function blockPersistWrites() {
  persistBlocked = true;
  persistReady = false;
}

function persistStorage(): StateStorage {
  return createPersistStorage({
    storage: () => (typeof localStorage === "undefined" ? null : localStorage),
    canWrite: () => persistReady,
    onWriteError: (err) => {
      console.error("[font-manager] localStorage write failed", err);
      const { title, description } = storageErrorMessage(err);
      toast.error(title, { id: "persist-write-error", description, duration: 12_000 });
    },
  });
}

export interface FontSet {
  id: string;
  name: string;
  families: string[];
  updatedAt: number;
}

interface PersistedSlice {
  favorites: string[];
  activated: string[];
  pendingActivate: string[];
  /** Deactivate queued — stay Live in chrome until unload confirms (symmetric with pendingActivate). */
  pendingDeactivate: string[];
  collections: Collection[];
  fontSets: FontSet[];
  customTags: Record<string, string[]>;
  localFonts: FontRecord[];
  preview: PreviewSettings;
  scope: LibraryScope;
  facet: LibraryFacet;
  query: string;
  selectedId: string | null;
  inspectorOpen: boolean;
  previewAxes: Record<string, Record<string, number>>;
  autoHideDuplicates: boolean;
  ignoredWatchedPaths: string[];
  recentIds: string[];
  featurePrefs: Record<string, Record<string, boolean>>;
  desktopPrefs: DesktopPrefs;
  metadataCorrections: Record<string, FontMetadataCorrection>;
  useCorrectedMetadata: boolean;
  onlyCorrectedMetadata: boolean;
}

export interface UploadJobState {
  active: boolean;
  paused: boolean;
  cancelled: boolean;
  done: number;
  total: number;
  added: number;
  skipped: number;
  failed: number;
  current: string;
}

const DEFAULT_UPLOAD_JOB: UploadJobState = {
  active: false,
  paused: false,
  cancelled: false,
  done: 0,
  total: 0,
  added: 0,
  skipped: 0,
  failed: 0,
  current: "",
};

interface FontState extends PersistedSlice {
  hydrated: boolean;
  googleFonts: FontRecord[];
  catalogLive: boolean;
  scope: LibraryScope;
  facet: LibraryFacet;
  query: string;
  selectedId: string | null;
  inspectorOpen: boolean;
  uploadBusy: boolean;
  uploadJob: UploadJobState;
  diskFamilies: string[];
  diskFamilySet: Set<string>;
  /** Known GDI-incapable on disk (Add=0) — calm Settled, never Activated. */
  settledFamilies: string[];
  settledFamilySet: Set<string>;
  /** Families that genuinely settled via Add=0 during this app session (preserved across disk honesty scans). */
  sessionSettledFamilies: string[];
  sessionSettledSet: Set<string>;
  systemFonts: FontRecord[];
  systemBusy: boolean;
  activatedSet: Set<string>;
  pendingActivate: string[];
  pendingSet: Set<string>;
  pendingDeactivate: string[];
  pendingDeactivateSet: Set<string>;
  /** Pending-off exceeded N seconds (Word-locked) — Live stays; UI shows retry. */
  unloadStuckIds: string[];
  unloadStuckSet: Set<string>;
  setHydrated: (value: boolean) => void;
  setGoogleFonts: (fonts: FontRecord[]) => void;
  patchFontAxes: (id: string, axes: { tag: string; name: string; min: number; max: number; def: number }[]) => void;
  patchFontMetrics: (id: string, metrics: FontMetrics) => void;
  patchLocalChecksums: (updates: Record<string, string>) => void;
  applyBulkMetadataIndex: (entries: IndexedFamilyMeta[]) => void;
  setCatalogLive: (value: boolean) => void;
  setScope: (scope: LibraryScope) => void;
  setFacet: (facet: LibraryFacet) => void;
  setQuery: (query: string) => void;
  setPreview: (patch: Partial<PreviewSettings>) => void;
  toggleFavorite: (id: string) => void;
  toggleActivated: (id: string, opts?: { bypassSystemGuard?: boolean }) => void;
  setActivatedMany: (ids: string[], on: boolean) => void;
  toggleActivateSet: (ids: string[]) => boolean;
  swapActivateFont: (id: string, opts?: { bypassSystemGuard?: boolean }) => void;
  markLiveActivated: (ids: string[]) => void;
  queuePendingActivate: (ids: string[]) => void;
  clearPendingActivate: (ids?: string[]) => void;
  queuePendingDeactivate: (ids: string[]) => void;
  clearPendingDeactivate: (ids?: string[]) => void;
  /** Unload confirmed — drop Live + pending-off for these ids. */
  confirmDeactivated: (ids: string[]) => void;
  pruneActivatedToFamilies: (families: string[]) => number;
  restoreActivation: (liveIds: string[], pendingIds: string[]) => void;
  selectFont: (id: string | null) => void;
  setInspectorOpen: (open: boolean) => void;
  setFeaturePref: (fontId: string, tag: string, on: boolean) => void;
  setDesktopPrefs: (patch: Partial<DesktopPrefs>) => void;
  saveFontSet: (name: string, families?: string[]) => string;
  deleteFontSet: (id: string) => void;
  setPreviewAxis: (id: string, tag: string, value: number) => void;
  setDiskFamilies: (names: string[]) => void;
  addDiskFamilies: (names: string[]) => void;
  /** P0: variable badge/facet = on-disk *-variable-* only; clear axes without VF. */
  applyDiskStatusHonesty: (rows: { name: string; has_variable?: boolean; hasVariable?: boolean; settled?: boolean; corrupt?: number; incomplete?: boolean }[]) => void;
  diskHealth: { corrupt: number; incomplete: number };
  offlineWatchIds: string[];
  setWatchFolderOffline: (id: string, offline: boolean) => void;
  setSettledFamilies: (names: string[]) => void;
  addSettledFamilies: (names: string[]) => void;
  recordSessionSettled: (names: string[]) => void;
  removeSettledFamilies: (names: string[]) => void;
  setSystemFonts: (fonts: FontRecord[]) => void;
  setSystemBusy: (value: boolean) => void;
  autoHideDuplicates: boolean;
  duplicateHideIds: string[];
  setAutoHideDuplicates: (on: boolean) => void;
  addCollection: (name: string, parentId?: string | null) => string;
  setCollectionWatch: (id: string, watchPath: string | undefined, autoActivate?: boolean) => void;
  setCollectionAutoActivate: (id: string, autoActivate: boolean) => void;
  setCollectionImportFilter: (
    id: string,
    importFilter: import("./import-options").SavedImportRule | undefined,
  ) => void;
  renameCollection: (id: string, name: string) => void;
  deleteCollection: (
    id: string,
    opts?: { deleteFromDisk?: boolean },
  ) => { folders: number; fonts: number };
  moveCollection: (id: string, parentId: string | null) => void;
  toggleInCollection: (collectionId: string, fontId: string) => void;
  addToCollection: (collectionId: string, fontId: string) => void;
  setLicense: (id: string, license: FontLicense) => void;
  setUseCorrectedMetadata: (on: boolean) => void;
  setOnlyCorrectedMetadata: (on: boolean) => void;
  setMetadataCorrection: (fontId: string, patch: Partial<FontMetadataCorrection> | null) => void;
  lookupFontMetadataOne: (fontId: string) => { changed: boolean; reason?: string; untrustedSource?: string };
  lookupLocalMetadataForIds: (ids?: readonly string[]) => { scanned: number; corrected: number; untrusted: number };
  lookupAllLocalMetadata: () => { scanned: number; corrected: number; untrusted: number };
  lookupWebMetadataForIds: (ids?: readonly string[]) => Promise<{ checked: number; corrected: number }>;
  applyMetadataCorrectionsBatch: (entries: Record<string, FontMetadataCorrection>) => number;
  resetMetadataCorrections: (ids?: readonly string[]) => number;
  clearMetadataCorrection: (fontId: string) => void;
  clearAllMetadataCorrections: () => void;
  addTag: (fontId: string, tag: string) => void;
  removeTag: (fontId: string, tag: string) => void;
  importFiles: (
    files: File[],
    opts?: {
      collectionName?: string;
      collectionId?: string;
      originPaths?: string[];
      autoActivate?: boolean;
    },
  ) => Promise<{ added: number; duplicates: number; failed: number; collectionId?: string; newIds?: string[] }>;
  importOriginPaths: (
    paths: string[],
    opts?: { collectionName?: string; collectionId?: string; focusCollection?: boolean },
  ) => Promise<{
    added: number;
    duplicates: number;
    failed: number;
    cancelled?: boolean;
    processedPaths?: string[];
    failedPaths?: string[];
    collectionId?: string;
    newIds?: string[];
  }>;
  removeLocalFont: (id: string) => Promise<void>;
  removeLocalFontsBatch: (ids: string[], opts?: { deleteFromDisk?: boolean }) => Promise<number>;
  ignoreWatchedFont: (id: string) => Promise<void>;
  ignoreWatchedFontsBatch: (ids: string[]) => Promise<number>;
  restoreIgnoredWatchedPaths: () => void;
  clearLocalFonts: () => Promise<number>;
  resetLibrary: () => Promise<number>;
  pauseUpload: () => void;
  resumeUpload: () => void;
  cancelUpload: () => void;
}

function uid(prefix: string) {
  return `${prefix}-${crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`;
}

function omitKeys<T>(rec: Record<string, T>, drop: Set<string>): Record<string, T> {
  let changed = false;
  for (const k of drop) {
    if (k in rec) {
      changed = true;
      break;
    }
  }
  if (!changed) return rec;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (!drop.has(k)) out[k] = v;
  }
  return out;
}

/** Delete IDB blobs and unload local FontFaces in small chunks so large wipes never lock the UI. */
async function cleanupLocalFacesChunked(fonts: FontRecord[], keepFamilies?: Set<string>) {
  const CHUNK = 48;
  const evicted = new Set<string>();
  for (const font of fonts) {
    const key = font.family.toLowerCase();
    if (!evicted.has(key) && !keepFamilies?.has(key)) {
      evicted.add(key);
      evictFamilyPreview(font.family);
    }
  }
  for (let i = 0; i < fonts.length; i += CHUNK) {
    const slice = fonts.slice(i, i + CHUNK);
    await Promise.all(
      slice.map(async (f) => {
        await unloadLocalFont(f.id).catch(() => undefined);
        await idbDelete(f.id).catch(() => undefined);
      }),
    );
    if (i + CHUNK < fonts.length) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
}

function folderPathForOrigin(originPath: string, collectionName?: string): string[] {
  const parts = originPath.replace(/\\/g, "/").split("/").filter(Boolean);
  parts.pop();
  const name = collectionName?.trim();
  if (!name) return parts.slice(-2);
  const hit = parts.findIndex((p) => p.toLowerCase() === name.toLowerCase());
  if (hit >= 0) return parts.slice(hit);
  return [name];
}

function folderPathForFile(file: File, fallbackRoot?: string): string[] {
  const rel = (file.webkitRelativePath || "").replace(/\\/g, "/");
  const parts = rel.split("/").filter(Boolean);
  if (parts.length > 1) return parts.slice(0, -1);
  const root = fallbackRoot?.trim();
  return root ? [root] : [];
}

function ensureFolderPath(
  collections: Collection[],
  parentId: string | null,
  names: string[],
): { collections: Collection[]; leafId: string | null } {
  let pid: string | null = parentId;
  let leaf: string | null = parentId;
  let next = collections;
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const hit = next.find((c) => c.name === name && (c.parentId ?? null) === pid);
    if (hit) {
      leaf = hit.id;
      pid = hit.id;
      continue;
    }
    const id = uid("c");
    next = [
      ...next,
      { id, name, fontIds: [], createdAt: Date.now(), parentId: pid },
    ];
    leaf = id;
    pid = id;
  }
  return { collections: next, leafId: leaf };
}

const BUILTIN_FOLDER_IDS = new Set(["c-editorial", "c-geometric", "c-humanist", "c-code"]);

/** Drop catalog-seed folders (those sorts live under Tags). Keep user folders. */
function withoutBuiltinFolders(list: Collection[] | undefined): Collection[] {
  if (!list?.length) return [];
  return list
    .filter((c) => !BUILTIN_FOLDER_IDS.has(c.id))
    .map((c) => ({
      ...c,
      parentId: c.parentId && BUILTIN_FOLDER_IDS.has(c.parentId) ? null : (c.parentId ?? null),
    }));
}

const DEFAULT_ACTIVATED: string[] = [];

const LEGACY_SEED_ACTIVATED = new Set(["g:Inter", "g:Playfair Display", "g:JetBrains Mono"]);

function withActivated(activated: string[]) {
  return { activated, activatedSet: new Set(activated) };
}

function withPending(pendingActivate: string[]) {
  return { pendingActivate, pendingSet: new Set(pendingActivate) };
}

function withPendingDeactivate(pendingDeactivate: string[]) {
  return { pendingDeactivate, pendingDeactivateSet: new Set(pendingDeactivate) };
}

function withUnloadStuck(unloadStuckIds: string[]) {
  return { unloadStuckIds, unloadStuckSet: new Set(unloadStuckIds) };
}

/** Pending-off honesty timeout (Word may lock Remove). Keep Live; never fake Off. */
const PENDING_OFF_TIMEOUT_MS = 8_000;
const pendingOffTimers = new Map<string, number>();

function armPendingOffTimeout(ids: string[], get: () => any, set: (fn: any) => void) {
  for (const id of ids) {
    const prev = pendingOffTimers.get(id);
    if (prev) window.clearTimeout(prev);
    const handle = window.setTimeout(() => {
      pendingOffTimers.delete(id);
      const s = get();
      if (!s.pendingDeactivateSet.has(id)) return;
      const activeJob = getDownloadJob();
      const removeProgressRecent = Date.now() - getLastRemoveProgressAt() < PENDING_OFF_TIMEOUT_MS;
      if (
        activeJob.running &&
        !activeJob.paused &&
        (activeJob.mode === "remove" || activeJob.owner === "remove") &&
        removeProgressRecent
      ) {
        armPendingOffTimeout([id], get, set);
        return;
      }
      // Still pending-off — surface stuck; keep Live honest.
      set((st: any) => ({
        ...withUnloadStuck(Array.from(new Set([...st.unloadStuckIds, id]))),
      }));
      toast.message("Still unloading", {
        id: `unload-stuck-${id}`,
        description:
          "Windows has not confirmed Remove yet (Word/Adobe may be locking the face). Live stays on — retry Deactivate when the app releases the font.",
        duration: 12_000,
      });
    }, PENDING_OFF_TIMEOUT_MS);
    pendingOffTimers.set(id, handle);
  }
}

function clearPendingOffTimeout(ids: string[]) {
  for (const id of ids) {
    const prev = pendingOffTimers.get(id);
    if (prev) window.clearTimeout(prev);
    pendingOffTimers.delete(id);
  }
}


function withDisk(names: string[]) {
  const diskFamilies: string[] = [];
  const diskFamilySet = new Set<string>();
  for (const raw of names) {
    const t = raw.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (diskFamilySet.has(key)) continue;
    diskFamilySet.add(key);
    diskFamilies.push(t);
  }
  return { diskFamilies, diskFamilySet };
}

setDiskFamilyProvider(() => useFontStore.getState().diskFamilySet);
setSettledFamilyProvider(() => {
  const s = useFontStore.getState();
  const visible = visibleSettledFamilies(s.settledFamilies, s.diskFamilySet, s.sessionSettledSet);
  return new Set(visible.map((n) => n.trim().toLowerCase()));
});

function withSettled(names: string[]) {
  const settledFamilies: string[] = [];
  const settledFamilySet = new Set<string>();
  for (const raw of names) {
    const t = raw.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (settledFamilySet.has(key)) continue;
    settledFamilySet.add(key);
    settledFamilies.push(t);
  }
  return { settledFamilies, settledFamilySet };
}

function withSessionSettled(names: string[]) {
  const sessionSettledFamilies: string[] = [];
  const sessionSettledSet = new Set<string>();
  for (const raw of names) {
    const t = raw.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (sessionSettledSet.has(key)) continue;
    sessionSettledSet.add(key);
    sessionSettledFamilies.push(t);
  }
  return { sessionSettledFamilies, sessionSettledSet };
}

/**
 * Visible/countable Settled families across Sidebar and Toasts:
 * re-exported from settled-visibility.ts so pure Node test runners can import it cleanly.
 */
import { visibleSettledFamilies } from "./settled-visibility";
export { visibleSettledFamilies };

function stripLegacySeedActivation(activated: string[] | undefined, localCount: number): string[] {
  const list = activated ?? [];
  if (localCount > 0) return list;
  if (!list.length) return list;
  if (list.every((id) => LEGACY_SEED_ACTIVATED.has(id))) return [];
  return list;
}


function familyKey(name: string) {
  return name.trim().toLowerCase();
}

function indexByFamily(fonts: FontRecord[]): Map<string, FontRecord[]> {
  const map = new Map<string, FontRecord[]>();
  for (const font of fonts) {
    const key = familyKey(font.family);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(font);
    else map.set(key, [font]);
  }
  return map;
}

export function localCutSlot(font: FontRecord): string {
  return computeLocalCutSlot(font);
}

/** Competing card IDs in the same family slot: Google↔Local always compete, while distinct static cuts (e.g. 400 vs 700 vs Narrow vs Book vs Italic) of one local family are siblings, not rivals. */
function areRivalFonts(a: FontRecord, b: FontRecord): boolean {
  return localSlotsCollide(a, b);
}

function liveRivalFonts(
  font: FontRecord,
  localFonts: FontRecord[],
  googleFonts: FontRecord[],
  activated: Set<string>,
  pending: Set<string>,
): FontRecord[] {
  const key = familyKey(font.family);
  if (!key) return [];
  // Any other card id competing for the same family slot (Google ↔ Fontsource ↔ local cut).
  // Never allow dual Live badges for one family name/slot.
  const out: FontRecord[] = [];
  for (const other of [...localFonts, ...googleFonts]) {
    if (!areRivalFonts(font, other)) continue;
    if (activated.has(other.id) || pending.has(other.id)) out.push(other);
  }
  return out;
}

/** True when this family slot is already Live or pending under any competing card id. */
function familyAlreadyLiveOrPending(
  font: FontRecord,
  localFonts: FontRecord[],
  googleFonts: FontRecord[],
  live: Set<string>,
  pending: Set<string>,
): boolean {
  if (live.has(font.id) || pending.has(font.id)) return true;
  return liveRivalFonts(font, localFonts, googleFonts, live, pending).length > 0;
}

/**
 * Catalog wins in a mixed batch (CSS / badge preference).
 * 1.0.204: never return GDI evict — exclusive Activate must not Remove→Add thrash.
 * If the family slot is already Live/pending from any competing source, skip (Activate = no-op).
 * Distinct static weight/style cuts of a local/watched family all activate together cleanly.
 */
function pickExclusiveActivate(
  incoming: FontRecord[],
  localFonts: FontRecord[],
  googleFonts: FontRecord[],
  live: Set<string>,
  pending: Set<string>,
): { chosen: FontRecord[]; evict: FontRecord[] } {
  const catalogIn: FontRecord[] = [];
  const catalogFam = new Set<string>();
  const localIn: FontRecord[] = [];
  for (const font of incoming) {
    // Already Live/pending under this id or a competing rival → no-op (no Remove+Add).
    if (familyAlreadyLiveOrPending(font, localFonts, googleFonts, live, pending)) continue;
    if (font.source === "google") {
      catalogIn.push(font);
      catalogFam.add(familyKey(font.family));
    } else {
      localIn.push(font);
    }
  }
  const catalogIdx = indexByFamily(googleFonts);
  const chosenLocal: FontRecord[] = [];
  const seenLocalCuts = new Set<string>();
  for (const font of localIn) {
    const key = familyKey(font.family);
    if (!key || catalogFam.has(key)) continue;
    const slot = localCutSlot(font);
    const cutKey = `${key}::${slot}`;
    const familyVfAllKey = `${key}::vf:all`;
    if (seenLocalCuts.has(cutKey) || seenLocalCuts.has(familyVfAllKey)) continue;
    const catalogHit = catalogIdx.get(key);
    if (catalogHit?.some((f) => live.has(f.id) || pending.has(f.id))) continue;
    seenLocalCuts.add(cutKey);
    chosenLocal.push(font);
  }
  // Exclusive CSS/badge can stay catalog-preferred; GDI never Remove→Add for rivals.
  return { chosen: [...catalogIn, ...chosenLocal], evict: [] };
}

/** Soft Settled Power → Retry Add at most once per process (1.0.206e/f). */
const softSettledRetryTried = new Set<string>();

/** True after soft Settled Power Retry was used this process (tooltip honesty). */
export function softSettledRetryAlreadyTried(family: string): boolean {
  return softSettledRetryTried.has(family.trim().toLowerCase());
}

/** Temporary snapshot of activated IDs while startup boot-restore is in flight so localStorage isn't wiped mid-restore. */
let bootRestoringIds: string[] | null = null;
export function setBootRestoringIds(ids: string[] | null) {
  bootRestoringIds = ids ? Array.from(new Set(ids)) : null;
}
export function isBootRestoringId(id: string): boolean {
  return Boolean(bootRestoringIds?.includes(id));
}

async function waitWhileUploadPaused(get: () => FontState): Promise<boolean> {
  while (get().uploadJob.paused && !get().uploadJob.cancelled) {
    await new Promise((r) => setTimeout(r, 80));
  }
  return get().uploadJob.cancelled;
}

export const useFontStore = create<FontState>()(
  persist(
    (set, get) => ({
      hydrated: false,
      googleFonts: GOOGLE_FONTS.slice(),
      catalogLive: false,
      favorites: [],
      ...withActivated(DEFAULT_ACTIVATED.slice()),
      ...withPending([]),
      ...withPendingDeactivate([]),
      ...withUnloadStuck([]),
      collections: [],
      fontSets: [],
      customTags: {},
      localFonts: [],
      preview: DEFAULT_PREVIEW,
      scope: "all",
      facet: "",
      query: "",
      selectedId: null,
      inspectorOpen: false,
      uploadBusy: false,
      uploadJob: { ...DEFAULT_UPLOAD_JOB },
      pauseUpload: () => {
        set((s) => (s.uploadJob.active ? { uploadJob: { ...s.uploadJob, paused: true } } : s));
        void import("./os-activate").then((m) => m.setUploadQueuePaused(true));
      },
      resumeUpload: () => {
        set((s) => (s.uploadJob.active ? { uploadJob: { ...s.uploadJob, paused: false } } : s));
        void import("./os-activate").then((m) => m.setUploadQueuePaused(false));
      },
      cancelUpload: () => {
        set((s) =>
          s.uploadJob.active ? { uploadJob: { ...s.uploadJob, cancelled: true, paused: false } } : s,
        );
        void import("./os-activate").then((m) => m.cancelUploadDiskQueue());
      },
      previewAxes: {},
      ...withDisk([]),
      ...withSettled([]),
      ...withSessionSettled([]),
      systemFonts: [],
      systemBusy: false,
      diskHealth: { corrupt: 0, incomplete: 0 },
      offlineWatchIds: [],
      autoHideDuplicates: false,
      duplicateHideIds: [],
      ignoredWatchedPaths: [],
      recentIds: [],
      featurePrefs: {},
      desktopPrefs: { ...DEFAULT_DESKTOP_PREFS },
      metadataCorrections: {},
      useCorrectedMetadata: true,
      onlyCorrectedMetadata: false,
      setHydrated: (value) => {
        // Flip before set() so the hydrated write itself persists.
        if (value && !persistBlocked) persistReady = true;
        set({ hydrated: value });
      },
      setGoogleFonts: (fonts) =>
        set((s) => {
          const prevById = new Map(s.googleFonts.map((f) => [f.id, f] as const));
          const googleFonts = fonts.map((font) => {
            const prev = prevById.get(font.id);
            if (!prev) return font;
            return {
              ...font,
              ...(prev.licenseUserSet
                ? { license: prev.license, licenseName: prev.licenseName, licenseUserSet: true as const }
                : {}),
              // Keep disk-VF & parsed metadata (metrics, otFeatures, glyphCount) across catalog refreshes.
              ...(prev.metrics && !font.metrics ? { metrics: prev.metrics } : {}),
              ...(prev.otFeatures?.length && !font.otFeatures?.length ? { otFeatures: prev.otFeatures } : {}),
              ...(prev.glyphCount && !font.glyphCount ? { glyphCount: prev.glyphCount } : {}),
              ...(prev.variable
                ? {
                    variable: true as const,
                    ...(prev.axes?.length ? { axes: prev.axes } : {}),
                  }
                : {}),
            };
          });
          const ids = new Set(googleFonts.map((f) => f.id));
          for (const f of s.localFonts) ids.add(f.id);
          const activated = s.activated.filter(
            (id) => ids.has(id) || id.startsWith("g:") || id.startsWith("l-"),
          );
          return { googleFonts, ...withActivated(activated) };
        }),
      patchFontAxes: (id, axes) =>
        set((s) => {
          // Real fvar from a loaded VF file → Variable. Empty axes must not keep a catalog lie.
          const patch = (font: FontRecord) =>
            font.id !== id
              ? font
              : {
                  ...font,
                  axes: axes.length ? snapAxes(axes) : undefined,
                  variable: axes.length > 0,
                };
          const gi = s.googleFonts.findIndex((f) => f.id === id);
          if (gi >= 0) {
            const googleFonts = s.googleFonts.slice();
            googleFonts[gi] = patch(googleFonts[gi]!);
            return { googleFonts };
          }
          const li = s.localFonts.findIndex((f) => f.id === id);
          if (li >= 0) {
            const localFonts = s.localFonts.slice();
            localFonts[li] = patch(localFonts[li]!);
            return { localFonts };
          }
          const si = s.systemFonts.findIndex((f) => f.id === id);
          if (si < 0) return s;
          const systemFonts = s.systemFonts.slice();
          systemFonts[si] = patch(systemFonts[si]!);
          return { systemFonts };
        }),
      patchFontMetrics: (id, metrics) =>
        set((s) => {
          const patch = (font: FontRecord) =>
            font.id !== id ? font : { ...font, metrics: mergeMetrics(font.metrics, metrics) };
          const gi = s.googleFonts.findIndex((f) => f.id === id);
          if (gi >= 0) {
            const googleFonts = s.googleFonts.slice();
            googleFonts[gi] = patch(googleFonts[gi]!);
            return { googleFonts };
          }
          const li = s.localFonts.findIndex((f) => f.id === id);
          if (li >= 0) {
            const localFonts = s.localFonts.slice();
            localFonts[li] = patch(localFonts[li]!);
            return { localFonts };
          }
          const si = s.systemFonts.findIndex((f) => f.id === id);
          if (si < 0) return s;
          const systemFonts = s.systemFonts.slice();
          systemFonts[si] = patch(systemFonts[si]!);
          return { systemFonts };
        }),
      patchLocalChecksums: (updates) =>
        set((s) => {
          let changed = false;
          const localFonts = s.localFonts.map((f) => {
            const digest = updates[f.id];
            if (!digest || f.checksum === digest) return f;
            changed = true;
            return { ...f, checksum: digest };
          });
          return changed ? { localFonts } : s;
        }),
      applyBulkMetadataIndex: (entries) =>
        set((s) => {
          if (!entries.length) return s;
          const byFamily = new Map<string, IndexedFamilyMeta>();
          for (const entry of entries) {
            const key = entry.family.trim().toLowerCase();
            if (key) byFamily.set(key, entry);
          }
          if (!byFamily.size) return s;

          let anyChanged = false;
          const applyList = (list: FontRecord[]): { next: FontRecord[]; changed: boolean } => {
            let listChanged = false;
            const next = list.map((font) => {
              const meta = byFamily.get(font.family.trim().toLowerCase());
              if (!meta) return font;

              const rawMetrics = meta.metrics
                ? fontMetricsFromLayout({
                    axes: meta.axes,
                    otFeatures: meta.otFeatures,
                    variable: meta.variable,
                    glyphCount: meta.glyphCount,
                    metrics: meta.metrics,
                  })
                : undefined;
              const enrichedMetrics: FontMetrics | undefined =
                rawMetrics ||
                meta.xHeightRatio !== undefined ||
                meta.contrastRatio !== undefined ||
                meta.isFixedPitch !== undefined
                  ? {
                      upem: rawMetrics?.upem ?? font.metrics?.upem ?? 1000,
                      weightClass: rawMetrics?.weightClass ?? font.metrics?.weightClass ?? 400,
                      widthClass: rawMetrics?.widthClass ?? meta.widthClass ?? font.metrics?.widthClass ?? 5,
                      ...rawMetrics,
                      ...(meta.xHeightRatio !== undefined && rawMetrics?.xh === undefined
                        ? { xh: meta.xHeightRatio }
                        : {}),
                      ...(meta.contrastRatio !== undefined && rawMetrics?.contrast === undefined
                        ? { contrast: meta.contrastRatio }
                        : {}),
                      ...(meta.isFixedPitch !== undefined && rawMetrics?.isFixedPitch === undefined
                        ? { isFixedPitch: meta.isFixedPitch }
                        : {}),
                    }
                  : undefined;

              const mergedMetrics = enrichedMetrics ? mergeMetrics(font.metrics, enrichedMetrics) : font.metrics;
              const needOt = meta.otFeatures.length > 0 && !font.otFeatures?.length;
              const needGlyphs = meta.glyphCount > 0 && !font.glyphCount;
              const needAxes = meta.axes.length > 0 && (!font.axes?.length || !font.variable);
              const needMetrics = Boolean(enrichedMetrics && mergedMetrics !== font.metrics);
              if (!needOt && !needGlyphs && !needAxes && !needMetrics) return font;

              listChanged = true;
              anyChanged = true;
              return {
                ...font,
                ...(needMetrics && mergedMetrics ? { metrics: mergedMetrics } : {}),
                ...(needOt ? { otFeatures: meta.otFeatures } : {}),
                ...(needGlyphs ? { glyphCount: meta.glyphCount } : {}),
                ...(needAxes ? { axes: snapAxes(meta.axes), variable: true } : {}),
              };
            });
            return { next: listChanged ? next : list, changed: listChanged };
          };

          const gRes = applyList(s.googleFonts);
          const lRes = applyList(s.localFonts);
          if (!anyChanged) return s;
          return {
            ...(gRes.changed ? { googleFonts: gRes.next } : {}),
            ...(lRes.changed ? { localFonts: lRes.next } : {}),
          };
        }),
      setCatalogLive: (value) => set({ catalogLive: value }),
      setScope: (scope) => {
        if (isFacetScope(scope)) {
          set((s) => ({
            scope: isFacetScope(s.scope) ? "all" : s.scope,
            facet: s.facet === scope ? "" : scope,
          }));
          return;
        }
        set((s) => ({ scope, facet: s.scope === scope ? s.facet : "" }));
      },
      setFacet: (facet) =>
        set((s) => ({ facet: s.facet === facet ? "" : facet })),
      setQuery: (query) => set({ query }),
      setPreview: (patch) =>
        set((s) => ({ preview: { ...s.preview, ...patch } })),
      toggleFavorite: (id) =>
        set((s) => ({
          favorites: s.favorites.includes(id)
            ? s.favorites.filter((x) => x !== id)
            : [...s.favorites, id],
        })),
      setWatchFolderOffline: (id, offline) =>
        set((s) => {
          const exists = s.offlineWatchIds.includes(id);
          if (offline && !exists) return { offlineWatchIds: [...s.offlineWatchIds, id] };
          if (!offline && exists) {
            return { offlineWatchIds: s.offlineWatchIds.filter((x) => x !== id) };
          }
          return s;
        }),
      toggleActivated: (id, opts) => {
        const live = get().activatedSet.has(id);
        const pending = get().pendingSet.has(id);
        const pendingOff = get().pendingDeactivateSet.has(id);
        const font = findFont(id, get().localFonts, get().googleFonts);
        if (font?.source === "system") {
          return;
        }
        if (pendingOff) {
          return;
        }
        if (pending && !live) {
          set((s) => ({ ...withPending(s.pendingActivate.filter((x) => x !== id)) }));
          if (font) void cancelSingleQueuedFamily(font.family);
          return;
        }
        // Settled Power: hard Gidugu = no-op; soft emoji = explicit Retry Add (one try/process).
        if (font && !live) {
          const famKey = font.family.trim().toLowerCase();
          if (get().settledFamilySet.has(famKey)) {
            if (isKnownGdiSessionIncapable(font.family)) {
              return; // hard Settled → no-op
            }
            if (isSoftGdiTryAddFirst(font.family)) {
              if (softSettledRetryTried.has(famKey)) {
                return; // one Retry Add per process
              }
              softSettledRetryTried.add(famKey);
              // 1.0.206g: set pending + drop Settled *synchronously* so a double-click
              // hits the pending gate and cannot bypass the soft one-try Retry path
              // while await clearSessionGdiRefused races (Skye P2).
              set((s) => ({
                ...withPending([...s.pendingActivate, id]),
                ...withSettled(s.settledFamilies.filter((n) => n.trim().toLowerCase() !== famKey)),
                ...withSessionSettled(
                  s.sessionSettledFamilies.filter((n) => n.trim().toLowerCase() !== famKey),
                ),
              }));
              // 1.0.206f: clear Rust session_gdi_refused BEFORE Activate so soft
              // early-skip does not return AddReturnedZero without Add (Skye P1 HOLD).
              void (async () => {
                await clearSessionGdiRefused(font.family);
                const st = get();
                // Abort if user toggled off / became Live / pending cleared while waiting.
                if (st.activatedSet.has(id) || st.pendingDeactivateSet.has(id) || !st.pendingSet.has(id)) {
                  return;
                }
                notifyIfUnusual(font, "activate");
                void syncFontOnSystem(font, true);
              })();
              return;
            } else {
              return;
            }
          }
        }
        if (live) {
          // Symmetric pending-off: keep Live until unload confirms.
          set((s) => ({
            ...withPendingDeactivate(Array.from(new Set([...s.pendingDeactivate, id]))),
            ...withPending(s.pendingActivate.filter((x) => x !== id)),
            ...withUnloadStuck(s.unloadStuckIds.filter((x) => x !== id)),
          }));
          armPendingOffTimeout([id], get, set);
          if (font) void syncFontOnSystem(font, false);
          return;
        }
        if (font) {
          // Family slot already Live/pending from a competing source → offer 1-click swap instead of silent no-op.
          const rivals = liveRivalFonts(
            font,
            get().localFonts,
            get().googleFonts,
            get().activatedSet,
            get().pendingSet,
          );
          if (rivals.length > 0) {
            const rivalLabel = rivals
              .map((r) => r.fullName || r.family)
              .slice(0, 2)
              .join(", ");
            toast.message(`${font.family} is already active (${rivalLabel})`, {
              id: `rival-slot-${font.family.trim().toLowerCase()}`,
              description: "Windows allows one active copy per family slot at a time.",
              action: {
                label: "Swap active copy",
                onClick: () => get().swapActivateFont(id),
              },
            });
            return;
          }
        }
        // Google and local both pending until register/download confirms (P0 honesty).
        if (font && !opts?.bypassSystemGuard) {
          const sysMatch = findSystemFontCollision(font, get().systemFonts);
          if (sysMatch) {
            void requestSystemFontCollisionChoice(font, sysMatch).then((choice) => {
              if (choice === "activate") {
                get().toggleActivated(id, { bypassSystemGuard: true });
              }
            });
            return;
          }
        }
        set((s) => ({ ...withPending([...s.pendingActivate, id]) }));
        if (font) {
          notifyIfUnusual(font, "activate");
          void syncFontOnSystem(font, true);
        }
      },
      setActivatedMany: (ids, on) => {
        if (!ids.length) return;
        const local = get().localFonts;
        const google = get().googleFonts;
        if (!on) {
          const live = get().activatedSet;
          const pendingOff = get().pendingDeactivateSet;
          const pack: FontRecord[] = [];
          const offIds: string[] = [];
          for (const id of ids) {
            if (!live.has(id) && !get().pendingSet.has(id)) continue;
            if (pendingOff.has(id)) continue;
            const font = findFont(id, local, google);
            if (!font || font.source === "system") continue;
            pack.push(font);
            offIds.push(id);
          }
          if (!offIds.length) return;
          // Keep Live until unload confirms (pending-off honesty).
          set((s) => ({
            ...withPendingDeactivate(Array.from(new Set([...s.pendingDeactivate, ...offIds]))),
            ...withPending(s.pendingActivate.filter((id) => !new Set(offIds).has(id))),
            ...withUnloadStuck(s.unloadStuckIds.filter((id) => !new Set(offIds).has(id))),
          }));
          armPendingOffTimeout(offIds, get, set);
          if (pack.length) void syncFontsOnSystem(pack, false);
          return;
        }
        const live = get().activatedSet;
        const pending = get().pendingSet;
        const hide =
          get().autoHideDuplicates && get().duplicateHideIds.length
            ? new Set(get().duplicateHideIds)
            : null;
        const incoming: FontRecord[] = [];
        const settled = get().settledFamilySet;
        for (const id of ids) {
          if (live.has(id) || pending.has(id)) continue;
          if (hide?.has(id)) continue;
          const font = findFont(id, local, google);
          if (!font || font.source === "system") continue;
          // 1.0.205 P0: Activate All must not queue Settled / known Add=0.
          if (settled.has(font.family.trim().toLowerCase())) continue;
          // 1.0.206b: skip allowlist even when settled set not hydrated yet.
          if (isKnownGdiSessionIncapable(font.family)) continue;
          incoming.push(font);
        }
        // evict always [] in 1.0.204 — no chained Remove→Add.
        const { chosen } = pickExclusiveActivate(incoming, local, google, live, pending);
        const { safe, skipped } = filterOutSystemFontCollisions(chosen, get().systemFonts);
        if (skipped.length > 0) {
          const names = Array.from(new Set(skipped.map((f) => f.family)))
            .slice(0, 3)
            .join(", ");
          const extra = skipped.length > 3 ? ` +${skipped.length - 3} more` : "";
          toast.warning(
            `Skipped ${skipped.length} Windows System Font collision${skipped.length === 1 ? "" : "s"}`,
            {
              id: "fm-system-collision-skip",
              description: `${names}${extra} already live in C:\\Windows\\Fonts. Click an individual card to override if needed.`,
            },
          );
        }
        const queuedIds: string[] = [];
        const pack: FontRecord[] = [];
        for (const font of safe) {
          pack.push(font);
          queuedIds.push(font.id);
        }
        // Do not bump activated[] here — wait for markLiveActivated after GDI/register.
        if (queuedIds.length) {
          set((s) => withPending(Array.from(new Set([...s.pendingActivate, ...queuedIds]))));
        }
        if (pack.length) {
          const unusual = pack.find((f) => f.colorKind && f.colorKind !== "none");
          if (unusual) notifyIfUnusual(unusual, "activate");
          void syncFontsOnSystem(pack, true);
        }
      },
      toggleActivateSet: (ids) => {
        if (!ids.length) return false;
        const current = get().activatedSet;
        const allOn = ids.every((id) => current.has(id));
        get().setActivatedMany(ids, !allOn);
        return !allOn;
      },
      swapActivateFont: (id, opts) => {
        const s = get();
        const font = findFont(id, s.localFonts, s.googleFonts);
        if (!font || font.source === "system") return;
        if (!opts?.bypassSystemGuard) {
          const sysMatch = findSystemFontCollision(font, s.systemFonts);
          if (sysMatch) {
            void requestSystemFontCollisionChoice(font, sysMatch).then((choice) => {
              if (choice === "activate") {
                get().swapActivateFont(id, { bypassSystemGuard: true });
              }
            });
            return;
          }
        }
        const rivals = liveRivalFonts(
          font,
          s.localFonts,
          s.googleFonts,
          s.activatedSet,
          s.pendingSet,
        );
        if (!rivals.length) {
          s.toggleActivated(id);
          return;
        }
        const rivalIdSet = new Set(rivals.map((r) => r.id));
        set((cur) => ({
          ...withActivated(cur.activated.filter((x) => !rivalIdSet.has(x))),
          ...withPending(
            Array.from(new Set([...cur.pendingActivate.filter((x) => !rivalIdSet.has(x)), id])),
          ),
          ...withPendingDeactivate(cur.pendingDeactivate.filter((x) => x !== id)),
        }));
        void (async () => {
          await unloadFontsSyncOnSystem(rivals).catch(() => undefined);
          if (!get().pendingSet.has(id)) return;
          notifyIfUnusual(font, "activate");
          await syncFontOnSystem(font, true);
          toast.success(`Swapped active copy to ${font.fullName || font.family}`);
        })();
      },
      markLiveActivated: (ids) => {
        if (!ids.length) return;
        const pendingDeact = get().pendingDeactivateSet;
        const live = get().activatedSet;
        // Accept any authoritative ready ID from Rust that is not already live or pending-deactivate
        // (even if a prior wave's poll completion cleared pendingSet early).
        const add = ids.filter((id) => !live.has(id) && !pendingDeact.has(id));
        if (!add.length) {
          const leftover = get().pendingActivate.filter((id) => !ids.includes(id) || live.has(id));
          if (leftover.length !== get().pendingActivate.length) set(withPending(leftover));
          return;
        }
        const liveFamKeys = new Set<string>();
        const curLocals = get().localFonts;
        const curGoog = get().googleFonts;
        for (const id of add) {
          const f = findFont(id, curLocals, curGoog);
          if (f) liveFamKeys.add(f.family.trim().toLowerCase());
        }
        set((s) => ({
          ...withActivated(Array.from(new Set([...s.activated, ...add]))),
          ...withPending(s.pendingActivate.filter((id) => !add.includes(id))),
          ...withPendingDeactivate(s.pendingDeactivate.filter((id) => !add.includes(id))),
          ...(liveFamKeys.size
            ? {
                ...withSettled(s.settledFamilies.filter((n) => !liveFamKeys.has(n.trim().toLowerCase()))),
                ...withSessionSettled(
                  s.sessionSettledFamilies.filter((n) => !liveFamKeys.has(n.trim().toLowerCase())),
                ),
              }
            : {}),
        }));
        const locals = get().localFonts;
        const goog = get().googleFonts;
        const liveNow = get().activatedSet;
        const pendingNow = get().pendingSet;
        const evict: FontRecord[] = [];
        const drop = new Set<string>();
        for (const id of add) {
          const font = findFont(id, locals, goog);
          if (!font) continue;
          for (const rival of liveRivalFonts(font, locals, goog, liveNow, pendingNow)) {
            if (drop.has(rival.id)) continue;
            drop.add(rival.id);
            evict.push(rival);
          }
        }
        if (evict.length) {
          set((s) => ({
            ...withActivated(s.activated.filter((id) => !drop.has(id))),
            ...withPending(s.pendingActivate.filter((id) => !drop.has(id))),
          }));
        }
      },
      queuePendingActivate: (ids) => {
        if (!ids.length) return;
        set((s) => withPending(Array.from(new Set([...s.pendingActivate, ...ids]))));
      },
      clearPendingActivate: (ids) => {
        if (!ids) {
          set(withPending([]));
          return;
        }
        const drop = new Set(ids);
        set((s) => withPending(s.pendingActivate.filter((id) => !drop.has(id))));
      },
      queuePendingDeactivate: (ids) => {
        if (!ids.length) return;
        set((s) =>
          withPendingDeactivate(Array.from(new Set([...s.pendingDeactivate, ...ids]))),
        );
      },
      clearPendingDeactivate: (ids) => {
        if (!ids) {
          set(withPendingDeactivate([]));
          return;
        }
        const drop = new Set(ids);
        set((s) => withPendingDeactivate(s.pendingDeactivate.filter((id) => !drop.has(id))));
      },
      confirmDeactivated: (ids) => {
        if (!ids.length) return;
        const drop = new Set(ids);
        if (bootRestoringIds) {
          bootRestoringIds = bootRestoringIds.filter((id) => !drop.has(id));
        }
        clearPendingOffTimeout(ids);
        set((s) => ({
          ...withActivated(s.activated.filter((id) => !drop.has(id))),
          ...withPending(s.pendingActivate.filter((id) => !drop.has(id))),
          ...withPendingDeactivate(s.pendingDeactivate.filter((id) => !drop.has(id))),
          ...withUnloadStuck(s.unloadStuckIds.filter((id) => !drop.has(id))),
        }));
      },
      pruneActivatedToFamilies: (families) => {
        const allow = new Set(families.map((n) => n.trim().toLowerCase()));
        const local = get().localFonts;
        const google = get().googleFonts;
        const next = get().activated.filter((id) => {
          const font = findFont(id, local, google);
          if (!font) return false;
          if (font.source === "local") return true;
          return allow.has(font.family.toLowerCase());
        });
        const removed = get().activated.length - next.length;
        if (removed > 0) set(withActivated(next));
        return removed;
      },
      restoreActivation: (liveIds, pendingIds) => {
        const local = get().localFonts;
        const google = get().googleFonts;
        const hasCatalog = local.length > 0 || google.length > 0;
        const validId = (id: string) => !hasCatalog || Boolean(findFont(id, local, google));
        const live = Array.from(new Set(liveIds.filter(validId)));
        const liveSet = new Set(live);
        const pending = Array.from(new Set(pendingIds.filter((id) => validId(id) && !liveSet.has(id))));
        // Fresh session restore — no stale pending-off from last Quit.
        set({ ...withActivated(live), ...withPending(pending), ...withPendingDeactivate([]) });
      },
      selectFont: (id) =>
        set((s) => ({
          selectedId: id,
          inspectorOpen: Boolean(id),
          recentIds: id ? [id, ...s.recentIds.filter((x) => x !== id)].slice(0, 40) : s.recentIds,
        })),
      setInspectorOpen: (open) =>
        set({ inspectorOpen: open, selectedId: open ? get().selectedId : null }),
      setFeaturePref: (fontId, tag, on) =>
        set((s) => ({
          featurePrefs: {
            ...s.featurePrefs,
            [fontId]: { ...(s.featurePrefs[fontId] ?? {}), [tag]: on },
          },
        })),
      setDesktopPrefs: (patch) =>
        set((s) => ({ desktopPrefs: { ...s.desktopPrefs, ...patch } })),
      saveFontSet: (name, families) => {
        const cleanName = name.trim();
        if (!cleanName) return "";
        const s = get();
        let list = families;
        if (!list) {
          const seen = new Set<string>();
          const active: string[] = [];
          const byId = new Map<string, FontRecord>();
          for (const f of s.localFonts) byId.set(f.id, f);
          for (const f of s.googleFonts) byId.set(f.id, f);
          for (const id of s.activated) {
            const f = byId.get(id);
            if (!f || f.source === "system") continue;
            const k = f.family.trim().toLowerCase();
            if (!seen.has(k)) {
              seen.add(k);
              active.push(f.family.trim());
            }
          }
          list = active;
        }
        const existing = s.fontSets.find(
          (w) => w.name.trim().toLowerCase() === cleanName.toLowerCase(),
        );
        const id = existing?.id ?? `set-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const entry: FontSet = {
          id,
          name: cleanName,
          families: list,
          updatedAt: Date.now(),
        };
        set((cur) => ({
          fontSets: existing
            ? cur.fontSets.map((w) => (w.id === id ? entry : w))
            : [...cur.fontSets, entry],
        }));
        return id;
      },
      deleteFontSet: (id) =>
        set((s) => ({ fontSets: s.fontSets.filter((w) => w.id !== id) })),
      setPreviewAxis: (id, tag, value) => {
        setLiveAxis(id, tag, value);
      },
      setDiskFamilies: (names) => set(withDisk(names)),
      setSettledFamilies: (names) => set(withSettled(names)),
      addSettledFamilies: (names) =>
        set((s) => {
          if (!names.length) return s;
          return withSettled([...s.settledFamilies, ...names]);
        }),
      recordSessionSettled: (names) =>
        set((s) => {
          if (!names.length) return s;
          return withSessionSettled([...s.sessionSettledFamilies, ...names]);
        }),
      removeSettledFamilies: (names) =>
        set((s) => {
          if (!names.length) return s;
          const drop = new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean));
          if (!drop.size) return s;
          return {
            ...withSettled(s.settledFamilies.filter((n) => !drop.has(n.trim().toLowerCase()))),
            ...withSessionSettled(
              s.sessionSettledFamilies.filter((n) => !drop.has(n.trim().toLowerCase())),
            ),
          };
        }),
      applyDiskStatusHonesty: (rows) =>
        set((s) => {
          const vf = new Set<string>();
          const settledNames: string[] = [];
          let corrupt = 0;
          let incomplete = 0;
          for (const row of rows) {
            const n = row.name.trim();
            if (!n) continue;
            if (row.has_variable ?? row.hasVariable) {
              vf.add(n.toLowerCase());
            }
            if (row.settled) settledNames.push(n);
            if ((row.corrupt ?? 0) > 0) corrupt += row.corrupt ?? 0;
            if (row.incomplete) incomplete += 1;
          }
          // Only real on-disk settled rows (with .settled-add-zero provenance) or in-session
          // Add=0 refusals enter settledFamilies — no blind hard-allowlist seeding.
          const rowFamKeys = new Set(
            rows.map((r) => r.name.trim().toLowerCase()).filter(Boolean),
          );
          const liveFamKeys = new Set<string>();
          for (const id of s.activated) {
            const f = findFont(id, s.localFonts, s.googleFonts);
            if (f) liveFamKeys.add(f.family.trim().toLowerCase());
          }
          const keptSession = s.sessionSettledFamilies.filter((n) => {
            const k = n.trim().toLowerCase();
            return !liveFamKeys.has(k) && (rows.length === 0 ? false : rowFamKeys.has(k));
          });
          for (const n of keptSession) settledNames.push(n);
          const googleFonts = s.googleFonts.map((font) => {
            const onDiskVf = vf.has(font.family.trim().toLowerCase());
            if (onDiskVf) {
              return { ...font, variable: true };
            }
            // Not on disk as VF — never catalog.variable / live API alone.
            if (!font.variable && !font.axes?.length) return font;
            return { ...font, variable: false, axes: undefined };
          });
          return {
            googleFonts,
            diskHealth: { corrupt, incomplete },
            ...withSettled(settledNames),
            ...withSessionSettled(keptSession),
          };
        }),
      addDiskFamilies: (names) =>
        set((s) => {
          if (!names.length) return s;
          return withDisk([...s.diskFamilies, ...names]);
        }),
      setSystemFonts: (fonts) =>
        set((s) => ({
          systemFonts: fonts,
          systemBusy: false,
          duplicateHideIds: s.autoHideDuplicates
            ? familyDuplicateHideIds(s.localFonts, s.googleFonts, fonts)
            : s.duplicateHideIds,
        })),
      setSystemBusy: (value) => set({ systemBusy: value }),
      setAutoHideDuplicates: (on) => {
        if (!on) {
          // Toggle OFF: restore visibility and do nothing to activation state.
          set({ autoHideDuplicates: false, duplicateHideIds: [] });
          return;
        }
        const s = get();
        const hide = familyDuplicateHideIds(s.localFonts, s.googleFonts, s.systemFonts);
        set({ autoHideDuplicates: true, duplicateHideIds: hide });
        if (hide.length) {
          const activeInitial = hide.filter((id) => s.activatedSet.has(id) || s.pendingSet.has(id));
          if (activeInitial.length) get().setActivatedMany(activeInitial, false);
        }
        void findDuplicates(s.localFonts, s.googleFonts, s.systemFonts)
          .then((groups) => {
            if (!get().autoHideDuplicates) return;
            const exact = hideIdsFromDuplicateGroups(groups);
            set({ duplicateHideIds: exact });
            if (exact.length) {
              const st = get();
              const activeExact = exact.filter(
                (id) => st.activatedSet.has(id) || st.pendingSet.has(id),
              );
              if (activeExact.length) st.setActivatedMany(activeExact, false);
            }
          })
          .catch(() => undefined);
      },
      addCollection: (name, parentId = null) => {
        const id = uid("c");
        set((s) => ({
          collections: [
            ...s.collections,
            {
              id,
              name: name.trim() || "Untitled collection",
              fontIds: [],
              createdAt: Date.now(),
              parentId: parentId ?? null,
            },
          ],
        }));
        return id;
      },
      setCollectionWatch: (id, watchPath, autoActivate) => {
        set((s) => ({
          collections: s.collections.map((c) =>
            c.id === id
              ? {
                  ...c,
                  watchPath,
                  autoActivate: autoActivate ?? c.autoActivate,
                }
              : c,
          ),
        }));
        if (watchPath) void import("./watch-folder").then((m) => m.refreshWatchedFolders());
      },
      setCollectionAutoActivate: (id, autoActivate) =>
        set((s) => ({
          collections: s.collections.map((c) => (c.id === id ? { ...c, autoActivate } : c)),
        })),
      setCollectionImportFilter: (id, importFilter) =>
        set((s) => ({
          collections: s.collections.map((c) => (c.id === id ? { ...c, importFilter } : c)),
        })),
      renameCollection: (id, name) =>
        set((s) => ({
          collections: s.collections.map((c) =>
            c.id === id ? { ...c, name: name.trim() || c.name } : c,
          ),
        })),
      deleteCollection: (id, opts) => {
        const s = get();
        const impact = folderDeleteImpact(s.collections, s.localFonts, id);
        if (!impact.folderIds.length) return { folders: 0, fonts: 0 };
        const folderIds = new Set(impact.folderIds);
        const removeLocal = new Set(impact.localFontIds);
        const parentId = s.collections.find((c) => c.id === id)?.parentId ?? null;
        const nextScope =
          typeof s.scope === "string" &&
          s.scope.startsWith("collection:") &&
          folderIds.has(s.scope.slice("collection:".length))
            ? parentId && !folderIds.has(parentId)
              ? (`collection:${parentId}` as const)
              : "all"
            : s.scope;
        const nextTags = { ...s.customTags };
        for (const fontId of impact.localFontIds) delete nextTags[fontId];
        const doomed = s.localFonts.filter((f) => removeLocal.has(f.id));
        const remaining = s.localFonts.filter((f) => !removeLocal.has(f.id));
        const keepFamilies = new Set(remaining.map((f) => f.family.toLowerCase()));
        set({
          collections: s.collections
            .filter((c) => !folderIds.has(c.id))
            .map((c) =>
              removeLocal.size && c.fontIds.some((fid) => removeLocal.has(fid))
                ? { ...c, fontIds: c.fontIds.filter((fid) => !removeLocal.has(fid)) }
                : c,
            ),
          offlineWatchIds: s.offlineWatchIds.filter((wid) => !folderIds.has(wid)),
          localFonts: remaining,
          favorites: s.favorites.filter((x) => !removeLocal.has(x)),
          ...withActivated(s.activated.filter((x) => !removeLocal.has(x))),
          selectedId: s.selectedId && removeLocal.has(s.selectedId) ? null : s.selectedId,
          inspectorOpen: s.selectedId && removeLocal.has(s.selectedId) ? false : s.inspectorOpen,
          customTags: nextTags,
          scope: nextScope,
        });
        const activeDoomed = doomed.filter(
          (f) => s.activatedSet.has(f.id) || s.pendingSet.has(f.id),
        );
        if (doomed.length) {
          void (async () => {
            await cleanupLocalFacesChunked(doomed, keepFamilies);
            await saveLocalFontsMeta(get().localFonts).catch(() => undefined);
            if (opts?.deleteFromDisk) {
              await removeUploadsBatchFromDisk(doomed, { keepFamilies });
            } else if (activeDoomed.length) {
              await syncFontsOnSystem(activeDoomed, false);
            }
          })();
        }
        return { folders: impact.folderIds.length, fonts: impact.localFontIds.length };
      },
      moveCollection: (id, parentId) =>
        set((s) => {
          if (id === parentId) return s;
          if (parentId && wouldCreateCycle(s.collections, id, parentId)) return s;
          return {
            collections: s.collections.map((c) =>
              c.id === id ? { ...c, parentId } : c,
            ),
          };
        }),
      toggleInCollection: (collectionId, fontId) =>
        set((s) => ({
          collections: s.collections.map((c) => {
            if (c.id !== collectionId) return c;
            const has = c.fontIds.includes(fontId);
            return {
              ...c,
              fontIds: has
                ? c.fontIds.filter((x) => x !== fontId)
                : [...c.fontIds, fontId],
            };
          }),
        })),
      addToCollection: (collectionId, fontId) =>
        set((s) => ({
          collections: s.collections.map((c) => {
            if (c.id !== collectionId || c.fontIds.includes(fontId)) return c;
            return { ...c, fontIds: [...c.fontIds, fontId] };
          }),
        })),
      setLicense: (id, license) =>
        set((s) => {
          const patch = (font: FontRecord) =>
            font.id === id ? { ...font, license, licenseUserSet: true } : font;
          const li = s.localFonts.findIndex((f) => f.id === id);
          if (li >= 0) {
            const localFonts = s.localFonts.slice();
            localFonts[li] = patch(localFonts[li]!);
            return { localFonts };
          }
          const gi = s.googleFonts.findIndex((f) => f.id === id);
          if (gi < 0) return s;
          const googleFonts = s.googleFonts.slice();
          googleFonts[gi] = patch(googleFonts[gi]!);
          return { googleFonts };
        }),
      setUseCorrectedMetadata: (on) => set({ useCorrectedMetadata: Boolean(on) }),
      setOnlyCorrectedMetadata: (on) => set({ onlyCorrectedMetadata: Boolean(on) }),
      setMetadataCorrection: (fontId, patch) =>
        set((s) => {
          const next = { ...s.metadataCorrections };
          if (!patch) {
            delete next[fontId];
            return {
              metadataCorrections: next,
              ...(Object.keys(next).length === 0 ? { onlyCorrectedMetadata: false } : {}),
            };
          }
          const prev = next[fontId];
          const merged: FontMetadataCorrection = {
            ...(prev ?? { source: "manual", updatedAt: Date.now() }),
            ...patch,
            source: patch.source ?? "manual",
            updatedAt: Date.now(),
          };
          if (patch.note !== undefined && !patch.note.trim()) {
            delete merged.note;
          } else if (merged.note !== undefined) {
            merged.note = merged.note.trim();
          }
          if (!hasVisibleCorrection(merged)) {
            delete next[fontId];
          } else {
            next[fontId] = merged;
          }
          return {
            metadataCorrections: next,
            ...(Object.keys(next).length === 0 ? { onlyCorrectedMetadata: false } : {}),
          };
        }),
      lookupFontMetadataOne: (fontId) => {
        const s = get();
        const font = s.localFonts.find((f) => f.id === fontId);
        if (!font) return { changed: false };
        const res = lookupFontMetadata(font, s.googleFonts);
        const next = { ...s.metadataCorrections };
        const prev = next[fontId];
        if (res.correction) {
          next[fontId] = {
            ...res.correction,
            ...(prev?.note ? { note: prev.note } : {}),
          };
          set({ metadataCorrections: next, useCorrectedMetadata: true });
          return {
            changed: true,
            reason: res.correction.reason,
            untrustedSource: res.untrustedSource,
          };
        }
        if (prev?.note) {
          next[fontId] = {
            note: prev.note,
            source: "manual",
            updatedAt: prev.updatedAt,
          };
          set({ metadataCorrections: next });
        } else if (prev && !prev.note) {
          delete next[fontId];
          set({
            metadataCorrections: next,
            ...(Object.keys(next).length === 0 ? { onlyCorrectedMetadata: false } : {}),
          });
        }
        return { changed: false, untrustedSource: res.untrustedSource };
      },
      lookupLocalMetadataForIds: (ids) => {
        const s = get();
        const onlyIds = ids && ids.length > 0 ? new Set(ids) : undefined;
        const res = computeBatchMetadataLookup(
          s.localFonts,
          s.googleFonts,
          s.metadataCorrections,
          onlyIds,
        );
        set({
          metadataCorrections: res.nextCorrections,
          useCorrectedMetadata: true,
          ...(Object.keys(res.nextCorrections).length === 0 ? { onlyCorrectedMetadata: false } : {}),
        });
        return { scanned: res.scanned, corrected: res.corrected, untrusted: res.untrusted };
      },
      lookupAllLocalMetadata: () => get().lookupLocalMetadataForIds(),
      lookupWebMetadataForIds: async (ids) => {
        const s = get();
        const onlyIds = ids && ids.length > 0 ? new Set(ids) : undefined;
        const targets = onlyIds ? s.localFonts.filter((f) => onlyIds.has(f.id)) : s.localFonts;
        const families = Array.from(new Set(targets.map((f) => f.family.trim()).filter(Boolean)));
        if (!families.length) return { checked: 0, corrected: 0 };
        const hits = await lookupWebFontMetadataNative(families).catch(() => []);
        if (!hits.length) return { checked: targets.length, corrected: 0 };
        const cur = get();
        const merged = applyWebMetadataHits(cur.localFonts, cur.metadataCorrections, hits, onlyIds);
        set({
          metadataCorrections: merged.nextCorrections,
          ...(merged.corrected > 0 ? { useCorrectedMetadata: true } : {}),
        });
        return { checked: merged.checked, corrected: merged.corrected };
      },
      applyMetadataCorrectionsBatch: (entries) => {
        const keys = Object.keys(entries);
        if (!keys.length) return 0;
        let applied = 0;
        set((s) => {
          const next = { ...s.metadataCorrections };
          for (const [id, entry] of Object.entries(entries)) {
            if (!id || !entry || !hasVisibleCorrection(entry)) continue;
            const prevNote = next[id]?.note;
            next[id] = {
              ...entry,
              ...(prevNote && !entry.note ? { note: prevNote } : {}),
            };
            applied += 1;
          }
          if (!applied) return s;
          return {
            metadataCorrections: next,
            useCorrectedMetadata: true,
          };
        });
        return applied;
      },
      resetMetadataCorrections: (ids) => {
        const scope = ids && ids.length > 0 ? new Set(ids) : null;
        let resetCount = 0;
        set((s) => {
          const next = { ...s.metadataCorrections };
          const targetKeys = scope ? Array.from(scope) : Object.keys(next);
          for (const id of targetKeys) {
            const prev = next[id];
            if (!prev) continue;
            if (prev.note && prev.note.trim().length > 0) {
              const noteOnly: FontMetadataCorrection = {
                note: prev.note.trim(),
                source: "manual",
                updatedAt: prev.updatedAt,
              };
              const hadFields =
                prev.category !== undefined ||
                prev.license !== undefined ||
                prev.licenseName !== undefined ||
                prev.foundry !== undefined ||
                prev.designer !== undefined ||
                prev.italic !== undefined ||
                (prev.tags && prev.tags.length > 0) ||
                Boolean(prev.untrustedSource);
              if (hadFields) {
                next[id] = noteOnly;
                resetCount += 1;
              }
            } else {
              delete next[id];
              resetCount += 1;
            }
          }
          if (!resetCount) return s;
          const anyFieldLeft = Object.values(next).some((c) => hasFieldCorrection(c));
          return {
            metadataCorrections: next,
            ...(!anyFieldLeft ? { onlyCorrectedMetadata: false } : {}),
          };
        });
        return resetCount;
      },
      clearMetadataCorrection: (fontId) => {
        get().resetMetadataCorrections([fontId]);
      },
      clearAllMetadataCorrections: () => {
        get().resetMetadataCorrections();
      },
      addTag: (fontId, tag) => {
        // Dynamically normalize & split comma/semicolon tags without importing circular helpers.
        const parsed = tag
          .split(/[,;]+/)
          .map((p) =>
            p
              .trim()
              .replace(/^#+/, "")
              .toLowerCase()
              .replace(/\s+/g, "-")
              .replace(/-+/g, "-")
              .replace(/^-|-$/g, ""),
          )
          .filter(Boolean);
        if (!parsed.length) return;
        set((s) => {
          const font = findFont(fontId, s.localFonts, s.googleFonts);
          const builtIn = new Set((font?.tags ?? []).map((t) => t.toLowerCase()));
          const current = s.customTags[fontId] ?? [];
          const existing = new Set(current.map((t) => t.toLowerCase()));
          const additions: string[] = [];
          for (const t of parsed) {
            if (!builtIn.has(t) && !existing.has(t) && !additions.includes(t)) {
              additions.push(t);
            }
          }
          if (!additions.length) return s;
          return {
            customTags: { ...s.customTags, [fontId]: [...current, ...additions] },
          };
        });
      },
      removeTag: (fontId, tag) =>
        set((s) => {
          const dropKey = tag.trim().toLowerCase();
          const filtered = (s.customTags[fontId] ?? []).filter(
            (t) => t.trim().toLowerCase() !== dropKey,
          );
          const next = { ...s.customTags };
          if (filtered.length) next[fontId] = filtered;
          else delete next[fontId];
          return { customTags: next };
        }),
      importFiles: async (files, opts) => {
        const fileArr = Array.from(files);
        void import("./os-activate").then((m) => m.setUploadQueuePaused(false));
        set({
          uploadBusy: true,
          uploadJob: {
            active: true,
            paused: false,
            cancelled: false,
            done: 0,
            total: fileArr.length,
            added: 0,
            skipped: 0,
            failed: 0,
            current: fileArr[0]?.name ?? "",
          },
        });
        let added = 0;
        let duplicates = 0;
        let failed = 0;
        const existingHashes = new Set(
          get().localFonts.map((f) => f.checksum).filter(Boolean) as string[],
        );
        const newIds: string[] = [];
        const folderOf = new Map<string, string[]>();

        try {
          const { parseFilesPool, PARSE_WAVE } = await import("./parse-pool");
          let collectionId = opts?.collectionId;
          let primed = false;
          for (let waveStart = 0; waveStart < fileArr.length; waveStart += PARSE_WAVE) {
            if (await waitWhileUploadPaused(get)) break;
            const wave = fileArr.slice(waveStart, waveStart + PARSE_WAVE);
            const originSlice = opts?.originPaths?.slice(waveStart, waveStart + PARSE_WAVE);
            const currentLabel = wave[0]?.name ?? "";
            set((s) => ({ uploadJob: { ...s.uploadJob, current: currentLabel } }));
            const parsedList = await parseFilesPool(wave);
            if (await waitWhileUploadPaused(get)) break;
            for (const item of parsedList) {
              if (!item.ok) continue;
              item.faces = item.faces.map((parsed) => {
                const refined = refineLicense(parsed, {
                  fileName: item.file.name,
                  relativePath: item.file.webkitRelativePath,
                  collectionName: opts?.collectionName,
                });
                return { ...parsed, ...refined };
              });
            }

            const waveRecords: FontRecord[] = [];
            const waveBlobs: { id: string; blob: Blob }[] = [];
            const waveIds: string[] = [];
            const autoActivateWaveIds = new Set<string>();
            const savedDisk = new Set<string>();
            const sysFontsSnap = get().systemFonts;
            for (let i = 0; i < parsedList.length; i += 1) {
              const item = parsedList[i]!;
              const file = wave[i];
              if (!item.ok) {
                failed += 1;
                continue;
              }
              for (const parsed of item.faces) {
                if (existingHashes.has(parsed.checksum)) {
                  duplicates += 1;
                  continue;
                }
                const id = uid("l");
                existingHashes.add(parsed.checksum);
                if (!originSlice?.[i]) {
                  waveBlobs.push({
                    id,
                    blob: new Blob([parsed.buffer], { type: fontMime(parsed.fileName) }),
                  });
                }
                const parsedVar = Boolean(parsed.variable || parsed.axes.length > 0);
                const wghtAxis = parsed.axes.find((a) => a.tag === "wght" && a.max > a.min);
                const vfStops = wghtAxis
                  ? [100, 200, 300, 400, 500, 600, 700, 800, 900].filter(
                      (w) => w >= wghtAxis.min && w <= wghtAxis.max,
                    )
                  : [];
                const parsedWeights = vfStops.length ? vfStops : [parsed.weight || 400];
                const record: FontRecord = {
                  id,
                  family: parsed.family,
                  fullName: parsedVar
                    ? undefined
                    : parsed.fullName && parsed.fullName !== parsed.family
                      ? parsed.fullName
                      : undefined,
                  source: "local",
                  category: parsed.category,
                  weights: parsedWeights,
                  italic: parsed.italic,
                  variable: parsedVar,
                  axes: parsed.axes.length ? snapAxes(parsed.axes) : undefined,
                  otFeatures: parsed.otFeatures.length ? parsed.otFeatures : undefined,
                  instances: parsed.instances.length ? parsed.instances : undefined,
                  varStorage: parsed.varStorage || undefined,
                  tags: parsed.tags.length
                    ? parsed.tags
                    : inferLocalStyle({
                        family: parsed.family,
                        fullName: parsed.fullName,
                        fileName: parsed.fileName,
                        sFamilyClass: parsed.metrics?.sFamilyClass,
                        panose: parsed.metrics?.panose,
                        widthClass: parsed.metrics?.widthClass,
                        isFixedPitch: parsed.metrics?.isFixedPitch,
                        hasLigatures: parsed.otFeatures.includes("liga") || parsed.otFeatures.includes("rlig"),
                        axes: parsed.axes,
                      }).tags,
                  popularity: 9999,
                  fileName: parsed.fileName,
                  fileSize: parsed.fileSize,
                  checksum: parsed.checksum,
                  version: parsed.version,
                  glyphCount: parsed.glyphCount,
                  cssFamily: parsed.family,
                  addedAt: Date.now(),
                  license: parsed.license,
                  licenseName: parsed.licenseName || undefined,
                  kerningKey: parsed.kerningKey,
                  colorKind: parsed.colorKind,
                  script: parsed.script,
                  coversLatin: parsed.coversLatin,
                  customSample: parsed.customSample,
                  originPath: originSlice?.[i],
                  metrics: parsed.metrics,
                };
                waveRecords.push(record);
                waveIds.push(id);
                newIds.push(id);
                added += 1;
                folderOf.set(
                  id,
                  folderPathForFile(file ?? ({ webkitRelativePath: "" } as File), opts?.collectionName),
                );
                // Per face: every face of a TTC/OTC is its own extracted SFNT + file name.
                const rawAutoActivateFile =
                  opts?.autoActivate !== undefined
                    ? opts.autoActivate
                    : !opts?.originPaths?.length;
                const sysCollision = rawAutoActivateFile
                  ? findSystemFontCollision(record, sysFontsSnap)
                  : null;
                const shouldAutoActivateFile = rawAutoActivateFile && !sysCollision;
                if (sysCollision) {
                  toast.warning(
                    `Skipped auto-activating "${record.family}" (matches Windows System Font)`,
                    {
                      id: "fm-system-collision-skip",
                      description: "Saved to library without activating alongside C:\\Windows\\Fonts.",
                    },
                  );
                }
                if (shouldAutoActivateFile) {
                  autoActivateWaveIds.add(id);
                }
                const diskKey = `${parsed.family}\u0000${parsed.fileName || file?.name || ""}`;
                if (!originSlice?.[i] && file && !savedDisk.has(diskKey)) {
                  savedDisk.add(diskKey);
                  void saveUploadToDisk({
                    family: parsed.family,
                    fileName: parsed.fileName || file.name,
                    buffer: parsed.buffer,
                    autoActivate: shouldAutoActivateFile,
                    fontId: id,
                  });
                }
              }
            }

            if (waveBlobs.length) {
              try {
                await idbPutMany(waveBlobs);
              } catch {
                const drop = new Set(waveBlobs.map((b) => b.id));
                failed += drop.size;
                added -= drop.size;
                for (let i = waveRecords.length - 1; i >= 0; i -= 1) {
                  if (drop.has(waveRecords[i]!.id)) waveRecords.splice(i, 1);
                }
              }
            }

            if (waveRecords.length) {
              const dropName = opts?.collectionName?.trim();
              if (collectionId) {
                const exists = get().collections.some((c) => c.id === collectionId);
                if (!exists) collectionId = undefined;
              }
              set((s) => {
                let collections = s.collections.slice();
                const parentName = collectionId
                  ? collections.find((c) => c.id === collectionId)?.name
                  : undefined;
                let rootId = collectionId ?? null;
                for (const record of waveRecords) {
                  let names = folderOf.get(record.id) ?? [];
                  if (collectionId && parentName && names[0] === parentName) {
                    names = names.slice(1);
                  }
                  if (!names.length && dropName && !collectionId) names = [dropName];
                  if (!names.length && !collectionId) continue;
                  const nested = ensureFolderPath(collections, collectionId ?? null, names);
                  collections = nested.collections;
                  const leaf = nested.leafId;
                  if (!rootId && names.length) {
                    const top = collections.find(
                      (c) => c.name === names[0] && (c.parentId ?? null) === null,
                    );
                    rootId = top?.id ?? leaf;
                  }
                  if (leaf) {
                    collections = collections.map((c) =>
                      c.id === leaf
                        ? { ...c, fontIds: Array.from(new Set([...c.fontIds, record.id])) }
                        : c,
                    );
                  }
                }
                collectionId = rootId ?? collectionId;
                const desktopShell = isDesktopShellSync();
                const autoWaveIds = waveRecords
                  .map((r) => r.id)
                  .filter((rid) => autoActivateWaveIds.has(rid));
                return {
                  localFonts: [...waveRecords, ...s.localFonts],
                  // State honesty: on desktop, mark pending until Rust confirms OS activation
                  // (never guess Live before `register_font_path` succeeds).
                  ...(autoWaveIds.length
                    ? desktopShell
                      ? withPending(Array.from(new Set([...s.pendingActivate, ...autoWaveIds])))
                      : withActivated(Array.from(new Set([...s.activated, ...autoWaveIds])))
                    : {}),
                  collections,
                  scope: collectionId ? (`collection:${collectionId}` as const) : s.scope,
                };
              });
              if (!primed) {
                primed = true;
                const local = get().localFonts;
                const google = get().googleFonts;
                waveIds.slice(0, 2).forEach((id) => {
                  const font = findFont(id, local, google);
                  if (font) void loadFont(font);
                });
              }
            }
            set((s) => ({
              uploadJob: {
                ...s.uploadJob,
                done: Math.min(fileArr.length, waveStart + wave.length),
                added,
                skipped: duplicates,
                failed,
              },
            }));
            await new Promise((r) => setTimeout(r, 0));
          }

          if (
            opts?.originPaths?.length &&
            newIds.length &&
            get().collections.find((c) => c.id === collectionId)?.autoActivate
          ) {
            get().setActivatedMany(newIds, true);
          }

          if (newIds.length) {
            await saveLocalFontsMeta(get().localFonts).catch(() => undefined);
          }

          return { added, duplicates, failed, collectionId, newIds };
        } finally {
          set({ uploadBusy: false, uploadJob: { ...DEFAULT_UPLOAD_JOB } });
        }
      },
      importOriginPaths: async (paths, opts) => {
        const fileArr = paths.filter(Boolean);
        set({
          uploadBusy: true,
          uploadJob: {
            active: true,
            paused: false,
            cancelled: false,
            done: 0,
            total: fileArr.length,
            added: 0,
            skipped: 0,
            failed: 0,
            current: fileArr[0]?.split(/[\\/]/).pop() ?? "",
          },
        });
        let added = 0;
        let duplicates = 0;
        let failed = 0;
        let cancelled = false;
        const processedPaths: string[] = [];
        const failedPaths: string[] = [];
        const normOrigin = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
        const existingPathFaces = new Map<string, string>();
        const existingByChecksum = new Map<string, FontRecord>();
        for (const f of get().localFonts) {
          if (f.originPath) {
            existingPathFaces.set(`${normOrigin(f.originPath)}::${f.faceIndex || 0}`, f.id);
          }
          if (f.checksum) {
            const hashKey = f.checksum.trim();
            if (hashKey && !existingByChecksum.has(hashKey)) existingByChecksum.set(hashKey, f);
          }
        }
        const targetCollection = opts?.collectionId
          ? get().collections.find((c) => c.id === opts.collectionId)
          : undefined;
        const targetWatchRoot = targetCollection?.watchPath ? normOrigin(targetCollection.watchPath) : "";
        const newIds: string[] = [];
        try {
          const { indexFontPaths, fontMetricsFromLayout } = await import("./native-parse");
          const { PARSE_WAVE } = await import("./parse-pool");
          let collectionId = opts?.collectionId;
          for (let waveStart = 0; waveStart < fileArr.length; waveStart += PARSE_WAVE) {
            if (await waitWhileUploadPaused(get)) {
              cancelled = true;
              break;
            }
            const wave = fileArr.slice(waveStart, waveStart + PARSE_WAVE);
            const currentLabel = wave[0]?.split(/[\\/]/).pop() ?? "";
            set((s) => ({ uploadJob: { ...s.uploadJob, current: currentLabel } }));
            const indexed = await indexFontPaths(wave);
            if (await waitWhileUploadPaused(get)) {
              cancelled = true;
              break;
            }
            const seenPath = new Set(indexed.map((row) => normOrigin(row.path)));
            for (const p of wave) {
              if (seenPath.has(normOrigin(p))) {
                processedPaths.push(p);
              } else {
                failed += 1;
                failedPaths.push(p);
              }
            }
            const waveRecords: FontRecord[] = [];
            const waveIds: string[] = [];
            const existingIdsToLink: string[] = [];
            const existingFolderIds = collectionId
              ? new Set(get().collections.find((c) => c.id === collectionId)?.fontIds ?? [])
              : null;
            for (const row of indexed) {
              const pathFaceKey = `${normOrigin(row.path)}::${row.faceIndex || 0}`;
              const alreadyId = existingPathFaces.get(pathFaceKey);
              if (alreadyId) {
                if (existingFolderIds && !existingFolderIds.has(alreadyId)) {
                  existingIdsToLink.push(alreadyId);
                  existingFolderIds.add(alreadyId);
                  added += 1;
                } else {
                  duplicates += 1;
                }
                continue;
              }
              const rowHash = row.checksum?.trim();
              if (rowHash) {
                const existingHashHit = existingByChecksum.get(rowHash);
                if (existingHashHit) {
                  const underSameWatch = Boolean(
                    existingFolderIds &&
                      targetWatchRoot &&
                      existingHashHit.originPath &&
                      (normOrigin(existingHashHit.originPath) === targetWatchRoot ||
                        normOrigin(existingHashHit.originPath).startsWith(`${targetWatchRoot}/`)),
                  );
                  if (underSameWatch && !existingFolderIds!.has(existingHashHit.id)) {
                    existingIdsToLink.push(existingHashHit.id);
                    existingFolderIds!.add(existingHashHit.id);
                    added += 1;
                  } else {
                    duplicates += 1;
                  }
                  continue;
                }
              }
              const id = uid("l");
              existingPathFaces.set(pathFaceKey, id);
              const layoutMetrics = row.metrics
                ? fontMetricsFromLayout({
                    axes: row.axes,
                    otFeatures: row.otFeatures,
                    variable: row.variable,
                    glyphCount: row.glyphCount,
                    metrics: row.metrics,
                  })
                : undefined;
              const style = inferLocalStyle({
                family: row.family,
                fullName: row.fullName,
                fileName: row.fileName,
                sFamilyClass: layoutMetrics?.sFamilyClass,
                panose: layoutMetrics?.panose,
                widthClass: layoutMetrics?.widthClass,
                isFixedPitch: layoutMetrics?.isFixedPitch,
                hasLigatures: row.otFeatures.includes("liga") || row.otFeatures.includes("rlig"),
                axes: row.axes,
              });
              const tags =
                (row.variable || row.axes.length > 0) && !style.tags.includes("variable")
                  ? [...style.tags, "variable"]
                  : style.tags;
              const rowVar = Boolean(row.variable || row.axes.length > 0);
              const wghtAxis = row.axes.find((a) => a.tag === "wght" && a.max > a.min);
              const vfStops = wghtAxis
                ? [100, 200, 300, 400, 500, 600, 700, 800, 900].filter(
                    (w) => w >= wghtAxis.min && w <= wghtAxis.max,
                  )
                : [];
              const weights = vfStops.length ? vfStops : [row.weight || 400];
              const refinedLic = refineLicense(
                {
                  license: "unknown",
                  licenseName: [row.licenseText, row.copyright, row.foundry].filter(Boolean).join("\n"),
                  fileName: row.fileName,
                },
                {
                  fileName: row.fileName,
                  relativePath: row.path,
                  collectionName: opts?.collectionName,
                },
              );
              const newRecord: FontRecord = {
                id,
                family: row.family,
                fullName: rowVar
                  ? undefined
                  : row.fullName && row.fullName !== row.family
                    ? row.fullName
                    : undefined,
                source: "local",
                category: style.category,
                weights,
                italic: row.italic,
                variable: rowVar,
                axes: row.axes.length ? row.axes : undefined,
                otFeatures: row.otFeatures.length ? row.otFeatures : undefined,
                tags,
                popularity: 9999,
                fileName: row.fileName,
                fileSize: row.fileSize,
                checksum: row.checksum,
                version: row.version,
                foundry: row.foundry,
                designer: row.designer,
                copyright: row.copyright,
                glyphCount: row.glyphCount,
                cssFamily: row.family,
                addedAt: Date.now(),
                license: refinedLic.license,
                licenseName: refinedLic.licenseName || undefined,
                originPath: row.path,
                faceIndex: row.faceIndex || undefined,
                metrics: layoutMetrics,
              };
              waveRecords.push(newRecord);
              if (rowHash) existingByChecksum.set(rowHash, newRecord);
              waveIds.push(id);
              newIds.push(id);
              added += 1;
            }
            if (waveRecords.length || existingIdsToLink.length) {
              if (opts?.collectionId) {
                const target = get().collections.find((c) => c.id === opts.collectionId);
                // If this watched folder was stopped/deleted while indexing was in flight,
                // abort immediately — never recreate it as an unwatched Collection!
                if (!target) {
                  break;
                }
                collectionId = target.id;
              }
              set((s) => {
                let collections = s.collections.slice();
                const targetFolder = collectionId
                  ? collections.find((c) => c.id === collectionId)
                  : undefined;
                if (opts?.collectionId && !targetFolder) {
                  return s;
                }
                let rootId = collectionId ?? null;
                if (targetFolder?.watchPath) {
                  // Watched folder: link new wave records AND any already-indexed nested folder records
                  // directly into the watched folder node without creating unwatched sub-collection entries.
                  const linkIds = [...waveIds, ...existingIdsToLink];
                  collections = collections.map((c) =>
                    c.id === targetFolder.id
                      ? { ...c, fontIds: Array.from(new Set([...c.fontIds, ...linkIds])) }
                      : c,
                  );
                  rootId = targetFolder.id;
                } else {
                  const parentName = targetFolder?.name;
                  for (const record of waveRecords) {
                    let names = folderPathForOrigin(record.originPath ?? "", opts?.collectionName);
                    if (
                      collectionId &&
                      parentName &&
                      names[0]?.toLowerCase() === parentName.toLowerCase()
                    ) {
                      names = names.slice(1);
                    }
                    if (!names.length && opts?.collectionName && !collectionId) {
                      names = [opts.collectionName];
                    }
                    if (!names.length && !collectionId) continue;
                    const nested = ensureFolderPath(collections, collectionId ?? null, names);
                    collections = nested.collections;
                    const leaf = nested.leafId;
                    if (!rootId && names.length) {
                      const top = collections.find(
                        (c) => c.name === names[0] && (c.parentId ?? null) === null,
                      );
                      rootId = top?.id ?? leaf;
                    }
                    if (leaf) {
                      collections = collections.map((c) =>
                        c.id === leaf
                          ? { ...c, fontIds: Array.from(new Set([...c.fontIds, record.id])) }
                          : c,
                      );
                    }
                  }
                }
                collectionId = rootId ?? collectionId;
                return {
                  localFonts: waveRecords.length ? [...waveRecords, ...s.localFonts] : s.localFonts,
                  collections,
                  scope:
                    opts?.focusCollection !== false && collectionId
                      ? (`collection:${collectionId}` as const)
                      : s.scope,
                };
              });
            }
            set((s) => ({
              uploadJob: {
                ...s.uploadJob,
                done: Math.min(fileArr.length, waveStart + wave.length),
                added,
                skipped: duplicates,
                failed,
              },
            }));
            await new Promise((r) => setTimeout(r, 0));
          }
          if (
            newIds.length &&
            get().collections.find((c) => c.id === collectionId)?.autoActivate
          ) {
            get().setActivatedMany(newIds, true);
          }
          if (newIds.length) {
            await saveLocalFontsMeta(get().localFonts).catch(() => undefined);
          }
          return { added, duplicates, failed, cancelled, processedPaths, failedPaths, collectionId, newIds };
        } finally {
          set({ uploadBusy: false, uploadJob: { ...DEFAULT_UPLOAD_JOB } });
        }
      },
      removeLocalFont: async (id) => {
        const font = get().localFonts.find((f) => f.id === id);
        if (!font) return;
        const hasSiblingFaces = get().localFonts.some(
          (f) =>
            f.id !== id &&
            !f.originPath &&
            f.family.toLowerCase() === font.family.toLowerCase(),
        );
        if (!hasSiblingFaces) evictFamilyPreview(font.family);
        await unloadLocalFont(id).catch(() => undefined);
        if (!font.originPath) {
          const ok = await removeUploadFromDisk(font, hasSiblingFaces);
          if (!ok) return;
        } else {
          await uninstallFontOnSystem(font).catch(() => undefined);
        }
        await idbDelete(id).catch(() => undefined);
        deleteLiveAxes([id]);
        const drop = new Set([id]);
        set((s) => ({
          localFonts: s.localFonts.filter((f) => f.id !== id),
          favorites: s.favorites.filter((x) => x !== id),
          recentIds: s.recentIds.filter((x) => x !== id),
          ...withActivated(s.activated.filter((x) => x !== id)),
          selectedId: s.selectedId === id ? null : s.selectedId,
          collections: s.collections.map((c) => ({
            ...c,
            fontIds: c.fontIds.filter((fid) => fid !== id),
          })),
          customTags: omitKeys(s.customTags, drop),
          previewAxes: omitKeys(s.previewAxes, drop),
          featurePrefs: omitKeys(s.featurePrefs, drop),
          metadataCorrections: omitKeys(s.metadataCorrections, drop),
        }));
        await saveLocalFontsMeta(get().localFonts).catch(() => undefined);
      },
      removeLocalFontsBatch: async (ids, opts) => {
        const remove = new Set(ids);
        if (!remove.size) return 0;
        const s0 = get();
        const doomed = s0.localFonts.filter((f) => remove.has(f.id));
        if (!doomed.length) return 0;
        const activeDoomed = doomed.filter(
          (f) => s0.activatedSet.has(f.id) || s0.pendingSet.has(f.id),
        );
        const remaining = s0.localFonts.filter((f) => !remove.has(f.id));
        const keepFamilies = new Set(remaining.map((f) => f.family.toLowerCase()));
        await cleanupLocalFacesChunked(doomed, keepFamilies);
        const doomedIds = doomed.map((f) => f.id);
        deleteLiveAxes(doomedIds);
        set((s) => ({
          localFonts: s.localFonts.filter((f) => !remove.has(f.id)),
          favorites: s.favorites.filter((id) => !remove.has(id)),
          recentIds: s.recentIds.filter((id) => !remove.has(id)),
          ...withActivated(s.activated.filter((id) => !remove.has(id))),
          selectedId: s.selectedId && remove.has(s.selectedId) ? null : s.selectedId,
          inspectorOpen: s.selectedId && remove.has(s.selectedId) ? false : s.inspectorOpen,
          collections: s.collections.map((c) => ({
            ...c,
            fontIds: c.fontIds.filter((id) => !remove.has(id)),
          })),
          customTags: omitKeys(s.customTags, remove),
          previewAxes: omitKeys(s.previewAxes, remove),
          featurePrefs: omitKeys(s.featurePrefs, remove),
          metadataCorrections: omitKeys(s.metadataCorrections, remove),
        }));
        await saveLocalFontsMeta(get().localFonts).catch(() => undefined);
        if (opts?.deleteFromDisk !== false) {
          await removeUploadsBatchFromDisk(doomed, { keepFamilies });
        } else if (activeDoomed.length) {
          await syncFontsOnSystem(activeDoomed, false);
        }
        return doomed.length;
      },
      ignoreWatchedFont: async (id) => {
        const font = get().localFonts.find((f) => f.id === id);
        if (!font) return;
        if (!font.originPath) {
          await get().removeLocalFont(id);
          return;
        }
        const normPath = font.originPath.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
        const hasSiblingFaces = get().localFonts.some(
          (f) => f.id !== id && f.family.toLowerCase() === font.family.toLowerCase(),
        );
        if (!hasSiblingFaces) evictFamilyPreview(font.family);
        await unloadLocalFont(id).catch(() => undefined);
        await uninstallFontOnSystem(font).catch(() => undefined);
        await idbDelete(id).catch(() => undefined);
        deleteLiveAxes([id]);
        const drop = new Set([id]);
        set((s) => ({
          ignoredWatchedPaths: Array.from(new Set([...s.ignoredWatchedPaths, normPath])),
          localFonts: s.localFonts.filter((f) => f.id !== id),
          favorites: s.favorites.filter((x) => x !== id),
          recentIds: s.recentIds.filter((x) => x !== id),
          ...withActivated(s.activated.filter((x) => x !== id)),
          ...withPending(s.pendingActivate.filter((x) => x !== id)),
          selectedId: s.selectedId === id ? null : s.selectedId,
          inspectorOpen: s.selectedId === id ? false : s.inspectorOpen,
          collections: s.collections.map((c) => ({
            ...c,
            fontIds: c.fontIds.filter((fid) => fid !== id),
          })),
          customTags: omitKeys(s.customTags, drop),
          previewAxes: omitKeys(s.previewAxes, drop),
          featurePrefs: omitKeys(s.featurePrefs, drop),
          metadataCorrections: omitKeys(s.metadataCorrections, drop),
        }));
        await saveLocalFontsMeta(get().localFonts).catch(() => undefined);
      },
      ignoreWatchedFontsBatch: async (ids) => {
        const remove = new Set(ids);
        if (!remove.size) return 0;
        const s0 = get();
        const doomed = s0.localFonts.filter((f) => remove.has(f.id) && Boolean(f.originPath));
        if (!doomed.length) return 0;
        const remaining = s0.localFonts.filter((f) => !remove.has(f.id));
        const keepFamilies = new Set(remaining.map((f) => f.family.toLowerCase()));
        await cleanupLocalFacesChunked(doomed, keepFamilies);
        await syncFontsOnSystem(doomed, false).catch(() => undefined);
        const ignored = doomed
          .map((f) => f.originPath!.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase())
          .filter(Boolean);
        const drop = new Set(doomed.map((f) => f.id));
        deleteLiveAxes([...drop]);
        set((s) => ({
          ignoredWatchedPaths: Array.from(new Set([...s.ignoredWatchedPaths, ...ignored])),
          localFonts: s.localFonts.filter((f) => !drop.has(f.id)),
          favorites: s.favorites.filter((id) => !drop.has(id)),
          recentIds: s.recentIds.filter((id) => !drop.has(id)),
          ...withActivated(s.activated.filter((id) => !drop.has(id))),
          ...withPending(s.pendingActivate.filter((id) => !drop.has(id))),
          selectedId: s.selectedId && drop.has(s.selectedId) ? null : s.selectedId,
          inspectorOpen: s.selectedId && drop.has(s.selectedId) ? false : s.inspectorOpen,
          collections: s.collections.map((c) => ({
            ...c,
            fontIds: c.fontIds.filter((id) => !drop.has(id)),
          })),
          customTags: omitKeys(s.customTags, drop),
          previewAxes: omitKeys(s.previewAxes, drop),
          featurePrefs: omitKeys(s.featurePrefs, drop),
          metadataCorrections: omitKeys(s.metadataCorrections, drop),
        }));
        await saveLocalFontsMeta(get().localFonts).catch(() => undefined);
        return doomed.length;
      },
      restoreIgnoredWatchedPaths: () => {
        set({ ignoredWatchedPaths: [] });
        void import("./watch-folder").then((m) => {
          m.clearWatchedFileMemory();
          return m.refreshWatchedFolders();
        });
      },
      clearLocalFonts: async () => {
        if (get().uploadBusy) get().cancelUpload();
        cancelDownloadQueue();
        const fonts = get().localFonts.slice();
        const ids = fonts.map((f) => f.id);
        if (!ids.length) {
          await saveLocalFontsMeta([]).catch(() => undefined);
          return 0;
        }
        await cleanupLocalFacesChunked(fonts);
        const remove = new Set(ids);
        deleteLiveAxes(ids);
        set((s) => ({
          localFonts: [],
          favorites: s.favorites.filter((id) => !remove.has(id)),
          recentIds: s.recentIds.filter((id) => !remove.has(id)),
          ...withActivated(s.activated.filter((id) => !remove.has(id))),
          selectedId: s.selectedId && remove.has(s.selectedId) ? null : s.selectedId,
          inspectorOpen: s.selectedId && remove.has(s.selectedId) ? false : s.inspectorOpen,
          collections: s.collections.map((c) => ({
            ...c,
            fontIds: c.fontIds.filter((id) => !remove.has(id)),
          })),
          customTags: omitKeys(s.customTags, remove),
          previewAxes: omitKeys(s.previewAxes, remove),
          featurePrefs: omitKeys(s.featurePrefs, remove),
          metadataCorrections: omitKeys(s.metadataCorrections, remove),
          onlyCorrectedMetadata: false,
          scope: s.scope === "uploaded" ? "all" : s.scope,
        }));
        await saveLocalFontsMeta([]).catch(() => undefined);
        await removeUploadsBatchFromDisk(fonts);
        return ids.length;
      },
      resetLibrary: async () => {
        if (get().uploadBusy) get().cancelUpload();
        cancelDownloadQueue();
        const snap = get();
        const activeIds = Array.from(
          new Set([...snap.activated, ...snap.pendingActivate]),
        );
        const prev = activeIds
          .map((id) => findFont(id, snap.localFonts, snap.googleFonts))
          .filter((f): f is FontRecord => Boolean(f));
        for (const font of prev) {
          evictFamilyPreview(font.family);
        }
        const n = await get().clearLocalFonts();
        deleteLiveAxes(Object.keys(snap.previewAxes));
        set({
          collections: [],
          favorites: [],
          recentIds: [],
          ...withActivated(DEFAULT_ACTIVATED.slice()),
          preview: DEFAULT_PREVIEW,
          scope: "all",
          facet: "",
          query: "",
          selectedId: null,
          inspectorOpen: false,
          customTags: {},
          previewAxes: {},
          featurePrefs: {},
          metadataCorrections: {},
          useCorrectedMetadata: true,
          onlyCorrectedMetadata: false,
          diskHealth: { corrupt: 0, incomplete: 0 },
          ...withSettled([]),
          ...withSessionSettled([]),
        });
        const remainingNonLocal = prev.filter(
          (f) => f.source !== "local" && f.source !== "system",
        );
        if (remainingNonLocal.length) {
          await syncFontsOnSystem(remainingNonLocal, false);
        }
        return n;
      },
    }),
    {
      name: STORAGE_KEY,
      version: 6,
      storage: createJSONStorage(() => persistStorage()),
      skipHydration: true,
      migrate: (persisted, from) => {
        const p = (persisted ?? {}) as Partial<PersistedSlice> & Record<string, unknown>;
        const base: PersistedSlice = {
          favorites: Array.isArray(p.favorites) ? p.favorites : [],
          activated: Array.isArray(p.activated) ? p.activated : [],
          pendingActivate: Array.isArray(p.pendingActivate) ? p.pendingActivate : [],
          pendingDeactivate: [],
          collections: withoutBuiltinFolders(Array.isArray(p.collections) ? p.collections : []),
          fontSets: Array.isArray(p.fontSets) ? p.fontSets : [],
          customTags: p.customTags && typeof p.customTags === "object" ? p.customTags : {},
          localFonts: Array.isArray(p.localFonts) ? p.localFonts : [],
          preview: { ...DEFAULT_PREVIEW, ...(p.preview as PreviewSettings | undefined) },
          previewAxes: p.previewAxes && typeof p.previewAxes === "object" ? p.previewAxes : {},
          scope: (typeof p.scope === "string" ? p.scope : "all") as LibraryScope,
          facet: typeof p.facet === "string" ? (p.facet as LibraryFacet) : "",
          query: typeof p.query === "string" ? p.query : "",
          selectedId: p.selectedId === null || typeof p.selectedId === "string" ? p.selectedId : null,
          inspectorOpen: Boolean(p.inspectorOpen),
          autoHideDuplicates: Boolean(p.autoHideDuplicates),
          ignoredWatchedPaths: Array.isArray(p.ignoredWatchedPaths)
            ? p.ignoredWatchedPaths.filter((x): x is string => typeof x === "string")
            : [],
          recentIds: Array.isArray(p.recentIds) ? p.recentIds.filter((id) => typeof id === "string").slice(0, 40) : [],
          featurePrefs:
            p.featurePrefs && typeof p.featurePrefs === "object" ? p.featurePrefs : {},
          desktopPrefs: coerceDesktopPrefs(p.desktopPrefs),
          metadataCorrections:
            p.metadataCorrections && typeof p.metadataCorrections === "object"
              ? (p.metadataCorrections as Record<string, FontMetadataCorrection>)
              : {},
          useCorrectedMetadata: p.useCorrectedMetadata !== false,
          onlyCorrectedMetadata: Boolean(p.onlyCorrectedMetadata),
        };
        if (from < 3 && isFacetScope(String(base.scope))) {
          base.facet = base.scope as LibraryFacet;
          base.scope = "all";
        }
        if (from < 4 && base.activated.length > 0 && (base.scope === "all" || !base.scope)) {
          base.scope = "activated";
        }
        return base;
      },
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<PersistedSlice>;
        const raw = stripLegacySeedActivation(p.activated ?? current.activated, (p.localFonts ?? current.localFonts).length);
        const known = new Set((p.localFonts ?? current.localFonts).map((f) => f.id));
        for (const f of current.googleFonts) known.add(f.id);
        // Keep `l-` IDs through initial localStorage merge because v5 localFonts arrive asynchronously from IndexedDB.
        const activated = raw.filter((id) => known.has(id) || id.startsWith("g:") || id.startsWith("l-"));
        const pendingActivate = (p.pendingActivate ?? []).filter(
          (id) => (known.has(id) || id.startsWith("g:") || id.startsWith("l-")) && !activated.includes(id),
        );
        return {
          ...current,
          ...p,
          ...withActivated(activated),
          ...withPending(pendingActivate),
          ...withPendingDeactivate([]),
          query: typeof p.query === "string" ? p.query : current.query,
          selectedId: p.selectedId === null || typeof p.selectedId === "string" ? p.selectedId : current.selectedId,
          inspectorOpen: typeof p.inspectorOpen === "boolean" ? p.inspectorOpen : current.inspectorOpen,
          collections: withoutBuiltinFolders(p.collections ?? current.collections),
          fontSets: Array.isArray(p.fontSets) ? p.fontSets : current.fontSets,
          localFonts: (p.localFonts ?? current.localFonts).map((f) => {
            if (f.licenseUserSet) {
              return { ...f, license: coerceLicense(f.license) };
            }
            const names = (p.collections ?? current.collections)
              .filter((c) => c.fontIds.includes(f.id))
              .map((c) => c.name);
            const refined = refineLicense(
              {
                license: f.license ?? "unknown",
                licenseName: f.licenseName,
                fileName: f.fileName,
              },
              { collectionNames: names, fileName: f.fileName },
            );
            return {
              ...f,
              license: refined.license,
              licenseName: refined.licenseName || f.licenseName,
            };
          }),
          preview: {
            ...DEFAULT_PREVIEW,
            ...p.preview,
            sort: p.preview?.sort ?? "name-asc",
            align: p.preview?.align ?? "left",
            italic: Boolean(p.preview?.italic),
          },
          previewAxes: p.previewAxes && typeof p.previewAxes === "object" ? p.previewAxes : {},
          scope: (() => {
            const next = isFacetScope(String(p.scope ?? "")) ? "all" : (p.scope ?? current.scope ?? "all");
            if (activated.length === 0 && next === "activated") return "all";
            if (next === "google") return "gfonts";
            return next;
          })(),
          facet:
            typeof p.facet === "string" && p.facet
              ? (p.facet as LibraryFacet)
              : isFacetScope(String(p.scope ?? ""))
                ? (p.scope as LibraryFacet)
                : "",
          autoHideDuplicates: Boolean(p.autoHideDuplicates),
          ignoredWatchedPaths: Array.isArray(p.ignoredWatchedPaths)
            ? p.ignoredWatchedPaths
            : current.ignoredWatchedPaths,
          duplicateHideIds: p.autoHideDuplicates
            ? familyDuplicateHideIds(p.localFonts ?? current.localFonts, current.googleFonts, current.systemFonts)
            : [],
          recentIds: Array.isArray(p.recentIds) ? p.recentIds.filter((id) => typeof id === "string").slice(0, 40) : current.recentIds,
          featurePrefs: p.featurePrefs && typeof p.featurePrefs === "object" ? p.featurePrefs : current.featurePrefs,
          desktopPrefs: coerceDesktopPrefs(p.desktopPrefs ?? current.desktopPrefs),
          metadataCorrections:
            p.metadataCorrections && typeof p.metadataCorrections === "object"
              ? (p.metadataCorrections as Record<string, FontMetadataCorrection>)
              : current.metadataCorrections,
          useCorrectedMetadata:
            typeof p.useCorrectedMetadata === "boolean"
              ? p.useCorrectedMetadata
              : current.useCorrectedMetadata,
          onlyCorrectedMetadata:
            typeof p.onlyCorrectedMetadata === "boolean"
              ? p.onlyCorrectedMetadata
              : current.onlyCorrectedMetadata,
        };
      },
      partialize: (s): PersistedSlice => ({
        favorites: s.favorites,
        activated:
          bootRestoringIds && bootRestoringIds.length > 0
            ? Array.from(new Set([...s.activated, ...bootRestoringIds]))
            : s.activated,
        pendingActivate: [],
        pendingDeactivate: [],
        collections: s.collections,
        fontSets: s.fontSets,
        customTags: s.customTags,
        // v5: upload catalog lives in IndexedDB (20k × JSON blows localStorage 5MB).
        localFonts: [],
        preview: s.preview,
        previewAxes: s.previewAxes,
        scope: s.scope,
        facet: s.facet,
        query: s.query,
        selectedId: s.selectedId,
        inspectorOpen: s.inspectorOpen,
        autoHideDuplicates: s.autoHideDuplicates,
        ignoredWatchedPaths: s.ignoredWatchedPaths,
        recentIds: s.recentIds,
        featurePrefs: s.featurePrefs,
        desktopPrefs: s.desktopPrefs,
        metadataCorrections: s.metadataCorrections,
        useCorrectedMetadata: s.useCorrectedMetadata,
        onlyCorrectedMetadata: s.onlyCorrectedMetadata,
      }),
    },
  ),
);

bindAxesPersist((axes) => {
  useFontStore.setState({ previewAxes: axes });
});

useFontStore.subscribe((s, prev) => {
  if (s.localFonts !== prev.localFonts) scheduleSaveLocalFontsMeta(s.localFonts);
});

setSystemFontProvider(() => useFontStore.getState().systemFonts);

let cachedActKey: string[] | null = null;
let cachedActLocalsLen = -1;
let cachedActFamilies = new Set<string>();
setActivatedFamilyProvider(() => {
  const s = useFontStore.getState();
  if (s.activated === cachedActKey && s.localFonts.length === cachedActLocalsLen) {
    return cachedActFamilies;
  }
  const out = new Set<string>();
  for (const id of s.activated) {
    if (id.startsWith("g:")) {
      const fam = id.slice(2).trim().toLowerCase();
      if (fam) out.add(fam);
      continue;
    }
    const f = findFont(id, s.localFonts, s.googleFonts);
    if (f?.family) out.add(f.family.trim().toLowerCase());
  }
  cachedActKey = s.activated;
  cachedActLocalsLen = s.localFonts.length;
  cachedActFamilies = out;
  return out;
});



