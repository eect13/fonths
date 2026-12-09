# Contributing to Fonths

Thank you for helping improve **Fonths**! Whether you are reporting a font-rendering bug, tightening Rust/Fontations performance, or improving documentation, this guide outlines how to set up and verify your changes locally.

## Prerequisites (Windows)

- **Node.js** `>= 22` (`npm.cmd install`)
- **Rust** stable toolchain (`msvc`, `>= 1.100`, `edition = "2024"`)
- **Tauri v2 prerequisites**: Microsoft Edge WebView2 Runtime, Visual Studio C++ Build Tools, and WiX v3 / NSIS if building Windows installers

## Local Previews & Development Commands

You can preview Fonths locally without running a full installer build:

- **1-Click Desktop Live Preview**: double-click [Preview Desktop (Live).bat](Preview%20Desktop%20(Live).bat) (or run `npm.cmd run preview:desktop`).
- **1-Click Web UI Preview**: double-click [Preview Web (Fast).bat](Preview%20Web%20(Fast).bat) (or run `npm.cmd run dev`).
- **1-Click Product Website Preview**: double-click [Preview Website.bat](Preview%20Website.bat) (or run `npm.cmd run preview:website`).

## Verification Gates

Run all relevant checks in `C:\Users\Eric\Desktop\Fonths` before opening a pull request:

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

If you modify UI behavior covered by Playwright tests, also run:

```powershell
npm.cmd run test:e2e
```

## Non-Negotiable Architecture Rules

1. **Honest Status Semantics (`Library` / `Settled` / `Live`)**: Never mark a family **Live** unless Windows `AddFontResourceExW` returned `> 0` in the active session (or the headless daemon confirmed it).
2. **Never Touch `C:\Windows\Fonts`**: Local and Google Fonts activate strictly via isolated staging under `%LOCALAPPDATA%\Fonths\gdi-maps` + per-user `HKCU\...\Fonts` (or session GDI).
3. **Verified-Only Font Cache Hygiene**: Only include cache providers verified against real disk locations on Windows (`fonths-stage`, Adobe `CoolType` / `TypeSupport` / `TypeSpt` / `CoreSync`, `microsoft-fontcache`, and the Windows Font Cache Service). Never claim third-party app caches that are not genuinely cleaned.
4. **No Regressions Without Tests**: Add or update focused unit tests in `scripts/tests/` or Rust `#[test]` cases alongside behavior changes.
5. **ASCII-Safe `.bat` Files**: Batch launchers must use Windows `CRLF` line endings and UTF-8 without BOM so `cmd.exe` executes cleanly.
