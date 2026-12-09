import type { FontCategory, FontRecord } from "./types.ts";
import { colorKindOf } from "./color-font.ts";
import { sampleMatchesScript, scriptKindOf, scriptSampleText, scriptStack } from "./scripts.ts";

function isEmoji(font: Pick<FontRecord, "family" | "tags">) {
  return /emoji/i.test(font.family) || (font.tags ?? []).includes("emoji");
}

/** CSS generic last so missing glyphs (cmap miss) fall through. Category pick avoids a serif fox on a sans card. */
const STACK: Record<FontCategory, string> = {
  sans: '"Segoe UI", system-ui, sans-serif',
  serif: '"Times New Roman", Georgia, serif',
  display: '"Segoe UI", system-ui, sans-serif',
  handwriting: '"Segoe Script", "Comic Sans MS", cursive',
  mono: 'ui-monospace, "Cascadia Mono", Consolas, monospace',
  other: '"Segoe UI", system-ui, sans-serif',
  icons: '"Segoe UI Symbol", "Segoe UI", sans-serif',
};

export function scriptSample(
  font: Pick<FontRecord, "family" | "tags" | "script" | "customSample">,
): string | null {
  return scriptSampleText(font);
}

export function previewFallbackSample(
  font: Pick<FontRecord, "family" | "tags" | "colorKind" | "script" | "customSample">,
  sample: string,
) {
  const kind = scriptKindOf(font);
  if (sample.trim() && kind !== "latin" && kind !== "other" && sampleMatchesScript(kind, sample)) {
    return sample;
  }
  if (isEmoji(font) || kind === "emoji") {
    return scriptSampleText(font) ?? "😀 🥰 🎉 ✨ 🌟";
  }
  return scriptSample(font) ?? sample;
}

export function cssFamilyStack(
  font: Pick<FontRecord, "family" | "cssFamily" | "category" | "tags" | "script" | "colorKind">,
): string {
  const family = font.cssFamily || font.family;
  if (isEmoji(font) || font.script === "emoji") {
    // Monochrome emoji families (e.g. Google's Noto Emoji) must NOT fall back to Segoe UI Emoji /
    // Noto Color Emoji, otherwise Chromium substitutes Windows/System color glyphs over outline ones.
    if (colorKindOf(font) === "none") {
      return `"${family}", "Segoe UI Symbol", sans-serif`;
    }
    return `"${family}", "Segoe UI Emoji", "Noto Color Emoji", "Apple Color Emoji", sans-serif`;
  }
  const target = { family, script: font.script };
  const script = scriptStack(target);
  if (script && scriptKindOf(target) !== "latin") {
    return `"${family}", ${script}`;
  }
  return `"${family}", ${STACK[font.category] ?? STACK.sans}`;
}