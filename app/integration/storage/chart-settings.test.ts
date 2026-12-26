import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadChartSettings,
  saveChartSettings,
} from "../../lib/storage/chart-settings";
import { markChartSettingsSelection } from "../../components/chart/chart-settings-sync";
import { syncPersistedChartSettings } from "../../components/chart/chart-settings-bootstrap";

describe("chart settings storage", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.colorScheme;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the default version-1 chart settings when none are stored", () => {
    expect(loadChartSettings()).toEqual({
      version: 1,
      showGrid: true,
      showVolume: true,
      showExecutions: true,
      showAverageCost: true,
      colorScheme: "teal-red",
    });
  });

  it("round-trips valid persisted settings", () => {
    saveChartSettings({
      version: 1,
      showGrid: false,
      showVolume: false,
      showExecutions: true,
      showAverageCost: false,
      colorScheme: "blue-orange",
    });

    expect(loadChartSettings()).toMatchObject({
      showGrid: false,
      showVolume: false,
      showAverageCost: false,
      colorScheme: "blue-orange",
    });
  });

  it.each(["teal-red", "red-green"])("reads the v1 %s rollback copy without changing the current page", colorScheme => {
    const settings = { ...loadChartSettings(), colorScheme, showVolume: false };
    localStorage.setItem("trade-reviewer:chart-settings:v1", JSON.stringify(settings));
    expect(loadChartSettings()).toEqual(settings);
    expect(document.documentElement.dataset.colorScheme).toBeUndefined();
  });

  it("shares a fresh read when two invalidations arrive during an older read", async () => {
    const settings = loadChartSettings();
    const stale = Promise.withResolvers<Response>();
    const latest = { ...settings, colorScheme: "red-green" };
    const fetcher = vi.fn().mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(Response.json(latest));
    vi.stubGlobal("fetch", fetcher);

    const initial = syncPersistedChartSettings();
    markChartSettingsSelection();
    const second = syncPersistedChartSettings();
    markChartSettingsSelection();
    const third = syncPersistedChartSettings();
    stale.resolve(Response.json(settings));

    await expect(initial).resolves.toBeUndefined();
    await expect(Promise.all([second, third])).resolves.toEqual([latest, latest]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(document.documentElement.dataset.colorScheme).toBe("red-green");
  });

  it("loads SQLite settings once and applies the root scheme", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        version: 1,
        showGrid: true,
        showVolume: true,
        showExecutions: true,
        showAverageCost: true,
        colorScheme: "red-green",
      }),
    });
    vi.stubGlobal("fetch", fetcher);

    const first = syncPersistedChartSettings();
    const second = syncPersistedChartSettings();
    await expect(first).resolves.toMatchObject({ colorScheme: "red-green" });
    await expect(second).resolves.toMatchObject({ colorScheme: "red-green" });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(document.documentElement.dataset.colorScheme).toBe("red-green");
  });
});
