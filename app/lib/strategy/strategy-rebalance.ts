import type {
  StrategyCheckpoint,
  StrategyHolding,
  StrategyMarketBarInput,
  StrategyOrder,
} from "../contracts/strategy";

/** The only market facts a signal is allowed to see. */
export type StrategySignalBar = Pick<StrategyMarketBarInput, "date" | "instrumentId" | "close">;

/** The only market facts needed to fill an order at the next open. */
export type StrategyOpenBar = Pick<StrategyMarketBarInput, "instrumentId" | "open">;

/** The only market facts needed to mark holdings to the close. */
export type StrategyCloseBar = Pick<StrategyMarketBarInput, "instrumentId" | "close">;

export type StrategyRebalanceErrorKind = "missing-history" | "missing-open";

/** Domain-only error; the service maps its kind to the existing API error protocol. */
export class StrategyRebalanceError extends Error {
  constructor(
    readonly kind: StrategyRebalanceErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "StrategyRebalanceError";
  }
}

export interface StrategySignal {
  selectedInstrumentId?: string;
  comparison: string;
}

export interface StrategyOpenExecutionInput {
  date: string;
  selectedInstrumentId?: string;
  previousHoldings: readonly StrategyHolding[];
  openingBars: readonly StrategyOpenBar[];
  cash: number;
  quantity: number;
  createOrderId: () => string;
}

export interface StrategyOpenExecutionResult {
  cash: number;
  holdings: StrategyHolding[];
  orders: StrategyOrder[];
}

export interface StrategyCloseValuationInput {
  date: string;
  cash: number;
  holdings: readonly StrategyHolding[];
  closingBars: readonly StrategyCloseBar[];
  initialCapital: number;
  previousMaxDrawdown: number;
  historicalNetAssets: readonly number[];
}

const money = (value: number) => value.toFixed(2);
const ratio = (value: number) => value.toFixed(8);

/** Select the leader using only the two most recent completed closes. */
export function computeStrategySignal(
  signalBars: readonly StrategySignalBar[],
  instruments: readonly string[],
): StrategySignal {
  const priorDates = [...new Set(signalBars.map(bar => bar.date))].sort();
  const latest = priorDates.at(-1);
  const previous = priorDates.at(-2);
  if (!latest || !previous) throw new StrategyRebalanceError("missing-history", "Insufficient signal history");

  const latestBars = new Map(signalBars.filter(bar => bar.date === latest).map(bar => [bar.instrumentId, bar]));
  const previousBars = new Map(
    signalBars.filter(bar => bar.date === previous).map(bar => [bar.instrumentId, bar]),
  );
  const candidates = [...new Set(instruments)].sort().map(instrumentId => {
    const current = latestBars.get(instrumentId);
    const prior = previousBars.get(instrumentId);
    if (!current || !prior) throw new StrategyRebalanceError("missing-history", "Incomplete signal history");
    return { instrumentId, gain: Number(current.close) / Number(prior.close) - 1 };
  });
  const observed = candidates
    .map(({ instrumentId, gain }) => `${instrumentId} ${(gain * 100).toFixed(2)}%`)
    .join("、");
  const leader = candidates.sort((a, b) => b.gain - a.gain || a.instrumentId.localeCompare(b.instrumentId))[0];
  return {
    selectedInstrumentId: leader?.gain > 0 ? leader.instrumentId : undefined,
    comparison: `截至 ${latest} 收盘，${observed}。选涨幅最高且 > 0% 的标的。`,
  };
}

/** Apply next-open sells and buys without accepting any same-day close data. */
export function executeStrategyAtOpen(input: StrategyOpenExecutionInput): StrategyOpenExecutionResult {
  const openingBars = new Map(input.openingBars.map(bar => [bar.instrumentId, bar]));
  const holdings = new Map(input.previousHoldings.map(holding => [holding.instrumentId, { ...holding }]));
  let cash = input.cash;
  const orders: StrategyOrder[] = [];

  for (const holding of [...holdings.values()]) {
    if (holding.instrumentId === input.selectedInstrumentId) continue;
    const price = Number(openingBars.get(holding.instrumentId)?.open ?? holding.marketPrice);
    cash += Number(holding.quantity) * price;
    const order: StrategyOrder = {
      id: input.createOrderId(),
      date: input.date,
      instrumentId: holding.instrumentId,
      side: "sell",
      quantity: holding.quantity,
      price: money(price),
      status: "filled",
    };
    orders.push(order);
    holdings.delete(holding.instrumentId);
  }

  if (input.selectedInstrumentId && !holdings.has(input.selectedInstrumentId)) {
    const price = Number(openingBars.get(input.selectedInstrumentId)?.open);
    if (!Number.isFinite(price))
      throw new StrategyRebalanceError("missing-open", "strategy market bar is incomplete");
    const quantity = input.quantity;
    cash -= quantity * price;
    const order: StrategyOrder = {
      id: input.createOrderId(),
      date: input.date,
      instrumentId: input.selectedInstrumentId,
      side: "buy",
      quantity: String(quantity),
      price: money(price),
      status: "filled",
    };
    orders.push(order);
    holdings.set(input.selectedInstrumentId, {
      date: input.date,
      instrumentId: input.selectedInstrumentId,
      quantity: String(quantity),
      averagePrice: money(price),
      marketPrice: money(price),
      marketValue: "0.00",
    });
  }

  return { cash, holdings: [...holdings.values()], orders };
}

/** Mark the open-execution result to the current close and build the checkpoint. */
export function valueStrategyAtClose(input: StrategyCloseValuationInput): StrategyCheckpoint {
  const closingBars = new Map(input.closingBars.map(bar => [bar.instrumentId, bar]));
  const holdings = input.holdings.map(holding => {
    const close = Number(closingBars.get(holding.instrumentId)?.close ?? holding.marketPrice);
    return {
      ...holding,
      date: input.date,
      marketPrice: money(close),
      marketValue: money(Number(holding.quantity) * close),
    };
  });
  const marketValue = holdings.reduce((sum, holding) => sum + Number(holding.marketValue), 0);
  const netAsset = input.cash + marketValue;
  const cumulativeReturn = netAsset / input.initialCapital - 1;
  const peak = Math.max(...input.historicalNetAssets, input.initialCapital);
  const maxDrawdown = Math.min(input.previousMaxDrawdown, netAsset / peak - 1);
  return {
    date: input.date,
    cash: money(input.cash),
    marketValue: money(marketValue),
    netAsset: money(netAsset),
    cumulativeReturn: ratio(cumulativeReturn),
    maxDrawdown: ratio(maxDrawdown),
    holdings,
  };
}
