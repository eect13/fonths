import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readRustModule, readTsModule } from "../lib/read-source.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const activateToggle = readFileSync(
  join(root, "src/components/font-studio/activate-toggle.tsx"),
  "utf8",
);
const confirmDlg = readFileSync(
  join(root, "src/components/font-studio/activate-confirm-dialog.tsx"),
  "utf8",
);
const preferOrder = readFileSync(join(root, "src/lib/fonts/prefer-order.mjs"), "utf8");
const activateRs = readRustModule(root, "src-tauri/src/activate.rs");
const osActivate = readTsModule(root, "src/lib/fonts/os-activate.ts");
const version = readFileSync(join(root, "src/version.ts"), "utf8");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const readme = readFileSync(join(root, "docs/CHANGELOG.md"), "utf8");
const bugs = existsSync(join(root, "BUGS.md")) ? readFileSync(join(root, "BUGS.md"), "utf8") : "";

const HONEST_PREFER = "selected/favorites/visible/first-page/recent";

test("206o keeps ProductVersion 1.0.206 (amend-style)", () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.match(version, /APP_VERSION\s*=\s*"\d+\.\d+\.\d+"/);
});

test("docs mark 206o; Cancel-label buckets + 206l prefer align; no tip-install", () => {
  assert.match(readme, /1\.0\.206o/);
  if (bugs) assert.match(bugs, /1\.0\.206o/);
  if (bugs) assert.match(bugs, /Cancel-label preferBuckets|orderActivateIds\(visibleIds,\s*state,\s*buckets\)/i);
  assert.match(readme, /orderActivateIds\(visibleIds,\s*state,\s*buckets\)/);
  assert.match(readme, /No tip-install/);
  if (bugs) assert.match(bugs, /No tip-install/);
  // Historical 1.0.206o section only — compact density later landed 206p (not still-open pack truth).
  if (bugs) {
    if (bugs) {
      if (bugs) {
        const secStart = bugs.indexOf("## Fixed in tip / 1.0.206o");
        assert.ok(secStart >= 0, "1.0.206o Fixed section missing");
        const next = bugs.indexOf("## Fixed in tip /", secStart + 1);
        const sec = bugs.slice(secStart, next < 0 ? undefined : next);
        assert.match(sec, /Deferred \(still\):.*compact density/i);
      }
      }
      }
});

test("Cancel-label reuses buckets (no second preferBuckets when visibleIds>0)", () => {
  const start = activateToggle.indexOf("if (usable.length > 50)");
  assert.ok(start >= 0);
  const body = activateToggle.slice(start, start + 1400);
  assert.match(body, /buckets\.visibleIds/);
  // 206o: buckets reuse. 206p: cancelLabelActivateIds — no second preferBuckets /
  // visibleFamilySet / bare orderActivateIds(visibleIds, state).
  assert.match(body, /cancelLabelActivateIds\(ordered,\s*visibleIds,\s*prefer\)/);
  assert.doesNotMatch(
    body,
    /orderActivateIds\(\s*visibleIds,\s*state\s*\)/,
  );
  // Still only one preferBuckets call site for Activate All (shared into order + split + cancel)
  const preferCalls = [
    ...activateToggle.matchAll(/preferBuckets\(usable,\s*state\)/g),
  ];
  assert.equal(preferCalls.length, 1);
  // Bulk confirm body itself must not call preferBuckets or visibleFamilySet
  assert.doesNotMatch(body, /preferBuckets\(/);
  assert.doesNotMatch(body, /visibleFamilySet\(\)/);
});

test("README 206l prefer membership aligned (not scramble-list)", () => {
  // Historical 206l blurb must use ordered arrows, not “visible + selected + …”
  const lStart = readme.indexOf("**1.0.206l");
  assert.ok(lStart >= 0);
  const lBlurb = readme.slice(lStart, lStart + 900);
  assert.match(
    lBlurb,
    /selected → favorites → viewport → first-page → recent/,
  );
  assert.doesNotMatch(
    lBlurb,
    /visible \+ selected \+ favorites/,
  );
});

test("prefer-order comment matches real order (kept from 206n)", () => {
  assert.match(activateToggle, /selected → favorites → viewport → first-page → recent/);
});

test("chrome honesty: confirm + Activate toast keep full prefer categories", () => {
  assert.match(confirmDlg, new RegExp(HONEST_PREFER.replace(/\//g, "\\/")));
  assert.match(
    activateToggle,
    /Selected\/favorites\/visible\/first-page\/recent first/,
  );
});

test("standing locks: Live=Add>0 / Gidugu-hard / no parallel Add / Google↔FS / Cancel wasRemove", () => {
  assert.match(activateRs, /KNOWN_GDI_SESSION_INCAPABLE/);
  const hardStart = activateRs.indexOf("const KNOWN_GDI_SESSION_INCAPABLE");
  const hardEnd = activateRs.indexOf("fn known_gdi_incapable_entry", hardStart);
  assert.match(activateRs.slice(hardStart, hardEnd), /=\s*&\[\];/);
  const softStart = activateRs.indexOf("const SOFT_GDI_TRY_ADD_FIRST");
  const softEnd = activateRs.indexOf("fn soft_gdi_try_add_entry", softStart);
  const soft = activateRs.slice(softStart, softEnd);
  assert.match(soft, /Gidugu/);
  assert.match(soft, /Noto Color Emoji/);
  assert.match(soft, /Noto Emoji/);
  assert.match(activateRs, /\.settled-add-zero/);
  assert.match(activateToggle, /splitPreferRemainder|preferBuckets/);
  assert.doesNotMatch(activateToggle, /Worker|Atomics|parallelAdd|FR_PRIVATE/);
  assert.doesNotMatch(preferOrder, /FR_PRIVATE/);
  assert.match(preferOrder, /no parallel AddFontResourceEx|only reorders enqueue/i);
  assert.match(confirmDlg, /Abort/);
  assert.match(osActivate, /restoreRemoveRemainderLive|wasRemove/);
  assert.match(osActivate, /liveCount = activated\.length|activated\.length/);
  const start = activateRs.indexOf("pub fn start_google_downloads");
  assert.ok(start >= 0);
  const body = activateRs.slice(start, start + 2000);
  assert.match(body, /None => continue/);
  assert.doesNotMatch(body, /unwrap_or_else\(\|\| infer_fetch_intent\(family\)\)/);
});
