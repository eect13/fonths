import type { FontRecord } from "./types.ts";

function familyNorm(family: string): string {
  return family.trim().toLowerCase();
}

/**
 * Return the colliding Windows System Font (`C:\Windows\Fonts`) when `font` is a
 * non-system font sharing the exact same family name.
 */
export function findSystemFontCollision(
  font: FontRecord,
  systemFonts: FontRecord[],
): FontRecord | null {
  if (!font || font.source === "system" || !systemFonts.length) return null;
  const key = familyNorm(font.family);
  if (!key) return null;
  for (const sys of systemFonts) {
    if (sys.source === "system" && familyNorm(sys.family) === key) {
      return sys;
    }
  }
  return null;
}

/**
 * Separate incoming bulk-activate fonts into safe faces vs families colliding
 * with `C:\Windows\Fonts`.
 */
export function filterOutSystemFontCollisions(
  incoming: FontRecord[],
  systemFonts: FontRecord[],
): { safe: FontRecord[]; skipped: FontRecord[] } {
  if (!incoming.length || !systemFonts.length) {
    return { safe: incoming.slice(), skipped: [] };
  }
  const sysKeys = new Set<string>();
  for (const sys of systemFonts) {
    if (sys.source === "system") {
      const k = familyNorm(sys.family);
      if (k) sysKeys.add(k);
    }
  }
  const safe: FontRecord[] = [];
  const skipped: FontRecord[] = [];
  for (const font of incoming) {
    if (font.source !== "system" && sysKeys.has(familyNorm(font.family))) {
      skipped.push(font);
    } else {
      safe.push(font);
    }
  }
  return { safe, skipped };
}

export type SystemFontCollisionChoice = "cancel" | "activate";

export interface SystemFontCollisionRequest {
  font: FontRecord;
  systemMatch: FontRecord;
  resolve: (choice: SystemFontCollisionChoice) => void;
}

let currentReq: SystemFontCollisionRequest | null = null;
const listeners = new Set<(req: SystemFontCollisionRequest | null) => void>();

function emit() {
  for (const fn of listeners) fn(currentReq);
}

export function subscribeSystemFontCollision(
  listener: (req: SystemFontCollisionRequest | null) => void,
): () => void {
  listeners.add(listener);
  listener(currentReq);
  return () => {
    listeners.delete(listener);
  };
}

export function requestSystemFontCollisionChoice(
  font: FontRecord,
  systemMatch: FontRecord,
): Promise<SystemFontCollisionChoice> {
  return new Promise((resolve) => {
    if (currentReq) currentReq.resolve("cancel");
    currentReq = { font, systemMatch, resolve };
    emit();
  });
}

export function resolveSystemFontCollisionChoice(choice: SystemFontCollisionChoice): void {
  const req = currentReq;
  currentReq = null;
  emit();
  req?.resolve(choice);
}
