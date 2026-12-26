import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { coerceDesktopPrefs, DEFAULT_DESKTOP_PREFS } from "../../src/lib/desktop/prefs.ts";
import {
  buildLibraryBackup,
  FONTHS_BACKUP_VERSION,
  mergeLibraryBackupState,
  parseLibraryBackup,
} from "../../src/lib/fonts/backup-schema.ts";
import {
  filterOutSystemFontCollisions,
  findSystemFontCollision,
} from "../../src/lib/fonts/system-collision.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

test("system-collision: single & bulk helpers detect C:\\Windows\\Fonts matches without blocking other fonts", () => {
  const sysFonts = [
    {
      id: "sys:arial",
      family: "Arial",
      fullName: "Arial",
      source: "system",
      category: "sans",
      weights: [400, 700],
      italic: false,
      variable: false,
      tags: [],
      popularity: 0,
      license: "commercial",
    },
    {
      id: "sys:segoe-ui",
      family: "Segoe UI",
      fullName: "Segoe UI",
      source: "system",
      category: "sans",
      weights: [400, 600],
      italic: false,
      variable: true,
      tags: [],
      popularity: 0,
      license: "commercial",
    },
  ];
  const localArial = {
    id: "l-arial",
    family: "  arial ",
    fullName: "Arial Rounded / Local",
    source: "local",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 0,
    license: "unknown",
  };
  const googleInter = {
    id: "g:inter",
    family: "Inter",
    source: "google",
    catalog: "google",
    category: "sans",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 1,
    license: "free",
  };

  assert.equal(findSystemFontCollision(localArial, sysFonts)?.id, "sys:arial");
  assert.equal(findSystemFontCollision(googleInter, sysFonts), null);
  assert.equal(findSystemFontCollision(sysFonts[0], sysFonts), null);

  const split = filterOutSystemFontCollisions([localArial, googleInter], sysFonts);
  assert.deepEqual(
    split.safe.map((f) => f.id),
    ["g:inter"],
  );
  assert.deepEqual(
    split.skipped.map((f) => f.id),
    ["l-arial"],
  );
});

test("backup-schema: preserves ignoredWatchedPaths & metadataCorrections while keeping old backups valid", () => {
  assert.equal(DEFAULT_DESKTOP_PREFS.neverPromptFontCacheRestart, false);
  assert.equal(coerceDesktopPrefs({ neverPromptFontCacheRestart: true }).neverPromptFontCacheRestart, true);

  const built = buildLibraryBackup({
    favorites: ["g:inter"],
    collections: [],
    fontSets: [],
    customTags: {},
    featurePrefs: {},
    previewAxes: {},
    ignoredWatchedPaths: ["D:\\Fonts\\Duplicate.ttf"],
    metadataCorrections: {
      "l-abc": {
        category: "serif",
        foundry: "Independent",
        source: "manual",
        updatedAt: 1700000000000,
      },
    },
    useCorrectedMetadata: false,
    autoHideDuplicates: true,
    desktopPrefs: { ...DEFAULT_DESKTOP_PREFS, neverPromptFontCacheRestart: true },
  });

  const reparsed = parseLibraryBackup(JSON.stringify(built));
  assert.deepEqual(reparsed.ignoredWatchedPaths, ["D:\\Fonts\\Duplicate.ttf"]);
  assert.equal(reparsed.metadataCorrections?.["l-abc"]?.foundry, "Independent");
  assert.equal(reparsed.useCorrectedMetadata, false);
  assert.equal(reparsed.desktopPrefs.neverPromptFontCacheRestart, true);

  const legacyJson = JSON.stringify({
    version: FONTHS_BACKUP_VERSION,
    app: "Fonths",
    exportedAt: "2026-01-01T00:00:00.000Z",
    favorites: ["g:roboto"],
    collections: [],
    customTags: {},
    featurePrefs: {},
    autoHideDuplicates: false,
    desktopPrefs: { closeToTray: true, startWithWindows: false },
  });
  const legacyParsed = parseLibraryBackup(legacyJson);
  const merged = mergeLibraryBackupState(built, legacyParsed);
  assert.deepEqual(merged.ignoredWatchedPaths, ["D:\\Fonts\\Duplicate.ttf"]);
  assert.equal(merged.metadataCorrections["l-abc"]?.category, "serif");
  assert.equal(merged.useCorrectedMetadata, false);
  assert.equal(merged.favorites.length, 2);
});

test("FontCache restart is never silent and exposes Accept/Decline + Diagnostics Health controls", () => {
  const deleteOps = read("src-tauri/src/delete_ops.rs");
  assert.ok(!deleteOps.includes("restart_font_cache"), "delete_ops must never silently restart FontCache");

  const fontCacheRs = read("src-tauri/src/font_cache.rs");
  assert.ok(!fontCacheRs.includes("restart_font_cache_for_unlock"), "font_cache cleaner must not silently restart FontCache");
  assert.match(fontCacheRs, /restarted_windows_font_cache\s*=\s*false/);
  assert.match(fontCacheRs, /cleanable_cache_files/);
  assert.match(fontCacheRs, /blocked_cache_files/);
  assert.match(fontCacheRs, /font_cache_service_status/);

  const settings = read("src/components/font-studio/desktop-settings.tsx");
  assert.match(settings, /never-prompt-fontcache-switch/);
  assert.match(settings, /diagnostics-health-badge/);
  assert.match(settings, /manual-restart-fontcache-btn/);
  assert.match(settings, /optimize-library-confirm-dialog/);
  assert.match(settings, /RAM caches:/);

  const restartDialog = read("src/components/font-studio/font-cache-restart-dialog.tsx");
  assert.match(restartDialog, /font-cache-restart-decline/);
  assert.match(restartDialog, /font-cache-restart-accept/);

  const hooks = read("src-tauri/windows/hooks.nsh");
  assert.match(hooks, /FonthsAutoStart/);
  assert.match(hooks, /FontManagerAutoStart/);
  assert.match(hooks, /Startup\\Fonths\.cmd/);

  const libRs = read("src-tauri/src/lib.rs");
  assert.match(libRs, /LAST_STARTUP_STATE/);
  assert.match(libRs, /remove_startup_entries_headless/);
  assert.match(libRs, /force_startup_sync/);
});

test("Pre-ship safeguards: no silent FontCache restart, swap guard, l- drag-drop, offline watch, and cache eviction", () => {
  const modRs = read("src-tauri/src/activate/mod.rs");
  const cacheHygieneRs = read("src-tauri/src/activate/cache_hygiene.rs");
  const flushStart = cacheHygieneRs.indexOf("pub fn flush_font_cache_blocking");
  assert.ok(flushStart >= 0, "flush_font_cache_blocking must exist in cache_hygiene.rs");
  const flushSlice = cacheHygieneRs.slice(flushStart, flushStart + 350);
  assert.ok(
    !flushSlice.includes("restart_font_cache_service"),
    "flush_font_cache_blocking must not silently restart Windows FontCache",
  );
  assert.match(flushSlice, /sandbox_root\(\)\.is_some\(\)/);

  const singleRemoveStart = modRs.indexOf("pub fn remove_library_file");
  assert.ok(singleRemoveStart >= 0);
  const singleRemoveSlice = modRs.slice(singleRemoveStart, singleRemoveStart + 650);
  assert.match(singleRemoveSlice, /font_protocol::evict_path/);
  assert.match(singleRemoveSlice, /renderer::evict_path/);

  const restartCalls =
    (modRs.match(/winfont::restart_font_cache_service\(/g) ?? []).length +
    (cacheHygieneRs.match(/winfont::restart_font_cache_service\(/g) ?? []).length;
  assert.equal(restartCalls, 1, "restart_font_cache_service may only be called from explicit restart_windows_font_cache");

  const sessionRs = read("src-tauri/src/activate/session.rs");
  assert.match(sessionRs, /format_lock_holder_infos\(&infos\)/);

  const rendererRs = read("src-tauri/src/renderer.rs");
  assert.match(rendererRs, /const FONT_CACHE_MAX_BYTES:\s*usize\s*=\s*384\s*\*\s*1024\s*\*\s*1024/, "renderer cache should enforce a 384 MB high-water cap");
  assert.match(rendererRs, /pub fn cache_bytes\(\)/);

  const fontProtocolRs = read("src-tauri/src/font_protocol.rs");
  assert.match(fontProtocolRs, /const FONT_CACHE_MAX_BYTES:\s*usize\s*=\s*256\s*\*\s*1024\s*\*\s*1024/, "font:// protocol cache should enforce a 256 MB high-water cap");
  assert.match(fontProtocolRs, /allowed_cors_origin/, "font:// protocol should restrict CORS origins");
  assert.match(fontProtocolRs, /pub fn cache_bytes\(\)/);

  const storeTs = read("src/lib/fonts/store.ts");
  const swapStart = storeTs.indexOf("swapActivateFont: (id, opts)");
  assert.ok(swapStart >= 0);
  const swapSlice = storeTs.slice(swapStart, swapStart + 550);
  assert.match(swapSlice, /findSystemFontCollision/);
  assert.match(swapSlice, /requestSystemFontCollisionChoice/);

  const folderTree = read("src/components/font-studio/folder-tree.tsx");
  assert.match(folderTree, /fontId\.startsWith\("l-"\)/);
  assert.match(folderTree, /if \(isFolder\)/);

  const watchFolder = read("src/lib/fonts/watch-folder.ts");
  const editRulesStart = watchFolder.indexOf("export async function editWatchedFolderRules");
  assert.ok(editRulesStart >= 0);
  const editRulesSlice = watchFolder.slice(editRulesStart, editRulesStart + 700);
  assert.match(editRulesSlice, /listed\.exists === false/);
  assert.match(watchFolder, /anyReconnected/);
  assert.match(watchFolder, /if \(anyReconnected\)\s*\{\s*void bindNativeWatch\(\);/s);

  const activateToggle = read("src/components/font-studio/activate-toggle.tsx");
  assert.match(activateToggle, /Prefer static fonts is ON/);
});
