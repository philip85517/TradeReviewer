// Node-only audit entry, shared with scripts/strategy-history-preflight.ts.
import Decimal from "decimal.js";
import { strictInstant } from "./research-calendar";
import { validateProviderCandles } from "./validation";
import { parseTencentDaily } from "./providers/tencent";
import { parseEastmoneyDaily } from "./providers/eastmoney";
import { readProviderJson } from "./providers/errors";
import { BaoStockResearchProvider } from "./providers/baostock-research";

type Query = { instrumentId: string; market: "CN-SH" | "CN-SZ"; symbol: string; dates: readonly string[] };
type Batch = { source: string; adjustment: string; fetchedAt: string; quotes: unknown; capital: unknown };
type Observation = {
  tradingDate: string;
  open: string;
  close: string;
  low: string;
  high: string;
  volume: string;
  amount?: string;
  status?: string;
};
function check(value: unknown): asserts value {
  if (!value) throw new Error("历史行情来源、标的、日期、单位或字段无效");
}
function date(value: string) {
  check(/^\d{4}-\d\d-\d\d$/.test(value) && new Date(value).toISOString().slice(0, 10) === value);
}
function identity(q: Query) {
  check(
    q.instrumentId.trim() && ["CN-SH", "CN-SZ"].includes(q.market) && /^\d{6}$/.test(q.symbol) && q.dates.length,
  );
  q.dates.forEach((d, i) => {
    date(d);
    check(!i || q.dates[i - 1] < d);
  });
  return q.market.slice(3);
}
function observations(q: Query, b: Batch, exchange: string): Observation[] {
  if (b.source === "baostock") {
    const result = b.quotes as Awaited<ReturnType<BaoStockResearchProvider["fetchDaily"]>>;
    const code = exchange.toLowerCase() + "." + q.symbol;
    check(result.provider === "baostock" && result.providerSymbol === code && result.truncated === false);
    strictInstant(result.fetchedAt);
    check(result.startDate === q.dates[0] && result.endDate === q.dates.at(-1));
    return result.rows.map((r) => {
      check(
        r.providerSymbol === code &&
          r.source === "baostock" &&
          r.amountUnit === "CNY" &&
          ["normal", "suspended"].includes(r.tradingStatus),
      );
      check(
        r.fetchedAt === result.fetchedAt && r.tradingStatusCode === (r.tradingStatus === "normal" ? "1" : "0"),
      );
      return { ...r, status: r.tradingStatus };
    });
  }
  if (b.source === "tencent") {
    check((b.quotes as { code: number }).code === 0);
    return parseTencentDaily(b.quotes, exchange.toLowerCase() + q.symbol);
  }
  check(b.source === "eastmoney");
  const raw = b.quotes as { rc: number; data: { market: number; code: string; klines: string[] } };
  check(raw.rc === 0 && raw.data.code === q.symbol && raw.data.market === (exchange === "SH" ? 1 : 0));
  // fields2=f51,...,f57, raw daily only. f56 is volume in lots.
  return parseEastmoneyDaily(raw).map((row, i) => ({ ...row, amount: raw.data.klines[i].split(",")[6] }));
}

// Collection is an audit input, never a revision or an admissible ResearchSource.
// No forward filling: a truncated change log cannot prove an unreported day.
export function preflightDaily(q: Query, b: Batch) {
  const exchange = identity(q);
  strictInstant(b.fetchedAt);
  check(b.adjustment === "raw");
  const quotes = observations(q, b, exchange);
  validateProviderCandles(quotes, q.dates[0], q.dates.at(-1)!);
  for (const row of quotes) check(new Decimal(row.close).gt(0));
  const byDate = new Map(quotes.map((r) => [r.tradingDate, r]));
  const shares = new Map<string, number>();
  const changes = (b.capital as { lngbbd: Record<string, unknown>[] }).lngbbd;
  check(Array.isArray(changes));
  for (const r of changes) {
    check(
      r.SECUCODE === q.symbol + "." + exchange &&
        r.SECURITY_CODE === q.symbol &&
        typeof r.END_DATE === "string" &&
        r.END_DATE.endsWith(" 00:00:00"),
    );
    const day = r.END_DATE.slice(0, -9);
    date(day);
    const n = r.TOTAL_SHARES;
    check(typeof n === "number" && Number.isSafeInteger(n) && n > 0 && !shares.has(day));
    shares.set(day, n);
  }
  const rows = q.dates.map((tradingDate) => {
    const r = byDate.get(tradingDate),
      n = shares.get(tradingDate);
    if (r && b.source !== "tencent") check(typeof r.amount === "string" && /^\d+(\.\d+)?$/.test(r.amount));
    const missing: string[] = [];
    if (!r) missing.push("rawBar");
    if (!r?.amount) missing.push("turnover");
    if (!n) missing.push("datedShares");
    if (!r?.status) missing.push("dailyStatus");
    return {
      tradingDate,
      close: r?.close,
      low: r?.low,
      status: r?.status,
      turnover: r?.amount && new Decimal(r.amount).toFixed(),
      historicalShareBasis: n?.toString(),
      totalCap: r && n ? new Decimal(r.close).mul(n).toFixed() : undefined,
      missing,
    };
  });
  return {
    instrumentId: q.instrumentId,
    symbol: q.symbol,
    market: q.market,
    currency: "CNY",
    source: b.source,
    capitalSource: "eastmoney/lngbbd",
    fetchedAt: b.fetchedAt,
    rows,
    runnable: false as const,
    gaps: [
      "authorization",
      "publicAt",
      "revisionEvidence",
      "historicalMembership",
      "exchangeCalendar",
      "corporateActions",
      "openingRestrictions",
    ],
  };
}

export async function inspectHistoricalDaily(
  q: Query,
  signal?: AbortSignal,
  source: "baostock" | "eastmoney" | "tencent" = "baostock",
) {
  const exchange = identity(q);
  const startDate = q.dates[0],
    endDate = q.dates.at(-1)!;
  const url =
    "https://emweb.securities.eastmoney.com/PC_HSF10/CapitalStockStructure/PageAjax?code=" + exchange + q.symbol;
  const load = async (endpoint: string, label: string) =>
    readProviderJson(await fetch(endpoint, { signal, cache: "no-store" }), label);
  const stock = exchange.toLowerCase() + q.symbol;
  const secid = (exchange === "SH" ? "1." : "0.") + q.symbol;
  const daily =
    source === "baostock"
      ? new BaoStockResearchProvider({ signal }).fetchDaily({ ...q, startDate, endDate })
      : source === "tencent"
        ? load(
            `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${stock},day,${startDate},${endDate},640,`,
            "腾讯日线",
          )
        : load(
            `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&klt=101&fqt=0&beg=${startDate.replaceAll("-", "")}&end=${endDate.replaceAll("-", "")}&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57`,
            "东方财富日线",
          );
  const [quotes, capital] = await Promise.all([daily, load(url, "东方财富股本")]);
  return preflightDaily(q, { source, adjustment: "raw", quotes, capital, fetchedAt: new Date().toISOString() });
}
