import Decimal from "decimal.js";
import { amountDecimal } from "./research-amount";
import type { SupportedMarket } from "../market/contracts";
import { validateStrategyPlan, type StrategyPlan } from "./strategy-registry";

export type ExecutionModel = {
  version: "sample-v1";
  amountPrecision?: 40;
  market: SupportedMarket;
  currency: string;
  feeRate: string;
  slippage: string;
  sellTaxRate: string;
};

export type ResearchQuote = {
  instrumentId: string;
  open?: string;
  close?: string;
  lot: number;
  maxVolume: number;
  status: "trading" | "suspended" | "limit-up" | "limit-down" | "delisted";
  actions: Array<
    { type: "split"; factor: number } | { type: "dividend"; amount: string; eligibleQuantity: number }
  >;
};

export type ResearchHolding = {
  quantity: number;
  cost: string;
  mark?: string;
  staleDays?: number;
};

export type ResearchOrder = {
  instrumentId: string;
  side: "buy" | "sell";
  quantity: number;
  status: "filled" | "expired";
  reason?: string;
  price?: string;
};

export type ResearchFill = {
  instrumentId: string;
  side: "buy" | "sell";
  quantity: number;
  price: string;
  amount: string;
  fee: string;
  tax: string;
  slippageCost: string;
};

export type ResearchEvent = Record<string, unknown>;

export type ResearchBook = {
  cash: string;
  netAsset: string;
  holdings: Record<string, ResearchHolding>;
  orders: ResearchOrder[];
  fills: ResearchFill[];
  events: ResearchEvent[];
};

const CURRENCIES: Record<SupportedMarket, string> = { US: "USD", HK: "HKD", "CN-SH": "CNY", "CN-SZ": "CNY" };
const MARKETS: readonly SupportedMarket[] = ["US", "HK", "CN-SH", "CN-SZ"];

function decimal(value: string, field: string, nonNegative = true): Decimal {
  try {
    if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value)) throw new Error();
    const d = new Decimal(value);
    if (!d.isFinite() || (nonNegative ? d.lt(0) : d.lte(0))) throw new Error();
    return d;
  } catch {
    throw new Error(`execution ${field} must be a ${nonNegative ? "non-negative" : "positive"} decimal`);
  }
}
function money(d: Decimal): string {
  return d.toDecimalPlaces(20).toFixed();
}
function whole(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error(`execution ${field} must be a non-negative integer`);
}
function lotFloor(quantity: number, lot: number): number {
  return Math.floor(quantity / lot) * lot;
}
function cloneBook(book: ResearchBook): ResearchBook {
  return {
    ...book,
    holdings: Object.fromEntries(Object.entries(book.holdings).map(([id, h]) => [id, { ...h }])),
    orders: [],
    fills: [],
    events: [],
  };
}

export function validateModel(model: ExecutionModel): void {
  if (!model || model.version !== "sample-v1") throw new Error("execution model version is unsupported");
  if (model.amountPrecision !== undefined && model.amountPrecision !== 40)
    throw new Error("Unsupported execution amount precision");
  if (!MARKETS.includes(model.market)) throw new Error("execution model market is unsupported");
  if (model.currency !== CURRENCIES[model.market])
    throw new Error("execution model currency does not match market");
  decimal(model.feeRate, "feeRate");
  const slippage = decimal(model.slippage, "slippage");
  if (slippage.gte(1)) throw new Error("execution slippage must be less than 1");
  if (decimal(model.sellTaxRate, "sellTaxRate").plus(model.feeRate).gte(1))
    throw new Error("Invalid execution charges");
}

export function initialBook(cash: string): ResearchBook {
  const amount = decimal(cash, "cash");
  if (amount.lte(0)) throw new Error("execution cash must be positive");
  return { cash: money(amount), netAsset: money(amount), holdings: {}, orders: [], fills: [], events: [] };
}

function validateQuote(q: ResearchQuote) {
  whole(q.lot, "lot");
  whole(q.maxVolume, "liquidity");
  if (
    !q.lot ||
    !Array.isArray(q.actions) ||
    !["trading", "suspended", "limit-up", "limit-down"].includes(q.status)
  )
    throw new Error("Missing execution evidence");
  if (q.status !== "suspended") {
    decimal(q.open!, "open", false);
    decimal(q.close!, "close", false);
  }
}

function applyActions(book: ResearchBook, q: ResearchQuote, Amount: typeof Decimal) {
  const h = book.holdings[q.instrumentId];
  if (!h) return;
  const eligible = h.quantity;
  for (const a of q.actions) {
    if (a.type === "split") {
      if (!Number.isSafeInteger(a.factor) || a.factor < 1) throw new Error("Unknown split ratio");
      h.quantity *= a.factor;
      whole(h.quantity, "post-split quantity");
      h.cost = money(new Amount(decimal(h.cost, "cost")).div(a.factor));
      if (h.mark) h.mark = money(new Amount(h.mark).div(a.factor));
    } else if (a.type === "dividend") {
      whole(a.eligibleQuantity, "eligible shares");
      if (a.eligibleQuantity > eligible) throw new Error("Unverified dividend entitlement");
      const credit = new Amount(decimal(a.amount, "dividend")).times(a.eligibleQuantity);
      book.cash = money(new Amount(book.cash).plus(credit));
    } else throw new Error("Unknown corporate action");
    book.events.push({ instrumentId: q.instrumentId, ...a });
  }
}

type Intent = { q: ResearchQuote; side: "buy" | "sell"; quantity: number; price: Decimal; unitCost: Decimal };
function fill(book: ResearchBook, intent: Intent, model: ExecutionModel) {
  const { q, side, price, quantity } = intent;
  if (!quantity) return;
  const id = q.instrumentId,
    buy = side === "buy";
  const Amount = amountDecimal(model.amountPrecision);
  const gross = price.times(quantity),
    fee = gross.times(model.feeRate),
    tax = buy ? new Amount(0) : gross.times(model.sellTaxRate);
  const cash = new Amount(book.cash)
    .plus(buy ? gross.neg() : gross)
    .minus(fee)
    .minus(tax);
  if (cash.lt(0)) throw new Error("Insufficient cash");
  book.cash = money(cash);
  const h = book.holdings[id] ?? { quantity: 0, cost: "0" };
  if (buy)
    h.cost = money(
      new Amount(h.cost)
        .times(h.quantity)
        .plus(gross)
        .plus(fee)
        .div(h.quantity + quantity),
    );
  h.quantity += buy ? quantity : -quantity;
  whole(h.quantity, "shares");
  if (h.quantity) book.holdings[id] = h;
  else delete book.holdings[id];
  book.orders.push({ instrumentId: id, side, quantity, status: "filled", price: money(price) });
  book.fills.push({
    instrumentId: id,
    side,
    quantity,
    price: money(price),
    amount: money(gross),
    fee: money(fee),
    tax: money(tax),
    slippageCost: money(price.minus(q.open!).abs().times(quantity)),
  });
}

function expire(book: ResearchBook, q: ResearchQuote, side: Intent["side"], quantity: number, reason: string) {
  if (quantity > 0) book.orders.push({ instrumentId: q.instrumentId, side, quantity, status: "expired", reason });
}

function allocate(book: ResearchBook, buys: Intent[], model: ExecutionModel) {
  const Amount = amountDecimal(model.amountPrecision);
  const budget = new Amount(book.cash);
  const total = buys.reduce((sum, x) => sum.plus(x.unitCost.times(x.quantity)), new Amount(0));
  let remaining = budget;
  const allocations = buys.map((x) => {
    const quantity = total.lte(budget)
      ? x.quantity
      : budget.times(x.quantity).div(total.times(x.q.lot)).floor().times(x.q.lot).toNumber();
    remaining = remaining.minus(x.unitCost.times(quantity));
    return { ...x, quantity };
  });
  // Each request lost less than one lot to rounding. Distribute the
  // remainder in stable ID order, without exceeding any requested quantity.
  allocations.forEach((x, i) => {
    const lotCost = x.unitCost.times(x.q.lot);
    if (x.quantity < buys[i].quantity && remaining.gte(lotCost)) {
      remaining = remaining.minus(lotCost);
      x.quantity += x.q.lot;
    }
    fill(book, x, model);
    expire(book, x.q, "buy", buys[i].quantity - x.quantity, "insufficient-cash");
  });
}

export function executeResearchDay(
  book: ResearchBook,
  targets: StrategyPlan["targets"],
  quotes: ResearchQuote[],
  model: ExecutionModel,
): ResearchBook {
  validateModel(model);
  validateStrategyPlan({ targets, state: {}, candidates: [] });
  decimal(book.cash, "cash");
  const Amount = amountDecimal(model.amountPrecision);
  const out = cloneBook(book);
  const byId = new Map(quotes.map((q) => [q.instrumentId, q]));
  if (byId.size !== quotes.length) throw new Error("Duplicate quote");
  const desired = new Map(targets?.map((t) => [t.instrumentId, t]));
  const ids = [...new Set([...Object.keys(out.holdings), ...desired.keys()])].sort();
  for (const id of ids) {
    const q = byId.get(id);
    if (!q || !id || id in Object.prototype) throw new Error("Missing execution quote");
    validateQuote(q);
    applyActions(out, q, Amount);
  }
  let opening = new Amount(out.cash);
  for (const [id, h] of Object.entries(out.holdings)) {
    whole(h.quantity, "shares");
    const q = byId.get(id)!;
    const mark = q.status === "suspended" ? h.mark : q.open;
    opening = opening.plus(decimal(mark!, "opening mark", false).times(h.quantity));
  }
  const buys: Intent[] = [];
  for (const id of ids) {
    const q = byId.get(id)!;
    const held = out.holdings[id]?.quantity ?? 0;
    const target = desired.get(id);
    if (targets === null) continue;
    if (q.status === "suspended" && target?.weight !== undefined) {
      out.events.push({ instrumentId: id, type: "expired", weight: target.weight, reason: "suspended" });
      continue;
    }
    const wanted =
      target?.quantity ??
      (target?.weight !== undefined
        ? opening.times(target.weight).div(new Amount(q.open!).times(q.lot)).floor().times(q.lot).toNumber()
        : 0);
    whole(wanted, "target");
    if (wanted === held) continue;
    const side = wanted > held ? "buy" : "sell",
      qty = Math.abs(wanted - held);
    if (q.status !== "trading") {
      expire(out, q, side, qty, q.status);
      continue;
    }
    const capped = Math.min(qty, q.maxVolume);
    const quantity = lotFloor(capped, q.lot);
    expire(out, q, side, qty - capped, "liquidity");
    expire(out, q, side, capped - quantity, "lot");
    if (!quantity) continue;
    const price = new Amount(q.open!).times(
      new Amount(1).plus(side === "buy" ? model.slippage : new Amount(model.slippage).neg()),
    );
    const intent: Intent = { q, side, quantity, price, unitCost: price.times(new Amount(1).plus(model.feeRate)) };
    if (side === "sell") fill(out, intent, model);
    else buys.push(intent);
  }
  allocate(out, buys, model);
  let net = new Amount(out.cash);
  for (const [id, h] of Object.entries(out.holdings)) {
    const q = byId.get(id)!;
    if (q.status === "suspended") h.staleDays = (h.staleDays ?? 0) + 1;
    else {
      h.staleDays = 0;
      h.mark = q.close;
    }
    net = net.plus(decimal(h.mark!, "closing mark", false).times(h.quantity));
  }
  out.netAsset = money(net);
  return out;
}
