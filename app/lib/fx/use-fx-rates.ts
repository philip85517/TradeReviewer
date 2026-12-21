"use client";

import { startTransition, useCallback, useEffect, useRef, useState } from "react";

import { latestLibraryFx, readLibraryFx, type LibraryFx } from "./persisted-state";
import { fxStatusForRates, type FxState } from "./room-contracts";

export type UseFxRatesOptions = {
  enabled?: boolean;
  shouldTransitionInitialGet?: () => boolean;
};

type Rates = {
  libraryFx: LibraryFx | null;
  apiSnapshot: LibraryFx["snapshot"];
  state: FxState | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
};

export type UseFxRatesResult = Rates & {
  acceptLibraryFx: (value: unknown) => void;
  refresh: () => Promise<void>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isFxState(value: unknown): value is FxState {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" &&
    value.baseCurrency === "CNY" &&
    value.source === "BOC" &&
    (value.publishedAt === null || typeof value.publishedAt === "string") &&
    (value.fetchedAt === null || typeof value.fetchedAt === "string") &&
    (value.lastAttemptDay === null || typeof value.lastAttemptDay === "string") &&
    (value.status === "complete" || value.status === "partial" || value.status === "missing") &&
    (value.error === null || typeof value.error === "string") &&
    isRecord(value.rates) &&
    isRecord(value.publishedAtByCurrency);
}

function sameFields(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>) {
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.hasOwn(b, key) && a[key] === b[key]);
}

function matchesApi(value: unknown, api: FxState) {
  return isFxState(value) && value.id === api.id && value.baseCurrency === api.baseCurrency &&
    value.source === api.source && value.status === api.status && value.fetchedAt === api.fetchedAt &&
    value.publishedAt === api.publishedAt && value.lastAttemptDay === api.lastAttemptDay &&
    value.error === api.error && sameFields(value.rates, api.rates) &&
    sameFields(value.publishedAtByCurrency, api.publishedAtByCurrency);
}

function mergeApi(current: LibraryFx | null, incoming: LibraryFx) {
  const previous = current?.snapshot;
  const next = incoming.snapshot;
  // latestLibraryFx keeps its first quote on ties. Prefer the API on a
  // conflict, but retain the library reference for equivalent quotes.
  if (current && previous && next && current.fetchedAt === incoming.fetchedAt &&
      (previous.id !== next.id || previous.asOf !== next.asOf || !sameFields(previous.rates, next.rates))) {
    return latestLibraryFx(incoming, current);
  }
  return latestLibraryFx(current, incoming);
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message : "汇率状态暂时不可用";
}

async function fetchFxState(method: "GET" | "POST", signal: AbortSignal): Promise<FxState> {
  const response = await fetch("/api/trading-room/fx", {
    method,
    cache: "no-store",
    signal,
    headers: { accept: "application/json" },
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("汇率状态暂时不可用");
  }
  if (!response.ok) {
    const message = isRecord(body) && isRecord(body.error) && typeof body.error.message === "string"
      ? body.error.message
      : "汇率状态暂时不可用";
    throw new Error(message);
  }
  if (!isFxState(body)) throw new Error("汇率状态格式无效");
  return body;
}

type SharedFxGet = {
  controller: AbortController;
  promise: Promise<FxState>;
  subscribers: number;
  settled: boolean;
};

let sharedFxGet: SharedFxGet | null = null;

function acquireSharedFxGet() {
  let entry = sharedFxGet;
  if (!entry) {
    const controller = new AbortController();
    const promise = fetchFxState("GET", controller.signal);
    entry = { controller, promise, subscribers: 0, settled: false };
    sharedFxGet = entry;
    void promise.then(
      () => {
        entry!.settled = true;
        if (sharedFxGet === entry) sharedFxGet = null;
      },
      () => {
        entry!.settled = true;
        if (sharedFxGet === entry) sharedFxGet = null;
      },
    );
  }
  entry.subscribers += 1;
  let released = false;
  return {
    promise: entry.promise,
    release: () => {
      if (released) return;
      released = true;
      entry!.subscribers -= 1;
      if (entry!.subscribers === 0 && !entry!.settled) {
        if (sharedFxGet === entry) sharedFxGet = null;
        entry!.controller.abort();
      }
    },
  };
}

function invalidateSharedFxGet() {
  const entry = sharedFxGet;
  sharedFxGet = null;
  if (entry && entry.subscribers === 0 && !entry.settled) entry.controller.abort();
}

export function useFxRates({ enabled = true, shouldTransitionInitialGet }: UseFxRatesOptions = {}): UseFxRatesResult {
  const [rates, setRates] = useState<Rates>({
    state: null, libraryFx: null, apiSnapshot: null, loading: enabled, refreshing: false, error: null,
  });
  // Only the first enabled mount already has its GET loading state. Enqueuing
  // a no-op here can replay a later directory transition and rebuild its rates.
  const initialLoading = useRef(enabled);
  // Capture the entry once. Later navigation must not restart the request.
  const initialGetPolicy = useRef(enabled ? shouldTransitionInitialGet : undefined);
  const requestRef = useRef<AbortController | null>(null);
  const getLeaseRef = useRef<(() => void) | null>(null);

  // Bootstrap provides an estimate for the live library only. The dashboard
  // and the data panel continue to receive just the API response.
  const acceptLibraryFx = useCallback((value: unknown) => {
    setRates(current => {
      if (current.apiSnapshot && current.apiSnapshot === current.libraryFx?.snapshot &&
          current.state && matchesApi(value, current.state)) return current;
      const incoming = value == null ? null : readLibraryFx(value);
      const libraryFx = incoming && latestLibraryFx(current.libraryFx, incoming);
      return libraryFx === current.libraryFx ? current : { ...current, libraryFx };
    });
  }, []);

  const request = useCallback(async (method: "GET" | "POST", controller: AbortController) => {
    const loading = method === "GET";
    const transition = loading && initialGetPolicy.current?.();
    initialGetPolicy.current = undefined;
    const publish = (update: (current: Rates) => Rates) => {
      if (transition) startTransition(() => setRates(update));
      else setRates(update);
    };
    if (!loading || !initialLoading.current) {
      setRates(current => current.loading === loading && current.refreshing === !loading && !current.error
        ? current : { ...current, loading, refreshing: !loading, error: null });
    }
    let releaseGet: (() => void) | undefined;
    try {
      const getLease = loading ? acquireSharedFxGet() : null;
      releaseGet = getLease?.release;
      if (releaseGet) getLeaseRef.current = releaseGet;
      const state = await (getLease ? getLease.promise : fetchFxState(method, controller.signal));
      if (requestRef.current !== controller) return;
      publish(current => {
        const saved = current.libraryFx;
        if (loading && saved?.snapshot && matchesApi(state, saved.quote)) {
          return { ...current, state, apiSnapshot: saved.snapshot, loading: false, refreshing: false, error: null };
        }
        const incoming = readLibraryFx(state);
        // A malformed response must not reach consumers that convert state directly.
        // For partial/missing, distinguish valid non-quotes from the parser's empty fallback.
        const valid = state.status === "complete"
          ? Boolean(incoming.snapshot)
          : fxStatusForRates(state.rates) === state.status && matchesApi(state, incoming.quote);
        if (!valid) {
          return { ...current, loading: false, refreshing: false, error: "汇率状态格式无效" };
        }
        return {
          state, apiSnapshot: incoming.snapshot, libraryFx: mergeApi(saved, incoming),
          loading: false, refreshing: false, error: null,
        };
      });
    } catch (caught) {
      if (requestRef.current !== controller) return;
      const error = errorMessage(caught);
      publish(current => ({ ...current, loading: false, refreshing: false, error }));
    } finally {
      releaseGet?.();
      if (getLeaseRef.current === releaseGet) getLeaseRef.current = null;
      if (requestRef.current === controller) requestRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    // Reserve the GET before queuing it so a manual POST can supersede it
    // even before the first fetch, including during StrictMode remounts.
    if (!requestRef.current) {
      const controller = new AbortController();
      requestRef.current = controller;
      queueMicrotask(() => {
        if (requestRef.current === controller) void request("GET", controller);
      });
    }
    return () => {
      initialLoading.current = false;
      requestRef.current?.abort();
      requestRef.current = null;
      getLeaseRef.current?.();
      getLeaseRef.current = null;
      setRates(current => current.loading || current.refreshing
        ? { ...current, loading: false, refreshing: false } : current);
    };
  }, [enabled, request]);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    requestRef.current?.abort();
    getLeaseRef.current?.();
    getLeaseRef.current = null;
    invalidateSharedFxGet();
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      await request("POST", controller);
    } finally {
      invalidateSharedFxGet();
    }
  }, [enabled, request]);

  return { ...rates, acceptLibraryFx, refresh };
}
