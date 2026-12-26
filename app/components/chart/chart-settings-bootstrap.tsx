"use client";

import { useEffect } from "react";
import type { ChartSettings } from "../../lib/storage/chart-settings-contract";
import { createSqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import {
  applyPersistedChartSettings,
  currentChartSettingsGeneration,
  markChartSettingsSelection,
} from "./chart-settings-sync";
import { COLOR_SCHEME_HINT_KEY } from "./color-scheme-hint";

let pending: {
  generation: number;
  request: Promise<ChartSettings | undefined>;
} | undefined;

export function syncPersistedChartSettings(): Promise<ChartSettings | undefined> {
  const generation = currentChartSettingsGeneration();
  if (pending) {
    if (pending.generation === generation) return pending.request;
    // A newer invalidation needs a fresh read. All waiting callers share it.
    return pending.request.then(() => syncPersistedChartSettings());
  }

  const request = createSqliteHttpClient().getSettings()
    .then(value => applyPersistedChartSettings(value, generation))
    .catch(() => undefined)
    .finally(() => { pending = undefined; });
  pending = { generation, request };
  return request;
}

/**
 * Pages without the full workspace bootstrap still need the SQLite chart
 * preference before a chart/replay is opened. The normal `/trades` workspace
 * is deliberately skipped because its existing bootstrap already carries the
 * same settings, avoiding a second request on that first-screen path.
 */
export function ChartSettingsBootstrap() {
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      // Storage is only an invalidation signal. Never trust newValue; SQLite
      // is authoritative and may already contain a newer write.
      if (event.key !== COLOR_SCHEME_HINT_KEY) return;
      markChartSettingsSelection();
      void syncPersistedChartSettings();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.pathname === "/trades" && url.searchParams.get("view") !== "simulation") return;
    void syncPersistedChartSettings();
  }, []);
  return null;
}
