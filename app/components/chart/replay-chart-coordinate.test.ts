import { expect, it } from "vitest";
import type { IChartApi } from "lightweight-charts";
import type { Candle } from "../../lib/market/types";
import { createReplayChartCoordinateAdapter } from "./replay-chart-coordinate";

it("projects daily drawings between actual weekly bars and measures blank space from the nearest edge", () => {
  const times = ["2022-05-02", "2022-05-06", "2022-05-13", "2022-05-20", "2022-05-27"];
  const scale = {
    timeToCoordinate: () => null,
    coordinateToTime: () => null,
    logicalToCoordinate: (index: number) => Number.isInteger(index) ? index * 10 : 0,
    coordinateToLogical: (x: number) => x / 10,
  };
  const adapter = createReplayChartCoordinateAdapter({
    chart: () => ({ timeScale: () => scale }) as unknown as IChartApi,
    series: () => null,
  }, times.map(time => ({ time })) as Candle[]);
  expect(adapter.timeToX("2022-05-23")).toBeCloseTo(30 + 30 / 7);
  expect(adapter.timeToX("2022-05-27")).toBe(40);
  expect(adapter.timeToX("2022-06-03")).toBe(50);
  expect(adapter.xToTime(50)).toBe("2022-06-03T00:00:00.000Z");
  expect(adapter.xToTime(20)).toBe("2022-05-13T00:00:00.000Z");
  expect(adapter.timeToX("bad")).toBeNull();
});
