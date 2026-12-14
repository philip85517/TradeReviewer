/** Keeps one cancellable run mutation active until its promise settles. */
export function createOperationGuard() {
  let active: AbortController | null = null;
  return {
    start(): AbortSignal | null {
      if (active) return null;
      active = new AbortController();
      return active.signal;
    },
    cancel() { active?.abort(); },
    finish(signal: AbortSignal) {
      if (active?.signal === signal) active = null;
    },
  };
}
