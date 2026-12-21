//! Variable-font policy, SFNT `fvar` probing, italic coverage checks,
//! and safe redundant-static purging for Google Fonts families.

use super::*;

/// Catalog marks these `variable: true` but google/fonts has no public VF file
/// (Google Sans is proprietary; Edu * Hand packs ship statics only). Do not
/// invent VFs or clear `.complete` for missing `*-variable-*`.
pub(super) fn family_has_no_public_vf(family: &str) -> bool {
    const NO_PUBLIC_VF: &[&str] = &[
        "Google Sans",
        "Edu NSW ACT Cursive",
        "Edu NSW ACT Hand Pre",
        "Edu QLD Hand",
        "Edu SA Hand",
        "Edu VIC WA NT Hand",
        "Edu VIC WA NT Hand Pre",
    ];
    let t = family.trim();
    NO_PUBLIC_VF.iter().any(|n| n.eq_ignore_ascii_case(t))
}

/// Catalog-variable families that should have a real `*-variable-*` / VF on disk.
pub(super) fn catalog_variable_expects_public_vf(family: &str) -> bool {
    family_ensures_google_vf(family)
}

/// google/fonts ships **two** VFs (roman + italic) for these families. Ensure must
/// not early-return after roman-only planned/intact — retry italic.
pub(super) fn family_expects_dual_variable(family: &str) -> bool {
    let t = family.trim();
    t.eq_ignore_ascii_case("Chiron Hei HK")
        || t.eq_ignore_ascii_case("Chiron Sung HK")
        // Catalog names (not bare "Finlandica"): each ships roman + italic VF.
        || t.eq_ignore_ascii_case("Finlandica Text")
        || t.eq_ignore_ascii_case("Finlandica Headline")
}

pub(super) fn dir_has_intact_variable_italic(dir: &Path) -> bool {
    let mut files = Vec::new();
    walk_font_files(dir, &mut files);
    files.iter().any(|p| {
        p.file_name()
            .and_then(|s| s.to_str())
            .map(|n| variable_face_filename_is_italic(n) && ttf_intact(p))
            .unwrap_or(false)
    })
}

/// Download real variable TTFs from google/fonts (jsDelivr, then GitHub raw for large CJK).
/// Never `@fontsource-variable` WOFF.
/// Returns on-disk filenames that were written or already intact, plus HealStats from
/// in-place name heals on intact faces (never discard locked/healed).
pub(super) fn download_google_variable_ttfs(
    client: &reqwest::blocking::Client,
    family: &str,
    slug: &str,
    root: &Path,
    force_refetch: bool,
) -> (Vec<String>, HealStats) {
    if !family_ensures_google_vf(family) {
        return (Vec::new(), HealStats::default());
    }
    let licenses = ["ofl", "apache", "ufl"];
    let folders = google_fonts_repo_folders(family);
    let pascal = google_fonts_pascal(family);
    let mut heal = HealStats::default();

    // 1) Prefer METADATA.pb filenames + axes.
    // partial_wrote: roman landed but METADATA also listed italic (dual-VF) —
    // seed the axis-pattern fallback so we keep roman and still hunt italic.
    let mut partial_wrote: Vec<String> = Vec::new();
    'meta: for lic in licenses {
        for folder in &folders {
            if bulk().cancel.load(Ordering::SeqCst) {
                return (Vec::new(), heal);
            }
            let mut meta_text: Option<String> = None;
            for meta_url in google_fonts_metadata_cdn_urls(lic, folder) {
                if !catalog_download_allowed() {
                    return (partial_wrote, heal);
                }
                let opts = gfsource::PoliteOpts { ua: None, timeout: Some(CATALOG_PROBE_TIMEOUT), cdn_lane: false };
                let Ok(bytes) = gfsource::polite_fetch(client, &meta_url, &opts, &cancel_requested) else {
                    continue;
                };
                let Ok(text) = String::from_utf8(bytes) else { continue };
                if text.len() < 16 || !text.contains("filename:") {
                    continue;
                }
                meta_text = Some(text);
                break;
            }
            let Some(text) = meta_text else { continue };
            let (axes, files) = parse_metadata_pb_axes_and_files(&text);
            if files.is_empty() {
                continue;
            }
            let meta_wants_italic = files.iter().any(|(_, italic)| *italic);
            let mut wrote = Vec::new();
            for (fname, italic) in &files {
                let axes_label = if !axes.is_empty() {
                    axes.join(",")
                } else if let Some(start) = fname.find('[') {
                    let end = fname.find(']').unwrap_or(fname.len());
                    fname[start + 1..end].to_string()
                } else {
                    "wght".into()
                };
                let dest_name = variable_face_filename(slug, &axes_label, *italic);
                let dest = root.join(&dest_name);
                if !force_refetch && !bulk().bust.load(Ordering::SeqCst) && ttf_intact(&dest) {
                    // Intact vars from prior installs may still mash id1
                    // ("Nunito ExtraLight"). Heal name only — keep fvar.
                    // Never call register_path here: download_family's final register
                    // respects cancel_requested() and repair_files_only().
                    heal.add(heal_google_variable_face_file(&dest, family, *italic));
                    wrote.push(dest_name);
                    continue;
                }
                // jsDelivr first; GitHub raw for >20MB CJK VFs jsDelivr rejects.
                for url in google_fonts_variable_cdn_urls(lic, folder, fname) {
                    if !catalog_download_allowed() {
                        return (wrote, heal);
                    }
                    note_catalog_current(&format!("{family} · variable"));
                    let Some(bytes) = fetch_url_ttf(client, &url) else {
                        continue;
                    };
                    // google/fonts vars often mash default-instance style into
                    // nameID 1. Rewrite name only (Regular/Italic); preserve fvar.
                    let patched = crate::namepatch::patch_variable_face(&bytes, family, *italic)
                        .unwrap_or(bytes);
                    if write_font_file(&dest, &patched).is_ok() {
                        wrote.push(dest_name);
                        break;
                    }
                }
            }
            let wrote_italic = wrote.iter().any(|w| variable_face_filename_is_italic(w));
            if !wrote.is_empty() && !(meta_wants_italic && !wrote_italic) {
                return (wrote, heal);
            }
            if !wrote.is_empty() && meta_wants_italic && !wrote_italic {
                partial_wrote = wrote;
                break 'meta;
            }
            // METADATA found but TTFs missing — try next folder/license.
        }
    }

    // 2) Fallback: try common axis filename patterns across license dirs.
    let axis_patterns = [
        "wght",
        "wdth,wght",
        "opsz,wght",
        "wght,wdth",
        "CASL,CRSV,MONO,slnt,wght",
    ];
    let mut wrote = partial_wrote;
    for lic in licenses {
        for folder in &folders {
            for axes in axis_patterns {
                if !catalog_download_allowed() {
                    return (wrote, heal);
                }
                for italic in [false, true] {
                    let dest_name = variable_face_filename(slug, axes, italic);
                    let dest = root.join(&dest_name);
                    if wrote.iter().any(|w| w == &dest_name) {
                        continue;
                    }
                    if !force_refetch && !bulk().bust.load(Ordering::SeqCst) && ttf_intact(&dest) {
                        heal.add(heal_google_variable_face_file(&dest, family, italic));
                        register_path(&dest);
                        wrote.push(dest_name);
                        continue;
                    }
                    let axes_us = axes.replace(',', "_");
                    let remotes = if italic {
                        [
                            format!("{pascal}-Italic[{axes}].ttf"),
                            format!("{pascal}-Italic-VariableFont_{axes_us}.ttf"),
                        ]
                    } else {
                        [
                            format!("{pascal}[{axes}].ttf"),
                            format!("{pascal}-VariableFont_{axes_us}.ttf"),
                        ]
                    };
                    'outer: for remote in remotes {
                        for url in google_fonts_variable_cdn_urls(lic, folder, &remote) {
                            let Some(bytes) = fetch_url_ttf(client, &url) else {
                                continue;
                            };
                            let patched = crate::namepatch::patch_variable_face(&bytes, family, italic)
                                .unwrap_or(bytes);
                            if write_font_file(&dest, &patched).is_ok() {
                                wrote.push(dest_name);
                                break 'outer;
                            }
                        }
                    }
                }
                // If we got a roman var file for this axes pattern, stop trying other axes
                // — unless dual-VF (Hei/Sung) still needs italic.
                let has_roman = wrote
                    .iter()
                    .any(|w| w.contains("-variable-") && !variable_face_filename_is_italic(w));
                let has_italic = wrote.iter().any(|w| variable_face_filename_is_italic(w));
                if has_roman && (has_italic || !family_expects_dual_variable(family)) {
                    return (wrote, heal);
                }
            }
        }
    }
    (wrote, heal)
}

pub(super) fn is_variable_face_filename(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    // Dest names we write (`*-variable-*`) plus leftover google/fonts originals
    // (`Family-VariableFont_wght.ttf`, `Family[wght].ttf`) so scan/honesty counts them.
    lower.contains("-variable-")
        || lower.contains("variablefont")
        || name.contains('[')
}

/// `*-variable-*-italic.ttf` (or ends with `-italic.ttf` after the variable token).
pub(super) fn variable_face_filename_is_italic(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("-variable-") && lower.contains("-italic.")
}

pub(super) fn dir_has_intact_variable(dir: &Path) -> bool {
    let mut files = Vec::new();
    walk_font_files(dir, &mut files);
    files.iter().any(|p| {
        p.file_name()
            .and_then(|s| s.to_str())
            .map(|n| is_variable_face_filename(n) && ttf_intact(p))
            .unwrap_or(false)
    })
}

pub(super) fn sfnt_header_has_table(bytes: &[u8], offset: usize, tag: &[u8; 4]) -> bool {
    if bytes.len() < offset + 12 {
        return false;
    }
    let sfnt = &bytes[offset..offset + 4];
    if !matches!(sfnt, b"\x00\x01\x00\x00" | b"OTTO" | b"true" | b"typ1") {
        return false;
    }
    let num_tables = u16::from_be_bytes([bytes[offset + 4], bytes[offset + 5]]) as usize;
    if num_tables == 0 || num_tables > 256 {
        return false;
    }
    let dir_end = offset + 12 + num_tables * 16;
    if bytes.len() < dir_end {
        return false;
    }
    for i in 0..num_tables {
        let entry = offset + 12 + i * 16;
        if &bytes[entry..entry + 4] == tag {
            return true;
        }
    }
    false
}

pub(super) fn sfnt_file_has_fvar_table(path: &Path) -> bool {
    use std::io::Read;
    let Ok(mut f) = crate::fast_parse::open_shared_read(path) else {
        return false;
    };
    let mut buf = [0u8; 4096];
    let Ok(n) = f.read(&mut buf) else {
        return false;
    };
    let head = &buf[..n];
    if head.len() < 12 {
        return false;
    }
    if &head[0..4] == b"ttcf" {
        if head.len() < 16 {
            return false;
        }
        let num_fonts = u32::from_be_bytes([head[8], head[9], head[10], head[11]]) as usize;
        for idx in 0..num_fonts.min(16) {
            let off_pos = 12 + idx * 4;
            if head.len() < off_pos + 4 {
                break;
            }
            let face_off = u32::from_be_bytes([
                head[off_pos],
                head[off_pos + 1],
                head[off_pos + 2],
                head[off_pos + 3],
            ]) as usize;
            if sfnt_header_has_table(head, face_off, b"fvar") {
                return true;
            }
        }
        return false;
    }
    sfnt_header_has_table(head, 0, b"fvar")
}

pub(super) fn dir_has_fvar_ttf(dir: &Path) -> bool {
    let mut files = Vec::new();
    walk_font_files(dir, &mut files);
    files.iter().any(|p| {
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        !matches!(ext.as_str(), "woff" | "woff2")
            && sfnt_file_has_fvar_table(p)
            && ttf_intact(p)
    })
}

/// 1.0.206u: VF is primary when an intact variable face is present.
/// Dual-VF (Hei/Sung + Finlandica Text/Headline): roman + italic both required.
/// No-public-VF denylist (Poppins-class catalog statics, Google Sans, Edu hands) never VF-primary.
pub(super) fn dir_vf_primary_ready(dir: &Path, family: &str) -> bool {
    if dir_static_first_blocks_vf(dir) {
        return false;
    }
    if family_has_no_public_vf(family) {
        return false;
    }
    if !dir_has_intact_variable(dir) {
        return false;
    }
    if family_expects_dual_variable(family) && !dir_has_intact_variable_italic(dir) {
        return false;
    }
    true
}

pub(super) fn family_any_dir_vf_primary(app: &AppHandle, family: &str) -> bool {
    family_locations(app, family)
        .iter()
        .any(|d| dir_vf_primary_ready(d, family))
}

/// Compat emoji/color sidecars kept even under VF-primary purge.
pub(super) fn is_compat_sidecar_filename(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("-svg.") || lower.contains("-colrv1.") || lower.contains("-compat-")
}

/// Delete sibling static TTFs when VF is primary. Keeps VFs + compat sidecars.
/// Also drops matching `%LOCALAPPDATA%\Font Manager\gdi-maps` stage copies.
/// Returns `(deleted, locked)`.
pub(super) fn purge_redundant_statics_in_dir(dir: &Path, family: &str) -> (usize, usize) {
    purge_redundant_statics_in_dir_cancelable(dir, family, None)
}

pub(super) fn recycle_static_or_test_delete(path: &Path) -> Result<(), String> {
    guard_test_path(path);
    if !path.exists() {
        intact_forget(path);
        return Ok(());
    }
    #[cfg(test)]
    {
        delete_font_file(path)
    }
    #[cfg(not(test))]
    {
        unregister_path(path);
        intact_forget(path);
        gdi_flush_local();
        #[cfg(windows)]
        {
            recycle_bin_windows(path)
        }
        #[cfg(not(windows))]
        {
            fs::remove_file(path).map_err(|e| e.to_string())
        }
    }
}

pub(super) fn file_is_variable_font(path: &Path) -> bool {
    if let Some(is_var) = crate::scanner::file_has_variations(path) {
        return is_var;
    }
    let Ok(bytes) = fs::read(path) else {
        return false;
    };
    // Real SFNT with core tables that failed Fontations is never treated as VF by filename.
    if crate::namepatch::has_table(&bytes, b"head") || crate::namepatch::has_table(&bytes, b"name") {
        return false;
    }
    path.file_name()
        .and_then(|s| s.to_str())
        .map(is_variable_face_filename)
        .unwrap_or(false)
}

/// True when any intact font file in `dir` provides italic coverage (either an italic
/// filename or a variable font whose `fvar` table includes an `ital`/`slnt` axis).
pub(super) fn dir_has_any_italic_face(dir: &Path) -> bool {
    let mut files = Vec::new();
    walk_font_files(dir, &mut files);
    for path in files {
        if !ttf_intact(&path) {
            continue;
        }
        let name_italic = path
            .file_name()
            .and_then(|s| s.to_str())
            .map(|n| n.to_ascii_lowercase().contains("italic"))
            .unwrap_or(false);
        if name_italic {
            return true;
        }
        if let Ok(bytes) = fs::read(&path)
            && let Some(axes) = crate::scanner::variation_axis_tags_from_bytes(&bytes)
            && axes.iter().any(|t| t == "ital" || t == "slnt")
        {
            return true;
        }
    }
    false
}

/// True when any intact variable font in `dir` covers italic (italic VF filename or `ital`/`slnt` axis).
pub(super) fn dir_has_italic_vf_or_axis(dir: &Path) -> bool {
    let mut files = Vec::new();
    walk_font_files(dir, &mut files);
    for path in files {
        if !ttf_intact(&path) || !file_is_variable_font(&path) {
            continue;
        }
        let name_italic = path
            .file_name()
            .and_then(|s| s.to_str())
            .map(|n| n.to_ascii_lowercase().contains("italic"))
            .unwrap_or(false);
        if name_italic {
            return true;
        }
        if let Ok(bytes) = fs::read(&path)
            && let Some(axes) = crate::scanner::variation_axis_tags_from_bytes(&bytes)
            && axes.iter().any(|t| t == "ital" || t == "slnt")
        {
            return true;
        }
    }
    false
}

/// True when `dir` holds any intact static (non-variable) italic font file.
pub(super) fn dir_has_static_italic_file(dir: &Path) -> bool {
    let mut files = Vec::new();
    walk_font_files(dir, &mut files);
    files.iter().any(|path| {
        ttf_intact(path)
            && !file_is_variable_font(path)
            && path
                .file_name()
                .and_then(|s| s.to_str())
                .map(|n| n.to_ascii_lowercase().contains("italic"))
                .unwrap_or(false)
    })
}

/// B2/B3 guard: only purge sibling static faces when VF primary activation is safe:
/// - never purge static faces in local-uploaded folders (`FetchIntent::Local`)
/// - never purge when Win32 `nameID 1` mismatches `family` or exceeds `LF_FACESIZE - 1` (31 UTF-16)
/// - never purge when the VF has non-standard/parametric axes outside `wght`/`wdth`/`ital`/`slnt`
/// - never purge static italics when the family ships italics and no italic VF / `ital`/`slnt` axis is present.
pub(super) fn vf_primary_purge_safe_for_dir(dir: &Path, family: &str) -> bool {
    if read_download_source(dir) == Some(FetchIntent::Local) {
        return false;
    }
    let trimmed = family.trim();
    if trimmed.is_empty() || trimmed.encode_utf16().count() > 31 {
        return false;
    }
    let mut files = Vec::new();
    walk_font_files(dir, &mut files);
    let mut found_safe_vf = false;
    for path in files {
        if !ttf_intact(&path) {
            continue;
        }
        let Ok(bytes) = fs::read(&path) else {
            continue;
        };
        if let Some(axis_tags) = crate::scanner::variation_axis_tags_from_bytes(&bytes) {
            if axis_tags.is_empty() {
                continue;
            }
            const STD_AXES: &[&str] = &["wght", "wdth", "ital", "slnt"];
            if axis_tags.iter().any(|tag| !STD_AXES.contains(&tag.as_str())) {
                return false;
            }
            let info = crate::scanner::analyze_font_file(&path);
            if !info.supported || !info.is_variable {
                return false;
            }
            if let Some(ref tf) = info.typographic_family
                && !tf.trim().eq_ignore_ascii_case(trimmed)
            {
                return false;
            }
            let win32_id1 = crate::namepatch::read_name_id(&bytes, 1).or(info.win32_family);
            if let Some(ref w32) = win32_id1 {
                let w32t = w32.trim();
                if w32t.encode_utf16().count() > 31 || !w32t.eq_ignore_ascii_case(trimmed) {
                    return false;
                }
            }
            found_safe_vf = true;
            continue;
        }
        if crate::namepatch::has_table(&bytes, b"head")
            || crate::namepatch::has_table(&bytes, b"name")
        {
            continue;
        }
        let is_var_stub = path
            .file_name()
            .and_then(|s| s.to_str())
            .map(is_variable_face_filename)
            .unwrap_or(false);
        if is_var_stub {
            found_safe_vf = true;
        }
    }
    if found_safe_vf
        && google_catalog_meta(family).map(|m| m.italic).unwrap_or(false)
        && dir_has_static_italic_file(dir)
        && !dir_has_italic_vf_or_axis(dir)
    {
        return false;
    }
    found_safe_vf
}

/// 1.0.206ad: check cancel between file deletes so mid-dir mouse Cancel can abort.
pub(super) fn purge_redundant_statics_in_dir_cancelable(
    dir: &Path,
    family: &str,
    cancel: Option<&AtomicBool>,
) -> (usize, usize) {
    if cancel.map(|c| c.load(Ordering::SeqCst)).unwrap_or(false) {
        return (0, 0);
    }
    if !dir_vf_primary_ready(dir, family) || !vf_primary_purge_safe_for_dir(dir, family) {
        return (0, 0);
    }
    let mut deleted = 0usize;
    let mut locked = 0usize;
    let mut files = Vec::new();
    walk_font_files(dir, &mut files);
    for path in files {
        if cancel.map(|c| c.load(Ordering::SeqCst)).unwrap_or(false) {
            break;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if file_is_variable_font(&path) || is_compat_sidecar_filename(name) {
            continue;
        }
        // Drop gdi-maps stage copy first (hash of Documents path).
        if let Some(dest) = gdi_map_dest_for(&path) {
            unregister_path(&dest);
            let _ = delete_font_file(&dest);
        }
        unregister_path(&path);
        match recycle_static_or_test_delete(&path) {
            Ok(()) => deleted = deleted.saturating_add(1),
            Err(_) => locked = locked.saturating_add(1),
        }
    }
    // Recalc planned / .complete to intact vars only.
    let mut vars = Vec::new();
    let mut again = Vec::new();
    walk_font_files(dir, &mut again);
    for p in again {
        let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if (is_variable_face_filename(name) || file_is_variable_font(&p)) && ttf_intact(&p) {
            vars.push(name.to_string());
        }
    }
    if !vars.is_empty() {
        write_google_planned(dir, &vars);
        let intact = count_intact_planned_keys(dir, &vars);
        if intact >= vars.len() {
            mark_family_complete(dir, vars.len());
        } else {
            write_expected_faces(dir, vars.len());
            clear_complete_marker(dir);
        }
    }
    (deleted, locked)
}

#[allow(dead_code)] // available for Deactivate/Quit hooks; sync walks dirs directly
pub(super) fn purge_redundant_statics_for_family(app: &AppHandle, family: &str) -> (usize, usize) {
    let mut deleted = 0usize;
    let mut locked = 0usize;
    for dir in family_locations(app, family) {
        let (d, l) = purge_redundant_statics_in_dir(&dir, family);
        deleted = deleted.saturating_add(d);
        locked = locked.saturating_add(l);
    }
    (deleted, locked)
}
