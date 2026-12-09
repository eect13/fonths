/** Non-Latin preview: detect the writing system from the family name, then
 *  sample / subset / direction / system fallbacks. Small-caps “SC” is Latin. */
import { catalogIsNotoRtl, catalogNotoSample, catalogPrimaryScript } from "./primary-script.ts";

/**
 * FORM-S12 §4 Arabic pangram (en.wikipedia "Pangram" §Arabic): all 28 base
 * letters, so cmap `covers()` and the Google `text=` subset see the full set.
 */
export const ARABIC_PANGRAM = "نص حكيم له سر قاطع وذو شأن عظيم مكتوب على ثوب أخضر ومغلف بجلد أزرق";

/** FORM-S12 §4: an upload or system face whose name says Arabic. */
export const ARABIC_NAME = /arab|naskh|kufi|nastaliq|ruqaa|urdu/i;

export type ScriptKind =
  | "latin"
  | "emoji"
  | "arabic"
  | "hebrew"
  | "thai"
  | "lao"
  | "khmer"
  | "myanmar"
  | "devanagari"
  | "tamil"
  | "bengali"
  | "gujarati"
  | "gurmukhi"
  | "kannada"
  | "malayalam"
  | "oriya"
  | "telugu"
  | "sinhala"
  | "tibetan"
  | "jp"
  | "kr"
  | "sc"
  | "tc"
  | "hk"
  | "ethiopic"
  | "georgian"
  | "armenian"
  | "thaana"
  | "nko"
  | "adlam"
  | "cherokee"
  | "mongolian"
  | "cyrillic"
  | "greek"
  | "symbols"
  | "symbols2"
  | "math"
  | "music"
  | "balinese"
  | "javanese"
  | "tagalog"
  | "syriac"
  | "coptic"
  | "tifinagh"
  | "canadian"
  | "runic"
  | "hieroglyphs"
  | "cuneiform"
  | "other";

interface ScriptMeta {
  sample: string;
  subset: string;
  probe: string;
  lang?: string;
  rtl?: boolean;
  stack: string;
}

const META: Record<Exclude<ScriptKind, "latin" | "other">, ScriptMeta> = {
  emoji: { sample: "😀 🥰 🎉 ✨ 🌟", subset: "emoji", probe: "😀", stack: '"Segoe UI Emoji", "Noto Color Emoji"' },
  arabic: { sample: ARABIC_PANGRAM, subset: "arabic", probe: "م", lang: "ar", rtl: true, stack: '"Segoe UI", Tahoma, sans-serif' },
  hebrew: { sample: "שלום עולם", subset: "hebrew", probe: "ש", lang: "he", rtl: true, stack: '"Segoe UI", Tahoma, sans-serif' },
  thai: { sample: "สวัสดีชาวโลก", subset: "thai", probe: "ส", lang: "th", stack: '"Leelawadee UI", "Thonburi", sans-serif' },
  lao: { sample: "ສະບາຍດີໂລກ", subset: "lao", probe: "ສ", lang: "lo", stack: '"Lao UI", sans-serif' },
  khmer: { sample: "សួស្តីពិភពលោក", subset: "khmer", probe: "ស", lang: "km", stack: '"Khmer UI", sans-serif' },
  myanmar: { sample: "မင်္ဂလာပါကမ္ဘာ", subset: "myanmar", probe: "မ", lang: "my", stack: '"Myanmar Text", sans-serif' },
  devanagari: { sample: "नमस्ते दुनिया", subset: "devanagari", probe: "न", lang: "hi", stack: '"Nirmala UI", sans-serif' },
  tamil: { sample: "வணக்கம் உலகம்", subset: "tamil", probe: "வ", lang: "ta", stack: '"Nirmala UI", sans-serif' },
  bengali: { sample: "হ্যালো বিশ্ব", subset: "bengali", probe: "হ", lang: "bn", stack: '"Nirmala UI", sans-serif' },
  gujarati: { sample: "નમસ્તે દુનિયા", subset: "gujarati", probe: "ન", lang: "gu", stack: '"Nirmala UI", sans-serif' },
  gurmukhi: { sample: "ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ", subset: "gurmukhi", probe: "ਸ", lang: "pa", stack: '"Nirmala UI", sans-serif' },
  kannada: { sample: "ನಮಸ್ಕಾರ ಜಗತ್ತು", subset: "kannada", probe: "ನ", lang: "kn", stack: '"Nirmala UI", sans-serif' },
  malayalam: { sample: "ഹലോ ലോകം", subset: "malayalam", probe: "ഹ", lang: "ml", stack: '"Nirmala UI", sans-serif' },
  oriya: { sample: "ନମସ୍କାର ବିଶ୍ୱ", subset: "oriya", probe: "ନ", lang: "or", stack: '"Nirmala UI", sans-serif' },
  telugu: { sample: "హలో ప్రపంచం", subset: "telugu", probe: "హ", lang: "te", stack: '"Nirmala UI", sans-serif' },
  sinhala: { sample: "ආයුබෝවන් ලෝකය", subset: "sinhala", probe: "ආ", lang: "si", stack: '"Nirmala UI", sans-serif' },
  tibetan: { sample: "བཀྲ་ཤིས་བདེ་ལེགས།", subset: "tibetan", probe: "བ", lang: "bo", stack: '"Microsoft Himalaya", serif' },
  jp: { sample: "あいうえお 漢字", subset: "japanese", probe: "あ", lang: "ja", stack: '"Yu Gothic", Meiryo, sans-serif' },
  kr: { sample: "안녕하세요 세계", subset: "korean", probe: "안", lang: "ko", stack: '"Malgun Gothic", sans-serif' },
  sc: { sample: "你好世界", subset: "chinese-simplified", probe: "你", lang: "zh-CN", stack: '"Microsoft YaHei", sans-serif' },
  tc: { sample: "繁體中文 字型", subset: "chinese-traditional", probe: "繁", lang: "zh-TW", stack: '"Microsoft JhengHei", sans-serif' },
  hk: { sample: "繁體中文 字型", subset: "chinese-hongkong", probe: "繁", lang: "zh-HK", stack: '"Microsoft JhengHei", sans-serif' },
  ethiopic: { sample: "ሰላም ዓለም", subset: "ethiopic", probe: "ሰ", lang: "am", stack: '"Ebrima", sans-serif' },
  georgian: { sample: "გამარჯობა", subset: "georgian", probe: "გ", lang: "ka", stack: '"Segoe UI", sans-serif' },
  armenian: { sample: "Բարեւ աշխարհ", subset: "armenian", probe: "Բ", lang: "hy", stack: '"Segoe UI", sans-serif' },
  thaana: { sample: "ހަލޯ ދުނިޔެ", subset: "thaana", probe: "ހ", lang: "dv", rtl: true, stack: '"MV Boli", sans-serif' },
  nko: { sample: "ߒߞߏ", subset: "nko", probe: "ߒ", lang: "nqo", rtl: true, stack: "sans-serif" },
  adlam: { sample: "𞤀𞤣𞤤𞤢𞤥", subset: "adlam", probe: "𞤀", rtl: true, stack: "sans-serif" },
  cherokee: { sample: "ᎣᏏᏲ", subset: "cherokee", probe: "Ꭳ", lang: "chr", stack: '"Gadugi", sans-serif' },
  mongolian: { sample: "ᠰᠠᠶᠢᠨ ᠪᠠᠶᠢᠨ᠎ᠠ", subset: "mongolian", probe: "ᠰ", lang: "mn", stack: '"Mongolian Baiti", sans-serif' },
  // Card 36: only chosen from a cmap with no Latin (Latin fonts carry these too).
  cyrillic: { sample: "Привет, мир", subset: "cyrillic", probe: "П", lang: "ru", stack: '"Segoe UI", sans-serif' },
  greek: { sample: "Γειά σου Κόσμε", subset: "greek", probe: "Γ", lang: "el", stack: '"Segoe UI", sans-serif' },
  symbols: { sample: "☮ ☯ ☸ ☽ ☾ ♀ ♂ ♈ ♉ ♊ ♋ ♌ Ⅰ Ⅱ Ⅲ", subset: "symbols", probe: "☮", stack: '"Segoe UI Symbol", sans-serif' },
  symbols2: { sample: "♔ ♕ ♖ ♗ ♘ ♙ ⚀ ⚁ ⚂ ⚃ ⚄ ⚅ ⣿ ⠿ ⯀ ⯁", subset: "symbols", probe: "♔", stack: '"Segoe UI Symbol", sans-serif' },
  math: { sample: "∑ ∫ ∂ √ ∞ ≈ ≠ ≤ ≥ ± × ÷ ∀ ∃ π Ω", subset: "math", probe: "∑", stack: '"Cambria Math", "Segoe UI Symbol", sans-serif' },
  music: { sample: "𝄞 𝄢 ♩ ♪ ♫ ♬ ♭ ♮ ♯ 𝄐", subset: "music", probe: "𝄞", stack: '"Segoe UI Symbol", sans-serif' },
  balinese: { sample: "ᬅᬓ᭄ᬱᬭ ᬩᬮᬶ", subset: "balinese", probe: "ᬅ", stack: "sans-serif" },
  javanese: { sample: "ꦲꦏ꧀ꦱꦫ ꦗꦮ", subset: "javanese", probe: "ꦲ", stack: '"Javanese Text", sans-serif' },
  tagalog: { sample: "ᜊᜌ᜔ᜊᜌᜒᜈ᜔", subset: "tagalog", probe: "ᜊ", stack: "sans-serif" },
  syriac: { sample: "ܫܠܡܐ ܥܠܡܐ", subset: "syriac", probe: "ܫ", rtl: true, stack: '"Estrangelo Edessa", sans-serif' },
  coptic: { sample: "ⲀⲂⲄⲆⲈ Ⲥⲱⲧⲏⲣ", subset: "coptic", probe: "Ⲁ", stack: "sans-serif" },
  tifinagh: { sample: "ⵜⵉⴼⵉⵏⴰⵖ ⴰⵣⵓⵍ", subset: "tifinagh", probe: "ⵜ", stack: '"Ebrima", sans-serif' },
  canadian: { sample: "ᐁᐃᐅᐊ ᑲᓇᑕ", subset: "canadian-aboriginal", probe: "ᐁ", stack: '"Gadugi", sans-serif' },
  runic: { sample: "ᚠᚢᚦᚨᚱᚲ ᚷᚹᚺᚾ", subset: "runic", probe: "ᚠ", stack: '"Segoe UI Historic", sans-serif' },
  hieroglyphs: { sample: "𓀀 𓀁 𓁐 𓂀 𓃀 𓄿 𓅓 𓆣", subset: "egyptian-hieroglyphs", probe: "𓂀", stack: '"Segoe UI Historic", sans-serif' },
  cuneiform: { sample: "𒀀 𒀭 𒂗 𒆠 𒈗 𒌓", subset: "cuneiform", probe: "𒀭", stack: '"Segoe UI Historic", sans-serif' },
};

/** Scripts with a sample, in priority order (cmap detection walks this list). */
export const META_KINDS = Object.keys(META) as ScriptKind[];

export function metaSample(kind: ScriptKind): string | undefined {
  return kind === "latin" || kind === "other" ? undefined : META[kind].sample;
}

/** A family name, or a record whose import-time cmap script (Card 36) wins. */
export type ScriptTarget =
  | string
  | { family: string; script?: ScriptKind; source?: string; customSample?: string };

function familyOf(t: ScriptTarget) {
  return typeof t === "string" ? t : t.family;
}

/** Script for a font: the cmap-detected one stored at import, else from the name. */
export function scriptKindOf(t: ScriptTarget): ScriptKind {
  if (typeof t !== "string" && t.script) return t.script;
  const named = scriptOf(familyOf(t));
  // FORM-S12 §4: system faces have no cmap here, so an Arabic name decides.
  // Names already mapped to another script (e.g. Sawarabi Gothic → jp) keep it.
  if (typeof t !== "string" && t.source === "system" && named === "latin" && ARABIC_NAME.test(t.family)) {
    return "arabic";
  }
  return named;
}

const NOTO_TAIL: Record<string, ScriptKind> = {
  arabic: "arabic",
  "kufi arabic": "arabic",
  "naskh arabic": "arabic",
  "nastaliq urdu": "arabic",
  hebrew: "hebrew",
  thai: "thai",
  "thai looped": "thai",
  lao: "lao",
  "lao looped": "lao",
  khmer: "khmer",
  myanmar: "myanmar",
  jp: "jp",
  kr: "kr",
  sc: "sc",
  tc: "tc",
  hk: "hk",
  devanagari: "devanagari",
  tamil: "tamil",
  bengali: "bengali",
  gujarati: "gujarati",
  gurmukhi: "gurmukhi",
  kannada: "kannada",
  malayalam: "malayalam",
  oriya: "oriya",
  telugu: "telugu",
  sinhala: "sinhala",
  tibetan: "tibetan",
  ethiopic: "ethiopic",
  georgian: "georgian",
  armenian: "armenian",
  thaana: "thaana",
  nko: "nko",
  adlam: "adlam",
  cherokee: "cherokee",
  mongolian: "mongolian",
  symbols: "symbols",
  "symbols 2": "symbols2",
  math: "math",
  balinese: "balinese",
  javanese: "javanese",
  tagalog: "tagalog",
  syriac: "syriac",
  coptic: "coptic",
  tifinagh: "tifinagh",
  "canadian aboriginal": "canadian",
  runic: "runic",
  "egyptian hieroglyphs": "hieroglyphs",
  cuneiform: "cuneiform",
  lycian: "other",
  "phags pa": "other",
};

const FAMILY: Record<string, ScriptKind> = {
  Kanit: "thai",
  Prompt: "thai",
  Sarabun: "thai",
  Mitr: "thai",
  Krub: "thai",
  "Chakra Petch": "thai",
  Fahkwang: "thai",
  KoHo: "thai",
  Kodchasan: "thai",
  Phetsarath: "lao",
  Hanuman: "khmer",
  Battambang: "khmer",
  Chenla: "khmer",
  Content: "khmer",
  Khmer: "khmer",
  Siemreap: "khmer",
  "Karla Tamil Inclined": "tamil",
  "Karla Tamil Upright": "tamil",
  Ponnala: "telugu",
  Kantumruy: "khmer",
  "Kantumruy Pro": "khmer",
  Padauk: "myanmar",
  Heebo: "hebrew",
  Assistant: "hebrew",
  "Frank Ruhl Libre": "hebrew",
  Rubik: "latin",
  Amiri: "arabic",
  Cairo: "arabic",
  Tajawal: "arabic",
  Almarai: "arabic",
  "Scheherazade New": "arabic",
  "IBM Plex Sans Arabic": "arabic",
  "IBM Plex Sans Hebrew": "hebrew",
  "IBM Plex Sans Thai": "thai",
  "IBM Plex Sans Thai Looped": "thai",
  "IBM Plex Sans Devanagari": "devanagari",
  "IBM Plex Sans JP": "jp",
  "IBM Plex Sans KR": "kr",
  "Gothic A1": "kr",
  "Nanum Gothic": "kr",
  Jua: "kr",
  "Zen Kaku Gothic New": "jp",
  "Zen Kaku Gothic Antique": "jp",
  "Zen Maru Gothic": "jp",
  "Sawarabi Gothic": "jp",
  "Dela Gothic One": "jp",
  "LINE Seed JP": "jp",
  "BIZ UDGothic": "jp",
  "BIZ UDPGothic": "jp",
  "Chiron Hei HK": "hk",
  "Chiron Sung HK": "hk",
  "Chiron GoRound TC": "tc",
  "LXGW WenKai TC": "tc",
  "LXGW WenKai Mono TC": "tc",
  "Ma Shan Zheng": "sc",
  "ZCOOL XiaoWei": "sc",
  "ZCOOL KuaiLe": "sc",
  "WDXL Lubrifont SC": "sc",
  "WDXL Lubrifont TC": "tc",
  "WDXL Lubrifont JP N": "jp",
};

function notoKind(family: string): ScriptKind | null {
  if (/^Noto\s+Music$/i.test(family)) return "music";
  if (/^Noto\s+Rashi\s+Hebrew$/i.test(family)) return "hebrew";
  if (/^Noto\s+(?:Znamenny\s+Musical\s+Notation|Sans\s+Tamil\s+Supplement)$/i.test(family)) return "other";
  if (/^Noto\s+(?:Sans|Serif)\s+(?:Display|Mono|Condensed|UI)$/i.test(family)) return "latin";
  if (/^Noto (Naskh Arabic|Kufi Arabic|Nastaliq Urdu)$/i.test(family)) return "arabic";
  const m = family.match(/^Noto\s+(?:Sans|Serif|Traditional|Fangsong)\s+(.+)$/i);
  if (!m) return null;
  const rawTail = m[1]!.toLowerCase().trim();
  if (NOTO_TAIL[rawTail]) return NOTO_TAIL[rawTail]!;
  let tail = rawTail;
  while (true) {
    const next = tail
      .replace(
        /\s+(ui|looped|display|mono|condensed|new|unjoined|eastern|western|historical|modern|simplified|traditional)$/i,
        "",
      )
      .trim();
    if (next === tail) break;
    tail = next;
  }
  if (NOTO_TAIL[tail]) return NOTO_TAIL[tail]!;
  const code = tail.match(/\b(jp|kr|sc|tc|hk)\b/);
  if (code) return code[1]!.toLowerCase() as ScriptKind;
  const parts = tail.split(/\s+/);
  const last = parts[parts.length - 1] ?? "";
  if (NOTO_TAIL[last]) return NOTO_TAIL[last]!;
  const first = parts[0] ?? "";
  if (NOTO_TAIL[first]) return NOTO_TAIL[first]!;
  return "other";
}

function anekOrTiro(family: string): ScriptKind | null {
  const m = family.match(/^(?:Anek|Tiro(?: Devanagari)?)\s+(\w+)/i);
  if (!m) return null;
  const s = m[1]!.toLowerCase();
  const map: Record<string, ScriptKind> = {
    tamil: "tamil",
    telugu: "telugu",
    kannada: "kannada",
    malayalam: "malayalam",
    gujarati: "gujarati",
    gurmukhi: "gurmukhi",
    bengali: "bengali",
    // c258: Google names the Bengali cuts "Bangla" (Tiro Bangla, Anek Bangla).
    bangla: "bengali",
    devanagari: "devanagari",
    hindi: "devanagari",
    marathi: "devanagari",
    sanskrit: "devanagari",
    thai: "thai",
    latin: "latin",
  };
  return map[s] ?? null;
}

export function scriptOf(family: string): ScriptKind {
  if (/emoji/i.test(family)) return "emoji";
  if (CUSTOM_OTHER_KIND.has(family.trim().toLowerCase())) return "other";
  if (FAMILY[family]) return FAMILY[family]!;
  // FORM-S12 §4: Google's primaryScript "Arab" (Alexandria, Mada, Vazirmatn …).
  if (catalogPrimaryScript(family) === "Arab") return "arabic";
  const noto = notoKind(family);
  if (noto) return noto;
  const indic = anekOrTiro(family);
  if (indic) return indic;
  if (/^Playpen Sans (Arabic|Hebrew|Thai)$/i.test(family)) {
    const t = family.split(" ").pop()!.toLowerCase();
    if (t === "arabic" || t === "hebrew" || t === "thai") return t;
  }
  return "latin";
}

export function isNonLatin(t: ScriptTarget) {
  return scriptKindOf(t) !== "latin";
}

function metaFor(t: ScriptTarget): ScriptMeta | null {
  const k = scriptKindOf(t);
  if (k === "latin" || k === "other") return null;
  return META[k];
}

const ISO_SCRIPT_MAP: Record<string, ScriptKind> = {
  arab: "arabic",
  hebr: "hebrew",
  thai: "thai",
  laoo: "lao",
  khmr: "khmer",
  mymr: "myanmar",
  deva: "devanagari",
  taml: "tamil",
  beng: "bengali",
  gujr: "gujarati",
  guru: "gurmukhi",
  knda: "kannada",
  mlym: "malayalam",
  orya: "oriya",
  telu: "telugu",
  sinh: "sinhala",
  tibt: "tibetan",
  jpan: "jp",
  kana: "jp",
  hira: "jp",
  kore: "kr",
  hang: "kr",
  hans: "sc",
  hant: "tc",
  hani: "sc",
  ethi: "ethiopic",
  geor: "georgian",
  armn: "armenian",
  thaa: "thaana",
  nkoo: "nko",
  adlm: "adlam",
  cher: "cherokee",
  mong: "mongolian",
  cyrl: "cyrillic",
  grek: "greek",
  zsym: "symbols",
  zsye: "emoji",
  zmth: "math",
  bali: "balinese",
  java: "javanese",
  tglg: "tagalog",
  syrc: "syriac",
  copt: "coptic",
  tfng: "tifinagh",
  cans: "canadian",
  runr: "runic",
  egyp: "hieroglyphs",
  xsux: "cuneiform",
  latn: "latin",
};

/** Map an ISO 15924 4-letter script tag (from Google `primaryScript`) to `ScriptKind`. */
export function isoScriptToKind(iso?: string | null): ScriptKind | null {
  if (!iso) return null;
  const k = iso.trim().toLowerCase();
  return ISO_SCRIPT_MAP[k] ?? null;
}

/** True when a user-supplied preview sample contains characters belonging to `kind`. */
export function sampleMatchesScript(kind: ScriptKind, sample: string): boolean {
  if (!sample.trim()) return false;
  switch (kind) {
    case "latin":
    case "other":
      return true;
    case "emoji":
      return /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(sample);
    case "arabic":
      return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(sample);
    case "hebrew":
      return /[\u0590-\u05FF]/.test(sample);
    case "thai":
      return /[\u0E00-\u0E7F]/.test(sample);
    case "lao":
      return /[\u0E80-\u0EFF]/.test(sample);
    case "khmer":
      return /[\u1780-\u17FF]/.test(sample);
    case "myanmar":
      return /[\u1000-\u109F]/.test(sample);
    case "devanagari":
      return /[\u0900-\u097F]/.test(sample);
    case "bengali":
      return /[\u0980-\u09FF]/.test(sample);
    case "gurmukhi":
      return /[\u0A00-\u0A7F]/.test(sample);
    case "gujarati":
      return /[\u0A80-\u0AFF]/.test(sample);
    case "oriya":
      return /[\u0B00-\u0B7F]/.test(sample);
    case "tamil":
      return /[\u0B80-\u0BFF]/.test(sample);
    case "telugu":
      return /[\u0C00-\u0C7F]/.test(sample);
    case "kannada":
      return /[\u0C80-\u0CFF]/.test(sample);
    case "malayalam":
      return /[\u0D00-\u0D7F]/.test(sample);
    case "sinhala":
      return /[\u0D80-\u0DFF]/.test(sample);
    case "tibetan":
      return /[\u0F00-\u0FFF]/.test(sample);
    case "jp":
      return /[\u3040-\u30FF\u4E00-\u9FFF]/.test(sample);
    case "kr":
      return /[\u1100-\u11FF\uAC00-\uD7AF]/.test(sample);
    case "sc":
    case "tc":
    case "hk":
      return /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(sample);
    case "cyrillic":
      return /[\u0400-\u052F]/.test(sample);
    case "greek":
      return /[\u0370-\u03FF\u1F00-\u1FFF]/.test(sample);
    case "georgian":
      return /[\u10A0-\u10FF]/.test(sample);
    case "armenian":
      return /[\u0530-\u058F]/.test(sample);
    case "ethiopic":
      return /[\u1200-\u137F]/.test(sample);
    case "cherokee":
      return /[\u13A0-\u13FF]/.test(sample);
    case "math":
      return /[\u2200-\u22FF]/.test(sample);
    case "music":
      return /[\u2669-\u266F\u{1D100}-\u{1D1FF}]/u.test(sample);
    case "symbols":
    case "symbols2":
      return /[\u2190-\u2BFF]/.test(sample);
    default:
      return false;
  }
}

const SCRIPT_BADGE: Partial<Record<ScriptKind, string>> = {
  emoji: "Emoji",
  arabic: "AR",
  hebrew: "עב",
  thai: "ไทย",
  lao: "ລາວ",
  khmer: "ខ្មែរ",
  myanmar: "မြန်",
  devanagari: "हिं",
  tamil: "த",
  bengali: "বাং",
  gujarati: "ગુ",
  gurmukhi: "ਪੰ",
  kannada: "ಕ",
  malayalam: "മ",
  oriya: "ଓ",
  telugu: "తె",
  sinhala: "සිං",
  tibetan: "བོད་",
  jp: "日本語",
  kr: "한국",
  sc: "简",
  tc: "繁",
  hk: "港繁",
  cyrillic: "АБ",
  greek: "ΑΒ",
  ethiopic: "ግዕዝ",
  georgian: "ქარ",
  armenian: "Հայ",
  mongolian: "ᠮᠣᠩ",
  cherokee: "ᏣᎳᎩ",
  math: "∑",
  music: "𝄞",
  symbols: "★",
  symbols2: "★",
};

/** Short badge pill code for non-Latin scripts, or null for Latin/other. */
export function scriptBadgeCode(kind: ScriptKind): string | null {
  return SCRIPT_BADGE[kind] ?? null;
}

const CUSTOM_OTHER_KIND = new Set(["allkin"]);

const CUSTOM_SAMPLES: Record<string, string> = {
  allkin: "\uE000 \uE001 \uE002 \uE003 \uE004 \uE005 \uE006 \uE007 \uE008 \uE009 \uE00A \uE00B",
  "libre barcode ean13 text": "9780201379624",
  "libre barcode 39": "*FONTHS*",
  "libre barcode 39 text": "*FONTHS*",
  "libre barcode 39 extended": "*FONTHS*",
  "libre barcode 39 extended text": "*FONTHS*",
  "libre barcode 128": "FONTHS123",
  "libre barcode 128 text": "FONTHS123",
  "material symbols outlined": "home search settings favorite star check_circle",
  "material symbols rounded": "home search settings favorite star check_circle",
  "material symbols sharp": "home search settings favorite star check_circle",
  "material icons": "home search settings favorite star check_circle",
  "material icons outlined": "home search settings favorite star check_circle",
  "material icons round": "home search settings favorite star check_circle",
  "material icons sharp": "home search settings favorite star check_circle",
  "material icons two tone": "home search settings favorite star check_circle",
  "noto sans tamil supplement": "𑿀 𑿁 𑿂 𑿃 𑿄 𑿅 𑿆 𑿇 𑿈 𑿉 𑿊 𑿋",
  "noto sans lycian": "𐊀 𐊁 𐊂 𐊃 𐊄 𐊅 𐊆 𐊇 𐊈 𐊉 𐊊 𐊋",
  "noto serif dives akuru": "𑤀 𑤂 𑤄 𑤆 𑤉 𑤌 𑤎 𑤐 𑤖 𑤘 𑤙 𑤚",
  "noto serif dogra": "𑠀 𑠁 𑠂 𑠃 𑠄 𑠅 𑠆 𑠇 𑠈 𑠉 𑠊 𑠋",
};

export function scriptSampleText(t: ScriptTarget): string | null {
  const custom = CUSTOM_SAMPLES[familyOf(t).trim().toLowerCase()];
  if (custom) return custom;
  if (typeof t !== "string" && t.customSample) return t.customSample;
  const meta = metaFor(t);
  if (meta) return meta.sample;
  const noto = catalogNotoSample(familyOf(t));
  if (noto) return noto;
  if (scriptKindOf(t) === "other") return familyOf(t);
  return null;
}

export function scriptProbe(t: ScriptTarget): string {
  const custom = CUSTOM_SAMPLES[familyOf(t).trim().toLowerCase()];
  if (custom) {
    const ch = Array.from(custom.replace(/\s+/g, ""))[0];
    if (ch) return ch;
  }
  const meta = metaFor(t);
  if (meta) return meta.probe;
  const noto = catalogNotoSample(familyOf(t));
  if (noto) {
    const ch = Array.from(noto.replace(/\s+/g, ""))[0];
    if (ch) return ch;
  }
  return "A";
}

export function scriptSubset(t: ScriptTarget): string {
  const meta = metaFor(t);
  if (meta) return meta.subset;
  if (scriptKindOf(t) === "other") return "other";
  return "latin";
}

export function scriptDir(t: ScriptTarget): "rtl" | "ltr" {
  const kind = scriptKindOf(t);
  if (metaFor(t)?.rtl) return "rtl";
  if (kind === "other" && catalogIsNotoRtl(familyOf(t))) return "rtl";
  return "ltr";
}

export function scriptLang(t: ScriptTarget): string | undefined {
  return metaFor(t)?.lang;
}

export function scriptStack(t: ScriptTarget): string | undefined {
  return metaFor(t)?.stack;
}
