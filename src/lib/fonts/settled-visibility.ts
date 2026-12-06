/**
 * Visible/countable Settled families across Sidebar and Toasts:
 * keeps the internal allowlist (`settledFamilies` for Activate All early-skip) separate
 * from what is actually on disk (`diskFamilySet`) or settled via Add=0 this session (`sessionSettledSet`).
 */
export function visibleSettledFamilies(
  settledFamilies: readonly string[],
  diskFamilySet: ReadonlySet<string>,
  sessionSettledSet: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of settledFamilies) {
    const t = raw.trim();
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    if (diskFamilySet.has(k) || sessionSettledSet.has(k)) {
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}
