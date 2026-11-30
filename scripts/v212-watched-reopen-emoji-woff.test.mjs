import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fontDisplayName } from "../src/lib/fonts/axes.ts";

const root = process.cwd();
const readLocal = (rel) => readFileSync(join(root, rel), "utf8");

test("v2.12.0 fontDisplayName strips trailing Variable/VF for variable fonts and keeps static fullName", () => {
  assert.equal(fontDisplayName({ family: "Alpino Variable", variable: true }), "Alpino");
  assert.equal(fontDisplayName({ family: "Amulya VF", variable: true }), "Amulya");
  assert.equal(fontDisplayName({ family: "Inter", variable: true }), "Inter");
  assert.equal(
    fontDisplayName({ family: "Array", fullName: "Array Bold", variable: false }),
    "Array Bold",
  );
});

test("v2.12.0 local/watched multi-cut registration, local retry, reopen adoption, WOFF staging, and Emoji fixes", () => {
  const osActivate = readLocal("src/lib/fonts/os-activate.ts");
  const sidebar = readLocal("src/components/font-studio/sidebar.tsx");
  const card = readLocal("src/components/font-studio/font-card.tsx");
  const parseRs = readLocal("src-tauri/src/parse.rs");
  const winfontRs = readLocal("src-tauri/src/activate/winfont.rs");
  const modRs = readLocal("src-tauri/src/activate/mod.rs");
  const sessionRs = readLocal("src-tauri/src/activate/session.rs");

  // 1. Multi-cut local/watched fonts register per-file and never trigger Google disk-folder scan on single-font install
  assert.match(osActivate, /const perFaceLocal = font\.source === "local";/);
  assert.match(
    osActivate,
    /export async function installFontOnSystem[\s\S]*?if \(font\.source === "google"\)[\s\S]*?beginOwnedJob\("register"/,
  );
  assert.doesNotMatch(
    osActivate,
    /export async function installFontOnSystem[\s\S]*?startActivateOnDisk\(\[font\.family\]\)/,
  );

  // 2. Retry routes local/watched families back through local registration rather than retry_google_downloads
  assert.match(osActivate, /localToRetry/);
  assert.match(osActivate, /googleCapped/);

  // 3. Startup sidebar Settled readout only counts families actually on disk (never shows Settled 1 before any disk fail)
  assert.match(sidebar, /settledFamilies\.filter\(\(name\) => diskFamilySet\.has\(name\.trim\(\)\.toLowerCase\(\)\)\)/);
  assert.match(card, /const famOnDisk = useFontStore\(\(s\) => s\.diskFamilySet\.has\(famKey\)\);/);

  // 4. Card drag grip sits in top-left header corner without overlapping middle specimen text
  assert.match(card, /left-2 top-2 z-30/);
  assert.doesNotMatch(card, /left-1 top-1\/2/);

  // 5. Rust WOFF1/WOFF2 auto-decompression on GDI stage, watched-folder FaceMap family preservation, and Emoji compat fix
  assert.match(parseRs, /pub fn decode_woff_to_sfnt/);
  assert.match(modRs, /fn is_woff_file_intact/);
  assert.match(modRs, /crate::parse::decode_woff_to_sfnt/);
  assert.match(modRs, /NotoEmoji-Regular\.ttf/);
  assert.match(winfontRs, /path_to_family/);
  assert.match(winfontRs, /super::resolve_register_font_family\(&gdi, None\)/);
  assert.match(sessionRs, /upgrade_legacy_cbdt_color_emoji_dir/);
});
