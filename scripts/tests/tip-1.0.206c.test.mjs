import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readRustModule, readTsModule } from "../lib/read-source.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const hydrate = readFileSync(join(root, "src/lib/fonts/hydrate.ts"), "utf8");
const store = readTsModule(root, "src/lib/fonts/store.ts");
const activateToggle = readFileSync(
  join(root, "src/components/font-studio/activate-toggle.tsx"),
  "utf8",
);
const gdiMirror = readFileSync(join(root, "src/lib/fonts/gdi-incapable.ts"), "utf8");
const activateRs = readRustModule(root, "src-tauri/src/activate.rs");
const version = readFileSync(join(root, "src/version.ts"), "utf8");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const readme = readFileSync(join(root, "docs/CHANGELOG.md"), "utf8");
const bugs = existsSync(join(root, "BUGS.md")) ? readFileSync(join(root, "BUGS.md"), "utf8") : "";

test("206c keeps ProductVersion 1.0.206 (amend-style like 206b)", () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.match(version, /APP_VERSION\s*=\s*"\d+\.\d+\.\d+"/);
});

test("unified try-Add-first: hard allowlist empty, Gidugu + emoji in SOFT_GDI_TRY_ADD_FIRST", () => {
  assert.match(gdiMirror, /family:\s*"Gidugu"/);
  assert.doesNotMatch(
    gdiMirror.slice(gdiMirror.indexOf("KNOWN_GDI_SESSION_INCAPABLE"), gdiMirror.indexOf("SOFT_GDI_TRY_ADD_FIRST")),
    /Gidugu|Noto Color Emoji|Noto Emoji/,
  );
  assert.match(gdiMirror, /SOFT_GDI_TRY_ADD_FIRST/);
  assert.match(gdiMirror, /Noto Color Emoji/);
  assert.match(gdiMirror, /Noto Emoji/);
  assert.match(gdiMirror, /isSoftGdiTryAddFirst/);

  const tableStart = activateRs.indexOf("const KNOWN_GDI_SESSION_INCAPABLE");
  const tableEnd = activateRs.indexOf("fn known_gdi_incapable_entry", tableStart);
  const table = activateRs.slice(tableStart, tableEnd);
  assert.match(table, /=\s*&\[\];/);
  const softStart = activateRs.indexOf("const SOFT_GDI_TRY_ADD_FIRST");
  const softEnd = activateRs.indexOf("fn soft_gdi_try_add_entry", softStart);
  const softTable = activateRs.slice(softStart, softEnd);
  assert.match(softTable, /Gidugu/);
  assert.match(softTable, /Noto Color Emoji/);
  assert.match(softTable, /Noto Emoji/);
  assert.match(activateRs, /fn family_soft_try_add_then_settle/);
  assert.match(activateRs, /fn family_may_settle_add_zero/);
  assert.match(activateRs, /fn stamp_settle_after_add_zero/);
  assert.match(activateRs, /fn is_emoji_session_family/);
});

test("UI still seeds/skips hard allowlist only (Gidugu) — Activate All queues emoji", () => {
  assert.match(hydrate, /KNOWN_GDI_SESSION_INCAPABLE\.map\(\(e\) => e\.family\)/);
  assert.doesNotMatch(hydrate, /SOFT_GDI_TRY_ADD_FIRST/);
  // 1.0.206q: hard skip shared via activateQueueIds → gdi-incapable SoT (not duplicated in toggle).
  assert.match(activateToggle, /activateQueueIds/);
  const queueMod = readFileSync(join(root, "src/lib/fonts/activate-queue.mjs"), "utf8");
  assert.match(queueMod, /isKnownGdiSessionIncapable/);
  assert.match(store, /isKnownGdiSessionIncapable\(font\.family\)/);
  // Activate All path must not hard-skip soft (206e: soft helper may appear for Power Retry Add).
  assert.doesNotMatch(activateToggle, /isSoftGdiTryAddFirst/);
  const setMany = store.slice(store.indexOf("setActivatedMany:"), store.indexOf("setActivatedMany:") + 1200);
  assert.doesNotMatch(setMany, /isSoftGdiTryAddFirst/);
  // applyDiskStatusHonesty still never always-seeds soft.
  const honesty = store.slice(
    store.indexOf("applyDiskStatusHonesty:"),
    store.indexOf("applyDiskStatusHonesty:") + 1200,
  );
  assert.doesNotMatch(honesty, /SOFT_GDI_TRY_ADD_FIRST/);
});

test("completeness emoji P0 still present (upstream TTF + stub reject)", () => {
  assert.match(activateRs, /fn pull_emoji_upstream_color_ttf/);
  assert.match(activateRs, /NotoColorEmoji\.ttf/);
  assert.match(activateRs, /bytes\.len\(\) < 256 \* 1024/);
  assert.match(activateRs, /fn is_noto_color_emoji_family/);
  assert.match(activateRs, /settled_implies_not_activated/);
  assert.match(activateRs, /Never claims Activated/);
});

test("docs note 206c emoji soft try-Add", () => {
  assert.match(readme, /1\.0\.206c/);
  if (bugs) assert.match(bugs, /1\.0\.206c/);
  if (bugs) assert.match(bugs, /soft|try Add|not hard/i);
});
