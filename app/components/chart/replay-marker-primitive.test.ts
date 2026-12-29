import { expect, it, vi } from "vitest";
import type { Time } from "lightweight-charts";
import { createExecutionMarkerPrimitive } from "./replay-marker-primitive";

function makeContext() {
  const roundRects: Array<[number, number, number, number, number]> = [];
  const stack: number[][] = [];
  let dash: number[] = [];
  const context = {
    roundRects,
    save: () => stack.push(dash),
    restore: () => { dash = stack.pop() ?? []; },
    setLineDash: (pattern: number[]) => { dash = pattern; },
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn(),
    measureText: () => ({ width: 96 }),
    roundRect: (...args: [number, number, number, number, number]) => roundRects.push(args),
  };
  return context;
}

function drawPrimitive(avoidRightAxisLabels: boolean) {
  const primitive = createExecutionMarkerPrimitive(
    () => [{ time: 1 as Time, open: 80, high: 84, low: 80, close: 82, volume: 10 }],
    true,
  );
  primitive.attached?.({
    chart: {
      timeScale: () => ({
        width: () => 400,
        timeToCoordinate: () => 390,
        logicalToCoordinate: () => 390,
      }),
    },
    series: {
      priceToCoordinate: () => 200,
      priceScale: () => ({ width: () => 80 }),
    },
    requestUpdate: vi.fn(),
  } as never);
  primitive.setOwnedMarkers([
    {
      time: 1 as Time,
      price: 82.68,
      position: "belowBar",
      color: "#26a69a",
      shape: "diamond",
      actionLabel: "买入",
      text: "",
      executionIds: ["fill"],
      side: "buy",
    },
  ], false, [{ executionId: "fill", label: "买入 15 · 82.68" }], avoidRightAxisLabels);
  const context = makeContext();
  primitive.paneViews!()[0].renderer()!.draw({
    useMediaCoordinateSpace: (callback: (scope: unknown) => void) =>
      callback({ context, mediaSize: { width: 400, height: 400 } }),
  } as never);
  return { primitive, context };
}

it("keeps a replay fill badge clear of the right-axis plan-label lane", () => {
  const noPlan = drawPrimitive(false);
  const withPlan = drawPrimitive(true);
  const noPlanBox = noPlan.context.roundRects.at(-1)!;
  const planBox = withPlan.context.roundRects.at(-1)!;

  expect(noPlanBox[0] + noPlanBox[2]).toBe(394);
  expect(planBox[0] + planBox[2]).toBe(314);
  expect(planBox[0] + planBox[2]).toBeLessThan(noPlanBox[0] + noPlanBox[2]);
  // The badge is moved only in paint space; the actual marker remains at its
  // original candle/price hit location.
  expect(withPlan.primitive.executionIdsAt(390, 210)).toEqual(["fill"]);
  expect(withPlan.primitive.executionIdsAt(planBox[0] + planBox[2] / 2, planBox[1] + 12)).toEqual(["fill"]);
});

it("resets right-axis avoidance when ordinary markers are installed", () => {
  const { primitive, context } = drawPrimitive(true);
  primitive.setMarkers([]);
  primitive.setOwnedMarkers([
    {
      time: 1 as Time,
      price: 82.68,
      position: "belowBar",
      color: "#26a69a",
      shape: "diamond",
      actionLabel: "买入",
      text: "",
      executionIds: ["fill"],
      side: "buy",
    },
  ], false, [{ executionId: "fill", label: "买入 15 · 82.68" }]);
  primitive.paneViews!()[0].renderer()!.draw({
    useMediaCoordinateSpace: (callback: (scope: unknown) => void) =>
      callback({ context, mediaSize: { width: 400, height: 400 } }),
  } as never);
  const box = context.roundRects.at(-1)!;
  expect(box[0] + box[2]).toBe(394);
});
