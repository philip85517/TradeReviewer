import type { Dispatch, SetStateAction } from "react";

import { isChartSettings, type ChartSettings } from "../../lib/storage/chart-settings-contract";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import { rememberColorScheme } from "./color-scheme-hint";

const CHART_SETTINGS_SAVE_ERROR = "图表设置未能保存到 SQLite，请稍后重试。";

let settingsGeneration = 0;
let pendingWrites = 0;
let latestWriteSequence = 0;
let localWriteFailed = false;
const persistedSettingsListeners = new Set<(settings: ChartSettings) => void>();

export function subscribeToPersistedChartSettings(
  listener: (settings: ChartSettings) => void,
) {
  persistedSettingsListeners.add(listener);
  return () => {
    persistedSettingsListeners.delete(listener);
  };
}

export function hasPendingChartSettingsWrite() {
  return pendingWrites > 0;
}

function notifyPersistedChartSettings(settings: ChartSettings) {
  for (const listener of persistedSettingsListeners) listener(settings);
}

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
  setChartSettingsError,
}: {
  next: ChartSettings;
  setSettings: (settings: ChartSettings) => void;
  storageClient: Pick<SqliteHttpClient, "putSettings">;
  setImportError: (message: string) => void;
  setChartSettingsError?: (message: string | null) => void;
}) {
  // Protect callers that provide a plain setter from an older authoritative
  // read completing after this local selection.
  localWriteFailed = false;
  const writeSequence = ++latestWriteSequence;
  markChartSettingsSelection();
  setSettings(next);
  pendingWrites += 1;
  void storageClient.putSettings(next).then(saved => {
    // The sequence, rather than the read generation, owns the write result.
    // A cross-tab invalidation may advance the read generation while this
    // latest PUT is in flight; its confirmed hint must still be published.
    if (writeSequence === latestWriteSequence && isChartSettings(saved)) {
      localWriteFailed = false;
      rememberColorScheme(saved);
      setChartSettingsError?.(null);
    }
  }).catch(() => {
    if (writeSequence === latestWriteSequence) {
      localWriteFailed = true;
      if (setChartSettingsError) setChartSettingsError(CHART_SETTINGS_SAVE_ERROR);
      else setImportError(CHART_SETTINGS_SAVE_ERROR);
    }
  }).finally(() => {
    pendingWrites = Math.max(0, pendingWrites - 1);
    // Invalidate any cross-tab read that raced this write. The local value is
    // already visible and must win until a later storage signal starts a new
    // authoritative read.
    if (writeSequence === latestWriteSequence) markChartSettingsSelection();
  });
}

export function shouldApplyPersistedChartSettings(readGeneration: number) {
  return readGeneration === settingsGeneration;
}

export function currentChartSettingsGeneration() {
  return settingsGeneration;
}

export function applyPersistedChartSettings(value: unknown, readGeneration: number) {
  if (!isChartSettings(value) || localWriteFailed || hasPendingChartSettingsWrite() || !shouldApplyPersistedChartSettings(readGeneration)) {
    return undefined;
  }
  rememberColorScheme(value);
  applyChartSettingsToDocument(value);
  notifyPersistedChartSettings(value);
  return value;
}
