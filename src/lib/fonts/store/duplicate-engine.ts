import { bytesNearlySame } from "../binary-diff";
import { idbGet } from "../idb";
import { diffFontPaths, nativeHashFontPaths } from "../native-parse";
import type { DuplicateGroup, FontRecord } from "../types";
import {
  crossSourceFamilyDuplicateGroups,
  exactHashDuplicateGroups,
  familyDuplicateHideIds,
  hideIdsFromDuplicateGroups,
  pickKeepFont,
} from "./duplicate-pure";

export {
  crossSourceFamilyDuplicateGroups,
  exactHashDuplicateGroups,
  familyDuplicateHideIds,
  hideIdsFromDuplicateGroups,
  pickKeepFont,
};

export async function findDuplicates(
  localFonts: FontRecord[],
  googleFonts: FontRecord[] = [],
  systemFonts: FontRecord[] = [],
  onChecksumsComputed?: (updates: Record<string, string>) => void,
): Promise<DuplicateGroup[]> {
  const missingOriginPaths = localFonts
    .filter((f) => !f.checksum && Boolean(f.originPath))
    .map((f) => f.originPath!);
  let hashedLocalFonts = localFonts;
  if (missingOriginPaths.length > 0) {
    const rustHashes = await nativeHashFontPaths(missingOriginPaths).catch(() => null);
    if (rustHashes) {
      const updates: Record<string, string> = {};
      hashedLocalFonts = localFonts.map((f) => {
        if (!f.checksum && f.originPath && rustHashes[f.originPath]) {
          updates[f.id] = rustHashes[f.originPath]!;
          return { ...f, checksum: rustHashes[f.originPath] };
        }
        return f;
      });
      if (Object.keys(updates).length > 0) {
        onChecksumsComputed?.(updates);
      }
    }
  }

  const { groups, groupedIds: grouped } = exactHashDuplicateGroups(hashedLocalFonts);

  const rest = hashedLocalFonts.filter((f) => !grouped.has(f.id));
  const bySize = new Map<number, FontRecord[]>();
  for (const font of rest) {
    const size = font.fileSize ?? 0;
    if (size <= 0) continue;
    const list = bySize.get(size) ?? [];
    list.push(font);
    bySize.set(size, list);
  }

  const toLoad = [...bySize.values()].filter((list) => list.length >= 2).flat();
  const buffers = new Map<string, Uint8Array>();
  await Promise.all(
    toLoad.map(async (font) => {
      const blob = await idbGet(font.id).catch(() => undefined);
      if (!blob) return;
      const buf = new Uint8Array(await blob.arrayBuffer());
      if (buf.byteLength) buffers.set(font.id, buf);
    }),
  );

  let cmp = 0;
  // Cap per-size-bucket pairwise byte diffs so 100k libraries with identical stub
  // sizes cannot go O(B^2); checksum grouping above already catches exact matches in O(N).
  const MAX_BUCKET_PAIRWISE = 32;
  for (const [size, fonts] of bySize) {
    if (fonts.length < 2 || fonts.length > MAX_BUCKET_PAIRWISE) continue;
    const parent = fonts.map((_, i) => i);
    const diffs = new Map<string, number>();
    const find = (i: number): number => {
      let p = i;
      while (parent[p] !== p) p = parent[p]!;
      let c = i;
      while (parent[c] !== p) {
        const n = parent[c]!;
        parent[c] = p;
        c = n;
      }
      return p;
    };
    const unite = (i: number, j: number) => {
      const a = find(i);
      const b = find(j);
      if (a !== b) parent[a] = b;
    };

    for (let i = 0; i < fonts.length; i += 1) {
      const leftFont = fonts[i]!;
      const left = buffers.get(leftFont.id);
      if (!left && !leftFont.originPath) continue;
      for (let j = i + 1; j < fonts.length; j += 1) {
        const rightFont = fonts[j]!;
        const right = buffers.get(rightFont.id);
        cmp += 1;
        if (cmp % 8 === 0) await new Promise<void>((r) => setTimeout(r, 0));
        let res: { near: boolean; diffs: number } | null = null;
        if (left && right) {
          res = bytesNearlySame(left, right);
        } else if (leftFont.originPath && rightFont.originPath) {
          res = await diffFontPaths(leftFont.originPath, rightFont.originPath).catch(() => null);
        }
        if (!res || res.diffs !== 0) continue;
        unite(i, j);
        diffs.set(`${Math.min(i, j)}:${Math.max(i, j)}`, 0);
      }
    }
    const clusters = new Map<number, FontRecord[]>();
    for (let i = 0; i < fonts.length; i += 1) {
      const root = find(i);
      const list = clusters.get(root) ?? [];
      list.push(fonts[i]!);
      clusters.set(root, list);
    }
    for (const [, list] of clusters) {
      if (list.length < 2) continue;
      groups.push({
        key: `bin:${size}:${list.map((f) => f.id).join(",")}`,
        reason: "checksum",
        fonts: list,
        diffBytes: 0,
      });
      list.forEach((f) => grouped.add(f.id));
    }
  }

  groups.push(...crossSourceFamilyDuplicateGroups(hashedLocalFonts, googleFonts, systemFonts));

  return groups;
}
