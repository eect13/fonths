import { CATEGORY_LABEL, type FontCategory, type FontRecord } from "./types.ts";

export type PairingMood =
  | "all"
  | "editorial"
  | "modern"
  | "technical"
  | "expressive"
  | "minimal";

export const PAIRING_MOODS: { id: PairingMood; label: string }[] = [
  { id: "all", label: "All" },
  { id: "editorial", label: "Editorial" },
  { id: "modern", label: "Modern" },
  { id: "technical", label: "Technical" },
  { id: "expressive", label: "Expressive" },
  { id: "minimal", label: "Minimal" },
];

export interface PairingPreset {
  id: string;
  label: string;
  mood: Exclude<PairingMood, "all">;
  headingFamily: string;
  bodyFamily: string;
  headingSize: number;
  bodySize: number;
  headingWeight: number;
  bodyWeight: number;
}

export const PAIRING_PRESETS: PairingPreset[] = [
  {
    id: "editorial",
    label: "Editorial Classic",
    mood: "editorial",
    headingFamily: "Playfair Display",
    bodyFamily: "Source Sans 3",
    headingSize: 48,
    bodySize: 18,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "geometric",
    label: "Geometric Modern",
    mood: "modern",
    headingFamily: "Space Grotesk",
    bodyFamily: "Inter",
    headingSize: 44,
    bodySize: 17,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "technical",
    label: "Tech + Mono",
    mood: "technical",
    headingFamily: "Plus Jakarta Sans",
    bodyFamily: "JetBrains Mono",
    headingSize: 42,
    bodySize: 16,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "humanist",
    label: "Warm Humanist",
    mood: "expressive",
    headingFamily: "Fraunces",
    bodyFamily: "Work Sans",
    headingSize: 48,
    bodySize: 18,
    headingWeight: 600,
    bodyWeight: 400,
  },
  {
    id: "swiss",
    label: "Display + Grotesque",
    mood: "expressive",
    headingFamily: "Syne",
    bodyFamily: "DM Sans",
    headingSize: 46,
    bodySize: 18,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "newsroom",
    label: "Newsroom Serif",
    mood: "editorial",
    headingFamily: "Newsreader",
    bodyFamily: "Inter",
    headingSize: 46,
    bodySize: 17,
    headingWeight: 600,
    bodyWeight: 400,
  },
  {
    id: "garamond-book",
    label: "Bookish Garamond",
    mood: "editorial",
    headingFamily: "Cormorant Garamond",
    bodyFamily: "Proza Libre",
    headingSize: 52,
    bodySize: 17,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "minimal-swiss",
    label: "Crisp Swiss",
    mood: "minimal",
    headingFamily: "Manrope",
    bodyFamily: "Inter",
    headingSize: 44,
    bodySize: 17,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "modern-clean",
    label: "Modern SaaS",
    mood: "modern",
    headingFamily: "Outfit",
    bodyFamily: "Plus Jakarta Sans",
    headingSize: 44,
    bodySize: 17,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "inktrap-studio",
    label: "Studio Ink",
    mood: "expressive",
    headingFamily: "Bricolage Grotesque",
    bodyFamily: "Inter",
    headingSize: 48,
    bodySize: 17,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "contrast-magazine",
    label: "High Contrast",
    mood: "editorial",
    headingFamily: "Instrument Serif",
    bodyFamily: "Inter",
    headingSize: 54,
    bodySize: 17,
    headingWeight: 400,
    bodyWeight: 400,
  },
  {
    id: "calm-reading",
    label: "Calm Prose",
    mood: "minimal",
    headingFamily: "Lora",
    bodyFamily: "Open Sans",
    headingSize: 42,
    bodySize: 17,
    headingWeight: 600,
    bodyWeight: 400,
  },
  {
    id: "poster-impact",
    label: "Bold Poster",
    mood: "expressive",
    headingFamily: "Archivo Black",
    bodyFamily: "Work Sans",
    headingSize: 48,
    bodySize: 17,
    headingWeight: 400,
    bodyWeight: 400,
  },
  {
    id: "plex-system",
    label: "IBM System",
    mood: "technical",
    headingFamily: "IBM Plex Serif",
    bodyFamily: "IBM Plex Sans",
    headingSize: 44,
    bodySize: 17,
    headingWeight: 600,
    bodyWeight: 400,
  },
  {
    id: "magazine-slab",
    label: "Slab Feature",
    mood: "editorial",
    headingFamily: "Bitter",
    bodyFamily: "Source Sans 3",
    headingSize: 44,
    bodySize: 18,
    headingWeight: 700,
    bodyWeight: 400,
  },
  {
    id: "cyber-mono",
    label: "Dev Spec",
    mood: "technical",
    headingFamily: "Sora",
    bodyFamily: "IBM Plex Mono",
    headingSize: 42,
    bodySize: 15,
    headingWeight: 700,
    bodyWeight: 400,
  },
];

const CLASSIC_PAIR_GRAPH: Record<string, string[]> = {
  "playfair display": ["source sans 3", "inter", "lato", "work sans", "open sans", "alice"],
  "source sans 3": ["playfair display", "lora", "merriweather", "newsreader", "bitter", "libre baskerville"],
  "space grotesk": ["inter", "ibm plex mono", "dm sans", "jetbrains mono", "fira code"],
  inter: ["playfair display", "newsreader", "lora", "fraunces", "jetbrains mono", "instrument serif", "manrope", "bricolage grotesque"],
  "plus jakarta sans": ["jetbrains mono", "newsreader", "lora", "ibm plex sans", "outfit"],
  "jetbrains mono": ["plus jakarta sans", "inter", "figtree", "space grotesk", "manrope"],
  fraunces: ["work sans", "plus jakarta sans", "inter", "dm sans", "karla"],
  "work sans": ["fraunces", "playfair display", "lora", "crimson pro", "archivo black"],
  syne: ["dm sans", "inter", "space mono", "work sans"],
  "dm sans": ["syne", "newsreader", "playfair display", "fraunces", "instrument serif"],
  figtree: ["newsreader", "lora", "jetbrains mono", "merriweather", "fraunces"],
  newsreader: ["figtree", "inter", "plus jakarta sans", "dm sans", "ibm plex mono"],
  lora: ["inter", "figtree", "dm sans", "work sans", "open sans", "merriweather sans"],
  merriweather: ["source sans 3", "figtree", "inter", "open sans", "lato"],
  "ibm plex mono": ["space grotesk", "ibm plex sans", "inter", "lora", "sora"],
  "ibm plex sans": ["ibm plex serif", "ibm plex mono", "lora", "crimson pro"],
  "ibm plex serif": ["ibm plex sans", "ibm plex mono", "inter"],
  roboto: ["roboto slab", "merriweather", "lora", "open sans", "playfair display"],
  "roboto slab": ["roboto", "open sans", "lato", "inter"],
  "open sans": ["lora", "merriweather", "montserrat", "playfair display", "raleway"],
  lato: ["merriweather", "playfair display", "lora", "oswald", "source serif 4"],
  montserrat: ["merriweather", "open sans", "hind", "crimson pro", "source sans 3"],
  poppins: ["inter", "lora", "nunito sans", "merriweather", "fira code"],
  raleway: ["merriweather", "open sans", "lora", "bitter"],
  nunito: ["nunito sans", "lora", "bitter", "work sans"],
  "nunito sans": ["poppins", "fraunces", "lora", "nunito"],
  oswald: ["open sans", "lato", "montserrat", "merriweather", "eb garamond"],
  "pt serif": ["pt sans", "open sans", "inter", "work sans"],
  "pt sans": ["pt serif", "playfair display", "merriweather"],
  "libre baskerville": ["source sans 3", "montserrat", "inter", "open sans", "lato"],
  "cormorant garamond": ["proza libre", "inter", "work sans", "montserrat", "fira sans"],
  "proza libre": ["cormorant garamond", "eb garamond", "playfair display"],
  "eb garamond": ["inter", "source sans 3", "oswald", "dm sans", "work sans"],
  "crimson pro": ["work sans", "ibm plex sans", "inter", "montserrat"],
  bitter: ["source sans 3", "raleway", "nunito", "inter"],
  spectral: ["karla", "inter", "rubik", "work sans"],
  "instrument serif": ["inter", "dm sans", "ibm plex mono", "public sans"],
  "bricolage grotesque": ["inter", "newsreader", "dm sans", "jetbrains mono"],
  outfit: ["plus jakarta sans", "inter", "lora", "space mono"],
  manrope: ["inter", "newsreader", "jetbrains mono", "spectral"],
  sora: ["ibm plex mono", "inter", "newsreader", "work sans"],
  urbanist: ["inter", "lora", "jetbrains mono"],
  archivo: ["inter", "work sans", "space mono", "lora"],
  "archivo black": ["work sans", "archivo", "inter", "dm sans"],
  barlow: ["montserrat", "lora", "ibm plex mono", "inter"],
  rubik: ["spectral", "karla", "roboto", "inter"],
  mulish: ["lora", "playfair display", "crimson pro"],
  karla: ["spectral", "fraunces", "lora", "inconsolata"],
  cabin: ["merriweather", "libre baskerville", "bitter"],
  "fira code": ["inter", "space grotesk", "poppins", "ibm plex sans"],
  "fira sans": ["merriweather", "cormorant garamond", "fira code"],
  "source code pro": ["source sans 3", "inter", "lora"],
  "source serif 4": ["source sans 3", "inter", "lato"],
  "space mono": ["syne", "space grotesk", "outfit", "archivo"],
  inconsolata: ["karla", "inter", "merriweather"],
  "public sans": ["instrument serif", "newsreader", "ibm plex mono"],
  "dm serif display": ["dm sans", "inter", "karla"],
  "abril fatface": ["poppins", "lato", "open sans"],
  cinzel: ["faustina", "lato", "open sans", "montserrat"],
  prata: ["lato", "inter", "work sans"],
  "josefin sans": ["lora", "eb garamond", "amiri"],
  quicksand: ["open sans", "source sans 3", "lora"],
  "bebas neue": ["montserrat", "open sans", "inter", "roboto"],
  anton: ["roboto", "open sans", "inter"],
  righteous: ["open sans"],
  "bodoni moda": ["inter", "dm sans", "montserrat"],
  "zilla slab": ["inter", "work sans", "open sans"],
  arvo: ["lato", "open sans", "pt sans"],
  "red hat display": ["red hat text", "inter", "jetbrains mono"],
  "red hat text": ["red hat display", "newsreader"],
  "albert sans": ["newsreader", "lora", "jetbrains mono"],
  "instrument sans": ["instrument serif", "newsreader"],
  "geist mono": ["inter", "manrope", "newsreader"],
  alice: ["playfair display", "work sans"],
  faustina: ["cinzel", "lato"],
};

export function estimateStrokeContrast(font?: FontRecord): { value: number; label: string } {
  if (!font) return { value: 0.25, label: "Neutral" };
  if (typeof font.metrics?.contrast === "number") {
    const c = font.metrics.contrast;
    return {
      value: c,
      label: c >= 0.6 ? "High contrast" : c <= 0.28 ? "Low / monoline" : "Medium contrast",
    };
  }
  const tags = new Set(font.tags ?? []);
  if (tags.has("didone")) return { value: 0.85, label: "High (Didone)" };
  if (tags.has("editorial") || font.category === "serif") return { value: 0.62, label: "Medium-high (Serif)" };
  if (tags.has("slab")) return { value: 0.22, label: "Low (Slab)" };
  if (tags.has("geometric") || font.category === "mono") return { value: 0.15, label: "Low / even stroke" };
  if (tags.has("humanist")) return { value: 0.35, label: "Moderate (Humanist)" };
  return { value: 0.2, label: "Low (Sans)" };
}

export function estimateXHeight(font?: FontRecord): { value: number; measured: boolean } {
  if (typeof font?.metrics?.xh === "number" && font.metrics.xh > 0.2 && font.metrics.xh < 0.85) {
    return { value: font.metrics.xh, measured: true };
  }
  if (!font) return { value: 0.5, measured: false };
  if (font.category === "sans" || font.category === "mono") return { value: 0.53, measured: false };
  if (font.category === "serif") return { value: 0.48, measured: false };
  if (font.category === "display") return { value: 0.5, measured: false };
  return { value: 0.46, measured: false };
}

export function categoryRelationLabel(leftCat?: FontCategory, rightCat?: FontCategory): {
  label: string;
  tier: "complementary" | "harmonic" | "warn";
} {
  if (!leftCat || !rightCat) return { label: "Select two typefaces", tier: "harmonic" };
  if (leftCat === rightCat) {
    return {
      label: `${CATEGORY_LABEL[leftCat]} × ${CATEGORY_LABEL[rightCat]} (Superfamily / Scale pair)`,
      tier: "harmonic",
    };
  }
  if (
    (leftCat === "serif" && rightCat === "sans") ||
    (leftCat === "sans" && rightCat === "serif") ||
    (leftCat === "display" && (rightCat === "sans" || rightCat === "serif")) ||
    ((leftCat === "sans" || leftCat === "serif") && rightCat === "mono")
  ) {
    return {
      label: `${CATEGORY_LABEL[leftCat]} × ${CATEGORY_LABEL[rightCat]} (Complementary contrast)`,
      tier: "complementary",
    };
  }
  if (rightCat === "display" || rightCat === "handwriting") {
    return {
      label: `${CATEGORY_LABEL[leftCat]} × ${CATEGORY_LABEL[rightCat]} (Body may be hard to read at small sizes)`,
      tier: "warn",
    };
  }
  return {
    label: `${CATEGORY_LABEL[leftCat]} × ${CATEGORY_LABEL[rightCat]}`,
    tier: "complementary",
  };
}

export function computePairingMatrix(opts: {
  left?: FontRecord;
  right?: FontRecord;
  leftSize: number;
  rightSize: number;
  leftWeight: number;
  rightWeight: number;
}) {
  const { left, right, leftSize, rightSize, leftWeight, rightWeight } = opts;
  const ratio = rightSize > 0 ? leftSize / rightSize : 1;
  const ratioTier =
    ratio >= 2.2
      ? "Editorial scale"
      : ratio >= 1.5
        ? "Golden / balanced"
        : ratio >= 1.25
          ? "Compact subhead"
          : "Flat hierarchy";
  const weightDelta = Math.abs(Math.round(leftWeight) - Math.round(rightWeight));
  const weightTier =
    weightDelta >= 250
      ? "Strong weight separation"
      : weightDelta >= 100
        ? "Moderate weight step"
        : "Uniform weight";
  const catRel = categoryRelationLabel(left?.category, right?.category);
  const leftCtr = estimateStrokeContrast(left);
  const rightCtr = estimateStrokeContrast(right);
  const ctrDelta = Math.abs(leftCtr.value - rightCtr.value);
  const leftXh = estimateXHeight(left);
  const rightXh = estimateXHeight(right);
  const xhDiff = Math.abs(leftXh.value - rightXh.value);

  let score = 60;
  if (ratio >= 1.5 && ratio <= 3.6) score += 14;
  else if (ratio < 1.2) score -= 12;
  if (weightDelta >= 200) score += 12;
  else if (weightDelta >= 100) score += 6;
  else if (left?.id === right?.id) score -= 10;
  if (catRel.tier === "complementary") score += 12;
  else if (catRel.tier === "warn") score -= 14;
  if (ctrDelta >= 0.25) score += 6;
  if (xhDiff <= 0.06) score += 6;
  score = Math.max(25, Math.min(99, Math.round(score)));

  const verdict =
    score >= 86
      ? "High Contrast & Harmony"
      : score >= 72
        ? "Balanced Pairing"
        : "Low Visual Separation";

  return {
    ratio,
    ratioTier,
    weightDelta,
    weightTier,
    catRel,
    leftCtr,
    rightCtr,
    leftXh,
    rightXh,
    xhDiff,
    score,
    verdict,
  };
}

export interface CompanionCandidate {
  font: FontRecord;
  score: number;
  reason: string;
  matrix: ReturnType<typeof computePairingMatrix>;
}

function hasReadableBodyWeight(font: FontRecord): boolean {
  const wght = font.axes?.find((a) => a.tag === "wght");
  if (wght && wght.min <= 450 && wght.max >= 350) return true;
  if (!font.weights?.length) return true;
  return font.weights.some((w) => w >= 300 && w <= 500);
}

function subStyleBonus(left: FontRecord, cand: FontRecord): { bonus: number; note?: string } {
  const lt = new Set(left.tags ?? []);
  const ct = new Set(cand.tags ?? []);
  if ((lt.has("editorial") || lt.has("didone")) && (ct.has("geometric") || ct.has("humanist") || ct.has("neo-grotesque"))) {
    return { bonus: 6, note: "editorial × clean sans" };
  }
  if ((ct.has("editorial") || ct.has("didone")) && (lt.has("geometric") || lt.has("humanist") || lt.has("neo-grotesque"))) {
    return { bonus: 5, note: "sans × editorial contrast" };
  }
  if (lt.has("geometric") && (ct.has("editorial") || ct.has("slab"))) {
    return { bonus: 5, note: "geometric × warm serif" };
  }
  if (lt.has("slab") && (ct.has("humanist") || ct.has("grotesque") || ct.has("neo-grotesque"))) {
    return { bonus: 5, note: "slab × neutral sans" };
  }
  if (left.category === cand.category && lt.has("didone") !== ct.has("didone")) {
    return { bonus: 4 };
  }
  return { bonus: 0 };
}

function curatedBonus(leftFamily: string, candFamily: string): boolean {
  const l = leftFamily.trim().toLowerCase();
  const c = candFamily.trim().toLowerCase();
  return Boolean(CLASSIC_PAIR_GRAPH[l]?.includes(c) || CLASSIC_PAIR_GRAPH[c]?.includes(l));
}

function moodMatch(
  heading: FontRecord,
  body: FontRecord,
  mood?: PairingMood,
): { bonus: number; note?: string } {
  if (!mood || mood === "all") return { bonus: 0 };
  const ht = new Set(heading.tags ?? []);
  const bt = new Set(body.tags ?? []);
  switch (mood) {
    case "editorial":
      if (
        (heading.category === "serif" || ht.has("didone") || ht.has("editorial") || ht.has("slab")) &&
        (body.category === "sans" || body.category === "serif")
      ) {
        return { bonus: 12, note: "Editorial mood" };
      }
      return { bonus: -6 };
    case "modern":
      if (
        (ht.has("geometric") || ht.has("grotesque") || ht.has("neo-grotesque") || heading.category === "sans") &&
        (body.category === "sans" || body.category === "mono" || body.category === "serif")
      ) {
        return { bonus: 12, note: "Modern mood" };
      }
      return { bonus: -6 };
    case "technical":
      if (
        heading.category === "mono" ||
        body.category === "mono" ||
        ht.has("coding") ||
        bt.has("coding") ||
        ht.has("technical") ||
        bt.has("technical")
      ) {
        return { bonus: 14, note: "Technical mood" };
      }
      return { bonus: -8 };
    case "expressive":
      if (
        heading.category === "display" ||
        ht.has("condensed") ||
        ht.has("brush") ||
        ht.has("retro") ||
        ht.has("blackletter") ||
        ht.has("didone") ||
        ht.has("rounded")
      ) {
        return { bonus: 14, note: "Expressive mood" };
      }
      return { bonus: -6 };
    case "minimal":
      if (
        (heading.category === "sans" || ht.has("humanist") || ht.has("neo-grotesque") || ht.has("geometric")) &&
        (body.category === "sans" || body.category === "serif") &&
        !ht.has("brush") &&
        !ht.has("blackletter")
      ) {
        return { bonus: 12, note: "Minimal mood" };
      }
      return { bonus: -6 };
  }
}

export function suggestCompanionCandidates(opts: {
  left: FontRecord;
  pool: FontRecord[];
  activatedIds?: Set<string>;
  leftSize: number;
  rightSize: number;
  leftWeight: number;
  mood?: PairingMood;
}): CompanionCandidate[] {
  const { left, pool, activatedIds, leftSize, rightSize, leftWeight, mood } = opts;
  const leftNameKey = left.family.trim().toLowerCase();
  const nonLatinHeading = Boolean(left.script && left.script !== "latin");

  const base = pool.filter((f) => {
    if (f.id === left.id) return false;
    if (f.family.trim().toLowerCase() === leftNameKey) return false;
    if (f.category === "icons" || f.category === "handwriting") return false;
    if (f.colorKind && f.colorKind !== "none") return false;
    if ((f.tags ?? []).includes("emoji") || (f.tags ?? []).includes("symbols")) return false;
    if (nonLatinHeading && f.script && f.script !== left.script) return false;
    return true;
  });

  const readable = base.filter(hasReadableBodyWeight);
  const candidatesPool = readable.length > 0 ? readable : base;

  return candidatesPool
    .map((cand) => {
      const m = computePairingMatrix({
        left,
        right: cand,
        leftSize,
        rightSize,
        leftWeight,
        rightWeight: 400,
      });

      let rank = m.score;
      const reasons: string[] = [];

      if (
        (left.category === "serif" && cand.category === "sans") ||
        (left.category === "sans" && cand.category === "serif")
      ) {
        rank += 8;
        reasons.push(`${CATEGORY_LABEL[left.category]} × ${CATEGORY_LABEL[cand.category]}`);
      } else if (left.category === "display" && (cand.category === "sans" || cand.category === "serif")) {
        rank += 7;
        reasons.push(`Display × ${CATEGORY_LABEL[cand.category]}`);
      } else if ((left.category === "sans" || left.category === "serif") && cand.category === "mono") {
        rank += 4;
        reasons.push(`${CATEGORY_LABEL[left.category]} × Mono`);
      } else if (left.category === cand.category) {
        rank -= 3;
      }

      const style = subStyleBonus(left, cand);
      rank += style.bonus;
      if (style.note && reasons.length < 2) reasons.push(style.note);

      if (curatedBonus(left.family, cand.family)) {
        rank += 10;
        reasons.unshift("Classic pair");
      }

      const mm = moodMatch(left, cand, mood);
      rank += mm.bonus;
      if (mm.note && reasons.length < 3) reasons.push(mm.note);

      if (activatedIds?.has(cand.id) || cand.source === "local") {
        rank += 4;
      }
      if (Number.isFinite(cand.popularity) && cand.popularity > 0 && cand.popularity < 600) {
        rank += Math.max(0, 5 - Math.floor(cand.popularity / 120));
      }

      const lWidth = left.metrics?.widthClass ?? 5;
      const rWidth = cand.metrics?.widthClass ?? 5;
      if (Math.abs(lWidth - rWidth) >= 4) rank -= 5;

      if (!nonLatinHeading && cand.script && cand.script !== "latin" && !cand.coversLatin) {
        rank -= 30;
      }

      const reason = reasons.length
        ? reasons.join(" · ")
        : `${m.catRel.label} · ${m.verdict}`;

      return {
        font: cand,
        rawRank: rank,
        score: Math.max(25, Math.min(99, Math.round(rank))),
        reason,
        matrix: m,
      };
    })
    .sort((a, b) => b.rawRank - a.rawRank || a.font.family.localeCompare(b.font.family))
    .map(({ rawRank: _rawRank, ...rest }) => rest);
}

/**
 * Diversified round-robin across top-scoring categories so clicking "Suggest pair"
 * cycles through distinct Sans, Serif, and Mono companions instead of clones.
 */
export function pickNextCompanion(
  candidates: CompanionCandidate[],
  index: number,
  currentRightId?: string,
): CompanionCandidate | null {
  if (!candidates.length) return null;
  const buckets = new Map<FontCategory, CompanionCandidate[]>();
  for (const cand of candidates.slice(0, 60)) {
    const arr = buckets.get(cand.font.category) ?? [];
    arr.push(cand);
    buckets.set(cand.font.category, arr);
  }
  const order = Array.from(buckets.entries()).sort(
    (a, b) => (b[1][0]?.score ?? 0) - (a[1][0]?.score ?? 0),
  );
  const diverse: CompanionCandidate[] = [];
  let depth = 0;
  while (diverse.length < 15) {
    let pushed = false;
    for (const [, list] of order) {
      if (list[depth]) {
        diverse.push(list[depth]!);
        pushed = true;
        if (diverse.length >= 15) break;
      }
    }
    if (!pushed) break;
    depth += 1;
  }
  const ring = diverse.length ? diverse : candidates.slice(0, 15);
  let pick = ring[index % ring.length]!;
  if (ring.length > 1 && currentRightId && pick.font.id === currentRightId) {
    pick = ring[(index + 1) % ring.length]!;
  }
  return pick;
}

export function bestHeadingWeight(font: FontRecord): number {
  const wght = font.axes?.find((a) => a.tag === "wght");
  if (wght && wght.max >= 700 && wght.min <= 700) return 700;
  if (wght && wght.max >= 600 && wght.min <= 600) return 600;
  const weights = font.weights ?? [];
  if (weights.includes(700)) return 700;
  if (weights.includes(600)) return 600;
  if (weights.includes(800)) return 800;
  if (weights.includes(500)) return 500;
  return weights[weights.length - 1] ?? 700;
}

export function bestBodyWeight(font: FontRecord): number {
  const wght = font.axes?.find((a) => a.tag === "wght");
  if (wght && wght.min <= 400 && wght.max >= 400) return 400;
  const weights = font.weights ?? [];
  if (weights.includes(400)) return 400;
  if (weights.includes(300)) return 300;
  if (weights.includes(500)) return 500;
  if (!weights.length) return 400;
  return weights.reduce((best, w) =>
    Math.abs(w - 400) < Math.abs(best - 400) ? w : best,
  weights[0]!);
}

/**
 * When Body (`right`) is locked, rank ideal Heading (`left`) candidates that contrast
 * with the locked body typeface in structure, stroke contrast, and weight hierarchy.
 */
export function suggestHeadingCandidates(opts: {
  right: FontRecord;
  pool: FontRecord[];
  activatedIds?: Set<string>;
  leftSize: number;
  rightSize: number;
  rightWeight: number;
  mood?: PairingMood;
}): CompanionCandidate[] {
  const { right, pool, activatedIds, leftSize, rightSize, rightWeight, mood } = opts;
  const rightNameKey = right.family.trim().toLowerCase();
  const nonLatinBody = Boolean(right.script && right.script !== "latin");

  const base = pool.filter((f) => {
    if (f.id === right.id) return false;
    if (f.family.trim().toLowerCase() === rightNameKey) return false;
    if (f.category === "icons") return false;
    if (f.colorKind && f.colorKind !== "none") return false;
    if ((f.tags ?? []).includes("emoji") || (f.tags ?? []).includes("symbols")) return false;
    if (nonLatinBody && f.script && f.script !== right.script) return false;
    return true;
  });

  return base
    .map((cand) => {
      const hWeight = bestHeadingWeight(cand);
      const m = computePairingMatrix({
        left: cand,
        right,
        leftSize,
        rightSize,
        leftWeight: hWeight,
        rightWeight,
      });

      let rank = m.score;
      const reasons: string[] = [];

      if (
        (cand.category === "serif" && right.category === "sans") ||
        (cand.category === "sans" && right.category === "serif")
      ) {
        rank += 8;
        reasons.push(`${CATEGORY_LABEL[cand.category]} × ${CATEGORY_LABEL[right.category]}`);
      } else if (cand.category === "display" && (right.category === "sans" || right.category === "serif")) {
        rank += 8;
        reasons.push(`Display × ${CATEGORY_LABEL[right.category]}`);
      } else if ((cand.category === "sans" || cand.category === "serif") && right.category === "mono") {
        rank += 5;
        reasons.push(`${CATEGORY_LABEL[cand.category]} × Mono`);
      } else if (cand.category === right.category) {
        rank -= 3;
      }

      if (hWeight >= 600) rank += 4;

      const style = subStyleBonus(cand, right);
      rank += style.bonus;
      if (style.note && reasons.length < 2) reasons.push(style.note);

      if (curatedBonus(cand.family, right.family)) {
        rank += 10;
        reasons.unshift("Classic pair");
      }

      const mm = moodMatch(cand, right, mood);
      rank += mm.bonus;
      if (mm.note && reasons.length < 3) reasons.push(mm.note);

      if (activatedIds?.has(cand.id) || cand.source === "local") {
        rank += 4;
      }
      if (Number.isFinite(cand.popularity) && cand.popularity > 0 && cand.popularity < 600) {
        rank += Math.max(0, 5 - Math.floor(cand.popularity / 120));
      }

      if (!nonLatinBody && cand.script && cand.script !== "latin" && !cand.coversLatin) {
        rank -= 30;
      }

      const reason = reasons.length
        ? reasons.join(" · ")
        : `${m.catRel.label} · ${m.verdict}`;

      return {
        font: cand,
        rawRank: rank,
        score: Math.max(25, Math.min(99, Math.round(rank))),
        reason,
        matrix: m,
      };
    })
    .sort((a, b) => b.rawRank - a.rawRank || a.font.family.localeCompare(b.font.family))
    .map(({ rawRank: _rawRank, ...rest }) => rest);
}

export interface SuggestedPair {
  heading: FontRecord;
  body: FontRecord;
  headingWeight: number;
  bodyWeight: number;
  score: number;
  reason: string;
}

function headingAffinityScore(
  f: FontRecord,
  activatedIds?: Set<string>,
  mood?: PairingMood,
): number {
  let s = 0;
  if (CLASSIC_PAIR_GRAPH[f.family.trim().toLowerCase()]) s += 20;
  if (activatedIds?.has(f.id) || f.source === "local") s += 10;
  if (mood && mood !== "all") {
    const mm = moodMatch(f, f, mood);
    s += mm.bonus * 2;
  }
  const pop = Number.isFinite(f.popularity) && f.popularity > 0 ? f.popularity : 9999;
  s += Math.max(0, 12 - Math.floor(pop / 100));
  return s;
}

function eligibleHeadingPool(pool: FontRecord[]): FontRecord[] {
  const eligible = pool.filter((f) => {
    if (f.category === "icons" || f.category === "handwriting") return false;
    if (f.colorKind && f.colorKind !== "none") return false;
    if ((f.tags ?? []).includes("emoji") || (f.tags ?? []).includes("symbols")) return false;
    if (f.script && f.script !== "latin" && !f.coversLatin) return false;
    return true;
  });
  return eligible.length >= 2 ? eligible : pool;
}

/**
 * Return up to `limit` curated / scored pair suggestions (supporting mood filters,
 * locked Heading/Body, and pagination via `offset`).
 */
export function suggestTopPairs(opts: {
  pool: FontRecord[];
  activatedIds?: Set<string>;
  left?: FontRecord;
  right?: FontRecord;
  lockHeading: boolean;
  lockBody: boolean;
  mood?: PairingMood;
  leftSize: number;
  rightSize: number;
  leftWeight: number;
  rightWeight?: number;
  limit?: number;
  offset?: number;
}): SuggestedPair[] {
  const {
    pool,
    activatedIds,
    left,
    right,
    lockHeading,
    lockBody,
    mood = "all",
    leftSize,
    rightSize,
    leftWeight,
    rightWeight,
    limit = 8,
    offset = 0,
  } = opts;
  if (pool.length < 2) return [];

  if (lockHeading && left && !lockBody) {
    const candidates = suggestCompanionCandidates({
      left,
      pool,
      activatedIds,
      leftSize,
      rightSize,
      leftWeight,
      mood,
    });
    if (!candidates.length) return [];
    const cap = Math.min(candidates.length, 48);
    const start = offset % cap;
    const window: CompanionCandidate[] = [];
    for (let i = 0; i < Math.min(limit, cap); i++) {
      window.push(candidates[(start + i) % cap]!);
    }
    return window.map((c) => ({
      heading: left,
      body: c.font,
      headingWeight: leftWeight,
      bodyWeight: bestBodyWeight(c.font),
      score: c.score,
      reason: c.reason,
    }));
  }

  if (lockBody && right && !lockHeading) {
    const candidates = suggestHeadingCandidates({
      right,
      pool,
      activatedIds,
      leftSize,
      rightSize,
      rightWeight: rightWeight ?? bestBodyWeight(right),
      mood,
    });
    if (!candidates.length) return [];
    const cap = Math.min(candidates.length, 48);
    const start = offset % cap;
    const window: CompanionCandidate[] = [];
    for (let i = 0; i < Math.min(limit, cap); i++) {
      window.push(candidates[(start + i) % cap]!);
    }
    const bw = rightWeight ?? bestBodyWeight(right);
    return window.map((c) => ({
      heading: c.font,
      body: right,
      headingWeight: bestHeadingWeight(c.font),
      bodyWeight: bw,
      score: c.score,
      reason: c.reason,
    }));
  }

  const headingPool = eligibleHeadingPool(pool);
  const scoredHeadings = [...headingPool]
    .sort(
      (a, b) =>
        headingAffinityScore(b, activatedIds, mood) - headingAffinityScore(a, activatedIds, mood) ||
        a.family.localeCompare(b.family),
    )
    .slice(0, 64);

  const pairs: SuggestedPair[] = [];
  const seenKeys = new Set<string>();
  const hCount = Math.min(scoredHeadings.length, 24);
  for (let i = 0; i < scoredHeadings.length && pairs.length < 36; i++) {
    const h = scoredHeadings[(i + offset * 3) % hCount] ?? scoredHeadings[i]!;
    const hw = bestHeadingWeight(h);
    const companions = suggestCompanionCandidates({
      left: h,
      pool,
      activatedIds,
      leftSize,
      rightSize,
      leftWeight: hw,
      mood,
    });
    const best = companions[0];
    if (!best) continue;
    const pairKey = `${h.id}::${best.font.id}`;
    if (seenKeys.has(pairKey)) continue;
    seenKeys.add(pairKey);
    pairs.push({
      heading: h,
      body: best.font,
      headingWeight: hw,
      bodyWeight: bestBodyWeight(best.font),
      score: best.score,
      reason: best.reason,
    });
  }

  pairs.sort((a, b) => b.score - a.score || a.heading.family.localeCompare(b.heading.family));
  if (!pairs.length) return [];
  const start = offset % pairs.length;
  const out: SuggestedPair[] = [];
  for (let i = 0; i < Math.min(limit, pairs.length); i++) {
    out.push(pairs[(start + i) % pairs.length]!);
  }
  return out;
}

/**
 * When neither Heading nor Body is locked, suggest a random ideal Heading + Body pair
 * from high-scoring complementary candidates in the library pool.
 */
export function suggestRandomIdealPair(opts: {
  pool: FontRecord[];
  activatedIds?: Set<string>;
  leftSize: number;
  rightSize: number;
  currentLeftId?: string;
  currentRightId?: string;
  mood?: PairingMood;
  randomFn?: () => number;
}): {
  heading: FontRecord;
  body: FontRecord;
  headingWeight: number;
  bodyWeight: number;
  score: number;
  reason: string;
} | null {
  const {
    pool,
    activatedIds,
    leftSize,
    rightSize,
    currentLeftId,
    currentRightId,
    mood = "all",
    randomFn = Math.random,
  } = opts;
  if (pool.length < 2) return null;

  const headingPool = eligibleHeadingPool(pool);
  const scoredHeadings = [...headingPool]
    .sort(
      (a, b) =>
        headingAffinityScore(b, activatedIds, mood) - headingAffinityScore(a, activatedIds, mood) ||
        (a.popularity || 9999) - (b.popularity || 9999),
    )
    .slice(0, 160);

  const candidates = scoredHeadings.filter((f) => f.id !== currentLeftId);
  const pickList = candidates.length > 0 ? candidates : scoredHeadings;
  const heading = pickList[Math.floor(randomFn() * pickList.length)]!;
  const headingWeight = bestHeadingWeight(heading);

  const bodyCandidates = suggestCompanionCandidates({
    left: heading,
    pool,
    activatedIds,
    leftSize,
    rightSize,
    leftWeight: headingWeight,
    mood,
  });
  const topBodies = bodyCandidates.slice(0, 10).filter((c) => c.font.id !== currentRightId);
  const bodyPool = topBodies.length > 0 ? topBodies : bodyCandidates.slice(0, 10);
  if (!bodyPool.length) return null;
  const pickedBody = bodyPool[Math.floor(randomFn() * bodyPool.length)]!;
  const bodyWeight = bestBodyWeight(pickedBody.font);

  return {
    heading,
    body: pickedBody.font,
    headingWeight,
    bodyWeight,
    score: pickedBody.score,
    reason: pickedBody.reason,
  };
}
