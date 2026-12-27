import { forwardRef, memo, useMemo, useImperativeHandle, useState } from "react";
import { marketTimeZone } from "../../lib/market/trading-date";
import type { Candle, Timeframe } from "../../lib/market/types";
import { formatBeijingDateTime } from "../../lib/replay/format-time";
import { formatPrice } from "../../lib/market/format-price";

type CrosshairCandle = Pick<Candle, "time" | "open" | "high" | "low" | "close">;
export type CrosshairHudHandle = { setCrosshair: (value: CrosshairCandle | null) => void };

function sameCrosshair(left: CrosshairCandle | null, right: CrosshairCandle | null) {
  return (
    left === right ||
    Boolean(
      left &&
        right &&
        left.time === right.time &&
        left.open === right.open &&
        left.high === right.high &&
        left.low === right.low &&
        left.close === right.close,
    )
  );
}

export const CrosshairHud = memo(
  forwardRef<CrosshairHudHandle, {
    currentCandle?: Candle;
    series?: Candle[];
    market?: string;
    timeframe?: Timeframe;
    colors?: { up: string; down: string };
  }>(function CrosshairHud({ currentCandle, series, market, timeframe, colors }, ref) {
    const [crosshair, setCrosshair] = useState<CrosshairCandle | null>(null);
    useImperativeHandle(
      ref,
      () => ({
        setCrosshair: (value) => setCrosshair((previous) => (sameCrosshair(previous, value) ? previous : value)),
      }),
      [],
    );
    const displayCandle = crosshair ?? currentCandle;
    const byTime = useMemo(() => market && series
      ? new Map(series.map((candle, i) => [Date.parse(candle.time), i])) : undefined, [series, market]);
    const timeFormat = useMemo(() => market && new Intl.DateTimeFormat("sv-SE", {
      timeZone: marketTimeZone(market), hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }), [market]);
    if (displayCandle && market && timeFormat && series && byTime && colors) {
      const i = byTime.get(Date.parse(displayCandle.time)) ?? -1;
      const candle = series[i];
      const previous = series[i - 1]?.close;
      const change = previous ? 100 * (displayCandle.close / previous - 1) : null;
      const volume = candle?.volume;
      const date = timeframe === "1D" || timeframe === "1W"
        ? candle?.tradingDates?.at(-1) ?? displayCandle.time.slice(0, 10)
        : timeFormat.format(new Date(displayCandle.time));
      return <div className="chart-ohlc recall-quotes">
        <span>{date}</span>
        {([["开", displayCandle.open], ["高", displayCandle.high], ["低", displayCandle.low], ["收", displayCandle.close]] as const)
          .map(([name, price]) => <b key={name}>{name} <em style={{ color: displayCandle.close >= displayCandle.open ? colors.up : colors.down }}>{formatPrice(price)}</em></b>)}
        {change !== null && <em style={{ color: change >= 0 ? colors.up : colors.down }}>{change >= 0 ? "+" : ""}{change.toFixed(2)}%</em>}
        {Number.isFinite(volume) && <b title={String(volume)}>量 {volume >= 10000 ? `${(volume / 10000).toFixed(2)} 万` : volume}</b>}
      </div>;
    }
    return (
      <div className="chart-ohlc">
        <span>{crosshair ? formatBeijingDateTime(crosshair.time) : "当前 K 线"}</span>
        {displayCandle && (
          <>
            <b>开 {formatPrice(displayCandle.open)}</b>
            <b>高 {formatPrice(displayCandle.high)}</b>
            <b>低 {formatPrice(displayCandle.low)}</b>
            <b className={displayCandle.close >= displayCandle.open ? "positive" : "negative"}>
              收 {formatPrice(displayCandle.close)}
            </b>
          </>
        )}
      </div>
    );
  }),
);
