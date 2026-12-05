/**
 * Shared Activate remaining / queue filter (1.0.206i).
 * Settled + hard Gidugu skip; pendingDeactivate aligned with catalog remaining.
 * Plain ESM so tip runtime can assert remaining === activateQueueIds(...).length.
 *
 * Hard-incapable = `isKnownGdiSessionIncapable` SoT from gdi-incapable.ts
 * (KNOWN_GDI_SESSION_INCAPABLE — Gidugu only). No lone "gidugu" hardcode here.
 */

import { isKnownGdiSessionIncapable } from "./gdi-incapable.ts";
import { localSlotsCollide } from "./cut-slot.ts";

/**
 * @param {string} id
 * @param {any[]} local
 * @param {any[]} google
 * @returns {any}
 */
function findFontRecord(id, local, google) {
  return local.find((f) => f.id === id) ?? google.find((f) => f.id === id);
}

/**
 * Same filter as activateSet queue — Settled + hard Gidugu + pending-off + hidden duplicates + live rival collisions skipped.
 * @param {string[]} ids
 * @param {{
 *   activatedSet: Set<string>,
 *   pendingSet: Set<string>,
 *   pendingDeactivateSet: Set<string>,
 *   settledFamilySet: Set<string>,
 *   autoHideDuplicates?: boolean,
 *   duplicateHideIds?: string[],
 *   localFonts: any[],
 *   googleFonts: any[],
 * }} state
 * @returns {string[]}
 */
export function activateQueueIds(ids, state) {
  const locals = state.localFonts ?? [];
  const googles = state.googleFonts ?? [];
  const hiddenSet =
    state.autoHideDuplicates && Array.isArray(state.duplicateHideIds) && state.duplicateHideIds.length
      ? new Set(state.duplicateHideIds)
      : null;
  /** @type {Map<string, any[]>} */
  const activeByFamily = new Map();
  for (const font of [...locals, ...googles]) {
    if (!state.activatedSet.has(font.id) && !state.pendingSet.has(font.id)) continue;
    const key = font.family.trim().toLowerCase();
    if (!key) continue;
    const bucket = activeByFamily.get(key);
    if (bucket) bucket.push(font);
    else activeByFamily.set(key, [font]);
  }
  const usable = [];
  for (const id of ids) {
    if (state.activatedSet.has(id) || state.pendingSet.has(id)) continue;
    if (state.pendingDeactivateSet.has(id)) continue;
    if (hiddenSet?.has(id)) continue;
    const font = findFontRecord(id, locals, googles);
    if (!font || font.source === "system") continue;
    const famKey = font.family.trim().toLowerCase();
    if (state.settledFamilySet.has(famKey)) continue;
    if (isKnownGdiSessionIncapable(font.family)) continue;
    const rivals = activeByFamily.get(famKey);
    if (rivals?.some((other) => localSlotsCollide(font, other))) continue;
    usable.push(id);
  }
  return usable;
}

/**
 * Catalog / library "Activate remaining" — must call activateQueueIds.
 * @template {{ id: string, family: string, source: string }} T
 * @param {T[]} fonts
 * @param {Parameters<typeof activateQueueIds>[1]} state
 * @param {((font: T) => boolean)=} filter
 * @returns {number}
 */
export function catalogMenuRemaining(fonts, state, filter) {
  const ids = [];
  for (const font of fonts) {
    if (filter && !filter(font)) continue;
    ids.push(font.id);
  }
  return activateQueueIds(ids, state).length;
}
