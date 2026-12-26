use std::path::PathBuf;
use std::sync::OnceLock;

// ---- c262 sandbox: own app ID + temp library; never the real session ----
pub const SANDBOX_IDENTIFIER: &str = "app.fonths.sandbox";
pub const LEGACY_SANDBOX_IDENTIFIER: &str = "app.fontmanager.sandbox";
static SANDBOX_ROOT: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Sandbox is on when the build's identifier is the sandbox one or `FM_SANDBOX_DOCS`
/// is set. Root = `FM_SANDBOX_DOCS`, else `%TEMP%\fm-sandbox`. Production: None.
pub(super) fn sandbox_root_for(identifier: &str, env: Option<std::ffi::OsString>) -> Option<PathBuf> {
    let env = env.filter(|v| !v.is_empty()).map(PathBuf::from);
    if identifier == SANDBOX_IDENTIFIER || identifier == LEGACY_SANDBOX_IDENTIFIER || env.is_some() {
        Some(env.unwrap_or_else(|| std::env::temp_dir().join("fm-sandbox")))
    } else {
        None
    }
}

pub fn init_sandbox(identifier: &str) -> Option<PathBuf> {
    SANDBOX_ROOT
        .get_or_init(|| sandbox_root_for(identifier, std::env::var_os("FM_SANDBOX_DOCS")))
        .clone()
}

pub fn sandbox_active() -> bool {
    sandbox_root().is_some()
}

pub(super) fn sandbox_root() -> Option<PathBuf> {
    SANDBOX_ROOT.get().cloned().flatten()
}
