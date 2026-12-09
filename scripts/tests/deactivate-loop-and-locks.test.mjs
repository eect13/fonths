import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readTsModule } from "../lib/read-source.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const osActivate = readTsModule(root, "src/lib/fonts/os-activate.ts");
const watchFolder = readTsModule(root, "src/lib/fonts/watch-folder.ts");
const store = readTsModule(root, "src/lib/fonts/store.ts");

function loadShouldReplace() {
  const start = watchFolder.indexOf("export function shouldReplaceOnMtimeChange(");
  const end = watchFolder.indexOf("async function enrichLikesWithNativeHeaders(");
  assert.ok(start >= 0 && end > start, "shouldReplaceOnMtimeChange helper must exist");
  const js = stripTypeScriptTypes(
    watchFolder.slice(start, end).replace("export function", "function"),
    { mode: "strip" },
  );
  return new Function(`${js}\nreturn shouldReplaceOnMtimeChange;`)();
}

test("watched folder mtime change with identical SHA-256 skips re-import/replace", () => {
  const shouldReplace = loadShouldReplace();
  assert.equal(shouldReplace("abc123", "ABC123"), false);
  assert.equal(shouldReplace("abc123", "def456"), true);
  assert.equal(shouldReplace(undefined, "abc123"), true);
  assert.equal(shouldReplace("abc123", undefined), true);
});

test("os-activate serializes concurrent deactivates and uses tokens on remove completion", () => {
  assert.match(
    osActivate,
    /if\s*\(\s*job\.running\s*\|\|\s*job\.paused\s*\)\s*\{\s*await dropDownloadFamilies/,
    "uninstallFontOnSystem must queue into removeQueue when any job or remove batch is active",
  );
  assert.match(
    osActivate,
    /const busyAny = job\.running \|\| job\.paused \|\| removeBatchIds\.length > 0 \|\| removeWorkerActive;/,
    "syncFontsOnSystem must not clobber an active remove batch",
  );
  assert.match(
    osActivate,
    /removeBatchTokens\.slice\(0, p\.done\)/,
    "cancelled bulk remove fallback must use per-cut removeBatchTokens instead of whole family names",
  );
  assert.match(
    osActivate,
    /if \(started === 0\)/,
    "syncFontsOnSystem must handle synchronous unload when bulk download/register owns progress",
  );
  assert.match(
    store,
    /await unloadFontsSyncOnSystem\(rivals\)/,
    "swapActivateFont must await synchronous GDI unload before activating rival font",
  );
});
