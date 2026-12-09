import "../lib-ts-hooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const { TAG_ORDER } = await import("../../src/lib/fonts/types.ts");
const { visibleSettledFamilies } = await import("../../src/lib/fonts/settled-visibility.ts");
const { inferLocalStyle, tagsForGoogleFamily } = await import("../../src/lib/fonts/style-tags.ts");
const {
  lookupFontMetadata,
  previewBatchMetadataLookup,
  STRUCTURAL_OPENTYPE_TAGS,
} = await import("../../src/lib/fonts/metadata-lookup.ts");
const { colorKindOf } = await import("../../src/lib/fonts/color-font.ts");
const { cssFamilyStack } = await import("../../src/lib/fonts/fallback.ts");

const root = process.cwd();
const readLocal = (rel) => readFileSync(join(root, rel), "utf8");

test("v2.12.4 visibleSettledFamilies keeps Sidebar & Toast strictly consistent with disk + session", () => {
  const internalSettled = ["Gidugu", "Noto Emoji"];
  const disk = new Set(["roboto", "noto emoji"]);
  const session = new Set();

  // Off-disk Gidugu must NOT inflate visible Settled count when not on disk and not settled this session.
  assert.deepEqual(visibleSettledFamilies(internalSettled, disk, session), ["Noto Emoji"]);

  // If Gidugu IS on disk OR settled in-session (even before disk scan catches up), it counts once.
  const emptyDisk = new Set(["roboto"]);
  assert.deepEqual(
    visibleSettledFamilies(internalSettled, emptyDisk, new Set(["noto emoji"])),
    ["Noto Emoji"],
  );
  assert.deepEqual(
    visibleSettledFamilies(internalSettled, new Set(["gidugu", "noto emoji"]), new Set(["noto emoji"])),
    ["Gidugu", "Noto Emoji"],
  );
});

test("v2.12.4 metadata & tags fixes: canonical STRUCTURAL_OPENTYPE_TAGS, no Roboto Slab/Redacted Script false tags, sibling alignment, trusted-web preservation & expanded curated entries", () => {
  const canonicalSet = new Set(TAG_ORDER);
  for (const t of STRUCTURAL_OPENTYPE_TAGS) {
    assert.ok(canonicalSet.has(t), `non-canonical structural tag: ${t}`);
  }

  const robotoSlab = inferLocalStyle({ family: "Roboto Slab" });
  assert.ok(!robotoSlab.tags.includes("neo-grotesque"), `Roboto Slab got neo-grotesque: ${robotoSlab.tags}`);
  assert.ok(robotoSlab.tags.includes("slab"));

  const redactedTags = tagsForGoogleFamily("Redacted Script", "icons", ["symbols"]);
  assert.ok(!redactedTags.includes("script"), `Redacted Script (icons) got script tag: ${redactedTags}`);

  // Expanded curated foundry catalog staples resolve offline accurately
  const circular = lookupFontMetadata(
    {
      id: "l-circ",
      family: "Circular",
      source: "local",
      category: "sans",
      weights: [400],
      italic: false,
      variable: false,
      tags: [],
      popularity: 9999,
      license: "unknown",
    },
    [],
  );
  assert.equal(circular.correction?.foundry, "Lineto");
  assert.equal(circular.correction?.license, "commercial");

  const openDys = lookupFontMetadata(
    {
      id: "l-dys",
      family: "OpenDyslexic",
      source: "local",
      category: "sans",
      weights: [400],
      italic: false,
      variable: false,
      tags: [],
      popularity: 9999,
      license: "unknown",
    },
    [],
  );
  assert.equal(openDys.correction?.license, "free");
  assert.ok(openDys.correction?.tags?.includes("accessible"));

  // alignFamilySiblings propagates consensus to sibling cuts that had no prior correction entry
  const reg = {
    id: "l-custom-reg",
    family: "Studio Grotesk",
    source: "local",
    category: "serif",
    weights: [400],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "unknown",
  };
  const bold = {
    id: "l-custom-bold",
    family: "Studio Grotesk Bold",
    source: "local",
    category: "serif",
    weights: [700],
    italic: false,
    variable: false,
    tags: [],
    popularity: 9999,
    license: "unknown",
  };
  const existing = {
    "l-custom-reg": {
      category: "sans",
      foundry: "Trusted Studio",
      designer: "Alex Designer",
      license: "free",
      licenseName: "SIL Open Font License 1.1",
      tags: ["grotesque"],
      source: "trusted-web",
      reason: "Verified online via Fontsource API",
      updatedAt: 100,
    },
  };
  const preview = previewBatchMetadataLookup([reg, bold], [], existing);
  const regItem = preview.items.find((it) => it.font.id === "l-custom-reg");
  const boldItem = preview.items.find((it) => it.font.id === "l-custom-bold");
  assert.equal(regItem?.correction.source, "trusted-web", "offline pass must preserve trusted-web");
  assert.equal(regItem?.correction.designer, "Alex Designer");
  assert.equal(boldItem?.correction.foundry, "Trusted Studio");
  assert.equal(boldItem?.correction.designer, "Alex Designer");
  assert.equal(boldItem?.correction.category, "sans");
  assert.ok(boldItem?.correction.tags?.includes("grotesque"));
});

test("v2.12.4 Noto Emoji monochrome preview & RTL card top clearance", () => {
  const monoEmoji = {
    family: "Noto Emoji",
    category: "icons",
    tags: ["emoji", "noto"],
    script: "emoji",
  };
  assert.equal(colorKindOf(monoEmoji), "none");
  const stack = cssFamilyStack(monoEmoji);
  assert.match(stack, /^"Noto Emoji"/);
  assert.doesNotMatch(stack, /Segoe UI Emoji|Noto Color Emoji/);

  const colorEmoji = {
    family: "Noto Color Emoji",
    category: "icons",
    tags: ["emoji", "color", "noto"],
    script: "emoji",
  };
  assert.equal(colorKindOf(colorEmoji), "colrv1");
  assert.match(cssFamilyStack(colorEmoji), /Segoe UI Emoji/);

  const fontCard = readLocal("src/components/font-studio/font-card.tsx");
  const stylesCss = readLocal("src/styles.css");
  assert.match(fontCard, /fontVariantEmoji:\s*"text"/);
  assert.match(fontCard, /fm-spec-rtl/);
  assert.match(stylesCss, /\.fm-spec-pane\.fm-spec-grid\.fm-spec-rtl\s*\{\s*padding-top:\s*2\.75rem;/);
});
