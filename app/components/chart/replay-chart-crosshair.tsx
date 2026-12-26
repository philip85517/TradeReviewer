import { forwardRef, memo, useImperativeHandle, useState } from "react";
import type { Candle } from "../../lib/market/types";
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
  forwardRef<CrosshairHudHandle, { currentCandle?: Candle }>(function CrosshairHud({ currentCandle }, ref) {
    const [crosshair, setCrosshair] = useState<CrosshairCandle | null>(null);
    useImperativeHandle(
      ref,
      () => ({
        setCrosshair: (value) => setCrosshair((previous) => (sameCrosshair(previous, value) ? previous : value)),
      }),
      [],
    );
    const displayCandle = crosshair ?? currentCandle;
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
