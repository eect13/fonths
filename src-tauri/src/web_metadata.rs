//! Trusted Live Web Metadata Lookup & Safe External Verification Search.
//!
//! Queries ONLY curated, trusted font metadata APIs:
//! 1. Official Google Fonts Live Directory (`https://fonts.google.com/metadata/fonts`)
//! 2. Fontsource Live REST API (`https://api.fontsource.org/v1/fonts/{slug}`)
//!
//! Strict honesty rules:
//! - Requires exact normalized family match before returning a hit.
//! - Only sets `license = Some("free")` when verified against an explicit open-source
//!   SPDX / Google Fonts license allowlist (OFL, Apache-2.0, UFL, MIT, CC0, BSD).
//! - Manual trusted browser searches are restricted to an explicit allowlist of reputable
//!   foundries / catalogs (`Fonts In Use`, `Google Fonts`, `Fontshare`, `Adobe Fonts`, `MyFonts`).

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WebFontMetadataHit {
    pub query_family: String,
    pub matched_family: String,
    pub category: Option<String>,
    pub license: Option<String>,
    pub license_name: Option<String>,
    pub foundry: Option<String>,
    pub designer: Option<String>,
    pub tags: Vec<String>,
    pub provider: String,
    pub verified_at: String,
}

struct CachedGoogleDirectory {
    fetched_at: Instant,
    by_exact: HashMap<String, GoogleDirEntry>,
    by_norm: HashMap<String, GoogleDirEntry>,
}

#[derive(Clone)]
struct GoogleDirEntry {
    family: String,
    category: Option<String>,
    license: Option<String>,
    license_name: Option<String>,
    designer: Option<String>,
    tags: Vec<String>,
}

fn google_dir_cache() -> &'static Mutex<Option<CachedGoogleDirectory>> {
    static CACHE: OnceLock<Mutex<Option<CachedGoogleDirectory>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn hit_cache() -> &'static Mutex<HashMap<String, Option<WebFontMetadataHit>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<WebFontMetadataHit>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

const NOISE_WORDS: &[&str] = &[
    "variable",
    "variablefont",
    "varfont",
    "vf",
    "static",
    "regular",
    "normal",
    "roman",
    "italic",
    "italics",
    "ital",
    "oblique",
    "bold",
    "semibold",
    "demibold",
    "extrabold",
    "ultrabold",
    "medium",
    "light",
    "extralight",
    "ultralight",
    "thin",
    "hairline",
    "black",
    "heavy",
    "webfont",
    "web",
];

pub fn normalize_family_key(name: &str) -> String {
    let mut words: Vec<String> = Vec::new();
    let mut cleaned = String::with_capacity(name.len());
    let mut in_bracket = false;
    let mut prev_lower = false;
    for ch in name.chars() {
        if ch == '[' {
            in_bracket = true;
            cleaned.push(' ');
            prev_lower = false;
            continue;
        }
        if ch == ']' {
            in_bracket = false;
            cleaned.push(' ');
            prev_lower = false;
            continue;
        }
        if in_bracket {
            continue;
        }
        if ch == '-' || ch == '_' || ch.is_whitespace() {
            cleaned.push(' ');
            prev_lower = false;
            continue;
        }
        if ch.is_ascii_uppercase() && prev_lower {
            cleaned.push(' ');
        }
        cleaned.push(ch);
        prev_lower = ch.is_ascii_lowercase();
    }
    for raw in cleaned.split_whitespace() {
        let tok: String = raw
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .flat_map(|c| c.to_lowercase())
            .collect();
        if !tok.is_empty() {
            words.push(tok);
        }
    }
    while let Some(last) = words.last() {
        if words.len() <= 1 || !NOISE_WORDS.contains(&last.as_str()) {
            break;
        }
        words.pop();
    }
    words.join("")
}

pub fn fontsource_slug(family: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in family.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    out.trim_end_matches('-').to_string()
}

pub fn map_google_category(raw: Option<&str>, stroke: Option<&str>, cls: &[String]) -> Option<String> {
    let lower = raw
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase()
        .replace([' ', '-'], "_");
    let stroke_l = stroke
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase()
        .replace([' ', '-'], "_");
    if lower.contains("SYMBOL")
        || lower == "ICONS"
        || lower == "ICON"
        || cls.iter().any(|c| {
            let cu = c.trim().to_ascii_uppercase();
            cu == "SYMBOLS" || cu == "SYMBOL" || cu == "ICONS"
        })
    {
        return Some("icons".into());
    }
    if lower.contains("MONOSPACE") || cls.iter().any(|c| c.eq_ignore_ascii_case("Monospace")) {
        return Some("mono".into());
    }
    if lower.contains("HANDWRITING") {
        return Some("handwriting".into());
    }
    if lower.contains("DISPLAY") {
        return Some("display".into());
    }
    if lower == "SERIF"
        || lower == "SLAB_SERIF"
        || (stroke_l.contains("SERIF") && !stroke_l.contains("SANS"))
    {
        return Some("serif".into());
    }
    if lower == "SANS_SERIF" || stroke_l.contains("SANS") {
        return Some("sans".into());
    }
    None
}

pub fn map_spdx_open_license(raw: Option<&str>) -> Option<(String, String)> {
    let token = raw?.trim();
    if token.is_empty() {
        return None;
    }
    let up = token.to_ascii_uppercase();
    match up.as_str() {
        "OFL" | "OFL-1.1" | "SIL OFL" => {
            Some(("free".into(), "SIL Open Font License 1.1".into()))
        }
        "APACHE2" | "APACHE-2.0" => Some(("free".into(), "Apache License 2.0".into())),
        "UFL" | "UFL-1.0" => Some(("free".into(), "Ubuntu Font Licence 1.0".into())),
        "MIT" => Some(("free".into(), "MIT License".into())),
        "CC0" | "CC0-1.0" => Some(("free".into(), "CC0 1.0 Universal".into())),
        "BSD-3-CLAUSE" | "BSD-2-CLAUSE" | "BSD" => Some(("free".into(), "BSD License".into())),
        _ => None,
    }
}

pub fn map_fontsource_category(raw: Option<&str>) -> Option<String> {
    match raw?.trim().to_ascii_lowercase().as_str() {
        "sans-serif" | "sans" => Some("sans".into()),
        "serif" => Some("serif".into()),
        "monospace" | "mono" => Some("mono".into()),
        "display" => Some("display".into()),
        "handwriting" => Some("handwriting".into()),
        _ => None,
    }
}

fn today_iso_date() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Civil date from unix days (Howard Hinnant algorithm).
    let days = (secs / 86_400) as i64 + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let yr = if m <= 2 { y + 1 } else { y };
    format!("{yr:04}-{m:02}-{d:02}")
}

fn fetch_google_directory() -> Option<(HashMap<String, GoogleDirEntry>, HashMap<String, GoogleDirEntry>)> {
    if let Ok(guard) = google_dir_cache().lock()
        && let Some(cached) = guard.as_ref()
        && cached.fetched_at.elapsed() < Duration::from_secs(30 * 60)
    {
        return Some((cached.by_exact.clone(), cached.by_norm.clone()));
    }

    let res = crate::google_cdn::shared_blocking_client()
        .get("https://fonts.google.com/metadata/fonts")
        .timeout(Duration::from_secs(12))
        .send()
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    let body = res.text().ok()?;
    let json_text = crate::gfsource::strip_xssi(&body);
    let val: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let list = val.get("familyMetadataList")?.as_array()?;

    let mut by_exact = HashMap::new();
    let mut by_norm = HashMap::new();
    for item in list {
        let Some(family) = item.get("family").and_then(|v| v.as_str()).map(str::trim) else {
            continue;
        };
        if family.is_empty() {
            continue;
        }
        let classifications: Vec<String> = item
            .get("classifications")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let stroke = item.get("stroke").and_then(|v| v.as_str());
        let mut category = map_google_category(
            item.get("category").and_then(|v| v.as_str()),
            stroke,
            &classifications,
        );
        let fam_lower = family.to_ascii_lowercase();
        let is_emoji = fam_lower.contains("emoji");
        let is_material_icons = fam_lower.starts_with("material icons")
            || fam_lower.starts_with("material symbols");
        if is_emoji || is_material_icons {
            category = Some("icons".into());
        }
        let lic = map_spdx_open_license(item.get("license").and_then(|v| v.as_str())).or_else(|| {
            if item.get("isOpenSource").and_then(|v| v.as_bool()) == Some(true) {
                Some(("free".into(), "Open Font License (Google Fonts)".into()))
            } else {
                None
            }
        });
        let designers: Vec<String> = item
            .get("designers")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let mut tags = Vec::new();
        let stroke_norm = stroke
            .unwrap_or("")
            .trim()
            .to_ascii_uppercase()
            .replace([' ', '-'], "_");
        if stroke_norm == "SLAB_SERIF"
            || classifications.iter().any(|c| c.eq_ignore_ascii_case("Slab Serif"))
        {
            tags.push("slab".to_string());
        }
        if category.as_deref() == Some("mono") {
            tags.push("coding".to_string());
        }
        if is_emoji {
            tags.push("emoji".to_string());
        }
        if classifications.iter().any(|c| c.eq_ignore_ascii_case("Symbols"))
            || category.as_deref() == Some("icons") && !is_emoji
        {
            tags.push("symbols".to_string());
        }
        if item
            .get("colorCapabilities")
            .and_then(|v| v.as_array())
            .map(|arr| !arr.is_empty())
            .unwrap_or(false)
        {
            tags.push("color".to_string());
        }
        if item.get("isNoto").and_then(|v| v.as_bool()) == Some(true)
            || fam_lower.starts_with("noto ")
        {
            tags.push("noto".to_string());
        }
        if item
            .get("axes")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter().any(|ax| {
                    ax.get("tag").and_then(|t| t.as_str()) == Some("wdth")
                        && ax.get("min").and_then(|m| m.as_f64()).is_some_and(|m| m <= 85.0)
                })
            })
            .unwrap_or(false)
        {
            tags.push("condensed".to_string());
        }
        let entry = GoogleDirEntry {
            family: family.to_string(),
            category,
            license: lic.as_ref().map(|(l, _)| l.clone()),
            license_name: lic.map(|(_, n)| n),
            designer: if designers.is_empty() {
                None
            } else {
                Some(designers.join(", "))
            },
            tags,
        };
        by_exact.entry(family.to_ascii_lowercase()).or_insert_with(|| entry.clone());
        let norm = normalize_family_key(family);
        if !norm.is_empty() {
            by_norm.entry(norm).or_insert(entry);
        }
    }

    if let Ok(mut guard) = google_dir_cache().lock() {
        *guard = Some(CachedGoogleDirectory {
            fetched_at: Instant::now(),
            by_exact: by_exact.clone(),
            by_norm: by_norm.clone(),
        });
    }
    Some((by_exact, by_norm))
}

#[derive(Deserialize)]
struct FontsourceApiResponse {
    family: Option<String>,
    category: Option<String>,
    license: Option<FontsourceLicenseObj>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum FontsourceLicenseObj {
    Str(String),
    Obj {
        #[serde(rename = "type")]
        kind: Option<String>,
    },
}

fn fetch_fontsource_entry(query_family: &str, verified_at: &str) -> Option<WebFontMetadataHit> {
    let slug = fontsource_slug(query_family);
    if slug.is_empty() {
        return None;
    }
    let url = format!("https://api.fontsource.org/v1/fonts/{slug}");
    let res = crate::google_cdn::shared_blocking_client()
        .get(&url)
        .timeout(Duration::from_secs(8))
        .send()
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    let text = res.text().ok()?;
    let parsed: FontsourceApiResponse = serde_json::from_str(&text).ok()?;
    let matched_family = parsed.family.as_deref()?.trim().to_string();
    if normalize_family_key(&matched_family) != normalize_family_key(query_family) {
        return None;
    }
    let lic_str = match parsed.license.as_ref() {
        Some(FontsourceLicenseObj::Str(s)) => Some(s.as_str()),
        Some(FontsourceLicenseObj::Obj { kind }) => kind.as_deref(),
        None => None,
    };
    let lic = map_spdx_open_license(lic_str);
    let category = map_fontsource_category(parsed.category.as_deref());
    let tags = if category.as_deref() == Some("mono") {
        vec!["coding".to_string()]
    } else {
        Vec::new()
    };
    Some(WebFontMetadataHit {
        query_family: query_family.to_string(),
        matched_family,
        category,
        license: lic.as_ref().map(|(l, _)| l.clone()),
        license_name: lic.map(|(_, n)| n),
        foundry: None,
        designer: None,
        tags,
        provider: "Fontsource API".into(),
        verified_at: verified_at.to_string(),
    })
}

pub fn lookup_web_font_metadata_blocking(families: &[String]) -> Vec<WebFontMetadataHit> {
    let verified_at = today_iso_date();
    let mut results: Vec<WebFontMetadataHit> = Vec::new();
    let mut uncached: Vec<String> = Vec::new();
    let mut seen_norm: HashSet<String> = HashSet::new();

    for raw in families {
        let trimmed = raw.trim();
        let norm = normalize_family_key(trimmed);
        if norm.is_empty() || !seen_norm.insert(norm.clone()) {
            continue;
        }
        if let Ok(cache) = hit_cache().lock()
            && let Some(cached) = cache.get(&norm)
        {
            if let Some(hit) = cached {
                results.push(hit.clone());
            }
            continue;
        }
        uncached.push(trimmed.to_string());
    }

    if uncached.is_empty() {
        return results;
    }

    let google_dir = fetch_google_directory();
    let mut remaining_for_fontsource: Vec<(String, String)> = Vec::new();

    for q in uncached {
        let norm = normalize_family_key(&q);
        let exact = q.to_ascii_lowercase();
        let dir_hit = google_dir
            .as_ref()
            .and_then(|(by_exact, by_norm)| by_exact.get(&exact).or_else(|| by_norm.get(&norm)));
        if let Some(entry) = dir_hit {
            let hit = WebFontMetadataHit {
                query_family: q,
                matched_family: entry.family.clone(),
                category: entry.category.clone(),
                license: entry.license.clone(),
                license_name: entry.license_name.clone(),
                foundry: None,
                designer: entry.designer.clone(),
                tags: entry.tags.clone(),
                provider: "Google Fonts (live)".into(),
                verified_at: verified_at.clone(),
            };
            if let Ok(mut cache) = hit_cache().lock() {
                cache.insert(norm, Some(hit.clone()));
            }
            results.push(hit);
        } else {
            remaining_for_fontsource.push((q, norm));
        }
    }

    for (idx, (q, norm)) in remaining_for_fontsource.into_iter().take(12).enumerate() {
        if idx > 0 {
            std::thread::sleep(Duration::from_millis(100));
        }
        let hit = fetch_fontsource_entry(&q, &verified_at);
        if let Ok(mut cache) = hit_cache().lock() {
            cache.insert(norm, hit.clone());
        }
        if let Some(h) = hit {
            results.push(h);
        }
    }

    results
}

#[tauri::command]
pub async fn lookup_web_font_metadata(families: Vec<String>) -> Result<Vec<WebFontMetadataHit>, String> {
    tauri::async_runtime::spawn_blocking(move || lookup_web_font_metadata_blocking(&families))
        .await
        .map_err(|e| e.to_string())
}

pub fn percent_encode_query(raw: &str) -> String {
    let trimmed = raw.trim();
    let mut out = String::new();
    for &byte in trimmed.as_bytes().iter().take(120) {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else if byte == b' ' {
            out.push_str("%20");
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

pub fn build_trusted_search_url(provider: &str, query: &str) -> Result<String, String> {
    let enc = percent_encode_query(query);
    if enc.is_empty() {
        return Err("empty font query".into());
    }
    match provider.trim().to_ascii_lowercase().as_str() {
        "fontsinuse" => Ok(format!("https://fontsinuse.com/search?terms={enc}")),
        "google" => Ok(format!("https://fonts.google.com/?query={enc}")),
        "fontshare" => Ok(format!("https://www.fontshare.com/?q={enc}")),
        "adobe" => Ok(format!("https://fonts.adobe.com/search?query={enc}")),
        "myfonts" => Ok(format!("https://www.myfonts.com/search?query={enc}")),
        _ => Err("unsupported search provider".into()),
    }
}

#[tauri::command]
pub fn open_trusted_web_search(provider: String, query: String) -> Result<String, String> {
    let url = build_trusted_search_url(&provider, &query)?;
    if !crate::activate::sandbox_active() {
        #[cfg(windows)]
        {
            std::process::Command::new("rundll32.exe")
                .args(["url.dll,FileProtocolHandler", &url])
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .arg(&url)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let _ = std::process::Command::new("xdg-open").arg(&url).spawn();
        }
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_spdx_and_trusted_search_contracts() {
        assert_eq!(fontsource_slug("Geist Mono"), "geist-mono");
        assert_eq!(fontsource_slug("Open Sans"), "open-sans");
        assert_eq!(normalize_family_key("Amulya-VariableItalic"), "amulya");
        assert_eq!(normalize_family_key("Arial Narrow Bold"), "arialnarrow");

        assert_eq!(
            map_spdx_open_license(Some("OFL-1.1")),
            Some(("free".into(), "SIL Open Font License 1.1".into()))
        );
        assert_eq!(map_spdx_open_license(Some("Commercial")), None);
        assert_eq!(map_spdx_open_license(Some("Proprietary")), None);

        assert_eq!(
            build_trusted_search_url("fontsinuse", "Amulya Italic").unwrap(),
            "https://fontsinuse.com/search?terms=Amulya%20Italic"
        );
        assert_eq!(
            build_trusted_search_url("myfonts", "Futura & Co").unwrap(),
            "https://www.myfonts.com/search?query=Futura%20%26%20Co"
        );
        assert!(build_trusted_search_url("dafont", "Amulya").is_err());
        assert!(build_trusted_search_url("google", "   ").is_err());
    }

    #[test]
    fn google_metadata_category_and_symbols_mapping() {
        assert_eq!(map_google_category(Some("Sans Serif"), None, &[]), Some("sans".into()));
        assert_eq!(map_google_category(Some("SANS_SERIF"), None, &[]), Some("sans".into()));
        assert_eq!(map_google_category(Some("Serif"), Some("Slab Serif"), &[]), Some("serif".into()));
        assert_eq!(map_google_category(Some("Slab Serif"), None, &[]), Some("serif".into()));
        assert_eq!(
            map_google_category(Some("Sans Serif"), None, &[String::from("Symbols")]),
            Some("icons".into())
        );
        assert_eq!(
            map_google_category(Some("Symbols"), None, &[]),
            Some("icons".into())
        );
    }
}
