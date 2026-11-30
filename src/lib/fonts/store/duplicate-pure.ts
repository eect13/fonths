import type { DuplicateGroup, FontRecord } from "../types.ts";

function sourceRank(source: FontRecord["source"]): number {
  if (source === "system") return 0;
  if (source === "google") return 1;
  return 2;
}

export function pickKeepFont(group: DuplicateGroup): FontRecord | undefined {
  return (
    group.fonts.find((f) => f.source === "system") ??
    group.fonts.find((f) => f.source === "google") ??
    [...group.fonts].sort((a, b) => (b.fileSize ?? 0) - (a.fileSize ?? 0) || a.id.localeCompare(b.id))[0]
  );
}

/** Group local fonts with identical non-empty SHA-256 checksums (`O(N)`). */
export function exactHashDuplicateGroups(localFonts: FontRecord[]): {
  groups: DuplicateGroup[];
  groupedIds: Set<string>;
} {
  const groups: DuplicateGroup[] = [];
  const groupedIds = new Set<string>();
  const byHash = new Map<string, FontRecord[]>();
  for (const font of localFonts) {
    if (!font.checksum) continue;
    const list = byHash.get(font.checksum) ?? [];
    list.push(font);
    byHash.set(font.checksum, list);
  }
  for (const [hash, fonts] of byHash) {
    if (fonts.length < 2) continue;
    groups.push({ key: `hash:${hash}`, reason: "checksum", fonts, diffBytes: 0 });
    fonts.forEach((f) => groupedIds.add(f.id));
  }
  return { groups, groupedIds };
}

/**
 * Group cross-provider family overlaps across System, Google Fonts, and Local files,
 * sorted strictly by Keep priority `System > Google Fonts > Local`.
 * Never groups Local <-> Local by family name (Local <-> Local stays exact byte copies only).
 */
export function crossSourceFamilyDuplicateGroups(
  localFonts: FontRecord[],
  googleFonts: FontRecord[] = [],
  systemFonts: FontRecord[] = [],
): DuplicateGroup[] {
  const systemByFamily = new Map<string, FontRecord>();
  for (const font of systemFonts) {
    const key = font.family.trim().toLowerCase();
    if (key && !systemByFamily.has(key)) systemByFamily.set(key, font);
  }
  const googleByFamily = new Map<string, FontRecord>();
  for (const font of googleFonts) {
    const key = font.family.trim().toLowerCase();
    if (key && !googleByFamily.has(key)) googleByFamily.set(key, font);
  }
  const localByFamily = new Map<string, FontRecord[]>();
  for (const font of localFonts) {
    const key = font.family.trim().toLowerCase();
    if (!key) continue;
    const list = localByFamily.get(key) ?? [];
    list.push(font);
    localByFamily.set(key, list);
  }

  const names = new Set<string>([
    ...systemByFamily.keys(),
    ...googleByFamily.keys(),
    ...localByFamily.keys(),
  ]);
  const groups: DuplicateGroup[] = [];
  for (const name of names) {
    const sys = systemByFamily.get(name);
    const google = googleByFamily.get(name);
    const locals = localByFamily.get(name) ?? [];
    const fonts = [sys, google, ...locals].filter((f): f is FontRecord => Boolean(f));
    const sources = new Set(fonts.map((f) => f.source));
    if (fonts.length < 2 || sources.size < 2) continue;
    fonts.sort(
      (a, b) =>
        sourceRank(a.source) - sourceRank(b.source) ||
        (b.fileSize ?? 0) - (a.fileSize ?? 0) ||
        a.id.localeCompare(b.id),
    );
    groups.push({ key: `fam:${name}`, reason: "family-weight", fonts });
  }
  return groups;
}

/**
 * Keep priority `System > Google Fonts > Local` plus exact SHA-256 byte-identical local copies:
 * - Google matching a System family is hidden;
 * - Local matching a System or Google family is hidden;
 * - Additional Local copies with identical non-empty SHA-256 checksum are hidden.
 */
export function familyDuplicateHideIds(
  localFonts: FontRecord[],
  googleFonts: FontRecord[] = [],
  systemFonts: FontRecord[] = [],
): string[] {
  const systemSet = new Set(systemFonts.map((f) => f.family.trim().toLowerCase()).filter(Boolean));
  const googleSet = new Set(googleFonts.map((f) => f.family.trim().toLowerCase()).filter(Boolean));
  const seenHash = new Set<string>();
  const hide = new Set<string>();
  for (const gf of googleFonts) {
    const key = gf.family.trim().toLowerCase();
    if (key && systemSet.has(key)) hide.add(gf.id);
  }
  for (const font of localFonts) {
    const key = font.family.trim().toLowerCase();
    const hash = font.checksum?.trim();
    const isHashDup = Boolean(hash && seenHash.has(hash));
    if (hash) seenHash.add(hash);
    if (isHashDup || (key && (systemSet.has(key) || googleSet.has(key)))) {
      hide.add(font.id);
    }
  }
  return [...hide];
}

export function hideIdsFromDuplicateGroups(groups: DuplicateGroup[]): string[] {
  const hide = new Set<string>();
  for (const group of groups) {
    const keep = pickKeepFont(group);
    if (!keep) continue;
    for (const font of group.fonts) {
      if (font.id !== keep.id && font.source !== "system") hide.add(font.id);
    }
  }
  return [...hide];
}
