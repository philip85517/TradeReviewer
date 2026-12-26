import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChartSettings } from "../../lib/storage/chart-settings-contract";
import {
  applyPersistedChartSettings,
  applyChartSettingsToDocument,
  currentChartSettingsGeneration,
  markChartSettingsSelection,
  persistChartSettings,
} from "./chart-settings-sync";

const teal: ChartSettings = {
  version: 1,
  showGrid: true,
  showVolume: true,
  showExecutions: true,
  showAverageCost: true,
  colorScheme: "teal-red",
};

const green: ChartSettings = { ...teal, colorScheme: "green-red" };

describe("chart settings synchronization", () => {
  const key = "tradereview:color-scheme";
  afterEach(() => {
    localStorage.removeItem(key);
    vi.restoreAllMocks();
  });

  it("only mirrors a confirmed scheme while allowing storage to be unavailable", () => {
    const generation = currentChartSettingsGeneration();
    applyPersistedChartSettings(teal, generation);
    expect(localStorage.getItem(key)).toBe("teal-red");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(applyPersistedChartSettings(green, generation)).toBe(green);
    expect(document.documentElement.dataset.colorScheme).toBe("green-red");
  });

  it("does not let a persisted read that started earlier replace a newer selection", () => {
    const readGeneration = currentChartSettingsGeneration();
    markChartSettingsSelection();
    applyChartSettingsToDocument(green);

    expect(applyPersistedChartSettings(teal, readGeneration)).toBeUndefined();
    expect(document.documentElement.dataset.colorScheme).toBe("green-red");
  });

  it("keeps invalid persisted values out of the document mirror", () => {
    const generation = currentChartSettingsGeneration();
    applyChartSettingsToDocument(green);

    expect(applyPersistedChartSettings({ colorScheme: "not-a-scheme" }, generation)).toBeUndefined();
    expect(document.documentElement.dataset.colorScheme).toBe("green-red");
  });

  it("uses the shared save failure message while preserving the selected value", async () => {
    const setSettings = vi.fn();
    const setImportError = vi.fn();
    const storageClient = { putSettings: vi.fn().mockRejectedValue(new Error("offline")) };

    persistChartSettings({ next: green, setSettings, storageClient, setImportError });
    await vi.waitFor(() => expect(setImportError).toHaveBeenCalledWith("图表设置未能保存到 SQLite，请稍后重试。"));

    expect(localStorage.getItem(key)).toBeNull();
    expect(setSettings).toHaveBeenCalledWith(green);
    expect(storageClient.putSettings).toHaveBeenCalledWith(green);
  });

  it("clears only the chart-settings error after the next confirmed save", async () => {
    const setSettings = vi.fn();
    const setImportError = vi.fn();
    const setChartSettingsError = vi.fn();
    const failedStorage = { putSettings: vi.fn().mockRejectedValue(new Error("offline")) };

    persistChartSettings({ next: green, setSettings, storageClient: failedStorage, setImportError, setChartSettingsError });
    await vi.waitFor(() => expect(setChartSettingsError).toHaveBeenCalledWith("图表设置未能保存到 SQLite，请稍后重试。"));

    const savedStorage = { putSettings: vi.fn().mockResolvedValue(teal) };
    persistChartSettings({ next: teal, setSettings, storageClient: savedStorage, setImportError, setChartSettingsError });
    await vi.waitFor(() => expect(setChartSettingsError).toHaveBeenLastCalledWith(null));

    expect(setImportError).not.toHaveBeenCalled();
  });
});
