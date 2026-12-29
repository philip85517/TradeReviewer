import { render, waitFor, cleanup, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { type ChartHandle, buildReplayChartMarkers, createChartObservationSlot, chartTickLabel, createExecutionMarkerPrimitive, ReplayChart } from "./replay-chart";
import { createRef, startTransition, Suspense, type ComponentProps } from "react";
import type { Time } from "lightweight-charts";
import * as capture from "./canonical-chart-capture";

const engine = vi.hoisted(() => ({ primitive: null as ReturnType<typeof createExecutionMarkerPrimitive> | null, primitiveMarkers: [] as Array<{ price: number; executionIds?: string[] }>, priceRange:{from:0,to:0}, data: [] as { time: number }[], visible: [] as number[], range: { from: 0, to: 0 }, rangeCalls: [] as Array<{ from: number; to: number }>, rangeDataCounts: [] as number[], rangeHandler: null as (() => void) | null, crosshairHandler: null as unknown, setDataCalls: 0, planLines: [] as {price:number; title:string}[], removedLines: 0, removedCharts: 0, detachedPrimitives: 0, markers: [] as unknown[], seriesOptions: [] as unknown[], clickHandler: null as ((param: { point?: {x:number;y:number}; hoveredInfo?: { objectId?: unknown } }) => void) | null }));
vi.mock("./drawing-canvas", () => ({ DrawingCanvas: () => null }));
vi.mock("lightweight-charts", () => ({
  TickMarkType: { Year: 0, Month: 1, DayOfMonth: 2, Time: 3, TimeWithSeconds: 4 },
  CandlestickSeries: "candle", HistogramSeries: "volume", ColorType: { Solid: "solid" }, CrosshairMode: { MagnetOHLC: 1 }, LineStyle: { Dashed: 1 },
  createSeriesMarkers: () => ({ setMarkers: (markers: unknown[]) => { engine.markers = markers; } }),
  defaultHorzScaleBehavior: () => class {},
  createChartEx: () => ({
    applyOptions: () => {}, remove: () => { engine.removedCharts += 1; }, subscribeCrosshairMove: (handler: unknown) => { engine.crosshairHandler = handler; }, unsubscribeCrosshairMove: () => { engine.crosshairHandler = null; }, subscribeClick: (handler: (param: { point?: {x:number;y:number}; hoveredInfo?: { objectId?: unknown } }) => void) => { engine.clickHandler = handler; }, unsubscribeClick: () => { engine.clickHandler = null; },
    timeScale: () => ({ subscribeVisibleLogicalRangeChange: (handler: () => void) => { engine.rangeHandler = handler; }, unsubscribeVisibleLogicalRangeChange: () => { engine.rangeHandler = null; }, fitContent: () => { engine.visible = engine.data.map(bar => bar.time); }, getVisibleLogicalRange: () => engine.range, getVisibleRange: () => { const from = engine.data[Math.max(0, Math.round(engine.range.from))]?.time; const to = engine.data[Math.min(engine.data.length - 1, Math.round(engine.range.to))]?.time; return from === undefined || to === undefined ? null : { from, to }; }, setVisibleLogicalRange: (range: { from: number; to: number }) => { engine.range = range; engine.rangeCalls.push(range); engine.rangeDataCounts.push(engine.data.length); } }),
    addSeries: (kind: string) => ({
      attachPrimitive: (primitive: ReturnType<typeof createExecutionMarkerPrimitive>) => {
        if (!("setMarkers" in primitive)) return;
        engine.primitive = primitive;
        // The chart clears the old scene before installing the next owned scene.
        for (const method of ["setMarkers", "setOwnedMarkers"] as const) {
          const install = primitive[method].bind(primitive);
          primitive[method] = (...args: Parameters<typeof primitive.setOwnedMarkers>) => {
            install(...args);
            engine.primitiveMarkers = [...args[0]];
          };
        }
        primitive.attached?.({ chart: { timeScale: () => ({ timeToCoordinate: () => 100, logicalToCoordinate: () => 100, width: () => 300 }) }, series: { priceToCoordinate: () => 100 }, requestUpdate: () => {} } as never);
      },
      detachPrimitive: () => { engine.detachedPrimitives += 1; },
      setData: (data: { time: number }[]) => { if (kind === "candle") { engine.data = data; engine.setDataCalls += 1; } },
      applyOptions: (options: unknown) => { if (kind === "candle") engine.seriesOptions.push(options); }, priceToCoordinate: (p:number)=>p, coordinateToPrice:(p:number)=>p, priceScale: () => ({ applyOptions: () => {}, setVisibleRange:(r:{from:number;to:number})=>{engine.priceRange=r;} }), createPriceLine: (line: {price:number; title:string}) => { engine.planLines.push(line); return { applyOptions: () => {} }; }, removePriceLine: () => { engine.removedLines++; },
    }),
  }),
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); engine.data = []; engine.visible = []; engine.range = { from: 0, to: 0 }; engine.rangeCalls = []; engine.rangeDataCounts = []; engine.rangeHandler = null; engine.crosshairHandler = null; engine.setDataCalls = 0; engine.markers = []; engine.primitive = null; engine.primitiveMarkers = []; engine.seriesOptions = []; engine.clickHandler = null; engine.removedCharts = 0; engine.detachedPrimitives = 0; });

it("keeps axis ticks short while preserving Beijing dates across midnight", () => {
  const time = "2025-12-31T20:30:45Z";
  expect(chartTickLabel(time, "year")).toBe("2026");
  expect(chartTickLabel(time, "date")).toBe("01-01");
  expect(chartTickLabel(time, "time")).toBe("04:30");
  expect(chartTickLabel(time, "seconds")).toBe("04:30:45");
  expect(chartTickLabel({ year: 2026, month: 9, day: 12 }, "date")).toBe("09-12");
});

it("invalidates chart preparation for visible input mutations and preserves the current rows", () => {
  const slot = createChartObservationSlot();
  const bars = [
    { time: "2025-01-03T00:00:00Z", tradingDates: ["2025-01-03"], open: 1, high: 2, low: 1, close: 2, volume: 10 },
    { time: "2025-01-02T00:00:00Z", tradingDates: ["2025-01-02"], open: 1, high: 2, low: 1, close: 2, volume: 10 },
  ];
  const executions: ComponentProps<typeof ReplayChart>["executions"] = [{ id: "fill", source: { platform: "fixture", row: 1, timePrecision: "date-only", sourceTimestampText: "2025-01-02" }, accountId: "a", accountLabel: "A", instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" }, side: "buy", executedAt: "2025-01-03T00:00:00Z", quantity: "1", price: "1", fee: "0" }];
  const first = slot.observe(bars, executions);
  expect(first.observation.mapped()).toEqual([{ executionId: "fill", candleTime: bars[1].time }]);
  expect(first.observation.valid()[0]).toBe(bars[1]);
  expect(slot.observe(bars, executions)).toBe(first);
  executions[0].source.sourceTimestampText = "2025-01-03";
  const changed = slot.observe(bars, executions);
  expect(changed.observation.mapped()).toEqual([{ executionId: "fill", candleTime: bars[0].time }]);
  bars[0].tradingDates.length = 0;
  expect(slot.observe(bars, executions).observation.mapped()).toEqual([]);
  const empty = slot.observe([], []);
  expect(empty.timeline).toEqual([]);
  expect(slot.observe(bars, executions).observation.valid()[0]).toBe(bars[1]);
  const replacement = { ...bars[1], tradingDates: [...bars[1].tradingDates] };
  bars[1] = replacement;
  expect(slot.observe(bars, executions).observation.valid()[0]).toBe(replacement);
});

it("cancels a late SDK import when the chart unmounts", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const props: ComponentProps<typeof ReplayChart> = {
    candles: [{ time: "2025-01-02T10:00:00Z", open: 1, high: 3, low: 1, close: 2, volume: 10 }],
    executions: [], cursor: "2025-01-03T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor",
    episodeId: "late-import", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD",
    onSelectDrawing: () => {}, onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
  };
  render(<ReplayChart {...props} />);
  cleanup();
  await act(async () => { await Promise.resolve(); });
  expect(engine.primitive).toBeNull();
  expect(engine.removedCharts).toBe(0);
});

it("detaches SDK subscriptions and primitives on chart unmount", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const props: ComponentProps<typeof ReplayChart> = {
    candles: [{ time: "2025-01-02T10:00:00Z", open: 1, high: 3, low: 1, close: 2, volume: 10 }],
    executions: [], cursor: "2025-01-03T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor",
    episodeId: "unmount", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD",
    onSelectDrawing: () => {}, onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
  };
  render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.primitive).not.toBeNull());
  cleanup();
  expect(engine.removedCharts).toBe(1);
  expect(engine.detachedPrimitives).toBe(1);
  expect(engine.clickHandler).toBeNull();
  expect(engine.rangeHandler).toBeNull();
  expect(engine.crosshairHandler).toBeNull();
});

it("updates marker data after a same-array execution mutation", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const executions: ComponentProps<typeof ReplayChart>["executions"] = [{ id: "fill", source: { platform: "fixture", row: 1 }, accountId: "a", accountLabel: "A", instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" }, side: "buy", executedAt: "2025-01-02T10:05:00Z", quantity: "1", price: "1", fee: "0" }];
  const props: ComponentProps<typeof ReplayChart> = { candles: [{ time: "2025-01-02T10:00:00Z", open: 1, high: 3, low: 1, close: 2, volume: 10 }], executions, cursor: "2025-01-03T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor", episodeId: "mutable", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {}, settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" } };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.primitiveMarkers[0]?.price).toBe(1));
  executions[0].side = "sell";
  rerender(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.primitiveMarkers[0]?.price).toBe(3));
});

it("uses red-up and green-down colors for the red-green scheme", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const props: ComponentProps<typeof ReplayChart> = {
    candles: [{ time: "2025-01-02T10:00:00Z", open: 1, high: 3, low: 1, close: 2, volume: 10 }],
    executions: [], cursor: "2025-01-03T00:00:00Z", averageCost: 0, drawings: [],
    activeTool: "cursor", episodeId: "red-green", selectedDrawingId: null,
    plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "red-green" },
  };
  render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.seriesOptions).toContainEqual(expect.objectContaining({
    upColor: "#ef5350",
    downColor: "#26a69a",
    wickUpColor: "#ef5350",
    wickDownColor: "#26a69a",
  })));
});

it("only builds finite markers that point at valid chart candles", () => {
  const candle = (time: string) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });
  const execution = {
    id: "fill-1",
    source: { platform: "futu", row: 1, displayTimePolicy: "execution-time" as const },
    accountId: "account",
    accountLabel: "富途",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const,
    executedAt: "2025-01-02T14:30:00.000Z",
    quantity: "1",
    price: "1",
    fee: "0",
  };

  expect(buildReplayChartMarkers(
    [candle("2025-01-02T00:00:00.000Z"), candle("not-a-date")],
    [execution],
  )).toEqual([
    expect.objectContaining({ time: 1735776000 }),
  ]);
});

it("renders a filled diamond and real action text for each execution", () => {
  const candle = { time: "2025-01-02T10:00:00.000Z", open: 1, high: 2, low: 1, close: 2, volume: 10 };
  const execution = (id: string, side: "buy" | "sell", positionEffect?: "open-long" | "close-long", quantity = "1") => ({
    id,
    source: { platform: "futu", row: 1, displayTimePolicy: "execution-time" as const },
    accountId: "account",
    accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side,
    executedAt: "2025-01-02T10:05:00.000Z",
    quantity,
    price: "1",
    fee: "0",
    ...(positionEffect ? { source: { platform: "futu", row: 1, displayTimePolicy: "execution-time" as const, positionEffect } } : {}),
  });
  const markers = buildReplayChartMarkers(
    [candle],
    [execution("buy-1", "buy", "open-long"), execution("buy-2", "buy", "open-long"), execution("sell", "sell", "close-long", "2")],
  );
  expect(markers).toEqual([
    expect.objectContaining({ shape: "diamond", text: "买入", actionLabel: "买入", price: 1, fillCount: 1, executionIds: ["buy-1"] }),
    expect.objectContaining({ shape: "diamond", text: "加仓", actionLabel: "加仓", price: 1, fillCount: 1, executionIds: ["buy-2"] }),
    expect.objectContaining({ shape: "diamond", text: "清仓", actionLabel: "清仓", price: 2, fillCount: 1, executionIds: ["sell"] }),
  ]);
});

it("does not call an exit a liquidation when an earlier fill leaves inventory unknown", () => {
  const candle = (time: string) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });
  const execution = (id: string, executedAt: string, quantity: string, positionEffect: "open-long" | "close-long") => ({
    id,
    source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const, positionEffect },
    accountId: "account",
    accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: positionEffect === "close-long" ? "sell" as const : "buy" as const,
    executedAt,
    quantity,
    price: "1",
    fee: "0",
  });
  const markers = buildReplayChartMarkers(
    [candle("2025-01-01T10:00:00Z"), candle("2025-01-02T10:00:00Z"), candle("2025-01-03T10:00:00Z")],
    [
      execution("known-open", "2025-01-01T10:05:00Z", "10", "open-long"),
      execution("unknown-open", "2025-01-02T10:05:00Z", "not-recorded", "open-long"),
      execution("known-close", "2025-01-03T10:05:00Z", "10", "close-long"),
    ],
  );
  expect(markers.at(-1)).toEqual(expect.objectContaining({ actionLabel: "减仓", text: "减仓" }));
  expect(markers.at(-1)?.text).not.toContain("清仓");
});

it("keeps same-candle fills in authoritative execution order with one selectable marker per fill", () => {
  const candle = { time: "2025-01-02T10:00:00.000Z", open: 1, high: 2, low: 1, close: 2, volume: 10 };
  const execution = (
    id: string,
    side: "buy" | "sell",
    executedAt: string,
    quantity: string,
    positionEffect: "open-long" | "close-long",
  ) => ({
    id,
    source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const, positionEffect },
    accountId: "account",
    accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side,
    executedAt,
    quantity,
    price: "1",
    fee: "0",
  });

  const markers = buildReplayChartMarkers([candle], [
    execution("buy", "buy", "2025-01-02T10:01:00.000Z", "1000", "open-long"),
    execution("partial", "sell", "2025-01-02T10:02:00.000Z", "600", "close-long"),
    execution("final", "sell", "2025-01-02T10:03:00.000Z", "400", "close-long"),
  ]);

  expect(markers.filter((marker) => marker.executionIds)).toEqual([
    expect.objectContaining({ executionIds: ["buy"], actionLabel: "买入", text: "买入" }),
    expect.objectContaining({ executionIds: ["partial"], actionLabel: "减仓", text: "减仓" }),
    expect.objectContaining({ executionIds: ["final"], actionLabel: "清仓", text: "清仓" }),
  ]);
  expect(markers.filter((marker) => marker.executionIds).map((marker) => marker.offsetX)).toEqual([-18, 0, 18]);
  expect(markers.filter((marker) => marker.executionIds).map((marker) => marker.offsetY)).toEqual([0, 0, -22]);
});

it("clears the marker painter on empty markers and detach across reattachment", () => {
  const makePainter = capture.createExecutionMarkerPainter;
  const painter = makePainter();
  const clear = vi.spyOn(painter, "clear");
  const factory = vi.spyOn(capture, "createExecutionMarkerPainter").mockReturnValue(painter);
  try {
    const primitive = createExecutionMarkerPrimitive(() => [{ time: 1 as Time, open: 1, high: 2, low: 1, close: 2, volume: 10 }]);
    const chart = { timeScale: () => ({ width: () => 300, timeToCoordinate: () => 100, logicalToCoordinate: () => 100 }) };
    const series = { priceToCoordinate: () => 200, priceScale: () => ({ width: () => 0 }) };
    const attached = { chart, series, requestUpdate: vi.fn() } as never;
    const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), fillText: vi.fn(), measureText: vi.fn(() => ({ width: 24 })) };
    const target = { useMediaCoordinateSpace: (callback: (scope: unknown) => void) => callback({ context, mediaSize: { width: 300, height: 300 } }) };
    const draw = () => primitive.paneViews!()[0].renderer()!.draw(target as never);
    const marker = { time: 1 as Time, price: 10, position: "aboveBar" as const, color: "#fff", shape: "diamond" as const, actionLabel: "买入", text: "买入", executionIds: ["fill"] };
    primitive.attached?.(attached);
    primitive.setMarkers([marker]);
    draw();
    expect(context.fill).toHaveBeenCalledTimes(1);
    expect(primitive.executionIdsAt(100, 190)).toEqual(["fill"]);
    primitive.setMarkers([]);
    expect(clear).toHaveBeenCalledTimes(1);
    draw();
    expect(context.fill).toHaveBeenCalledTimes(1);
    expect(primitive.executionIdsAt(100, 190)).toEqual([]);
    primitive.setMarkers([marker]);
    draw();
    expect(context.fill).toHaveBeenCalledTimes(2);
    expect(primitive.executionIdsAt(100, 190)).toEqual(["fill"]);
    primitive.detached?.();
    expect(clear).toHaveBeenCalledTimes(2);
    draw();
    expect(context.fill).toHaveBeenCalledTimes(2);
    expect(primitive.executionIdsAt(100, 190)).toEqual([]);
    primitive.attached?.(attached);
    draw();
    expect(context.fill).toHaveBeenCalledTimes(3);
    expect(primitive.executionIdsAt(100, 190)).toEqual(["fill"]);
  } finally {
    factory.mockRestore();
    clear.mockRestore();
  }
});

it("owns internal markers while ordinary markers remain mutable", () => {
  const primitive = createExecutionMarkerPrimitive(() => [{ time: 1 as Time, open: 1, high: 2, low: 1, close: 2, volume: 10 }]);
  const chart = { timeScale: () => ({ width: () => 300, timeToCoordinate: () => 100, logicalToCoordinate: () => 100 }) };
  const series = { priceToCoordinate: (price: number) => price, priceScale: () => ({ width: () => 0 }) };
  primitive.attached?.({ chart, series, requestUpdate: vi.fn() } as never);
  const marker = { time: 1 as Time, price: 100, position: "aboveBar" as const, color: "#fff", shape: "diamond" as const, actionLabel: "买入", text: "买入", executionIds: ["original"] };
  const owned = primitive as typeof primitive & { setOwnedMarkers: (markers: typeof marker[]) => void };
  expect(typeof owned.setOwnedMarkers).toBe("function");
  owned.setOwnedMarkers([marker]);
  marker.executionIds[0] = "mutated";
  marker.price = 150;
  expect(primitive.executionIdsAt(100, 90)).toEqual(["original"]);
  primitive.setMarkers([marker]);
  expect(primitive.executionIdsAt(100, 140)).toEqual(["mutated"]);
  primitive.setMarkers([]);
  expect(primitive.executionIdsAt(100, 140)).toEqual([]);
  primitive.detached?.();
});

it("offers marker prices to lightweight-charts autoscale", () => {
  const primitive = createExecutionMarkerPrimitive(() => [{ time: 1 as Time, open: 1, high: 2, low: 1, close: 2, volume: 10 }]);
  primitive.setMarkers([{
    time: 1 as Time,
    price: 61.5,
    position: "belowBar",
    color: "#26a69a",
    shape: "diamond",
    actionLabel: "买入",
    text: "买入",
  }]);

  expect(primitive.autoscaleInfo?.(0 as never, 2 as never)).toEqual(expect.objectContaining({
    priceRange: expect.objectContaining({ minValue: expect.any(Number), maxValue: expect.any(Number) }),
  }));
  const range = primitive.autoscaleInfo?.(0 as never, 2 as never)?.priceRange;
  expect(range?.minValue).toBeLessThan(61.5);
  expect(range?.maxValue).toBeGreaterThan(61.5);
});

it("hit-tests the clamped diamond position at the pane boundary", () => {
  const primitive = createExecutionMarkerPrimitive(() => [{ time: 1 as Time, open: 1, high: 2, low: 1, close: 2, volume: 10 }]);
  const chart = {
    timeScale: () => ({
      width: () => 110,
      timeToCoordinate: () => 100,
      logicalToCoordinate: () => 100,
    }),
  };
  const series = { priceToCoordinate: () => 200 };
  primitive.attached?.({ chart, series, requestUpdate: () => {} } as never);
  primitive.setMarkers([{
    time: 1 as Time,
    price: 61.5,
    position: "aboveBar",
    color: "#ef5350",
    shape: "diamond",
    actionLabel: "清仓",
    text: "清仓",
    executionIds: ["fill-final"],
    offsetX: 18,
  }]);

  expect(primitive.hitTest?.(104, 190)).toEqual(expect.objectContaining({ externalId: "fill-final" }));
  expect(primitive.hitTest?.(120, 190)).toBeNull();
  const overlapping = { time: 1 as Time, price: 61.5, position: "aboveBar" as const, color: "#ef5350", shape: "diamond" as const, actionLabel: "清仓", text: "清仓", offsetX: 18 };
  primitive.setMarkers([{ ...overlapping, executionIds: ["fill-first", "fill-shared"] }, { ...overlapping, executionIds: ["fill-second", "fill-shared"] }]);
  expect(primitive.executionIdsAt(104, 190)).toEqual(["fill-first", "fill-shared", "fill-second"]);
  expect(primitive.executionIdsAt(120, 190)).toEqual([]);
});

it("anchors a revealed execution in its actual whitespace time when the candle OHLC is still withheld", () => {
  const candle = (time: string, knowledgeAt: string) => ({ time, knowledgeAt, open: 55, high: 56, low: 54, close: 55, volume: 10 });
  const execution = {
    id: "aug-10-buy",
    source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const },
    accountId: "account", accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const, executedAt: "2026-08-10T14:30:00Z", quantity: "1", price: "61.5", fee: "0",
  };
  const markers = buildReplayChartMarkers(
    [
      candle("2026-08-06T00:00:00Z", "2026-08-07T00:00:00Z"),
      candle("2026-08-07T00:00:00Z", "2026-08-08T00:00:00Z"),
    ],
    [execution],
  );
  expect(markers).toEqual([
    expect.objectContaining({
      time: Date.parse(execution.executedAt) / 1000,
      price: 61.5,
      text: "买入",
      executionIds: ["aug-10-buy"],
    }),
  ]);
});

it("moves the replay view to a revealed whitespace execution without adding its withheld candle", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (time: string, knowledgeAt: string) => ({ time, knowledgeAt, open: 55, high: 56, low: 54, close: 55, volume: 10 });
  const candles = [
    candle("2026-08-06T00:00:00Z", "2026-08-07T00:00:00Z"),
    candle("2026-08-07T00:00:00Z", "2026-08-08T00:00:00Z"),
  ];
  const execution = {
    id: "aug-10-buy",
    source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const },
    accountId: "account", accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const, executedAt: "2026-08-10T14:30:00Z", quantity: "1", price: "61.5", fee: "0",
  };
  const props: ComponentProps<typeof ReplayChart> = {
    candles, executions: [], cursor: candles.at(-1)!.time, averageCost: 0, drawings: [], activeTool: "cursor",
    episodeId: "episode", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD",
    onSelectDrawing: () => {}, onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    viewportKey: "whitespace-replay-view",
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.data).toHaveLength(2));
  engine.range = { from: -0.5, to: 1.5 };
  const span = engine.range.to - engine.range.from;
  rerender(<ReplayChart {...props} executions={[execution]} revealRequest={{ id: 1, time: execution.executedAt }} />);
  await waitFor(() => expect(engine.range.to).toBeGreaterThan(1.5));
  expect(engine.range.to - engine.range.from).toBeCloseTo(span);
  expect(engine.data).toHaveLength(3);
});

it("follows a requested replay target once while preserving the current time span", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (time: string) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });
  const props: ComponentProps<typeof ReplayChart> = {
    candles: [candle("2026-01-01T00:00:00Z"), candle("2026-01-02T00:00:00Z")],
    executions: [], cursor: "2026-01-02T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor",
    episodeId: "episode", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD",
    onSelectDrawing: () => {}, onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    viewportKey: "same-replay-view",
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.data).toHaveLength(2));
  engine.range = { from: -0.5, to: 1.5 };
  const span = engine.range.to - engine.range.from;
  const beforeRequest = engine.rangeCalls.length;
  const candles = [...props.candles, candle("2026-01-03T00:00:00Z"), candle("2026-01-04T00:00:00Z")];
  rerender(<ReplayChart {...props} candles={candles} revealRequest={{ id: 1, time: "2026-01-04T00:00:00Z" }} />);
  await waitFor(() => expect(engine.range.to).toBeGreaterThanOrEqual(3));
  expect(engine.range.to - engine.range.from).toBeCloseTo(span);
  expect(engine.range.from).toBeLessThanOrEqual(3);
  expect(engine.range.to).toBeGreaterThanOrEqual(3);
  const afterRequest = engine.rangeCalls.length;

  // A data refresh with the same request must not move the user's view again.
  rerender(<ReplayChart {...props} candles={candles.map(item => ({ ...item }))} revealRequest={{ id: 1, time: "2026-01-04T00:00:00Z" }} />);
  expect(engine.rangeCalls.length).toBe(afterRequest);
  expect(engine.range.to - engine.range.from).toBeCloseTo(span);
  expect(afterRequest).toBeGreaterThan(beforeRequest);
});

it("advances through sequential replay cutoffs after each candle open without losing the viewport", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (day: number) => {
    const time = new Date(Date.UTC(2026, 0, day)).toISOString();
    return {
      time,
      knowledgeAt: time.replace("T00:00:00.000Z", "T16:00:00.000Z"),
      open: 1,
      high: 2,
      low: 1,
      close: 2,
      volume: 10,
    };
  };
  const initialCandles = [candle(1), candle(2)];
  const lastExecution = {
    id: "last-fill",
    source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const },
    accountId: "account",
    accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const,
    executedAt: "2026-01-03T12:00:00Z",
    quantity: "1",
    price: "1",
    fee: "0",
  };
  const props: ComponentProps<typeof ReplayChart> = {
    candles: initialCandles,
    executions: [],
    cursor: initialCandles.at(-1)!.knowledgeAt!,
    averageCost: 0,
    drawings: [],
    activeTool: "cursor",
    episodeId: "episode",
    selectedDrawingId: null,
    plannedRiskAmount: undefined,
    currency: "USD",
    onSelectDrawing: () => {},
    onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    viewportKey: "continuous-replay-view",
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.data).toHaveLength(2));
  engine.range = { from: -0.5, to: 1.5 };
  const span = engine.range.to - engine.range.from;

  for (let day = 3; day <= 15; day += 1) {
    const candles = Array.from({ length: day }, (_, index) => candle(index + 1));
    rerender(
      <ReplayChart
        {...props}
        candles={candles}
        executions={day >= 3 ? [lastExecution] : []}
        revealRequest={{ id: day - 2, time: candles.at(-1)!.knowledgeAt! }}
      />,
    );
    await waitFor(() => expect(engine.range.to).toBeGreaterThanOrEqual(day - 1));
    expect(engine.range.to - engine.range.from).toBeCloseTo(span);
  }
});

it("routes a click on a revealed execution marker to its source execution", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const execution = {
    id: "fill-1",
    source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const },
    accountId: "account", accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const, executedAt: "2026-01-01T00:30:00Z", quantity: "1", price: "1", fee: "0",
  };
  const onExecutionSelect = vi.fn();
  const candle = { time: "2026-01-01T00:00:00Z", open: 1, high: 2, low: 1, close: 2, volume: 10 };
  render(<ReplayChart
    candles={[candle]}
    executions={[execution]}
    cursor={candle.time}
    averageCost={0}
    drawings={[]}
    activeTool="cursor"
    episodeId="episode"
    selectedDrawingId={null}
    plannedRiskAmount={undefined}
    currency="USD"
    onSelectDrawing={() => {}}
    onCommand={() => {}}
    onExecutionSelect={onExecutionSelect}
    settings={{ version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" }}
  />);
  await waitFor(() => expect(engine.clickHandler).not.toBeNull());
  await waitFor(() => {
    engine.clickHandler?.({ hoveredInfo: { objectId: "fill-1" } });
    expect(onExecutionSelect).toHaveBeenCalledWith("fill-1");
  });
});

it("disambiguates dense fills without selecting on close or Escape", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const execution = {
    id: "fill-1",
    source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const },
    accountId: "account", accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const, executedAt: "2026-01-01T00:30:00Z", quantity: "1", price: "1", fee: "0",
  };
  const onExecutionSelect = vi.fn();
  const candle = { time: "2026-01-01T00:00:00Z", open: 1, high: 2, low: 1, close: 2, volume: 10 };
  const chart = (phaseKey: string) => <ReplayChart
    phaseKey={phaseKey}
    candles={[candle]}
    executions={[execution, { ...execution, id: "fill-2", side: "sell" }]}
    cursor={candle.time}
    averageCost={0}
    drawings={[]}
    activeTool="cursor"
    episodeId="episode"
    selectedDrawingId={null}
    plannedRiskAmount={undefined}
    currency="USD"
    onSelectDrawing={() => {}}
    onCommand={() => {}}
    onExecutionSelect={onExecutionSelect}
    settings={{ version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" }}
  />;
  const view = render(chart("holding"));
  await waitFor(() => expect(engine.clickHandler).not.toBeNull());
  await waitFor(() => { engine.clickHandler?.({ point: { x: 100, y: 100 } }); expect(view.getByRole("dialog", { name: "选择成交" })).toBeTruthy(); });
  expect(onExecutionSelect).not.toHaveBeenCalled();
  fireEvent.keyDown(view.getByRole("dialog"), { key: "Escape" });
  expect(view.queryByRole("dialog")).toBeNull();
  expect(onExecutionSelect).not.toHaveBeenCalled();
  await waitFor(() => { engine.clickHandler?.({ point: { x: 100, y: 100 } }); expect(view.getByRole("dialog")).toBeTruthy(); });
  fireEvent.click(view.getByRole("button", { name: /卖出/ }));
  expect(onExecutionSelect).toHaveBeenCalledExactlyOnceWith("fill-2");
  expect(view.queryByRole("dialog")).toBeNull();
  await waitFor(() => { engine.clickHandler?.({ point: { x: 100, y: 100 } }); expect(view.getByRole("dialog")).toBeTruthy(); });
  fireEvent.click(view.getByRole("button", { name: "关闭成交候选" }));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(onExecutionSelect).toHaveBeenCalledTimes(1);
  await waitFor(() => { engine.clickHandler?.({ point: { x: 100, y: 100 } }); expect(view.getByRole("dialog")).toBeTruthy(); });
  const previousRange = { ...engine.range };
  const previousData = [...engine.data];
  const rangeCalls = engine.rangeCalls.length;
  view.rerender(chart("post-review"));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(onExecutionSelect).toHaveBeenCalledTimes(1);
  expect(engine.range).toEqual(previousRange);
  expect(engine.rangeCalls).toHaveLength(rangeCalls);
  expect(engine.data).toEqual(previousData);
});

it("refits the rendered range after changing stock/period, but keeps zoom on ordinary rerenders", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (time: string) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });
  const props: ComponentProps<typeof ReplayChart> & { viewportKey: string } = {
    candles: [candle("2026-01-01T00:00:00Z")], executions: [], cursor: "2026-09-05T00:00:00Z", averageCost: 0,
    drawings: [], activeTool: "cursor", episodeId: "episode", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD",
    onSelectDrawing: () => {}, onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" }, viewportKey: "first-stock:1D",
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.visible).toEqual([1767225600]));
  const next = { ...props, viewportKey: "second-stock:1h", candles: [candle("2026-03-01T00:00:00Z"), candle("2026-03-02T00:00:00Z")] };
  rerender(<ReplayChart {...next} />);
  await waitFor(() => expect(engine.visible).toEqual([1772323200, 1772409600]));
  expect(engine.range.from).toBeLessThan(0);
  expect(engine.range.to).toBeGreaterThan(1);
  engine.visible = [1772409600]; // User zooms into the last bar.
  rerender(<ReplayChart {...next} averageCost={1} />);
  expect(engine.visible).toEqual([1772409600]);
});

it("preserves the visible dates when a refresh prepends history", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (time: string) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });
  const props: ComponentProps<typeof ReplayChart> = {
    candles: [
      candle("2026-01-02T00:00:00Z"),
      candle("2026-01-03T00:00:00Z"),
      candle("2026-01-04T00:00:00Z"),
    ],
    executions: [],
    cursor: "2026-01-05T00:00:00Z",
    averageCost: 0,
    drawings: [],
    activeTool: "cursor",
    episodeId: "episode",
    viewportKey: "same-view",
    selectedDrawingId: null,
    plannedRiskAmount: undefined,
    currency: "USD",
    onSelectDrawing: () => {},
    onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.data).toHaveLength(3));
  engine.range = { from: 1, to: 2 };
  const setDataCalls = engine.setDataCalls;
  rerender(<ReplayChart {...props} candles={[candle("2026-01-01T00:00:00Z"), ...props.candles]} />);
  await waitFor(() => expect(engine.range).toEqual({ from: 2, to: 3 }));
  expect(engine.setDataCalls).toBe(setDataCalls + 1);

  engine.range = { from: 2, to: 3 };
  rerender(<ReplayChart {...props} candles={[candle("2026-01-01T00:00:00Z"), ...props.candles, candle("2026-01-05T00:00:00Z")]} />);
  await waitFor(() => expect(engine.range).toEqual({ from: 2, to: 3 }));
  expect(engine.setDataCalls).toBe(setDataCalls + 2);
});

it("preserves logical padding and fractional offsets when history is prepended", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (time: string) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });
  const initialCandles = [
    candle("2026-01-02T00:00:00Z"),
    candle("2026-01-03T00:00:00Z"),
    candle("2026-01-04T00:00:00Z"),
  ];
  const props: ComponentProps<typeof ReplayChart> = {
    candles: initialCandles,
    executions: [],
    cursor: "2026-01-05T00:00:00Z",
    averageCost: 0,
    drawings: [],
    activeTool: "cursor",
    episodeId: "episode",
    viewportKey: "same-view",
    selectedDrawingId: null,
    plannedRiskAmount: undefined,
    currency: "USD",
    onSelectDrawing: () => {},
    onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.data).toHaveLength(3));
  engine.range = { from: -2.25, to: 4.5 };
  const oldSpan = engine.range.to - engine.range.from;
  rerender(<ReplayChart {...props} candles={[candle("2026-01-01T00:00:00Z"), ...initialCandles]} />);
  await waitFor(() => expect(engine.range).toEqual({ from: -1.25, to: 5.5 }));
  expect(engine.range.to - engine.range.from).toBe(oldSpan);
});

it("keeps the logical span through replay rewind and forward reveal", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (day: number) => ({
    time: new Date(Date.UTC(2026, 0, day)).toISOString(),
    open: 1,
    high: 2,
    low: 1,
    close: 2,
    volume: 10,
  });
  const allCandles = Array.from({ length: 10 }, (_, index) => candle(index + 1));
  const props: ComponentProps<typeof ReplayChart> = {
    candles: allCandles,
    executions: [],
    cursor: allCandles.at(-1)!.time,
    averageCost: 0,
    drawings: [],
    activeTool: "cursor",
    episodeId: "episode",
    viewportKey: "replay-shrink-view",
    selectedDrawingId: null,
    plannedRiskAmount: undefined,
    currency: "USD",
    onSelectDrawing: () => {},
    onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.data).toHaveLength(allCandles.length));
  engine.range = { from: 6.25, to: 9.25 };
  const span = engine.range.to - engine.range.from;

  const earlyCandles = allCandles.slice(0, 4);
  rerender(<ReplayChart {...props} candles={earlyCandles} revealRequest={{ id: 1, time: earlyCandles.at(-1)!.time }} />);
  await waitFor(() => expect(engine.range.to - engine.range.from).toBeCloseTo(span));
  // Keep the fractional right anchor from the old viewport while the known
  // candle set shrinks; only the unavailable future bars are removed.
  expect(engine.range).toEqual({ from: 0.25, to: 3.25 });

  rerender(<ReplayChart {...props} candles={allCandles} revealRequest={{ id: 2, time: allCandles.at(-1)!.time }} />);
  await waitFor(() => expect(engine.range.to).toBeGreaterThanOrEqual(9));
  expect(engine.range.to - engine.range.from).toBeCloseTo(span);
  expect(engine.range).toEqual({ from: 6, to: 9 });
});

it("retries an unresolved location after daily data arrives, then keeps it one-shot", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (time: string, tradingDates?: string[]) => ({ time, ...(tradingDates ? { tradingDates } : {}), open: 1, high: 2, low: 1, close: 2, volume: 10 });
  const execution = {
    id: "date-only-fill",
    source: { platform: "fixture", row: 1, timePrecision: "date-only" as const, tradingDate: "2025-01-02" },
    accountId: "account",
    accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const,
    executedAt: "2025-01-02",
    quantity: "1",
    price: "1",
    fee: "0",
  };
  const request = { requestId: "locate-1", instrumentId: "US:TEST", episodeId: "episode", executionId: execution.id };
  const onLocateResult = vi.fn();
  const onLocateTimeframeChange = vi.fn();
  const baseProps: ComponentProps<typeof ReplayChart> = {
    candles: [candle("2025-01-02T14:30:00Z"), candle("2025-01-02T15:30:00Z")],
    executions: [execution],
    cursor: "2025-01-02T16:00:00Z",
    averageCost: 0,
    drawings: [],
    activeTool: "cursor",
    episodeId: "episode",
    timeframe: "1h",
    viewportKey: "US:TEST:episode:1h",
    locateRequest: request,
    onLocateResult,
    onLocateTimeframeChange,
    selectedDrawingId: null,
    plannedRiskAmount: undefined,
    currency: "USD",
    onSelectDrawing: () => {},
    onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
  };
  const { rerender } = render(<ReplayChart {...baseProps} />);
  await waitFor(() => expect(onLocateResult).toHaveBeenCalledWith(expect.objectContaining({ requestId: request.requestId, status: "needs-daily", timeframe: "1h" })));
  expect(onLocateTimeframeChange).toHaveBeenCalledTimes(1);

  const dailyTime = "2025-01-02T00:00:00.000Z";
  rerender(<ReplayChart {...baseProps} timeframe="1D" viewportKey="US:TEST:episode:1D" candles={[candle(dailyTime, ["2025-01-02"])]} />);
  await waitFor(() => expect(onLocateResult).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: request.requestId, status: "located", timeframe: "1D", candleTime: dailyTime })));
  expect(onLocateResult).toHaveBeenCalledTimes(2);

  engine.range = { from: 0, to: 0 };
  rerender(<ReplayChart {...baseProps} timeframe="1D" viewportKey="US:TEST:episode:1D" candles={[candle(dailyTime, ["2025-01-02"])]} averageCost={1} />);
  expect(engine.range).toEqual({ from: 0, to: 0 });
  expect(onLocateResult).toHaveBeenCalledTimes(2);
});

it("retries hidden execution location when its source date changes in place", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const execution: ComponentProps<typeof ReplayChart>["executions"][number] = {
    id: "hidden-fill", source: { platform: "fixture", row: 1, timePrecision: "date-only", sourceTimestampText: "2025-01-03" },
    accountId: "a", accountLabel: "A", instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy", executedAt: "2025-01-03", quantity: "1", price: "1", fee: "0",
  };
  const onLocateResult = vi.fn();
  const props: ComponentProps<typeof ReplayChart> = {
    candles: [{ time: "2025-01-02T00:00:00Z", tradingDates: ["2025-01-02"], open: 1, high: 2, low: 1, close: 2, volume: 10 }],
    executions: [execution], cursor: "2025-01-04T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor", episodeId: "episode", timeframe: "1D",
    locateRequest: { requestId: "hidden", instrumentId: "US:TEST", episodeId: "episode", executionId: "hidden-fill" }, onLocateResult,
    selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: false, showAverageCost: true, colorScheme: "teal-red" },
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(onLocateResult).toHaveBeenLastCalledWith(expect.objectContaining({ status: "missing" })));
  execution.source.sourceTimestampText = "2025-01-02";
  rerender(<ReplayChart {...props} />);
  await waitFor(() => expect(onLocateResult).toHaveBeenLastCalledWith(expect.objectContaining({ status: "located", candleTime: "2025-01-02T00:00:00Z" })));
  expect(engine.primitiveMarkers).toEqual([]);
});

it("does not reload or move the chart for equal candle values in new arrays", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = (time: string) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });
  const props: ComponentProps<typeof ReplayChart> = {
    candles: [candle("2026-01-01T00:00:00Z"), candle("2026-01-02T00:00:00Z"), candle("2026-01-03T00:00:00Z")],
    executions: [{ id: "fill", source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" }, accountId: "account", accountLabel: "Account", instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" }, side: "buy", executedAt: "2026-01-02T01:00:00Z", quantity: "1", price: "1", fee: "0" }],
    cursor: "2026-01-04T00:00:00Z",
    averageCost: 0,
    drawings: [],
    activeTool: "cursor",
    episodeId: "episode",
    viewportKey: "same-view",
    selectedDrawingId: null,
    plannedRiskAmount: undefined,
    currency: "USD",
    onSelectDrawing: () => {},
    onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
  };
  const suspended = vi.fn();
  const pending = new Promise<never>(() => {});
  function Gate({ blocked }: { blocked: boolean }) {
    if (blocked) { suspended(); throw pending; }
    return null;
  }
  const scene = (input: typeof props, blocked = false) => (
    <Suspense fallback={null}>
      <ReplayChart {...input} />
      <Gate blocked={blocked} />
    </Suspense>
  );
  const { rerender } = render(scene(props));
  await waitFor(() => expect(engine.data).toHaveLength(3));
  engine.range = { from: 1, to: 2 };
  const setDataCalls = engine.setDataCalls;
  const markers = engine.primitiveMarkers;
  expect(markers).toHaveLength(1);
  await act(async () => {
    startTransition(() => rerender(scene({ ...props, episodeId: "cancelled", candles: [] }, true)));
  });
  expect(suspended).toHaveBeenCalled();
  rerender(scene({ ...props, averageCost: 2 }));
  expect(engine.primitiveMarkers).toEqual(markers);
  expect(engine.setDataCalls).toBe(setDataCalls);
  rerender(scene({ ...props, candles: props.candles.map(candle => ({ ...candle })), executions: props.executions.map(execution => ({ ...execution })) }));
  expect(engine.setDataCalls).toBe(setDataCalls);
  expect(engine.range).toEqual({ from: 1, to: 2 });
  expect(engine.primitiveMarkers).toEqual(markers);
});

it("adds optional plan price lines without refitting and removes replaced lines", async () => {
 vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
 const props: ComponentProps<typeof ReplayChart> = { candles:[{time:"2026-01-01T00:00:00Z",open:10,high:12,low:9,close:11,volume:1}], executions:[], cursor:"2026-01-01T00:00:00Z",averageCost:0,drawings:[],activeTool:"cursor",episodeId:"plan",plannedRiskAmount:undefined,selectedDrawingId:null,currency:"USD",onSelectDrawing:()=>{},onCommand:()=>{},settings:{version:1,showGrid:true,showVolume:true,showExecutions:true,showAverageCost:true,colorScheme:"blue-orange"},planPriceLines:[{id:"entry",price:10,title:"计划入场"}] };
 const {rerender}=render(<ReplayChart {...props}/>);
 await waitFor(()=>expect(engine.planLines).toContainEqual(expect.objectContaining({price:10,title:"计划入场"})));
 const count=engine.rangeCalls.length;
 rerender(<ReplayChart {...props} planPriceLines={[{id:"entry",price:11,title:"计划入场"}]}/>);
 await waitFor(()=>expect(engine.planLines).toContainEqual(expect.objectContaining({price:11,title:"计划入场"})));
 expect(engine.rangeCalls).toHaveLength(count);
 expect(engine.removedLines).toBeGreaterThan(0);
});

it("separates nearby plan price hit labels horizontally and restores them when apart", async () => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe() { this.callback(); }
    disconnect() {}
  });
  const clientHeight = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  const clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  const labelWidth = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this instanceof HTMLButtonElement && this.getAttribute("aria-label")?.includes("精确编辑") ? 120 : 0;
  });
  const props: ComponentProps<typeof ReplayChart> = {
    candles: [{ time: "2026-01-01T00:00:00Z", open: 56, high: 57, low: 55, close: 56, volume: 1 }],
    executions: [], cursor: "2026-01-01T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor",
    episodeId: "plan-label-spacing", plannedRiskAmount: undefined, selectedDrawingId: null, currency: "USD",
    onSelectDrawing: () => {}, onCommand: () => {}, settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "blue-orange" },
    hidePlanPriceAction: true,
    planLinesEditable: true,
    planPriceLines: [
      { id: "entry", price: 68, title: "计划入场" },
      { id: "stop", price: 69, title: "止损" },
      { id: "target", price: 70, title: "目标" },
    ],
  };
  const prices = [68, 69, 70];
  const readLabels = (values: number[]) => values.map((price) => {
    const button = document.querySelector<HTMLButtonElement>(`button[aria-label*="${price}，精确编辑"]`);
    if (!button) throw new Error(`missing plan label for ${price}`);
    expect(button).toBeVisible();
    return { left: button.style.left, top: button.style.top };
  });

  try {
    const { rerender } = render(<ReplayChart {...props} />);
    const crowded = await waitFor(() => {
      const labels = readLabels(prices);
      const left = labels.map(label => parseFloat(label.left)).sort((a, b) => a - b);
      expect(left[1] - left[0]).toBeGreaterThanOrEqual(124);
      expect(left[2] - left[1]).toBeGreaterThanOrEqual(124);
      return labels;
    });
    expect(crowded.map(label => label.top)).toEqual(prices.map(price => `${price - 18}px`));

    const separatedPrices = [30, 100, 170];
    rerender(<ReplayChart {...props} planPriceLines={[
      { id: "entry", price: separatedPrices[0], title: "计划入场" },
      { id: "stop", price: separatedPrices[1], title: "止损" },
      { id: "target", price: separatedPrices[2], title: "目标" },
    ]} />);
    await waitFor(() => {
      const labels = readLabels(separatedPrices);
      expect(labels.map(label => label.left)).toEqual(["8px", "8px", "8px"]);
      expect(labels.map(label => label.top)).toEqual(separatedPrices.map(price => `${price - 18}px`));
    });
  } finally {
    clientHeight.mockRestore();
    clientWidth.mockRestore();
    labelWidth.mockRestore();
  }
});

it('fits plan prices explicitly without changing time window or reading future candles', async () => {
 vi.stubGlobal('ResizeObserver', class {observe(){} disconnect(){}});
 const props: ComponentProps<typeof ReplayChart>={candles:[{time:'2026-01-01T00:00:00Z',open:56,high:57,low:55,close:56,volume:1},{time:'2026-02-01T00:00:00Z',open:900,high:999,low:800,close:900,volume:1}],executions:[],cursor:'2026-01-01T00:00:00Z',averageCost:0,drawings:[],activeTool:'cursor',episodeId:'fit-plan',plannedRiskAmount:undefined,selectedDrawingId:null,currency:'USD',onSelectDrawing:()=>{},onCommand:()=>{},settings:{version:1,showGrid:true,showVolume:true,showExecutions:true,showAverageCost:true,colorScheme:'blue-orange'},planPriceLines:[{id:'entry',price:68,title:'计划入场'}]};
 const handle = createRef<ChartHandle>();
 const onReady = (value: ChartHandle | null) => { handle.current = value; };
 const {getByRole,queryByRole,rerender}=render(<ReplayChart {...props} onReady={onReady} hidePlanPriceAction />);
 await waitFor(()=>expect(handle.current?.fitPlanPrices).toBeTypeOf('function'));
 const stableHandle = handle.current;
 const fit = () => {
   if (!stableHandle?.fitPlanPrices) throw new Error("Chart must expose fitPlanPrices when ready");
   stableHandle.fitPlanPrices();
 };
 expect(queryByRole('button',{name:'显示计划价格'})).toBeNull();
 const range={...engine.range}; act(fit);
 expect(engine.priceRange.to).toBeLessThan(100);expect(engine.priceRange.to).toBeGreaterThan(68);expect(engine.range).toEqual(range);
 rerender(<ReplayChart {...props} cursor='2026-02-01T00:00:00Z' onReady={onReady} hidePlanPriceAction />);
 expect(handle.current).toBe(stableHandle);
 act(fit);
 expect(engine.priceRange.to).toBeCloseTo(1093.4);
 rerender(<ReplayChart {...props} cursor='2026-02-01T00:00:00Z' planPriceLines={[{id:'entry',price:1200,title:'计划入场'}]} onReady={onReady} hidePlanPriceAction />);
 expect(handle.current).toBe(stableHandle);
 act(fit);
 expect(engine.priceRange.to).toBeCloseTo(1314.5);
 expect(engine.range).toEqual(range);
 rerender(<ReplayChart {...props}/>);
 const planPriceButton = await waitFor(()=>getByRole('button',{name:'显示计划价格'}));
 expect(planPriceButton).toHaveClass('recall-plan-price-action');
 expect(planPriceButton.style.left).toBe('76px');
 expect(planPriceButton.style.bottom).toBe('48px');
 const defaultRange={...engine.range};
 fireEvent.click(planPriceButton);
 expect(engine.priceRange.to).toBeLessThan(100);expect(engine.priceRange.to).toBeGreaterThan(68);expect(engine.range).toEqual(defaultRange);
 rerender(<ReplayChart {...props} planPriceLines={[]}/>);
 expect(queryByRole('button',{name:'显示计划价格'})).toBeNull();
});
it('drag shares plan callback, Escape cancels before release, and click/Enter remain editable', async()=>{
 vi.stubGlobal('ResizeObserver',class{constructor(private callback:()=>void){}observe(){this.callback();}disconnect(){}});
 vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(400);
 vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(800);
 vi.stubGlobal('PointerEvent',MouseEvent);
 const user = userEvent.setup();
 const change=vi.fn(),pause=vi.fn(),select=vi.fn();
 const props:ComponentProps<typeof ReplayChart>={candles:[{time:'2026-01-01T00:00:00Z',open:56,high:57,low:55,close:56,volume:1}],executions:[],cursor:'2026-01-01T00:00:00Z',averageCost:0,drawings:[],activeTool:'cursor',episodeId:'drag-plan',plannedRiskAmount:undefined,selectedDrawingId:null,currency:'USD',onSelectDrawing:()=>{},onCommand:()=>{},settings:{version:1,showGrid:true,showVolume:true,showExecutions:true,showAverageCost:true,colorScheme:'blue-orange'},planPriceLines:[{id:'entry',price:68,title:'计划入场'}],planLinesEditable:true,onPlanPriceChange:change,onPlanInteractionStart:pause,onPlanPriceSelect:select};
 const {getByRole}=render(<ReplayChart {...props}/>);
 const button=await waitFor(()=>getByRole('button',{name:'计划入场 68，精确编辑'}));
 fireEvent.pointerDown(button,{clientY:68});fireEvent.pointerMove(button,{clientY:72});
 expect(pause).toHaveBeenCalledOnce();expect(change).not.toHaveBeenCalled();
 expect(button).toHaveTextContent("72");
 fireEvent.keyDown(button,{key:'Escape'});fireEvent.pointerUp(button);
 expect(change).not.toHaveBeenCalled();
 expect(select).not.toHaveBeenCalled();
 expect(button).toHaveTextContent("68");
 fireEvent.click(button,{detail:1});expect(select).not.toHaveBeenCalled();
 button.focus(); await user.keyboard('{Enter}');expect(select).toHaveBeenCalledExactlyOnceWith('entry');
 await user.keyboard(' ');expect(select).toHaveBeenCalledTimes(2);
 fireEvent.pointerDown(button,{clientY:68});fireEvent.pointerUp(button);fireEvent.click(button,{detail:1});
 expect(select).toHaveBeenCalledTimes(3);
 fireEvent.pointerDown(button,{clientY:68});fireEvent.pointerMove(button,{clientY:72});
 fireEvent.pointerUp(button);expect(change).toHaveBeenCalledExactlyOnceWith('entry','72');
 vi.restoreAllMocks();
});

it("hit-tests the diamond shifted away from the price-label strip", () => {
  const primitive = createExecutionMarkerPrimitive(() => [{ time: 1 as Time, open: 1, high: 2, low: 1, close: 2, volume: 10 }]);
  primitive.attached?.({ chart: { timeScale: () => ({ width: () => 400, timeToCoordinate: () => 390 }) }, series: { priceToCoordinate: () => 200, priceScale: () => ({ width: () => 80 }) }, requestUpdate: () => {} } as never);
  primitive.setMarkers([{ time: 1 as Time, price: 10, position: "aboveBar", color: "#26a69a", shape: "diamond", actionLabel: "买入", text: "买入", executionIds: ["actual-fill"] }]);
  expect(primitive.executionIdsAt(314, 190)).toEqual(["actual-fill"]);
  expect(primitive.hitTest?.(314, 190)).toEqual(expect.objectContaining({ externalId: "actual-fill" }));
  expect(primitive.executionIdsAt(390, 190)).toEqual([]);
});


it.each(["belowBar", "aboveBar"] as const)("clears local candles and hit-tests the painted pair marker %s", position => {
  const buy = position === "belowBar";
  const direction = buy ? 1 : -1;
  // At x=390 the axis pushes the diamond to 314 and the 24px text to 280–304.
  const candles = Array.from({ length: 14 }, (_, i) => ({
    time: (i + 1) as Time, high: 205, low: 195,
  }));
  candles[0] = { time: 1 as Time, high: 350, low: 50 }; // outside the label span
  const primitive = createExecutionMarkerPrimitive(() => candles);
  const chart = { timeScale: () => ({
    width: () => 400, options: () => ({ barSpacing: 10 }),
    timeToCoordinate: (time: number) => 250 + time * 10,
    logicalToCoordinate: (i: number) => 260 + i * 10,
    coordinateToLogical: (x: number) => (x - 260) / 10,
  }) };
  const series = { priceToCoordinate: (price: number) => 400 - price, priceScale: () => ({ width: () => 80 }) };
  primitive.attached?.({ chart, series, requestUpdate: vi.fn() } as never);
  const text = buy ? "买入" : "卖出";
  const marker = { time: 14 as Time, price: buy ? 195 : 205, position, color: "red", shape: "diamond" as const, actionLabel: text, text, executionIds: ["fill"] };
  const stack: number[][] = [];
  let dash: number[] = [];
  const strokes: number[][] = [];
  const context = {
    save: () => stack.push(dash), restore: () => { dash = stack.pop()!; },
    setLineDash: (pattern: number[]) => { dash = pattern; },
    stroke: () => strokes.push(dash), fill: () => expect(dash).toEqual([]),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fillText: vi.fn(), measureText: () => ({ width: 24 }),
  };
  const target = { useMediaCoordinateSpace: (callback: (scope: unknown) => void) => callback({ context, mediaSize: { width: 400, height: 400 } }) };
  const draw = () => primitive.paneViews!()[0].renderer()!.draw(target as never);
  const originalY = 200 + direction * 15;
  const clearY = 200 + direction * 72;
  candles[3].low = 140;
  candles[3].high = 260;
  primitive.setOwnedMarkers([marker]);
  draw();
  expect(context.fillText).toHaveBeenLastCalledWith(text, 304, originalY);
  primitive.setOwnedMarkers([marker], true);
  draw();
  expect(context.fillText).toHaveBeenLastCalledWith(text, 304, clearY);
  // Leave 4px of daylight beyond the real wick before the dashed leader.
  expect(context.moveTo).toHaveBeenCalledWith(390, 200 + direction * 9);
  expect(strokes).toEqual([[], [4, 4]]);
  expect(context.lineTo).toHaveBeenCalledWith(390, clearY);
  expect(context.lineTo).toHaveBeenCalledWith(314, clearY);
  expect(primitive.hitTest?.(314, clearY)).toMatchObject({ externalId: "fill" });
  expect(primitive.executionIdsAt(314, clearY)).toEqual(["fill"]);
  expect(primitive.hitTest?.(314, originalY)).toBeNull();
  expect(primitive.executionIdsAt(314, originalY)).toEqual([]);
  // Only the old candle changes, all marker witnesses stay identical.
  candles[3].low = 195;
  candles[3].high = 205;
  draw();
  expect(context.fillText).toHaveBeenLastCalledWith(text, 304, originalY);
  expect(primitive.executionIdsAt(314, clearY)).toEqual([]);
  expect(primitive.executionIdsAt(314, originalY)).toEqual(["fill"]);
  expect(strokes.at(-1)).toEqual([]);
  primitive.setMarkers([]);
  expect(primitive.executionIdsAt(314, originalY)).toEqual([]);
});

it("reinstalls execution markers after price, volume and viewport data resets", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candle = { time: "2026-01-01T00:00:00Z", open: 10, high: 12, low: 9, close: 11, volume: 10 };
  const execution = { id: "fill-1", source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const }, accountId: "account", accountLabel: "Account", instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" }, side: "buy" as const, executedAt: "2026-01-01T00:30:00Z", quantity: "1", price: "10", fee: "0" };
  const sell = { ...execution, id: "fill-2", side: "sell" as const, source: { ...execution.source, row: 2 } };
  const onExecutionSelect = vi.fn();
  const props: ComponentProps<typeof ReplayChart> = { candles: [candle], executions: [execution, sell], onExecutionSelect, cursor: candle.time, averageCost: 0, drawings: [], activeTool: "cursor", episodeId: "episode", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {}, settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" }, viewportKey: "first" };
  const rendered = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.primitive?.autoscaleInfo?.(0 as never, 2 as never)?.priceRange).toEqual({ minValue: 8.76, maxValue: 12.24 }));
  const updated = { ...candle, low: 7, high: 14 };
  rendered.rerender(<ReplayChart {...props} candles={[updated]} />);
  await waitFor(() => expect(engine.primitive?.autoscaleInfo?.(0 as never, 2 as never)?.priceRange).toEqual({ minValue: 6.4399999999999995, maxValue: 14.56 }));
  expect(engine.primitiveMarkers).toEqual(expect.arrayContaining([expect.objectContaining({ price: 7, executionIds: ["fill-1"] }), expect.objectContaining({ price: 14, executionIds: ["fill-2"] })]));
  engine.clickHandler?.({ hoveredInfo: { objectId: "fill-1" } });
  engine.clickHandler?.({ hoveredInfo: { objectId: "fill-2" } });
  expect(onExecutionSelect.mock.calls).toEqual([["fill-1"], ["fill-2"]]);
  rendered.rerender(<ReplayChart {...props} candles={[{ ...updated, volume: 99 }]} />);
  await waitFor(() => expect(engine.primitive?.autoscaleInfo?.(0 as never, 2 as never)?.priceRange).toEqual({ minValue: 6.4399999999999995, maxValue: 14.56 }));
  rendered.rerender(<ReplayChart {...props} viewportKey="second" candles={[{ ...updated, volume: 99 }]} />);
  await waitFor(() => expect(engine.primitive?.autoscaleInfo?.(0 as never, 2 as never)?.priceRange).toEqual({ minValue: 6.4399999999999995, maxValue: 14.56 }));
});

it("resolves marker positions from the current timeline for autoscale", () => {
  const axis = [10, 20];
  const primitive = createExecutionMarkerPrimitive(() => axis.map((time) => ({ time: time as Time, open: 1, high: 1, low: 1, close: 1, volume: 1 })));
  const marker = (time: number, price: number) => ({ time: time as Time, price, position: "aboveBar" as const, color: "red", shape: "diamond" as const, actionLabel: "", text: "" });
  primitive.setMarkers([marker(10, 100), marker(20, 200)]);
  expect(primitive.autoscaleInfo?.(0 as never, 0 as never)?.priceRange).toEqual({ minValue: 99, maxValue: 101 });
  expect(primitive.autoscaleInfo?.(0 as never, 1 as never)?.priceRange).toEqual({ minValue: 92, maxValue: 208 });
  axis[1] = 30;
  expect(primitive.autoscaleInfo?.(0 as never, 0.5 as never)?.priceRange).toEqual({ minValue: 92, maxValue: 208 });
  axis.splice(0, 2, 3, 1, 2);
  primitive.setMarkers([marker(2, 100)]);
  expect(primitive.autoscaleInfo?.(0 as never, 3 as never)).toBeNull();
  axis.splice(0, 3, NaN, 10, Infinity, 10, 30);
  primitive.setMarkers([marker(10, 100), marker(20, 200)]);
  expect(primitive.autoscaleInfo?.(0 as never, 0 as never)?.priceRange).toEqual({ minValue: 99, maxValue: 101 });
  expect(primitive.autoscaleInfo?.(1.5 as never, 1.5 as never)?.priceRange).toEqual({ minValue: 198, maxValue: 202 });
});

it("deduplicates native coordinates only within a draw", () => {
  const primitive = createExecutionMarkerPrimitive(() => [1, 2].map(time => ({ time: time as Time, open: 1, high: 2, low: 1, close: 2, volume: 10 })));
  let coordinate = 100;
  const timeToCoordinate = vi.fn(() => coordinate);
  const priceToCoordinate = vi.fn((price: number) => price === 20 ? null : coordinate);
  const chart = { timeScale: () => ({ width: () => 300, timeToCoordinate, logicalToCoordinate: vi.fn(() => null) }) };
  const series = { priceToCoordinate, priceScale: () => ({ width: () => 0 }) };
  primitive.attached?.({ chart, series, requestUpdate: vi.fn() } as never);
  const markers = [10, 10, 20, 20].map(price => ({ time: 1 as Time, price, position: "aboveBar" as const, color: "#fff", shape: "diamond" as const, actionLabel: "x", text: "x" }));
  primitive.setMarkers(markers);
  const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), fillText: vi.fn(), measureText: vi.fn(() => ({ width: 10 })) };
  const target = { useMediaCoordinateSpace: (callback: (scope: unknown) => void) => callback({ context, mediaSize: { width: 300, height: 300 } }) };
  const draw = () => primitive.paneViews!()[0].renderer()!.draw(target as never);
  draw();
  expect(timeToCoordinate).toHaveBeenCalledTimes(1);
  expect(priceToCoordinate).toHaveBeenCalledTimes(2);
  expect(context.fill).toHaveBeenCalledTimes(2);
  coordinate = 150;
  markers[0].time = 2 as Time;
  draw();
  expect(timeToCoordinate).toHaveBeenCalledTimes(3);
  expect(priceToCoordinate).toHaveBeenCalledTimes(4);
  expect(context.moveTo).toHaveBeenCalledWith(150, 134);
  primitive.detached?.();
});

it("updates IPO markers without executions when visibility and event values change", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const event = { id: "ipo", accountId: "account", date: "2026-01-01", kind: "ipo" as const, quantity: "10", displayTimePolicy: "session-open" as const, description: "IPO", source: [] };
  const props: ComponentProps<typeof ReplayChart> = { candles: [{ time: "2026-01-01T00:00:00Z", open: 10, high: 12, low: 9, close: 11, volume: 10 }], executions: [], positionEvents: [event], cursor: "2026-01-01T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor", episodeId: "ipo", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {}, settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" } };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.primitiveMarkers).toEqual([expect.objectContaining({ text: "配售 10" })]));
  rerender(<ReplayChart {...props} settings={{ ...props.settings, showExecutions: false }} />);
  await waitFor(() => expect(engine.primitiveMarkers).toEqual([]));
  event.quantity = "20";
  rerender(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.primitiveMarkers).toEqual([expect.objectContaining({ text: "配售 20" })]));
  event.quantity = "30";
  rerender(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.primitiveMarkers).toEqual([expect.objectContaining({ text: "配售 30" })]));
});


it("does not fit before chart data when the first resize arrives early", async () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() { this.callback([], this as unknown as ResizeObserver); }
    disconnect() {}
  });
  try {
    const props: ComponentProps<typeof ReplayChart> = { candles: [{ time: "2026-01-01T00:00:00Z", open: 10, high: 12, low: 9, close: 11, volume: 10 }], executions: [], cursor: "2026-01-01T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor", episodeId: "early-resize", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {}, settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" } };
    render(<ReplayChart {...props} />);
    await waitFor(() => expect(engine.data).toHaveLength(1));
    await waitFor(() => expect(engine.rangeCalls).toContainEqual({ from: -3, to: 3 }));
    expect(engine.rangeDataCounts.every(count => count > 0)).toBe(true);
  } finally { width.mockRestore(); height.mockRestore(); }
});


it("keeps a user pan after early narrow-to-wide resize and delayed data", async () => {
  let widthValue = 300;
  let heightValue = 600;
  let resize: (() => void) | undefined;
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => widthValue);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => heightValue);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() {
      resize = () => this.callback([], this as unknown as ResizeObserver);
      resize();
      widthValue = 800;
      resize();
    }
    disconnect() {}
  });
  try {
    const props: ComponentProps<typeof ReplayChart> = { candles: [{ time: "2026-01-01T00:00:00Z", open: 10, high: 12, low: 9, close: 11, volume: 10 }], executions: [], cursor: "2026-01-01T00:00:00Z", averageCost: 0, drawings: [], activeTool: "cursor", episodeId: "early-narrow", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {}, settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" } };
    render(<ReplayChart {...props} />);
    await waitFor(() => expect(engine.range).toEqual({ from: -3, to: 3 }));
    act(() => { engine.rangeHandler?.(); });
    engine.range = { from: 30, to: 40 };
    const calls = engine.rangeCalls.length;
    heightValue = 650;
    act(() => { resize?.(); });
    expect(engine.range).toEqual({ from: 30, to: 40 });
    expect(engine.rangeCalls).toHaveLength(calls);
  } finally { width.mockRestore(); height.mockRestore(); }
});

it("keeps a focused initial range and user pan after narrow-to-wide setup", async () => {
  let widthValue = 300;
  let heightValue = 600;
  let resize: (() => void) | undefined;
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => widthValue);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => heightValue);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() {
      resize = () => this.callback([], this as unknown as ResizeObserver);
      resize();
      widthValue = 800;
      resize();
    }
    disconnect() {}
  });
  try {
    const date = (index: number) => new Date(Date.parse("2020-01-01T01:30:00Z") + index * 86400000).toISOString();
    const candles = Array.from({ length: 70 }, (_, index) => ({ time: date(index), open: 10, high: 12, low: 9, close: 11, volume: 10 }));
    const props: ComponentProps<typeof ReplayChart> = { candles, executions: [], cursor: date(69), averageCost: 0, drawings: [], activeTool: "cursor", episodeId: "focused-narrow", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {}, focusRange: { start: date(45), end: date(55) }, settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" } };
    render(<ReplayChart {...props} />);
    await waitFor(() => expect(engine.range).toEqual({ from: 42, to: 58 }));
    act(() => { engine.rangeHandler?.(); });
    engine.range = { from: 30, to: 40 };
    const calls = engine.rangeCalls.length;
    heightValue = 650;
    act(() => { resize?.(); });
    expect(engine.range).toEqual({ from: 30, to: 40 });
    expect(engine.rangeCalls).toHaveLength(calls);
  } finally { width.mockRestore(); height.mockRestore(); }
});

it("preserves a user pan when height alone becomes usable after a focused fit", async () => {
  let heightValue = 100;
  let resize: (() => void) | undefined;
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => heightValue);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() { resize = () => this.callback([], this as unknown as ResizeObserver); resize(); }
    disconnect() {}
  });
  try {
    const date = (index: number) => new Date(Date.parse("2020-01-01T01:30:00Z") + index * 86400000).toISOString();
    const candles = Array.from({ length: 70 }, (_, index) => ({ time: date(index), open: 10, high: 12, low: 9, close: 11, volume: 10 }));
    const props: ComponentProps<typeof ReplayChart> = { candles, executions: [], cursor: date(69), averageCost: 0, drawings: [], activeTool: "cursor", episodeId: "short-height", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD", onSelectDrawing: () => {}, onCommand: () => {}, focusRange: { start: date(45), end: date(55) }, settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" } };
    render(<ReplayChart {...props} />);
    await waitFor(() => expect(engine.range).toEqual({ from: 42, to: 58 }));
    act(() => { engine.rangeHandler?.(); });
    engine.range = { from: 20, to: 35 };
    heightValue = 620;
    act(() => { resize?.(); });
    expect(engine.range).toEqual({ from: 20, to: 35 });
  } finally { width.mockRestore(); height.mockRestore(); }
});
