import { toast } from "sonner";
import {
  forbiddenWatchReason,
  inDesktopShell,
  isManagedFontManagerRoot,
  listWatchFolder,
  pickWatchFolder,
} from "@/lib/desktop/open-fonts";
import { managedDocumentsRoot, syncManagedDocumentsRoot } from "./os-activate";
import { isOwnMarkerOnlyEvent } from "./watch-event-filter.ts";
import {
  findImportGoogleCollisions,
  requestImportCollisionChoice,
} from "./import-collision";
import {
  analyzeImportBatch,
  dedupeWatchedBatch,
  defaultImportSelection,
  filterImportFiles,
  filterOriginPathsByRule,
  normalizeImportFamilyKey,
  originPathsToFileLikes,
  requestImportOptions,
  toSavedImportRule,
  type SavedImportRule,
} from "./import-options";
import { useFontStore } from "./store";

function norm(path: string) {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function underWatch(origin: string, root: string) {
  const a = norm(origin);
  const b = norm(root);
  return a === b || a.startsWith(`${b}/`);
}

let pollTimer = 0;
let lastSig = "";
let inflight = false;
let queued = false;
let started = false;
const unwatchers = new Map<string, () => void>();
/** Tracks already-inspected/skipped watched file signatures (`normPath -> size:mtime` or `size:*`)
 *  so duplicate or filtered files are never re-imported or re-toasted on subsequent polls or restarts. */
const WATCHED_SIGS_KEY = "fonths:watched-handled-sigs-v1";
const MAX_PERSISTED_SIGS = 25_000;
const handledWatchedSigs = new Map<string, string>();
let sigsHydrated = false;
let sigPersistTimer = 0;

function ensureHandledSigsLoaded() {
  if (sigsHydrated || typeof window === "undefined") return;
  sigsHydrated = true;
  try {
    const raw = window.localStorage.getItem(WATCHED_SIGS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string") {
          handledWatchedSigs.set(entry[0], entry[1]);
        }
      }
    }
  } catch {
    /* ignore malformed persisted cache */
  }
}

function flushPersistedWatchedSigs() {
  if (typeof window === "undefined") return;
  if (sigPersistTimer) {
    window.clearTimeout(sigPersistTimer);
    sigPersistTimer = 0;
  }
  try {
    const entries = Array.from(handledWatchedSigs.entries());
    const trimmed = entries.length > MAX_PERSISTED_SIGS ? entries.slice(entries.length - MAX_PERSISTED_SIGS) : entries;
    window.localStorage.setItem(WATCHED_SIGS_KEY, JSON.stringify(trimmed));
  } catch {
    /* quota/private mode */
  }
}

function schedulePersistWatchedSigs() {
  if (typeof window === "undefined") return;
  if (sigPersistTimer) window.clearTimeout(sigPersistTimer);
  sigPersistTimer = window.setTimeout(flushPersistedWatchedSigs, 400);
}

function fileSig(size: number | undefined, mtime?: number) {
  return mtime !== undefined ? `${size ?? 0}:${mtime}` : `${size ?? 0}:*`;
}

export function notifyWoffUnpack(pathsOrNames: string[]): void {
  const woffCount = pathsOrNames.filter((p) => /\.woff2?$/i.test(p)).length;
  if (woffCount <= 0) return;
  toast.info(
    `${woffCount.toLocaleString()} web font${woffCount === 1 ? "" : "s"} (WOFF/WOFF2) ready`,
    {
      id: "woff-unpack-notice",
      description:
        "Fonths losslessly unpacks .woff/.woff2 into temporary desktop copies on activation — your original files stay untouched.",
      duration: 8_000,
    },
  );
}

export async function openWatchedFolderInExplorer(path: string): Promise<void> {
  if (!path) return;
  if (!(await inDesktopShell())) {
    toast.message("Open in Explorer works in the Fonths desktop app", {
      description: path,
    });
    return;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke<string>("open_folder_in_explorer", { path });
  } catch (err) {
    toast.error("Could not open watched folder", {
      description: err instanceof Error ? err.message : String(err ?? "Folder unavailable"),
    });
  }
}

function sigMatches(stored: string | undefined, size: number | undefined, mtime: number | undefined) {
  if (!stored) return false;
  if (stored === `${size ?? 0}:${mtime ?? 0}`) return true;
  return stored === `${size ?? 0}:*`;
}

export function clearWatchedFileMemory(root?: string) {
  ensureHandledSigsLoaded();
  if (!root) {
    handledWatchedSigs.clear();
    flushPersistedWatchedSigs();
    return;
  }
  for (const key of Array.from(handledWatchedSigs.keys())) {
    if (underWatch(key, root)) handledWatchedSigs.delete(key);
  }
  flushPersistedWatchedSigs();
}
let managedUnwatch: (() => void) | null = null;
let managedRootKey = "";
let managedDebounce = 0;
let managedPoll = 0;
let managedVisBound = false;

function signature(paths: string[], sizes: number[], mtimes: number[]) {
  return paths
    .map((path, i) => `${norm(path)}:${sizes[i] ?? 0}:${mtimes[i] ?? 0}`)
    .sort()
    .join("|");
}

export async function addWatchedFolder(): Promise<void> {
  let settledToast = false;
  try {
    const picked = await pickWatchFolder((_dir, name) => {
      toast.loading(`Scanning ${name}…`, {
        id: "watch-folder-op",
        description: "Counting supported font files on disk…",
      });
    });
    if (picked === "web") {
      toast.dismiss("watch-folder-op");
      toast.message("Watch folders need the desktop app", {
        description: "In the desktop app, watched folders link directly on disk. In the browser preview, use Import folder instead.",
      });
      return;
    }
    if (!picked) {
      toast.dismiss("watch-folder-op");
      return;
    }
    if (picked.blocked) {
      toast.dismiss("watch-folder-op");
      toast.message("That folder cannot be watched", { description: picked.blocked });
      return;
    }
    const blocked = forbiddenWatchReason(picked.path);
    if (blocked) {
      toast.dismiss("watch-folder-op");
      toast.message("That folder cannot be watched", { description: blocked });
      return;
    }
    const store = useFontStore.getState();
    const ignoredSet = new Set((store.ignoredWatchedPaths ?? []).map(norm));
    const existing = store.collections.find((c) => c.watchPath && norm(c.watchPath) === norm(picked.path));
    const initialPaths = picked.originPaths.slice();
    const initialSizes = (picked.originSizes ?? []).slice();
    let originPaths: string[] = [];
    let originSizes: number[] = [];
    for (let i = 0; i < initialPaths.length; i += 1) {
      if (ignoredSet.has(norm(initialPaths[i]!))) continue;
      originPaths.push(initialPaths[i]!);
      originSizes.push(initialSizes[i] ?? 0);
    }
    let autoActivate = existing?.autoActivate ?? false;
    let importFilter: SavedImportRule | undefined = existing?.importFilter;
    let skippedByRule = 0;

    if (originPaths.length) {
      // 1. Within-folder smart duplicate detection (identical filename + size across nested subfolders).
      const preLikes = originPathsToFileLikes(originPaths, picked.path, originSizes);
      const deduped = dedupeWatchedBatch(preLikes);
      if (deduped.duplicateCount > 0) {
        originPaths = deduped.keptIndices.map((idx) => originPaths[idx]!);
        originSizes = deduped.keptIndices.map((idx) => originSizes[idx] ?? 0);
        skippedByRule += deduped.duplicateCount;
      }

      const likes = originPathsToFileLikes(originPaths, picked.path, originSizes);
      const otherLocals = store.localFonts.filter((f) => !f.originPath || !underWatch(f.originPath, picked.path));
      const analysis = analyzeImportBatch(likes, otherLocals);
      toast.dismiss("watch-folder-op");
      const selection = await requestImportOptions(analysis, {
        mode: "watch",
        folderLabel: picked.name,
        ...(existing?.importFilter ? { initialRule: existing.importFilter } : {}),
      });
      if (!selection) return;
      const filtered = filterImportFiles(likes, analysis, selection);
      const indexByLike = new Map(likes.map((item, idx) => [item, idx]));
      const keptIdx = filtered.files.map((item) => indexByLike.get(item) ?? -1).filter((i) => i >= 0);
      const keptSet = new Set(keptIdx);
      originPaths = originPaths.filter((_, i) => keptSet.has(i));
      originSizes = originSizes.filter((_, i) => keptSet.has(i));
      skippedByRule += filtered.skippedCount;
      autoActivate = selection.autoActivate;
      importFilter = toSavedImportRule(selection);
      if (originPaths.length) {
        const remainingLikes = originPathsToFileLikes(originPaths, picked.path, originSizes);
        const latest = useFontStore.getState();
        const latestOtherLocals = latest.localFonts.filter((f) => !f.originPath || !underWatch(f.originPath, picked.path));
        const { collisions, collidingFileIndices } = findImportGoogleCollisions(
          remainingLikes,
          latest.googleFonts,
          latest.activatedSet,
          latest.diskFamilySet,
          latestOtherLocals,
          latest.systemFonts,
        );
        if (collisions.length > 0) {
          toast.dismiss("watch-folder-op");
          const choice = await requestImportCollisionChoice(collisions, remainingLikes.length);
          if (choice === "cancel") return;
          if (choice === "skip-colliding") {
            originPaths = originPaths.filter((_, idx) => !collidingFileIndices.has(idx));
            originSizes = originSizes.filter((_, idx) => !collidingFileIndices.has(idx));
            skippedByRule += collidingFileIndices.size;
            const excludedKeys = collisions.map((c) => normalizeImportFamilyKey(c.familyKey)).filter(Boolean);
            const baseRule = importFilter ?? toSavedImportRule(defaultImportSelection(analysis, "watch"));
            importFilter = {
              ...baseRule,
              excludeFamilies: Array.from(new Set([...(baseRule.excludeFamilies ?? []), ...excludedKeys])),
            };
            if (!originPaths.length) {
              settledToast = true;
              toast.message("All colliding fonts skipped", {
                id: "watch-folder-op",
                description: "Skipped watched-folder fonts that matched existing Google, library, or system families.",
              });
              return;
            }
          } else if (choice === "prefer-local") {
            const collidingKeys = new Set(collisions.map((c) => c.familyKey.trim().toLowerCase()));
            const activeCollidingIds = [...latest.googleFonts, ...latestOtherLocals]
              .filter(
                (f) =>
                  collidingKeys.has(f.family.trim().toLowerCase()) &&
                  (latest.activatedSet.has(f.id) || latest.pendingSet.has(f.id)),
              )
              .map((f) => f.id);
            if (activeCollidingIds.length > 0) {
              useFontStore.getState().setActivatedMany(activeCollidingIds, false);
            }
          }
        }
      }
    }

    const id = existing?.id ?? store.addCollection(picked.name);
    store.setCollectionWatch(id, picked.path, autoActivate);
    if (importFilter) {
      store.setCollectionImportFilter(id, importFilter);
    }
    let importCancelled = false;
    store.setScope(`collection:${id}`);
    if (originPaths.length) {
      toast.loading(
        `Linking ${originPaths.length.toLocaleString()} font${originPaths.length === 1 ? "" : "s"} in ${picked.name}…`,
        {
          id: "watch-folder-op",
          description: "Indexing metadata in place…",
        },
      );
      const result = await store.importOriginPaths(originPaths, {
        collectionId: id,
        collectionName: picked.name,
      });
      importCancelled = Boolean(result.cancelled);
      const totalSkipped = skippedByRule + result.duplicates;
      const skippedNote =
        totalSkipped > 0
          ? ` (${totalSkipped.toLocaleString()} duplicate/filtered skipped)`
          : "";
      settledToast = true;
      if (result.cancelled) {
        toast.message(`Incomplete import in ${picked.name}`, {
          id: "watch-folder-op",
          description: `${result.added.toLocaleString()} of ${originPaths.length.toLocaleString()} linked${skippedNote}. Un-imported files were kept pending — use "Sync / Finish import" anytime to load the rest.`,
        });
      } else {
        toast.success(`Watching ${picked.name}`, {
          id: "watch-folder-op",
          description: `${result.added.toLocaleString()} typeface${result.added === 1 ? "" : "s"} linked in place${skippedNote}. Files stay in that folder; auto-activate is ${autoActivate ? "on" : "off"}.`,
        });
        if (result.added > 0) notifyWoffUnpack(originPaths);
      }
      // On incomplete/cancelled imports, only record explicitly skipped/filtered files plus
      // waves already processed so remaining un-imported files stay eligible on Sync / Finish import.
      ensureHandledSigsLoaded();
      const keepOriginSet = new Set(originPaths.map(norm));
      const processedSet = new Set((result.processedPaths ?? []).map(norm));
      for (let i = 0; i < initialPaths.length; i += 1) {
        const key = norm(initialPaths[i]!);
        if (!result.cancelled || !keepOriginSet.has(key) || processedSet.has(key)) {
          handledWatchedSigs.set(key, fileSig(initialSizes[i]));
        }
      }
      schedulePersistWatchedSigs();
    } else {
      ensureHandledSigsLoaded();
      settledToast = true;
      toast.message(`Watching ${picked.name}`, {
        id: "watch-folder-op",
        description: "No matching font files yet. New fonts dropped into that folder will appear automatically.",
      });
      for (let i = 0; i < initialPaths.length; i += 1) {
        handledWatchedSigs.set(norm(initialPaths[i]!), fileSig(initialSizes[i]));
      }
      schedulePersistWatchedSigs();
    }
    lastSig = "";
    void bindNativeWatch();
    if (!importCancelled) {
      void refreshWatchedFolders();
    }
  } finally {
    if (!settledToast) {
      toast.dismiss("watch-folder-op");
    }
  }
}

/** Force a clean rescan of a watched folder (picks up any un-imported files left after Cancel/partial import or disk updates). */
export async function rescanWatchedFolder(collectionId: string): Promise<void> {
  if (!(await inDesktopShell())) return;
  const store = useFontStore.getState();
  const folder = store.collections.find((c) => c.id === collectionId && c.watchPath);
  if (!folder?.watchPath) return;
  const root = folder.watchPath;
  const before = store.localFonts.filter((f) => f.originPath && underWatch(f.originPath, root)).length;
  clearWatchedFileMemory(root);
  lastSig = "";
  toast.loading(`Syncing ${folder.name}…`, {
    id: "watch-folder-op",
    description: "Checking watched folder for new or remaining font files…",
  });
  try {
    await refreshWatchedFolders();
    const after = useFontStore
      .getState()
      .localFonts.filter((f) => f.originPath && underWatch(f.originPath, root)).length;
    const delta = after - before;
    if (delta > 0) {
      toast.success(`Synced ${folder.name}`, {
        id: "watch-folder-op",
        description: `Linked +${delta.toLocaleString()} additional typeface${delta === 1 ? "" : "s"} (${after.toLocaleString()} total). Files stay in place.`,
      });
    } else {
      toast.message(`${folder.name} is up to date`, {
        id: "watch-folder-op",
        description: `All matching font files (${after.toLocaleString()}) are already linked.`,
      });
    }
  } catch {
    toast.dismiss("watch-folder-op");
  }
}

/** Re-open Smart Import rules for an existing Watched Folder and apply updated filter rules cleanly (never deletes files on disk). */
export async function editWatchedFolderRules(collectionId: string): Promise<void> {
  if (!(await inDesktopShell())) return;
  const store = useFontStore.getState();
  const folder = store.collections.find((c) => c.id === collectionId && c.watchPath);
  if (!folder?.watchPath) return;
  const root = folder.watchPath;

  toast.loading(`Scanning ${folder.name}…`, {
    id: "watch-folder-op",
    description: "Reading font files on disk…",
  });
  let listed: Awaited<ReturnType<typeof listWatchFolder>>;
  try {
    listed = await listWatchFolder(root);
  } finally {
    toast.dismiss("watch-folder-op");
  }
  if (!listed.paths.length) {
    toast.message(`${folder.name} has no font files yet`);
    return;
  }

  const likes = originPathsToFileLikes(listed.paths, root, listed.sizes);
  const otherLocals = store.localFonts.filter((f) => !f.originPath || !underWatch(f.originPath, root));
  const analysis = analyzeImportBatch(likes, otherLocals);
  const selection = await requestImportOptions(analysis, {
    mode: "watch",
    folderLabel: folder.name,
    initialRule: folder.importFilter,
  });
  if (!selection) return;

  const nextRule: SavedImportRule = {
    ...toSavedImportRule(selection),
  };
  store.setCollectionImportFilter(folder.id, nextRule);
  store.setCollectionAutoActivate(folder.id, selection.autoActivate);

  const keptPaths = filterOriginPathsByRule(listed.paths, root, nextRule, otherLocals, listed.sizes);
  const keptSet = new Set(keptPaths.map(norm));
  const curState = useFontStore.getState();
  const otherWatchRoots = curState.collections
    .filter((c) => c.id !== folder.id && c.watchPath)
    .map((c) => c.watchPath!);
  const toDrop = curState.localFonts.filter(
    (f) => f.originPath && underWatch(f.originPath, root) && !keptSet.has(norm(f.originPath)),
  );
  const unlinkOnlyIds = new Set<string>();
  const dropIds: string[] = [];
  for (const f of toDrop) {
    if (f.originPath && otherWatchRoots.some((r) => underWatch(f.originPath!, r))) {
      unlinkOnlyIds.add(f.id);
    } else {
      dropIds.push(f.id);
    }
  }
  if (unlinkOnlyIds.size) {
    useFontStore.setState((s) => ({
      collections: s.collections.map((c) =>
        c.id === folder.id
          ? { ...c, fontIds: c.fontIds.filter((fid) => !unlinkOnlyIds.has(fid)) }
          : c,
      ),
    }));
  }

  let removed = 0;
  if (dropIds.length) {
    removed = await useFontStore
      .getState()
      .removeLocalFontsBatch(dropIds, { deleteFromDisk: false });
  }
  const totalUnlinked = removed + unlinkOnlyIds.size;
  clearWatchedFileMemory(root);
  lastSig = "";
  await refreshWatchedFolders();
  toast.success(`Updated import rules for ${folder.name}`, {
    description: totalUnlinked > 0
      ? `Removed ${totalUnlinked.toLocaleString()} filtered face${totalUnlinked === 1 ? "" : "s"} from this watched folder (files stay untouched on disk).`
      : "Re-synced watched folder with updated rules.",
  });
}

export async function refreshWatchedFolders(): Promise<void> {
  if (inflight) {
    queued = true;
    return;
  }
  if (!(await inDesktopShell())) return;
  ensureHandledSigsLoaded();
  inflight = true;
  try {
    const { collections, localFonts, ignoredWatchedPaths, importOriginPaths, removeLocalFontsBatch } = useFontStore.getState();
    const ignoredSet = new Set((ignoredWatchedPaths ?? []).map(norm));
    const watched = collections.filter((c) => c.watchPath);
    if (!watched.length) return;
    const allOrigins: string[] = [];
    const allSizes: number[] = [];
    const allMtimes: number[] = [];
    for (const folder of watched) {
      // If user stopped watching this folder while a refresh was running, skip it immediately.
      if (!useFontStore.getState().collections.some((c) => c.id === folder.id && c.watchPath)) {
        continue;
      }
      const root = folder.watchPath!;
      if (isManagedFontManagerRoot(root)) {
        // Never treat managed store as a watch folder — sync library from Documents instead.
        await syncManagedDocumentsRoot();
        continue;
      }
      const blocked = forbiddenWatchReason(root);
      if (blocked) continue;
      const listed = await listWatchFolder(root);
      if (!useFontStore.getState().collections.some((c) => c.id === folder.id && c.watchPath)) {
        continue;
      }
      allOrigins.push(...listed.paths);
      allSizes.push(...listed.sizes);
      allMtimes.push(...listed.mtimes);
      const known = localFonts.filter((f) => f.originPath && underWatch(f.originPath, root));
      // A TTC/OTC path holds one record per face.
      const knownByPath = new Map<string, typeof known>();
      for (const f of known) {
        const key = norm(f.originPath!);
        knownByPath.set(key, [...(knownByPath.get(key) ?? []), f]);
      }
      const freshPaths: string[] = [];
      const freshSizes: number[] = [];
      const freshMtimes: number[] = [];
      const replaceIds: string[] = [];
      const linkExistingIds: string[] = [];
      const currentFolderIds = new Set(folder.fontIds);
      for (let i = 0; i < listed.paths.length; i += 1) {
        const origin = listed.paths[i]!;
        const key = norm(origin);
        const curSig = fileSig(listed.sizes[i], listed.mtimes[i]);
        if (ignoredSet.has(key)) {
          handledWatchedSigs.set(key, curSig);
          continue;
        }
        const prev = knownByPath.get(key) ?? [];
        const prevHandledSig = handledWatchedSigs.get(key);
        const mtimeChanged =
          Boolean(prevHandledSig) &&
          !prevHandledSig!.endsWith(":*") &&
          Boolean(listed.mtimes[i]) &&
          prevHandledSig !== curSig;
        if (prev.length && (prev[0]!.fileSize ?? 0) === listed.sizes[i] && !mtimeChanged) {
          handledWatchedSigs.set(key, curSig);
          for (const face of prev) {
            if (!currentFolderIds.has(face.id)) linkExistingIds.push(face.id);
          }
          continue;
        }
        // Skip unchanged files that were already inspected/skipped as duplicates or filtered out.
        if (!prev.length && sigMatches(prevHandledSig, listed.sizes[i], listed.mtimes[i])) {
          handledWatchedSigs.set(key, curSig);
          continue;
        }
        for (const face of prev) replaceIds.push(face.id);
        freshPaths.push(origin);
        freshSizes.push(listed.sizes[i] ?? 0);
        freshMtimes.push(listed.mtimes[i] ?? 0);
      }
      if (linkExistingIds.length) {
        const allLocals = useFontStore.getState().localFonts;
        const allowedSet = folder.importFilter
          ? new Set(
              filterOriginPathsByRule(
                listed.paths,
                root,
                folder.importFilter,
                allLocals,
                listed.sizes,
              ).map(norm),
            )
          : null;
        const filteredLinkIds = allowedSet
          ? linkExistingIds.filter((fid) => {
              const rec = known.find((f) => f.id === fid);
              return Boolean(rec?.originPath && allowedSet.has(norm(rec.originPath)));
            })
          : linkExistingIds;
        if (filteredLinkIds.length) {
          useFontStore.setState((s) => ({
            collections: s.collections.map((c) =>
              c.id === folder.id
                ? { ...c, fontIds: Array.from(new Set([...c.fontIds, ...filteredLinkIds])) }
                : c,
            ),
          }));
        }
      }
      if (replaceIds.length) {
        await removeLocalFontsBatch(replaceIds, { deleteFromDisk: false });
      }
      let dedupedFresh = freshPaths;
      let dedupedSizes = freshSizes;
      if (freshPaths.length > 1) {
        const waveLikes = originPathsToFileLikes(freshPaths, root, freshSizes);
        const deduped = dedupeWatchedBatch(waveLikes);
        if (deduped.duplicateCount > 0) {
          dedupedFresh = deduped.keptIndices.map((idx) => freshPaths[idx]!);
          dedupedSizes = deduped.keptIndices.map((idx) => freshSizes[idx] ?? 0);
        }
      }
      const filteredFresh =
        dedupedFresh.length && folder.importFilter
          ? filterOriginPathsByRule(dedupedFresh, root, folder.importFilter, useFontStore.getState().localFonts, dedupedSizes)
          : dedupedFresh;
      const filteredSet = new Set(filteredFresh.map(norm));
      if (
        filteredFresh.length &&
        useFontStore.getState().collections.some((c) => c.id === folder.id && c.watchPath)
      ) {
        const latest = useFontStore.getState();
        const latestOtherLocals = latest.localFonts.filter(
          (f) => !f.originPath || !underWatch(f.originPath, root),
        );
        const dropLikes = originPathsToFileLikes(filteredFresh, root);
        const { collisions } = findImportGoogleCollisions(
          dropLikes,
          latest.googleFonts,
          latest.activatedSet,
          latest.diskFamilySet,
          latestOtherLocals,
          latest.systemFonts,
        );
        const result = await importOriginPaths(filteredFresh, {
          collectionId: folder.id,
          collectionName: folder.name,
          focusCollection: false,
        });
        const processedSet = new Set((result.processedPaths ?? []).map(norm));
        for (let i = 0; i < freshPaths.length; i += 1) {
          const key = norm(freshPaths[i]!);
          if (!filteredSet.has(key) || !result.cancelled || processedSet.has(key)) {
            handledWatchedSigs.set(key, fileSig(freshSizes[i], freshMtimes[i]));
          }
        }
        if (result.added > 0) {
          notifyWoffUnpack(filteredFresh);
          const addedSet = new Set(filteredFresh.map(norm));
          const extras: [string, string][] = [];
          const seenFam = new Set<string>();
          for (const f of useFontStore.getState().localFonts) {
            if (!f.originPath || !addedSet.has(norm(f.originPath))) continue;
            const famKey = f.family.trim().toLowerCase();
            if (!famKey || seenFam.has(famKey)) continue;
            seenFam.add(famKey);
            extras.push([f.family, f.originPath]);
          }
          if (extras.length) {
            void import("./native-parse").then(({ indexDownloadedMetadata }) =>
              indexDownloadedMetadata(extras).then((rows) => {
                if (rows?.length) useFontStore.getState().applyBulkMetadataIndex(rows);
              }),
            );
          }
        }
        if (result.duplicates > 0 && !latest.autoHideDuplicates) {
          toast.message(
            `${result.duplicates} duplicate file${result.duplicates === 1 ? "" : "s"} skipped in ${folder.name}`,
            { id: `watch-dup-${folder.id}` },
          );
        }
        if (collisions.length > 0 && result.added > 0 && !latest.autoHideDuplicates) {
          toast.message(
            `${collisions.length} new file${collisions.length === 1 ? "" : "s"} in ${folder.name} share a family with existing fonts`,
            {
              id: `watch-collision-${folder.id}`,
              description: "Check the Duplicates tab to hide or resolve overlapping families.",
            },
          );
        }
      } else {
        for (let i = 0; i < freshPaths.length; i += 1) {
          handledWatchedSigs.set(norm(freshPaths[i]!), fileSig(freshSizes[i], freshMtimes[i]));
        }
      }
    }
    schedulePersistWatchedSigs();
    const sig = signature(allOrigins, allSizes, allMtimes);
    if (sig === lastSig) return;
    lastSig = sig;
    const live = new Set(allOrigins.map(norm));
    const staleIds = useFontStore
      .getState()
      .localFonts.filter(
        (f) =>
          f.originPath &&
          watched.some((w) => underWatch(f.originPath!, w.watchPath!)) &&
          !live.has(norm(f.originPath)),
      )
      .map((f) => f.id);
    if (staleIds.length) {
      await removeLocalFontsBatch(staleIds, { deleteFromDisk: false });
    }
  } finally {
    inflight = false;
    if (queued) {
      queued = false;
      void refreshWatchedFolders();
    }
  }
}

async function bindNativeWatch() {
  if (!(await inDesktopShell())) return;
  const watched = useFontStore
    .getState()
    .collections.filter((c) => c.watchPath && !forbiddenWatchReason(c.watchPath));
  const live = new Set(watched.map((c) => norm(c.watchPath!)));
  for (const [key, stop] of unwatchers) {
    if (live.has(key)) continue;
    try {
      stop();
    } catch {
      /* ignore */
    }
    unwatchers.delete(key);
  }
  if (!watched.length) return;
  try {
    const { watch } = await import("@tauri-apps/plugin-fs");
    let debounce = 0;
    const kick = () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => void refreshWatchedFolders(), 280);
    };
    for (const folder of watched) {
      const key = norm(folder.watchPath!);
      if (unwatchers.has(key)) continue;
      try {
        const stop = await watch(folder.watchPath!, () => kick(), {
          delayMs: 280,
          recursive: true,
        });
        unwatchers.set(key, stop);
      } catch {
        /* installer without fs watch — poll instead */
      }
    }
  } catch {
    /* website bundle */
  }
}


function kickManagedSync() {
  window.clearTimeout(managedDebounce);
  managedDebounce = window.setTimeout(() => {
    void syncManagedDocumentsRoot();
  }, 320);
}

/** App-owned live sync for Documents\Font Manager. Not a user watch folder —
 * forbiddenWatch still blocks picking this root / Windows Fonts. */
async function bindManagedRootWatch() {
  if (!(await inDesktopShell())) return;
  const root = await managedDocumentsRoot();
  if (!root) return;
  // Only the managed Documents store — never Windows Fonts.
  const n = root.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (n.includes("/windows/fonts")) return;
  if (
    !isManagedFontManagerRoot(root) &&
    !n.endsWith("/documents/fonths") &&
    !n.endsWith("/documents/font manager") &&
    !n.endsWith("/documents/font%20manager")
  ) {
    return;
  }
  const key = norm(root);
  if (managedUnwatch && managedRootKey === key) return;
  if (managedUnwatch) {
    try {
      managedUnwatch();
    } catch {
      /* ignore */
    }
    managedUnwatch = null;
  }
  managedRootKey = key;
  try {
    const { watch } = await import("@tauri-apps/plugin-fs");
    managedUnwatch = await watch(root, (ev) => {
      if (isOwnMarkerOnlyEvent(ev)) return;
      kickManagedSync();
    }, {
      delayMs: 320,
      recursive: true,
    });
  } catch {
    /* installer without fs watch — poll below */
  }
  const tickManagedPoll = () => {
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const native = Boolean(managedUnwatch);
    const ms = hidden ? 45_000 : native ? 25_000 : 10_000;
    window.clearInterval(managedPoll);
    managedPoll = window.setInterval(() => void syncManagedDocumentsRoot(), ms);
  };
  tickManagedPoll();
  if (typeof document !== "undefined" && !managedVisBound) {
    managedVisBound = true;
    document.addEventListener("visibilitychange", () => {
      tickManagedPoll();
      if (document.visibilityState === "visible") void syncManagedDocumentsRoot();
    });
  }
}

export function startWatchPolling() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.setTimeout(() => {
    void bindManagedRootWatch();
    void syncManagedDocumentsRoot();
    void bindNativeWatch();
    void refreshWatchedFolders();
    const tick = () => {
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      const native = unwatchers.size > 0;
      const ms = hidden ? 30_000 : native ? 20_000 : 8_000;
      window.clearInterval(pollTimer);
      pollTimer = window.setInterval(() => void refreshWatchedFolders(), ms);
    };
    tick();
    document.addEventListener("visibilitychange", () => {
      tick();
      if (document.visibilityState === "visible") void refreshWatchedFolders();
    });
  }, 1500);
}
