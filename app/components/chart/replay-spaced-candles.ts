import type {
  CandlestickData, CustomData, CustomSeriesOptions, CustomSeriesWhitespaceData,
  IChartApi, ICustomSeriesPaneRenderer, ICustomSeriesPaneView, ISeriesApi,
  PaneRendererCustomData, SeriesPartialOptions, Time,
} from "lightweight-charts";

type Row = CandlestickData<Time> & CustomData<Time>;
type Style = CustomSeriesOptions & { upColor: string; downColor: string };

// Work in device pixels only at the last step. Two neighboring rounded centers
// can be floor(pitch) pixels apart. Leave a gap and keep the wick centered.
export function replayCandleWidth(pitch: number, dpr: number) {
  const wick = Math.max(1, Math.floor(dpr));
  let body = Math.max(wick, Math.min(Math.floor(pitch * dpr) - Math.ceil(dpr), Math.round(pitch * .8 * dpr)));
  if ((body - wick) % 2) body--;
  return { wick, body };
}

function spacedCandles(defaults: CustomSeriesOptions): ICustomSeriesPaneView<Time, Row, Style> {
  let view: PaneRendererCustomData<Time, Row>;
  let style: Style;
  const renderer: ICustomSeriesPaneRenderer = {
    draw(target, project) {
      if (!view?.visibleRange) return;
      const { from, to } = view.visibleRange;
      target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio: dx, verticalPixelRatio: dy }) => {
        const { wick, body } = replayCandleWidth(view.barSpacing, dx);
        const y = (price: number) => Math.round(Number(project(price)) * dy);
        for (let i = from; i < to; i++) {
          const { x, originalData: bar } = view.bars[i];
          const center = Math.round(x * dx);
          const high = y(bar.high), low = y(bar.low), open = y(bar.open), close = y(bar.close);
          context.fillStyle = bar.close >= bar.open ? style.upColor : style.downColor;
          context.fillRect(center - Math.floor(wick / 2), Math.min(high, low), wick, Math.abs(low - high) + 1);
          context.fillRect(center - Math.floor(body / 2), Math.min(open, close), body, Math.abs(close - open) + 1);
        }
      });
    },
  };
  return {
    defaultOptions: () => ({ ...defaults, upColor: "#26a69a", downColor: "#ef5350" }),
    renderer: () => renderer,
    update(data, options) { view = data; style = options; },
    isWhitespace: (row): row is CustomSeriesWhitespaceData<Time> => !("close" in row),
    priceValueBuilder: row => [row.high, row.low, row.close],
  };
}

// The adapter uses the same OHLC/whitespace rows, price lines, projections and
// primitive API as the built-in series. Only the bitmap renderer is different.
export function addSpacedCandles(chart: IChartApi, defaults: CustomSeriesOptions, options: SeriesPartialOptions<Style>) {
  return chart.addCustomSeries(spacedCandles(defaults), options) as unknown as ISeriesApi<"Candlestick">;
}
