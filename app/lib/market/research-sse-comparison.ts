import Decimal from "decimal.js";
import { strictInstant } from "./research-calendar";
import type { preflightDaily } from "./research-preflight";

export type SseDailyDisplay = {
  symbol: string;
  tradingDate: string;
  readAt: string;
  unit: "万元";
  close: string;
  low: string;
  turnover: string;
  totalCap: string;
};

function decimal(value: string) {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(value))
    throw new Error("上交所摘录价格或金额格式无效");
  return new Decimal(value);
}

function compareAmount(raw: string | undefined, displayed: Decimal, pricesAgree: boolean) {
  if (raw === undefined) return { status: "missingRaw" } as const;
  if (!pricesAgree) return { status: "priceConflict" } as const;
  const delta = displayed.mul(10000).minus(raw).abs();
  // Half of 0.01 万元 is a comparison threshold only. No rounding policy is assumed.
  return { status: "compared", absoluteDifferenceCny: delta.toFixed(), within50Cny: delta.lte(50) } as const;
}

// Manual transcriptions are unverified. readAt controls visibility only.
export function compareSseDisplay(
  report: ReturnType<typeof preflightDaily>,
  displays: readonly SseDailyDisplay[],
  cutoff: number,
) {
  if (!Array.isArray(displays) || !Number.isFinite(cutoff)) throw new Error("上交所摘录或截止时刻无效");
  const rows = new Map(report.rows.map((row) => [row.tradingDate, row]));
  const seen = new Set<string>();
  const now = Date.now();
  return displays.flatMap(
    ({ symbol, tradingDate, unit, readAt, close, low, turnover, totalCap }: SseDailyDisplay) => {
      const row = rows.get(tradingDate);
      if (
        report.market !== "CN-SH" ||
        typeof symbol !== "string" ||
        symbol !== report.symbol ||
        unit !== "万元" ||
        !row?.close ||
        !row.low ||
        seen.has(tradingDate)
      )
        throw new Error("上交所摘录市场、证券、单位或原始日线日期无效或重复");
      seen.add(tradingDate);
      const at = strictInstant(readAt);
      if (at > now || at < strictInstant(tradingDate + "T15:00:00+08:00"))
        throw new Error("上交所摘录读取时刻无效");
      const displayedClose = decimal(close),
        displayedLow = decimal(low);
      const amount = decimal(turnover),
        cap = decimal(totalCap);
      if (displayedLow.lte(0) || displayedLow.gt(displayedClose)) throw new Error("上交所摘录价格无效");
      if (at > cutoff) return [];
      const closeMatches = displayedClose.eq(row.close),
        lowMatches = displayedLow.eq(row.low);
      const pricesAgree = closeMatches && lowMatches;
      return [
        {
          symbol,
          tradingDate,
          readAt,
          eligible: false as const,
          closeMatches,
          lowMatches,
          turnover: compareAmount(row.turnover, amount, pricesAgree),
          totalCap: compareAmount(row.totalCap, cap, pricesAgree),
        },
      ];
    },
  );
}
