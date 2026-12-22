"use client";

import { useEffect } from "react";
import type { ChartSettings } from "../../lib/storage/chart-settings-contract";
import { createSqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import {
  applyPersistedChartSettings,
  currentChartSettingsGeneration,
} from "./chart-settings-sync";

let pending: Promise<ChartSettings | undefined> | undefined;

export function syncPersistedChartSettings() {
  const readGeneration = currentChartSettingsGeneration();
  // Share an in-flight read across mounts. Later navigation may follow a settings change.
  return pending ??= createSqliteHttpClient().getSettings()
    .then(value => {
      return applyPersistedChartSettings(value, readGeneration);
    })
    .catch(() => undefined)
    .finally(() => { pending = undefined; });
}

/**
 * Pages without the full workspace bootstrap still need the SQLite chart
 * preference before a chart/replay is opened. The normal `/trades` workspace
 * is deliberately skipped because its existing bootstrap already carries the
 * same settings, avoiding a second request on that first-screen path.
 */
export function ChartSettingsBootstrap() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.pathname === "/trades" && url.searchParams.get("view") !== "simulation") return;
    void syncPersistedChartSettings();
  }, []);
  return null;
}
