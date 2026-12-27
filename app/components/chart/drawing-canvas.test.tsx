import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { NormalizedDrawing } from "../../lib/chart/drawings";
import {
  DrawingCanvas,
  formatRiskRewardLabel,
  paintDrawingScene,
} from "./drawing-canvas";
import { DrawingToolbar } from "./drawing-toolbar";
import { crossesInterior } from "./leader-geometry";
import { fits, placeBox, resolvePriceBoxes } from "./price-boxes";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const candles = [
  { time: "2026-01-01T00:00:00.000Z", open: 100, high: 105, low: 95, close: 102, volume: 10 },
  { time: "2026-01-02T00:00:00.000Z", open: 102, high: 108, low: 98, close: 106, volume: 12 },
];

const adapter = {
  timeToX: (time: string) => (time === candles[0].time ? 10 : 80),
  priceToY: (price: number) => 200 - price,
  xToTime: (x: number) => (x < 50 ? candles[0].time : "2026-02-01T00:00:00.000Z"),
  yToPrice: (y: number) => 200 - y,
};

function savedDrawing(
  input: Pick<NormalizedDrawing, "id" | "tool" | "anchors"> &
    Partial<NormalizedDrawing>,
): NormalizedDrawing {
  return {
    version: 2,
    episodeId: "episode-1",
    name: input.tool,
    style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
    hidden: false,
    locked: false,
    visibleOn: "all",
    stage: "during-replay",
    zIndex: 0,
    createdAtCursor: candles[1].time,
    ...input,
  };
}

function renderCanvas(overrides: Record<string, unknown> = {}, focusableWorkspace = false) {
  const props = {
    episodeId: "episode-1",
    candles,
    cursor: candles[1].time,
    drawings: [] as NormalizedDrawing[],
    selectedDrawingId: null,
    activeTool: "rectangle" as const,
    plannedRiskAmount: undefined,
    currency: "HKD",
    onSelectDrawing: vi.fn(),
    onCommand: vi.fn(),
    coordinateAdapter: adapter,
    ...overrides,
  };
  const chartStage = <div className="chart-stage" data-testid="chart-stage">
    <DrawingCanvas {...(props as Parameters<typeof DrawingCanvas>[0])} />
  </div>;
  render(focusableWorkspace ? <section className="recall-workspace" tabIndex={-1}>{chartStage}</section> : chartStage);
  const canvas = screen.getByRole("img", { name: "绘图画布" });
  const stage = screen.getByTestId("chart-stage");
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, width: 100, height: 100, top: 0, left: 0,
    right: 100, bottom: 100, toJSON: () => ({}),
  });
  return { canvas, props, stage };
}

describe("drawing interactions", () => {
  it("points arrowheads at the second anchor and keeps short reversed arrows within their length", () => {
    const context = {
      beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), setLineDash: vi.fn(),
      stroke: vi.fn(), fill: vi.fn(), arc: vi.fn(),
    };
    for (const [start, end] of [[10, 80], [45, 41], [30, 30]]) {
      vi.clearAllMocks();
      const anchors = [start, end].map((price, i) => ({ time: candles[i].time, price }));
      paintDrawingScene(context as unknown as CanvasRenderingContext2D, {
        width: 100, height: 80, currency: "USD",
        drawings: [savedDrawing({ id: "direction", tool: "arrow", anchors })],
        pointFor: anchor => ({ x: anchor.price, y: 40 }),
        pointForDrawing: () => ({ x: start, y: 40 }),
      });
      if (start === end) {
        expect(context.fill).not.toHaveBeenCalled();
        continue;
      }
      expect(context.fill).toHaveBeenCalledOnce();
      expect(context.moveTo).toHaveBeenLastCalledWith(end, 40);
      const [[x1, y1], [x2, y2]] = context.lineTo.mock.calls.slice(-2);
      expect(x1).toEqual(x2);
      expect((end - x1) / (end - start)).toBeGreaterThan(0);
      expect((end - x1) / (end - start)).toBeLessThanOrEqual(1);
      expect((y1 - 40) * (y2 - 40)).toBeLessThan(0);
    }
  });

  it("clips drawings and keeps only the horizontal line full-width, with a local price tag", () => {
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      setLineDash: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      roundRect: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      globalAlpha: 1,
      strokeStyle: "",
      fillStyle: "",
      lineWidth: 1,
      font: "",
    } as unknown as CanvasRenderingContext2D;
    const drawings = [
      savedDrawing({ id: "horizontal", tool: "horizontal-line", anchors: [{ time: candles[0].time, price: 100 }] }),
      savedDrawing({ id: "vertical", tool: "vertical-line", anchors: [{ time: candles[0].time, price: 100 }] }),
      savedDrawing({ id: "price", tool: "price-label", anchors: [{ time: candles[0].time, price: 100 }] }),
      savedDrawing({ id: "text-card", tool: "text", text: "旧文字卡", anchors: [{ time: candles[0].time, price: 100 }], placement: "anchor", canvasX: 0.2, canvasY: 0.2 }),
    ];

    paintDrawingScene(context, {
      width: 200,
      height: 140,
      plotWidth: 120,
      plotHeight: 80,
      drawings,
      pointFor: () => ({ x: 30, y: 40 }),
      pointForDrawing: () => ({ x: 30, y: 40 }),
      currency: "HKD",
    });

    expect(context.clip).toHaveBeenCalledTimes(3);
    expect(context.rect).toHaveBeenCalledWith(0, 0, 120, 80);
    expect(context.lineTo).toHaveBeenCalledWith(120, 40);
    expect(context.lineTo).toHaveBeenCalledWith(30, 140);
    expect(vi.mocked(context.lineTo).mock.calls.filter(([x, y]) => x === 120 && y === 40)).toHaveLength(1);
    expect(context.moveTo).toHaveBeenCalledWith(30, 40);
    expect(context.roundRect).toHaveBeenCalledWith(34, 8, 61, 22, 4);
    expect(context.fillText).toHaveBeenCalledWith("100.00", 64.5, 23);
  });

  it("keeps legacy no-plot painting unclipped", () => {
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      setLineDash: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      globalAlpha: 1,
      strokeStyle: "",
      fillStyle: "",
      lineWidth: 1,
      font: "",
    } as unknown as CanvasRenderingContext2D;

    paintDrawingScene(context, {
      width: 200,
      height: 140,
      drawings: [savedDrawing({ id: "legacy-horizontal", tool: "horizontal-line", anchors: [{ time: candles[0].time, price: 100 }] })],
      pointFor: () => ({ x: 30, y: 40 }),
      pointForDrawing: () => ({ x: 30, y: 40 }),
      currency: "HKD",
    });

    expect(context.save).not.toHaveBeenCalled();
    expect(context.lineTo).toHaveBeenCalledWith(200, 40);
  });

  function measurePlot() {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(target: Element) {
          this.callback(
            [{ target, contentRect: { width: 200, height: 140 } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
      },
    );
  }

  it("keeps the leader on the same clear side of a fill across a small pan", () => {
    const note = savedDrawing({
      id: "avoid", tool: "price-note",
      anchors: [{ time: candles[0].time, price: 150 }, { time: candles[1].time, price: 50 }],
    });
    const badge = { x: 70, y: 83, w: 100, h: 24 };
    const layout = (x: number, previous?: ReturnType<typeof resolvePriceBoxes>) =>
      resolvePriceBoxes([note], a => ({ x, y: a.price }), { width: 240, height: 200 }, [badge], previous);
    const first = layout(121);
    const next = layout(119, first);
    for (const boxes of [first, next]) {
      const path = boxes.get(note.id)!.leader;
      expect(path.length).toBeGreaterThan(2);
      expect(path[1].x).toBeGreaterThan(badge.x + badge.w);
      expect(path.slice(1).some((end, i) => crossesInterior(path[i], end, badge))).toBe(false);
    }
  });

  it("slides a note around a fill without switching sides at the corner", () => {
    const plot = { width: 400, height: 300 };
    const start = { x: 40, y: 174, w: 92, h: 48 };
    const pins = [{ x: 104, y: 150, w: 12, h: 12 }];
    let previous = start;
    for (let i = 1; i <= 30; i++) {
      const d = Math.min(i, 30 - i);
      const target = { ...start, x: start.x + 7 * d, y: start.y - 6 * d };
      const next = placeBox(target, plot, pins, start);
      expect(fits(next, pins)).toBe(true);
      expect(Math.hypot(next.x - previous.x, next.y - previous.y)).toBeLessThan(24);
      previous = next;
    }
    expect(previous).toEqual(start);
    const free = { ...start, x: 265, y: 48 };
    expect(placeBox(free, plot, pins, start)).toEqual(free);
  });

  it("edits the displaced note in place, leaving the fill badge and both anchors intact", () => {
    measurePlot();
    const note = savedDrawing({
      id: "intent", tool: "price-note",
      anchors: [{ time: candles[0].time, price: 100 }, { time: candles[1].time, price: 130 }],
    });
    const { stage, props } = renderCanvas({
      activeTool: "cursor", drawings: [note], plotBounds: { width: 200, height: 140 },
      executionBadges: [{ x: 30, y: 58, w: 100, h: 24 }],
    });
    fireEvent.doubleClick(stage, { clientX: 80, clientY: 70 });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.doubleClick(stage, { clientX: 80, clientY: 41 });
    const input = screen.getByRole("textbox", { name: "当时的判断" });
    fireEvent.change(input, { target: { value: "回踩确认" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(props.onCommand).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onCommand).toHaveBeenCalledExactlyOnceWith({
      type: "replace", drawing: { ...note, text: "回踩确认" },
    });
  });

  it("excludes the axes and only picks a price label locally, not across the price row", () => {
    measurePlot();
    const onSelectDrawing = vi.fn();
    const drawing = savedDrawing({
      id: "axis-horizontal",
      tool: "horizontal-line",
      anchors: [{ time: candles[0].time, price: 160 }],
    });
    const { stage } = renderCanvas({
      activeTool: "cursor",
      drawings: [drawing, savedDrawing({
        id: "local", tool: "price-label", anchors: [{ time: candles[0].time, price: 130 }],
      })],
      onSelectDrawing,
      plotBounds: { width: 120, height: 80 },
    });

    fireEvent.pointerDown(stage, { pointerId: 52, clientX: 160, clientY: 40 });

    expect(onSelectDrawing).not.toHaveBeenCalled();
    fireEvent.pointerDown(stage, { pointerId: 53, clientX: 108, clientY: 70 });
    expect(onSelectDrawing).toHaveBeenLastCalledWith(null);
    fireEvent.pointerDown(stage, { pointerId: 54, clientX: 44, clientY: 50 });
    expect(onSelectDrawing).toHaveBeenLastCalledWith("local");
  });

  it("enables pointer interaction for creation tools but leaves cursor mode to the chart", () => {
    const { canvas } = renderCanvas({ activeTool: "rectangle" });

    expect(canvas.parentElement).toHaveClass("drawing-mode");
    cleanup();

    const { canvas: cursorCanvas } = renderCanvas({ activeTool: "cursor" });
    expect(cursorCanvas.parentElement).not.toHaveClass("drawing-mode");
  });

  it("exposes every drawing tool as an enabled pressed-state button", () => {
    render(
      <DrawingToolbar
        activeTool="cursor"
        canUndo={false}
        canRedo={false}
        allLocked={false}
        onToolChange={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onClear={vi.fn()}
        onToggleLock={vi.fn()}
      />,
    );

    for (const name of [
      "趋势线", "水平线", "垂直线", "矩形区间", "箭头", "平行通道", "斐波那契回撤", "价格标注",
      "文字标注", "区间测量", "做多盈亏比", "做空盈亏比",
    ]) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
    expect(screen.getByRole("button", { name: "选择" })).toHaveAttribute("aria-pressed", "true");
  });

  it("creates a rectangle command with cursor-clamped anchors", () => {
    const onCommand = vi.fn();
    const { canvas } = renderCanvas({ onCommand });

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 100 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 90, clientY: 80 });

    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "add",
      drawing: expect.objectContaining({
        tool: "rectangle",
        anchors: [
          { time: candles[0].time, price: 100 },
          { time: candles[1].time, price: 120 },
        ],
      }),
    }));
  });

  it("does not persist a zero-length click and supports a two-click trend line", () => {
    const onCommand = vi.fn();
    const { canvas } = renderCanvas({ activeTool: "trend-line", onCommand });

    fireEvent.pointerDown(canvas, { pointerId: 31, clientX: 10, clientY: 100 });
    fireEvent.pointerUp(canvas, { pointerId: 31, clientX: 10, clientY: 100 });
    expect(onCommand).not.toHaveBeenCalled();

    fireEvent.pointerDown(canvas, { pointerId: 32, clientX: 10, clientY: 100 });
    fireEvent.pointerUp(canvas, { pointerId: 32, clientX: 10, clientY: 100 });
    expect(onCommand).not.toHaveBeenCalled();

    fireEvent.pointerDown(canvas, { pointerId: 33, clientX: 80, clientY: 80 });
    fireEvent.pointerUp(canvas, { pointerId: 33, clientX: 80, clientY: 80 });
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "add",
      drawing: expect.objectContaining({
        tool: "trend-line",
        anchors: [
          { time: candles[0].time, price: 100 },
          { time: candles[1].time, price: 120 },
        ],
      }),
    }));
  });

  it("clears an unfinished two-click anchor on Escape", () => {
    const onCommand = vi.fn();
    const { canvas } = renderCanvas({ activeTool: "trend-line", onCommand });

    fireEvent.pointerDown(canvas, { pointerId: 34, clientX: 10, clientY: 100 });
    fireEvent.pointerUp(canvas, { pointerId: 34, clientX: 10, clientY: 100 });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerDown(canvas, { pointerId: 35, clientX: 80, clientY: 80 });
    fireEvent.pointerUp(canvas, { pointerId: 35, clientX: 80, clientY: 80 });

    expect(onCommand).not.toHaveBeenCalled();
  });

  it("opens an inline editor and commits placed text", () => {
    const onCommand = vi.fn();
    const { canvas } = renderCanvas({ activeTool: "text", onCommand });

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 100 });
    const editor = screen.getByRole("textbox", { name: "文字标注" });
    fireEvent.change(editor, { target: { value: "突破确认" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "add",
      drawing: expect.objectContaining({ tool: "text", text: "突破确认" }),
    }));
  });

  it("toggles text placement from the inline style bar without closing the editor", () => {
    const onCommand = vi.fn();
    const { canvas } = renderCanvas({ activeTool: "text", onCommand });

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 100 });
    const editor = screen.getByRole("textbox", { name: "文字标注" });
    const placementButton = screen.getByRole("button", { name: "改为自由文字" });
    fireEvent.pointerDown(placementButton, { pointerId: 1 });
    fireEvent.click(placementButton);

    expect(screen.getByRole("textbox", { name: "文字标注" })).toBe(editor);
    expect(screen.getByRole("button", { name: "改为锚定文字" })).toBeInTheDocument();
    fireEvent.change(editor, { target: { value: "固定在画布" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "add",
      drawing: expect.objectContaining({ placement: "canvas", text: "固定在画布" }),
    }));
  });

  it("selects a line and emits one replacement after its handle is dragged", () => {
    const onCommand = vi.fn();
    const onSelectDrawing = vi.fn();
    const drawing = savedDrawing({
      id: "line-1", tool: "trend-line", anchors: [
        { time: candles[0].time, price: 100 }, { time: candles[1].time, price: 120 },
      ], style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
      hidden: false, locked: false, visibleOn: "all", stage: "during-replay",
    });
    const { stage } = renderCanvas({
      activeTool: "cursor", drawings: [drawing], selectedDrawingId: "line-1", onCommand, onSelectDrawing,
    });

    const pointerDown = new MouseEvent("pointerdown", {
      bubbles: true,
      clientX: 10,
      clientY: 100,
    });
    Object.defineProperty(pointerDown, "pointerId", { value: 7 });
    const preventDefault = vi.spyOn(pointerDown, "preventDefault");
    const stopPropagation = vi.spyOn(pointerDown, "stopPropagation");
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    Object.defineProperties(stage, {
      setPointerCapture: { configurable: true, value: setPointerCapture },
      releasePointerCapture: {
        configurable: true,
        value: releasePointerCapture,
      },
    });
    const pointerMove = new MouseEvent("pointermove", {
      bubbles: true,
      clientX: 20,
      clientY: 90,
    });
    Object.defineProperty(pointerMove, "pointerId", { value: 7 });
    const pointerUp = new MouseEvent("pointerup", {
      bubbles: true,
      clientX: 20,
      clientY: 90,
    });
    Object.defineProperty(pointerUp, "pointerId", { value: 7 });
    act(() => {
      stage.dispatchEvent(pointerDown);
      stage.dispatchEvent(pointerMove);
      stage.dispatchEvent(pointerUp);
    });

    expect(onSelectDrawing).toHaveBeenCalledWith("line-1");
    expect(onSelectDrawing).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalled();
    expect(stopPropagation).toHaveBeenCalled();
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    expect(releasePointerCapture).toHaveBeenCalledWith(7);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "replace",
      drawing: expect.objectContaining({ anchors: [
        { time: candles[0].time, price: 110 }, { time: candles[1].time, price: 120 },
      ] }),
    }));
  });

  it("shows one local style bar for a selected line", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(target: Element) {
          this.callback([{ target, contentRect: { width: 360, height: 220 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
        }
        disconnect() {}
      },
    );
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: "style-line",
      tool: "trend-line",
      anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: 120 },
      ],
    });
    renderCanvas({ activeTool: "cursor", drawings: [drawing], selectedDrawingId: drawing.id, onCommand });

    await waitFor(() => expect(screen.getByRole("toolbar", { name: "编辑趋势线" })).toBeInTheDocument());
    await fireEvent.click(screen.getByRole("button", { name: "虚线" }));
    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "replace",
      drawing: expect.objectContaining({ style: expect.objectContaining({ lineStyle: "dashed" }) }),
    }));
  });

  it("leaves an overlay candidate button above a drawing clickable while retaining surface drag", () => {
    const onCommand = vi.fn();
    const onSelectDrawing = vi.fn();
    const drawing = savedDrawing({ id: "under-candidate", tool: "trend-line", anchors: [{ time: candles[0].time, price: 100 }, { time: candles[1].time, price: 110 }] });
    const { stage } = renderCanvas({ activeTool: "cursor", drawings: [drawing], selectedDrawingId: drawing.id, onCommand, onSelectDrawing });
    const setPointerCapture = vi.fn();
    Object.defineProperty(stage, "setPointerCapture", { configurable: true, value: setPointerCapture });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const button = document.createElement("button");
    const label = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    label.setAttribute("aria-label", "8月4日 买入");
    button.appendChild(label);
    dialog.appendChild(button);
    stage.appendChild(dialog);
    const selectCandidate = vi.fn();
    button.addEventListener("click", selectCandidate);
    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 10, clientY: 100 });
    Object.defineProperty(down, "pointerId", { value: 21 });
    fireEvent(label, down);
    fireEvent.pointerUp(label, { pointerId: 21, clientX: 10, clientY: 100 });
    fireEvent.click(label);
    expect(down.defaultPrevented).toBe(false);
    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(onSelectDrawing).not.toHaveBeenCalled();
    expect(onCommand).not.toHaveBeenCalled();
    expect(selectCandidate).toHaveBeenCalledTimes(1);

    const chartSurface = document.createElement("div");
    chartSurface.className = "lightweight-chart";
    const chartCanvas = document.createElement("canvas");
    chartSurface.appendChild(chartCanvas);
    stage.appendChild(chartSurface);
    fireEvent.pointerDown(chartCanvas, { pointerId: 22, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(chartCanvas, { pointerId: 22, clientX: 20, clientY: 90 });
    fireEvent.pointerUp(chartCanvas, { pointerId: 22, clientX: 20, clientY: 90 });
    expect(setPointerCapture).toHaveBeenCalledWith(22);
    expect(onSelectDrawing).toHaveBeenCalledWith(drawing.id);
    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({ type: "replace", drawing: expect.objectContaining({ id: drawing.id }) }));
  });

  it("lets a blank cursor gesture propagate to chart navigation", () => {
    const onSelectDrawing = vi.fn();
    const { stage } = renderCanvas({
      activeTool: "cursor",
      drawings: [],
      onSelectDrawing,
    });
    const setPointerCapture = vi.fn();
    Object.defineProperty(stage, "setPointerCapture", {
      configurable: true,
      value: setPointerCapture,
    });
    const pointerDown = new MouseEvent("pointerdown", {
      bubbles: true,
      clientX: 50,
      clientY: 50,
    });
    Object.defineProperty(pointerDown, "pointerId", { value: 3 });
    const preventDefault = vi.spyOn(pointerDown, "preventDefault");
    const stopPropagation = vi.spyOn(pointerDown, "stopPropagation");

    act(() => stage.dispatchEvent(pointerDown));

    expect(onSelectDrawing).toHaveBeenCalledWith(null);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopPropagation).not.toHaveBeenCalled();
    expect(setPointerCapture).not.toHaveBeenCalled();
  });

  it("cancels a captured drawing drag without emitting a replacement", () => {
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: "cancel-line",
      tool: "trend-line",
      anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: 120 },
      ],
    });
    const { stage, props } = renderCanvas({
      activeTool: "cursor",
      drawings: [drawing],
      onCommand,
    });
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    Object.defineProperties(stage, {
      setPointerCapture: { configurable: true, value: setPointerCapture },
      releasePointerCapture: {
        configurable: true,
        value: releasePointerCapture,
      },
    });

    fireEvent.pointerDown(stage, {
      pointerId: 9,
      clientX: 10,
      clientY: 100,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 9,
      clientX: 140,
      clientY: 80,
    });
    fireEvent.pointerCancel(stage, { pointerId: 9 });

    expect(setPointerCapture).toHaveBeenCalledWith(9);
    expect(releasePointerCapture).toHaveBeenCalledWith(9);
    expect(onCommand).not.toHaveBeenCalled();

    vi.mocked(props.onSelectDrawing).mockClear();
    cleanup();
    fireEvent.pointerDown(stage, {
      pointerId: 10,
      clientX: 10,
      clientY: 100,
    });
    expect(props.onSelectDrawing).not.toHaveBeenCalled();
  });

  it("cancels a drag on lost pointer capture and does not duplicate completion", () => {
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: "lost-capture-line",
      tool: "trend-line",
      anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: 120 },
      ],
    });
    const { stage } = renderCanvas({
      activeTool: "cursor",
      drawings: [drawing],
      onCommand,
    });
    Object.defineProperties(stage, {
      setPointerCapture: { configurable: true, value: vi.fn() },
      releasePointerCapture: { configurable: true, value: vi.fn() },
    });

    fireEvent.pointerDown(stage, {
      pointerId: 11,
      clientX: 10,
      clientY: 100,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 11,
      clientX: 20,
      clientY: 90,
    });
    fireEvent(stage, new Event("lostpointercapture", { bubbles: true }));
    fireEvent.pointerUp(stage, {
      pointerId: 11,
      clientX: 20,
      clientY: 90,
    });

    expect(onCommand).not.toHaveBeenCalled();
  });

  it("does not move a locked drawing", () => {
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: "locked", tool: "horizontal-line", anchors: [{ time: candles[0].time, price: 100 }],
      style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
      hidden: false, locked: true, visibleOn: "all", stage: "during-replay",
    });
    const { stage } = renderCanvas({ activeTool: "cursor", drawings: [drawing], onCommand });

    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 20, clientY: 90 });
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 20, clientY: 90 });

    expect(onCommand).not.toHaveBeenCalled();
  });

  it("opens and edits selected text from a cursor-mode stage event", () => {
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: "text-1",
      tool: "text",
      text: "原注释",
      anchors: [{ time: candles[0].time, price: 100 }],
      createdAtCursor: candles[0].time,
      style: { color: "#2f80ed", lineWidth: 1.5, opacity: 1 },
      hidden: false,
      locked: false,
      visibleOn: "all",
      stage: "during-replay",
    });
    const { stage } = renderCanvas({
      activeTool: "cursor",
      drawings: [drawing],
      selectedDrawingId: drawing.id,
      onCommand,
    }, true);

    // Actual recall DOM: the focusable workspace is outside chart-stage.
    const chartSurface = document.createElement("div");
    chartSurface.className = "lightweight-chart";
    const chartCanvas = document.createElement("canvas");
    chartSurface.appendChild(chartCanvas);
    stage.appendChild(chartSurface);
    fireEvent.pointerDown(chartCanvas, { clientX: 10, clientY: 100 });
    const editor = screen.getByRole("textbox", { name: "文字标注" });
    expect(editor).toHaveStyle({ pointerEvents: "auto" });
    fireEvent.change(editor, { target: { value: "更新注释" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "replace",
      drawing: expect.objectContaining({
        id: "text-1",
        text: "更新注释",
        createdAtCursor: candles[1].time,
      }),
    }));
  });

  it("moves an existing text drawing when the opening gesture becomes a drag", () => {
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: "drag-text",
      tool: "text",
      text: "移动我",
      anchors: [{ time: candles[0].time, price: 100 }],
      style: { color: "#2f80ed", lineWidth: 1.5, opacity: 1 },
    });
    const { stage } = renderCanvas({
      activeTool: "cursor",
      drawings: [drawing],
      onCommand,
    });

    fireEvent.pointerDown(stage, { pointerId: 15, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(stage, { pointerId: 15, clientX: 20, clientY: 90 });
    fireEvent.pointerUp(stage, { pointerId: 15, clientX: 20, clientY: 90 });

    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "replace",
      drawing: expect.objectContaining({
        id: "drag-text",
        anchors: [{ time: candles[0].time, price: 110 }],
      }),
    }));
  });

  it("prioritizes a selected anchor over an overlapping top drawing, while bodies remain topmost", () => {
    const rectangle = savedDrawing({ id: "rect", tool: "rectangle", anchors: [
      { time: candles[0].time, price: 100 }, { time: candles[1].time, price: 110 },
    ] });
    const fib = savedDrawing({ id: "fib", tool: "fibonacci", zIndex: 1, anchors: [
      { time: candles[0].time, price: 100 }, { time: candles[1].time, price: 120 },
    ] });
    const onSelectDrawing = vi.fn();
    const onCommand = vi.fn();
    const { stage } = renderCanvas({ activeTool: "cursor", drawings: [rectangle, fib], selectedDrawingId: "rect", onSelectDrawing, onCommand });
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 20, clientY: 95 });
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 20, clientY: 95 });
    expect(onSelectDrawing).toHaveBeenLastCalledWith("rect");
    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({ type: "replace", drawing: expect.objectContaining({ id: "rect", anchors: [expect.objectContaining({ price: 105 }), rectangle.anchors[1]] }) }));
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 45, clientY: 100 });
    expect(onSelectDrawing).toHaveBeenLastCalledWith("fib");
  });

  it("moves a whole drawing in time and price with one replacement command", () => {
    const onCommand = vi.fn();
    const start = Date.parse("2026-01-01T00:00:00.000Z");
    const day = 86_400_000;
    const coordinateAdapter = {
      timeToX: (time: string) => ((Date.parse(time) - start) / day + 1) * 10,
      priceToY: (price: number) => 200 - price,
      xToTime: (x: number) => new Date(start + (x / 10 - 1) * day).toISOString(),
      yToPrice: (y: number) => 200 - y,
    };
    const drawing = savedDrawing({
      id: "move-line", tool: "trend-line", anchors: [
        { time: "2026-01-01T00:00:00.000Z", price: 100 },
        { time: "2026-01-03T00:00:00.000Z", price: 120 },
      ], style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
      hidden: false, locked: false, visibleOn: "all", stage: "during-replay",
    });
    const { stage } = renderCanvas({
      activeTool: "cursor",
      cursor: "2026-01-05T00:00:00.000Z",
      candles: [
        candles[0],
        { ...candles[1], time: "2026-01-03T00:00:00.000Z" },
        { ...candles[1], time: "2026-01-05T00:00:00.000Z" },
      ],
      drawings: [drawing],
      coordinateAdapter,
      onCommand,
    });

    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 20, clientY: 90 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 50, clientY: 70 });
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 50, clientY: 70 });

    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "replace",
      drawing: expect.objectContaining({ anchors: [
        { time: "2026-01-03T00:00:00.000Z", price: 120 },
        { time: "2026-01-05T00:00:00.000Z", price: 140 },
      ] }),
    }));
  });

  it.each([
    ["long-risk-reward", 80, 80, 140],
    ["short-risk-reward", 120, 120, 60],
  ] as const)("normalizes a reversed %s creation drag and defaults the target to 2R", (tool, endY, stop, target) => {
    const onCommand = vi.fn();
    const { canvas } = renderCanvas({ activeTool: tool, onCommand });

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 100 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 40, clientY: endY });

    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "add",
      drawing: expect.objectContaining({
        tool,
        anchors: [
          expect.objectContaining({ price: 100 }),
          expect.objectContaining({ price: stop }),
          expect.objectContaining({ price: target }),
        ],
      }),
    }));
  });

  it.each([
    ["long-risk-reward", "risk", 108],
    ["long-risk-reward", "reward", 90],
    ["short-risk-reward", "risk", 92],
    ["short-risk-reward", "reward", 115],
  ] as const)("selects the painted %s %s fill beyond its anchor line", (tool, _fill, y) => {
    const onSelectDrawing = vi.fn();
    const drawing = savedDrawing({
      id: `${tool}-fill-hit`,
      tool,
      anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: tool === "long-risk-reward" ? 90 : 110 },
        { time: candles[1].time, price: tool === "long-risk-reward" ? 120 : 80 },
      ],
    });
    const { stage } = renderCanvas({
      activeTool: "cursor",
      drawings: [drawing],
      onSelectDrawing,
    });

    // x=90 is past both anchor x coordinates (80), but remains inside the
    // renderer's minimum 110px fill width from x=10 to x=120.
    fireEvent.pointerDown(stage, { pointerId: 41, clientX: 90, clientY: y });

    expect(onSelectDrawing).toHaveBeenCalledWith(drawing.id);
  });

  it("rejects a zero-risk creation without changing tools or emitting a command", () => {
    const onCommand = vi.fn();
    const { canvas } = renderCanvas({
      activeTool: "long-risk-reward",
      onCommand,
    });

    fireEvent.pointerDown(canvas, {
      pointerId: 12,
      clientX: 10,
      clientY: 100,
    });
    fireEvent.pointerUp(canvas, {
      pointerId: 12,
      clientX: 80,
      clientY: 100,
    });

    expect(onCommand).not.toHaveBeenCalled();
    expect(canvas.parentElement).toHaveClass("drawing-mode");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "止损价不能等于入场价",
    );
  });

  it("rejects a zero-risk stop-handle edit without emitting replace", () => {
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: "zero-risk-edit",
      tool: "long-risk-reward",
      anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: 90 },
        { time: candles[1].time, price: 120 },
      ],
    });
    const { stage } = renderCanvas({
      activeTool: "cursor",
      drawings: [drawing],
      onCommand,
    });

    fireEvent.pointerDown(stage, {
      pointerId: 13,
      clientX: 80,
      clientY: 110,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 13,
      clientX: 80,
      clientY: 100,
    });
    fireEvent.pointerUp(stage, {
      pointerId: 13,
      clientX: 80,
      clientY: 100,
    });

    expect(onCommand).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "止损价不能等于入场价",
    );
  });

  it.each([
    ["long-risk-reward", 100, 90, 120],
    ["short-risk-reward", 100, 110, 80],
  ] as const)(
    "formats complete localized %s metrics",
    (tool, entry, stop, target) => {
      const drawing = savedDrawing({
        id: `${tool}-label`,
        tool,
        anchors: [
          { time: candles[0].time, price: entry },
          { time: candles[1].time, price: stop },
          { time: candles[1].time, price: target },
        ],
      });

      expect(
        formatRiskRewardLabel(drawing, "1000", "HKD"),
      ).toBe(
        "风险距离 10.00 (10.00%) · 收益距离 20.00 (20.00%) · 2.00R · 计划风险 HK$1,000.00 · 潜在收益 HK$2,000.00 · 建议数量 100",
      );
    },
  );

  it("uses the instrument currency instead of a dollar literal", () => {
    const drawing = savedDrawing({
      id: "jpy-risk-label",
      tool: "long-risk-reward",
      anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: 90 },
        { time: candles[1].time, price: 120 },
      ],
    });

    const label = formatRiskRewardLabel(drawing, "1000", "JPY");
    expect(label).toContain("计划风险 JP¥1,000.00");
    expect(label).toContain("潜在收益 JP¥2,000.00");
    expect(label).not.toContain("$");
  });

  it("renders complete risk/reward values as contained stacked lines on a compact canvas", async () => {
    const fillText = vi.fn();
    const measureText = vi.fn((text: string) => ({
      width: text.length * 6,
    })) as unknown as CanvasRenderingContext2D["measureText"];
    const context = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      setLineDash: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      strokeRect: vi.fn(),
      fillText,
      measureText,
      globalAlpha: 1,
      strokeStyle: "",
      fillStyle: "",
      lineWidth: 1,
      font: "",
    } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context,
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(
          private readonly callback: ResizeObserverCallback,
        ) {}
        observe(target: Element) {
          this.callback(
            [
              {
                target,
                contentRect: {
                  width: 180,
                  height: 150,
                },
              } as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );
    const drawing = savedDrawing({
      id: "compact-risk-label",
      tool: "long-risk-reward",
      anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: 90 },
        { time: candles[1].time, price: 120 },
      ],
    });

    renderCanvas({
      drawings: [drawing],
      plannedRiskAmount: "1000",
      currency: "HKD",
    });

    await waitFor(() => expect(fillText.mock.calls.length).toBeGreaterThan(1));
    const renderedText = fillText.mock.calls
      .map(([text]) => String(text))
      .join("\n");
    for (const required of [
      "入场 100.00",
      "止损 90.00",
      "目标 120.00",
      "计划风险 HK$1,000.00",
      "建议数量 100",
      "潜在收益 HK$2,000.00",
      "2.00R",
    ]) {
      expect(renderedText).toContain(required);
    }
    for (const [text, x, y] of fillText.mock.calls) {
      expect(Number(x)).toBeGreaterThanOrEqual(0);
      expect(Number(y)).toBeGreaterThanOrEqual(0);
      expect(Number(x) + String(text).length * 6).toBeLessThanOrEqual(180);
      expect(Number(y)).toBeLessThanOrEqual(150);
    }
  });

  it.each([
    ["long-risk-reward", 90, 110, 90, 120],
    ["short-risk-reward", 110, 90, 110, 80],
  ] as const)("keeps %s canonical when its stop handle crosses entry", (tool, initialStop, crossedStop, expectedStop, target) => {
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: `${tool}-1`, tool, anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: initialStop },
        { time: candles[1].time, price: target },
      ], style: { color: "#2f80ed", lineWidth: 1.5, opacity: 1 },
      hidden: false, locked: false, visibleOn: "all", stage: "during-replay",
    });
    const { stage } = renderCanvas({
      activeTool: "cursor", drawings: [drawing], selectedDrawingId: drawing.id, onCommand,
    });

    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 80, clientY: 200 - initialStop });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 80, clientY: 200 - crossedStop });
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 80, clientY: 200 - crossedStop });

    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "replace",
      drawing: expect.objectContaining({ anchors: [
        expect.objectContaining({ price: 100 }),
        expect.objectContaining({ price: expectedStop }),
        expect.objectContaining({ price: target }),
      ] }),
    }));
  });

  it.each([
    ["long-risk-reward", 90, 120, 80, 120],
    ["short-risk-reward", 110, 80, 120, 80],
  ] as const)("keeps %s canonical when its target handle crosses entry", (tool, stop, initialTarget, crossedTarget, expectedTarget) => {
    const onCommand = vi.fn();
    const drawing = savedDrawing({
      id: `${tool}-target`, tool, anchors: [
        { time: candles[0].time, price: 100 },
        { time: candles[1].time, price: stop },
        { time: candles[1].time, price: initialTarget },
      ], style: { color: "#2f80ed", lineWidth: 1.5, opacity: 1 },
      hidden: false, locked: false, visibleOn: "all", stage: "during-replay",
    });
    const { stage } = renderCanvas({
      activeTool: "cursor", drawings: [drawing], selectedDrawingId: drawing.id, onCommand,
    });

    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 80, clientY: 200 - initialTarget });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 80, clientY: 200 - crossedTarget });
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 80, clientY: 200 - crossedTarget });

    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "replace",
      drawing: expect.objectContaining({ anchors: [
        expect.objectContaining({ price: 100 }),
        expect.objectContaining({ price: stop }),
        expect.objectContaining({ price: expectedTarget }),
      ] }),
    }));
  });
});
