/** MIGRATION-ONLY: load/save access the retired browser rollback copy. */
import { DEFAULT_CHART_SETTINGS as defaults, isChartSettings, type ChartSettings } from "./chart-settings-contract";

export type { ChartSettings } from "./chart-settings-contract";

const STORAGE_KEY = "trade-reviewer:chart-settings:v1";

export function loadChartSettings(): ChartSettings {
  if (typeof window === "undefined") return { ...defaults };
  const serialized = window.localStorage.getItem(STORAGE_KEY);
  if (!serialized) return { ...defaults };
  try {
    const parsed: unknown = JSON.parse(serialized);
    return isChartSettings(parsed) ? { ...parsed } : { ...defaults };
  } catch {
    return { ...defaults };
  }
}

export function saveChartSettings(settings: ChartSettings) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}
