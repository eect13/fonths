//! Zero-copy OpenType font metadata, layout, cmap, and system-font parser powered by
//! Google Fontations (`read-fonts`) + `memmap2` (plus WOFF1 & WOFF2 decompression).
//!
//! Replaces legacy `ttf-parser` and Windows DirectWrite COM enumeration while keeping
//! 100% of existing Tauri command names and JSON payloads intact.

use crate::activate;
use crate::scanner::read_name_string;
use flate2::read::ZlibDecoder;
use memmap2::Mmap;
use read_fonts::{
    tables::{
        cmap::{CmapSubtable, PlatformId},
        post::Post,
    },
    types::{GlyphId16, NameId, Tag},
    FileRef, FontRef, TableProvider,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::AppHandle;

#[derive(Serialize, Clone)]
pub struct CmapGlyph {
    pub cp: u32,
    pub gid: u16,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty", rename = "unicodeName")]
    pub unicode_name: String,
}

#[derive(Debug, Serialize, serde::Deserialize, Clone)]
pub struct FontAxisOut {
    pub tag: String,
    pub name: String,
    pub min: f64,
    pub max: f64,
    #[serde(rename = "def")]
    pub def_value: f64,
}

#[derive(Debug, Serialize, serde::Deserialize, Clone)]
pub struct FontMetricsOut {
    pub upem: u16,
    #[serde(rename = "weightClass")]
    pub weight_class: u16,
    #[serde(rename = "widthClass")]
    pub width_class: u16,
    #[serde(rename = "xHeight", skip_serializing_if = "Option::is_none")]
    pub x_height: Option<i16>,
    #[serde(rename = "capHeight", skip_serializing_if = "Option::is_none")]
    pub cap_height: Option<i16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub panose: Option<Vec<u8>>,
    #[serde(rename = "familyClass", skip_serializing_if = "Option::is_none")]
    pub family_class: Option<u16>,
    #[serde(rename = "isFixedPitch", skip_serializing_if = "Option::is_none")]
    pub is_fixed_pitch: Option<bool>,
}

#[derive(Debug, Serialize, serde::Deserialize, Clone)]
pub struct FontLayout {
    pub axes: Vec<FontAxisOut>,
    #[serde(rename = "otFeatures")]
    pub ot_features: Vec<String>,
    pub variable: bool,
    #[serde(rename = "glyphCount")]
    pub glyph_count: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metrics: Option<FontMetricsOut>,
}

#[derive(Serialize, Clone)]
pub struct DiffOut {
    pub near: bool,
    pub diffs: u64,
}

fn u16be(data: &[u8], o: usize) -> Option<u16> {
    let bytes: [u8; 2] = data.get(o..o + 2)?.try_into().ok()?;
    Some(u16::from_be_bytes(bytes))
}

fn u32be(data: &[u8], o: usize) -> Option<u32> {
    let bytes: [u8; 4] = data.get(o..o + 4)?.try_into().ok()?;
    Some(u32::from_be_bytes(bytes))
}

fn decode_woff1(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < 44 {
        return Err("woff header".into());
    }
    let flavor = u32be(data, 4).ok_or("woff flavor")?;
    let num_tables = u16be(data, 12).ok_or("woff tables")? as usize;
    let mut tables: Vec<(u32, Vec<u8>)> = Vec::with_capacity(num_tables);
    for i in 0..num_tables {
        let o = 44 + i * 20;
        let tag = u32be(data, o).ok_or("woff tag")?;
        let offset = u32be(data, o + 4).ok_or("woff offset")? as usize;
        let comp_len = u32be(data, o + 8).ok_or("woff comp")? as usize;
        let orig_len = u32be(data, o + 12).ok_or("woff orig")? as usize;
        let end = offset.checked_add(comp_len).ok_or("woff range")?;
        if end > data.len() {
            return Err("woff table truncated".into());
        }
        let slice = &data[offset..end];
        let raw = if comp_len >= orig_len {
            slice.get(..orig_len).unwrap_or(slice).to_vec()
        } else {
            let mut out = Vec::with_capacity(orig_len);
            ZlibDecoder::new(slice)
                .read_to_end(&mut out)
                .map_err(|e| e.to_string())?;
            out.truncate(orig_len);
            out
        };
        tables.push((tag, raw));
    }
    let n = tables.len() as u16;
    let mut search = 1u16;
    let mut exp = 0u16;
    while (search as u32) * 2 <= u32::from(n) {
        search *= 2;
        exp += 1;
    }
    let search_range = search.saturating_mul(16);
    let range_shift = n.saturating_mul(16).saturating_sub(search_range);
    let mut out = Vec::new();
    out.extend_from_slice(&flavor.to_be_bytes());
    out.extend_from_slice(&n.to_be_bytes());
    out.extend_from_slice(&search_range.to_be_bytes());
    out.extend_from_slice(&exp.to_be_bytes());
    out.extend_from_slice(&range_shift.to_be_bytes());
    let mut offset = 12 + 16 * tables.len();
    let mut dir = Vec::new();
    let mut body = Vec::new();
    for (tag, raw) in &tables {
        let padded = (raw.len() + 3) & !3;
        dir.extend_from_slice(&tag.to_be_bytes());
        dir.extend_from_slice(&0u32.to_be_bytes());
        dir.extend_from_slice(&(offset as u32).to_be_bytes());
        dir.extend_from_slice(&(raw.len() as u32).to_be_bytes());
        body.extend_from_slice(raw);
        body.resize(body.len() + (padded - raw.len()), 0);
        offset += padded;
    }
    out.extend_from_slice(&dir);
    out.extend_from_slice(&body);
    Ok(out)
}

enum SfntSlice<'a> {
    Borrowed(&'a [u8]),
    Owned(Vec<u8>),
}

impl<'a> SfntSlice<'a> {
    fn as_slice(&self) -> &[u8] {
        match self {
            SfntSlice::Borrowed(b) => b,
            SfntSlice::Owned(v) => v.as_slice(),
        }
    }
}

/// Decompress WOFF1/WOFF2 payloads to raw SFNT bytes for GDI session staging.
/// Returns `Ok(None)` when the input is already raw TTF/OTF/TTC.
pub fn decode_woff_to_sfnt(data: &[u8]) -> Result<Option<Vec<u8>>, String> {
    if data.len() < 4 {
        return Err("file too small".into());
    }
    if data.starts_with(b"wOFF") {
        return decode_woff1(data).map(Some);
    }
    if data.starts_with(b"wOF2") {
        let decoded = wuff::decompress_woff2(data).map_err(|e| format!("woff2: {e:?}"))?;
        return Ok(Some(decoded));
    }
    Ok(None)
}

fn sfnt_view<'a>(data: &'a [u8]) -> Result<SfntSlice<'a>, String> {
    if let Some(decoded) = decode_woff_to_sfnt(data)? {
        return Ok(SfntSlice::Owned(decoded));
    }
    Ok(SfntSlice::Borrowed(data))
}

fn with_face<T>(data: &[u8], f: impl FnOnce(&FontRef<'_>) -> T) -> Result<T, String> {
    let view = sfnt_view(data)?;
    let file_ref = FileRef::new(view.as_slice()).map_err(|e| format!("read-fonts: {e}"))?;
    match file_ref {
        FileRef::Font(font) => Ok(f(&font)),
        FileRef::Collection(col) => {
            let count = col.len();
            let mut last_err = String::from("no faces");
            for i in 0..count {
                match col.get(i) {
                    Ok(font) => return Ok(f(&font)),
                    Err(e) => last_err = format!("read-fonts: {e} (faces {count})"),
                }
            }
            Err(last_err)
        }
    }
}

fn all_faces<T>(
    data: &[u8],
    mut f: impl FnMut(u32, usize, &FontRef<'_>) -> T,
) -> Result<Vec<T>, String> {
    let view = sfnt_view(data)?;
    let file_ref = FileRef::new(view.as_slice()).map_err(|e| format!("read-fonts: {e}"))?;
    match file_ref {
        FileRef::Font(font) => Ok(vec![f(0, 1, &font)]),
        FileRef::Collection(col) => {
            let count = col.len() as usize;
            let mut out = Vec::with_capacity(count);
            for i in 0..col.len() {
                if let Ok(font) = col.get(i) {
                    out.push(f(i, count, &font));
                }
            }
            if out.is_empty() {
                Err("no faces".into())
            } else {
                Ok(out)
            }
        }
    }
}

fn is_unicode_cmap_encoding(platform_id: PlatformId, encoding_id: u16) -> bool {
    platform_id == PlatformId::Unicode
        || (platform_id == PlatformId::Windows && matches!(encoding_id, 1 | 10))
}

fn is_preserved_unicode_acronym(upper: &str) -> bool {
    matches!(
        upper,
        "CJK"
            | "ASCII"
            | "ID"
            | "OK"
            | "SOS"
            | "ATM"
            | "VIP"
            | "VS"
            | "NG"
            | "CL"
            | "WC"
            | "JP"
            | "KR"
            | "US"
            | "UK"
            | "TV"
            | "CD"
            | "DVD"
            | "PC"
            | "DJ"
            | "II"
            | "III"
            | "IV"
            | "VI"
            | "VII"
            | "VIII"
            | "IX"
            | "XI"
            | "XII"
    )
}

fn title_case_segment(seg: &str, is_first_word: bool) -> String {
    if seg.is_empty() {
        return String::new();
    }
    let upper = seg.to_ascii_uppercase();
    if is_preserved_unicode_acronym(&upper) {
        return upper;
    }
    let lower = seg.to_ascii_lowercase();
    if !is_first_word && matches!(lower.as_str(), "of" | "with" | "and" | "on" | "in" | "for" | "to") {
        return lower;
    }
    let mut chars = lower.chars();
    match chars.next() {
        Some(first) => {
            let mut out = String::with_capacity(lower.len());
            out.extend(first.to_uppercase());
            out.push_str(chars.as_str());
            out
        }
        None => String::new(),
    }
}

pub(crate) fn format_unicode_name(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for (idx, word) in raw.split_whitespace().enumerate() {
        if idx > 0 {
            out.push(' ');
        }
        if word.contains('-') {
            for (seg_idx, seg) in word.split('-').enumerate() {
                if seg_idx > 0 {
                    out.push('-');
                }
                out.push_str(&title_case_segment(seg, idx == 0 && seg_idx == 0));
            }
        } else {
            out.push_str(&title_case_segment(word, idx == 0));
        }
    }
    out
}

pub(crate) fn unicode_display_name(cp: u32) -> String {
    char::from_u32(cp)
        .and_then(unicode_names2::name)
        .map(|n| format_unicode_name(&n.to_string()))
        .unwrap_or_default()
}

fn glyph_post_name(post: Option<&Post<'_>>, gid: u16) -> String {
    let Some(p) = post else {
        return String::new();
    };
    let Some(name) = p.glyph_name(GlyphId16::new(gid)) else {
        return String::new();
    };
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == ".notdef" {
        String::new()
    } else {
        trimmed.to_string()
    }
}

fn cmap_from_face(font: &FontRef<'_>) -> Vec<CmapGlyph> {
    let Ok(cmap) = font.cmap() else {
        return Vec::new();
    };
    const CMAP_GLYPH_CAP: usize = 8192;
    let post = font.post().ok();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let data = cmap.offset_data();
    let mut subtables: Vec<(u8, CmapSubtable<'_>)> = Vec::new();
    for rec in cmap.encoding_records() {
        if !is_unicode_cmap_encoding(rec.platform_id(), rec.encoding_id()) {
            continue;
        }
        let Ok(subtable) = rec.subtable(data) else {
            continue;
        };
        let rank = match &subtable {
            CmapSubtable::Format12(_) => 0u8,
            CmapSubtable::Format4(_) => 1u8,
            _ => 2u8,
        };
        subtables.push((rank, subtable));
    }
    subtables.sort_by_key(|(rank, _)| *rank);

    for (_, subtable) in subtables {
        let mut push_pair = |cp: u32, gid: u32| -> bool {
            if out.len() >= CMAP_GLYPH_CAP {
                return true;
            }
            if cp < 0x20 || (0xD800..=0xDFFF).contains(&cp) {
                return false;
            }
            if !seen.insert(cp) {
                return false;
            }
            let gid16 = gid.min(u32::from(u16::MAX)) as u16;
            out.push(CmapGlyph {
                cp,
                gid: gid16,
                name: glyph_post_name(post.as_ref(), gid16),
                unicode_name: unicode_display_name(cp),
            });
            out.len() >= CMAP_GLYPH_CAP
        };
        match subtable {
            CmapSubtable::Format4(t) => {
                for (cp, gid) in t.iter() {
                    if push_pair(cp, gid.to_u32()) {
                        break;
                    }
                }
            }
            CmapSubtable::Format12(t) => {
                for (cp, gid) in t.iter() {
                    if push_pair(cp, gid.to_u32()) {
                        break;
                    }
                }
            }
            CmapSubtable::Format0(t) => {
                for (cp, gid) in t.iter() {
                    if push_pair(cp, gid.to_u32()) {
                        break;
                    }
                }
            }
            CmapSubtable::Format6(t) => {
                for (cp, gid) in t.iter() {
                    if push_pair(cp, gid.to_u32()) {
                        break;
                    }
                }
            }
            CmapSubtable::Format10(t) => {
                for (cp, gid) in t.iter() {
                    if push_pair(cp, gid.to_u32()) {
                        break;
                    }
                }
            }
            CmapSubtable::Format13(t) => {
                for (cp, gid) in t.iter() {
                    if push_pair(cp, gid.to_u32()) {
                        break;
                    }
                }
            }
            _ => {}
        }
        if out.len() >= CMAP_GLYPH_CAP {
            break;
        }
    }
    out.sort_by_key(|g| g.cp);
    out
}

fn snap_fvar(n: f32) -> f64 {
    let x = f64::from(n);
    if !x.is_finite() {
        return 0.0;
    }
    let nearest = x.round();
    let mag = x.abs().max(1.0);
    let ulp = 2.0_f64.powf(mag.log2().floor() - 23.0);
    if (x - nearest).abs() <= ulp * 2.0 {
        return nearest;
    }
    (x * 65536.0).round() / 65536.0
}

fn name_by_id(font: &FontRef<'_>, name_id: NameId) -> Option<String> {
    read_name_string(font, name_id)
}

/// Design-axis names from STAT (`font.stat()`). Overlay when `fvar`'s name is missing or just the tag.
/// STAT-only axes (such as Inter `ital`) are never promoted to `fvar` sliders.
fn stat_axis_names(font: &FontRef<'_>) -> HashMap<String, String> {
    let Ok(stat) = font.stat() else {
        return HashMap::new();
    };
    let Ok(design_axes) = stat.design_axes() else {
        return HashMap::new();
    };
    let mut out = HashMap::new();
    for axis in design_axes {
        let tag = axis.axis_tag().to_string();
        if let Some(name) = name_by_id(font, axis.axis_name_id()) {
            out.insert(tag, name);
        }
    }
    out
}

fn axes_from_face(font: &FontRef<'_>) -> Vec<FontAxisOut> {
    let Ok(fvar) = font.fvar() else {
        return Vec::new();
    };
    let Ok(records) = fvar.axes() else {
        return Vec::new();
    };
    let stat_names = stat_axis_names(font);
    let mut axes = Vec::new();
    for axis in records {
        let tag = axis.axis_tag().to_string();
        let hidden = (axis.flags() & 0x0001) != 0;
        if hidden && tag != "ital" {
            continue;
        }
        let mut name = name_by_id(font, axis.axis_name_id()).unwrap_or_else(|| tag.clone());
        if name == tag
            && let Some(stat) = stat_names.get(&tag) {
                name = stat.clone();
            }
        axes.push(FontAxisOut {
            tag,
            name,
            min: snap_fvar(axis.min_value().to_f32()),
            max: snap_fvar(axis.max_value().to_f32()),
            def_value: snap_fvar(axis.default_value().to_f32()),
        });
    }
    axes
}

fn weight_from_face(font: &FontRef<'_>) -> u16 {
    font.os2()
        .ok()
        .map(|o| o.us_weight_class())
        .filter(|&w| w > 0)
        .unwrap_or(400)
}

fn name_or_file_indicates_italic(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("italic") || lower.contains("oblique") {
        return true;
    }
    lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|tok| {
            let b = tok.as_bytes();
            b.len() == 4
                && matches!(b[0], b'1'..=b'9')
                && b[1] == b'0'
                && b[2] == b'0'
                && b[3] == b'i'
        })
}

fn face_has_italic_or_slant_axis(font: &FontRef<'_>) -> bool {
    font.fvar()
        .ok()
        .and_then(|fv| fv.axes().ok())
        .map(|axes| {
            axes.iter()
                .any(|a| matches!(&a.axis_tag().to_be_bytes(), b"ital" | b"slnt"))
        })
        .unwrap_or(false)
}

fn is_italic_face(font: &FontRef<'_>) -> bool {
    if let Ok(os2) = font.os2() {
        // OS/2 fsSelection bit 0 = ITALIC, bit 9 = OBLIQUE
        let bits = os2.fs_selection().bits();
        if (bits & 0x0001) != 0 || (bits & 0x0200) != 0 {
            return true;
        }
    }
    if font
        .head()
        .ok()
        .map(|h| (h.mac_style().bits() & 0x0002) != 0)
        .unwrap_or(false)
    {
        return true;
    }
    if face_has_italic_or_slant_axis(font) {
        return false;
    }
    [
        NameId::TYPOGRAPHIC_SUBFAMILY_NAME,
        NameId::SUBFAMILY_NAME,
        NameId::FULL_NAME,
    ]
    .into_iter()
    .filter_map(|id| name_by_id(font, id))
    .any(|s| name_or_file_indicates_italic(&s))
}

fn is_italic_face_or_file(font: &FontRef<'_>, file_name: &str) -> bool {
    is_italic_face(font)
        || (!face_has_italic_or_slant_axis(font) && name_or_file_indicates_italic(file_name))
}

fn is_variable_face(font: &FontRef<'_>) -> bool {
    font.fvar()
        .ok()
        .and_then(|fv| fv.axes().ok())
        .map(|a| !a.is_empty())
        .unwrap_or(false)
}

fn metrics_from_face(font: &FontRef<'_>) -> FontMetricsOut {
    let upem = font.head().ok().map(|h| h.units_per_em()).unwrap_or(1000);
    let os2 = font.os2().ok();
    let weight_class = os2
        .as_ref()
        .map(|o| o.us_weight_class())
        .filter(|&w| w > 0)
        .unwrap_or(400);
    let width_class = os2
        .as_ref()
        .map(|o| o.us_width_class())
        .filter(|&w| w > 0)
        .unwrap_or(5);
    let x_height = os2.as_ref().and_then(|o| o.sx_height()).filter(|&n| n > 0);
    let cap_height = os2.as_ref().and_then(|o| o.s_cap_height()).filter(|&n| n > 0);
    let panose = os2.as_ref().map(|o| o.panose_10().to_vec());
    let family_class = os2
        .as_ref()
        .map(|o| o.s_family_class() as u16)
        .filter(|&v| v != 0);
    let is_fixed_pitch = font
        .post()
        .ok()
        .map(|p| p.is_fixed_pitch() != 0)
        .or_else(|| {
            font.table_data(Tag::new(b"post"))
                .and_then(|d| u32be(d.as_bytes(), 12))
                .map(|v| v != 0)
        });

    FontMetricsOut {
        upem,
        weight_class,
        width_class,
        x_height,
        cap_height,
        panose,
        family_class,
        is_fixed_pitch,
    }
}

fn layout_from_face(font: &FontRef<'_>) -> FontLayout {
    let mut ot = BTreeSet::new();
    if let Ok(gsub) = font.gsub()
        && let Ok(flist) = gsub.feature_list() {
            for rec in flist.feature_records() {
                ot.insert(rec.feature_tag().to_string());
            }
        }
    if let Ok(gpos) = font.gpos()
        && let Ok(flist) = gpos.feature_list() {
            for rec in flist.feature_records() {
                ot.insert(rec.feature_tag().to_string());
            }
        }
    let axes = axes_from_face(font);
    let glyph_count = font.maxp().ok().map(|m| m.num_glyphs()).unwrap_or(0);
    FontLayout {
        variable: !axes.is_empty(),
        glyph_count,
        axes,
        ot_features: ot.into_iter().collect(),
        metrics: Some(metrics_from_face(font)),
    }
}

fn hex_sha256(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn hash_file(path: &Path) -> Result<String, String> {
    crate::fast_parse::sha256_file_streaming(path).map_err(|e| e.to_string())
}

fn nearly_same(a: &[u8], b: &[u8]) -> DiffOut {
    if a.len() != b.len() {
        return DiffOut {
            near: false,
            diffs: a.len().abs_diff(b.len()) as u64,
        };
    }
    let cap = 128usize.max(a.len() / 1000);
    let mut diffs = 0usize;
    for (x, y) in a.iter().zip(b.iter()) {
        if x != y {
            diffs += 1;
            if diffs > cap {
                return DiffOut {
                    near: false,
                    diffs: diffs as u64,
                };
            }
        }
    }
    DiffOut {
        near: diffs <= cap,
        diffs: diffs as u64,
    }
}

fn cmap_cache() -> &'static Mutex<HashMap<String, Vec<CmapGlyph>>> {
    static C: OnceLock<Mutex<HashMap<String, Vec<CmapGlyph>>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(crate) fn path_mtime_size_key(path: &Path) -> Option<(String, u64, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime_secs = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let norm = path
        .to_string_lossy()
        .to_ascii_lowercase()
        .replace('/', "\\");
    Some((norm, mtime_secs, meta.len()))
}

type PathCacheKey = (String, u64, u64);
type LayoutCacheMap = Mutex<HashMap<PathCacheKey, FontLayout>>;
type IndexCacheMap = Mutex<HashMap<PathCacheKey, Vec<FontIndexOut>>>;

fn layout_cache() -> &'static LayoutCacheMap {
    static C: OnceLock<LayoutCacheMap> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

fn index_cache() -> &'static IndexCacheMap {
    static C: OnceLock<IndexCacheMap> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn parse_layout_for_path_cached(path: &Path) -> Result<FontLayout, String> {
    let key = path_mtime_size_key(path);
    if let Some(ref k) = key
        && let Ok(cache) = layout_cache().lock()
            && let Some(hit) = cache.get(k) {
                return Ok(hit.clone());
            }
    // Zero-copy mmap + Fontations (`read-fonts`) touches only metadata pages on disk.
    let file = crate::fast_parse::open_shared_read(path).map_err(|e| e.to_string())?;
    let layout = if let Ok(mmap) = unsafe { Mmap::map(&file) } {
        merge_layouts(all_faces(&mmap, |_, _, face| layout_from_face(face))?)?
    } else if let Ok(Some(compact)) = crate::fast_parse::read_metadata_sfnt_bytes(path) {
        merge_layouts(all_faces(&compact, |_, _, face| layout_from_face(face))?)?
    } else {
        let data = std::fs::read(path).map_err(|e| e.to_string())?;
        merge_layouts(all_faces(&data, |_, _, face| layout_from_face(face))?)?
    };
    if let Some(k) = key
        && let Ok(mut cache) = layout_cache().lock() {
            if cache.len() >= 2048 {
                cache.clear();
            }
            cache.insert(k, layout.clone());
        }
    Ok(layout)
}

/// Fast zero-copy read of `OS/2 usWeightClass` for a single font file (defaults to 400 if absent).
pub(crate) fn read_os2_weight_class(path: &Path) -> Option<u16> {
    let file = crate::fast_parse::open_shared_read(path).ok()?;
    if let Ok(mmap) = unsafe { Mmap::map(&file) } {
        let fref = FileRef::new(&mmap).ok()?;
        let face = match fref {
            FileRef::Font(f) => f,
            FileRef::Collection(c) => c.get(0).ok()?,
        };
        return face.os2().ok().map(|o| o.us_weight_class()).filter(|&w| w > 0);
    }
    let compact = crate::fast_parse::read_metadata_sfnt_bytes(path).ok()??;
    let fref = FileRef::new(&compact).ok()?;
    let face = match fref {
        FileRef::Font(f) => f,
        FileRef::Collection(c) => c.get(0).ok()?,
    };
    face.os2().ok().map(|o| o.us_weight_class()).filter(|&w| w > 0)
}

#[tauri::command]
pub async fn parse_family_cmap(app: AppHandle, family: String) -> Result<Vec<CmapGlyph>, String> {
    tauri::async_runtime::spawn_blocking(move || parse_family_cmap_blocking(app, family))
        .await
        .map_err(|e| e.to_string())?
}

pub fn parse_family_cmap_blocking(app: AppHandle, family: String) -> Result<Vec<CmapGlyph>, String> {
    let key = format!("fam:{}", family.to_ascii_lowercase());
    if let Ok(cache) = cmap_cache().lock()
        && let Some(hit) = cache.get(&key) {
            return Ok(hit.clone());
        }
    let path = activate::read_family_font_blocking(app, family, None)?;
    let file = crate::fast_parse::open_shared_read(Path::new(&path)).map_err(|e| e.to_string())?;
    let glyphs = if let Ok(mmap) = unsafe { Mmap::map(&file) } {
        with_face(&mmap, cmap_from_face)?
    } else {
        let data = std::fs::read(&path).map_err(|e| e.to_string())?;
        with_face(&data, cmap_from_face)?
    };
    if let Ok(mut cache) = cmap_cache().lock() {
        if cache.len() >= 128 {
            cache.clear();
        }
        cache.insert(key, glyphs.clone());
    }
    Ok(glyphs)
}

#[tauri::command]
pub async fn parse_font_cmap_path(path: String) -> Result<Vec<CmapGlyph>, String> {
    tauri::async_runtime::spawn_blocking(move || parse_font_cmap_path_blocking(path))
        .await
        .map_err(|e| e.to_string())?
}

pub fn parse_font_cmap_path_blocking(path: String) -> Result<Vec<CmapGlyph>, String> {
    let p = Path::new(&path);
    let key = path_mtime_size_key(p).map(|(norm, m, s)| format!("path:{norm}:{m}:{s}"));
    if let Some(ref k) = key
        && let Ok(cache) = cmap_cache().lock()
        && let Some(hit) = cache.get(k)
    {
        return Ok(hit.clone());
    }
    let file = crate::fast_parse::open_shared_read(p).map_err(|e| e.to_string())?;
    let glyphs = if let Ok(mmap) = unsafe { Mmap::map(&file) } {
        with_face(&mmap, cmap_from_face)?
    } else {
        let data = std::fs::read(p).map_err(|e| e.to_string())?;
        with_face(&data, cmap_from_face)?
    };
    if let Some(k) = key
        && let Ok(mut cache) = cmap_cache().lock()
    {
        if cache.len() >= 128 {
            cache.clear();
        }
        cache.insert(k, glyphs.clone());
    }
    Ok(glyphs)
}

#[tauri::command]
pub async fn parse_family_layout(app: AppHandle, family: String) -> Result<FontLayout, String> {
    tauri::async_runtime::spawn_blocking(move || parse_family_layout_blocking(app, family))
        .await
        .map_err(|e| e.to_string())?
}

pub fn parse_family_layout_blocking(app: AppHandle, family: String) -> Result<FontLayout, String> {
    let path = activate::read_family_font_blocking(app, family, None)?;
    parse_layout_for_path_cached(Path::new(&path))
}

#[derive(Serialize, Clone)]
pub struct FamilyPreviewInfo {
    pub path: String,
    pub layout: Option<FontLayout>,
}

#[tauri::command]
pub async fn read_family_preview_info(
    app: AppHandle,
    family: String,
    italic: Option<bool>,
) -> Result<FamilyPreviewInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_family_preview_info_blocking(app, family, italic)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn read_family_preview_info_blocking(
    app: AppHandle,
    family: String,
    italic: Option<bool>,
) -> Result<FamilyPreviewInfo, String> {
    let path = activate::read_family_font_blocking(app, family, italic)?;
    let layout = parse_layout_for_path_cached(Path::new(&path)).ok();
    Ok(FamilyPreviewInfo { path, layout })
}

fn merge_layouts(faces: Vec<FontLayout>) -> Result<FontLayout, String> {
    let mut iter = faces.into_iter();
    let Some(mut best) = iter.next() else {
        return Err("no faces".into());
    };
    for face in iter {
        if face.glyph_count > best.glyph_count
            || (face.glyph_count == best.glyph_count && face.axes.len() > best.axes.len())
        {
            best = face;
        }
    }
    Ok(best)
}

#[tauri::command]
pub async fn parse_font_layout(bytes: Vec<u8>) -> Result<FontLayout, String> {
    tauri::async_runtime::spawn_blocking(move || parse_font_layout_blocking(bytes))
        .await
        .map_err(|e| e.to_string())?
}

pub fn parse_font_layout_blocking(bytes: Vec<u8>) -> Result<FontLayout, String> {
    with_face(&bytes, layout_from_face)
}

/// Every face in a TTC / OTC / TTF / OTF / WOFF1 / WOFF2.
#[tauri::command]
pub async fn parse_font_layouts(bytes: Vec<u8>) -> Result<Vec<FontLayout>, String> {
    tauri::async_runtime::spawn_blocking(move || parse_font_layouts_blocking(bytes))
        .await
        .map_err(|e| e.to_string())?
}

pub fn parse_font_layouts_blocking(bytes: Vec<u8>) -> Result<Vec<FontLayout>, String> {
    all_faces(&bytes, |_, _, face| layout_from_face(face))
}

#[tauri::command]
pub async fn parse_font_cmap(bytes: Vec<u8>) -> Result<Vec<CmapGlyph>, String> {
    tauri::async_runtime::spawn_blocking(move || parse_font_cmap_blocking(bytes))
        .await
        .map_err(|e| e.to_string())?
}

pub fn parse_font_cmap_blocking(bytes: Vec<u8>) -> Result<Vec<CmapGlyph>, String> {
    with_face(&bytes, cmap_from_face)
}

#[tauri::command]
pub fn hash_bytes(bytes: Vec<u8>) -> String {
    hex_sha256(&bytes)
}

#[tauri::command]
pub async fn hash_font_path(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hash_font_path_blocking(path))
        .await
        .map_err(|e| e.to_string())?
}

pub fn hash_font_path_blocking(path: String) -> Result<String, String> {
    hash_file(Path::new(&path))
}

/// Hash multiple on-disk font files in parallel with `rayon` streaming SHA-256 so JS
/// duplicate detection never allocates huge `ArrayBuffer` copies from IndexedDB.
#[tauri::command]
pub async fn hash_font_paths(paths: Vec<String>) -> Result<Vec<(String, String)>, String> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || Ok(hash_font_paths_blocking(&paths)))
        .await
        .map_err(|e| e.to_string())?
}

pub fn hash_font_paths_blocking(paths: &[String]) -> Vec<(String, String)> {
    use rayon::prelude::*;
    paths
        .par_iter()
        .filter_map(|p| {
            let hash = crate::fast_parse::sha256_file_streaming(Path::new(p)).ok()?;
            Some((p.clone(), hash))
        })
        .collect()
}

#[derive(Serialize, Clone)]
pub struct FontIndexOut {
    pub path: String,
    #[serde(rename = "fileName")]
    pub file_name: String,
    #[serde(rename = "fileSize")]
    pub file_size: u64,
    pub family: String,
    #[serde(rename = "fullName")]
    pub full_name: String,
    pub weight: u16,
    pub italic: bool,
    pub variable: bool,
    pub axes: Vec<FontAxisOut>,
    pub metrics: Option<FontMetricsOut>,
    pub checksum: String,
    #[serde(rename = "glyphCount")]
    pub glyph_count: u16,
    #[serde(rename = "otFeatures")]
    pub ot_features: Vec<String>,
    /// Face in a TTC/OTC (0 for single fonts). Collection faces get `checksum#index`
    /// so the importer keeps every face.
    #[serde(rename = "faceIndex")]
    pub face_index: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub foundry: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub designer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub copyright: Option<String>,
    #[serde(rename = "licenseText", skip_serializing_if = "Option::is_none")]
    pub license_text: Option<String>,
}

fn clean_opt_name(raw: Option<String>, max_chars: usize) -> Option<String> {
    let trimmed = raw?.replace('\0', " ").trim().to_string();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.chars().count() <= max_chars {
        Some(trimmed)
    } else {
        Some(trimmed.chars().take(max_chars).collect())
    }
}

struct FaceMetaExtras {
    version: Option<String>,
    foundry: Option<String>,
    designer: Option<String>,
    copyright: Option<String>,
    license_text: Option<String>,
}

/// Read standard OpenType `name` table strings (`0`=copyright, `5`=version, `8`=manufacturer/foundry,
/// `9`=designer, `13`=license description, `14`=license URL).
fn face_meta_extras(font: &FontRef<'_>) -> FaceMetaExtras {
    let version = clean_opt_name(read_name_string(font, NameId::new(5)), 120);
    let manufacturer = clean_opt_name(read_name_string(font, NameId::new(8)), 160);
    let designer = clean_opt_name(read_name_string(font, NameId::new(9)), 160);
    let copyright = clean_opt_name(read_name_string(font, NameId::new(0)), 240);
    let lic_desc = clean_opt_name(read_name_string(font, NameId::new(13)), 400);
    let lic_url = clean_opt_name(read_name_string(font, NameId::new(14)), 200);
    let license_text = match (lic_desc, lic_url) {
        (Some(desc), Some(url)) => Some(format!("{desc}\n{url}")),
        (Some(desc), None) => Some(desc),
        (None, Some(url)) => Some(url),
        (None, None) => None,
    };
    let foundry = manufacturer.or_else(|| designer.clone());
    FaceMetaExtras {
        version,
        foundry,
        designer,
        copyright,
        license_text,
    }
}

fn index_one_path(path: &Path) -> Result<Vec<FontIndexOut>, String> {
    let cache_key = path_mtime_size_key(path).map(|(p, m, s)| (format!("v2:{p}"), m, s));
    if let Some(ref k) = cache_key
        && let Ok(cache) = index_cache().lock()
            && let Some(hit) = cache.get(k) {
                return Ok(hit.clone());
            }
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let file_size = meta.len();
    if file_size < 12 {
        return Err("file too small".into());
    }
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("font.ttf")
        .to_string();
    let path_s = path.to_string_lossy().into_owned();
    let file = crate::fast_parse::open_shared_read(path).map_err(|e| e.to_string())?;

    let build_face = |index: u32, total: usize, face: &FontRef<'_>, checksum: &str| {
        let (family, full_name) = face_installed_names(face);
        let layout = layout_from_face(face);
        let extras = face_meta_extras(face);
        FontIndexOut {
            path: path_s.clone(),
            file_name: file_name.clone(),
            file_size,
            family,
            full_name,
            weight: weight_from_face(face),
            italic: is_italic_face_or_file(face, &file_name),
            variable: layout.variable,
            axes: layout.axes,
            metrics: layout.metrics,
            checksum: if total > 1 {
                format!("{checksum}#{index}")
            } else {
                checksum.to_string()
            },
            glyph_count: layout.glyph_count,
            ot_features: layout.ot_features,
            face_index: index,
            version: extras.version,
            foundry: extras.foundry,
            designer: extras.designer,
            copyright: extras.copyright,
            license_text: extras.license_text,
        }
    };

    let out = if let Ok(mmap) = unsafe { Mmap::map(&file) } {
        let checksum = hex_sha256(&mmap);
        all_faces(&mmap, |index, total, face| build_face(index, total, face, &checksum))?
    } else {
        let data = std::fs::read(path).map_err(|e| e.to_string())?;
        let checksum = hex_sha256(&data);
        all_faces(&data, |index, total, face| build_face(index, total, face, &checksum))?
    };

    if let Some(k) = cache_key
        && let Ok(mut cache) = index_cache().lock() {
            if cache.len() >= 131_072 {
                cache.clear();
            }
            cache.insert(k, out.clone());
        }
    Ok(out)
}

/// Watch-folder / 20k local: parse on disk in parallel std::thread::scope worker threads,
/// zero-copy via memmap2 + read-fonts. Do not rayon without a profiler — stdlib threads cap at 8 workers.
#[tauri::command]
pub async fn index_font_paths(paths: Vec<String>) -> Result<Vec<FontIndexOut>, String> {
    tauri::async_runtime::spawn_blocking(move || index_font_paths_blocking(paths))
        .await
        .map_err(|e| e.to_string())
}

pub fn index_font_paths_blocking(paths: Vec<String>) -> Vec<FontIndexOut> {
    if paths.len() < 8 {
        let mut out = Vec::with_capacity(paths.len());
        for path in paths {
            if let Ok(mut faces) = index_one_path(Path::new(&path)) {
                out.append(&mut faces);
            }
        }
        return out;
    }
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(2, 8)
        .min(paths.len());
    let chunk_size = paths.len().div_ceil(workers);
    std::thread::scope(|s| {
        let mut handles = Vec::with_capacity(workers);
        for chunk in paths.chunks(chunk_size) {
            handles.push(s.spawn(move || {
                let mut local = Vec::with_capacity(chunk.len());
                for path in chunk {
                    if let Ok(mut faces) = index_one_path(Path::new(path)) {
                        local.append(&mut faces);
                    }
                }
                local
            }));
        }
        let mut out = Vec::with_capacity(paths.len());
        for h in handles {
            if let Ok(mut part) = h.join() {
                out.append(&mut part);
            }
        }
        out
    })
}

#[tauri::command]
pub async fn diff_font_bytes(left: Vec<u8>, right: Vec<u8>) -> Result<DiffOut, String> {
    tauri::async_runtime::spawn_blocking(move || diff_font_bytes_blocking(left, right))
        .await
        .map_err(|e| e.to_string())
}

pub fn diff_font_bytes_blocking(left: Vec<u8>, right: Vec<u8>) -> DiffOut {
    nearly_same(&left, &right)
}

#[tauri::command]
pub async fn diff_font_paths(path_a: String, path_b: String) -> Result<DiffOut, String> {
    tauri::async_runtime::spawn_blocking(move || diff_font_paths_blocking(&path_a, &path_b))
        .await
        .map_err(|e| e.to_string())?
}

pub fn diff_font_paths_blocking(path_a: &str, path_b: &str) -> Result<DiffOut, String> {
    const MAX_DIFF_BYTES: u64 = 16 * 1024 * 1024;
    let read_capped = |raw: &str| -> Result<Vec<u8>, String> {
        let mut file = crate::fast_parse::open_shared_read(Path::new(raw))
            .map_err(|e| format!("open failed: {e}"))?;
        let len = file.metadata().map_err(|e| e.to_string())?.len();
        if len > MAX_DIFF_BYTES {
            return Err("font file exceeds 16 MB diff limit".into());
        }
        let mut buf = Vec::with_capacity(len as usize);
        file.read_to_end(&mut buf).map_err(|e| e.to_string())?;
        Ok(buf)
    };
    let a = read_capped(path_a)?;
    let b = read_capped(path_b)?;
    Ok(nearly_same(&a, &b))
}

#[derive(Serialize, Clone)]
pub struct SystemFontOut {
    pub family: String,
    #[serde(rename = "fullName")]
    pub full_name: String,
    pub path: String,
    #[serde(rename = "fileName")]
    pub file_name: String,
    pub italic: bool,
    pub variable: bool,
    pub weight: u16,
}

/// Typographic family (ID 16) then Win32 family (ID 1); full name is ID 4.
fn face_installed_names(font: &FontRef<'_>) -> (String, String) {
    let family = read_name_string(font, NameId::TYPOGRAPHIC_FAMILY_NAME)
        .or_else(|| read_name_string(font, NameId::FAMILY_NAME))
        .unwrap_or_default();
    let full = read_name_string(font, NameId::FULL_NAME).unwrap_or_else(|| family.clone());
    (family, full)
}

fn system_font_dirs() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        vec![crate::scanner::windows_system_fonts_dir()]
    }
    #[cfg(target_os = "macos")]
    {
        let mut dirs = vec![
            PathBuf::from("/System/Library/Fonts"),
            PathBuf::from("/Library/Fonts"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(PathBuf::from(home).join("Library/Fonts"));
        }
        dirs
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut dirs = vec![
            PathBuf::from("/usr/share/fonts"),
            PathBuf::from("/usr/local/share/fonts"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(PathBuf::from(&home).join(".fonts"));
            dirs.push(PathBuf::from(home).join(".local/share/fonts"));
        }
        dirs
    }
}

fn collect_system_font_paths(dir: &Path, out: &mut Vec<PathBuf>, depth: u8) {
    if depth > 4 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_system_font_paths(&path, out, depth + 1);
            continue;
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if matches!(ext.as_str(), "ttf" | "otf" | "ttc" | "otc") {
            out.push(path);
        }
    }
}

fn parse_system_font_file(path: &Path) -> Vec<SystemFontOut> {
    let Ok(meta) = std::fs::metadata(path) else {
        return Vec::new();
    };
    if meta.len() < 256 || meta.len() > 32 * 1024 * 1024 {
        return Vec::new();
    }
    let Ok(file) = crate::fast_parse::open_shared_read(path) else {
        return Vec::new();
    };
    let Ok(mmap) = (unsafe { Mmap::map(&file) }) else {
        return Vec::new();
    };
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("font.ttf")
        .to_string();
    let path_s = path.to_string_lossy().into_owned();

    let Ok(faces) = all_faces(&mmap, |_, _, face| {
        let (family, full) = face_installed_names(face);
        let italic = is_italic_face_or_file(face, &file_name);
        let variable = is_variable_face(face);
        let weight = weight_from_face(face);
        (family, full, italic, variable, weight)
    }) else {
        return Vec::new();
    };

    let mut out = Vec::with_capacity(faces.len());
    for (family, full, italic, variable, weight) in faces {
        let family = family.trim().to_string();
        if family.is_empty() {
            continue;
        }
        let full_name = {
            let f = full.trim();
            if f.is_empty() || f.eq_ignore_ascii_case(&family) {
                family.clone()
            } else {
                f.to_string()
            }
        };
        out.push(SystemFontOut {
            family,
            full_name,
            path: path_s.clone(),
            file_name: file_name.clone(),
            italic,
            variable,
            weight,
        });
    }
    out
}

/// Zero-copy parallel read-only scan of OS system font folders via `memmap2` + `read-fonts`.
/// Never calls GDI `EnumFontFamiliesExW` or DirectWrite COM so session-activated fonts
/// can never leak into the System Fonts drawer.
fn walk_system_fonts() -> Vec<SystemFontOut> {
    let mut files = Vec::new();
    for dir in system_font_dirs() {
        if dir.is_dir() {
            collect_system_font_paths(&dir, &mut files, 0);
        }
    }
    if files.is_empty() {
        return Vec::new();
    }
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(2, 8)
        .min(files.len());
    let chunk_size = files.len().div_ceil(workers);
    let raw: Vec<SystemFontOut> = std::thread::scope(|s| {
        let mut handles = Vec::with_capacity(workers);
        for chunk in files.chunks(chunk_size) {
            handles.push(s.spawn(move || {
                let mut local = Vec::with_capacity(chunk.len());
                for p in chunk {
                    local.extend(parse_system_font_file(p));
                }
                local
            }));
        }
        let mut merged = Vec::with_capacity(files.len());
        for h in handles {
            if let Ok(mut part) = h.join() {
                merged.append(&mut part);
            }
        }
        merged
    });

    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(raw.len());
    for row in raw {
        #[cfg(windows)]
        if !crate::scanner::is_system_windows_fonts_dir(Path::new(&row.path)) {
            continue;
        }
        let key = row.family.to_ascii_lowercase();
        if seen.insert(key) {
            out.push(row);
            if out.len() >= 800 {
                break;
            }
        }
    }
    out.sort_by_key(|a| a.family.to_lowercase());
    out
}

#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<SystemFontOut>, String> {
    tauri::async_runtime::spawn_blocking(list_system_fonts_blocking)
        .await
        .map_err(|e| e.to_string())?
}

pub fn list_system_fonts_blocking() -> Result<Vec<SystemFontOut>, String> {
    static CACHE: OnceLock<Vec<SystemFontOut>> = OnceLock::new();
    Ok(CACHE.get_or_init(walk_system_fonts).clone())
}

#[tauri::command]
pub fn open_system_fonts_folder() -> Result<String, String> {
    let dir = system_font_dirs()
        .into_iter()
        .find(|d| d.is_dir())
        .ok_or_else(|| "no system fonts folder".to_string())?;
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(&dir).spawn();
    }
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn open_folder_in_explorer(path: String) -> Result<String, String> {
    let dir = std::path::PathBuf::from(path.trim());
    if !dir.is_dir() {
        return Err("Folder does not exist on disk".to_string());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(&dir).spawn();
    }
    Ok(dir.to_string_lossy().into_owned())
}

#[derive(Debug, Serialize, Clone)]
pub struct WatchFolderListing {
    pub paths: Vec<String>,
    pub sizes: Vec<u64>,
    pub mtimes: Vec<u64>,
    pub exists: bool,
}

fn is_watch_font_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("ttf" | "otf" | "ttc" | "otc" | "woff" | "woff2")
    )
}

/// Fast single-IPC recursive font directory scan (replaces N+1 JS readDir+stat round-trips).
/// Walks up to depth 20 and follows symlinked subdirectories with canonical-path cycle protection.
pub fn list_watch_folder_sync(dir: &Path) -> WatchFolderListing {
    if !dir.is_dir() || std::fs::read_dir(dir).is_err() {
        return WatchFolderListing {
            paths: Vec::new(),
            sizes: Vec::new(),
            mtimes: Vec::new(),
            exists: false,
        };
    }
    let mut paths = Vec::new();
    let mut sizes = Vec::new();
    let mut mtimes = Vec::new();
    let mut visited_dirs: HashSet<String> = HashSet::new();
    let norm_canon = |p: &Path| {
        std::fs::canonicalize(p)
            .unwrap_or_else(|_| p.to_path_buf())
            .to_string_lossy()
            .to_ascii_lowercase()
            .replace('/', "\\")
    };
    visited_dirs.insert(norm_canon(dir));
    let mut stack: Vec<(PathBuf, usize)> = vec![(dir.to_path_buf(), 0)];
    while let Some((current, depth)) = stack.pop() {
        if depth > 20 {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&current) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if ft.is_dir() || (ft.is_symlink() && path.is_dir()) {
                if let Some(name) = entry.file_name().to_str()
                    && !name.starts_with('.')
                    && visited_dirs.insert(norm_canon(&path))
                {
                    stack.push((path, depth + 1));
                }
                continue;
            }
            if !ft.is_file() && !(ft.is_symlink() && path.is_file()) {
                continue;
            }
            if !is_watch_font_ext(&path) {
                continue;
            }
            let (size, mtime) = match std::fs::metadata(&path).or_else(|_| entry.metadata()) {
                Ok(meta) => {
                    let ms = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
                        .unwrap_or(0);
                    (meta.len(), ms)
                }
                Err(_) => (0, 0),
            };
            paths.push(path.to_string_lossy().into_owned());
            sizes.push(size);
            mtimes.push(mtime);
        }
    }
    WatchFolderListing {
        paths,
        sizes,
        mtimes,
        exists: true,
    }
}

#[tauri::command]
pub async fn list_watch_folder_native(dir: String) -> Result<WatchFolderListing, String> {
    let target = PathBuf::from(dir);
    tauri::async_runtime::spawn_blocking(move || list_watch_folder_sync(&target))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use read_fonts::tables::stat::AxisValue;

    #[test]
    fn stat_overlays_tag_only_fvar_names() {
        let bytes = include_bytes!("../../tests/fixtures/stat-overlay.ttf");
        let face = FontRef::new(bytes).expect("overlay ttf");
        assert!(face.stat().is_ok(), "STAT table present");
        let axes = axes_from_face(&face);
        let opsz = axes.iter().find(|a| a.tag == "opsz").expect("opsz");
        assert_eq!(opsz.name, "Optical size");
        assert_eq!(opsz.min, 8.0);
        assert_eq!(opsz.max, 144.0);
        let wght = axes.iter().find(|a| a.tag == "wght").expect("wght");
        assert_eq!(wght.name, "Weight");
        assert_eq!(wght.min, 100.0);
        assert_eq!(wght.max, 900.0);
    }

    #[test]
    fn figtree_real_vf_bytes() {
        let bytes = include_bytes!("../../tests/fixtures/Figtree-wght.ttf");
        let face = FontRef::new(bytes).expect("Figtree");
        let stat = face.stat().expect("STAT");
        assert_eq!(
            stat.design_axes().unwrap().len(),
            2,
            "wght + STAT-only ital — not Inter's opsz+wght+ital"
        );
        assert_eq!(stat.offset_to_axis_values().unwrap().unwrap().axis_values().len(), 8);
        let axes = axes_from_face(&face);
        let wght = axes.iter().find(|a| a.tag == "wght").expect("wght");
        assert_eq!(wght.name, "Weight");
        assert!(wght.min <= 300.0, "{}", wght.min);
        assert!(wght.max >= 900.0, "{}", wght.max);
        let (family, _) = face_installed_names(&face);
        assert_eq!(family, "Figtree");
    }

    #[test]
    fn inter_real_vf_bytes_not_figtree_shaped() {
        let bytes = include_bytes!("../../tests/fixtures/Inter-opsz-wght.ttf");
        let face = FontRef::new(bytes).expect("Inter");
        let stat = face.stat().expect("STAT");
        let daxes = stat.design_axes().unwrap();
        assert_eq!(daxes.len(), 3);
        let tags: Vec<String> = daxes.iter().map(|a| a.axis_tag().to_string()).collect();
        assert_eq!(tags, ["opsz", "wght", "ital"]);
        let mut n1 = 0u16;
        let mut n2 = 0u16;
        let mut n3 = 0u16;
        let mut n4 = 0u16;
        let mut regular_linked = None;
        let mut roman_linked = None;
        let array = stat.offset_to_axis_values().unwrap().unwrap();
        for av in array.axis_values().iter() {
            match av.unwrap() {
                AxisValue::Format1(_) => n1 += 1,
                AxisValue::Format2(_) => n2 += 1,
                AxisValue::Format3(f) => {
                    n3 += 1;
                    let val = f.value().to_f32();
                    let linked = f.linked_value().to_f32();
                    if (val - 400.0).abs() < 0.01 {
                        regular_linked = Some(linked);
                    }
                    if val.abs() < 0.01 {
                        roman_linked = Some(linked);
                    }
                }
                AxisValue::Format4(_) => n4 += 1,
            }
        }
        assert_eq!((n1, n2, n3, n4), (15, 0, 2, 0), "Inter has no format 2/4");
        assert_eq!(regular_linked, Some(700.0));
        assert_eq!(roman_linked, Some(1.0));
        let axes = axes_from_face(&face);
        assert!(axes.iter().any(|a| a.tag == "opsz"));
        assert!(axes.iter().any(|a| a.tag == "wght"));
        assert!(
            !axes.iter().any(|a| a.tag == "ital"),
            "STAT-only ital is the italic companion, not an fvar slider"
        );
        let (family, _) = face_installed_names(&face);
        assert_eq!(family, "Inter");
    }

    #[test]
    fn ttc_indexes_every_face() {
        let bytes = include_bytes!("../../tests/fixtures/two-face.ttc");
        let dir = std::env::temp_dir();
        let path = dir.join("fm-two-face.ttc");
        std::fs::write(&path, bytes).expect("write ttc");
        let rows = index_one_path(&path).expect("index ttc");
        let names: Vec<String> = rows.iter().map(|r| r.family.clone()).collect();
        assert_eq!(rows.len(), 2, "{names:?}");
        assert!(names.iter().any(|n| n == "Alpha"), "{names:?}");
        assert!(names.iter().any(|n| n == "Beta"), "{names:?}");
    }

    pub(crate) fn c36_build_ttc(faces: &[(&str, &str)]) -> Vec<u8> {
        let base: &[u8] = include_bytes!("../../tests/fixtures/stat-overlay.ttf");
        let be16 = |o: usize| u16::from_be_bytes([base[o], base[o + 1]]);
        let be32 = |o: usize| u32::from_be_bytes([base[o], base[o + 1], base[o + 2], base[o + 3]]);
        let n = usize::from(be16(4));
        let tables: Vec<([u8; 4], Vec<u8>)> = (0..n)
            .map(|i| {
                let o = 12 + 16 * i;
                let (off, len) = (be32(o + 8) as usize, be32(o + 12) as usize);
                ([base[o], base[o + 1], base[o + 2], base[o + 3]], base[off..off + len].to_vec())
            })
            .collect();
        let name_table = |family: &str, sub: &str| {
            let full = if sub == "Regular" { family.to_string() } else { format!("{family} {sub}") };
            let recs: Vec<(u16, Vec<u8>)> = [(1u16, family.to_string()), (2, sub.to_string()), (4, full)]
                .into_iter()
                .map(|(id, s)| (id, s.encode_utf16().flat_map(|u| u.to_be_bytes()).collect()))
                .collect();
            let mut out = Vec::new();
            for v in [0u16, recs.len() as u16, (6 + 12 * recs.len()) as u16] {
                out.extend_from_slice(&v.to_be_bytes());
            }
            let mut off = 0u16;
            for (id, bytes) in &recs {
                for v in [3u16, 1, 0x409, *id, bytes.len() as u16, off] {
                    out.extend_from_slice(&v.to_be_bytes());
                }
                off += bytes.len() as u16;
            }
            for (_, bytes) in &recs {
                out.extend_from_slice(bytes);
            }
            out
        };
        let per_face: Vec<Vec<([u8; 4], Vec<u8>)>> = faces
            .iter()
            .map(|(fam, sub)| {
                tables
                    .iter()
                    .map(|(tag, data)| {
                        if tag == b"name" { (*tag, name_table(fam, sub)) } else { (*tag, data.clone()) }
                    })
                    .collect()
            })
            .collect();
        let pad4 = |n: usize| (n + 3) & !3;
        let mut cursor = 12 + 4 * faces.len();
        let dir_offs: Vec<usize> = per_face
            .iter()
            .map(|t| {
                let at = cursor;
                cursor += 12 + 16 * t.len();
                at
            })
            .collect();
        let data_offs: Vec<Vec<usize>> = per_face
            .iter()
            .map(|t| {
                t.iter()
                    .map(|(_, d)| {
                        let at = cursor;
                        cursor += pad4(d.len());
                        at
                    })
                    .collect()
            })
            .collect();
        let mut out = vec![0u8; cursor];
        let put32 = |out: &mut Vec<u8>, o: usize, v: u32| out[o..o + 4].copy_from_slice(&v.to_be_bytes());
        out[0..4].copy_from_slice(b"ttcf");
        put32(&mut out, 4, 0x0001_0000);
        put32(&mut out, 8, faces.len() as u32);
        for (fi, t) in per_face.iter().enumerate() {
            put32(&mut out, 12 + 4 * fi, dir_offs[fi] as u32);
            let d = dir_offs[fi];
            out[d..d + 4].copy_from_slice(&base[0..4]);
            out[d + 4..d + 6].copy_from_slice(&(t.len() as u16).to_be_bytes());
            for (ti, (tag, data)) in t.iter().enumerate() {
                let r = d + 12 + 16 * ti;
                out[r..r + 4].copy_from_slice(tag);
                put32(&mut out, r + 8, data_offs[fi][ti] as u32);
                put32(&mut out, r + 12, data.len() as u32);
                out[data_offs[fi][ti]..data_offs[fi][ti] + data.len()].copy_from_slice(data);
            }
        }
        out
    }

    pub(crate) const C36_FACES: [(&str, &str); 10] = [
        ("Fixture Sans CJK JP", "Regular"),
        ("Fixture Sans CJK KR", "Regular"),
        ("Fixture Sans CJK SC", "Regular"),
        ("Fixture Sans CJK TC", "Regular"),
        ("Fixture Sans CJK HK", "Regular"),
        ("Fixture Sans Mono CJK JP", "Regular"),
        ("Fixture Sans Mono CJK KR", "Regular"),
        ("Fixture Sans Mono CJK SC", "Regular"),
        ("Fixture Shared", "Regular"),
        ("Fixture Shared", "Bold"),
    ];

    #[test]
    fn index_ttc_keeps_every_face_with_its_own_key() {
        let dir = std::env::temp_dir().join(format!("fm-c36-ttc-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("Fixture-Regular.ttc");
        let ttc = c36_build_ttc(&C36_FACES);
        assert!(ttc.len() < 16_000);
        std::fs::write(&path, &ttc).unwrap();
        let rows = index_one_path(&path).expect("index TTC");
        assert_eq!(rows.len(), 10);
        let keys: HashSet<&str> = rows.iter().map(|r| r.checksum.as_str()).collect();
        assert_eq!(keys.len(), 10, "one key per face: {keys:?}");
        for (i, r) in rows.iter().enumerate() {
            assert_eq!(r.face_index, i as u32);
            assert_eq!(r.family, C36_FACES[i].0);
            assert!(r.checksum.ends_with(&format!("#{i}")));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn index_real_noto_cjk_ttc_ten_faces() {
        let Some(path) = std::env::var_os("FM_NOTO_TTC") else {
            return;
        };
        let rows = index_one_path(Path::new(&path)).expect("index Noto");
        assert_eq!(rows.len(), 10);
        let keys: HashSet<&str> = rows.iter().map(|r| r.checksum.as_str()).collect();
        assert_eq!(keys.len(), 10, "one key per face");
        let fams: HashSet<&str> = rows.iter().map(|r| r.family.as_str()).collect();
        assert_eq!(fams.len(), 10, "{fams:?}");
        assert!(fams.contains("Noto Sans CJK JP") && fams.contains("Noto Sans Mono CJK HK"));
    }

    #[test]
    fn layout_cache_reuses_and_invalidates_on_change() {
        let dir = std::env::temp_dir().join(format!("fm-layout-cache-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test-vf.ttf");
        let fig = include_bytes!("../../tests/fixtures/Figtree-wght.ttf");
        std::fs::write(&path, fig).unwrap();

        let l1 = parse_layout_for_path_cached(&path).expect("first parse");
        assert!(l1.variable);
        let k1 = path_mtime_size_key(&path).expect("key 1");
        {
            let guard = layout_cache().lock().unwrap();
            assert!(guard.contains_key(&k1), "layout cache must store parsed entry");
        }
        let l2 = parse_layout_for_path_cached(&path).expect("cached parse");
        assert_eq!(l1.glyph_count, l2.glyph_count);

        let inter = include_bytes!("../../tests/fixtures/Inter-opsz-wght.ttf");
        std::fs::write(&path, inter).unwrap();
        let k2 = path_mtime_size_key(&path).expect("key 2");
        assert_ne!(k1, k2);
        let l3 = parse_layout_for_path_cached(&path).expect("updated parse");
        assert_ne!(l3.glyph_count, l1.glyph_count);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn list_system_fonts_blocking_returns_read_only_system_fonts() {
        let rows = list_system_fonts_blocking().expect("system fonts");
        assert!(!rows.is_empty());
        for row in &rows {
            assert!(
                crate::scanner::is_system_windows_fonts_dir(Path::new(&row.path)),
                "system font path must stay in Windows\\Fonts: {}",
                row.path
            );
        }
    }

    #[test]
    fn hash_font_paths_computes_real_sha256_in_parallel() {
        let dir = std::env::temp_dir().join(format!("fm-hash-paths-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let f1 = dir.join("a.ttf");
        let f2 = dir.join("b.ttf");
        let fig = include_bytes!("../../tests/fixtures/Figtree-wght.ttf");
        std::fs::write(&f1, fig).unwrap();
        std::fs::write(&f2, fig).unwrap();

        let missing = dir.join("missing.ttf");
        let out = hash_font_paths_blocking(&[
            f1.to_string_lossy().into(),
            f2.to_string_lossy().into(),
            missing.to_string_lossy().into(),
        ]);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].1, out[1].1);
        assert_eq!(out[0].1.len(), 64);
        assert_eq!(out[0].1, hex_sha256(fig));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_watch_folder_sync_filters_and_walks() {
        let dir = std::env::temp_dir().join(format!("fm-watch-list-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let sub = dir.join("Nested");
        let hidden = dir.join(".git");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::create_dir_all(&hidden).unwrap();

        let fig = include_bytes!("../../tests/fixtures/Figtree-wght.ttf");
        std::fs::write(dir.join("Root.TTF"), fig).unwrap();
        std::fs::write(sub.join("Nested.woff2"), b"wOF2data").unwrap();
        std::fs::write(dir.join("notes.txt"), b"ignore").unwrap();
        std::fs::write(hidden.join("Secret.ttf"), fig).unwrap();

        let listed = list_watch_folder_sync(&dir);
        assert_eq!(listed.paths.len(), 2, "only non-hidden font files");
        assert_eq!(listed.sizes.len(), 2);
        assert_eq!(listed.mtimes.len(), 2);
        assert!(listed.paths.iter().any(|p| p.ends_with("Root.TTF")));
        assert!(listed.paths.iter().any(|p| p.ends_with("Nested.woff2")));
        assert!(listed.sizes.iter().all(|&s| s > 0));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn decode_woff_to_sfnt_passes_raw_and_rejects_corrupt() {
        let fig = include_bytes!("../../tests/fixtures/Figtree-wght.ttf");
        assert_eq!(decode_woff_to_sfnt(fig).expect("raw ttf"), None);
        assert!(decode_woff_to_sfnt(b"wOFF_corrupt_header_bytes").is_err());
        assert!(decode_woff_to_sfnt(b"wOF2_corrupt_header_bytes").is_err());
    }

    #[test]
    fn list_watch_folder_sync_handles_depth_beyond_8_and_extracts_name_extras() {
        let dir = std::env::temp_dir().join(format!("fm-watch-deep-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut deep = dir.clone();
        for i in 1..=11 {
            deep = deep.join(format!("lvl{i}"));
        }
        std::fs::create_dir_all(&deep).unwrap();
        let fig_path = deep.join("Figtree-wght.ttf");
        std::fs::write(&fig_path, include_bytes!("../../tests/fixtures/Figtree-wght.ttf")).unwrap();

        let listed = list_watch_folder_sync(&dir);
        assert_eq!(listed.paths.len(), 1, "must walk depth > 8");

        let rows = index_font_paths_blocking(vec![fig_path.to_string_lossy().into()]);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].family, "Figtree");
        assert!(rows[0].version.is_some() || rows[0].license_text.is_some() || rows[0].copyright.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_watch_folder_sync_distinguishes_offline_from_empty_dir() {
        let base = std::env::temp_dir().join(format!("fm-watch-offline-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let missing = base.join("unplugged-drive");
        let off = list_watch_folder_sync(&missing);
        assert!(!off.exists);
        assert!(off.paths.is_empty());

        std::fs::create_dir_all(&base).unwrap();
        let empty = list_watch_folder_sync(&base);
        assert!(empty.exists);
        assert!(empty.paths.is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn unicode_display_names_format_emoji_and_latin_cleanly() {
        assert_eq!(unicode_display_name(0x1F600), "Grinning Face");
        assert_eq!(unicode_display_name(0x1F389), "Party Popper");
        assert_eq!(unicode_display_name('A' as u32), "Latin Capital Letter A");
        assert_eq!(format_unicode_name("SQUARED SOS"), "Squared SOS");
        assert_eq!(
            format_unicode_name("WOMAN TECHNOLOGIST: MEDIUM SKIN TONE"),
            "Woman Technologist: Medium Skin Tone"
        );
    }
}
