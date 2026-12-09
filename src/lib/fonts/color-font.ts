import { toast } from "sonner";
import type { FontRecord } from "./types.ts";
import { isEmojiFamily } from "./emoji.ts";

/** OpenType color methods we care about. */
export type ColorKind = "none" | "colrv0" | "colrv1" | "svg" | "cbdt" | "sbix";

function tagAt(bytes: Uint8Array, i: number) {
  if (i + 4 > bytes.length) return "";
  return String.fromCharCode(bytes[i]!, bytes[i + 1]!, bytes[i + 2]!, bytes[i + 3]!);
}

function u16(view: DataView, offset: number) {
  if (offset + 2 > view.byteLength) return 0;
  return view.getUint16(offset, false);
}

function u32(view: DataView, offset: number) {
  if (offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, false);
}

function sfntTables(bytes: Uint8Array): Map<string, { offset: number; length: number }> {
  const out = new Map<string, { offset: number; length: number }>();
  if (bytes.length < 12) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = tagAt(bytes, 0);
  if (magic === "wOF2") return out;
  if (magic === "wOFF") {
    const n = u16(view, 12);
    let p = 44;
    for (let i = 0; i < n && p + 20 <= bytes.length; i += 1, p += 20) {
      out.set(tagAt(bytes, p), { offset: u32(view, p + 4), length: u32(view, p + 12) });
    }
    return out;
  }
  const n = u16(view, 4);
  let p = 12;
  for (let i = 0; i < n && p + 16 <= bytes.length; i += 1, p += 16) {
    out.set(tagAt(bytes, p), { offset: u32(view, p + 8), length: u32(view, p + 12) });
  }
  return out;
}

function colrVersion(bytes: Uint8Array, table: { offset: number; length: number } | undefined) {
  if (!table || table.length < 2 || table.offset + 2 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return u16(view, table.offset);
}

export function detectColorTables(buffer: ArrayBuffer | Uint8Array): ColorKind[] {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const tables = sfntTables(bytes);
  const kinds: ColorKind[] = [];
  if (tables.has("COLR") || tables.has("CPAL")) {
    const v = colrVersion(bytes, tables.get("COLR"));
    kinds.push(v === 1 ? "colrv1" : "colrv0");
  }
  if (tables.has("SVG ")) kinds.push("svg");
  if (tables.has("CBDT") || tables.has("CBLC")) kinds.push("cbdt");
  if (tables.has("sbix")) kinds.push("sbix");
  return kinds;
}

export function primaryColorKind(
  kinds: ColorKind[],
  family?: string,
  tablesScanned = false,
): ColorKind {
  if (kinds.includes("colrv1")) return "colrv1";
  if (kinds.includes("svg")) return "svg";
  if (kinds.includes("cbdt")) return "cbdt";
  if (kinds.includes("colrv0")) return "colrv0";
  if (kinds.includes("sbix")) return "sbix";
  if (tablesScanned) return "none";
  if (family && /color emoji/i.test(family)) return "colrv1";
  if (family && /\bnoto emoji\b/i.test(family)) return "none";
  if (family && isEmojiFamily(family)) return "cbdt";
  return "none";
}

export function colorKindLabel(kind: ColorKind) {
  switch (kind) {
    case "colrv1":
      return "COLRv1 color vectors";
    case "colrv0":
      return "COLRv0 layered color";
    case "svg":
      return "OpenType-SVG";
    case "cbdt":
      return "CBDT color bitmaps";
    case "sbix":
      return "Apple sbix color";
    default:
      return "";
  }
}

/**
 * Chromium (this app, Edge, Chrome) paints COLRv0, COLRv1, CBDT and sbix — not
 * OpenType-SVG (drawn as plain outlines). GDI never paints colour. DirectWrite on
 * Windows 10 paints COLRv0 / CBDT / sbix / a subset of OT-SVG; COLRv1 in Win32 apps
 * is reliable on Windows 11.
 *
 * Card 36: the same-name outline sidecar only exists for catalog emoji fetched from
 * the CDN. Uploaded files are installed exactly as they are, so their note says so.
 */
function usesCompatOutlinePack(family?: string, source?: string): boolean {
  if (!family || source === "local") return false;
  return /color emoji/i.test(family) || isEmojiFamily(family);
}

export function windowsColorNote(kind: ColorKind, source?: string, family?: string) {
  if (source === "local") return uploadedColorNote(kind);
  const compatPack = usesCompatOutlinePack(family, source);
  switch (kind) {
    case "colrv1":
      return compatPack
        ? "Previewed in full color here. Word on Windows 11 supports COLRv1 color; Adobe prefers OpenType-SVG. Fonths also registers a same-name outline fallback in the Win32 Session Table so legacy apps still type. Pick the family in the font list rather than the emoji picker."
        : "Previewed in full COLRv1 color here. Word and DirectWrite apps on Windows 11 support COLRv1 vector color; older Win32/GDI apps and some Adobe builds draw plain outlines or monochrome fallbacks.";
    case "svg":
      return compatPack
        ? "Adobe Illustrator/Photoshop and modern Word support OpenType-SVG color. Fonths also registers an outline fallback in the Win32 Session Table so every app can still set the family."
        : "Adobe Illustrator/Photoshop and modern Word support OpenType-SVG color; Chromium views draw plain monochrome outlines.";
    case "cbdt":
      return compatPack
        ? "Modern Word supports CBDT color bitmaps; Adobe and legacy apps use the outline fallback Fonths registers under the same family name."
        : "Modern Word and DirectWrite apps support CBDT color bitmaps; Adobe and legacy GDI apps may render outlines or blanks.";
    case "colrv0":
      return compatPack
        ? "Word and most modern Windows apps render COLRv0 color; outlines are always registered as backup."
        : "Word, browsers, and most modern Windows apps render COLRv0 layered color; legacy GDI apps draw plain outlines.";
    case "sbix":
      return compatPack
        ? "Color on macOS. On Windows, some apps support sbix while Adobe uses the outline fallback we register."
        : "Apple sbix bitmap color format. Supported cleanly on macOS and modern browsers; older Windows apps may fall back or show blanks.";
    default:
      return "";
  }
}

function uploadedColorNote(kind: ColorKind) {
  const asIs = "Your file is registered as it is, with no extra outline file.";
  switch (kind) {
    case "colrv1":
      return `Previewed in full COLRv1 color here. Word supports COLRv1 on Windows 11; apps without COLRv1 draw plain outlines or blanks. ${asIs}`;
    case "svg":
      return `Adobe apps and modern Word render OpenType-SVG color; Chromium-based views draw plain outlines. ${asIs}`;
    case "cbdt":
      return `Modern Word renders CBDT color bitmaps; Adobe and older apps may show blanks. ${asIs}`;
    case "colrv0":
      return `Word and most modern Windows apps show COLRv0 color; others draw plain outlines. ${asIs}`;
    case "sbix":
      return `sbix is a macOS color format. On Windows, apps without sbix support may show blanks. ${asIs}`;
    default:
      return "";
  }
}

export function shouldWarnColor(kind: ColorKind) {
  return kind === "colrv1" || kind === "svg" || kind === "cbdt" || kind === "sbix";
}

const notified = new Set<string>();

export function takeColorNotice(font: Pick<FontRecord, "id" | "family">, where: string) {
  const key = `${font.id}:${where}`;
  if (notified.has(key)) return false;
  notified.add(key);
  return true;
}

const GOOGLE_COLRV1_FAMILIES = new Set([
  "bungee spice",
  "foldit",
  "honk",
  "nabla",
  "blaka ink",
  "aref ruqaa ink",
  "bitcount grid double ink",
  "bitcount grid single ink",
  "bitcount ink",
  "bitcount prop double ink",
  "bitcount prop single ink",
  "bitcount single ink",
  "kalnia glaze",
  "reem kufi ink",
  "sixtyfour convergence",
]);

const GOOGLE_COLRV0_FAMILIES = new Set([
  "bungee tint",
  "cairo play",
  "coral pixels",
  "noto znamenny musical notation",
  "reem kufi fun",
]);

export function guessGoogleColorKind(family: string): ColorKind {
  const n = family.trim().toLowerCase();
  if (n.includes("noto color emoji")) return "colrv1";
  if (n === "noto emoji") return "none";
  if (n.includes("emoji")) return "cbdt";
  if (GOOGLE_COLRV1_FAMILIES.has(n)) return "colrv1";
  if (GOOGLE_COLRV0_FAMILIES.has(n)) return "colrv0";
  return "none";
}

export function isSpecialPreviewFont(font: Pick<FontRecord, "family" | "tags" | "colorKind">) {
  if (isEmojiFamily(font.family)) return true;
  if ((font.tags ?? []).includes("color") || (font.tags ?? []).includes("emoji")) return true;
  return colorKindOf(font) !== "none";
}

export function colorKindOf(font: Pick<FontRecord, "family" | "colorKind">): ColorKind {
  if (font.colorKind && font.colorKind !== "none") return font.colorKind;
  return guessGoogleColorKind(font.family);
}

export function notifyIfUnusual(
  font: Pick<FontRecord, "id" | "family" | "colorKind"> & { source?: string },
  where: "activate" | "preview" | "glyphs",
) {
  const kind = colorKindOf(font);
  if (!shouldWarnColor(kind)) return;
  if (!takeColorNotice(font, where)) return;
  const note = windowsColorNote(kind, font.source, font.family);
  if (!note) return;
  const title =
    where === "glyphs"
      ? `${font.family} uses ${colorKindLabel(kind)}`
      : `${font.family} is not a regular outline font`;
  toast.message(title, { description: note, duration: 14_000 });
}
