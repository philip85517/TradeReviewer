import { projectLogicalX } from "./replay-chart-time";
import type { ChartOptions, DeepPartial, IChartApi, ISeriesApi, IPrimitivePaneRenderer, IPrimitivePaneView, TimeMark, MouseEventParams, CreatePriceLineOptions, SeriesOptionsMap, Time } from 'lightweight-charts';
import { addSpacedCandles } from "./replay-spaced-candles";
import { REPLAY_MOVING_AVERAGES, replayMovingAverageData } from "./replay-chart-indicators";
import { formatPrice } from '../../lib/market/format-price';
import type { NormalizedDrawing } from '../../lib/chart/drawings';
import type { Candle } from '../../lib/market/types';
import { containingCandleTime } from '../../lib/chart/chart-scale';
import { clearMarkerCandles, type MarkerCandlePane, markerDisplayGeometry, markerLogicalPosition, markerRightLabelBoundary, markerTimelineTimes } from '../../lib/chart/marker-geometry';
import { canvasTextFont, textCardGeometry, textCardLayout, textCardLayoutOptions } from '../../lib/chart/text-geometry';
import type { ScreenBox } from './price-boxes';
import { paintDrawingScene } from './drawing-canvas';
export const CANONICAL_CAPTURE_FRAME = { version: 1, width: 1280, height: 720, pixelRatio: 2 } as const;
export const COST_LINE_ID = 'replay-average-cost';
export type CanonicalChartMarker = {
    time: Time;
    price: number;
    position: 'aboveBar' | 'belowBar';
    color: string;
    shape: 'diamond';
    actionLabel: string;
    text: string;
    executionIds?: string[];
    fillCount?: number;
    /** Small media-coordinate separation for multiple fills on one candle. */
    offsetX?: number;
    offsetY?: number;
};
export type CanonicalCaptureScene = {
    spacedCandles?: boolean;
    showMA?: boolean;
    chartOptions: DeepPartial<ChartOptions>;
    candleOptions: DeepPartial<SeriesOptionsMap['Candlestick']>;
    volumeOptions: DeepPartial<SeriesOptionsMap['Histogram']>;
    volumeScaleOptions: Parameters<ReturnType<ISeriesApi<'Histogram'>['priceScale']>['applyOptions']>[0];
    candles: Candle[];
    markers: CanonicalChartMarker[];
    priceLines: CreatePriceLineOptions[];
    drawings: NormalizedDrawing[];
    logicalRange: {
        from: number;
        to: number;
    };
    priceRange: {
        from: number;
        to: number;
    };
    currency: string;
    plannedRiskAmount?: string;
    /** Optional live card state; omitted captures use the compact summary. */
    expandedTextIds?: readonly string[];
};

export type MarkerProjection = {
  /** Actual compact fill text, including any shift around candles/other fills. */
  onLabel?: (marker: CanonicalChartMarker, box: ScreenBox) => void;
    timeToX: (time: Time) => number | null;
    priceToY: (price: number) => number | null;
  /** Right edge of the plot pane, before the price axis begins. */
  maxX?: number;
  /** Bottom of the plot pane in media coordinates, above the time axis. */
  maxY?: number;
  /** Left edge of the measured right-axis label keep-out area. */
  rightLabelBoundaryX?: number;
  /** Live simulated pairs only. Canonical capture retains the standard layout. */
  candlePane?: MarkerCandlePane & { painted: Map<CanonicalChartMarker, { x: number; y: number }> };
};

function markerTextPlacement(x: number, radius: number, textWidth: number, boundary: number, compact: boolean) {
    const rightTextX = x + radius + 4;
    const leftTextX = x - radius - 4;
    const preferLeft = (compact || rightTextX + textWidth > boundary) && leftTextX - textWidth >= 0;
    return { rightTextX, leftTextX, preferLeft };
}

type MarkerBox = { left: number; right: number; top: number; bottom: number };

/** Per-paint broad phase. Unusual bounds use the original linear predicate. */
class MarkerBoxIndex<T> {
    private cells = new Map<string, T[]>();
    private all: T[] = [];
    private fallback: T[] = [];

    private keys(box: MarkerBox): string[] | null {
        const values = [box.left, box.right, box.top, box.bottom];
        if (!values.every(value => Number.isFinite(value) && Math.abs(value) <= 2 ** 32) || box.left > box.right || box.top > box.bottom) return null;
        const [left, right, top, bottom] = values.map(value => Math.floor(value / 64));
        if (![left, right, top, bottom].every(Number.isSafeInteger) ||
            right - left > 64 || bottom - top > 64 || (right - left + 1) * (bottom - top + 1) > 256) return null;
        const keys: string[] = [];
        for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) keys.push(`${x},${y}`);
        return keys;
    }

    add(item: T, box: MarkerBox) {
        this.all.push(item);
        const keys = this.keys(box);
        if (!keys) { this.fallback.push(item); return; }
        for (const key of keys) {
            const cell = this.cells.get(key);
            if (cell) cell.push(item); else this.cells.set(key, [item]);
        }
    }

    some(box: MarkerBox, predicate: (item: T) => boolean): boolean {
        const keys = this.keys(box);
        if (!keys) return this.all.some(predicate);
        if (this.fallback.some(predicate)) return true;
        for (const key of keys) if (this.cells.get(key)?.some(predicate)) return true;
        return false;
    }
}

/** A primitive owns one numeric layout snapshot; no mutable marker objects are retained. */
export function createExecutionMarkerPainter() {
    type Layout = { textX: number; textY: number; shouldPlaceLeft: boolean } | null;
    let previous: { key: unknown[]; layouts: Layout[] } | undefined;
    type Projected = { marker: CanonicalChartMarker; geometry: ReturnType<typeof markerDisplayGeometry>; anchorX: number; anchorY: number; elbow?: boolean };
    type State = { steps: Array<['time', Time] | ['price', number]>; witness?: unknown[]; projected?: Projected[]; widths?: number[]; layouts?: Layout[] };
    type Scene = { readonly markers: readonly CanonicalChartMarker[] };
    let scenes = new WeakMap<Scene, State>();
    function draw(context: CanvasRenderingContext2D, markers: readonly CanonicalChartMarker[], projection: MarkerProjection, state?: State) {
            if (!markers.length) { previous = undefined; return; }
            let witness: unknown[] | undefined;
            let sameWitness = false;
            let currentProjection = projection;
            if (state) {
                const times = new Map<Time, number | null>();
                const prices = new Map<number, number | null>();
                witness = [projection.maxX, projection.maxY, projection.rightLabelBoundaryX, !!projection.candlePane];
                for (const [kind, value] of state.steps) {
                    if (kind === 'time') { const result = projection.timeToX(value); times.set(value, result); witness.push(result); }
                    else { const result = projection.priceToY(value); prices.set(value, result); witness.push(result); }
                }
                sameWitness = !!state.witness && witness.every((value, i) => Object.is(value, state.witness![i]));
                currentProjection = { ...projection, timeToX: time => times.get(time)!, priceToY: price => prices.get(price)! };
            }
            const anchors = sameWitness && state?.projected ? state.projected : markers.flatMap(marker => {
                const x = currentProjection.timeToX(marker.time);
                const anchorY = currentProjection.priceToY(marker.price);
                if (x === null || anchorY === null || !Number.isFinite(x) || !Number.isFinite(anchorY)) return [];
                const geometry = markerDisplayGeometry({
                    anchorX: x,
                    anchorY,
                    position: marker.position,
                    offsetX: marker.offsetX,
                    offsetY: marker.offsetY,
                    maxX: projection.maxX,
                    rightLabelBoundaryX: projection.rightLabelBoundaryX,
                });
                return [{ marker, geometry, anchorX: x, anchorY }];
            });
            const widths = new Map<string, number>();
            context.save();
            try {
                context.font = canvasTextFont(12);
                context.textBaseline = 'middle';
                for (const { marker } of anchors) {
                    if (!widths.has(marker.text)) widths.set(marker.text, typeof context.measureText === 'function'
                        ? context.measureText(marker.text).width
                        : Array.from(marker.text).length * 12);
                }
            } finally { context.restore(); }
            // A nearby wick can move without changing any marker witness. Keep the
            // cached anchors immutable and include the adjusted Y in the layout key.
            const { candlePane, maxX = Infinity, rightLabelBoundaryX = maxX } = projection;
            // In replay keep compact action labels on the inside of the
            // timeline, even after the right margin opens up during a pan.
            const compact = !!projection.onLabel && !!candlePane && anchors.length > 2 && anchors.some(a => a.marker.text);
            const projectedMarkers: Projected[] = candlePane ? anchors.map(item => {
                const { geometry, anchorX, anchorY, marker } = item;
                if (anchorX < 0 || anchorX > maxX || anchorY < 0 || anchorY > candlePane.bottom) return item;
                const width = widths.get(marker.text)!;
                const { rightTextX, leftTextX, preferLeft } = markerTextPlacement(geometry.x, geometry.radius, width, rightLabelBoundaryX, compact);
                const textEdge = preferLeft ? leftTextX - width : rightTextX + width;
                const y = clearMarkerCandles(candlePane, projection.priceToY, geometry, anchorX, anchorY, textEdge, marker.position);
                return y === geometry.y ? item : { ...item, geometry: { ...geometry, y }, elbow: true };
            }) : anchors;
            if (compact) {
                // Keep the latest fill nearest its candle. Move older pins
                // outwards by one text row, retaining the true price leader.
                const lanes = new MarkerBoxIndex<MarkerBox>();
                const bottom = projection.maxY ?? Infinity;
                for (let i = projectedMarkers.length - 1; i >= 0; i--) {
                    const item = projectedMarkers[i];
                    const { geometry, marker, anchorX, anchorY } = item;
                    if (anchorX < 0 || anchorX > maxX || anchorY < 0 || anchorY > bottom) continue;
                    const { radius } = geometry;
                    // Separate the action column from the candle and price
                    // anchors. The latest callout gets the other side.
                    const columnLimit = rightLabelBoundaryX - radius - (marker.text ? 24 : 0);
                    const x = Math.max(radius, Math.min(columnLimit, geometry.x + (marker.text ? -18 : 18)));
                    const width = widths.get(marker.text)!;
                    const { preferLeft } = markerTextPlacement(x, radius, width, rightLabelBoundaryX, compact);
                    const left = x - radius - (preferLeft ? width + 4 : 0);
                    const right = x + radius + (preferLeft ? 0 : width + 4);
                    const direction = marker.position === 'aboveBar' ? -1 : 1;
                    const free = (y: number) => y >= 9 && y <= bottom - 9 &&
                        !lanes.some({ left: left - 6, right: right + 6, top: y - 14, bottom: y + 14 },
                            b => left < b.right + 6 && right + 6 > b.left && y - 14 < b.bottom && y + 14 > b.top);
                    // As the price axis squeezes the latest pin back onto
                    // its candle, trade horizontal separation for vertical
                    // clearance without changing the true execution point.
                    const squeeze = marker.text ? 0 : Math.max(0, radius * 2.5 - (x - anchorX));
                    const lift = Math.min(radius * 1.5, squeeze, Math.max(0, Math.abs(geometry.y - anchorY) - radius));
                    let y = geometry.y + Math.sign(anchorY - geometry.y) * lift;
                    for (let step = 1; !free(y) && step <= 6; step++) {
                        const next = geometry.y + direction * step * 22;
                        y = next >= 9 && next <= bottom - 9 ? next : geometry.y - direction * step * 22;
                    }
                    if (!free(y)) y = geometry.y;
                    const bounds = { left, right, top: y - 8, bottom: y + 8 };
                    lanes.add(bounds, bounds);
                    if (x !== geometry.x || y !== geometry.y) projectedMarkers[i] = { ...item, geometry: { ...geometry, x, y }, elbow: true };
                }
            }
            const measuredWidths = state ? Array.from(widths.values()) : undefined;
            let layouts = !candlePane && sameWitness && state?.layouts && state.widths && measuredWidths &&
                measuredWidths.length === state.widths.length && measuredWidths.every((value, i) => Object.is(value, state.widths![i]))
                ? state.layouts : undefined;
            let key: unknown[] | undefined;
            if (!layouts) {
                key = [compact, projection.maxX, projection.maxY, projection.rightLabelBoundaryX, projectedMarkers.length];
                for (const { marker, geometry, anchorX, anchorY } of projectedMarkers) key.push(anchorX, anchorY, geometry.x, geometry.y, geometry.radius, marker.text, widths.get(marker.text));
                if (previous && previous.key.length === key.length && key.every((value, i) => Object.is(value, previous!.key[i]))) layouts = previous.layouts;
            }
            if (!layouts) {
                const occupiedLabels = new MarkerBoxIndex<MarkerBox>();
                const diamonds = new MarkerBoxIndex<(typeof projectedMarkers)[number]>();
                for (const item of projectedMarkers) {
                    const { x, y, radius } = item.geometry;
                    diamonds.add(item, { left: x - radius - 2, right: x + radius + 2, top: y - radius - 2, bottom: y + radius + 2 });
                }
                const { maxX = Infinity, maxY = Infinity, rightLabelBoundaryX = maxX } = projection;
                const bounded = Number.isFinite(maxX) && Number.isFinite(maxY);
                const shifts = [-4, 4, -8, 8, -12, 12];
                layouts = projectedMarkers.map(({ marker, geometry, anchorX }) => {
                    const { x, y, radius } = geometry;
                    if (bounded && (anchorX < 0 || anchorX > maxX || y < 0 || y > maxY)) return null;
                    if (!marker.text) return null;
                    const textWidth = widths.get(marker.text)!;
                    const { rightTextX, leftTextX, preferLeft } = markerTextPlacement(x, radius, textWidth, rightLabelBoundaryX, compact);
                    function place(shouldPlaceLeft: boolean, textY: number): Layout {
                        const textX = shouldPlaceLeft ? leftTextX : rightTextX;
                        const bounds = { left: shouldPlaceLeft ? textX - textWidth : textX, right: shouldPlaceLeft ? textX : textX + textWidth, top: textY - 8, bottom: textY + 8 };
                        if (bounded && (bounds.left < 0 || bounds.right > rightLabelBoundaryX || bounds.top < 0 || bounds.bottom > maxY)) return null;
                        if (diamonds.some(bounds, other => {
                            if (other.geometry === geometry) return false;
                            const { x, y, radius } = other.geometry;
                            return bounds.left < x + radius + 2 && bounds.right > x - radius - 2 &&
                                bounds.top < y + radius + 2 && bounds.bottom > y - radius - 2;
                        })) return null;
                        if (occupiedLabels.some({ left: bounds.left - 4.00001, right: bounds.right + 4.00001, top: bounds.top - 2.00001, bottom: bounds.bottom + 2.00001 }, box => bounds.left < box.right + 4 && bounds.right + 4 > box.left && bounds.top < box.bottom + 2 && bounds.bottom + 2 > box.top)) return null;
                        occupiedLabels.add(bounds, bounds);
                        return { textX, textY, shouldPlaceLeft };
                    }
                    const preferred = place(preferLeft, y);
                    if (preferred || !bounded) return preferred;
                    // Overlapping diamonds can't unambiguously own a shifted label.
                    // Preserve their normal dense fallback until zoom separates them.
                    if (diamonds.some({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius },
                        other => other.geometry !== geometry &&
                            Math.abs(x - other.geometry.x) + Math.abs(y - other.geometry.y) < radius + other.geometry.radius)) return null;
                    const opposite = place(!preferLeft, y);
                    if (opposite) return opposite;
                    for (const shift of shifts) {
                        const nearby = place(preferLeft, y + shift) ?? place(!preferLeft, y + shift);
                        if (nearby) return nearby;
                    }
                    return null;
                });
                previous = { key: key!, layouts };
            }
            if (state) { state.witness = witness; state.projected = anchors; state.widths = measuredWidths; state.layouts = layouts; }
            const inheritedFill = context.fillStyle;
            const inheritedStroke = context.strokeStyle;
            const colors = new Map<string, { fill: typeof inheritedFill; stroke: typeof inheritedStroke }>();
            context.save();
            try {
                context.font = canvasTextFont(12);
                context.textBaseline = 'middle';
                projectedMarkers.forEach(({ marker, geometry, anchorX, anchorY, elbow }, index) => {
                    const { x: xWithOffset, y, radius } = geometry;
                    let color = colors.get(marker.color);
                    if (!color) {
                        // Native assignment ignores invalid CSS colors. Resolve both
                        // styles from their distinct caller values once per draw.
                        context.fillStyle = inheritedFill;
                        context.strokeStyle = inheritedStroke;
                        context.fillStyle = marker.color;
                        context.strokeStyle = marker.color;
                        color = { fill: context.fillStyle, stroke: context.strokeStyle };
                        colors.set(marker.color, color);
                    }
                    // Only the display diamond moves out of the price-label strip. Keep a
                    // leader to the real time/price anchor so the shift cannot imply a fill
                    // occurred on another candle. Hit-testing uses this same geometry.
                    if (elbow || (Number.isFinite(projection.rightLabelBoundaryX) && anchorX > (projection.rightLabelBoundaryX as number) - radius && anchorX <= maxX)) {
                        context.strokeStyle = color.stroke;
                        context.lineWidth = 1;
                        context.beginPath();
                        // A solid vertical leader would look like a longer wick.
                        const gap = elbow ? Math.sign(y - anchorY) * 4 : 0;
                        context.moveTo(anchorX, anchorY + gap);
                        if (elbow) context.lineTo(anchorX, y);
                        context.lineTo(xWithOffset, y);
                        if (elbow) {
                            context.save();
                            try {
                                context.setLineDash([4, 4]);
                                context.lineDashOffset = 0;
                                context.stroke();
                            } finally { context.restore(); }
                        } else context.stroke();
                    }
                    const layout = layouts![index];
                    if (layout && Math.abs(layout.textY - y) >= 8) {
                        context.strokeStyle = color.stroke;
                        context.lineWidth = 1;
                        context.beginPath();
                        context.moveTo(xWithOffset, y);
                        context.lineTo(layout.textX + (layout.shouldPlaceLeft ? 2 : -2), layout.textY);
                        context.stroke();
                    }
                    context.fillStyle = color.fill;
                    context.beginPath();
                    context.moveTo(xWithOffset, y - radius);
                    context.lineTo(xWithOffset + radius, y);
                    context.lineTo(xWithOffset, y + radius);
                    context.lineTo(xWithOffset - radius, y);
                    context.closePath();
                    if (compact) {
                        context.lineWidth = 2.5;
                        context.strokeStyle = '#101722';
                        context.stroke();
                    }
                    context.fill();
                    candlePane?.painted.set(marker, { x: xWithOffset, y });
                    if (layout) {
                        context.fillStyle = '#dbe5f3';
                        context.textAlign = layout.shouldPlaceLeft ? 'right' : 'left';
                        // Even an unshifted label can cross a wick when fitting all bars.
                        if (projection.maxY !== undefined || layout.textY !== y) {
                            context.lineWidth = 3;
                            context.strokeStyle = '#101722';
                            context.strokeText?.(marker.text, layout.textX, layout.textY);
                        }
                        context.fillText(marker.text, layout.textX, layout.textY);
                        if (projection.onLabel) {
                            const w = widths.get(marker.text)!;
                            projection.onLabel(marker, {
                                x: layout.textX - (layout.shouldPlaceLeft ? w : 0),
                                y: layout.textY - 8, w, h: 16,
                            });
                        }
                    }
                });
            } finally { context.restore(); }
    }
    return {
        clear() { previous = undefined; scenes = new WeakMap(); },
        draw,
        releaseOwnedScene() { scenes = new WeakMap(); },
        createOwnedScene(input: readonly CanonicalChartMarker[]): Scene | undefined {
            if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return undefined;
            const copy: CanonicalChartMarker[] = [];
            const steps: State['steps'] = [];
            const times = new Set<Time>();
            const prices = new Set<number>();
            const fields = ['time', 'price', 'position', 'color', 'shape', 'actionLabel', 'text', 'executionIds', 'fillCount', 'offsetX', 'offsetY', 'side'] as const;
            for (let i = 0; i < input.length; i++) {
                const entry = Object.getOwnPropertyDescriptor(input, String(i));
                if (!entry || !('value' in entry) || !entry.value || Object.getPrototypeOf(entry.value) !== Object.prototype) return undefined;
                const descriptors = Object.getOwnPropertyDescriptors(entry.value);
                if (fields.some(field => descriptors[field] && !('value' in descriptors[field]))) return undefined;
                const value = (field: typeof fields[number]) => descriptors[field]?.value;
                if (typeof value('time') !== 'number' || typeof value('price') !== 'number' ||
                    (value('position') !== 'aboveBar' && value('position') !== 'belowBar') || value('shape') !== 'diamond' ||
                    typeof value('color') !== 'string' || typeof value('actionLabel') !== 'string' || typeof value('text') !== 'string' ||
                    ['fillCount', 'offsetX', 'offsetY'].some(field => descriptors[field] && typeof descriptors[field].value !== 'number') ||
                    (descriptors.side && value('side') !== 'buy' && value('side') !== 'sell')) return undefined;
                let ids: string[] | undefined;
                if (descriptors.executionIds) {
                    const source = value('executionIds');
                    if (!Array.isArray(source) || Object.getPrototypeOf(source) !== Array.prototype) return undefined;
                    ids = [];
                    for (let j = 0; j < source.length; j++) {
                        const id = Object.getOwnPropertyDescriptor(source, String(j));
                        if (!id || !('value' in id) || typeof id.value !== 'string') return undefined;
                        ids.push(id.value);
                    }
                    Object.freeze(ids);
                }
                const marker = { time: value('time'), price: value('price'), position: value('position'), color: value('color'), shape: value('shape'), actionLabel: value('actionLabel'), text: value('text'), executionIds: ids, fillCount: value('fillCount'), offsetX: value('offsetX'), offsetY: value('offsetY'), side: value('side') } as CanonicalChartMarker;
                Object.freeze(marker);
                copy.push(marker);
                if (!times.has(marker.time)) { times.add(marker.time); steps.push(['time', marker.time]); }
                if (!prices.has(marker.price)) { prices.add(marker.price); steps.push(['price', marker.price]); }
            }
            const scene = Object.freeze({ markers: Object.freeze(copy) });
            scenes.set(scene, { steps });
            return scene;
        },
        drawOwned(context: CanvasRenderingContext2D, scene: Scene, projection: MarkerProjection) {
            const state = scenes.get(scene);
            if (state) draw(context, scene.markers, projection, state);
        },
    };
}

/** Draw execution markers without retaining state across capture calls. */
export function drawExecutionMarkers(context: CanvasRenderingContext2D, markers: readonly CanonicalChartMarker[], projection: MarkerProjection) {
    createExecutionMarkerPainter().draw(context, markers, projection);
}
/** Copy option trees while preserving formatter functions; never retain mutable library options. */
export function copyChartOptions<T>(value: T): T {
    if (Array.isArray(value))
        return value.map(copyChartOptions) as T;
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyChartOptions(item)])) as T;
    return value;
}
/** LWC has no public pixel-ratio override. Render native doubled geometry
 * inside a half-scale CSS surface, then downsample only if host DPR exceeds 1.
 * This keeps the canonical CSS frame at 1280x720 without touching global DPR. */
export function captureRasterOptions(options: DeepPartial<ChartOptions>): DeepPartial<ChartOptions> {
    const { width, height, pixelRatio } = CANONICAL_CAPTURE_FRAME;
    const scale = (value: number | undefined, fallback: number) => (value ?? fallback) * pixelRatio;
    return { ...options, autoSize: false, width: width * pixelRatio, height: height * pixelRatio, handleScroll: false, handleScale: false,
        layout: { ...options.layout, fontSize: scale(options.layout?.fontSize, 12) },
        leftPriceScale: { ...options.leftPriceScale, minimumWidth: scale(options.leftPriceScale?.minimumWidth, 0) },
        rightPriceScale: { ...options.rightPriceScale, minimumWidth: scale(options.rightPriceScale?.minimumWidth, 84) },
        timeScale: { ...options.timeScale, minimumHeight: scale(options.timeScale?.minimumHeight, 0), barSpacing: scale(options.timeScale?.barSpacing, 8), minBarSpacing: scale(options.timeScale?.minBarSpacing, .5) },
    };
}
/** The same projected scene drives every drawing tool and clipping warnings. */
export function captureDrawingProjection(
    scene: Pick<CanonicalCaptureScene, 'candles'> & Partial<Pick<CanonicalCaptureScene, 'markers'>>,
    chart: IChartApi,
    series: ISeriesApi<'Candlestick'>,
    coordinateScale = 1,
) {
    const { width, height } = CANONICAL_CAPTURE_FRAME;
    const candleTimes = scene.candles.flatMap(candle => {
        const parsed = Date.parse(candle.time);
        return Number.isFinite(parsed) ? [Math.floor(parsed / 1000)] : [];
    });
    const whitespaceTimes: number[] = [];
    for (const marker of scene.markers ?? []) {
        if (!marker.executionIds?.length) continue;
        const parsed = typeof marker.time === 'number'
            ? marker.time
            : typeof marker.time === 'string'
                ? Math.floor(Date.parse(marker.time) / 1000)
                : Date.UTC(marker.time.year, marker.time.month - 1, marker.time.day) / 1000;
        if (Number.isFinite(parsed)) whitespaceTimes.push(parsed);
    }
    const axisTimes = markerTimelineTimes(candleTimes, whitespaceTimes);
    const timeToX = (time: Time): number | null => {
        const timestamp = typeof time === 'number'
            ? time
            : typeof time === 'string'
                ? Math.floor(Date.parse(time) / 1000)
                : Date.UTC(time.year, time.month - 1, time.day) / 1000;
        if (!Number.isFinite(timestamp)) return null;
        const exactCandleTime = axisTimes.includes(timestamp);
        if (exactCandleTime) {
            const projected = chart.timeScale().timeToCoordinate(timestamp as Time);
            if (projected !== null)
                return projected / coordinateScale;
        }
        const logical = markerLogicalPosition(axisTimes, timestamp);
        if (logical === null) return null;
        const x = projectLogicalX(chart.timeScale(), logical);
        return x === null ? null : x / coordinateScale;
    };
    const pointFor = (anchor: {
        time: string;
        price: number;
    }) => ({
        x: timeToX(anchor.time) ?? timeToX(containingCandleTime(scene.candles, anchor.time)) ?? -1,
        y: (series.priceToCoordinate(anchor.price) ?? -coordinateScale) / coordinateScale,
    });
    const pointForDrawing = (drawing: NormalizedDrawing) => drawing.tool === 'text' && Number.isFinite(drawing.canvasX) && Number.isFinite(drawing.canvasY)
        ? { x: Math.max(0, Math.min(width, (drawing.canvasX ?? 0) * width)), y: Math.max(0, Math.min(height, (drawing.canvasY ?? 0) * height)) }
        : pointFor(drawing.anchors[0] ?? { time: '', price: 0 });
    const plotWidth = chart.timeScale().width?.();
    const paneHeight = chart.panes?.()[0]?.getHeight?.();
    const priceScale = typeof series.priceScale === 'function' ? series.priceScale() : undefined;
    const priceScaleWidth = priceScale?.width?.();
    const rightLabelBoundaryX = Number.isFinite(plotWidth) && (plotWidth as number) > 0
        ? markerRightLabelBoundary(plotWidth as number, priceScaleWidth)
        : undefined;
    return {
        timeToX,
        pointFor,
        pointForDrawing,
        ...(Number.isFinite(plotWidth) && (plotWidth as number) > 0 ? { maxX: (plotWidth as number) / coordinateScale } : {}),
        ...(Number.isFinite(rightLabelBoundaryX) ? { rightLabelBoundaryX: (rightLabelBoundaryX as number) / coordinateScale } : {}),
        ...(Number.isFinite(paneHeight) && (paneHeight as number) > 0 ? { plotHeight: (paneHeight as number) / coordinateScale } : {}),
    };
}
// The chart can push touching price tags up or down. Reserve the occupied
// cluster and every slot it can shift into, including tags clamped at an edge.
export function reservedPriceCenters(coordinates: (number | null)[], height: number, spacing: number) {
    const half = spacing / 2;
    const centers = coordinates.filter((y): y is number => y !== null && y >= -half && y < height + half)
        .map(y => Math.max(half, Math.min(height - half, y))).sort((a, b) => a - b);
    const reserved = [...centers];
    for (let i = 0; i < centers.length;) {
        let end = i;
        while (end + 1 < centers.length && centers[end + 1] - centers[end] < spacing) end++;
        for (let n = 1; n <= end - i; n++) reserved.push(centers[i] - n * spacing, centers[end] + n * spacing);
        i = end + 1;
    }
    return reserved.sort((a, b) => a - b);
}

/** Prefer the original price. Only the label may move, never its price line. */
export function cursorLabelCenter(y: number, height: number, spacing: number, fixed: readonly number[]) {
    const half = spacing / 2;
    const desired = Math.max(half, Math.min(height - half, y));
    let best: number | undefined;
    let start = half;
    for (const center of [...fixed, height - half + spacing]) {
        const end = Math.min(center - spacing, height - half);
        if (start <= end) {
            const candidate = Math.max(start, Math.min(end, desired));
            if (best === undefined || Math.abs(candidate - y) < Math.abs(best - y)) best = candidate;
        }
        start = Math.max(start, center + spacing);
    }
    return best;
}

// A readable but out-of-order price is misleading. Between two native
// tags, use the available padding or label the other end of the crosshair.
export function cursorBadge(anchor: number, height: number, spacing: number, fixed: readonly number[]) {
    const center = cursorLabelCenter(anchor, height, spacing, fixed);
    const half = spacing / 2;
    if (center !== undefined && !fixed.some(y => (anchor - y) * (center - y) < 0)) {
        return { y: Math.round(center), half, inPlot: false };
    }
    const above = fixed.findLast(y => y < anchor);
    const below = fixed.find(y => y > anchor);
    if (above !== undefined && below !== undefined) {
        const gap = below - above;
        const compact = Math.floor(gap / 2 - half);
        if (compact >= Math.ceil(spacing / 3) + 1) {
            return { y: Math.round((above + below) / 2), half: compact, inPlot: false };
        }
    }
    return { y: Math.round(Math.max(half, Math.min(height - half, anchor))), half, inPlot: true };
}

/** Pick the same nearest plotted price used by the crosshair magnet. */
export function nearestCursorCoordinate(
    pointer: number,
    prices: readonly number[],
    toCoordinate: (price: number) => number | null,
) {
    let nearest: number | null = null;
    let distance = Infinity;
    for (const price of prices) {
        const coordinate = toCoordinate(price);
        if (coordinate === null || !Number.isFinite(coordinate)) continue;
        const nextDistance = Math.abs(coordinate - pointer);
        if (nextDistance < distance) {
            nearest = coordinate;
            distance = nextDistance;
        }
    }
    return nearest;
}

/** One native axis layout per chart, including the independent 2x capture. */
export function createReplayPlot(
    library: Pick<typeof import('lightweight-charts'), 'createChartEx' | 'defaultHorzScaleBehavior' | 'CandlestickSeries' | 'customSeriesDefaultOptions'>,
    container: HTMLElement,
    options: DeepPartial<ChartOptions>,
    candles: DeepPartial<SeriesOptionsMap['Candlestick']>,
    spaced = false,
) {
    const { createChartEx, defaultHorzScaleBehavior, CandlestickSeries } = library;
    // Use the library's measured edge alignment without pinning either scroll edge.
    let dates: readonly TimeMark[] = [];
    class ReplayTimeScale extends defaultHorzScaleBehavior() {
        maxTickMarkWeight(marks: TimeMark[]) {
            // A partly visible bar can have its center outside the pane.
            // Pulling that date inside would overwrite the first visible date.
            const width = chart.timeScale().width();
            for (const mark of marks) {
                if (mark.coord < 0 || mark.coord >= width) mark.label = '';
                else mark.needAlignCoordinate = true;
            }
            dates = marks;
            return super.maxTickMarkWeight(marks);
        }
    }
    let ticks: readonly number[] = [];
    const chart: IChartApi = createChartEx<Time, ReplayTimeScale>(container, new ReplayTimeScale(), {
        ...options,
        localization: {
            dateFormat: "dd MMM 'yy",
            ...options.localization,
            tickmarksPriceFormatter(values: number[]) {
                // Values may be cached by the scale. Project them at draw time.
                ticks = values;
                return values.map(formatPrice);
            },
        },
    });
    const series = spaced && typeof chart.addCustomSeries === "function"
        ? addSpacedCandles(chart, library.customSeriesDefaultOptions, candles)
        : chart.addSeries(CandlestickSeries, candles);
    const size = options.layout?.fontSize ?? 12;
    const font = size + 'px ' + (options.layout?.fontFamily ?? 'sans-serif');
    // Tick erasure must match the current canvas even if its palette changes.
    function axisColor() {
        const background = chart.options?.().layout?.background ?? options.layout?.background;
        return (background && 'color' in background && background.color) || '#101722';
    }
    const spacing = Math.ceil(size * 1.5);
    // A native price line paints its title inside the candle pane. Keep the
    // entire cost badge on the axis, where the chart aligns it with last price.
    const costViews = (y: number, text: string, color: string) => [{
        coordinate: () => y,
        text: () => text,
        textColor: () => '#101722',
        backColor: () => color,
    }];
    let cost: ReturnType<typeof costViews> = [];
    function priceAxisViews() {
        const line = series.priceLines().find(item => item.options().id === COST_LINE_ID)?.options();
        const y = line?.lineVisible ? series.priceToCoordinate(line.price) : null;
        if (!line || y === null) return cost = [];
        const text = line.title + ' ' + formatPrice(line.price);
        // Preserve view identity through the chart's alignment and draw passes.
        if (cost[0]?.coordinate() !== y || cost[0].text() !== text || cost[0].backColor() !== line.color) {
            cost = costViews(y, text, line.color);
        }
        return cost;
    }
    let fixed: number[] = [];
    const regular: number[] = [];
    function clearTick(context: CanvasRenderingContext2D, y: number, width: number) {
        context.fillStyle = axisColor();
        context.fillRect(1, Math.floor(y - size * .65), width - 1, Math.ceil(size * 1.3));
    }
    let cursor: number | null = null;
    const base: IPrimitivePaneRenderer = {
        draw(target) {
            // Normal layer runs after regular ticks, before the native price tags.
            const last = series.lastValueData(false);
            const prices = series.priceLines().map(line => line.options())
                .filter(o => o.axisLabelVisible || (o.id === COST_LINE_ID && o.lineVisible)).map(o => o.price);
            if (!last.noData) prices.push(last.price);
            target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
                fixed = reservedPriceCenters(prices.map(p => series.priceToCoordinate(p)), height, spacing);
                regular.length = 0;
                for (const price of ticks) {
                    const y = series.priceToCoordinate(price);
                    if (y === null) continue;
                    if (fixed.some(center => Math.abs(center - y) < spacing)) clearTick(context, y, width);
                    else regular.push(y);
                }
            });
        },
    };
    const hover = (inPlot: boolean): IPrimitivePaneRenderer => ({
        draw(target) {
            if (cursor === null) return;
            const anchor = cursor;
            const price = series.coordinateToPrice(anchor);
            if (price === null) return;
            target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
                const badge = cursorBadge(anchor, height, spacing, fixed);
                if (badge.inPlot !== inPlot) return;
                const { y, half } = badge;
                if (!inPlot) {
                    for (const tick of regular) {
                        if (Math.abs(tick - y) < spacing) clearTick(context, tick, width);
                    }
                }
                const text = formatPrice(price);
                context.font = font;
                context.textBaseline = 'middle';
                context.fillStyle = context.strokeStyle = options.crosshair?.horzLine?.labelBackgroundColor ?? '#2f80ed';
                const box = Math.min(width, Math.ceil(context.measureText(text).width + size * 1.5));
                if (Math.abs(anchor - y) > 1) {
                    context.beginPath();
                    context.moveTo(0, anchor);
                    context.lineTo(size * .5, y);
                    context.stroke();
                }
                context.fillRect(0, y - half + 1, box, half * 2 - 1);
                context.fillStyle = '#fff';
                context.fillText(text, size * .85, y + .5);
            });
        },
    });
    const axisBadge = hover(false);
    const plotBadge = hover(true);
    const paneViews: IPrimitivePaneView[] = [{ zOrder: () => 'top', renderer: () => plotBadge }];
    const views: IPrimitivePaneView[] = [
        { zOrder: () => 'normal', renderer: () => base },
        { zOrder: () => 'top', renderer: () => axisBadge },
    ];
    // The native time badge is already on this transparent top canvas.
    // Cover only the intersecting ticks *behind* it, never the badge itself.
    let time: Time | undefined;
    const timeMask: IPrimitivePaneRenderer = {
        draw(target) {
            const formatter = options.localization?.timeFormatter;
            if (time === undefined || typeof formatter !== 'function') return;
            const x = chart.timeScale().timeToCoordinate(time);
            if (x === null) return;
            const text = formatter(time);
            target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
                context.font = font;
                const badge = Math.ceil(context.measureText(text).width + 1.5 * size);
                const left = Math.max(0, Math.min(x - badge / 2, width - badge));
                context.globalCompositeOperation = 'destination-over';
                context.fillStyle = axisColor();
                context.font = 'bold ' + font;
                for (const mark of dates) {
                    if (!mark.label || mark.coord < left - size * 4 || mark.coord > left + badge + size * 4) continue;
                    const w = Math.ceil(context.measureText(mark.label).width) + 4;
                    const start = Math.max(0, Math.min(mark.coord - w / 2, width - w));
                    if (start < left + badge + 2 && start + w > left - 2) context.fillRect(start, 1, w, height - 1);
                }
            });
        },
    };
    const timeViews: IPrimitivePaneView[] = [{ zOrder: () => 'top', renderer: () => timeMask }];
    series.attachPrimitive?.({ priceAxisViews, paneViews: () => paneViews, priceAxisPaneViews: () => views, timeAxisPaneViews: () => timeViews });
    function moveCursor(event: MouseEventParams<Time>, movingAverageSeries: readonly ISeriesApi<'Line'>[] = []) {
        time = event.point ? event.time : undefined;
        cursor = event.point?.y ?? null;
        if (cursor === null) return;
        // MagnetOHLC emits the raw pointer. Snap to the same revealed value
        // candidates as the chart. This includes visible line series such as
        // moving averages, which the SDK also considers when magnetizing.
        const bar = event.seriesData.get(series);
        const pointer = cursor;
        const candidates: number[] = [];
        if (bar && 'close' in bar) candidates.push(bar.open, bar.high, bar.low, bar.close);
        for (const line of movingAverageSeries) {
            const value = event.seriesData.get(line);
            if (value && 'value' in value && typeof value.value === 'number') candidates.push(value.value);
        }
        const snapped = nearestCursorCoordinate(pointer, candidates, price => series.priceToCoordinate(price));
        if (snapped !== null) cursor = snapped;
    }
    return { chart, series, moveCursor };
}


/** An isolated renderer never resizes, fits, or restores the interactive chart. */
export async function renderCanonicalChartCapture(scene: CanonicalCaptureScene): Promise<{
    imageDataUrl: string;
    warnings: string[];
}> {
    const { width, height, pixelRatio } = CANONICAL_CAPTURE_FRAME;
    const host = document.createElement('div');
    host.dataset.recallCapture = 'canonical';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;pointer-events:none;`;
    document.body.appendChild(host);
    let chart: IChartApi | undefined;
    try {
        const library = await import('lightweight-charts');
        const surface = document.createElement('div');
        surface.style.cssText = `width:${width * pixelRatio}px;height:${height * pixelRatio}px;transform:scale(${1 / pixelRatio});transform-origin:top left;`;
        host.appendChild(surface);
        const plot = createReplayPlot(library, surface, captureRasterOptions(scene.chartOptions), scene.candleOptions, scene.spacedCandles);
        chart = plot.chart;
        const series = plot.series;
        const volume = chart.addSeries(library.HistogramSeries, scene.volumeOptions);
        volume.priceScale().applyOptions(scene.volumeScaleOptions);
        const data = scene.candles.map(c => ({ ...c, time: Math.floor(Date.parse(c.time) / 1000) as Time }));
        const timeline = new Map<number, { time: Time; open?: number; high?: number; low?: number; close?: number }>(
            data.map(candle => [Number(candle.time), { time: candle.time, open: candle.open, high: candle.high, low: candle.low, close: candle.close }]),
        );
        const whitespaceTimes: number[] = [];
        for (const marker of scene.markers) {
            if (!marker.executionIds?.length) continue;
            const timestamp = typeof marker.time === 'number'
                ? marker.time
                : typeof marker.time === 'string'
                    ? Math.floor(Date.parse(marker.time) / 1000)
                    : Date.UTC(marker.time.year, marker.time.month - 1, marker.time.day) / 1000;
            if (Number.isFinite(timestamp)) whitespaceTimes.push(timestamp);
        }
        const axisTimes = markerTimelineTimes([...timeline.keys()], whitespaceTimes);
        const timelineData = axisTimes.flatMap(time => {
            const point = timeline.get(time);
            return point ? [point] : [{ time: time as Time }];
        });
        series.setData(timelineData.map(point => point.open === undefined
            ? { time: point.time }
            : { time: point.time, open: point.open, high: point.high!, low: point.low!, close: point.close! }));
        if (scene.showMA) {
            for (const [index, period] of REPLAY_MOVING_AVERAGES.entries()) {
                chart.addSeries(library.LineSeries, {
                    color: ["#e4ac55", "#5899ef", "#a47bd5"][index], lineWidth: 1,
                    priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
                }).setData(replayMovingAverageData(scene.candles, period));
            }
        }
        volume.setData(data.map(c => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(38, 166, 154, 0.34)' : 'rgba(239, 83, 80, 0.32)' })));
        for (const line of scene.priceLines)
            series.createPriceLine({ ...line, lineWidth: Math.min(4, (line.lineWidth ?? 1) * pixelRatio) as 1 | 2 | 3 | 4 });
        chart.timeScale().setVisibleLogicalRange(scene.logicalRange);
        series.priceScale().setVisibleRange(scene.priceRange);
        // takeScreenshot synchronously consumes pending invalidations, even when rAF stalls.
        const base = chart.takeScreenshot(true, false);
        if (!base)
            throw new Error('基础图表截图失败');
        if (base.width < width * pixelRatio || base.height < height * pixelRatio)
            throw new Error('图表像素分辨率不足，无法截图');
        const output = document.createElement('canvas');
        output.width = width * pixelRatio;
        output.height = height * pixelRatio;
        const context = output.getContext('2d');
        if (!context)
            throw new Error('无法合成图表截图');
        context.drawImage(base, 0, 0, output.width, output.height);
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        const liveChart = chart;
        if (!liveChart)
            throw new Error('图表实例尚未就绪，无法投影成交标记');
        const projection = captureDrawingProjection(scene, liveChart, series, pixelRatio);
        // Match the live series canvas. Off-screen fills must not paint over the axes.
        context.save();
        context.beginPath();
        context.rect(0, 0, projection.maxX ?? width, projection.plotHeight ?? height);
        context.clip();
        const executionBadges: ScreenBox[] = [];
        drawExecutionMarkers(context, scene.markers, {
            onLabel: (_, box) => executionBadges.push(box),
            timeToX: projection.timeToX,
            priceToY: price => {
                const projected = series.priceToCoordinate(price);
                return projected === null ? null : projected / pixelRatio;
            },
            maxX: projection.maxX,
            maxY: projection.plotHeight,
            rightLabelBoundaryX: projection.rightLabelBoundaryX,
        });
        context.restore();
        paintDrawingScene(context, {
            width,
            height,
            drawings: scene.drawings,
            executionBadges,
            ...projection,
            plotWidth: projection.maxX ?? width,
            plotHeight: projection.plotHeight ?? height,
            currency: scene.currency,
            plannedRiskAmount: scene.plannedRiskAmount,
            expandedTextIds: scene.expandedTextIds
                ? new Set(scene.expandedTextIds)
                : undefined,
        });
        const warnings = scene.drawings.filter(d => !d.hidden && d.tool === 'text').flatMap(d => {
            const hasCardPosition = Number.isFinite(d.canvasX) && Number.isFinite(d.canvasY);
            const layout = textCardLayout(
                d.text ?? '关键位',
                d.textWidth ?? 180,
                d.fontSize ?? 14,
                width,
                !hasCardPosition || scene.expandedTextIds?.includes(d.id) === true,
                hasCardPosition ? Math.max(1, height - 8) : Number.POSITIVE_INFINITY,
                hasCardPosition ? textCardLayoutOptions.controlWidth : 0,
                hasCardPosition ? textCardLayoutOptions.controlHeight : 0,
            );
            const cardPoint = projection.pointForDrawing(d);
            const anchorPoint = d.anchors[0] ? projection.pointFor(d.anchors[0]) : cardPoint;
            const geometry = hasCardPosition
                ? textCardGeometry(anchorPoint, cardPoint, layout, width, height)
                : { x: cardPoint.x, y: cardPoint.y, width: layout.width, height: layout.height };
            return geometry.x < 0 || geometry.y < 0 || geometry.x + geometry.width > width || geometry.y + geometry.height > height ? ['截图文字被裁切'] : [];
        });
        const imageDataUrl = output.toDataURL('image/png');
        if (!imageDataUrl || imageDataUrl === 'data:,')
            throw new Error('图表截图为空');
        return { imageDataUrl, warnings: [...new Set(warnings)] };
    }
    finally {
        try {
            chart?.remove();
        }
        finally {
            host.remove();
        }
    }
}
