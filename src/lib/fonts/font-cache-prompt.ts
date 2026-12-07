export type FontCachePromptContext = "deactivate" | "startup-recovery" | "cache-clean" | "manual";

export interface FontCacheRestartRequest {
  title: string;
  reason: string;
  files?: string[];
  holders?: string[];
  locked?: number;
  context: FontCachePromptContext;
}

let currentReq: FontCacheRestartRequest | null = null;
const listeners = new Set<(req: FontCacheRestartRequest | null) => void>();
const restartedListeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn(currentReq);
}

export function getFontCacheRestartPrompt(): FontCacheRestartRequest | null {
  return currentReq;
}

export function subscribeFontCacheRestartPrompt(
  listener: (req: FontCacheRestartRequest | null) => void,
): () => void {
  listeners.add(listener);
  listener(currentReq);
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeFontCacheRestarted(listener: () => void): () => void {
  restartedListeners.add(listener);
  return () => {
    restartedListeners.delete(listener);
  };
}

export function notifyFontCacheRestarted(): void {
  for (const fn of restartedListeners) fn();
}

export function openFontCacheRestartPrompt(req: FontCacheRestartRequest): void {
  currentReq = req;
  emit();
}

export function closeFontCacheRestartPrompt(): void {
  if (!currentReq) return;
  currentReq = null;
  emit();
}
