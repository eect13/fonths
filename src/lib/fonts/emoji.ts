import type { FontRecord } from "./types.ts";
import { previewFallbackSample } from "./fallback.ts";

export const EMOJI_SAMPLE = "😀 🥰 🎉 ✨ 🌟 🔥 ❤️ 👍 🚀 🌈";

export function isEmojiFamily(name: string) {
  return /emoji/i.test(name);
}

export function isEmojiFont(font: Pick<FontRecord, "family" | "tags">) {
  return isEmojiFamily(font.family) || (font.tags ?? []).includes("emoji");
}

export function previewSample(
  font: Pick<FontRecord, "family" | "tags" | "colorKind" | "script" | "customSample">,
  sample: string,
) {
  return previewFallbackSample(font, sample);
}
