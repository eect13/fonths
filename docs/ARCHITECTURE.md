# Fonths Architecture Reference

This document details Fonths' internal architecture, status invariants, pure-Rust font engine, activation lifecycle, and Tauri IPC surface as of **v2.12.6**.

## Core Status Model ("Three Words That Stay Honest")

| Status | Meaning | Does NOT Mean |
| --- | --- | --- |
| **Library** | The typeface exists in the catalog index or on disk (`Documents\Fonths` or a Watched Folder). | Microsoft Word or Photoshop can see it yet. |
| **Settled** | Windows GDI (`AddFontResourceExW`) genuinely returned `0` for an intact on-disk font (tracked via `.settled-add-zero` file-fingerprint provenance for try-Add-first families such as `Gidugu`, `Noto Color Emoji`, and `Noto Emoji`). No font is permanently blind-skipped; if upstream ships updated bytes, Fonths re-tests it automatically. | It is activated, or merely listed on a hard skip list before downloading. |
| **Live** | `AddFontResourceExW` succeeded (`return > 0`) in this session, or the headless tray daemon holds it live. | The file merely finished downloading or `.complete` exists. |

---

## Activation Modes

1. **Zero-RAM Instant (Default)**
   - Registers activated fonts via per-user `HKCU\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts` pointing to isolated staging copies in `%LOCALAPPDATA%\Fonths\gdi-maps` (`copy_with_lock_retry`).
   - Leaves `C:\Windows\Fonts` untouched and prevents Windows GDI / `FontCache` from locking your original Watched Folder or `Documents\Fonths` files.
   - Closing Fonths exits cleanly (`0 MB` background RAM, `0` background processes) while active fonts stay live across apps and reboots.
   - Reopening adopts the live HKCU session in **< 20 ms** via diff-only registry sync.
   - Explicit **Deactivate All** or uninstaller teardown (`--deactivate-all-and-exit`) removes every session key and unloads every staged font.
2. **Headless Tray Daemon**
   - Keeps a lightweight (`~6 MB`) pure-Rust background tray process holding `AddFontResourceExW` resources active with quick pause/unload controls.
3. **Temporary Session Only**
   - Unloads all GDI registrations as soon as the main window exits.

---

## Pure-Rust Fontations Engine & Protocol

- **Parsing & Shaping (`src-tauri/src/`):** `read-fonts` + `skrifa` + `harfrust` + `tiny-skia`, parallelized with `rayon`. User/watched font files use shared-read byte buffers (`open_shared_read` + immediate handle drop, avoiding mmap locks and external-truncate crashes), while immutable OS fallback fonts in `%SYSTEMROOT%\Fonts` use read-only `memmap2`.
- **Direct Binary `font://` Protocol (`font_protocol.rs`):** Streams validated local/staged font bytes directly to WebView2 without base64/JSON IPC serialization, with origin-restricted CORS and a **256 MB** LRU byte cap (plus a **384 MB** LRU byte cap in `renderer.rs`).
- **Modular Activation Engine (`src-tauri/src/activate/`):** Split into focused submodules (`sandbox.rs`, `cache_hygiene.rs`, `vf_policy.rs`, `cdn_sync.rs`, `disk_scan.rs`, `downloads.rs`, `session.rs`, `winfont.rs`).
- **Lossless WOFF / WOFF2 Unpacking (`parse.rs`, `wuff`):** Unpacks WOFF/WOFF2 streams into temporary desktop SFNT copies while preserving font selection priority (`TTF > OTF > TTC > WOFF2 > WOFF`).
- **Pre-Indexed SuperSearch (`meta_index.rs`):** Extracts OS/2, `head`, `fvar`, `STAT`, optical size (`opsz`), x-height (`xh:`), contrast (`contrast:`), OpenType tags (`ot:`), and license metadata into `meta-index-v1.json`.

---

## Verified Font Cache Hygiene (`font_cache.rs`)

Fonths audits and cleans **only verified font cache locations**—never claiming third-party apps whose caches are not genuinely inspected:

- **Fonths Stage (`fonths-stage`):** Staged copies in `%LOCALAPPDATA%\Fonths\gdi-maps` plus stale `HKCU` session keys not belonging to active families.
- **Adobe (`adobe`):** Verified `AdobeFnt*.lst`, `CT Font Cache`, `TypeSupport`, `TypeSpt`, and `CoreSync` font cache artifacts.
- **Microsoft Font Cache (`microsoft-fontcache`):** `%LOCALAPPDATA%\Microsoft\FontCache` files.
- **Windows Font Cache Service:** Explicit/prompted Restart Manager check & optional restart when `svchost/FontCache` locks deactivated font handles (with a toggle to never prompt/restart).

Tiers (**Minimal / Standard / Deep Safe**) stream live byte/file progress, support mid-scan/mid-clean cancellation, and accurately distinguish cleanable vs. locked-by-process bytes.

---

## Repository Structure

| Path | Role |
| --- | --- |
| `src/routes/` | App routes (`/` Library, `/playground`, `/duplicates`, `/glyphs`, `__root.tsx`). |
| `src/components/font-studio/` | Library grid (multi-select batch bar & keyboard navigation), Preview toolbar, Inspector (`Sample / Weights / OpenType / Custom` + 1-click Compare in Playground), Playground, Glyphs map, Smart Import, and 4-tab Settings (`General / Library & Sync / Cache Hygiene / Diagnostics`). |
| `src/lib/fonts/` | Store, loader (`font://` + CSS2), `playground-bus.ts`, SuperSearch parser, Google/Noto script specimens, `glyph-map.ts`, watched folder & metadata-lookup helpers. |
| `src-tauri/src/` | Rust backend (`lib.rs`, `daemon.rs`, `font_protocol.rs`, `meta_index.rs`, `scanner.rs`, `renderer.rs`, `activate/` incl. `vf_policy.rs`, `activator.rs`, `parse.rs`, `fast_parse.rs`, `google_cdn.rs`, `font_cache.rs`, `delete_ops.rs`, `namepatch.rs`, `session_stage.rs`). |
| `website/` | Standalone static product landing website (`index.html`, `styles.css`, `app.js`, `assets/`). |
| `docs/` | Architecture reference (`ARCHITECTURE.md`), full release changelog (`CHANGELOG.md`), and screenshots (`screenshots/`). |
| `scripts/tests/` | Automated Node contract & logic unit test suites (`npm.cmd test`). |
| `scripts/e2e/` | Playwright UI smoke tests (`npm.cmd run test:e2e`). |
| `.github/` | CI workflows (`ci.yml`, `release.yml`, `pages.yml`), release notes config (`release.yml`), Dependabot, and issue/PR templates. |
| `Releases/` | Local Windows binaries & installers (`fonths.exe`, NSIS `-setup.exe`, `.msi`), ignored by git. |

---

## Tauri IPC Commands (Desktop Only)

The web preview does not include these backend commands; they are exposed only inside the Windows Tauri shell.

### Session & Preferences
| Command | Purpose |
| --- | --- |
| `set_session_families` / `session_families` | Persist which families should automatically restore on next boot. |
| `session_boot_state` | Report families already active at startup (< 20 ms HKCU adoption). |
| `set_desktop_prefs` | Configure Zero-RAM Instant vs. Tray Daemon vs. Temporary Session, close-to-tray, and startup launch. |

### Library & Watched Folders
| Command | Purpose |
| --- | --- |
| `activation_folder` / `open_activation_folder` | Locate or open `Documents\Fonths`. |
| `save_library_file` / `install_font_file` | Import uploaded fonts into the library directory. |
| `remove_library_file` / `uninstall_font_family` | Unload GDI handles and move files/folders to the Recycle Bin. |
| `scan_disk_families` / `list_watch_folder_native` | Scan managed library and linked Watched Folders in place with `rayon`. |
| `prune_unknown_folders` | Safely clean unknown folders via Recycle Bin (never runs silently at boot). |

### Activation & Integrity
| Command | Purpose |
| --- | --- |
| `register_font_path` / `register_existing_on_disk` / `activate_families_on_disk` | Stage isolated copies and call `AddFontResourceExW` (explicitly refuses `C:\Windows\Fonts`). |
| `list_activated_families` / `font_family_installed` | Inspect genuinely live GDI/HKCU families. |
| `unload_font_family` / `unload_font_families` | Drain GDI handles and report exact unloaded counts. |

### Google Catalog Download Queue
| Command | Purpose |
| --- | --- |
| `plan_google_activation` / `start_google_downloads` | Compute missing variable/static faces and run bounded download + staging queue. |
| `pause_google_downloads` / `resume_google_downloads` / `cancel_google_downloads` | Pause between faces (preserving progress), resume, or cancel gracefully. |
| `google_download_progress` | Full queue snapshot including active face label and ready names. |
| `drop_google_download_families` / `skip_google_failures` / `retry_google_downloads` / `repair_incomplete_families` | Adjust active queue or repair incomplete/short folders without wiping unrelated families. |
| `sync_documents_vf_policy` / `cancel_documents_refresh` | Optimize redundant statics when variable fonts are intact & verified live. |

### Font Parsing, Diagnostics & Cache Hygiene
| Command | Purpose |
| --- | --- |
| `parse_font_layout` / `parse_family_layout` / `parse_font_cmap` / `parse_family_cmap` | Pure-Rust SFNT tables, variation axes, metrics, and Unicode cmap extraction. |
| `hash_bytes` / `hash_font_path` / `diff_font_bytes` / `index_font_paths` | `rayon`-powered SHA-256 hashing and word-stride binary diffs for duplicate detection. |
| `list_system_fonts` / `open_system_fonts_folder` | Read-only system font inventory (`C:\Windows\Fonts`) and collision checking. |

---

## Engineering Guardrails & Non-Obvious Traps

| Change Area | Guardrail | Why |
| --- | --- | --- |
| Download workers | Keep bounded at `2` workers / `2` stream slots | Raising workers without matching stream capacity risks stalling large downloads. |
| File fetch timeout | Keep `300s` per large font file (`20s` metadata lookup) | Cutting file timeouts causes false failures on large CJK variable fonts and repair loops. |
| Variable optimization | Purge redundant statics **only after** Variable `Add > 0` | Keeps fallback statics intact if GDI rejects the variable file. |
| Activation path | Always activate staged `%LOCALAPPDATA%\Fonths\gdi-maps` copies | Calling `AddFontResourceExW` on `Documents\Fonths` causes `svchost/FontCache` locks on delete/repair. |
| Download cancellation | Never emit `cancelled` without Rust confirmation | Avoids UI showing cancelled while the background job completes cleanly. |
| `done / total` progress | Never fold `skipped` into `done` | Prevents progress fractions above `100%`. |
