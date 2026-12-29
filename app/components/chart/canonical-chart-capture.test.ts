import { expect, it, vi } from 'vitest';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { NormalizedDrawing } from '../../lib/chart/drawings';
import { nearestCursorCoordinate, cursorBadge, reservedPriceCenters, cursorLabelCenter, CANONICAL_CAPTURE_FRAME, captureDrawingProjection, copyChartOptions, captureRasterOptions, drawExecutionMarkers, createExecutionMarkerPainter } from './canonical-chart-capture';
import { paintDrawingScene } from './drawing-canvas';

vi.mock('lightweight-charts', () => ({
    CandlestickSeries: 'candlestick',
    HistogramSeries: 'histogram',
    defaultHorzScaleBehavior: () => class {},
    createChartEx: (surface: HTMLElement, _behavior: unknown, options: Record<string, unknown>) => {
        const timeScale = {
            timeToCoordinate: () => 780,
            logicalToCoordinate: () => 780,
            width: () => 800,
            setVisibleLogicalRange: vi.fn(),
        };
        const priceScale = {
            applyOptions: vi.fn(),
            setVisibleRange: vi.fn(),
            width: () => 80,
        };
        const series = {
            setData: vi.fn(),
            priceToCoordinate: () => 400,
            priceScale: () => priceScale,
            createPriceLine: vi.fn(),
        };
        return {
            addSeries: (kind: string) => kind === 'histogram' ? { setData: vi.fn(), priceScale: () => priceScale } : series,
            timeScale: () => timeScale,
            takeScreenshot: () => ({ width: 2560, height: 1440 }),
            remove: vi.fn(),
            options: () => options,
            surface,
        };
    },
}));
it('projects canvas and anchored Text in the canonical frame with one shared painter', () => {
    const candles = [{ time: '2026-01-01', open: 10, high: 12, low: 9, close: 11, volume: 1 }, { time: '2026-01-02', open: 11, high: 13, low: 10, close: 12, volume: 1 }];
    const chart = { timeScale: () => ({ timeToCoordinate: () => null, logicalToCoordinate: (n: number) => n * 100 }) } as unknown as IChartApi;
    const series = { priceToCoordinate: (p: number) => p * 10 } as unknown as ISeriesApi<'Candlestick'>;
    const projection = captureDrawingProjection({ candles }, chart, series);
    const base: NormalizedDrawing = { version: 2, id: 'canvas', episodeId: 'ep', name: 'text', tool: 'text', anchors: [], text: '画布文本', placement: 'canvas', canvasX: .5, canvasY: .5, textWidth: 180, fontSize: 14, style: { color: '#fff', opacity: 1, lineWidth: 1 }, hidden: false, locked: false, visibleOn: 'all', stage: 'during-replay', createdAtCursor: '2026-01-02', zIndex: 0 };
    const anchored = { ...base, id: 'anchored', placement: 'anchor' as const, text: '锚定文本', anchors: [{ time: '2026-01-03', price: 12 }] };
    const fillText = vi.fn();
    const fillRect = vi.fn();
    const context = { setLineDash: vi.fn(), fillText, fillRect } as unknown as CanvasRenderingContext2D;
    paintDrawingScene(context, { ...CANONICAL_CAPTURE_FRAME, drawings: [base, anchored, { ...base, id: 'hidden', hidden: true }], ...projection, currency: 'CNY' });
    expect(fillText).toHaveBeenNthCalledWith(1, '画布文本', 644, 374);
    expect(fillText).toHaveBeenNthCalledWith(2, '1', 802, 374);
    expect(fillText).toHaveBeenNthCalledWith(3, '锚定文本', 644, 374);
    expect(fillText).toHaveBeenCalledTimes(3);
    expect(fillRect).not.toHaveBeenCalled();
});

it('collapses positioned long Text, expands it on request, and keeps legacy Text full', () => {
    const fillText = vi.fn();
    const context = {
        setLineDash: vi.fn(),
        fillText,
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const base: NormalizedDrawing = {
        version: 2,
        id: 'long-card',
        episodeId: 'ep',
        name: 'text',
        tool: 'text',
        anchors: [{ time: '2026-01-01', price: 10 }],
        text: '第一行\n第二行\n第三行\n第四行',
        placement: 'anchor',
        canvasX: .25,
        canvasY: .25,
        textWidth: 180,
        fontSize: 14,
        style: { color: '#2f80ed', opacity: 1, lineWidth: 1 },
        hidden: false,
        locked: false,
        visibleOn: 'all',
        stage: 'during-replay',
        createdAtCursor: '2026-01-02',
        zIndex: 0,
    };
    const legacy = { ...base, id: 'legacy-long', canvasX: undefined, canvasY: undefined };
    const scene = {
        width: 640,
        height: 360,
        pointFor: () => ({ x: 80, y: 120 }),
        pointForDrawing: (drawing: NormalizedDrawing) => drawing.id === 'legacy-long'
            ? ({ x: 80, y: 120 })
            : ({ x: 160, y: 90 }),
        currency: 'CNY',
    };

    paintDrawingScene(context, { ...scene, drawings: [base] });
    expect(fillText.mock.calls.map(([value]) => value)).toEqual([
        '1', '第一行', '第二行…',
    ]);

    fillText.mockClear();
    paintDrawingScene(context, { ...scene, drawings: [base], expandedTextIds: new Set([base.id]) });
    expect(fillText.mock.calls.map(([value]) => value)).toEqual([
        '1', '第一行', '第二行', '第三行', '第四行',
    ]);

    fillText.mockClear();
    paintDrawingScene(context, { ...scene, drawings: [legacy] });
    expect(fillText.mock.calls.map(([value]) => value)).toEqual([
        '第一行', '第二行', '第三行', '第四行',
    ]);
});
it('copies option trees without retaining mutable data or dropping formatting functions', () => {
    const formatter = vi.fn();
    const source = { timeScale: { tickMarkFormatter: formatter }, grid: { vertLines: { visible: true } } };
    const copy = copyChartOptions(source);
    source.grid.vertLines.visible = false;
    expect(copy.grid.vertLines.visible).toBe(true);
    expect(copy.timeScale.tickMarkFormatter).toBe(formatter);
});
it('renders native two-times geometry at DPR1 rather than enlarging a low-resolution screenshot', () => {
    const options = captureRasterOptions({ layout: { fontSize: 12 }, rightPriceScale: { minimumWidth: 84 }, timeScale: { minimumHeight: 28, barSpacing: 8 } });
    expect(options).toMatchObject({ width: 2560, height: 1440, layout: { fontSize: 24 }, rightPriceScale: { minimumWidth: 168 }, timeScale: { minimumHeight: 56, barSpacing: 16 } });
});

it('paints the same solid diamond and action label used by the interactive replay chart', () => {
    const context = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn(() => ({ width: 24 })),
    } as unknown as CanvasRenderingContext2D;
    drawExecutionMarkers(context, [{
        time: '2025-01-01',
        price: 10,
        position: 'belowBar',
        color: '#26a69a',
        shape: 'diamond',
        actionLabel: '买入',
        text: '买入',
    }], { timeToX: () => 100, priceToY: () => 200 });
    expect(context.fill).toHaveBeenCalledTimes(1);
    expect(context.fillText).toHaveBeenCalledWith('买入', 110, 210);
    expect(context.lineTo).toHaveBeenCalledTimes(3);
});

it('keeps a marker label inside the plot pane before the right price axis', () => {
    const onLabel = vi.fn();
    const context = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn(() => ({ width: 24 })),
    } as unknown as CanvasRenderingContext2D;
    drawExecutionMarkers(context, [{
        time: '2025-01-01',
        price: 10,
        position: 'aboveBar',
        color: '#ef5350',
        shape: 'diamond',
        actionLabel: '卖出',
        text: '卖出',
    }], { timeToX: () => 390, priceToY: () => 200, maxX: 400, onLabel });
    expect(context.fillText).toHaveBeenCalledWith('卖出', 380, 190);
    expect(onLabel).toHaveBeenCalledWith(expect.objectContaining({ text: '卖出' }), { x: 356, y: 182, w: 24, h: 16 });
    expect(context.textAlign).toBe('right');
});

it('keeps marker text clear of a price-axis label that extends into the plot', () => {
    const context = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn(() => ({ width: 24 })),
    } as unknown as CanvasRenderingContext2D;
    drawExecutionMarkers(context, [{
        time: '2025-01-01',
        price: 10,
        position: 'aboveBar',
        color: '#26a69a',
        shape: 'diamond',
        actionLabel: '买入',
        text: '买入',
    }], { timeToX: () => 300, priceToY: () => 200, maxX: 400, rightLabelBoundaryX: 280 });
    expect(context.fillText).toHaveBeenCalledWith('买入', 264, 190);
    expect(context.moveTo).toHaveBeenCalledWith(300, 200);
    expect(context.lineTo).toHaveBeenCalledWith(274, 190);
    expect(context.stroke).toHaveBeenCalledTimes(1);
    expect(context.fill).toHaveBeenCalledTimes(1);
    expect(context.textAlign).toBe('right');
});

it('uses the actual plot boundary when capture paints a right-edge marker', async () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        rect: vi.fn(),
        clip: vi.fn(),
        drawImage: vi.fn(),
        setTransform: vi.fn(),
        toDataURL: vi.fn(() => 'data:image/png;base64,marker-boundary'),
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn(() => ({ width: 24 })),
    } as unknown as CanvasRenderingContext2D);
    const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,marker-boundary');
    const scene = {
        chartOptions: {}, candleOptions: {}, volumeOptions: {}, volumeScaleOptions: {},
        candles: [{ time: '2025-01-01', open: 10, high: 12, low: 9, close: 11, volume: 1 }],
        markers: [{ time: '2025-01-01', price: 10, position: 'aboveBar' as const, color: '#ef5350', shape: 'diamond' as const, actionLabel: '卖出', text: '卖出', executionIds: ['fill'] }],
        priceLines: [], drawings: [], logicalRange: { from: 0, to: 1 }, priceRange: { from: 0, to: 20 }, currency: 'CNY',
    };

    const { renderCanonicalChartCapture } = await import('./canonical-chart-capture');
    await renderCanonicalChartCapture(scene);

    const context = getContext.mock.results.at(-1)?.value as CanvasRenderingContext2D;
    expect(context.fillText).toHaveBeenCalledWith('卖出', 344, 190);
    getContext.mockRestore();
    toDataURL.mockRestore();
});

it('keeps the filled diamond inside the plot when a lane offset crosses the right edge', () => {
    const context = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn(() => ({ width: 24 })),
    } as unknown as CanvasRenderingContext2D;
    drawExecutionMarkers(context, [{
        time: '2025-01-01',
        price: 10,
        position: 'aboveBar',
        color: '#ef5350',
        shape: 'diamond',
        actionLabel: '清仓',
        text: '清仓',
        offsetX: 18,
    }], { timeToX: () => 100, priceToY: () => 200, maxX: 110 });
    expect(context.moveTo).toHaveBeenCalledWith(104, 184);
    expect(context.lineTo).toHaveBeenNthCalledWith(1, 110, 190);
    expect(context.lineTo).toHaveBeenNthCalledWith(2, 104, 196);
    expect(context.lineTo).toHaveBeenNthCalledWith(3, 98, 190);
});

it('projects an explicitly registered execution time after a calendar gap on the shared axis', () => {
    const candles = [
        { time: '2026-09-03T00:00:00Z', open: 10, high: 12, low: 9, close: 11, volume: 1 },
        { time: '2026-09-04T00:00:00Z', open: 11, high: 13, low: 10, close: 12, volume: 1 },
        { time: '2026-09-07T00:00:00Z', open: 12, high: 14, low: 11, close: 13, volume: 1 },
    ];
    const chart = { timeScale: () => ({ timeToCoordinate: () => null, logicalToCoordinate: (n: number) => n * 10 }) } as unknown as IChartApi;
    const series = { priceToCoordinate: () => 100 } as unknown as ISeriesApi<'Candlestick'>;
    const projection = captureDrawingProjection({ candles, markers: [{ time: '2026-09-08T00:00:00Z', price: 10, position: 'belowBar', color: '#26a69a', shape: 'diamond', actionLabel: '买入', text: '买入', executionIds: ['fill'] }] }, chart, series);

    expect(projection.timeToX('2026-09-08T00:00:00Z')).toBe(30);
});

it('does not place a single-candle unknown execution at the old candle', () => {
    const candles = [{ time: '2026-09-07T00:00:00Z', open: 10, high: 12, low: 9, close: 11, volume: 1 }];
    const chart = { timeScale: () => ({ timeToCoordinate: () => null, logicalToCoordinate: () => 0 }) } as unknown as IChartApi;
    const series = { priceToCoordinate: () => 100 } as unknown as ISeriesApi<'Candlestick'>;
    const projection = captureDrawingProjection({ candles }, chart, series);

    expect(projection.timeToX('2026-09-08T00:00:00Z')).toBeNull();
});

function markerLayoutSample(points: number[][], rightLabelBoundaryX: number) {
    const labels: { left: number; right: number; y: number }[] = [];
    const context = {
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
        fill: vi.fn(), stroke: vi.fn(), measureText: () => ({ width: 24 }), textAlign: 'left',
        fillText(_text: string, x: number, y: number) {
            const left = this.textAlign === 'right' ? x - 24 : x;
            labels.push({ left, right: left + 24, y });
        },
    };
    const markers = points.map(([time, y]) => ({ time: time as UTCTimestamp, price: y - 10, position: 'belowBar' as const, color: '#26a69a', shape: 'diamond' as const, actionLabel: '买入', text: '买入' }));
    const projection = { timeToX: Number, priceToY: Number, maxX: rightLabelBoundaryX + 84, rightLabelBoundaryX, maxY: 646 };
    return { context: context as unknown as CanvasRenderingContext2D, markers, labels, projection };
}

it.each([
    { width: 1440, edge: 923, points: [[857, 366], [902, 447], [917, 469], [917, 430], [917, 375]] },
    { width: 1280, edge: 763, points: [[725, 329], [757, 399], [757, 421], [757, 384], [757, 337]] },
])('fits all five daily actions at $width without moving diamonds or crossing the price strip', ({ edge, points }) => {
    const { context, markers, labels, projection } = markerLayoutSample(points, edge);
    drawExecutionMarkers(context, markers, projection);
    expect(context.fill).toHaveBeenCalledTimes(5);
    expect(labels).toHaveLength(5);
    expect(labels[0].y).toBe(points[0][1]);
    expect(labels[0].right < points[0][0]).toBe(edge === 763);
    expect(context.lineTo).toHaveBeenCalledWith(labels[4].right + 2, labels[4].y);
    labels.forEach(({ left, right, y }, i) => {
        const [x, center] = points[i];
        expect(context.moveTo).toHaveBeenCalledWith(x, center - 6);
        expect(left >= 0 && right <= edge).toBe(true);
        expect(Math.abs(y - center)).toBeLessThanOrEqual(12);
        expect(points.every(([dx, dy]) => right <= dx - 8 || left >= dx + 8 || Math.abs(y - dy) >= 16)).toBe(true);
        expect(labels.slice(0, i).every(other => right + 4 <= other.left || left >= other.right + 4 || Math.abs(y - other.y) >= 18)).toBe(true);
    });
});

it('rechecks owned layouts on height changes and yields only the text when crowded', () => {
    const { context, markers, labels, projection } = markerLayoutSample([[857, 366], [917, 375]], 923);
    const painter = createExecutionMarkerPainter();
    const scene = painter.createOwnedScene(markers)!;
    for (const [maxY, expected] of [[500, 2], [390, 1], [500, 2]]) {
        labels.length = 0;
        painter.drawOwned(context, scene, { ...projection, maxY });
        expect(labels).toHaveLength(expected);
        expect(labels.every(label => label.y + 8 <= maxY)).toBe(true);
    }
    expect(context.fill).toHaveBeenCalledTimes(6);
});

it('keeps overlapping diamonds until zoom separates their labels', () => {
    const { context, markers, labels, projection } = markerLayoutSample([[100, 100], [100, 106]], 300);
    const painter = createExecutionMarkerPainter();
    const scene = painter.createOwnedScene(markers)!;
    painter.drawOwned(context, scene, projection);
    expect(labels.map(label => label.y)).toEqual([100]);
    labels.length = 0;
    painter.drawOwned(context, scene, { ...projection, priceToY: price => 90 + (price - 90) * 4 });
    expect(labels.map(label => label.y)).toEqual([100, 124]);
    expect(context.fill).toHaveBeenCalledTimes(4);
});

it('keeps every dense execution diamond but suppresses colliding labels', () => {
    const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), fillText: vi.fn(), measureText: vi.fn(() => ({ width: 24 })) } as unknown as CanvasRenderingContext2D;
    const markers = [100, 110, 180].map((price) => ({ time: '2025-01-01', price, position: 'belowBar' as const, color: '#26a69a', shape: 'diamond' as const, actionLabel: '买入', text: '买入' }));
    drawExecutionMarkers(context, markers, { timeToX: () => 100, priceToY: (price) => price });
    expect(context.fill).toHaveBeenCalledTimes(3);
    expect(context.fillText).toHaveBeenCalledTimes(2);
});

it('keeps labels clear of diamonds painted later in the marker order', () => {
    const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), fillText: vi.fn(), measureText: vi.fn(() => ({ width: 24 })) } as unknown as CanvasRenderingContext2D;
    const markers = ['first', 'later'].map((time) => ({ time, price: 100, position: 'belowBar' as const, color: '#26a69a', shape: 'diamond' as const, actionLabel: '买入', text: '买入' }));
    drawExecutionMarkers(context, markers, { timeToX: (time) => time === 'first' ? 100 : 120, priceToY: (price) => price });
    expect(context.fill).toHaveBeenCalledTimes(2);
    expect(context.fillText).toHaveBeenCalledTimes(1);
    expect(context.fillText).not.toHaveBeenCalledWith('买入', 110, expect.any(Number));
    expect(context.fillText).toHaveBeenCalledWith('买入', 130, expect.any(Number));
});


it('preserves boundary, offscreen, fallback and mutable marker painting', () => {
    const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), stroke: vi.fn(), fill: vi.fn(), fillText: vi.fn(), measureText: vi.fn(() => ({ width: 24 })) } as unknown as CanvasRenderingContext2D;
    const markers = [-100, -60, 100].map((price, i) => ({ time: `m${i}`, price, position: 'belowBar' as const, color: '#26a69a', shape: 'diamond' as const, actionLabel: '买入', text: `m${i}` }));
    const projection = { timeToX: () => -100, priceToY: (price: number) => price };
    drawExecutionMarkers(context, markers, projection);
    expect(context.fill).toHaveBeenCalledTimes(3);
    expect(context.fillText).toHaveBeenCalledTimes(3);
    markers[1].price = -100;
    vi.mocked(context.fill).mockClear(); vi.mocked(context.fillText).mockClear();
    drawExecutionMarkers(context, markers, projection);
    expect(context.fill).toHaveBeenCalledTimes(3);
    expect(context.fillText).toHaveBeenCalledTimes(2);
    vi.mocked(context.fill).mockClear(); vi.mocked(context.fillText).mockClear();
    vi.mocked(context.measureText).mockReturnValue({ width: Infinity } as TextMetrics);
    drawExecutionMarkers(context, markers, { ...projection, timeToX: time => time === 'm2' ? NaN : -100 });
    expect(context.fill).toHaveBeenCalledTimes(2);
    expect(context.fillText).toHaveBeenCalledTimes(1);
});

it('rechecks mutable marker layouts and measures unique text each draw', () => {
    const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), fillText: vi.fn(), measureText: vi.fn(() => ({ width: 24 })) } as unknown as CanvasRenderingContext2D;
    const markers = [100, 110].map(price => ({ time: '2025-01-01', price, position: 'belowBar' as const, color: '#fff', shape: 'diamond' as const, actionLabel: '买入', text: '买入' }));
    const projection = { timeToX: () => 100, priceToY: (price: number) => price };
    const painter = createExecutionMarkerPainter();
    painter.draw(context, markers, projection);
    expect(context.measureText).toHaveBeenCalledTimes(1);
    painter.draw(context, markers, projection);
    expect(context.measureText).toHaveBeenCalledTimes(2);
    vi.mocked(context.fillText).mockClear();
    markers[1].price = 180;
    painter.draw(context, markers, projection);
    expect(context.fillText).toHaveBeenCalledTimes(2);
    painter.clear();
});

it('preserves inherited styles after valid and invalid marker colors in one draw', () => {
    let fillStyle = 'caller-fill';
    let strokeStyle = 'caller-stroke';
    const stack: Array<[string, string]> = [];
    const painted: string[] = [];
    const rawColors: string[] = [];
    const context = {
        get fillStyle() { return fillStyle; },
        set fillStyle(value: string) { if (value === 'red' || value === 'invalid') rawColors.push(`fill:${value}`); if (value !== 'invalid') fillStyle = value === 'red' ? 'resolved-red' : value; },
        get strokeStyle() { return strokeStyle; },
        set strokeStyle(value: string) { if (value === 'red' || value === 'invalid') rawColors.push(`stroke:${value}`); if (value !== 'invalid') strokeStyle = value === 'red' ? 'resolved-red' : value; },
        save: vi.fn(() => stack.push([fillStyle, strokeStyle])),
        restore: vi.fn(() => { [fillStyle, strokeStyle] = stack.pop()!; }),
        beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
        stroke: vi.fn(() => painted.push(`stroke:${strokeStyle}`)),
        fill: vi.fn(() => painted.push(`fill:${fillStyle}`)),
        fillText: vi.fn(() => painted.push(`text:${fillStyle}`)),
        measureText: vi.fn(() => ({ width: 10 })),
    };
    const markers = ['red', 'invalid', 'red', 'invalid'].map((color, index) => ({ time: index as UTCTimestamp, price: index * 50, position: 'belowBar' as const, color, shape: 'diamond' as const, actionLabel: 'x', text: 'x' }));
    drawExecutionMarkers(context as unknown as CanvasRenderingContext2D, markers, { timeToX: () => 300, priceToY: price => price + 100, maxX: 400, rightLabelBoundaryX: 280 });
    expect(painted).toEqual(['stroke:resolved-red', 'fill:resolved-red', 'text:#dbe5f3', 'stroke:caller-stroke', 'fill:caller-fill', 'text:#dbe5f3', 'stroke:resolved-red', 'fill:resolved-red', 'text:#dbe5f3', 'stroke:caller-stroke', 'fill:caller-fill', 'text:#dbe5f3']);
    expect(rawColors).toEqual(['fill:red', 'stroke:red', 'fill:invalid', 'stroke:invalid']);
    expect([fillStyle, strokeStyle, stack.length]).toEqual(['caller-fill', 'caller-stroke', 0]);
    expect(context.save).toHaveBeenCalledTimes(2);
    expect(context.restore).toHaveBeenCalledTimes(2);
});

it('keeps the hovered price inside the scale and clear of current and average prices', () => {
    const crowded = reservedPriceCenters([100, 100, 100, -4, null, 720], 646, 18);
    expect(cursorLabelCenter(82, 646, 18, crowded)).toBe(46);
    expect(cursorLabelCenter(0, 646, 18, crowded)).toBe(27);
    expect(cursorLabelCenter(434, 646, 18, [423, 461])).toBe(441);
    expect(cursorLabelCenter(423, 646, 18, [423, 461])).toBe(405);
    expect(cursorLabelCenter(423, 646, 18, [423, 423])).toBe(405);
    expect(cursorLabelCenter(434, 646, 18, [])).toBe(434);
    expect(cursorLabelCenter(0, 646, 18, [9])).toBe(27);
    expect(cursorLabelCenter(645, 646, 18, [])).toBe(637);
});

it('keeps the hovered price between 10.58 and 10.34, even when vertical padding is tight', () => {
    expect(cursorBadge(407, 580, 18, [376, 410])).toEqual({ y: 393, half: 8, inPlot: false });
    expect(cursorBadge(407, 580, 18, [377, 410])).toEqual({ y: 394, half: 7, inPlot: false });
    expect(cursorBadge(407, 580, 18, [390, 410])).toEqual({ y: 407, half: 9, inPlot: true });
    expect(cursorBadge(432, 580, 18, [390, 410])).toEqual({ y: 432, half: 9, inPlot: false });
});

it('matches the replay magnet on a moving average and falls back to OHLC without it', () => {
    const candle = [83.39, 84.60, 83.07, 83.80];
    const y = (price: number) => (90 - price) * 20;
    expect(nearestCursorCoordinate(y(78), [...candle, 80.98, 79.71, 77.90], y)).toBe(y(77.90));
    expect(nearestCursorCoordinate(y(78), candle, y)).toBe(y(83.07));
    expect(nearestCursorCoordinate(y(78), [79, 77], y)).toBe(y(79));
    expect(nearestCursorCoordinate(y(78), [], y)).toBeNull();
});
