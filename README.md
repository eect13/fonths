# Fonths `2.12.6`

**Zero-RAM idle Windows typeface manager** built with **Tauri v2 (Rust 1.100, edition 2024)**, **Google Fontations (`read-fonts` + `skrifa` + `harfrust` + `tiny-skia`)**, a **direct binary `font://` custom protocol**, and **React 19 + Vite 8**.

Activate, preview, inspect, compare, and organize local typefaces and `1,961` official Google Fonts across **Adobe Photoshop / Illustrator / InDesign, Microsoft Word, Affinity, CorelDRAW, and Figma**—without cluttering `C:\Windows\Fonts`.

![Fonths Library Preview](docs/screenshots/library.png)

---

## Why Fonths?

- **Zero-RAM Instant Activation (Default):** Registers activated fonts via per-user `HKCU\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts` and isolated copies in `%LOCALAPPDATA%\Fonths\gdi-maps`. Closing Fonths leaves **0 MB idle background RAM** and **0 background processes** while your fonts remain live across apps and reboots, and reopening adopts the session in **< 20 ms** (while open, the UI uses WebView2 and bounded Fontations caches). Optional **Headless Tray Daemon** (`~6 MB`) and **Temporary Session Only** modes are built in.
- **Pure-Rust Fontations Desktop Engine:** Zero C++ native bindings in Rust. Reads SFNT tables, variation axes (`fvar` / `STAT` / `opsz`), metrics, cmaps, and glyphs directly with `read-fonts`, `skrifa`, `harfrust`, and `tiny-skia`, streamed over a direct binary `font://` protocol (no base64/JSON IPC overhead).
- **Official Google Fonts + All 213 Noto Families:** Ships `1,961` Google Fonts (`567` variable) with `23` official typographic tags, `script` vs `handwritten`/`blackletter`/`brush`/`pixel`/`retro` + clean `Icons` separation, ETag/304 conditional updates, monochrome `Noto Emoji` outlines, RTL clearance, and native specimen previews for all `213` Noto families.
- **In-Place Watched Folders & Lossless WOFF/WOFF2:** Scans external folders natively with `rayon` SHA-256 `mtime` guards, preserves narrow/condensed/book cuts, unpacks WOFF/WOFF2 losslessly (`wuff`), and enforces smart format priority (`TTF > OTF > TTC > WOFF2 > WOFF`).
- **Sticky Inspector, Playground, Glyphs & SuperSearch:**
  - SuperSearch filters: `xh:`, `contrast:`, `weight:`, `width:`, `opsz:`, `axis:`, `ot:`, `category:`, `license:`, `source:disk` (offline-ready Google + local)
  - **Multi-Select & Keyboard Navigation:** `Ctrl`/`Shift`-click or `Ctrl+A` for a floating batch bar (**Activate**, **Deactivate**, **Add / Create Collection**, **Remove**, **Favorite**, **Compare in Playground**); navigate hands-free with `Arrow` keys, `Enter`, `Space`, `F`, and layered `Esc`
  - **Typographer Specimen Controls:** Surfaced **Sort** (`A–Z / Z–A / Popular / Recent`), **Case Transform** (`Aa / AA / aa / Ti`), global **Preview Weight**, **True size / Auto-fit** (`fit XXpx` indicator), optional **Group local families**, and full punctuation/diacritic/custom-text Google CSS2 previews
  - Sticky `Sample | Weights | OpenType | Custom` Inspector with honest `Variable on Google` weight sliders before download, **Download-only (keep inactive)** staging, italic-aware **Weights**, 1-click **Compare in Playground**, **Google Fonts** lookup, and `<link>` copy
  - Editorial Playground with **Italic** toggles, **Case Transform**, **Body Measure (`45ch / 65ch / Full`)**, **Pair / Scale** waterfall view, clean CSS export, and **Copy Google `<link>`**
  - Row-virtualized Glyphs Explorer grouped cleanly like Google Fonts with **optical metric guides** (`cap`, `x`, `base`), weight/italic preview, and 1-click **Download & inspect** handoff from the Inspector
- **Deduplication, Tabbed Settings & Verified Cache Hygiene:** Exact-byte SHA-256 duplicate finder, `System > Google Fonts > Local` overlap warnings, non-destructive metadata lookup overlays, 4-tab Settings (**General | Library & Sync | Cache Hygiene | Diagnostics**) with 1-click incomplete-family Repair, Restart Manager prompts when `svchost/FontCache` locks handles, and 3-tier **Font Cache Hygiene** strictly scoped to verified providers (**Fonths `gdi-maps`**, **Adobe CoolType / TypeSupport / TypeSpt / CoreSync**, **Microsoft `FontCache`**, and the **Windows Font Cache Service**).

---

## Font Manager Comparison

| Capability | FontBase | MainType | NexusFont | **Fonths 2.12.6** |
| --- | --- | --- | --- | --- |
| **Runtime & Engine** | Electron (Chromium + Node) | Native C++ / `FmsService` | Delphi / Win32 | **Tauri v2 + Pure-Rust Fontations / HarfRust + React 19** |
| **Idle Background RAM** | ~150–300+ MB | Persistent Windows Service | Tray Win32 Process | **0 MB RAM default (Zero-RAM Instant; optional ~6 MB tray daemon)** |
| **Watched Folder Handling** | Copies or links into vault | SQLite vault sync | In-place folder refs | **Strict in-place Watched Folders + ETag/304 Google sync + 1-click VF Optimize** |
| **Lock-Free Activation** | Direct `AddFontResourceExW` | Service-managed install | Batched `AddFontResourceExW` | **Isolated copy staging (`gdi-maps`) + zero source file locks** |
| **Glyphs & OpenType** | Basic glyph grid | Character map | Basic character viewer | **Pure-Rust `skrifa` cmap/GSUB/GPOS + Google Fonts-style glyph categories** |

---

## Screenshots

| View | Preview |
| --- | --- |
| **Sticky Inspector & Variable Controls** | ![Inspector](docs/screenshots/inspector.png) |
| **Playground Specimen Studio** | ![Playground](docs/screenshots/playground.png) |
| **Smart Watched Folders & Import** | ![Smart Import](docs/screenshots/smart-import.png) |
| **SHA-256 Duplicate Finder** | ![Duplicates](docs/screenshots/duplicates.png) |
| **Tabbed Settings & Font Cache Hygiene** | ![Settings](docs/screenshots/settings.png) |

---

## Project Structure

```text
Fonths/
├── src/                  # React 19 UI, routes, Font Studio components & store
├── src-tauri/            # Pure-Rust engine (Fontations, HarfRust, HKCU/GDI, cache hygiene)
├── website/              # Standalone static product landing website (GitHub Pages ready)
├── docs/                 # Architecture reference, full changelog & screenshots
│   ├── ARCHITECTURE.md
│   ├── CHANGELOG.md
│   └── screenshots/
├── scripts/tests/        # Automated unit & contract test suite (`npm test`)
├── scripts/e2e/          # Playwright UI smoke tests (`npm run test:e2e`)
├── scripts/preview-website.mjs
├── tests/fixtures/       # Real TTF/TTC verification fixtures
├── .github/              # CI, Windows release builds, GitHub Pages deploy & templates
├── Releases/             # Built Windows binaries & installers (gitignored)
├── Preview Desktop (Live).bat
├── Preview Web (Fast).bat
└── Preview Website.bat
```

---

## 1-Click Local Previews (Windows)

Test Fonths or preview the product website immediately without running an installer build:

- **`Preview Desktop (Live).bat`** — opens the live Tauri desktop app (`tauri dev` + Vite HMR).
- **`Preview Web (Fast).bat`** — starts Vite on `http://127.0.0.1:8080` and opens it in your default browser.
- **`Preview Website.bat`** — serves the standalone product landing website in `website/` on `http://127.0.0.1:4173`.

---

## Development & Building (Windows)

### Prerequisites
- **Node.js** `>= 22`
- **Rust** stable (`msvc` toolchain, `>= 1.100`, `edition = "2024"`) + WebView2 Runtime
- **NSIS / WiX v3** (for `.exe` / `.msi` installer bundles)

### Verification & Build Commands

```powershell
npm install
npm run lint
npm run typecheck
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

### Build Windows Installers

```powershell
npm run desktop:build
```

Latest built binaries and installers are staged under `Releases/`:
- `Releases/fonths.exe`
- `Releases/Fonths_2.12.6_x64-setup.exe`
- `Releases/Fonths_2.12.6_x64_en-US.msi`
- `Releases/SHA256SUMS.txt`

---

## Documentation & Community

- **[Architecture Reference](docs/ARCHITECTURE.md)** — status honesty (`Library` / `Settled` / `Live`), activation modes, IPC API, and guardrails.
- **[Full Changelog](docs/CHANGELOG.md)** — release notes (`2.12.x`) and historical engineering log (`1.0.155–1.0.206ag`).
- **[Product Website](website/index.html)** — static showcase site deployed via [GitHub Pages workflow](.github/workflows/pages.yml).
- **[Contributing](CONTRIBUTING.md)** · **[Security Policy](SECURITY.md)** · **[MIT License](LICENSE)**
