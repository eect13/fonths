use super::sandbox_root;
#[cfg(windows)]
use super::winfont;
use serde::Serialize;
use std::time::Duration;
use tauri::AppHandle;

/// SCM service names to best-effort restart after Deactivate/Quit unload.
/// `FontCache` = Windows Font Cache Service (svchost / LOCAL SERVICE).
/// `FontCache3.0.0.0` = WPF Font Cache when present.
pub fn font_cache_service_names() -> &'static [&'static str] {
    &["FontCache", "FontCache3.0.0.0"]
}

/// Hard cap for FontCache STOP+START so Quit never deadlocks Explorer.
pub fn font_cache_restart_budget() -> Duration {
    Duration::from_secs(8)
}

/// When to schedule a FontCache flush after Removes.
/// Quit and live Deactivate both flush when we attempted any unload; quit path
/// must stay inside `font_cache_restart_budget()` (no HWND_BROADCAST).
#[cfg_attr(not(test), allow(dead_code))]
pub fn plan_font_cache_flush(attempted_removes: usize) -> bool {
    attempted_removes > 0
}

/// Toast / eprintln copy when Documents TTFs stay locked after flush attempt.
pub fn font_cache_held_message(locked: usize) -> String {
    format!(
        "Font Cache still holding {} files — retry as admin or reboot",
        locked
    )
}

/// Windows default `GDIProcessHandleQuota` (per process). Session theoretical max 65_535.
/// `AddFontResourceEx` puts files in the *font table* — it is not one GDI object per face.
/// `GetGuiResources(GR_GDIOBJECTS)` counts HFONT/HDC/bitmaps in *this* process (WebView2).
pub const GDI_OBJECT_DEFAULT_QUOTA: u32 = 10_000;
/// Soft warn only — never skip Add / never raise the quota.
pub const GDI_OBJECT_SOFT_WARN: u32 = 8_000;
/// Hard safety stop well below Windows's 10,000 per-process GDI handle wall so
/// massive font batches pause cleanly instead of crashing WebView2 / Tauri.
pub const GDI_OBJECT_HARD_STOP: u32 = 9_200;

pub fn gdi_objects_near_quota(count: u32) -> bool {
    count >= GDI_OBJECT_SOFT_WARN
}

pub fn gdi_objects_at_hard_ceiling(count: u32) -> bool {
    count >= GDI_OBJECT_HARD_STOP
}

pub fn gdi_pressure_message(count: u32) -> String {
    format!(
        "This window is using {count} GDI objects (Windows quota {GDI_OBJECT_DEFAULT_QUOTA}). Session fonts are the font table, not one object per face — Chromium handles count. Deactivate some families if the UI hitchs. Live marks are unchanged."
    )
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontCacheRestartResponse {
    pub restarted: bool,
    pub outcome: String,
    pub message: String,
}

#[tauri::command]
pub async fn restart_windows_font_cache() -> Result<FontCacheRestartResponse, String> {
    if sandbox_root().is_some() {
        return Ok(FontCacheRestartResponse {
            restarted: false,
            outcome: "sandbox".into(),
            message: "Skipped Windows FontCache service restart in sandbox mode.".into(),
        });
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(|| {
            let outcome = winfont::restart_font_cache_service(font_cache_restart_budget());
            winfont::flush_cache();
            match outcome {
                winfont::FontCacheRestartOutcome::Restarted => FontCacheRestartResponse {
                    restarted: true,
                    outcome: "restarted".into(),
                    message: "Windows Font Cache service restarted cleanly.".into(),
                },
                winfont::FontCacheRestartOutcome::AccessDenied => FontCacheRestartResponse {
                    restarted: false,
                    outcome: "access_denied".into(),
                    message: "Administrator permission is required to restart Windows Font Cache.".into(),
                },
                winfont::FontCacheRestartOutcome::StopTimedOut
                | winfont::FontCacheRestartOutcome::StartTimedOut => FontCacheRestartResponse {
                    restarted: false,
                    outcome: "timeout".into(),
                    message: "Windows Font Cache service restart timed out.".into(),
                },
                winfont::FontCacheRestartOutcome::NotFound => FontCacheRestartResponse {
                    restarted: false,
                    outcome: "not_found".into(),
                    message: "Windows Font Cache service is not available on this system.".into(),
                },
                winfont::FontCacheRestartOutcome::OpenFailed => FontCacheRestartResponse {
                    restarted: false,
                    outcome: "open_failed".into(),
                    message: "Could not open Windows Font Cache service handle.".into(),
                },
            }
        })
        .await
        .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        Ok(FontCacheRestartResponse {
            restarted: false,
            outcome: "unsupported".into(),
            message: "Windows Font Cache service is only available on Windows.".into(),
        })
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconcileHkcuResult {
    pub synced: usize,
    pub pruned: usize,
    pub hkcu_entry_count: usize,
}

#[tauri::command]
pub async fn reconcile_hkcu_session(_app: AppHandle) -> Result<ReconcileHkcuResult, String> {
    if sandbox_root().is_some() {
        return Ok(ReconcileHkcuResult {
            synced: 0,
            pruned: 0,
            hkcu_entry_count: 0,
        });
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(|| {
            let stages = winfont::snapshot_stage_paths();
            let (synced, deleted_diff) = if crate::session_stage::hkcu_sync_enabled() {
                winfont::diff_reconcile_hkcu_entries(&stages)
            } else {
                (0, 0)
            };
            let (_, stale_removed) = super::prune_stale_hkcu_session_entries(false);
            let hkcu_entry_count = winfont::count_hkcu_session_entries();
            ReconcileHkcuResult {
                synced,
                pruned: deleted_diff.saturating_add(stale_removed),
                hkcu_entry_count,
            }
        })
        .await
        .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        Ok(ReconcileHkcuResult {
            synced: 0,
            pruned: 0,
            hkcu_entry_count: 0,
        })
    }
}

#[tauri::command]
pub async fn flush_font_cache() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(flush_font_cache_blocking)
        .await
        .map_err(|e| e.to_string())?
}

pub fn flush_font_cache_blocking() -> Result<(), String> {
    if sandbox_root().is_some() {
        return Ok(());
    }
    #[cfg(windows)]
    {
        winfont::flush_local();
        winfont::flush_cache();
    }
    Ok(())
}
