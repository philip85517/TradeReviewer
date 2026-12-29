import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  data: [] as { time: number }[],
  range: { from: 0, to: 0 },
  fitCalls: 0,
  controlY: 100,
  options: null as Record<string, unknown> | null,
  resizeCallbacks: [] as ResizeObserverCallback[],
  asyncRange: false,
  pendingRanges: [] as Array<{ from: number; to: number }>,
  rangeChangeHandlers: [] as Array<() => void>,
  crosshairHandler: null as ((param: { time?: number; hoveredObjectId?: unknown; seriesData: Map<unknown, unknown> }) => void) | null,
  candleSeriesKey: null as object | null,
  timeToCoordinateArgs: [] as unknown[],
  setDataRangeShift: null as { from: number; to: number } | null,
  applyOptionsRangeMutation: null as { from: number; to: number } | null,
  drawingCommit: vi.fn(),
  screenshotArgs: null as [boolean, boolean] | null,
  screenshotData: [] as { time: number }[][],
  overlayIds: [] as string[],
  removed:0,
  lifecycleCalls: [] as string[],
  deferredLifecycleFrames: [] as Array<() => void>,
  lifecycleErrors: [] as string[],
  rangeReadsAfterRemove: 0,
  autoScale:true,
  priceRanges:[] as {from:number;to:number}[],
  paintedTexts:[] as string[],
  pixelSizes:[] as number[][],
  expandedTextIds: [] as string[],
  capturedExpandedTextIds: undefined as string[] | undefined,
  plotBounds: undefined as { width: number; height: number } | undefined,
  timeScaleWidth: 0,
  paneHeight: 0,
  appliedSizes: [] as Array<{ width?: number; height?: number }>,
  coordinateVersions: [] as number[],
}));

vi.mock("./drawing-canvas", async () => {
  const React = await import("react");
  const DrawingCanvas = React.forwardRef((props, ref) => {
    engine.plotBounds = (props as { plotBounds?: { width: number; height: number } }).plotBounds;
    engine.coordinateVersions.push((props as { coordinateVersion?: number }).coordinateVersion ?? 0);
    React.useImperativeHandle(ref, () => ({
      captureOverlay: async () => {
        engine.overlayIds = ((props as { drawings?: Array<{ id: string }> }).drawings ?? []).map(
          (drawing) => drawing.id,
        );
        return { width: 800, height: 480 };
      },
      commitText: () => engine.drawingCommit(props),
      getExpandedTextIds: () => [...engine.expandedTextIds],
    }));
    return null;
  });
  DrawingCanvas.displayName = "DrawingCanvas";
  return { DrawingCanvas, paintDrawingScene: (_context:unknown, scene:{drawings:Array<{id:string;text?:string}>;expandedTextIds?: Set<string>}) => { engine.overlayIds=scene.drawings.map(d=>d.id); engine.paintedTexts=scene.drawings.map(d=>d.text??''); engine.capturedExpandedTextIds=scene.expandedTextIds ? [...scene.expandedTextIds] : undefined; } };
});

vi.mock("lightweight-charts", () => ({
  CandlestickSeries: "candle",
  HistogramSeries: "volume",
  ColorType: { Solid: "solid" },
  CrosshairMode: { MagnetOHLC: 1 },
  LineStyle: { Dashed: 1 },
  createSeriesMarkers: () => ({ setMarkers: () => {} }),
  defaultHorzScaleBehavior: () => class {},
  createChartEx: (_container: Element, _behavior: unknown, options: Record<string, unknown>) => {
    engine.options = options;
    const setAutoScale=(value:boolean)=>{if(!_container.closest('[data-recall-capture]'))engine.autoScale=value;};
    const scale = {
      subscribeVisibleLogicalRangeChange: (handler: () => void) => { engine.rangeChangeHandlers.push(handler); },
      fitContent: () => {
        engine.fitCalls += 1;
      },
      setVisibleLogicalRange: (range: { from: number; to: number }) => {
        if (engine.asyncRange) engine.pendingRanges.push({ ...range });
        else engine.range = { ...range };
      },
      getVisibleLogicalRange: () => {
        if (engine.removed > 0) engine.rangeReadsAfterRemove += 1;
        return { ...engine.range };
      },
      options: () => ({ barSpacing: 8, rightOffset: 4 }),
      applyOptions: () => {},
      timeToCoordinate: (time: unknown) => { engine.timeToCoordinateArgs.push(time); return null; },
      logicalToCoordinate: (logical: number) => logical * 10,
      coordinateToTime: () => null,
      coordinateToLogical: () => 0,
      width: () => engine.timeScaleWidth,
    };
    return {
      options: () => ({...options,timeScale:{...options.timeScale as object}}),
      applyOptions: (nextOptions: { width?: number; height?: number }) => {
        engine.appliedSizes.push({ width: nextOptions.width, height: nextOptions.height });
        if (engine.applyOptionsRangeMutation) engine.range = { ...engine.applyOptionsRangeMutation };
      },
      remove: () => {
        engine.lifecycleCalls.push("remove");
        engine.removed++;
        engine.deferredLifecycleFrames = [];
      },
      subscribeCrosshairMove: (handler: (param: { time?: number; hoveredObjectId?: unknown; seriesData: Map<unknown, unknown> }) => void) => { engine.crosshairHandler = handler; },
      timeScale: () => scale,
      panes: () => [{ getHeight: () => engine.paneHeight }],
      addSeries: (kind: string, seriesOptions:object) => {
        const series = {
        options:()=>seriesOptions,
        attachPrimitive: () => {},
        detachPrimitive: () => {
          engine.lifecycleCalls.push("detach");
          engine.deferredLifecycleFrames.push(() => {
            if (engine.removed > 0) engine.lifecycleErrors.push("disposed chart update");
          });
        },
        setData: (data: { time: number }[]) => {
          if (kind === "candle") {
            engine.data = data;
            if (engine.setDataRangeShift) engine.range = { ...engine.setDataRangeShift };
          }
        },
        applyOptions: () => {},
        priceScale: () => ({ applyOptions: (options:{autoScale?:boolean}) => {if(options.autoScale!==undefined)setAutoScale(options.autoScale);},getVisibleRange:()=>({from:0,to:3}),setVisibleRange:(range:{from:number;to:number})=>{engine.priceRanges.push(range);setAutoScale(false);},setAutoScale,options:()=>({mode:0,invertScale:false,autoScale:engine.autoScale,scaleMargins:{top:.08,bottom:.2}}) }),
        createPriceLine: (line:object) => ({ options:()=>line,applyOptions: () => {} }),
        removePriceLine: () => {},
        coordinateToPrice: () => 100,
        priceToCoordinate: () => engine.controlY,
        };
        if (kind === "candle") engine.candleSeriesKey = series;
        return series;
      },
      takeScreenshot: (includeTopLayer: boolean, includeCrosshair: boolean) => {
        engine.screenshotArgs = [includeTopLayer, includeCrosshair];
        engine.screenshotData.push(engine.data.map((item) => ({ ...item })));
        return { width: Number(options.width), height: Number(options.height) };
      },
    };
  },
}));

import { executionDisplayTime, ReplayChart, type ChartHandle, type ChartViewport } from "./replay-chart";

const candle = (time: string) => ({
  time,
  open: 1,
  high: 2,
  low: 1,
  close: 2,
  volume: 10,
});

function props(overrides: Partial<ComponentProps<typeof ReplayChart>> = {}) {
  return {
    candles: [candle("2026-01-01T00:00:00Z"), candle("2026-01-02T00:00:00Z")],
    executions: [],
    cursor: "2026-09-05T00:00:00Z",
    averageCost: 0,
    drawings: [],
    activeTool: "cursor" as const,
    settings: {
      version: 1,
      showGrid: true,
      showVolume: true,
      showExecutions: true,
      showAverageCost: true,
      colorScheme: "teal-red" as const,
    },
    episodeId: "episode-1",
    selectedDrawingId: null,
    plannedRiskAmount: undefined,
    currency: "USD",
    onSelectDrawing: () => {},
    onCommand: () => {},
    ...overrides,
  } satisfies ComponentProps<typeof ReplayChart>;
}

function stubResize(width = 640, height = 240) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        engine.resizeCallbacks.push(callback);
      }

      observe(target: Element) {
        Object.defineProperties(target, {
          clientWidth: { configurable: true, value: width },
          clientHeight: { configurable: true, value: height },
        });
        this.callback(
          [{ target, contentRect: { width, height } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }

      disconnect() {}
    },
  );
}

function flushPendingRanges() {
  while (engine.pendingRanges.length > 0) {
    engine.range = engine.pendingRanges.shift()!;
    for (const handler of engine.rangeChangeHandlers) handler();
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  engine.data = [];
  engine.range = { from: 0, to: 0 };
  engine.fitCalls = 0;
  engine.controlY = 100;
  engine.options = null;
  engine.resizeCallbacks = [];
  engine.asyncRange = false;
  engine.pendingRanges = [];
  engine.rangeChangeHandlers = [];
  engine.setDataRangeShift = null;
  engine.applyOptionsRangeMutation = null;
  engine.drawingCommit.mockClear();
  engine.screenshotArgs = null;
  engine.screenshotData = [];
  Object.defineProperty(document,'fonts',{configurable:true,value:undefined});
  engine.overlayIds = [];
  engine.removed=0;engine.lifecycleCalls=[];engine.deferredLifecycleFrames=[];engine.lifecycleErrors=[];engine.rangeReadsAfterRemove=0;engine.autoScale=true;engine.priceRanges=[];engine.paintedTexts=[];engine.drawingCommit.mockReset();
  engine.expandedTextIds=[];engine.capturedExpandedTextIds=undefined;engine.crosshairHandler=null;engine.candleSeriesKey=null;engine.timeToCoordinateArgs=[];
  engine.plotBounds=undefined;engine.timeScaleWidth=0;engine.paneHeight=0;
  engine.appliedSizes=[];
  engine.coordinateVersions=[];
});

it("formats daily tick marks compactly while retaining Asia/Shanghai date conversion", async () => {
  stubResize();
  render(<ReplayChart {...props({ viewportKey: "[\"instrument\",\"episode\",\"1D\",\"replay\"]" })} />);

  await waitFor(() => expect(engine.options).not.toBeNull());
  const timeScale = engine.options?.timeScale as {
    tickMarkFormatter: (time: number, tickMarkType?: number) => string;
  };
  const timestamp = Date.parse("2025-09-30T16:00:00.000Z") / 1000;
  const day = timeScale.tickMarkFormatter(timestamp, 2);
  const month = timeScale.tickMarkFormatter(timestamp, 1);
  const year = timeScale.tickMarkFormatter(timestamp, 0);
  const intraday = timeScale.tickMarkFormatter(timestamp, 3);

  expect(day).toBe("10/01");
  expect(Array.from(day).length).toBeLessThanOrEqual(5);
  expect(month).toBe("10月");
  expect(year).toBe("2025年");
  expect(intraday).toBe("00:00");
});

it("shows the same rounded quote in the OHLC header and on the price axis", async () => {
  stubResize();
  const bar = { ...candle("2026-02-13T00:00:00Z"), open: 10.582, high: 10.617, low: 10.508, close: 10.575 };
  const { container } = render(<ReplayChart {...props({ candles: [bar] })} />);

  await waitFor(() => expect(engine.options).not.toBeNull());
  const { priceFormatter } = engine.options?.localization as { priceFormatter: (price: number) => string };
  expect(priceFormatter(bar.close)).toBe("10.58");
  expect(priceFormatter(1.005)).toBe("1.01");
  expect(Array.from(container.querySelectorAll(".chart-ohlc b"), el => el.textContent))
    .toEqual(["开 10.58", "高 10.62", "低 10.51", "收 10.58"]);
  expect(engine.data.at(-1)).toMatchObject({ close: 10.575 });
});

it("isolates crosshair HUD updates and preserves date-only execution precision", async () => {
  stubResize();
  const execution = {
    id: "date-fill",
    source: { platform: "fixture", row: 1, timePrecision: "date-only" as const, sourceTimestampText: "2026-02-13" },
    accountId: "account", accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const, executedAt: "2026-02-13", quantity: "1", price: "10", fee: "0",
  };
  const renderCount = vi.fn();
  const chartProps = props({ candles: [{ ...candle("2026-02-13T00:00:00Z"), close: 10 }], executions: [execution], cursor: "2026-02-14T00:00:00Z" });
  function Owner() {
    renderCount();
    return <ReplayChart {...chartProps} />;
  }
  const { container } = render(<Owner />);
  await waitFor(() => expect(engine.candleSeriesKey).not.toBeNull());
  await waitFor(() => expect(engine.crosshairHandler).not.toBeNull());
  const beforeHover = renderCount.mock.calls.length;
  act(() => engine.crosshairHandler?.({
    time: Date.parse("2026-02-13T00:00:00Z") / 1000,
    seriesData: new Map([[engine.candleSeriesKey!, { open: 9, high: 11, low: 8, close: 10 }]]),
  }));
  await waitFor(() => expect(container.querySelector(".chart-ohlc span")?.textContent).toContain("2026年"));
  expect(renderCount.mock.calls.length).toBe(beforeHover);
  expect(engine.timeToCoordinateArgs.length).toBeGreaterThan(0);
  expect(engine.timeToCoordinateArgs.every((time) => typeof time === "number")).toBe(true);
  expect(executionDisplayTime(execution)).toBe("2026-02-13（仅日期）");
  expect(executionDisplayTime({ ...execution, executedAt: "2026-02-13T01:02:03Z", source: { ...execution.source, timePrecision: "second" as const } })).toContain("2026年02月13日");
});

it("reads moving averages from the hovered candle and shows warm-up gaps", async () => {
  stubResize();
  const candles = Array.from({ length: 5 }, (_, index) => ({
    ...candle(`2026-02-${String(index + 1).padStart(2, "0")}T00:00:00Z`),
    close: index + 1,
  }));
  const { container } = render(<ReplayChart {...props({ candles, quoteMarket: "US", showMA: true })} />);
  await waitFor(() => expect(engine.candleSeriesKey).not.toBeNull());
  await waitFor(() => expect(engine.crosshairHandler).not.toBeNull());

  const legend = container.querySelector<HTMLElement>(".chart-ma-legend");
  expect(legend?.textContent).toContain("MA5 3.00");
  expect(legend?.style.backgroundColor).toBe("inherit");
  act(() => engine.crosshairHandler?.({
    time: Date.parse(candles[0].time) / 1000,
    seriesData: new Map([[engine.candleSeriesKey!, candles[0]]]),
  }));
  await waitFor(() => expect(container.querySelector(".chart-ma-legend")?.textContent).toContain("MA5 —"));
});

it("passes real plot bounds to Text editing without shrinking the full chart", async () => {
  stubResize(640, 220);
  engine.timeScaleWidth = 560;
  engine.paneHeight = 180;
  render(<ReplayChart {...props()} />);

  await waitFor(() => expect(engine.plotBounds).toEqual({ width: 560, height: 180 }));
  expect(engine.appliedSizes).toContainEqual({ width: 640, height: 220 });
});

it("preserves the logical view when the replay/history mode changes", async () => {
  stubResize();
  const firstKey = JSON.stringify(["instrument", "episode", "1D", "replay"]);
  const { rerender } = render(<ReplayChart {...props({ viewportKey: firstKey })} />);

  await waitFor(() => expect(engine.fitCalls).toBeGreaterThan(0));
  engine.range = { from: 0.25, to: 1.25 };
  const historyKey = JSON.stringify(["instrument", "episode", "1D", "history"]);
  rerender(<ReplayChart {...props({ viewportKey: historyKey, candles: [
    candle("2026-01-01T00:00:00Z"),
    candle("2026-01-02T00:00:00Z"),
    candle("2026-01-03T00:00:00Z"),
  ] })} />);

  await waitFor(() => expect(engine.data).toHaveLength(3));
  expect(engine.range).toEqual({ from: 0.25, to: 1.25 });
  expect(engine.fitCalls).toBe(1);
});

it("brings a newly revealed candle into a manually fixed price window without using unseen bars", async () => {
  stubResize();
  const first = candle("2026-01-01T00:00:00Z");
  const { rerender } = render(<ReplayChart {...props({ candles: [first], viewportKey: "replay-price" })} />);
  await waitFor(() => expect(engine.data).toHaveLength(1));
  engine.range = { from: 0, to: 1 };
  engine.autoScale = false;
  const revealed = { ...candle("2026-01-02T00:00:00Z"), low: 90, high: 100, open: 95, close: 98 };
  rerender(<ReplayChart {...props({
    candles: [first, revealed],
    viewportKey: "replay-price",
    revealRequest: { id: 1, time: revealed.time },
  })} />);
  await waitFor(() => expect(engine.priceRanges.at(-1)?.to).toBeGreaterThan(100));
  expect(engine.priceRanges.at(-1)?.from).toBeLessThan(90);
  expect(engine.range.to - engine.range.from).toBe(1);
});

it("brings a revealed execution fact into a manual price window when the request is a later cutoff", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const candles = [{ ...candle("2026-08-07T00:00:00Z"), knowledgeAt: "2026-08-08T00:00:00Z" }];
  const execution = {
    id: "aug-10-entry",
    source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const },
    accountId: "account", accountLabel: "Account",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side: "buy" as const,
    executedAt: "2026-08-10T02:00:00Z",
    quantity: "1",
    price: "61.5",
    fee: "0",
  };
  const props: ComponentProps<typeof ReplayChart> = {
    candles, executions: [], cursor: candles[0].time, averageCost: 0, drawings: [], activeTool: "cursor",
    episodeId: "episode", selectedDrawingId: null, plannedRiskAmount: undefined, currency: "USD",
    onSelectDrawing: () => {}, onCommand: () => {},
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
  };
  const { rerender } = render(<ReplayChart {...props} />);
  await waitFor(() => expect(engine.data).toHaveLength(1));
  engine.autoScale = false;
  rerender(<ReplayChart {...props} executions={[execution]} revealRequest={{ id: 1, time: "2026-08-10T16:00:00Z" }} />);
  await waitFor(() => expect(engine.priceRanges.at(-1)?.to).toBeGreaterThan(61.5));
  expect(engine.priceRanges.at(-1)?.from).toBeLessThan(61.5);
  expect(engine.data).toHaveLength(2);
});

it("fits once after a zero-sized mount becomes usable", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}

      observe(target: Element) {
        this.callback([{ target, contentRect: { width: 0, height: 0 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
        this.callback([{ target, contentRect: { width: 640, height: 240 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }

      disconnect() {}
    },
  );
  render(<ReplayChart {...props()} />);

  await waitFor(() => expect(engine.fitCalls).toBe(1));
});

function captureContext() {
  return {
    drawImage: vi.fn(), setTransform: vi.fn(), save: vi.fn(), restore: vi.fn(),
    beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(),
  };
}

it("captures the real chart plus a 2x drawing overlay after committing focused Text", async () => {
  stubResize(400, 200);
  const drawing = captureContext();
  const toDataURL = vi.fn(() => "data:image/png;base64,review");
  const context = { ...drawing, toDataURL } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(toDataURL);
  const onReady = vi.fn();
  const { container } = render(
    <ReplayChart
      {...props({
        onReady,
        drawings: [],
      })}
    />,
  );
  const stage = container.querySelector(".chart-stage");
  expect(stage).not.toBeNull();
  vi.spyOn(stage!, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 400,
    height: 200,
    top: 0,
    left: 0,
    right: 400,
    bottom: 200,
    toJSON: () => ({}),
  });

  await waitFor(() => expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ capture: expect.any(Function) })));
  const handle = onReady.mock.calls.find(([value]) => value && typeof value.capture === "function")?.[0] as { capture: () => Promise<{ imageDataUrl: string; viewport: unknown }> };
  const capture = await handle.capture();
  expect(capture.viewport).toMatchObject({width:400,height:200,imageFrame:{version:1,width:1280,height:720,pixelRatio:2}});
  expect(engine.options).toMatchObject({width:2560,height:1440});

  expect(engine.drawingCommit).toHaveBeenCalledTimes(1);
  expect(engine.screenshotArgs).toEqual([true, false]);
  expect(drawing.drawImage).toHaveBeenCalledTimes(1);
  expect(drawing.clip).toHaveBeenCalledTimes(1);
  expect(drawing.restore).toHaveBeenCalledTimes(1);
  expect(toDataURL).toHaveBeenCalledWith("image/png");
  expect(capture.imageDataUrl).toBe("data:image/png;base64,review");
});

it("captures current data and overlays even when requestAnimationFrame never runs", async () => {
  stubResize(400, 200);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    ...captureContext(),
    toDataURL: vi.fn(() => "data:image/png;base64:stalled-rAF"),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64:stalled-rAF",
  );
  const onReady = vi.fn();
  const latestCandles = [
    candle("2026-01-03T00:00:00Z"),
    candle("2026-01-04T00:00:00Z"),
    candle("2026-01-05T00:00:00Z"),
  ];
  const latestDrawing = {
    id: "latest-overlay",
    version: 2 as const,
    episodeId: "episode-1",
    name: "latest-overlay",
    tool: "text" as const,
    anchors: [{ time: latestCandles[1].time, price: 2 }],
    style: { color: "#fff", lineWidth: 1, opacity: 1 },
    text: "latest",
    hidden: false,
    locked: false,
    visibleOn: "all" as const,
    stage: "during-replay" as const,
    zIndex: 0,
    createdAtCursor: latestCandles[1].time,
  };
  const { container, rerender } = render(
    <ReplayChart {...props({ onReady })} />,
  );
  const stage = container.querySelector(".chart-stage");
  expect(stage).not.toBeNull();
  vi.spyOn(stage!, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 400,
    height: 200,
    top: 0,
    left: 0,
    right: 400,
    bottom: 200,
    toJSON: () => ({}),
  });

  await waitFor(() => expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ capture: expect.any(Function) })));
  rerender(
    <ReplayChart
      {...props({
        onReady,
        candles: latestCandles,
        drawings: [latestDrawing],
      })}
    />,
  );
  await waitFor(() => expect(engine.data).toHaveLength(latestCandles.length));
  const handle = onReady.mock.calls.find(([value]) => value && typeof value.capture === "function")?.[0] as {
    capture: () => Promise<{ imageDataUrl: string }>;
  };
  const capture = handle.capture();
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error("capture timed out while rAF was stalled")), 50);
  });

  await expect(Promise.race([capture, timeout])).resolves.toEqual(
    expect.objectContaining({ imageDataUrl: "data:image/png;base64:stalled-rAF" }),
  );
  expect(engine.screenshotData.at(-1)).toEqual(
    latestCandles.map((item) => ({
      time: Math.floor(Date.parse(item.time) / 1000),
      open: item.open,
      high: item.high,
      low: item.low,
      close: item.close,
    })),
  );
  expect(engine.overlayIds).toEqual(["latest-overlay"]);
});

function captureHarness() {
  stubResize(400,200);
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(captureContext() as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/png;base64,capture');
  const onReady=vi.fn();
  return {onReady,prepare:(container:HTMLElement)=>{vi.spyOn(container.querySelector('.chart-stage')!,'getBoundingClientRect').mockReturnValue({width:400,height:200} as DOMRect);},handle:()=>onReady.mock.calls.find(([v])=>v)?.[0] as import('./replay-chart').ChartHandle};
}
it('freezes data, drawings, range and source viewport before awaiting fonts',async()=>{
  const h=captureHarness();let ready!:()=>void;
  Object.defineProperty(document,'fonts',{configurable:true,value:{ready:new Promise<void>(resolve=>{ready=resolve;})}});
  const {container,rerender}=render(<ReplayChart {...props({onReady:h.onReady})}/>);h.prepare(container);
  await waitFor(()=>expect(h.handle()).toBeDefined());
  const source=h.handle().getViewport();const capture=h.handle().capture();
  rerender(<ReplayChart {...props({onReady:h.onReady,candles:[candle('2030-01-01')],currency:'CNY'})}/>);
  ready();const result=await capture;
  expect(engine.screenshotData.at(-1)?.map(c=>c.time)).toEqual(props().candles.map(c=>Date.parse(c.time)/1000));
  expect(result.viewport).toMatchObject({...source,imageFrame:{width:1280,height:720,pixelRatio:2}});
  expect(engine.priceRanges.at(-1)).toEqual({from:0,to:3});
  expect(document.querySelector('[data-recall-capture]')).toBeNull();
  Object.defineProperty(document,'fonts',{configurable:true,value:undefined});
});
it('commits an active Text state update before freezing its drawing revision',async()=>{
  const h=captureHarness();
  engine.drawingCommit.mockImplementation((p:{onCommand:(command:unknown)=>void})=>p.onCommand({type:'add',drawing:{id:'committed',text:'当前编辑文本',version:2,episodeId:'episode-1',tool:'text',placement:'canvas',canvasX:.1,canvasY:.1,anchors:[],style:{color:'#fff',opacity:1,lineWidth:1}}}));
  function Owner(){const [drawings,setDrawings]=useState<ComponentProps<typeof ReplayChart>['drawings']>([]);return <ReplayChart {...props({onReady:h.onReady,drawings,onCommand:c=>{if(c.type==='add')setDrawings([c.drawing]);}})}/>;}
  const {container}=render(<Owner/>);h.prepare(container);await waitFor(()=>expect(h.handle()).toBeDefined());
  await act(async()=>{await h.handle().capture();});
  expect(engine.paintedTexts).toEqual(['当前编辑文本']);expect(engine.drawingCommit).toHaveBeenCalledTimes(1);
});
it('passes the live Text expansion state into canonical capture',async()=>{
  const h=captureHarness();
  engine.expandedTextIds=['expanded-card'];
  const {container}=render(<ReplayChart {...props({onReady:h.onReady})}/>);h.prepare(container);await waitFor(()=>expect(h.handle()).toBeDefined());
  await act(async()=>{await h.handle().capture();});
  expect(engine.capturedExpandedTextIds).toEqual(['expanded-card']);
});
it('disposes the isolated renderer on PNG failure and leaves source viewport unchanged',async()=>{
  const h=captureHarness();const {container}=render(<ReplayChart {...props({onReady:h.onReady})}/>);h.prepare(container);await waitFor(()=>expect(h.handle()).toBeDefined());
  const source=h.handle().getViewport();vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockImplementation(()=>{throw new Error('encoding failed');});
  await expect(h.handle().capture()).rejects.toThrow('encoding failed');
  expect(h.handle().getViewport()).toEqual(source);expect(engine.removed).toBe(1);expect(document.querySelector('[data-recall-capture]')).toBeNull();
});

it('rejects concurrent capture while retaining one frozen scene',async()=>{
  const h=captureHarness();let ready!:()=>void;
  Object.defineProperty(document,'fonts',{configurable:true,value:{ready:new Promise<void>(resolve=>{ready=resolve;})}});
  const {container}=render(<ReplayChart {...props({onReady:h.onReady})}/>);h.prepare(container);await waitFor(()=>expect(h.handle()).toBeDefined());
  const capture=h.handle().capture();await expect(h.handle().capture()).rejects.toThrow('图表截图正在进行');
  ready();await capture;expect(engine.drawingCommit).toHaveBeenCalledTimes(1);
  Object.defineProperty(document,'fonts',{configurable:true,value:undefined});
});

it('restores saved auto scale after the native explicit-range setter disables it',async()=>{
  const h=captureHarness();const {container}=render(<ReplayChart {...props({onReady:h.onReady})}/>);h.prepare(container);await waitFor(()=>expect(h.handle()).toBeDefined());
  const source=h.handle().getViewport();expect(source.priceScaleOptions?.autoScale).toBe(true);
  act(()=>h.handle().restoreViewport(source));
  expect(engine.priceRanges.at(-1)).toEqual(source.priceRange);expect(engine.autoScale).toBe(true);
  act(()=>h.handle().restoreViewport({...source,priceScaleOptions:{...source.priceScaleOptions!,autoScale:false}}));
  expect(engine.autoScale).toBe(false);
});

it("repositions plan controls after scale movement, edits, and resize", async () => {
  stubResize();
  const { container, rerender } = render(<ReplayChart {...props({ planPriceLines: [{ id: "entry", title: "入场", price: 100 }] })}/>);
  const chart = container.querySelector(".lightweight-chart")!;
  Object.defineProperties(chart, { clientWidth: { configurable: true, value: 640 }, clientHeight: { configurable: true, value: 240 } });
  await waitFor(() => expect(engine.resizeCallbacks).toHaveLength(1));
  act(() => engine.resizeCallbacks[0]([], {} as ResizeObserver));
  const control = container.querySelector<HTMLButtonElement>('button[aria-label="入场 100，查看计划"]')!;
  expect(control).toBeVisible();
  expect(control.style.top).toBe("82px");
  engine.controlY = 140;
  fireEvent.pointerMove(container.querySelector(".chart-stage")!);
  await waitFor(() => expect(control.style.top).toBe("122px"));
  engine.controlY = 160;
  rerender(<ReplayChart {...props({ planPriceLines: [{ id: "entry", title: "入场", price: 110 }] })}/>);
  expect(control.style.top).toBe("142px");
  expect(control).toHaveAttribute("aria-label", "入场 110，查看计划");
  Object.defineProperty(chart, "clientHeight", { configurable: true, value: 170 });
  act(() => engine.resizeCallbacks[0]([], {} as ResizeObserver));
  expect(control).not.toBeVisible();
  Object.defineProperty(chart, "clientHeight", { configurable: true, value: 300 });
  act(() => engine.resizeCallbacks[0]([], {} as ResizeObserver));
  const resizedControl = within(container).getByRole("button", { name: "入场 110，查看计划" });
  expect(resizedControl).toBeVisible();
  expect(resizedControl.style.top).toBe("142px");
});

it("moves a top plan label clear of the moving-average legend", async () => {
  stubResize(640, 240);
  engine.controlY = 43;
  const { container } = render(<ReplayChart {...props({
    showMA: true,
    quoteMarket: "US",
    planPriceLines: [{ id: "entry", title: "计划入场", price: 87.16 }],
  })} />);
  const stage = container.querySelector<HTMLElement>(".chart-stage")!;
  const legend = container.querySelector<HTMLElement>(".chart-ma-legend")!;
  vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({ left: 100, top: 200, right: 740, bottom: 440, width: 640, height: 240 } as DOMRect);
  vi.spyOn(legend, "getBoundingClientRect").mockReturnValue({ left: 116, top: 234, right: 300, bottom: 252, width: 184, height: 18 } as DOMRect);
  const control = await waitFor(() => {
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="计划入场 87.16，查看计划"]');
    if (!button) throw new Error("plan label not mounted");
    return button;
  });
  fireEvent.pointerMove(stage);
  await waitFor(() => expect(Number.parseFloat(control.style.left)).toBeGreaterThan(8));
});

it("re-probes drawing coordinates after a height resize without plan prices or pointer movement", async () => {
  stubResize();
  const { container } = render(<ReplayChart {...props()} />);
  const chart = container.querySelector(".lightweight-chart")!;
  await waitFor(() => expect(engine.resizeCallbacks).toHaveLength(1));
  await waitFor(() => expect(engine.coordinateVersions.length).toBeGreaterThan(0));
  const beforeResize = engine.coordinateVersions.at(-1)!;

  Object.defineProperties(chart, {
    clientWidth: { configurable: true, value: 640 },
    clientHeight: { configurable: true, value: 300 },
  });
  act(() => engine.resizeCallbacks[0]([], {} as ResizeObserver));
  // Simulate lightweight-charts committing the new pane scale on its next
  // paint, after ResizeObserver has already delivered the size change.
  engine.controlY = 140;

  await waitFor(() => expect(engine.coordinateVersions.at(-1)).toBeGreaterThan(beforeResize + 1));
});

it("keeps the revealed last candle when a height resize races the async range commit", async () => {
  engine.asyncRange = true;
  const width = 640;
  let height = 240;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height);
  let resizeCallback!: ResizeObserverCallback;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) {
      resizeCallback = callback;
      engine.resizeCallbacks.push(callback);
    }
    observe() {}
    disconnect() {}
  });
  const first = candle("2026-01-01T00:00:00Z");
  const second = candle("2026-01-02T00:00:00Z");
  const { rerender } = render(<ReplayChart {...props({
    candles: [first, second],
    viewportKey: "resize-reveal-race",
  })} />);
  await waitFor(() => expect(engine.data).toHaveLength(2));
  flushPendingRanges();
  act(() => resizeCallback([], {} as ResizeObserver));
  flushPendingRanges();
  engine.range = { from: -0.5, to: 1.5 };
  const third = candle("2026-01-03T00:00:00Z");
  const fourth = candle("2026-01-04T00:00:00Z");
  rerender(<ReplayChart {...props({
    candles: [first, second, third, fourth],
    viewportKey: "resize-reveal-race",
    revealRequest: { id: 1, time: fourth.time },
  })} />);
  height = 200;
  act(() => resizeCallback([], {} as ResizeObserver));
  flushPendingRanges();
  expect(engine.range).toEqual({ from: 1, to: 3 });
});

it("keeps a pending restored range authoritative during a same-frame width resize", async () => {
  engine.asyncRange = true;
  let width = 640;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(240);
  let resizeCallback!: ResizeObserverCallback;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) {
      resizeCallback = callback;
      engine.resizeCallbacks.push(callback);
    }
    observe() {}
    disconnect() {}
  });
  const onReady = vi.fn();
  render(<ReplayChart {...props({ onReady, viewportKey: "resize-restore-race" })} />);
  await waitFor(() => expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ restoreViewport: expect.any(Function) })));
  flushPendingRanges();
  act(() => resizeCallback([], {} as ResizeObserver));
  flushPendingRanges();
  engine.range = { from: 0, to: 2 };
  const handle = onReady.mock.calls.find(([value]) => value && typeof value.restoreViewport === "function")?.[0] as ChartHandle | undefined;
  if (!handle) throw new Error("chart handle not ready");
  width = 720;
  act(() => handle.restoreViewport({
    version: 1,
    logicalRange: { from: 1, to: 4 },
    barSpacing: 8,
    rightOffset: 4,
    width: 640,
    height: 240,
  }));
  act(() => resizeCallback([], {} as ResizeObserver));
  flushPendingRanges();
  expect(engine.range).toEqual({ from: 1, to: 4 });
});

it("uses only the target period's viewport through an empty week and a stale setData range", async () => {
  engine.asyncRange = true;
  stubResize();
  const onReady = vi.fn();
  const episodeId = "episode:%5B518880%5D:1";
  const daily = Array.from({ length: 55 }, (_, index) => ({
    ...candle(new Date(Date.UTC(2026, 0, index + 1)).toISOString()),
    low: 101, high: 102, open: 101, close: 102,
  }));
  const weekly = daily.filter((_, index) => index % 7 === 4 && index < 53);
  const time = daily[54].time;
  const frame = (timeframe: "1D" | "1W") => props({
    onReady, episodeId, timeframe, viewportKey: JSON.stringify([episodeId, "working", timeframe]),
    candles: timeframe === "1D" ? daily : weekly, focusRange: { start: daily[39].time, end: time },
  });
  const { rerender } = render(<ReplayChart {...frame("1D")} />);
  await waitFor(() => expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ getViewport: expect.any(Function) })));
  const handle = onReady.mock.calls.at(-1)![0] as ChartHandle;
  act(flushPendingRanges);
  // A deliberate pan and manual price scale exclude the newest candle.
  engine.range = { from: 21.5, to: 32.5 };
  engine.autoScale = false;
  const savedDay = { ...handle.getViewport(), priceRange: { from: 108, to: 110 } };
  const switchToWeek = { id: 1, time, timeframeViewport: null };
  engine.setDataRangeShift = { from: -302, to: 141 };
  rerender(<ReplayChart {...frame("1W")} candles={[]} revealRequest={switchToWeek} />);
  expect(engine.pendingRanges).toEqual([]);
  rerender(<ReplayChart {...frame("1W")} revealRequest={switchToWeek} />);
  // The two known weeks from Feb 9 through Feb 16 get three bars of padding.
  expect(handle.getViewport().logicalRange).toEqual({ from: 2, to: 9 });
  act(flushPendingRanges);
  expect(engine.range).toEqual({ from: 2, to: 9 });
  expect(engine.autoScale).toBe(true);
  rerender(<ReplayChart {...frame("1D")} revealRequest={{ id: 2, time, timeframeViewport: savedDay }} />);
  expect(handle.getViewport().logicalRange).toEqual({ from: 21.5, to: 32.5 });
  act(flushPendingRanges);
  expect(engine.range).toEqual({ from: 21.5, to: 32.5 });
  expect(engine.autoScale).toBe(false);
  expect(engine.priceRanges.at(-1)).toEqual(savedDay.priceRange);
});

it("lets reveal override a pending data-preservation range after setData shifts the getter", async () => {
  engine.asyncRange = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const initialCandles = Array.from({ length: 61 }, (_, index) =>
    candle(new Date(Date.UTC(2026, 0, index + 1)).toISOString()),
  );
  const finalCandle = candle(new Date(Date.UTC(2026, 2, 3)).toISOString());
  const { rerender } = render(<ReplayChart {...props({
    candles: initialCandles,
    viewportKey: "set-data-reveal-race",
  })} />);
  await waitFor(() => expect(engine.data).toHaveLength(initialCandles.length));
  flushPendingRanges();
  engine.range = { from: 27, to: 60 };
  engine.setDataRangeShift = { from: 28, to: 61 };
  const nextCandles = [...initialCandles, finalCandle];
  rerender(<ReplayChart {...props({
    candles: nextCandles,
    viewportKey: "set-data-reveal-race",
    revealRequest: { id: 1, time: finalCandle.time },
  })} />);
  flushPendingRanges();
  expect(engine.range).toEqual({ from: 28, to: 61 });
});

it("reapplies a stable range on a width-only resize when no range is pending", async () => {
  engine.asyncRange = true;
  let width = 640;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(240);
  let resizeCallback!: ResizeObserverCallback;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) {
      resizeCallback = callback;
      engine.resizeCallbacks.push(callback);
    }
    observe() {}
    disconnect() {}
  });
  render(<ReplayChart {...props({ viewportKey: "resize-stable-range" })} />);
  await waitFor(() => expect(engine.data).toHaveLength(2));
  flushPendingRanges();
  act(() => resizeCallback([], {} as ResizeObserver));
  flushPendingRanges();
  engine.range = { from: 0.25, to: 1.25 };
  engine.applyOptionsRangeMutation = { from: -4, to: -3 };
  width = 720;
  act(() => resizeCallback([], {} as ResizeObserver));
  flushPendingRanges();
  expect(engine.range).toEqual({ from: 0.25, to: 1.25 });
});

it("detaches chart primitives before removing the chart", async () => {
  stubResize();
  const view = render(<ReplayChart {...props({ viewportKey: "dispose-order" })} />);
  await waitFor(() => expect(engine.options).not.toBeNull());

  view.unmount();

  for (const frame of engine.deferredLifecycleFrames.splice(0)) frame();
  expect(engine.lifecycleErrors).toEqual([]);
  expect(engine.lifecycleCalls).toEqual(["detach", "remove"]);
});

it("ignores a resize delivery queued after chart cleanup", async () => {
  stubResize();
  const view = render(<ReplayChart {...props({ viewportKey: "dispose-resize" })} />);
  await waitFor(() => expect(engine.options).not.toBeNull());
  const resizeCallback = engine.resizeCallbacks[0];
  const appliedBeforeCleanup = engine.appliedSizes.length;

  view.unmount();
  resizeCallback([], {} as ResizeObserver);

  expect(engine.appliedSizes).toHaveLength(appliedBeforeCleanup);
});

it("does not let a queued range notification read a removed chart", async () => {
  engine.asyncRange = true;
  stubResize();
  const onReady = vi.fn();
  const view = render(<ReplayChart {...props({ onReady, viewportKey: "dispose-range" })} />);
  await waitFor(() => expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ restoreViewport: expect.any(Function) })));
  await waitFor(() => expect(engine.rangeChangeHandlers.length).toBeGreaterThan(0));
  const handle = onReady.mock.calls.find(([value]) => value && typeof value.restoreViewport === "function")?.[0] as ChartHandle | undefined;
  if (!handle) throw new Error("chart handle not ready");
  act(() => handle.restoreViewport({
    version: 1,
    logicalRange: { from: 1, to: 4 },
    barSpacing: 8,
    rightOffset: 4,
    width: 640,
    height: 240,
  }));
  engine.rangeReadsAfterRemove = 0;

  engine.rangeChangeHandlers[0]();
  view.unmount();
  await Promise.resolve();

  expect(engine.rangeReadsAfterRemove).toBe(0);
});

it("translates a working viewport to the last real candle while counting middle whitespace only", async () => {
  engine.asyncRange = true;
  stubResize();
  const candles = [
    { ...candle("2026-01-01T00:00:00Z"), knowledgeAt: "2026-01-01T00:00:00Z" },
    { ...candle("2026-01-03T00:00:00Z"), knowledgeAt: "2026-01-03T00:00:00Z" },
  ];
  const executions = [
    {
      id: "middle-whitespace",
      source: { platform: "fixture", row: 1, displayTimePolicy: "execution-time" as const },
      accountId: "account", accountLabel: "Account",
      instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
      side: "buy" as const, executedAt: "2026-01-02T12:00:00Z", quantity: "1", price: "10", fee: "0",
    },
    {
      id: "trailing-whitespace",
      source: { platform: "fixture", row: 2, displayTimePolicy: "execution-time" as const },
      accountId: "account", accountLabel: "Account",
      instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
      side: "sell" as const, executedAt: "2026-01-04T12:00:00Z", quantity: "1", price: "10", fee: "0",
    },
  ];
  const onReady = vi.fn();
  render(<ReplayChart {...props({ candles, executions, onReady, viewportKey: "working-restore" })} />);

  await waitFor(() => expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ restoreViewport: expect.any(Function) })));
  await waitFor(() => expect(engine.data).toHaveLength(4));
  const timelineTimes = engine.data.map(({ time }) => time);
  expect(timelineTimes).toEqual([
    Date.parse("2026-01-01T00:00:00Z") / 1000,
    Date.parse("2026-01-02T12:00:00Z") / 1000,
    Date.parse("2026-01-03T00:00:00Z") / 1000,
    Date.parse("2026-01-04T12:00:00Z") / 1000,
  ]);

  const handle = onReady.mock.calls.at(-1)?.[0] as ChartHandle | undefined;
  if (!handle?.restoreWorkingViewport) throw new Error("working viewport restore is not available");

  const restoreWorking = handle.restoreWorkingViewport;
  const savedViewport = {
    version: 1,
    logicalRange: { from: 0, to: 1.5 },
    barSpacing: 8,
    rightOffset: 0.5,
    width: 640,
    height: 240,
    priceRange: { from: 1, to: 3 },
    priceScaleOptions: {
      mode: 0,
      invertScale: false,
      autoScale: true,
      scaleMargins: { top: 0.08, bottom: 0.2 },
    },
  } satisfies ChartViewport;

  act(() => handle.restoreViewport(savedViewport));
  flushPendingRanges();
  expect(engine.range).toEqual(savedViewport.logicalRange);

  act(() => restoreWorking(savedViewport));
  expect(engine.range).toEqual(savedViewport.logicalRange);
  flushPendingRanges();
  // The final candle is at 2. Preserve the half-bar gap and the 1.5-bar span.
  expect(engine.range).toEqual({ from: 1, to: 2.5 });
  expect(engine.autoScale).toBe(true);
  expect(engine.priceRanges.at(-1)).toEqual(savedViewport.priceRange);

  for (const viewport of [
    { ...savedViewport, priceScaleOptions: { ...savedViewport.priceScaleOptions, autoScale: false } },
    { ...savedViewport, logicalRange: { from: -1, to: 1.5 }, rightOffset: -1 },
    { ...savedViewport, logicalRange: { from: 0, to: 2.25 } },
  ]) {
    act(() => restoreWorking(viewport));
    flushPendingRanges();
    expect(engine.range).toEqual(viewport.logicalRange);
    expect(engine.autoScale).toBe(viewport.priceScaleOptions.autoScale);
  }
});
