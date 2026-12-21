const PLAYGROUND_STORAGE_KEY = "font-manager:playground-v1";

export type PlaygroundTarget = {
  leftId?: string;
  rightId?: string;
};

type Listener = (target: PlaygroundTarget) => void;
const listeners = new Set<Listener>();

/**
 * Push one or two font IDs into Playground (updates persisted snapshot and
 * immediately notifies any mounted Playground view).
 */
export function sendFontsToPlayground(target: PlaygroundTarget) {
  if (!target.leftId && !target.rightId) return;
  try {
    if (typeof window !== "undefined") {
      const raw = window.localStorage.getItem(PLAYGROUND_STORAGE_KEY);
      const prev = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const next: Record<string, unknown> = { ...(prev && typeof prev === "object" ? prev : {}) };
      if (target.leftId) next.leftId = target.leftId;
      if (target.rightId) next.rightId = target.rightId;
      window.localStorage.setItem(PLAYGROUND_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    /* ignore storage errors */
  }
  for (const fn of listeners) fn(target);
}

export function subscribePlaygroundTarget(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
