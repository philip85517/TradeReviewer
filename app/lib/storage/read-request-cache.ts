/**
 * Deduplicates only requests which are currently in flight. There is no
 * retained response value, so a read after completion always observes the
 * server again. Mutations and explicit refreshes invalidate the shared flight
 * immediately; an older promise cannot remove a newer request.
 */
type ReadOptions = { force?: boolean; signal?: AbortSignal };

export type ReadRequestCache = {
  read<T>(key: string, loader: () => Promise<T>, options?: ReadOptions): Promise<T>;
  invalidate(key?: string): void;
};

export function createReadRequestCache(): ReadRequestCache {
  const inFlight = new Map<string, { promise: Promise<unknown>; signal?: AbortSignal }>();
  return {
    read<T>(key: string, loader: () => Promise<T>, options?: ReadOptions): Promise<T> {
      if (options?.force) inFlight.delete(key);
      const existing = inFlight.get(key);
      // Separate cancellation lifetimes, including Strict Mode remounts.
      if (existing && existing.signal === options?.signal) return existing.promise as Promise<T>;
      const promise = Promise.resolve().then(loader);
      inFlight.set(key, { promise, signal: options?.signal });
      const clear = () => { if (inFlight.get(key)?.promise === promise) inFlight.delete(key); };
      promise.then(clear, clear);
      return promise;
    },
    invalidate(key) {
      if (key === undefined) inFlight.clear();
      else inFlight.delete(key);
    },
  };
}
