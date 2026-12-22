import type { Dispatch, SetStateAction } from "react";

import { isChartSettings, type ChartSettings } from "../../lib/storage/chart-settings-contract";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";

const SETTINGS_SAVE_ERROR = "图表设置未能保存到 SQLite，请稍后重试。";

let settingsGeneration = 0;

/** Keep the document mirror in one place so charts and inline previews agree. */
export function applyChartSettingsToDocument(settings: ChartSettings) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.colorScheme = settings.colorScheme;
  }
}

/**
 * Invalidate older reads for a locally selected or bootstrapped value.
 * A read that started before this call must never replace the newer selection.
 * This function is deliberately side-effect free with respect to React state.
 */
export function markChartSettingsSelection() {
  settingsGeneration += 1;
}

export function createChartSettingsSetter(
  setSettingsState: Dispatch<SetStateAction<ChartSettings>>,
): Dispatch<SetStateAction<ChartSettings>> {
  return next => {
    markChartSettingsSelection();
    setSettingsState(next);
  };
}

export function persistChartSettings({
  next,
  setSettings,
  storageClient,
  setImportError,
}: {
  next: ChartSettings;
  setSettings: (settings: ChartSettings) => void;
  storageClient: Pick<SqliteHttpClient, "putSettings">;
  setImportError: (message: string) => void;
}) {
  setSettings(next);
  void storageClient.putSettings(next).catch(() => {
    setImportError(SETTINGS_SAVE_ERROR);
  });
}

export function shouldApplyPersistedChartSettings(readGeneration: number) {
  return readGeneration === settingsGeneration;
}

export function currentChartSettingsGeneration() {
  return settingsGeneration;
}

export function applyPersistedChartSettings(value: unknown, readGeneration: number) {
  if (!isChartSettings(value) || !shouldApplyPersistedChartSettings(readGeneration)) {
    return undefined;
  }
  applyChartSettingsToDocument(value);
  return value;
}
