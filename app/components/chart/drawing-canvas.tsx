"use client";

import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Lock, Pencil, Trash2, Unlock } from "lucide-react";

import type { DrawingCommand } from "../../lib/chart/drawing-commands";
import {
  isPointNearAnchorHandle,
  isPointNearRectangleEdge,
  isPointNearRotatedRectangleEdge,
  isPointNearSegment,
  fibonacciLevels,
  parallelChannelGeometry,
  rayEndpoint,
  rotatedRectangleGeometry,
  type ProjectedPoint,
} from "../../lib/chart/drawing-geometry";
import type {
  DrawingAnchor,
  DrawingTool,
  NormalizedDrawing,
} from "../../lib/chart/drawings";
import {
  calculateRiskReward,
  validateDrawing,
} from "../../lib/chart/drawings";
import { containingCandleTime, priceRangeForCandles } from "../../lib/chart/chart-scale";
import {
  canvasMonoFont,
  canvasTextFont,
  textCardGeometry,
  textCardLayout,
  textCardLayoutOptions,
  textLayout,
} from "../../lib/chart/text-geometry";
import type { Candle } from "../../lib/market/types";
import { formatUnsignedLibraryMoney } from "../library/library-money";
import { routePriceLeaders } from "./price-leaders";
import { priceEditorFrame } from "./price-editor-frame";
import { anchorBounds, contains, narrowLegend, placeBox, resolvePriceBoxes, type PriceBox, type ScreenBox } from "./price-boxes";

const NO_BADGES: readonly ScreenBox[] = [];
const noBadgeSubscription = () => () => {};

type Props = {
  episodeId: string;
  candles: Candle[];
  cursor: string;
  drawings: NormalizedDrawing[];
  selectedDrawingId: string | null;
  activeTool: DrawingTool;
  plannedRiskAmount: string | undefined;
  currency: string;
  onSelectDrawing: (id: string | null) => void;
  onCommand: (command: DrawingCommand) => void;
  coordinateAdapter?: ChartCoordinateAdapter;
  coordinateVersion?: number;
  /** Defaults to anchored text for compatibility with existing callers. */
  defaultTextPlacement?: "canvas" | "anchor";
  /** Replay charts may draw into unrevealed blank space without adding data. */
  allowFutureAnchors?: boolean;
  /** ReplayChart enables the v1 multiline editor; legacy embedders keep Enter-to-save. */
  multilineText?: boolean;
  recallEditor?: boolean;
  executionBadges?: readonly ScreenBox[];
  badgeStore?: {
    getSnapshot: () => readonly ScreenBox[];
    subscribe: (notify: () => void) => () => void;
  };
  drawingsReadOnly?: boolean;
  /** Interactive plot bounds exclude the right price axis and bottom time axis. */
  plotBounds?: ChartPlotBounds;
};

type CanvasSize = { width: number; height: number };
export type ChartPlotBounds = CanvasSize;
type DragState = {
  drawing: NormalizedDrawing;
  anchorIndex: number | null;
  textCard: boolean;
  clickEditor?: TextEditor;
  originPoint: ProjectedPoint;
};
type TextEditor = {
  anchor: DrawingAnchor;
  x: number;
  y: number;
  drawing?: NormalizedDrawing;
  value: string;
  placement: "canvas" | "anchor";
  /** Coordinates are optional so editing a legacy anchored Text cannot
   * silently migrate it into a canvas-positioned card. */
  canvasX?: number;
  canvasY?: number;
  textWidth: number;
  fontSize: 12 | 14 | 16 | 18 | 20 | 24 | 32;
  background: string;
  color: string;
};
type DrawingDraft = Omit<
  NormalizedDrawing,
  "version" | "episodeId" | "name" | "zIndex" | "createdAtCursor"
> & {
  name?: string;
};
type GestureHandlers = {
  activeTool: DrawingTool;
  pointerDown: (clientX: number, clientY: number, pointerType?: string) => boolean;
  pointerMove: (clientX: number, clientY: number) => void;
  pointerUp: (clientX: number, clientY: number) => void;
  pointerCancel: () => void;
  doubleClick: (event: MouseEvent) => void;
};

export type ChartCoordinateAdapter = {
  timeToX: (time: string) => number | null;
  priceToY: (price: number) => number | null;
  xToTime: (x: number) => string | null;
  yToPrice: (y: number) => number | null;
};

const FALLBACK_ADAPTER_VERSION = 0;
const DEFAULT_TEXT_CARD_BACKGROUND = "rgba(16, 23, 34, 0.86)";
const DEFAULT_TEXT_COLOR = "#e7edf6";
const DEFAULT_TEXT_AUXILIARY_COLOR = "#2f80ed";
const DEFAULT_TEXT_CARD_NUMBER_COLOR = "#c6d2e3";
const EDITOR_MIN_WIDTH = 220;
const EDITOR_STYLE_BAR_HEIGHT = 36;
const EDITOR_TOUCH_STYLE_BAR_HEIGHT = 44;
const EDITOR_HINT_HEIGHT = 18;
const EDITOR_VERTICAL_GAP = 2;
const DRAWING_STYLE_COLORS = [
  { value: "#2f80ed", label: "蓝" },
  { value: "#e7edf6", label: "白" },
  { value: "#f3ba2f", label: "金" },
  { value: "#ef5350", label: "红" },
  { value: "#26a69a", label: "青" },
  { value: "#ab7cf6", label: "紫" },
] as const;
// Avoid turning a chart redraw into an unbounded all-pairs layout pass. Real
// review charts contain only a handful of anchored cards; dense outliers keep
// their persisted layout and remain fully interactive instead.
const MAX_TEXT_CARD_AVOIDANCE_CANDIDATES = 48;
const TEXT_CARD_HANDLE_SIZE = 6;
// Includes the textarea's 3px vertical padding and 1px borders. Keeping this
// explicit prevents a large font from being clipped to a half line by the
// grid row's min-height.
const EDITOR_TEXTAREA_VERTICAL_INSET = 8;

// A label pinned to the pane edge without its price anchor can be mistaken
// for the price of another drawing. Use the same rule for paint and picking.
function isPriceTool(tool: DrawingTool) {
  return tool === "price-label" || tool === "price-note";
}

// Used only for stationary prices. Keep all boxes in the clipping map even
// when the dirty rectangle misses their ink, handles and routed leaders.
function staticPriceBounds(context: CanvasRenderingContext2D, drawing: NormalizedDrawing,
  box: PriceBox, anchor: ProjectedPoint) {
  let left = box.x, top = box.y, right = box.x + box.w, bottom = box.y + box.h;
  const include = ({ x, y }: ProjectedPoint) => {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  };
  include(anchor);
  include(box.tail);
  box.leader.forEach(include);

  // The layout estimates glyph widths. Measure once per projection using the
  // same alignment and baselines as paintPriceBox. Missing metrics yield NaN
  // and opt this drawing back into every clipped paint.
  const ink = (text: string, x: number, y: number) => {
    const m = context.measureText(text);
    include({ x: x - m.actualBoundingBoxLeft, y: y - m.actualBoundingBoxAscent });
    include({ x: x + m.actualBoundingBoxRight, y: y + m.actualBoundingBoxDescent });
  };
  context.save();
  if (box.lines.length) {
    context.textAlign = "start";
    context.font = canvasMonoFont(12);
    ink(box.label, box.x + 10, box.y + 17);
    context.font = canvasTextFont(12, 500);
    box.lines.forEach((line, i) => ink(line, box.x + 10, box.y + 36 + i * 18));
  } else {
    context.textAlign = "center";
    context.font = canvasMonoFont(12, 500);
    ink(box.label, box.center.x, box.center.y + 4);
  }
  context.restore();
  const pad = 12 + drawing.style.lineWidth; // 10px pointer base, stroke and antialiasing
  if (![left, top, right, bottom, pad].every(Number.isFinite)) return;
  return { left: left - pad, top: top - pad, right: right + pad, bottom: bottom + pad };
}

function paintPriceBox(context: CanvasRenderingContext2D, drawing: NormalizedDrawing,
  anchor: ProjectedPoint, box: PriceBox, legend?: ScreenBox, editor?: ScreenBox) {
  if (!box.pointed) {
    // Clip only the leader. The precise anchor can sit in the gap between
    // the quote and the moving-average legend.
    const clipLeader = legend && anchor.y < legend.h;
    if (clipLeader) {
      context.save();
      context.beginPath();
      context.rect(0, legend.h, legend.w, context.canvas.height);
      context.clip();
    }
    context.beginPath();
    context.moveTo(anchor.x, anchor.y);
    for (const bend of box.leader.slice(1)) context.lineTo(bend.x, bend.y);
    // A fine contrast edge separates the leader and the actual price point
    // from wicks, grid lines and neighbouring execution connectors.
    const ink = context.strokeStyle, width = context.lineWidth;
    context.lineJoin = "round";
    context.strokeStyle = "#0c1420";
    context.lineWidth = width + 2;
    context.stroke();
    context.strokeStyle = ink;
    context.lineWidth = width;
    context.stroke();
    if (clipLeader) context.restore();
    context.beginPath();
    context.arc(anchor.x, anchor.y, 3, 0, Math.PI * 2);
    context.strokeStyle = "#0c1420";
    context.lineWidth = 2;
    context.stroke();
    context.strokeStyle = ink;
    context.lineWidth = width;
    context.fill();
  }
  if (editor) return;
  context.beginPath();
  context.roundRect(box.x, box.y, box.w, box.h, 4);
  if (box.lines.length) {
    context.setLineDash([]);
    context.fillStyle = "#142134";
    context.fill();
    context.lineWidth = 1;
    context.stroke();
    context.fillStyle = drawing.style.color;
    context.font = canvasMonoFont(12);
    context.textAlign = "start";
    context.fillText(box.label, box.x + 10, box.y + 17);
    context.fillStyle = "#edf2fa";
    context.font = canvasTextFont(12, 500);
    box.lines.forEach((line, i) => context.fillText(line, box.x + 10, box.y + 36 + i * 18, box.w - 20));
    return;
  }
  if (box.pointed) {
    const base = box.tail;
    context.moveTo(anchor.x, anchor.y);
    context.lineTo(base.x, base.y);
    context.lineTo(base.x + (box.left ? -10 : 10), base.y);
    context.closePath();
  }
  context.fill();
  const color = parseInt(drawing.style.color.slice(1), 16);
  const brightness = (color >> 16) * 0.299 + ((color >> 8) & 255) * 0.587 + (color & 255) * 0.114;
  context.fillStyle = brightness > 142 ? "#101722" : "#ffffff";
  context.font = canvasMonoFont(12, 500);
  context.textAlign = "center";
  context.fillText(box.label, box.center.x, box.center.y + 4);
  context.textAlign = "start";
}

function drawingHandles(tool: DrawingTool, points: ProjectedPoint[]) {
  const [a, b, c] = points;
  if (tool === "rotated-rectangle" && c) return rotatedRectangleGeometry(a, b, c);
  if (tool === "rectangle" && b) return [a, b, { x: a.x, y: b.y }, { x: b.x, y: a.y }];
  // A price label is itself the second handle, so keep the number legible.
  if (tool === "price-note") return [a];
  return points;
}

function paintArrow(context: CanvasRenderingContext2D, start: ProjectedPoint, tip: ProjectedPoint) {
  const dx = tip.x - start.x;
  const dy = tip.y - start.y;
  const length = Math.hypot(dx, dy);
  if (!length) return;
  // Short arrows shrink with their anchors. Stop the shaft inside the filled
  // head so its stroke never projects beyond the pointed end.
  const scale = Math.min(1, (8 + 2 * context.lineWidth) / length);
  const hx = dx * scale;
  const hy = dy * scale;
  const base = { x: tip.x - hx, y: tip.y - hy };
  context.beginPath();
  context.moveTo(start.x, start.y);
  context.lineTo(base.x + hx * 0.25, base.y + hy * 0.25);
  context.stroke();
  context.beginPath();
  context.moveTo(tip.x, tip.y);
  context.lineTo(base.x - hy * 0.42, base.y + hx * 0.42);
  context.lineTo(base.x + hy * 0.42, base.y - hx * 0.42);
  context.fill();
}

export function paintDrawingScene(
  context: CanvasRenderingContext2D,
  { width, height, drawings, pointFor, pointForDrawing, plannedRiskAmount, currency,
    selectedDrawingId = null, preview = null, expandedTextIds, plotWidth, plotHeight, executionBadges = NO_BADGES, priceObstacles = executionBadges, noteEditing, livePrices, clippedText }: {
    livePrices?: ReadonlyMap<string, PriceBox>;
    priceObstacles?: readonly ScreenBox[];
    noteEditing?: { id: string; frame: ScreenBox };
    executionBadges?: readonly ScreenBox[];
    width: number; height: number; drawings: readonly NormalizedDrawing[];
    pointFor: (anchor: DrawingAnchor) => ProjectedPoint;
    pointForDrawing: (drawing: NormalizedDrawing) => ProjectedPoint;
    plannedRiskAmount?: string; currency: string;
    selectedDrawingId?: string | null; preview?: NormalizedDrawing | null;
    expandedTextIds?: ReadonlySet<string>;
    /** Optional real plot bounds; the backing canvas remains width × height. */
    plotWidth?: number; plotHeight?: number;
    /** Reuse the full-scene text layout during a clipped drag repaint. */
    clippedText?: TextScene;
  },
  includeSelection = false,
  renderPreview = false,
) {
    const visibleDrawings = renderPreview && preview
      ? drawings.some(item => item.id === preview.id)
        ? drawings.map((item) => item.id === preview.id ? preview : item)
        : [...drawings, preview]
      : drawings;
    const cardNumberById = clippedText?.numbers ?? textCardNumbers(visibleDrawings);
    const textCardGeometries = clippedText?.cards ?? resolveTextCardGeometries({
      drawings: visibleDrawings,
      width,
      height,
      plotWidth,
      plotHeight,
      pointFor,
      pointForDrawing,
      expandedTextIds,
    });
    const hasPlotClip = Number.isFinite(plotWidth) && Number.isFinite(plotHeight) &&
      (plotWidth ?? 0) > 0 && (plotHeight ?? 0) > 0 &&
      typeof context.save === "function" &&
      typeof context.restore === "function" &&
      typeof context.beginPath === "function" &&
      typeof context.rect === "function" &&
      typeof context.clip === "function";
    const plot = {
      width: hasPlotClip ? Math.min(width, plotWidth!) : width,
      height: hasPlotClip ? Math.min(height, plotHeight!) : height,
    };
    const moving = renderPreview && preview && isPriceTool(preview.tool) ? preview.id : undefined;
    const layout = livePrices && !moving ? livePrices
      : resolvePriceBoxes(visibleDrawings, pointFor, plot, priceObstacles, livePrices, moving);
    const prices = includeSelection && noteEditing
      ? routePriceLeaders(layout, priceObstacles, plot, layout, noteEditing) : layout;
    for (const drawing of visibleDrawings) {
      if (
        drawing.hidden ||
        (drawing.anchors.length === 0 &&
          !(drawing.tool === "text" && drawing.placement === "canvas"))
      ) continue;
      const points = drawing.anchors.map(pointFor);
      const box = prices.get(drawing.id);
      if (isPriceTool(drawing.tool) && !box) continue;
      const primaryPoint = drawing.tool === "text" ? pointForDrawing(drawing) : points[0];
      if (drawing.tool === "text") points[0] = primaryPoint;
      const clippedNonText = drawing.tool !== "text" && hasPlotClip;
      if (clippedNonText) {
        context.save();
        context.beginPath();
        context.rect(0, 0, Math.min(width, plotWidth!), Math.min(height, plotHeight!));
        if (box) {
          // Keep leaders and selection rings out of other labels as well.
          for (const b of executionBadges) context.rect(b.x, b.y, b.w, b.h);
          for (const [id, other] of prices) {
            if (other === box) continue;
            const b = includeSelection && id === noteEditing?.id ? noteEditing.frame : other;
            context.rect(b.x, b.y, b.w, b.h);
          }
          context.clip("evenodd");
        } else context.clip();
      }
      context.globalAlpha = drawing.style.opacity;
      context.strokeStyle = drawing.style.color;
      context.fillStyle = drawing.style.color;
      context.lineWidth = drawing.style.lineWidth;
      context.setLineDash(drawing.style.lineStyle === "dashed" ? [6, 4] : []);
      if (drawing.tool === "arrow" && points[1]) paintArrow(context, points[0], points[1]);
      if ((drawing.tool === "trend-line" || drawing.tool === "measure") && points[1]) {
        context.beginPath(); context.moveTo(points[0].x, points[0].y); context.lineTo(points[1].x, points[1].y); context.stroke();
        if (drawing.tool === "measure") { context.font = canvasMonoFont(11); context.fillText(`${Math.abs(drawing.anchors[1].price - drawing.anchors[0].price).toFixed(2)}`, points[1].x + 6, points[1].y - 6); }
      }
      if (drawing.tool === "ray" && points[1]) {
        const rayEnd = rayEndpoint(points[0], points[1], hasPlotClip ? Math.min(width, plotWidth!) : width, hasPlotClip ? Math.min(height, plotHeight!) : height);
        context.beginPath(); context.moveTo(points[0].x, points[0].y); context.lineTo(rayEnd.x, rayEnd.y); context.stroke();
      }
      if (drawing.tool === "rectangle" && points[1]) { context.strokeRect(points[0].x, points[0].y, points[1].x - points[0].x, points[1].y - points[0].y); }
      if (drawing.tool === "rotated-rectangle" && points[1] && points[2]) {
        const corners = rotatedRectangleGeometry(points[0], points[1], points[2]);
        context.beginPath();
        context.moveTo(corners[0].x, corners[0].y);
        for (const corner of corners.slice(1)) context.lineTo(corner.x, corner.y);
        context.closePath?.();
        context.stroke();
      }
      if (drawing.tool === "parallel-channel" && points[1] && points[2]) {
        const channel = parallelChannelGeometry(points[0], points[1], points[2]);
        for (const [start, end] of [channel.base, channel.parallel]) {
          context.beginPath(); context.moveTo(start.x, start.y); context.lineTo(end.x, end.y); context.stroke();
        }
      }
      if (drawing.tool === "fibonacci" && points[1]) {
        context.setLineDash([5, 4]);
        for (const level of fibonacciLevels(points[0], points[1])) {
          context.beginPath(); context.moveTo(0, level.y); context.lineTo(width, level.y); context.stroke();
          context.setLineDash([]);
          context.font = canvasMonoFont(10);
          context.fillText(`${(level.ratio * 100).toFixed(1)}%`, Math.min(width - 42, Math.max(3, points[0].x + 5)), level.y - 3);
          context.setLineDash([5, 4]);
        }
      }
      if (drawing.tool === "vertical-line") { context.setLineDash(drawing.style.lineStyle === "solid" ? [] : [6, 5]); context.beginPath(); context.moveTo(points[0].x, 0); context.lineTo(points[0].x, height); context.stroke(); }
      if (drawing.tool === "horizontal-line") {
        const rightBoundary = hasPlotClip ? Math.min(width, plotWidth!) : width;
        context.setLineDash(drawing.style.lineStyle === "solid" ? [] : [6, 5]); context.beginPath(); context.moveTo(0, points[0].y); context.lineTo(rightBoundary, points[0].y); context.stroke();
      }
      if (box) {
        paintPriceBox(context, drawing, points[0], box,
          hasPlotClip && priceObstacles !== executionBadges ? narrowLegend(plot)[0] : undefined,
          includeSelection && drawing.id === noteEditing?.id ? noteEditing.frame : undefined);
      }
      if (drawing.tool === "text") {
        const fontSize = drawing.fontSize ?? 14;
        const resolved = textCardGeometries.get(drawing.id);
        // Legacy anchored cards intentionally retain their old geometry. New
        // normalized cards are constrained to the actual plot pane while the
        // backing canvas and stored coordinates remain unchanged.
        const layout = resolved?.layout ?? textCardLayout(
          drawing.text ?? "关键位",
          drawing.textWidth ?? 180,
          fontSize,
          width,
        );
        const anchorPoint = drawing.anchors[0]
          ? pointFor(drawing.anchors[0])
          : primaryPoint;
        const geometry = resolved?.geometry ?? {
          x: primaryPoint.x,
          y: primaryPoint.y,
          width: layout.width,
          height: layout.height,
          anchor: anchorPoint,
          connectorStart: anchorPoint,
          connectorEnd: anchorPoint,
        };
        const hasAnchoredCard =
          drawing.placement !== "canvas" &&
          drawing.anchors.length > 0 &&
          Number.isFinite(drawing.canvasX) &&
          Number.isFinite(drawing.canvasY);
        const auxiliaryColor = drawing.style.color === DEFAULT_TEXT_COLOR
          ? DEFAULT_TEXT_AUXILIARY_COLOR
          : drawing.style.color;
        const cardNumberColor = drawing.style.color === DEFAULT_TEXT_COLOR
          ? DEFAULT_TEXT_CARD_NUMBER_COLOR
          : drawing.style.color;
        if (
          hasAnchoredCard &&
          (geometry.connectorStart.x !== geometry.connectorEnd.x ||
            geometry.connectorStart.y !== geometry.connectorEnd.y) &&
          typeof context.beginPath === "function" &&
          typeof context.moveTo === "function" &&
          typeof context.lineTo === "function" &&
          typeof context.stroke === "function"
        ) {
          context.save?.();
          context.globalAlpha = drawing.style.opacity * 0.72;
          context.strokeStyle = auxiliaryColor;
          context.lineWidth = 1;
          context.setLineDash([]);
          context.beginPath();
          context.moveTo(geometry.connectorStart.x, geometry.connectorStart.y);
          context.lineTo(geometry.connectorEnd.x, geometry.connectorEnd.y);
          context.stroke();
          context.restore?.();
        }
        const textWidth = geometry.width;
        const boxHeight = geometry.height;
        if (drawing.background && drawing.background !== "transparent") {
          context.fillStyle = drawing.background;
          context.fillRect(geometry.x, geometry.y, textWidth, boxHeight);
        }
        if (
          hasAnchoredCard &&
          typeof context.strokeRect === "function"
        ) {
          context.strokeStyle = auxiliaryColor;
          context.lineWidth = 1;
          context.strokeRect(geometry.x, geometry.y, textWidth, boxHeight);
        }
        const cardNumber = cardNumberById.get(drawing.id);
        if (hasAnchoredCard && cardNumber !== undefined) {
          context.fillStyle = cardNumberColor;
          context.font = canvasMonoFont(12, 600);
          context.fillText(String(cardNumber), geometry.x + Math.max(4, textWidth - 18), geometry.y + 14);
        }
        context.fillStyle = drawing.style.color;
        context.font = canvasTextFont(fontSize);
        layout.lines.forEach((line, index) => context.fillText(line, geometry.x + textCardLayoutOptions.horizontalPadding, geometry.y + fontSize + index * layout.lineHeight));
      }
      if (drawing.tool === "long-risk-reward" || drawing.tool === "short-risk-reward") {
        const fills = riskRewardFillGeometry(points);
        if (fills) {
          context.globalAlpha = 0.2;
          context.fillStyle = "#ef5350";
          context.fillRect(fills.risk.left, fills.risk.top, fills.risk.right - fills.risk.left, fills.risk.bottom - fills.risk.top);
          context.fillStyle = "#26a69a";
          context.fillRect(fills.reward.left, fills.reward.top, fills.reward.right - fills.reward.left, fills.reward.bottom - fills.reward.top);
          context.globalAlpha = 0.95; context.fillStyle = "#e6edf7"; context.font = canvasMonoFont(10);
          const lines = riskRewardLabelLines(drawing, plannedRiskAmount, currency);
          const lineHeight = 13;
          const widestLine = Math.max(...lines.map((line) => canvasTextMeasure(context, line)), 0);
          const labelX = Math.min(Math.max(fills.risk.left + 8, 4), Math.max(4, width - widestLine - 4));
          const labelY = Math.min(Math.max(points[0].y - 8, 12), Math.max(12, height - (lines.length - 1) * lineHeight - 4));
          lines.forEach((line, index) => context.fillText(line, labelX, labelY + index * lineHeight));
        }
      }
      const circular = Boolean(box) || drawing.tool === "ray";
      if (includeSelection && (drawing.id === selectedDrawingId || (circular && renderPreview && drawing === preview))) {
        context.fillStyle = "#ffffff";
        if (circular) {
          context.setLineDash([]);
          context.strokeStyle = "#307ef0";
          context.lineWidth = 1.75;
        }
        for (const point of drawingHandles(drawing.tool, points)) {
          if (circular) {
            context.beginPath();
            context.arc(point.x, point.y, 4.25, 0, Math.PI * 2);
            context.fill();
            context.stroke();
          } else {
            context.fillRect(point.x - 3, point.y - 3, 6, 6);
          }
        }
      }
      if (clippedNonText) context.restore();
      // Keep compatibility with lightweight test canvases that only expose
      // the drawing primitives used by the legacy renderer.
      context.globalAlpha = 1;
    }
}

export type DrawingCanvasHandle = {
  /** Render the visible drawings without selection/editor controls. */
  captureOverlay(scale?: number): Promise<HTMLCanvasElement>;
  /** Commit a focused editor before a caller captures the chart. */
  commitText(): void;
  /** Snapshot view-only expand/collapse state for canonical capture. */
  getExpandedTextIds(): string[];
};

function drawingId() {
  return `drawing-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function canvasTextMeasure(context: CanvasRenderingContext2D, value: string) {
  return typeof context.measureText === "function"
    ? context.measureText(value).width
    : value.length * 7;
}

type ResolvedTextCardGeometry = {
  layout: ReturnType<typeof textCardLayout>;
  geometry: ReturnType<typeof textCardGeometry>;
  handlePoint: ProjectedPoint;
};

type TextCardGeometryResolutionOptions = {
  drawings: readonly NormalizedDrawing[];
  width: number;
  height: number;
  plotWidth?: number;
  plotHeight?: number;
  pointFor: (anchor: DrawingAnchor) => ProjectedPoint;
  pointForDrawing: (drawing: NormalizedDrawing) => ProjectedPoint;
  expandedTextIds?: ReadonlySet<string>;
};

function textCardRectanglesOverlap(
  left: Pick<ReturnType<typeof textCardGeometry>, "x" | "y" | "width" | "height">,
  right: Pick<ReturnType<typeof textCardGeometry>, "x" | "y" | "width" | "height">,
) {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  );
}

function textCardHandleRect(point: ProjectedPoint) {
  const halfSize = TEXT_CARD_HANDLE_SIZE / 2;
  return {
    x: point.x - halfSize,
    y: point.y - halfSize,
    width: TEXT_CARD_HANDLE_SIZE,
    height: TEXT_CARD_HANDLE_SIZE,
  };
}

function textCardGeometryAt(
  entry: ResolvedTextCardGeometry,
  x: number,
  y: number,
  plotWidth: number,
  plotHeight: number,
) {
  return textCardGeometry(
    entry.geometry.anchor,
    { x, y },
    entry.layout,
    plotWidth,
    plotHeight,
  );
}

function compactShortTextCardLayout(
  drawing: NormalizedDrawing,
  entry: ResolvedTextCardGeometry,
  plotWidth: number,
  plotHeight: number,
) {
  const fontSize = drawing.fontSize ?? 14;
  const text = drawing.text ?? "关键位";
  // A single-line card has no expand control to reserve. Keep the persisted
  // width exactly as the user's style preference and remove only the unused
  // bottom control lane that otherwise makes colliding cards taller than the
  // visible text.
  const layout = textCardLayout(
    text,
    drawing.textWidth ?? 180,
    fontSize,
    plotWidth,
    false,
    Number.POSITIVE_INFINITY,
    0,
    0,
  );
  return {
    layout,
    handlePoint: entry.handlePoint,
    geometry: textCardGeometryAt(
      { ...entry, layout },
      entry.geometry.x,
      entry.geometry.y,
      plotWidth,
      plotHeight,
    ),
  } satisfies ResolvedTextCardGeometry;
}

function nearbyTextCardGeometry(
  entry: ResolvedTextCardGeometry,
  blockers: readonly ResolvedTextCardGeometry[],
  plotWidth: number,
  plotHeight: number,
  avoidHandleRects: readonly Pick<ReturnType<typeof textCardHandleRect>, "x" | "y" | "width" | "height">[],
) {
  const origin = entry.geometry;
  const gap = 4;
  const candidatePoints: Array<{ x: number; y: number }> = [
    { x: origin.x, y: origin.y },
  ];
  for (const handleRect of avoidHandleRects) {
    if (!textCardRectanglesOverlap(origin, handleRect)) continue;
    candidatePoints.push(
      { x: handleRect.x + handleRect.width + gap, y: origin.y },
      { x: handleRect.x - entry.layout.width - gap, y: origin.y },
      { x: origin.x, y: handleRect.y + handleRect.height + gap },
      { x: origin.x, y: handleRect.y - entry.layout.height - gap },
    );
  }
  for (const blocker of blockers) {
    const rect = blocker.geometry;
    candidatePoints.push(
      { x: rect.x + rect.width + gap, y: origin.y },
      { x: rect.x - entry.layout.width - gap, y: origin.y },
      { x: origin.x, y: rect.y + rect.height + gap },
      { x: origin.x, y: rect.y - entry.layout.height - gap },
      { x: rect.x + rect.width + gap, y: rect.y + rect.height + gap },
      { x: rect.x - entry.layout.width - gap, y: rect.y - entry.layout.height - gap },
    );
  }

  const seen = new Set<string>();
  const candidates = candidatePoints
    .map((point) => textCardGeometryAt(entry, point.x, point.y, plotWidth, plotHeight))
    .filter((geometry) => {
      const key = `${geometry.x}:${geometry.y}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => {
      const leftDistance =
        (left.x - origin.x) ** 2 + (left.y - origin.y) ** 2;
      const rightDistance =
        (right.x - origin.x) ** 2 + (right.y - origin.y) ** 2;
      return leftDistance - rightDistance;
    });
  const withoutTextCollisions = candidates.filter((geometry) =>
    !blockers.some((blocker) => textCardRectanglesOverlap(geometry, blocker.geometry)),
  );
  const withoutTextOrHandleCollisions = withoutTextCollisions.filter((geometry) =>
    !avoidHandleRects.some((handleRect) => textCardRectanglesOverlap(geometry, handleRect)),
  );
  return withoutTextOrHandleCollisions[0] ?? withoutTextCollisions[0] ?? origin;
}

/**
 * Resolves the display geometry shared by paint, hit-testing and editor
 * placement. Coordinates are intentionally display-only: no drawing records
 * are mutated, so replay anchors, snapshots and undo/redo retain their exact
 * persisted values.
 */
function textCardNumbers(drawings: readonly NormalizedDrawing[]) {
  return new Map(drawings
    .filter(item => !item.hidden && item.tool === "text" && item.placement !== "canvas")
    .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
    .map((item, index) => [item.id, index + 1] as const));
}

type TextScene = {
  cards: ReadonlyMap<string, ResolvedTextCardGeometry>;
  numbers: ReadonlyMap<string, number>;
};

export function resolveTextCardGeometries(options: TextCardGeometryResolutionOptions) {
  return resolveTextScene(options).cards;
}

function resolveTextScene({
  drawings,
  width,
  height,
  plotWidth,
  plotHeight,
  pointFor,
  pointForDrawing,
  expandedTextIds,
}: TextCardGeometryResolutionOptions) {
  const resolved = new Map<string, ResolvedTextCardGeometry>();
  const actualPlotWidth = Number.isFinite(plotWidth)
    ? Math.min(width, Math.max(1, plotWidth as number))
    : width;
  const actualPlotHeight = Number.isFinite(plotHeight)
    ? Math.min(height, Math.max(1, plotHeight as number))
    : height;
  const compactCandidates: NormalizedDrawing[] = [];

  for (const drawing of drawings) {
    if (drawing.tool !== "text") continue;
    const hasCardPosition =
      Number.isFinite(drawing.canvasX) && Number.isFinite(drawing.canvasY);
    const textPlotWidth = hasCardPosition ? actualPlotWidth : width;
    const textPlotHeight = hasCardPosition ? actualPlotHeight : height;
    const layout = textCardLayout(
      drawing.text ?? "关键位",
      drawing.textWidth ?? 180,
      drawing.fontSize ?? 14,
      textPlotWidth,
      !hasCardPosition || expandedTextIds?.has(drawing.id) === true,
      hasCardPosition ? Math.max(1, textPlotHeight - 8) : Number.POSITIVE_INFINITY,
      hasCardPosition ? textCardLayoutOptions.controlWidth : 0,
      hasCardPosition ? textCardLayoutOptions.controlHeight : 0,
    );
    const cardPoint = pointForDrawing(drawing);
    const anchorPoint = drawing.anchors[0]
      ? pointFor(drawing.anchors[0])
      : cardPoint;
    const geometry = hasCardPosition
      ? textCardGeometry(
          anchorPoint,
          cardPoint,
          layout,
          textPlotWidth,
          textPlotHeight,
        )
      : {
          x: cardPoint.x,
          y: cardPoint.y,
          width: layout.width,
          height: layout.height,
          anchor: anchorPoint,
          connectorStart: anchorPoint,
          connectorEnd: anchorPoint,
        };
    const entry = { layout, geometry, handlePoint: cardPoint } satisfies ResolvedTextCardGeometry;
    resolved.set(drawing.id, entry);
    if (
      !drawing.hidden &&
      drawing.placement !== "canvas" &&
      drawing.anchors.length > 0 &&
      hasCardPosition &&
      layout.fullLines.length === 1 &&
      layout.lines.length === 1
    ) {
      compactCandidates.push(drawing);
    }
  }

  const collidingIds = new Set<string>();
  if (compactCandidates.length > MAX_TEXT_CARD_AVOIDANCE_CANDIDATES) {
    return { cards: resolved, avoided: false };
  }
  const orderedCompactCandidates = [...compactCandidates].sort((left, right) =>
    (left.zIndex ?? 0) - (right.zIndex ?? 0) || left.id.localeCompare(right.id),
  );
  for (let leftIndex = 0; leftIndex < orderedCompactCandidates.length; leftIndex += 1) {
    const left = orderedCompactCandidates[leftIndex];
    const leftGeometry = resolved.get(left.id)?.geometry;
    if (!leftGeometry) continue;
    for (let rightIndex = leftIndex + 1; rightIndex < orderedCompactCandidates.length; rightIndex += 1) {
      const right = orderedCompactCandidates[rightIndex];
      const rightGeometry = resolved.get(right.id)?.geometry;
      if (rightGeometry && textCardRectanglesOverlap(leftGeometry, rightGeometry)) {
        collidingIds.add(left.id);
        collidingIds.add(right.id);
      }
    }
  }
  if (collidingIds.size === 0) return { cards: resolved, avoided: false };

  for (const drawing of orderedCompactCandidates) {
    if (!collidingIds.has(drawing.id)) continue;
    const entry = resolved.get(drawing.id);
    if (!entry) continue;
    resolved.set(
      drawing.id,
      compactShortTextCardLayout(
        drawing,
        entry,
        actualPlotWidth,
        actualPlotHeight,
      ),
    );
  }

  const staticBlockers = drawings
    .filter((drawing) =>
      drawing.tool === "text" &&
      !drawing.hidden &&
      !collidingIds.has(drawing.id),
    )
    .map((drawing) => resolved.get(drawing.id))
    .filter((entry): entry is ResolvedTextCardGeometry => Boolean(entry));
  const placedMovingCards: ResolvedTextCardGeometry[] = [];
  const collisionHandleRects = orderedCompactCandidates
    .filter((drawing) => collidingIds.has(drawing.id))
    .map((drawing) => {
      const entry = resolved.get(drawing.id);
      return entry ? textCardHandleRect(entry.handlePoint) : null;
    })
    .filter((rect): rect is ReturnType<typeof textCardHandleRect> => Boolean(rect));
  for (const drawing of orderedCompactCandidates) {
    if (!collidingIds.has(drawing.id)) continue;
    const entry = resolved.get(drawing.id);
    if (!entry) continue;
    const blockers = [...staticBlockers, ...placedMovingCards];
    const geometry = nearbyTextCardGeometry(
      entry,
      blockers,
      actualPlotWidth,
      actualPlotHeight,
      collisionHandleRects,
    );
    const next = { ...entry, geometry };
    resolved.set(drawing.id, next);
    placedMovingCards.push(next);
  }
  return { cards: resolved, avoided: true };
}

const names: Record<Exclude<DrawingTool, "cursor">, string> = {
  "trend-line": "趋势线", "horizontal-line": "水平线", "vertical-line": "垂直线",
  ray: "射线", rectangle: "矩形区间", "rotated-rectangle": "斜矩形框", arrow: "箭头", "parallel-channel": "平行通道",
  fibonacci: "斐波那契回撤", "price-label": "价格标注", "price-note": "价格注释", text: "文字标注",
  measure: "区间测量", "long-risk-reward": "做多盈亏比", "short-risk-reward": "做空盈亏比",
};

function styleFor(tool: DrawingTool) {
  return { color: tool === "price-label" || tool === "price-note" ? "#f3ba2f" : "#2f80ed", lineWidth: tool === "trend-line" || tool === "ray" || tool === "arrow" ? 2 : 1.5, opacity: 0.95 };
}

type RiskRewardFillRect = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

function riskRewardFillGeometry(points: readonly ProjectedPoint[]) {
  const [entry, stop, target] = points;
  if (!entry || !stop || !target) return null;
  const left = Math.min(entry.x, stop.x, target.x);
  const right = Math.max(entry.x, stop.x, target.x, left + 110);
  const rectangle = (pricePoint: ProjectedPoint): RiskRewardFillRect => ({
    left,
    right,
    top: Math.min(entry.y, pricePoint.y),
    bottom: Math.max(entry.y, pricePoint.y),
  });
  return { risk: rectangle(stop), reward: rectangle(target) };
}

function isPointInsideRiskRewardFill(point: ProjectedPoint, rectangle: RiskRewardFillRect) {
  return point.x >= rectangle.left && point.x <= rectangle.right &&
    point.y >= rectangle.top && point.y <= rectangle.bottom;
}

function withCanonicalRiskRewardGeometry(
  drawing: NormalizedDrawing,
): NormalizedDrawing {
  if (
    (drawing.tool !== "long-risk-reward" &&
      drawing.tool !== "short-risk-reward") ||
    drawing.anchors.length < 3
  ) {
    return drawing;
  }
  const [entry, stop, target] = drawing.anchors;
  const risk = Math.abs(stop.price - entry.price);
  const reward = Math.abs(target.price - entry.price);
  const direction = drawing.tool === "long-risk-reward" ? 1 : -1;
  return {
    ...drawing,
    anchors: [
      entry,
      { ...stop, price: Number((entry.price - direction * risk).toFixed(2)) },
      { ...target, price: Number((entry.price + direction * reward).toFixed(2)) },
    ],
  };
}

function localizedCurrency(value: number, currency: string) {
  const sign = value < 0 ? "-" : "";
  return `${sign}${formatUnsignedLibraryMoney(String(Math.abs(value)), currency)}`;
}

export function formatRiskRewardLabel(
  drawing: NormalizedDrawing,
  plannedRiskAmount: string | undefined,
  currency: string,
) {
  if (
    drawing.tool !== "long-risk-reward" &&
    drawing.tool !== "short-risk-reward"
  ) {
    return "";
  }
  const [entry, stop, target] = drawing.anchors;
  if (!entry || !stop || !target) return "";
  const metrics = calculateRiskReward({
    direction:
      drawing.tool === "long-risk-reward" ? "long" : "short",
    entry: entry.price,
    stop: stop.price,
    target: target.price,
  });
  const parts = [
    `风险距离 ${metrics.riskPerShare.toFixed(2)} (${metrics.riskPercent.toFixed(2)}%)`,
    `收益距离 ${metrics.rewardPerShare.toFixed(2)} (${metrics.rewardPercent.toFixed(2)}%)`,
    `${metrics.ratio.toFixed(2)}R`,
  ];
  const budget = Number(plannedRiskAmount);
  if (Number.isFinite(budget) && budget > 0) {
    parts.push(
      `计划风险 ${localizedCurrency(budget, currency)}`,
      `潜在收益 ${localizedCurrency(budget * metrics.ratio, currency)}`,
      `建议数量 ${Math.floor(budget / metrics.riskPerShare)}`,
    );
  }
  return parts.join(" · ");
}

function riskRewardLabelLines(
  drawing: NormalizedDrawing,
  plannedRiskAmount: string | undefined,
  currency: string,
) {
  const [entry, stop, target] = drawing.anchors;
  if (!entry || !stop || !target) return [];
  const metrics = calculateRiskReward({
    direction:
      drawing.tool === "long-risk-reward" ? "long" : "short",
    entry: entry.price,
    stop: stop.price,
    target: target.price,
  });
  const lines = [
    `入场 ${entry.price.toFixed(2)}`,
    `止损 ${stop.price.toFixed(2)}`,
    `目标 ${target.price.toFixed(2)}`,
    `风险距离 ${metrics.riskPerShare.toFixed(2)} (${metrics.riskPercent.toFixed(2)}%)`,
    `收益距离 ${metrics.rewardPerShare.toFixed(2)} (${metrics.rewardPercent.toFixed(2)}%)`,
    `${metrics.ratio.toFixed(2)}R`,
  ];
  const budget = Number(plannedRiskAmount);
  if (Number.isFinite(budget) && budget > 0) {
    lines.push(
      `计划风险 ${localizedCurrency(budget, currency)}`,
      `潜在收益 ${localizedCurrency(budget * metrics.ratio, currency)}`,
      `建议数量 ${Math.floor(budget / metrics.riskPerShare)}`,
    );
  }
  return lines;
}

function validationMessage(drawing: NormalizedDrawing) {
  if (
    (drawing.tool === "long-risk-reward" ||
      drawing.tool === "short-risk-reward") &&
    drawing.anchors[0]?.price === drawing.anchors[1]?.price
  ) {
    return "止损价不能等于入场价";
  }
  try {
    validateDrawing(drawing);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "绘图参数无效";
  }
}

const DrawingCanvasImpl = forwardRef<DrawingCanvasHandle, Props>(function DrawingCanvas({
  episodeId,
  candles,
  cursor,
  drawings,
  selectedDrawingId,
  activeTool,
  plannedRiskAmount,
  currency,
  onSelectDrawing,
  onCommand,
  coordinateAdapter,
  coordinateVersion = FALLBACK_ADAPTER_VERSION,
  defaultTextPlacement = "anchor",
  allowFutureAnchors = false,
  multilineText = false,
  recallEditor = false,
  drawingsReadOnly = false,
  executionBadges: staticBadges = NO_BADGES,
  badgeStore,
  plotBounds,
}, forwardedRef) {
  const executionBadges = useSyncExternalStore(
    badgeStore?.subscribe ?? noBadgeSubscription,
    badgeStore?.getSnapshot ?? (() => staticBadges),
    () => staticBadges,
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const startAnchorRef = useRef<DrawingAnchor | null>(null);
  const creationStartPointRef = useRef<ProjectedPoint | null>(null);
  const creationMovedRef = useRef(false);
  const creationUsingPendingRef = useRef(false);
  const pendingCreationRef = useRef<{ tool: DrawingTool; anchor: DrawingAnchor } | null>(null);
  const parallelDraftRef = useRef<{ first: DrawingAnchor; second: DrawingAnchor } | null>(null);
  const rotatedRectangleDraftRef = useRef<{ first: DrawingAnchor; second: DrawingAnchor } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const previewRef = useRef<NormalizedDrawing | null>(null);
  const gestureHandlersRef = useRef<GestureHandlers | null>(null);
  const compositionRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const cancelEditorRef = useRef(false);
  const editorResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerMoveFrameRef = useRef<number | null>(null);
  const pointerMoveFrameKindRef = useRef<"raf" | "timeout" | null>(null);
  const pendingPointerMoveRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const commitTextRef = useRef<() => void>(() => undefined);
  const capturedPointerRef = useRef<{
    target: Element;
    pointerId: number;
  } | null>(null);
  const [size, setSize] = useState<CanvasSize>({ width: 0, height: 0 });
  const [preview, setPreview] = useState<NormalizedDrawing | null>(null);
  const [noteEditor, setNoteEditor] = useState<{ id: string; value: string; box: PriceBox } | null>(null);
  const noteOpen = useRef(false);
  const [editor, setEditor] = useState<TextEditor | null>(null);
  const [expandedTextIds, setExpandedTextIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [validationError, setValidationError] = useState<string | null>(
    null,
  );
  const [draggingDrawingId, setDraggingDrawingId] = useState<string | null>(null);
  const [coarsePointer, setCoarsePointer] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(pointer: coarse)");
    const update = () => setCoarsePointer(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  useEffect(() => () => {
    if (editorResetTimeoutRef.current !== null) {
      clearTimeout(editorResetTimeoutRef.current);
      editorResetTimeoutRef.current = null;
    }
    if (pointerMoveFrameRef.current !== null) {
      if (pointerMoveFrameKindRef.current === "raf" && typeof window !== "undefined") {
        window.cancelAnimationFrame(pointerMoveFrameRef.current);
      } else if (typeof window !== "undefined") {
        window.clearTimeout(pointerMoveFrameRef.current);
      }
      pointerMoveFrameRef.current = null;
      pointerMoveFrameKindRef.current = null;
    }
    pendingPointerMoveRef.current = null;
  }, []);
  const { minPrice, maxPrice, priceRange } = priceRangeForCandles(candles);
  const boundedPlot = useMemo<ChartPlotBounds>(() => {
    const width = Number.isFinite(plotBounds?.width)
      ? Math.min(size.width, Math.max(1, plotBounds!.width))
      : size.width;
    const height = Number.isFinite(plotBounds?.height)
      ? Math.min(size.height, Math.max(1, plotBounds!.height))
      : size.height;
    return { width: Math.max(0, width), height: Math.max(0, height) };
  }, [plotBounds, size.height, size.width]);

  function anchorFromPoint(x: number, y: number): DrawingAnchor {
    const projectedTime = coordinateAdapter?.xToTime(x);
    const projectedPrice = coordinateAdapter?.yToPrice(y);
    if (projectedTime && projectedPrice !== null && projectedPrice !== undefined) {
      // Blank space to the right of the revealed candles is a valid drawing
      // target. The chart's data visibility boundary is independent from a
      // drawing's time anchor, so only the fallback path is candle bounded.
      return {
        time: allowFutureAnchors || projectedTime <= cursor ? projectedTime : cursor,
        price: Number(projectedPrice.toFixed(2)),
      };
    }
    const index = Math.max(0, Math.min(candles.length - 1, Math.round((x / Math.max(size.width, 1)) * (candles.length - 1))));
    const price = maxPrice - (y / Math.max(size.height, 1)) * priceRange;
    const fallbackTime = candles[index]?.time ?? cursor;
    return {
      time: allowFutureAnchors || fallbackTime <= cursor ? fallbackTime : cursor,
      price: Number(price.toFixed(2)),
    };
  }

  const pointFor = useCallback((anchor: DrawingAnchor): ProjectedPoint => {
    const projectedX = coordinateAdapter?.timeToX(anchor.time) ??
      coordinateAdapter?.timeToX(containingCandleTime(candles, anchor.time));
    const projectedY = coordinateAdapter?.priceToY(anchor.price);
    if (projectedX !== null && projectedX !== undefined && projectedY !== null && projectedY !== undefined) return { x: projectedX, y: projectedY };
    const index = Math.max(0, candles.findIndex((candle) => candle.time >= anchor.time));
    return { x: candles.length <= 1 ? 0 : (index / (candles.length - 1)) * size.width, y: ((maxPrice - anchor.price) / priceRange) * size.height };
  }, [candles, coordinateAdapter, maxPrice, priceRange, size.width, size.height]);

  const pointForDrawing = useCallback((drawing: NormalizedDrawing) => {
    if (
      drawing.tool === "text" &&
      Number.isFinite(drawing.canvasX) &&
      Number.isFinite(drawing.canvasY)
    ) {
      return {
        x: Math.max(0, Math.min(size.width, (drawing.canvasX ?? 0) * size.width)),
        y: Math.max(0, Math.min(size.height, (drawing.canvasY ?? 0) * size.height)),
      };
    }
    return pointFor(drawing.anchors[0] ?? { time: cursor, price: minPrice });
  }, [cursor, minPrice, pointFor, size.height, size.width]);

  const { cards: textCardGeometries, avoided } = useMemo(
    () => resolveTextScene({
      drawings,
      width: size.width,
      height: size.height,
      plotWidth: boundedPlot.width,
      plotHeight: boundedPlot.height,
      pointFor,
      pointForDrawing,
      expandedTextIds,
    }),
    // The adapter changes projection in place on zoom and pan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      coordinateVersion,
      boundedPlot.height,
      boundedPlot.width,
      drawings,
      expandedTextIds,
      pointFor,
      pointForDrawing,
      size.height,
      size.width,
    ],
  );

  function textGeometryForDrawing(drawing: NormalizedDrawing) {
    const resolved = textCardGeometries.get(drawing.id);
    if (resolved) return resolved;
    return resolveTextCardGeometries({
      drawings: [drawing],
      width: size.width,
      height: size.height,
      plotWidth: boundedPlot.width,
      plotHeight: boundedPlot.height,
      pointFor,
      pointForDrawing,
      expandedTextIds,
    }).get(drawing.id)!;
  }

  const priceObstacles = useMemo(() => recallEditor
    ? [...executionBadges, ...narrowLegend(boundedPlot)] : executionBadges,
  [boundedPlot, executionBadges, recallEditor]);
  // Only committed frames supply continuity. Reset on a different viewport,
  // visibility change or replay step; the cache never enters drawing data.
  const priceHistory = useMemo(() => new Map<string, PriceBox>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [boundedPlot.width, boundedPlot.height, priceObstacles.length, cursor]);
  const priceBoxes = useMemo(() => resolvePriceBoxes(drawings, pointFor, boundedPlot, priceObstacles, priceHistory),
    // Adapter coordinates change in place when the user pans or zooms.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drawings, pointFor, boundedPlot, priceObstacles, coordinateVersion, priceHistory]);
  useLayoutEffect(() => {
    priceHistory.clear();
    priceBoxes.forEach((box, id) => priceHistory.set(id, box));
  }, [priceBoxes, priceHistory]);
  const editingNote = !drawingsReadOnly && activeTool === "cursor" && noteEditor
    ? drawings.find(item => item.id === noteEditor.id && item.tool === "price-note" && !item.locked && !item.hidden)
    : undefined;
  if (noteEditor && !editingNote) setNoteEditor(null);
  // Keep an in-progress draft visible if a resize takes the anchor offscreen.
  const editingBox = editingNote && (priceBoxes.get(editingNote.id) ?? noteEditor?.box);
  const noteOverlay = useMemo(() => {
    if (!editingNote || !editingBox) return;
    const otherPrices = Array.from(priceBoxes.values()).filter(box => box !== editingBox);
    const frame = priceEditorFrame(editingBox, pointFor(editingNote.anchors[0]),
      boundedPlot, [...priceObstacles, ...otherPrices]);
    return { id: editingNote.id, frame };
  }, [editingNote, editingBox, pointFor, boundedPlot, priceObstacles, priceBoxes]);

  function openNote(drawing: NormalizedDrawing) {
    if (drawingsReadOnly || drawing.locked || drawing.hidden || drawing.tool !== "price-note") return;
    const box = priceBoxes.get(drawing.id);
    if (!box) return;
    noteOpen.current = true;
    setNoteEditor({ id: drawing.id, value: drawing.text ?? "", box });
  }

  function closeNote(save: boolean) {
    if (!noteOpen.current) return;
    noteOpen.current = false;
    setNoteEditor(null);
    if (!save || !editingNote || !noteEditor) return;
    const text = noteEditor.value.trim();
    if (text !== (editingNote.text ?? "")) {
      onCommand({ type: "replace", drawing: { ...editingNote, text: text || undefined } });
    }
  }

  const floatingEditFrame = useMemo(() => {
    const drawing = drawings.find((item) => item.id === selectedDrawingId);
    if (drawingsReadOnly || activeTool !== "cursor" || draggingDrawingId || !drawing || drawing.hidden || drawing.tool === "text" || size.width <= 0 || size.height <= 0) {
      return null;
    }
    const points = drawing.anchors.map(pointFor);
    if (points.length === 0) return null;
    if (isPriceTool(drawing.tool)) {
      const box = priceBoxes.get(drawing.id);
      if (!box) return null;
      points.splice(1, 1, { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h });
    }
    const leftEdge = Math.min(...points.map((point) => point.x));
    const rightEdge = Math.max(...points.map((point) => point.x));
    const topEdge = Math.min(...points.map((point) => point.y));
    const bottomEdge = Math.max(...points.map((point) => point.y));
    // Keep the edit bar inside the real plot. The compact width matches the
    // approved prototype; very narrow plots use a second row so no action is
    // hidden behind the edge or an inaccessible horizontal overflow.
    const compact = drawing.tool === "price-label";
    const width = Math.max(1, Math.min(compact ? 240 : drawing.tool === "price-note" ? 378 : 344, boundedPlot.width - 16));
    const autoHeight = isPriceTool(drawing.tool) || drawing.tool === "ray";
    // Reserve room for 44px targets when deciding which side fits. Align
    // by the toolbar's actual height so wrapped buttons never cover a grip.
    const reserve = width < (compact ? 231 : drawing.tool === "price-note" ? 357 : 323) ? 100 : 54;
    const height = boundedPlot.width < 300 ? 72 : 40;
    const left = Math.max(8, Math.min(
      Math.max(8, boundedPlot.width - width - 8),
      (leftEdge + rightEdge) / 2 - width / 2,
    ));
    const required = autoHeight ? reserve : height;
    const above = topEdge >= required + 18;
    const top = above
      ? topEdge - 10 - (autoHeight ? 0 : height)
      : Math.min(Math.max(8, boundedPlot.height - required - 8), bottomEdge + 10);
    if (isPriceTool(drawing.tool)) {
      const frame = placeBox({ x: left, y: above ? top - reserve : top, w: width, h: reserve },
        boundedPlot, [...priceObstacles, ...priceBoxes.values(), anchorBounds(points[0])]);
      return { drawing, left: frame.x, top: frame.y + (above ? reserve : 0), width, height: undefined, alignBottom: above };
    }
    return { drawing, left, top, width, height: autoHeight ? undefined : height, alignBottom: autoHeight && above };
  // Pan and zoom can mutate the adapter without changing pointFor.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool, drawingsReadOnly, priceObstacles, priceBoxes, boundedPlot, coordinateVersion, draggingDrawingId, drawings, pointFor, selectedDrawingId, size.height, size.width]);

  function replaceDrawingStyle(drawing: NormalizedDrawing, style: NormalizedDrawing["style"]) {
    if (drawing.locked) return;
    onCommand({ type: "replace", drawing: { ...drawing, style } });
  }

  function textEditorFrame(
    editorValue: string,
    editorWidth: number,
    fontSize: TextEditor["fontSize"],
    x: number,
    y: number,
    placeBesideOriginal = false,
  ) {
    const measuredLayout = textLayout(editorValue, editorWidth, fontSize, Math.max(1, boundedPlot.width - 8));
    const measuredWidth = measuredLayout.width;
    // The editor is an independent editing surface. A 36px card remains
    // compact on the chart, but its controls get enough room to operate.
    const inset = recallEditor ? 8 : 2;
    let width = Math.min(
      recallEditor ? 320 : Math.max(measuredWidth, EDITOR_MIN_WIDTH),
      Math.max(1, boundedPlot.width - inset * 2),
    );
    let left: number;
    let shouldAvoidCardVertically = false;
    if (recallEditor && placeBesideOriginal) {
      const originalWidth = measuredLayout.width;
      const gap = 8;
      const leftSpace = x - gap - inset;
      const rightSpace = boundedPlot.width - (x + originalWidth) - gap - inset;
      if (leftSpace >= width) {
        left = x - gap - width;
      } else if (rightSpace >= width) {
        left = x + originalWidth + gap;
      } else {
        // Keep the usable 320px editor when the card leaves no full side
        // lane. Clamp the chosen side to the plot and move above the card;
        // only a genuinely narrow plot reduces the editor to its pane width.
        const maxWidth = Math.max(1, boundedPlot.width - inset * 2);
        width = Math.min(width, maxWidth);
        const useLeft = leftSpace >= rightSpace;
        const preferred = useLeft ? x - gap - width : x + originalWidth + gap;
        left = Math.max(inset, Math.min(boundedPlot.width - width - inset, preferred));
        shouldAvoidCardVertically = true;
      }
    } else {
      const maxLeft = Math.max(inset, boundedPlot.width - width - inset);
      left = Math.max(inset, Math.min(maxLeft, x + 4));
    }
    const controlHeight = coarsePointer ? EDITOR_TOUCH_STYLE_BAR_HEIGHT : recallEditor ? 28 : EDITOR_STYLE_BAR_HEIGHT;
    const styleBarHeight = recallEditor ? controlHeight * (width < 290 ? 3 : 2) + 8 : controlHeight;
    const hintHeight = recallEditor ? 30 : EDITOR_HINT_HEIGHT;
    const lineHeight = Math.max(18, Math.round(fontSize * 1.5));
    const measuredLines = measuredLayout.lines.length;
    // Keep recall notes readable at a glance, while allowing long notes to
    // grow within the pane before the textarea itself becomes scrollable.
    const visibleLines = Math.max(1, Math.min(recallEditor ? 7 : 3, measuredLines));
    const textareaMinHeight = recallEditor
      ? 96
      : lineHeight + EDITOR_TEXTAREA_VERTICAL_INSET;
    const textareaHeight = Math.max(
      recallEditor ? 96 : 0,
      visibleLines * lineHeight + EDITOR_TEXTAREA_VERTICAL_INSET,
    );
    const preferredHeight = styleBarHeight + textareaHeight + hintHeight + EDITOR_VERTICAL_GAP * 2 + (recallEditor ? 16 : 0);
    const maxTop = Math.max(inset, boundedPlot.height - preferredHeight - inset);
    const preferredTop = shouldAvoidCardVertically ? y - preferredHeight - 8 : y - 24;
    const top = Math.max(inset, Math.min(maxTop, preferredTop));
    const maxHeight = Math.max(1, boundedPlot.height - top - inset);
    const height = Math.min(preferredHeight, maxHeight);
    return {
      style: { width, left, top, maxHeight, height },
      styleBarHeight,
      lineHeight,
      textareaHeight,
      textareaMinHeight,
      hintHeight, controlHeight,
    };
  }

  function textDefaults(drawing?: NormalizedDrawing) {
    return {
      placement: drawing?.placement ?? defaultTextPlacement,
      // New drawings receive an initial canvas position, while legacy
      // drawings retain the absence of these fields until the user explicitly
      // changes their placement or drags a card.
      canvasX: drawing ? drawing.canvasX : 0.08,
      canvasY: drawing ? drawing.canvasY : 0.12,
      textWidth: drawing?.textWidth ?? 180,
      fontSize: drawing?.fontSize ?? 14,
      background: drawing?.background ?? (
        drawing
          ? "transparent"
          : defaultTextPlacement === "anchor"
            ? DEFAULT_TEXT_CARD_BACKGROUND
            : "transparent"
      ),
      color: drawing?.style.color ?? DEFAULT_TEXT_COLOR,
    } as const;
  }

  function normalized(drawing: DrawingDraft): NormalizedDrawing {
    return {
      ...drawing,
      version: 2,
      episodeId,
      name: drawing.name ?? names[drawing.tool],
      zIndex: drawings.length,
      createdAtCursor: cursor,
    };
  }

  function emitAdd(drawing: DrawingDraft) {
    const normalizedDrawing = withCanonicalRiskRewardGeometry(
      normalized(drawing),
    );
    const message = validationMessage(normalizedDrawing);
    if (message) {
      setValidationError(message);
      return false;
    }
    setValidationError(null);
    onCommand({
      type: "add",
      drawing: normalizedDrawing,
    });
    return true;
  }

  function emitReplace(drawing: NormalizedDrawing) {
    const normalizedDrawing =
      withCanonicalRiskRewardGeometry({ ...drawing, createdAtCursor: cursor });
    const message = validationMessage(normalizedDrawing);
    if (message) {
      setValidationError(message);
      return false;
    }
    setValidationError(null);
    onCommand({
      type: "replace",
      drawing: normalizedDrawing,
    });
    return true;
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      canvas.width = width * window.devicePixelRatio;
      canvas.height = height * window.devicePixelRatio;
      setSize({ width, height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // Cache screen bounds for this projection only. Unbounded or complex
  // tools always participate in a clipped repaint, preserving their z-order.
  const numbers = useMemo(() => textCardNumbers(drawings), [drawings]);
  const localBounds = useMemo(() => {
    const cache = new WeakMap<NormalizedDrawing, { left: number; top: number; right: number; bottom: number }>();
    const fits = new Map<string, boolean>();
    return (item: NormalizedDrawing, cards = textCardGeometries, includeStaticPriceBounds = false) => {
      // Price bounds are only valid for the scene-filter pass. Keeping them
      // out of before/after dirty-rect calculation forces moving prices down
      // the existing full repaint path.
      if (isPriceTool(item.tool) && (!includeStaticPriceBounds || noteOverlay)) return;
      const saved = cache.get(item);
      if (saved) return saved;
      if (item.tool === "text") {
        const entry = cards.get(item.id);
        if (!entry) return;
        const { geometry: g, handlePoint, layout } = entry;
        // Estimated widths can be smaller than actual glyph ink. If a card
        // overflows, always include it and never use it to bound a drag.
        if (!fits.has(item.id)) {
          const ctx = canvasRef.current?.getContext("2d");
          if (!ctx?.measureText || !ctx.save || !ctx.restore) return;
          const font = item.fontSize ?? 14;
          ctx.save();
          ctx.font = canvasTextFont(font);
          const inside = (line: string, x: number, y: number) => {
            const ink = ctx.measureText(line);
            return x - ink.actualBoundingBoxLeft >= -4 && x + ink.actualBoundingBoxRight <= g.width + 4 &&
              y - ink.actualBoundingBoxAscent >= -4 && y + ink.actualBoundingBoxDescent <= g.height + 4;
          };
          const ok = layout.lines.every((line, i) => inside(line, textCardLayoutOptions.horizontalPadding, font + i * layout.lineHeight));
          ctx.font = canvasMonoFont(12, 600);
          const number = numbers.get(item.id);
          fits.set(item.id, ok && (!number || inside(String(number), Math.max(4, g.width - 18), 14)));
          ctx.restore();
        }
        if (!fits.get(item.id)) return;
        const points = [g.anchor, g.connectorStart, g.connectorEnd, handlePoint];
        const xs = points.map(point => point.x), ys = points.map(point => point.y);
        const box = {
          left: Math.min(g.x, ...xs) - 8, top: Math.min(g.y, ...ys) - 8,
          right: Math.max(g.x + g.width, ...xs) + 8, bottom: Math.max(g.y + g.height, ...ys) + 8,
        };
        if (!Object.values(box).every(Number.isFinite)) return;
        cache.set(item, box);
        return box;
      }
      // Axis lines span one dimension only. Cover the full backing store
      // on that axis and the stroke and selection handle on the other.
      if ((item.tool === "horizontal-line" || item.tool === "vertical-line") && item.anchors.length === 1) {
        const { x, y } = pointFor(item.anchors[0]);
        const pad = 8 + item.style.lineWidth;
        if (![x, y, pad].every(Number.isFinite)) return;
        const box = item.tool === "horizontal-line"
          ? { left: 0, right: size.width, top: y - pad, bottom: y + pad }
          : { left: x - pad, right: x + pad, top: 0, bottom: size.height };
        cache.set(item, box);
        return box;
      }
      if (isPriceTool(item.tool)) {
        const price = priceBoxes.get(item.id);
        const context = canvasRef.current?.getContext("2d");
        if (!price || !item.anchors.length || !context?.measureText || !context.save || !context.restore) return;
        const box = staticPriceBounds(context, item, price, pointFor(item.anchors[0]));
        if (box) cache.set(item, box);
        return box;
      }
      if (!["trend-line", "arrow", "rectangle"].includes(item.tool) || item.anchors.length !== 2) return;
      const points = item.anchors.map(pointFor);
      const [a, b] = points;
      const pad = 8 + item.style.lineWidth;
      const box = {
        left: Math.min(a.x, b.x) - pad,
        top: Math.min(a.y, b.y) - pad,
        right: Math.max(a.x, b.x) + pad,
        bottom: Math.max(a.y, b.y) + pad,
      };
      if (!Object.values(box).every(Number.isFinite)) return;
      cache.set(item, box);
      return box;
    };
  // The adapter mutates its projection in place on zoom/pan, so the version
  // must invalidate the bounds even when pointFor keeps its identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointFor, coordinateVersion, textCardGeometries, numbers, priceBoxes, noteOverlay, size.width, size.height]);

  const renderDrawings = useCallback((
    context: CanvasRenderingContext2D, width: number, height: number,
    includeSelection: boolean, renderPreview = true, scene = drawings,
    clippedText?: TextScene,
  ) => paintDrawingScene(context, { width, height, drawings: scene, pointFor, pointForDrawing,
    executionBadges, priceObstacles, livePrices: priceBoxes, noteEditing: noteOverlay, plannedRiskAmount, currency, selectedDrawingId, preview: previewRef.current ?? preview, expandedTextIds,
    plotWidth: plotBounds ? boundedPlot.width : undefined,
    plotHeight: plotBounds ? boundedPlot.height : undefined,
    clippedText,
  }, includeSelection, renderPreview),
  [boundedPlot.height, boundedPlot.width, currency, drawings, executionBadges, expandedTextIds, noteOverlay, priceBoxes, priceObstacles, plannedRiskAmount, plotBounds, pointFor, pointForDrawing, preview, selectedDrawingId]);

  // Drag samples paint in the current animation frame. Other redraws use the
  // same live preview, while exports always use the committed drawings.
  const paintOverlay = useCallback((renderPreview = true, previous?: NormalizedDrawing) => {
    const canvas = canvasRef.current;
    if (!canvas || size.width <= 0 || size.height <= 0) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const ratio = window.devicePixelRatio || 1;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const next = previewRef.current;
    // A collision can displace neighbours. Check BOTH positions, including
    // the first frame leaving a collision, so the old arrangement is erased.
    const movingCard = (item: NormalizedDrawing) => {
      const base = textCardGeometries.get(item.id);
      if (avoided || !base || !Number.isFinite(item.canvasX) || !Number.isFinite(item.canvasY)) return;
      const handlePoint = pointForDrawing(item);
      const anchor = item.anchors[0] ? pointFor(item.anchors[0]) : handlePoint;
      const geometry = textCardGeometry(anchor, handlePoint, base.layout, boundedPlot.width, boundedPlot.height);
      for (const [id, other] of textCardGeometries) {
        if (id !== item.id && textCardRectanglesOverlap(geometry, other.geometry)) return;
      }
      return { layout: base.layout, geometry, handlePoint };
    };
    let cards = textCardGeometries;
    let before;
    if (previous?.tool === "text" && next?.tool === "text") {
      const from = movingCard(previous), to = movingCard(next);
      if (from && to) {
        cards = new Map(textCardGeometries);
        cards.set(previous.id, from);
        before = localBounds(previous, cards);
        cards.set(next.id, to);
      }
    } else if (previous) {
      before = localBounds(previous);
    }
    const after = next && before && localBounds(next, cards);
    if (before && after && next && typeof context.clip === "function" && typeof context.rect === "function" &&
        typeof context.save === "function" && typeof context.restore === "function") {
      // Align both edges to device pixels so repeated repaints never leave a seam.
      const x = Math.floor(Math.min(before.left, after.left) * ratio) / ratio;
      const y = Math.floor(Math.min(before.top, after.top) * ratio) / ratio;
      const right = Math.ceil(Math.max(before.right, after.right) * ratio) / ratio;
      const bottom = Math.ceil(Math.max(before.bottom, after.bottom) * ratio) / ratio;
      const scene = drawings.filter(item => {
        if (item.id === next.id) return true;
        const b = localBounds(item, cards, true);
        return !b || (b.left < right && b.right > x && b.top < bottom && b.bottom > y);
      });
      context.save();
      context.beginPath();
      context.rect(x, y, right - x, bottom - y);
      context.clip();
      context.clearRect(x, y, right - x, bottom - y);
      renderDrawings(context, size.width, size.height, true, renderPreview, scene, { cards, numbers });
      context.restore();
    } else {
      context.clearRect(0, 0, size.width, size.height);
      renderDrawings(context, size.width, size.height, true, renderPreview);
    }
    context.globalAlpha = 1;
  }, [drawings, localBounds, renderDrawings, size.height, size.width, textCardGeometries, avoided, boundedPlot.height, boundedPlot.width, pointFor, pointForDrawing, numbers]);

  useLayoutEffect(() => {
    paintOverlay();
  }, [candles, coordinateAdapter, coordinateVersion, currency, drawings, maxPrice, minPrice, plannedRiskAmount, pointFor, pointForDrawing, preview, priceRange, paintOverlay, renderDrawings, selectedDrawingId, size]);

  // Keep the imperative handle stable while still reading the latest editor
  // closure. A ref also avoids a dependency on the per-render function and
  // prevents a capture from observing stale text after a state update.
  commitTextRef.current = commitText;
  useImperativeHandle(forwardedRef, () => ({
    captureOverlay: async (scale = 2) => {
      if (size.width <= 0 || size.height <= 0) throw new Error("图表叠加层尚未就绪");
      const overlay = document.createElement("canvas");
      overlay.width = Math.max(1, Math.round(size.width * scale));
      overlay.height = Math.max(1, Math.round(size.height * scale));
      const context = overlay.getContext("2d");
      if (!context) throw new Error("无法创建图表叠加层画布");
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, size.width, size.height);
      renderDrawings(context, size.width, size.height, false, false);
      return overlay;
    },
    commitText: () => commitTextRef.current(),
    getExpandedTextIds: () => [...expandedTextIds],
  }), [expandedTextIds, renderDrawings, size]);

  function handleIndex(drawing: NormalizedDrawing, point: ProjectedPoint, points = drawing.anchors.map(pointFor)) {
    if (isPriceTool(drawing.tool)) {
      const box = priceBoxes.get(drawing.id);
      if (!box) return -1;
      if (isPointNearAnchorHandle(point, points[0])) return 0;
      if (contains(box, point)) {
        return drawing.tool === "price-note" ? 1 : 0;
      }
      return -1;
    }
    const hit = drawingHandles(drawing.tool, points).findIndex(item => isPointNearAnchorHandle(point, item));
    if (drawing.tool === "rotated-rectangle" && hit === 3) return 2;
    return hit;
  }

  function hitDrawing(point: ProjectedPoint) {
    if (!isInsideInteractivePlot(point) || executionBadges.some(box => contains(box, point))) return undefined;
    // A visible tag owns its whole body, even if another leader passes behind it.
    const tag = drawings.find(item => {
      const box = priceBoxes.get(item.id);
      return box && contains(box, point);
    });
    if (tag) return tag;
    const selected = drawings.find((drawing) => drawing.id === selectedDrawingId);
    if (selected && !selected.hidden && !selected.locked && selected.tool !== "text" &&
        handleIndex(selected, point) >= 0) {
      return selected;
    }
    return [...drawings].sort((a, b) => (b.zIndex ?? 0) - (a.zIndex ?? 0)).find((drawing) => {
      if (drawing.hidden) return false;
      const points = drawing.anchors.map(pointFor);
      if (drawing.tool === "text") {
        const { geometry } = textGeometryForDrawing(drawing);
        const insideCard = point.x >= geometry.x && point.x <= geometry.x + geometry.width && point.y >= geometry.y && point.y <= geometry.y + geometry.height;
        const anchorPoint = drawing.anchors[0] ? pointFor(drawing.anchors[0]) : null;
        return insideCard || Boolean(anchorPoint && isPointNearAnchorHandle(point, anchorPoint));
      }
      if (handleIndex(drawing, point, points) >= 0) return true;
      if (drawing.tool === "long-risk-reward" || drawing.tool === "short-risk-reward") {
        const fills = riskRewardFillGeometry(points);
        if (fills && (isPointInsideRiskRewardFill(point, fills.risk) || isPointInsideRiskRewardFill(point, fills.reward))) {
          return true;
        }
      }
      if (drawing.tool === "rectangle" && points[1]) return isPointNearRectangleEdge(point, points[0], points[1]);
      if (drawing.tool === "rotated-rectangle" && points[1] && points[2]) return isPointNearRotatedRectangleEdge(point, rotatedRectangleGeometry(points[0], points[1], points[2]));
      if (drawing.tool === "horizontal-line") return Math.abs(point.y - points[0].y) <= 6;
      if (isPriceTool(drawing.tool)) {
        const box = priceBoxes.get(drawing.id);
        return box?.leader.some((end, i, path) => i > 0 && isPointNearSegment(point, path[i - 1], end));
      }
      if (drawing.tool === "vertical-line") return Math.abs(point.x - points[0].x) <= 6;
      if (drawing.tool === "ray" && points[1]) {
        return isPointNearSegment(point, points[0], rayEndpoint(points[0], points[1], boundedPlot.width, boundedPlot.height));
      }
      if (drawing.tool === "parallel-channel" && points[1] && points[2]) {
        const channel = parallelChannelGeometry(points[0], points[1], points[2]);
        return channel.base.concat(channel.parallel).some((_, index, lines) => {
          if (index % 2 === 1) return false;
          return isPointNearSegment(point, lines[index], lines[index + 1]);
        });
      }
      if (drawing.tool === "fibonacci" && points[1]) {
        return fibonacciLevels(points[0], points[1]).some((level) => Math.abs(point.y - level.y) <= 6);
      }
      return Boolean(points[1] && isPointNearSegment(point, points[0], points[1]));
    });
  }

  function beginEdit(drawing: NormalizedDrawing, point: ProjectedPoint) {
    const anchorIndex = drawing.tool === "text" ? -1 : handleIndex(drawing, point);
    dragRef.current = {
      drawing,
      anchorIndex: anchorIndex < 0 ? null : anchorIndex,
      textCard:
        drawing.tool === "text" &&
        drawing.placement !== "canvas" &&
        Number.isFinite(drawing.canvasX) &&
        Number.isFinite(drawing.canvasY),
      originPoint: point,
    };
    if (!isPriceTool(drawing.tool) && drawing.tool !== "ray") setDraggingDrawingId(drawing.id);
  }

  function creationDraft(first: DrawingAnchor, last: DrawingAnchor, id: string): DrawingDraft | undefined {
    const tool = activeTool;
    if (tool === "cursor" || tool === "text" || tool === "horizontal-line" || tool === "vertical-line" || tool === "price-label") return;
    if (first.time === last.time && first.price === last.price) return;
    const base = { id, tool, anchors: [first, last], style: styleFor(tool), hidden: false, locked: false, visibleOn: "all" as const, stage: "during-replay" as const };
    if (tool === "long-risk-reward" || tool === "short-risk-reward") {
      const direction = tool === "short-risk-reward" ? "short" : "long";
      const risk = Math.abs(first.price - last.price);
      const stop = direction === "long"
        ? first.price - risk
        : first.price + risk;
      const target = direction === "long"
        ? first.price + risk * 2
        : first.price - risk * 2;
      return {
        ...base,
        tool,
        anchors: [
          first,
          { ...last, price: Number(stop.toFixed(2)) },
          { ...last, price: Number(target.toFixed(2)) },
        ],
      };
    }
    if (tool === "parallel-channel") {
      const line = parallelDraftRef.current;
      return line ? { ...base, anchors: [line.first, line.second, last] } : { ...base, tool: "trend-line" };
    }
    if (tool === "rotated-rectangle") {
      const edge = rotatedRectangleDraftRef.current;
      return edge ? { ...base, anchors: [edge.first, edge.second, last] } : { ...base, tool: "trend-line" };
    }
    return base;
  }

  function commitText() {
    if (noteEditor) return closeNote(true);
    if (!editor) return;
    // Prevent the textarea blur caused by closing the editor from committing
    // the same revision a second time.
    cancelEditorRef.current = true;
    const text = editor.value;
    if (text) {
      const fields = {
        placement: editor.placement,
        textWidth: editor.textWidth,
        fontSize: editor.fontSize,
        background: editor.background,
        ...(Number.isFinite(editor.canvasX) && Number.isFinite(editor.canvasY)
          ? { canvasX: editor.canvasX, canvasY: editor.canvasY }
          : {}),
      } as const;
      const anchors = editor.placement === "canvas" ? [] : [editor.anchor];
      if (editor.drawing) {
        const nextDrawing = {
          ...editor.drawing,
          anchors,
          text,
          ...fields,
          style: { ...editor.drawing.style, color: editor.color },
        };
        // Some legacy records arrive with explicit undefined properties after
        // an in-memory merge. Remove them as well as preserving a genuinely
        // absent field so a text-only edit cannot migrate the drawing into a
        // canvas-positioned card.
        if (!Number.isFinite(editor.canvasX) || !Number.isFinite(editor.canvasY)) {
          delete nextDrawing.canvasX;
          delete nextDrawing.canvasY;
        }
        emitReplace(nextDrawing);
      } else {
        emitAdd({ id: drawingId(), tool: "text", anchors, text, ...fields, style: { ...styleFor("text"), color: editor.color }, hidden: false, locked: false, visibleOn: "all", stage: "during-replay" });
      }
    }
    setEditor(null);
    editorResetTimeoutRef.current = setTimeout(() => {
      cancelEditorRef.current = false;
      editorResetTimeoutRef.current = null;
    }, 0);
  }

  function preserveEditorForControl() {
    // A native color/select control can report a null relatedTarget when it
    // takes focus. Mark this pointer turn as editor-owned so textarea blur
    // cannot commit and unmount the editor before the control's click/change.
    cancelEditorRef.current = true;
    editorResetTimeoutRef.current = setTimeout(() => {
      cancelEditorRef.current = false;
      editorResetTimeoutRef.current = null;
    }, 0);
  }

  function pointFromClient(clientX: number, clientY: number) {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  function isInsideInteractivePlot(point: ProjectedPoint) {
    // Keep the legacy/test path permissive until the chart has reported its
    // measured pane. Once boundedPlot is available, the axes belong to the
    // chart and must not start or complete a drawing gesture.
    const hasMeasuredBounds = Boolean(
      plotBounds &&
      size.width > 0 &&
      size.height > 0 &&
      boundedPlot.width > 0 &&
      boundedPlot.height > 0,
    );
    if (!hasMeasuredBounds) return true;
    return (
      point.x >= 0 &&
      point.y >= 0 &&
      point.x < boundedPlot.width &&
      point.y < boundedPlot.height
    );
  }

  function singlePointDraft(tool: "price-label" | "horizontal-line" | "vertical-line", anchor: DrawingAnchor, id: string): DrawingDraft {
    return { id, tool, anchors: [anchor], style: styleFor(tool), hidden: false, locked: false,
      visibleOn: "all", stage: "during-replay" };
  }

  function handlePointerDown(clientX: number, clientY: number, pointerType?: string) {
    if (candles.length === 0 || drawingsReadOnly) return false;
    if (noteEditor) {
      closeNote(true);
      onSelectDrawing(null);
      return false;
    }
    const point = pointFromClient(clientX, clientY);
    if (!point) return false;
    if (!isInsideInteractivePlot(point)) {
      if (dragRef.current || startAnchorRef.current || pendingCreationRef.current || parallelDraftRef.current || rotatedRectangleDraftRef.current) {
        cancelGesture();
      }
      return false;
    }
    const anchor = anchorFromPoint(point.x, point.y);
    if (activeTool === "cursor") {
      const drawing = hitDrawing(point);
      onSelectDrawing(drawing?.id ?? null);
      if (!drawing) return false;
      if (drawing?.tool === "text" && !drawing.locked) {
        const { geometry: textGeometry } = textGeometryForDrawing(drawing);
        const defaults = textDefaults(drawing);
        beginEdit(drawing, point);
        // A second pointerdown on the same card must keep the draft and
        // focus. A subsequent move can still turn this gesture into a drag.
        if (recallEditor && editor?.drawing?.id === drawing.id) {
          textareaRef.current?.focus({ preventScroll: true });
          return true;
        }
        if (recallEditor) {
          // Switching cards reuses the textarea, so blur won't save the first draft.
          if (editor) commitText();
          cancelEditorRef.current = false;
          textareaRef.current?.focus({ preventScroll: true });
        }
        const nextEditor = {
          anchor: drawing.anchors[0] ?? anchorFromPoint(textGeometry.x, textGeometry.y),
          x: textGeometry.x,
          y: textGeometry.y,
          drawing,
          value: drawing.text ?? "",
          ...defaults,
        };
        // A mouse press may be the start of a drag. Mount and focus the
        // textarea only for a click. Touch retains its focus gesture.
        if (pointerType === "mouse" && recallEditor && !editor && dragRef.current) {
          dragRef.current.clickEditor = nextEditor;
        } else {
          setEditor(nextEditor);
        }
        return true;
      }
      if (drawing && !drawing.locked) beginEdit(drawing, point);
      return true;
    }
    if (activeTool === "text") {
      const defaults = textDefaults();
      setEditor({
        anchor,
        x: point.x,
        y: point.y,
        value: "",
        ...defaults,
        canvasX: size.width > 0 ? point.x / size.width : defaults.canvasX,
        canvasY: size.height > 0 ? point.y / size.height : defaults.canvasY,
      });
      return true;
    }
    if (
      activeTool === "horizontal-line" ||
      activeTool === "vertical-line" ||
      activeTool === "price-label"
    ) {
      if (activeTool === "price-label") cancelGesture();
      emitAdd(singlePointDraft(activeTool, anchor, drawingId()));
      return true;
    }
    const pending = pendingCreationRef.current;
    if (pending?.tool === activeTool) {
      startAnchorRef.current = pending.anchor;
      pendingCreationRef.current = null;
      creationUsingPendingRef.current = true;
    } else {
      pendingCreationRef.current = null;
      startAnchorRef.current = anchor;
      creationUsingPendingRef.current = false;
    }
    creationStartPointRef.current = point;
    creationMovedRef.current = false;
    return true;
  }

  function applyPointerMove(clientX: number, clientY: number) {
    const drag = dragRef.current;
    if (!drag && activeTool === "price-label") {
      const point = pointFromClient(clientX, clientY);
      const previous = previewRef.current;
      if (!point || !isInsideInteractivePlot(point) || !candles.length) {
        if (previous) cancelGesture();
        return;
      }
      previewRef.current = normalized(singlePointDraft(activeTool, anchorFromPoint(point.x, point.y), "pending"));
      paintOverlay(true, previous ?? undefined);
      return;
    }
    if (!drag) {
      const first = parallelDraftRef.current?.first ?? rotatedRectangleDraftRef.current?.first ?? startAnchorRef.current ?? pendingCreationRef.current?.anchor;
      const point = first && pointFromClient(clientX, clientY);
      if (!first || !point) return;
      const next = creationDraft(first, anchorFromPoint(point.x, point.y), "pending");
      setPreview(next ? normalized(next) : null);
      return;
    }
    if (drag.drawing.tool === "text" && editor?.drawing?.id === drag.drawing.id) {
      // A click opens the editor; movement turns that same gesture into a
      // drag. Closing the editor here prevents its stale draft from replacing
      // the moved drawing when the pointer is released.
      cancelEditorRef.current = true;
      setEditor(null);
    }
    const point = pointFromClient(clientX, clientY);
    if (!point) return;
    if (!previewRef.current && (isPriceTool(drag.drawing.tool) || drag.drawing.tool === "ray")) {
      if (Math.hypot(point.x - drag.originPoint.x, point.y - drag.originPoint.y) < 2) return;
      setDraggingDrawingId(drag.drawing.id);
    }
    if (drag.clickEditor) {
      if (Math.hypot(point.x - drag.originPoint.x, point.y - drag.originPoint.y) < 3) return;
      drag.clickEditor = undefined;
    }
    let anchors: DrawingAnchor[];
    if (
      drag.drawing.tool === "text" &&
      (drag.drawing.placement === "canvas" || drag.textCard)
    ) {
      const origin = textGeometryForDrawing(drag.drawing).geometry;
      const canvasX = size.width > 0
        ? Math.max(0, Math.min(1, (origin.x + point.x - drag.originPoint.x) / size.width))
        : drag.drawing.canvasX;
      const canvasY = size.height > 0
        ? Math.max(0, Math.min(1, (origin.y + point.y - drag.originPoint.y) / size.height))
        : drag.drawing.canvasY;
      const previous = previewRef.current ?? drag.drawing;
      const nextPreview = { ...drag.drawing, canvasX, canvasY };
      previewRef.current = nextPreview;
      paintOverlay(true, previous);
      return;
    }
    if (drag.anchorIndex !== null) {
      // Preserve the grab offset, including a note clamped to the viewport.
      const { drawing, anchorIndex, originPoint } = drag;
      const grip = drawing.tool === "price-note" && anchorIndex === 1
        ? priceBoxes.get(drawing.id)?.center
        : isPriceTool(drawing.tool) || drawing.tool === "ray" || drawing.tool === "trend-line"
          ? pointFor(drawing.anchors[anchorIndex])
          : null;
      const anchor = grip
        ? anchorFromPoint(grip.x + point.x - originPoint.x, grip.y + point.y - originPoint.y)
        : anchorFromPoint(point.x, point.y);
      if (drag.drawing.tool === "rectangle" && drag.anchorIndex >= 2) {
        // The two derived corners move one time and the opposite price.
        const timeIndex = drag.anchorIndex - 2;
        anchors = drag.drawing.anchors.map((item, index) => index === timeIndex
          ? { ...item, time: anchor.time } : { ...item, price: anchor.price });
      } else {
        anchors = drag.drawing.anchors.map((item, index) =>
          index === drag.anchorIndex ? anchor : item,
        );
      }
    } else {
      const requestedX = point.x - drag.originPoint.x;
      const requestedY = point.y - drag.originPoint.y;
      const cursorX = coordinateAdapter?.timeToX(cursor);
      const latestX = Math.max(...drag.drawing.anchors.map((item) => pointFor(item).x));
      const translatedX =
        allowFutureAnchors || cursorX === null || cursorX === undefined
          ? requestedX
          : Math.min(requestedX, cursorX - latestX);
      anchors = drag.drawing.anchors.map((item) => {
        const projected = pointFor(item);
        return anchorFromPoint(
          projected.x + translatedX,
          projected.y + requestedY,
        );
      });
    }
    const nextPreview = { ...drag.drawing, anchors };
    const previous = previewRef.current ?? drag.drawing;
    previewRef.current = nextPreview;
    paintOverlay(true, previous);
  }

  function flushPointerMove() {
    const pending = pendingPointerMoveRef.current;
    pendingPointerMoveRef.current = null;
    if (pointerMoveFrameRef.current !== null) {
      if (pointerMoveFrameKindRef.current === "raf" && typeof window !== "undefined") {
        window.cancelAnimationFrame(pointerMoveFrameRef.current);
      } else if (typeof window !== "undefined") {
        window.clearTimeout(pointerMoveFrameRef.current);
      }
      pointerMoveFrameRef.current = null;
      pointerMoveFrameKindRef.current = null;
    }
    if (pending) applyPointerMove(pending.clientX, pending.clientY);
  }

  function handlePointerMove(clientX: number, clientY: number) {
    if (startAnchorRef.current && creationStartPointRef.current) {
      const point = pointFromClient(clientX, clientY);
      if (point) {
        const dx = point.x - creationStartPointRef.current.x;
        const dy = point.y - creationStartPointRef.current.y;
        if (dx * dx + dy * dy >= 16) creationMovedRef.current = true;
      }
    }
    pendingPointerMoveRef.current = { clientX, clientY };
    if (pointerMoveFrameRef.current !== null) return;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      pointerMoveFrameKindRef.current = "raf";
      pointerMoveFrameRef.current = window.requestAnimationFrame(() => {
        pointerMoveFrameRef.current = null;
        pointerMoveFrameKindRef.current = null;
        const pending = pendingPointerMoveRef.current;
        pendingPointerMoveRef.current = null;
        if (pending) applyPointerMove(pending.clientX, pending.clientY);
      });
    } else if (typeof window !== "undefined") {
      pointerMoveFrameKindRef.current = "timeout";
      pointerMoveFrameRef.current = window.setTimeout(() => {
        pointerMoveFrameRef.current = null;
        pointerMoveFrameKindRef.current = null;
        const pending = pendingPointerMoveRef.current;
        pendingPointerMoveRef.current = null;
        if (pending) applyPointerMove(pending.clientX, pending.clientY);
      }, 16);
    }
  }

  function handlePointerUp(clientX: number, clientY: number) {
    flushPointerMove();
    const point = pointFromClient(clientX, clientY);
    if (!point || !isInsideInteractivePlot(point)) {
      if (dragRef.current || startAnchorRef.current || pendingCreationRef.current || parallelDraftRef.current || rotatedRectangleDraftRef.current) {
        cancelGesture();
      }
      return;
    }
    const drag = dragRef.current;
    if (drag) {
      if (drag.clickEditor && !previewRef.current) setEditor(drag.clickEditor);
      // A displaced note's visible centre can be far from its stored
      // position. A round trip to the grab point must leave both anchors intact.
      const returned = drag.drawing.tool === "price-note" && drag.anchorIndex === 1 &&
        Math.hypot(point.x - drag.originPoint.x, point.y - drag.originPoint.y) < 2;
      const released = previewRef.current;
      if (released && (returned || !emitReplace(released))) paintOverlay(false);
      else if (released && drag.drawing.tool === "price-note" && drag.anchorIndex === 1) {
        // Keep the last preview placement on release, without storing a
        // collision correction in the user's anchors.
        const scene = drawings.map(d => d.id === released.id ? released : d);
        const placed = resolvePriceBoxes(scene, pointFor, boundedPlot, priceObstacles, priceBoxes, released.id);
        const box = placed.get(released.id);
        if (box) priceHistory.set(released.id, box);
      }
      dragRef.current = null;
      setDraggingDrawingId(null);
      previewRef.current = null;
      setPreview(null);
      return;
    }
    const startAnchor = startAnchorRef.current;
    if (!startAnchor) return;
    const endAnchor = anchorFromPoint(point.x, point.y);
    const moved = creationMovedRef.current || (creationStartPointRef.current &&
      Math.hypot(point.x - creationStartPointRef.current.x, point.y - creationStartPointRef.current.y) >= 4);
    const channel = parallelDraftRef.current ?? rotatedRectangleDraftRef.current;
    const first = channel?.first ?? startAnchor;
    const draft = creationDraft(first, endAnchor, drawingId());
    setPreview(null);
    if (!channel && ((!moved && !creationUsingPendingRef.current) || !draft)) {
      pendingCreationRef.current = { tool: activeTool, anchor: first };
    } else if ((activeTool === "parallel-channel" || activeTool === "rotated-rectangle") && !channel && draft) {
      // A drag or two distinct clicks define the base. A third point gives the offset.
      if (activeTool === "parallel-channel") parallelDraftRef.current = { first, second: endAnchor };
      else rotatedRectangleDraftRef.current = { first, second: endAnchor };
      setPreview(normalized(draft));
    } else if (draft && emitAdd(draft)) {
      parallelDraftRef.current = null;
      rotatedRectangleDraftRef.current = null;
    }
    startAnchorRef.current = null;
    creationStartPointRef.current = null;
    creationMovedRef.current = false;
    creationUsingPendingRef.current = false;
  }

  function cancelGesture() {
    pendingPointerMoveRef.current = null;
    if (pointerMoveFrameRef.current !== null) {
      if (pointerMoveFrameKindRef.current === "raf" && typeof window !== "undefined") {
        window.cancelAnimationFrame(pointerMoveFrameRef.current);
      } else if (typeof window !== "undefined") {
        window.clearTimeout(pointerMoveFrameRef.current);
      }
      pointerMoveFrameRef.current = null;
      pointerMoveFrameKindRef.current = null;
    }
    // No React preview state changes for a drag. Restore the original pixels
    // even when cancelling does not otherwise cause the overlay to repaint.
    if (previewRef.current) paintOverlay(false);
    dragRef.current = null;
    setDraggingDrawingId(null);
    previewRef.current = null;
    startAnchorRef.current = null;
    creationStartPointRef.current = null;
    creationMovedRef.current = false;
    creationUsingPendingRef.current = false;
    pendingCreationRef.current = null;
    parallelDraftRef.current = null;
    rotatedRectangleDraftRef.current = null;
    setPreview(null);
  }

  function capturePointer(target: Element, pointerId: number) {
    if (!Number.isFinite(pointerId)) return;
    const captureTarget = target as Element & {
      setPointerCapture?: (id: number) => void;
    };
    captureTarget.setPointerCapture?.(pointerId);
    capturedPointerRef.current = { target, pointerId };
  }

  function releaseCapturedPointer(pointerId?: number) {
    const captured = capturedPointerRef.current;
    if (
      !captured ||
      (pointerId !== undefined && captured.pointerId !== pointerId)
    ) {
      return;
    }
    capturedPointerRef.current = null;
    const captureTarget = captured.target as Element & {
      releasePointerCapture?: (id: number) => void;
    };
    captureTarget.releasePointerCapture?.(captured.pointerId);
  }

  function ownsPointer(pointerId: number) {
    return capturedPointerRef.current?.pointerId === pointerId && capturedPointerRef.current !== null;
  }

  useLayoutEffect(() => {
    gestureHandlersRef.current = {
      activeTool,
      pointerDown: handlePointerDown,
      pointerMove: handlePointerMove,
      pointerUp: handlePointerUp,
      pointerCancel: cancelGesture,
      doubleClick(event) {
        if (activeTool !== "cursor" || drawingsReadOnly || noteEditor || editor) return;
        const point = pointFromClient(event.clientX, event.clientY);
        const drawing = point && hitDrawing(point);
        if (!drawing || drawing.tool !== "price-note" || drawing.locked) return;
        event.preventDefault();
        event.stopPropagation();
        openNote(drawing);
      },
    };
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = canvas?.closest(".chart-stage");
    if (!stage) return;
    const fromTextEditor = (event: Event) => {
      const target = event.target as (Element & { closest?: (selector: string) => Element | null }) | null;
      return Boolean(target?.closest?.(".drawing-text-editor-shell, .drawing-text-card-control"));
    };
    const onPointerDown = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      // Stage capture runs before overlay controls. Only chart surfaces may
      // start a drawing gesture; otherwise an underlying drawing would steal
      // the control's pointerup through setPointerCapture.
      if (!target) return;
      const interactiveTarget = target.closest(
        '.drawing-text-editor-shell, .drawing-text-card-control, button, a[href], form, input, select, textarea, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="dialog"], [role="menu"], [role="listbox"], [tabindex]',
      );
      // A focusable workspace outside the stage is a navigation container,
      // not an overlay owning this pointer. Do not let closest escape scope.
      if (interactiveTarget && interactiveTarget !== stage && stage.contains(interactiveTarget)) return;
      const surface = target.closest(".lightweight-chart, .drawing-canvas");
      if (target !== stage && (!surface || !stage.contains(surface))) return;
      const handlers = gestureHandlersRef.current;
      if (handlers?.activeTool !== "cursor") return;
      const pointer = event as PointerEvent;
      if (capturedPointerRef.current && !ownsPointer(pointer.pointerId)) return;
      const owned = handlers.pointerDown(
        pointer.clientX,
        pointer.clientY,
        pointer.pointerType,
      );
      if (!owned) return;
      if (dragRef.current?.drawing.tool !== "text") {
        stage.closest<HTMLElement>("#recall-room")?.focus({ preventScroll: true });
      }
      pointer.preventDefault();
      pointer.stopPropagation();
      if (dragRef.current) {
        capturePointer(stage, pointer.pointerId);
      }
    };
    const onPointerMove = (event: Event) => {
      if (fromTextEditor(event)) return;
      const handlers = gestureHandlersRef.current;
      if (
        handlers?.activeTool !== "cursor" ||
        !ownsPointer((event as PointerEvent).pointerId)
      ) {
        return;
      }
      const pointer = event as PointerEvent;
      pointer.preventDefault();
      pointer.stopPropagation();
      handlers.pointerMove(pointer.clientX, pointer.clientY);
    };
    const onPointerUp = (event: Event) => {
      if (fromTextEditor(event)) return;
      const handlers = gestureHandlersRef.current;
      if (
        handlers?.activeTool !== "cursor" ||
        !ownsPointer((event as PointerEvent).pointerId)
      ) {
        return;
      }
      const pointer = event as PointerEvent;
      pointer.preventDefault();
      pointer.stopPropagation();
      handlers.pointerUp(pointer.clientX, pointer.clientY);
      releaseCapturedPointer(pointer.pointerId);
    };
    const onPointerCancel = (event: Event) => {
      if (!ownsPointer((event as PointerEvent).pointerId)) return;
      const pointer = event as PointerEvent;
      pointer.preventDefault();
      pointer.stopPropagation();
      gestureHandlersRef.current?.pointerCancel();
      releaseCapturedPointer(pointer.pointerId);
    };
    const onLostPointerCapture = (event: Event) => {
      // A plain lost-capture notification has no ID. Cancel conservatively.
      const id = (event as PointerEvent).pointerId;
      if (!capturedPointerRef.current || (id !== undefined && !ownsPointer(id))) return;
      gestureHandlersRef.current?.pointerCancel();
      capturedPointerRef.current = null;
    };
    // The focused element can still be the toolbar while the chart owns the drag.
    const cancelWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing ||
          (!capturedPointerRef.current && !parallelDraftRef.current && !rotatedRectangleDraftRef.current &&
            !startAnchorRef.current && !pendingCreationRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
      gestureHandlersRef.current?.pointerCancel();
      releaseCapturedPointer();
    };
    window.addEventListener("keydown", cancelWithEscape, true);
    const onDoubleClick = (event: Event) => {
      const target = event.target;
      if (target !== stage && !(target instanceof Element && target.closest(".lightweight-chart, .drawing-canvas"))) return;
      gestureHandlersRef.current?.doubleClick(event as MouseEvent);
    };
    stage.addEventListener("dblclick", onDoubleClick, true);
    stage.addEventListener("pointerdown", onPointerDown, true);
    stage.addEventListener("pointermove", onPointerMove, true);
    stage.addEventListener("pointerup", onPointerUp, true);
    stage.addEventListener("pointercancel", onPointerCancel, true);
    stage.addEventListener(
      "lostpointercapture",
      onLostPointerCapture,
      true,
    );
    return () => {
      window.removeEventListener("keydown", cancelWithEscape, true);
      stage.removeEventListener("dblclick", onDoubleClick, true);
      stage.removeEventListener("pointerdown", onPointerDown, true);
      stage.removeEventListener("pointermove", onPointerMove, true);
      stage.removeEventListener("pointerup", onPointerUp, true);
      stage.removeEventListener(
        "pointercancel",
        onPointerCancel,
        true,
      );
      stage.removeEventListener(
        "lostpointercapture",
        onLostPointerCapture,
        true,
      );
      dragRef.current = null;
      previewRef.current = null;
      startAnchorRef.current = null;
      parallelDraftRef.current = null;
      rotatedRectangleDraftRef.current = null;
      capturedPointerRef.current = null;
      gestureHandlersRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (previewRef.current?.id === "pending" || pendingCreationRef.current || parallelDraftRef.current || rotatedRectangleDraftRef.current || startAnchorRef.current) {
      gestureHandlersRef.current?.pointerCancel();
      releaseCapturedPointer();
    }
  }, [activeTool, cursor, episodeId]);

  const drawingMode = activeTool !== "cursor";
  const editorFrame = editor
    ? textEditorFrame(editor.value, editor.textWidth, editor.fontSize, editor.x, editor.y, Boolean(editor.drawing))
    : null;
  const editorControlStyle = editorFrame
    ? {
        flex: "0 0 auto",
        flexShrink: 0,
        minHeight: editorFrame.controlHeight,
        height: editorFrame.controlHeight,
        whiteSpace: "nowrap" as const,
        boxSizing: "border-box" as const,
      }
    : undefined;
  const editorButtonStyle = editorControlStyle
    ? {
        ...editorControlStyle,
        color: "var(--text)",
        background: "var(--surface)",
        border: "1px solid var(--line-soft)",
        borderRadius: "4px",
        padding: "0 8px",
        cursor: "pointer",
      }
    : undefined;
  const editorFieldStyle = editorControlStyle
    ? {
        ...editorControlStyle,
        color: "var(--text)",
        background: "var(--surface)",
        border: "1px solid var(--line-soft)",
        borderRadius: "4px",
        padding: "0 6px",
      }
    : undefined;
  const editorColorStyle = editorFrame
    ? {
        ...editorControlStyle,
        width: editorFrame.controlHeight,
        padding: "2px",
        background: "var(--surface)",
        borderRadius: "4px",
        boxShadow: "0 0 0 1px var(--line-soft)",
      }
    : undefined;
  return (
    <div
      className={`drawing-canvas ${drawingMode ? "drawing-mode" : ""}`}
      style={editor || noteEditor ? { zIndex: 9 } : undefined}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="绘图画布"
        onPointerDown={(event) => {
          if (capturedPointerRef.current && !ownsPointer(event.pointerId)) return;
          if (!handlePointerDown(event.clientX, event.clientY)) return;
          event.preventDefault();
          event.stopPropagation();
          if (startAnchorRef.current || dragRef.current) {
            capturePointer(event.currentTarget, event.pointerId);
          }
        }}
        onPointerLeave={(event) => {
          if (capturedPointerRef.current && !ownsPointer(event.pointerId)) return;
          if (activeTool === "price-label") cancelGesture();
        }}
        onPointerMove={(event) => {
          if (capturedPointerRef.current && !ownsPointer(event.pointerId)) return;
          if (activeTool !== "price-label" && !capturedPointerRef.current && !pendingCreationRef.current && !parallelDraftRef.current && !rotatedRectangleDraftRef.current) return;
          event.preventDefault();
          event.stopPropagation();
          handlePointerMove(event.clientX, event.clientY);
        }}
        onPointerUp={(event) => {
          if (!ownsPointer(event.pointerId)) return;
          event.preventDefault();
          event.stopPropagation();
          handlePointerUp(event.clientX, event.clientY);
          releaseCapturedPointer(event.pointerId);
        }}
        onPointerCancel={(event) => {
          if (!ownsPointer(event.pointerId)) return;
          event.preventDefault();
          event.stopPropagation();
          cancelGesture();
          releaseCapturedPointer(event.pointerId);
        }}
        onLostPointerCapture={(event) => {
          if (!ownsPointer(event.pointerId)) return;
          cancelGesture();
          capturedPointerRef.current = null;
        }}
      />
      {noteEditor && editingNote && editingBox && noteOverlay && (
        <div
          className="drawing-text-editor-shell drawing-price-note-editor"
          data-compact={noteOverlay.frame.h < 152}
          role="group"
          aria-label="编辑价格注释文字"
          style={{
            left: noteOverlay.frame.x, top: noteOverlay.frame.y,
            width: noteOverlay.frame.w, height: noteOverlay.frame.h,
          }}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) closeNote(true);
          }}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey && event.target instanceof HTMLTextAreaElement)) {
              event.preventDefault();
              closeNote(event.key === "Enter");
            }
          }}
        >
          <strong style={{ color: editingNote.style.color }}>{editingBox.label}</strong>
          <textarea
            autoFocus
            aria-label="当时的判断"
            placeholder="写下当时的判断…"
            value={noteEditor.value}
            onChange={event => setNoteEditor({ ...noteEditor, value: event.target.value })}
          />
          <div>
            <span>Shift + Enter 换行</span>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => closeNote(false)}>取消</button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => closeNote(true)}>完成</button>
          </div>
        </div>
      )}
      {!editingBox && floatingEditFrame && (
        <div
          className="drawing-edit-toolbar"
          role="toolbar"
          aria-label={`编辑${names[floatingEditFrame.drawing.tool]}`}
          style={{
            position: "absolute",
            zIndex: 11,
            left: floatingEditFrame.left,
            top: floatingEditFrame.top,
            transform: floatingEditFrame.alignBottom ? "translateY(-100%)" : undefined,
            width: floatingEditFrame.width,
            maxWidth: "calc(100% - 16px)",
            minHeight: floatingEditFrame.height,
            boxSizing: "border-box",
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <span className="drawing-edit-toolbar-group" aria-label="线条颜色">
            {DRAWING_STYLE_COLORS.map((color) => (
              <button
                key={color.value}
                type="button"
                className={`drawing-edit-swatch${floatingEditFrame.drawing.style.color.toLowerCase() === color.value ? " selected" : ""}`}
                aria-label={`线条颜色 ${color.label}`}
                aria-pressed={floatingEditFrame.drawing.style.color.toLowerCase() === color.value}
                title={`线条颜色：${color.label}`}
                disabled={floatingEditFrame.drawing.locked}
                style={{ "--drawing-swatch": color.value } as CSSProperties}
                onClick={() => replaceDrawingStyle(floatingEditFrame.drawing, { ...floatingEditFrame.drawing.style, color: color.value })}
              />
            ))}
            <input type="color" aria-label="自选线条颜色" title="自选线条颜色"
              disabled={floatingEditFrame.drawing.locked}
              value={floatingEditFrame.drawing.style.color}
              style={{ width: 18, height: 20, padding: 0, border: 0, background: "transparent" }}
              onChange={event => replaceDrawingStyle(floatingEditFrame.drawing, { ...floatingEditFrame.drawing.style, color: event.target.value })}
            />
          </span>
          <span className="drawing-edit-toolbar-separator" aria-hidden="true" />
          {floatingEditFrame.drawing.tool !== "price-label" && (
            <>
              <span className="drawing-edit-toolbar-group" aria-label="线宽">
                <button
                  type="button"
                  className="drawing-edit-width selected"
                  aria-label={`线宽 ${floatingEditFrame.drawing.style.lineWidth}px`}
                  title="线宽 · 点击切换"
                  disabled={floatingEditFrame.drawing.locked}
                  onClick={() => {
                    const current = Math.max(1, Math.min(4, Math.round(floatingEditFrame.drawing.style.lineWidth)));
                    const lineWidth = current === 4 ? 1 : current + 1;
                    replaceDrawingStyle(floatingEditFrame.drawing, { ...floatingEditFrame.drawing.style, lineWidth });
                  }}
                >
                  <span style={{ height: Math.min(4, floatingEditFrame.drawing.style.lineWidth), width: 14 }} aria-hidden="true" />
                  <span className="drawing-edit-width-value">{Math.round(floatingEditFrame.drawing.style.lineWidth)} px</span>
                </button>
              </span>
              <span className="drawing-edit-toolbar-separator" aria-hidden="true" />
              <button
                type="button"
                className={`drawing-edit-line-style${floatingEditFrame.drawing.style.lineStyle === "dashed" ? " dashed" : ""}`}
                aria-label={floatingEditFrame.drawing.style.lineStyle === "dashed" ? "实线" : "虚线"}
                title={floatingEditFrame.drawing.style.lineStyle === "dashed" ? "切换为实线" : "切换为虚线"}
                disabled={floatingEditFrame.drawing.locked}
                onClick={() => replaceDrawingStyle(floatingEditFrame.drawing, { ...floatingEditFrame.drawing.style, lineStyle: floatingEditFrame.drawing.style.lineStyle === "dashed" ? "solid" : "dashed" })}
              >
                <span aria-hidden="true" />
              </button>
              <span className="drawing-edit-toolbar-separator" aria-hidden="true" />
            </>
          )}
          {floatingEditFrame.drawing.tool === "price-note" && (
            <button
              type="button" className="drawing-edit-action drawing-edit-action-icon"
              aria-label="编辑判断" title="编辑判断（双击价格注释）"
              disabled={floatingEditFrame.drawing.locked}
              onClick={() => openNote(floatingEditFrame.drawing)}
            >
              <Pencil size={15} />
            </button>
          )}
          <button
            type="button"
            className={`drawing-edit-action drawing-edit-action-icon${floatingEditFrame.drawing.locked ? " selected" : ""}`}
            aria-label={floatingEditFrame.drawing.locked ? "解锁图形" : "锁定图形"}
            aria-pressed={floatingEditFrame.drawing.locked}
            title={floatingEditFrame.drawing.locked ? "解锁图形" : "锁定图形"}
            onClick={() => onCommand({ type: "toggle-locked", id: floatingEditFrame.drawing.id })}
          >
            {floatingEditFrame.drawing.locked
              ? <Lock size={14} aria-hidden="true" />
              : <Unlock size={14} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="drawing-edit-action drawing-edit-action-icon danger"
            aria-label={`删除${names[floatingEditFrame.drawing.tool]}`}
            title="删除图形"
            disabled={floatingEditFrame.drawing.locked}
            onClick={() => onCommand({ type: "delete", id: floatingEditFrame.drawing.id })}
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {validationError && (
        <p className="drawing-validation-error" role="alert">
          {validationError}
        </p>
      )}
      {size.width > 0 && size.height > 0 && drawings.map((drawing) => {
        if (drawing.hidden || drawing.tool !== "text") return null;
        if (!Number.isFinite(drawing.canvasX) || !Number.isFinite(drawing.canvasY)) return null;
        const { layout, geometry } = textGeometryForDrawing(drawing);
        if (!layout.canExpand) return null;
        const expanded = expandedTextIds.has(drawing.id);
        return (
          <button
            key={`text-card-toggle-${drawing.id}`}
            type="button"
            className="drawing-text-card-control"
            aria-label={`${expanded ? "收起" : "展开"}文字 ${drawing.id}`}
            title={expanded ? "收起文字" : "展开文字"}
            style={{
              position: "absolute",
              zIndex: 5,
              pointerEvents: "auto",
              left: Math.max(4, Math.min(
                Math.max(4, boundedPlot.width - textCardLayoutOptions.controlWidth - 4),
                geometry.x + geometry.width - textCardLayoutOptions.controlWidth,
              )),
              top: Math.max(4, Math.min(
                Math.max(4, boundedPlot.height - textCardLayoutOptions.controlHeight - 4),
                geometry.y + geometry.height - textCardLayoutOptions.controlHeight,
              )),
              width: textCardLayoutOptions.controlWidth,
              height: textCardLayoutOptions.controlHeight,
              minWidth: textCardLayoutOptions.controlWidth,
              minHeight: textCardLayoutOptions.controlHeight,
              padding: "4px 6px",
              boxSizing: "border-box",
              border: "1px solid rgba(140, 189, 255, 0.65)",
              borderRadius: 3,
              color: "#cfe3ff",
              background: "rgba(16, 23, 34, 0.92)",
              fontSize: 12,
              lineHeight: "18px",
              cursor: "pointer",
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => setExpandedTextIds((current) => {
              const next = new Set(current);
              if (next.has(drawing.id)) next.delete(drawing.id);
              else next.add(drawing.id);
              return next;
            })}
          >
            {expanded ? "收起" : "展开"}
          </button>
        );
      })}
      {editor && editorFrame && (
        <div
          className="drawing-text-editor-shell"
          data-recall={recallEditor || undefined}
          onKeyDown={event => {
            if (!recallEditor || event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancelEditorRef.current = true;
              setEditor(null);
            }
          }}
          style={{
            position: "absolute",
            zIndex: 10,
            pointerEvents: "auto",
            display: "grid",
            gap: 2,
            overflow: "hidden",
            overflowY: "hidden",
            gridTemplateRows: `${editorFrame.styleBarHeight}px minmax(0, 1fr) ${editorFrame.hintHeight}px`,
            background: "var(--surface-elevated)",
            borderRadius: "6px",
            boxShadow: "0 0 0 1px var(--line-soft)",
            ...editorFrame.style,
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div
            className="drawing-text-style-bar"
            aria-label="文字样式"
            style={{
              display: "flex",
              flexWrap: recallEditor ? "wrap" : "nowrap",
              gap: 2,
              alignItems: "center",
              minWidth: 0,
              minHeight: editorFrame.styleBarHeight,
              width: "100%",
              maxWidth: "100%",
              overflowX: recallEditor ? "hidden" : "auto",
              overflowY: "hidden",
              whiteSpace: "nowrap",
              flexShrink: 0,
              background: "var(--surface)",
              borderRadius: "4px",
              boxShadow: "inset 0 0 0 1px var(--line-soft)",
              position: "relative",
              zIndex: 7,
            }}
            onPointerDown={(event) => {
              event.stopPropagation();
              preserveEditorForControl();
            }}
          >
            <button
              type="button"
              style={editorButtonStyle}
              aria-label={editor.placement === "canvas" ? "改为锚定文字" : "改为自由文字"}
              onClick={() => setEditor((current) => {
                if (!current) return current;
                const placement = current.placement === "canvas" ? "anchor" : "canvas";
                return {
                  ...current,
                  placement,
                  background:
                    placement === "canvas" &&
                    current.background === DEFAULT_TEXT_CARD_BACKGROUND
                      ? "transparent"
                      : current.background,
                  canvasX: size.width > 0 ? current.x / size.width : current.canvasX,
                  canvasY: size.height > 0 ? current.y / size.height : current.canvasY,
                };
              })}
            >
              {recallEditor ? editor.placement === "canvas" ? "固定在画面" : "跟随 K 线"
                : editor.placement === "canvas" ? "锚定" : "自由"}
            </button>
            {editor.placement === "canvas" && (
              <button
                type="button"
                style={editorButtonStyle}
                aria-label="定位所选文字"
                onClick={() => setEditor((current) => {
                  if (!current || size.width <= 0 || size.height <= 0) return current;
                  const layout = textLayout(current.value, current.textWidth, current.fontSize, size.width - 4);
                  const width = layout.width;
                  const height = layout.height;
                  const x = Math.max(2, Math.min(size.width - width - 2, current.x));
                  const y = Math.max(2, Math.min(size.height - height - 2, current.y));
                  return {
                    ...current,
                    x,
                    y,
                    canvasX: x / size.width,
                    canvasY: y / size.height,
                  };
                })}
              >
                定位
              </button>
            )}
            <label style={editorControlStyle}>
              <span className="sr-only">字号</span>
              <select
                aria-label="文字字号"
                value={editor.fontSize}
                style={editorFieldStyle}
                onChange={(event) => setEditor((current) => current ? { ...current, fontSize: Number(event.target.value) as TextEditor["fontSize"] } : current)}
              >
                {[12, 14, 16, 18, 20, 24, 32].map((fontSize) => <option key={fontSize} value={fontSize}>{fontSize}px</option>)}
              </select>
            </label>
            <span className="drawing-text-palette" aria-label="文字快捷颜色" style={editorControlStyle}>
              {DRAWING_STYLE_COLORS.map((color) => (
                <button
                  key={color.value}
                  type="button"
                  className={`drawing-edit-swatch${editor.color.toLowerCase() === color.value ? " selected" : ""}`}
                  aria-label={`文字颜色 ${color.label}`}
                  aria-pressed={editor.color.toLowerCase() === color.value}
                  title={`文字颜色：${color.label}`}
                  style={{ "--drawing-swatch": color.value } as CSSProperties}
                  onClick={() => setEditor((current) => current ? { ...current, color: color.value } : current)}
                />
              ))}
            </span>
            <label style={editorControlStyle}>
              <span className="sr-only">文字颜色</span>
              <input
                type="color"
                aria-label="文字颜色"
                value={editor.color}
                style={editorColorStyle}
                onChange={(event) => setEditor((current) => current ? { ...current, color: event.target.value } : current)}
              />
            </label>
            <label style={editorControlStyle}>
              <span className="drawing-text-width-label" aria-hidden="true">宽</span>
              <span className="sr-only">文字宽度</span>
              <input
                type="number"
                aria-label="文字宽度"
                min={36}
                max={Math.max(36, size.width)}
                value={Math.round(editor.textWidth)}
                style={editorFieldStyle}
                onChange={(event) => setEditor((current) => current ? {
                  ...current,
                  // Deliberate user edits are capped to this canvas. Existing
                  // stored desired widths remain untouched until edited and
                  // are only clamped by textLayout while rendered.
                  textWidth: Math.min(
                    Math.max(1, size.width),
                    Math.max(36, Number(event.target.value) || 36),
                  ),
                } : current)}
              />
              <span className="drawing-text-width-unit" aria-hidden="true">px</span>
            </label>
            <button
              type="button"
              style={editorButtonStyle}
              aria-label="切换文字背景"
              aria-pressed={editor.background !== "transparent"}
              onClick={() => setEditor((current) => current ? { ...current, background: current.background === "transparent" ? "rgba(16, 23, 34, 0.86)" : "transparent" } : current)}
            >
              背景{recallEditor && (editor.background === "transparent" ? "关" : "开")}
            </button>
          </div>
          <textarea
            ref={textareaRef}
            autoFocus
            className="drawing-text-editor"
            aria-label="文字标注"
            placeholder={recallEditor ? "写下你的观察…" : undefined}
            value={editor.value}
            rows={3}
            style={{ position: "static", width: "100%", minWidth: 0, maxWidth: "100%", minHeight: editorFrame.textareaMinHeight, height: "100%", overflowY: "auto", boxSizing: "border-box", pointerEvents: "auto", fontSize: editor.fontSize, lineHeight: `${editorFrame.lineHeight}px`, padding: "3px 6px", background: editor.background === "transparent" ? "#101722" : editor.background }}
            onChange={(event) => setEditor((current) => current ? { ...current, value: event.target.value } : current)}
            onCompositionStart={() => { compositionRef.current = true; }}
            onCompositionEnd={() => { compositionRef.current = false; }}
            onBlur={(event) => {
              if (cancelEditorRef.current) {
                cancelEditorRef.current = false;
                return;
              }
              const nextTarget = event.relatedTarget;
              if (nextTarget instanceof Node && event.currentTarget.parentElement?.contains(nextTarget)) return;
              commitText();
            }}
            onKeyDown={(event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
              if (event.key === "Escape") {
                event.preventDefault();
                cancelEditorRef.current = true;
                setEditor(null);
                return;
              }
              if (
                event.key === "Enter" &&
                !multilineText &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                !compositionRef.current &&
                !event.metaKey &&
                !event.ctrlKey
              ) {
                event.preventDefault();
                commitText();
                return;
              }
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                !event.nativeEvent.isComposing &&
                !compositionRef.current
              ) {
                event.preventDefault();
                commitText();
              }
            }}
          />
          {recallEditor ? <div className="drawing-editor-actions">
            <span>⌘ / Ctrl + Enter 完成</span>
            <button type="button" onClick={() => { cancelEditorRef.current = true; setEditor(null); }}>取消</button>
            <button type="button" onClick={commitText}>完成</button>
          </div> : <span className="drawing-text-editor-hint" style={{ color: "#8392a7", fontSize: 12, lineHeight: `${editorFrame.hintHeight}px`, whiteSpace: "nowrap", overflowX: "auto", overflowY: "hidden", display: "block" }}>Enter 换行 · ⌘/Ctrl+Enter 完成 · Esc 取消</span>}
        </div>
      )}
    </div>
  );
});

export const DrawingCanvas = memo(DrawingCanvasImpl);
