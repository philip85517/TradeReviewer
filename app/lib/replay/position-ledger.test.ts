import { describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";

import type { TradeExecution } from "../trades/types";
import type { StatementEvent, StatementPosition } from "../import/monthly-statement";
import { applyMonthlyHistoryEvidence } from "../import/statement-evidence";
import { buildTradeEpisodes } from "../trades/episodes";
import { createOrdinaryPositionLedgerSlot, replayPositionAtPrice } from "./position-ledger";

const fixtureInstrument = { id: "HK:fixture-02050", symbol: "02050", name: "Fixture IPO", market: "HK", currency: "HKD" };

function fixtureEvent(
  event: Pick<StatementEvent, "id" | "date" | "kind" | "description"> & Partial<StatementEvent>,
): StatementEvent {
  const {
    documentId,
    accountId,
    market,
    symbol,
    date,
    kind,
    quantity,
    amount,
    currency,
    description,
    source,
    displayTimePolicy,
  } = event;
  return {
    documentId: documentId ?? "fixture-document",
    id: event.id,
    accountId: accountId ?? "fixture-account",
    market: market ?? fixtureInstrument.market,
    symbol: symbol ?? fixtureInstrument.symbol,
    date,
    kind,
    quantity,
    amount,
    currency: currency ?? fixtureInstrument.currency,
    displayTimePolicy,
    description,
    source: source ?? [{ page: 1, row: 1, role: "fixture" }],
  };
}

function fill(
  side: TradeExecution["side"],
  executedAt: string,
  quantity: string,
  price: string,
  fee: string,
  options: Partial<Pick<TradeExecution, "accountId" | "instrument">> = {},
): TradeExecution {
  return {
    id: `${side}-${executedAt}-${quantity}`,
    source: { platform: "test", row: 1 },
    accountId: options.accountId ?? "fixture-account",
    accountLabel: "Test account",
    instrument: options.instrument ?? { id: "US:fixture-test", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side,
    executedAt,
    quantity,
    price,
    fee,
  };
}

describe("replayPositionAtPrice", () => {
  it("reveals repeated transaction balances at their execution cutoff and hides them again on rewind", () => {
    const instrument = { id: "CN-SH:990141", symbol: "990141", name: "星河ETF", market: "CN-SH", currency: "CNY" };
    const buy = (day: string, quantity: string, price: string, page: number, row: number, sourceOrder: number) => {
      const execution = fill("buy", `${day}T07:00:00.000Z`, quantity, price, "0", { instrument });
      execution.source = { ...execution.source, page, row, sourceOrder, fileFingerprint: "document", timePrecision: "date-only" };
      return execution;
    };
    const first = buy("2030-04-11", "120", "4.125", 2, 31, 11);
    const second = buy("2030-04-22", "80", "4.075", 2, 44, 12);
    const third = buy("2030-04-22", "50", "4.02", 3, 7, 13);
    const episodeExecutions = [first, second, third];
    const positions: StatementPosition[] = [second, third].map(({ accountId, source }, i) => ({
      documentId: "test:document", accountId, market: instrument.market, symbol: instrument.symbol,
      phase: "closing", date: "2030-04-22", quantity: i ? "250" : "200",
      source: [{ page: source.page!, row: source.row, role: "transaction-position" }],
    }));
    for (const execution of episodeExecutions) execution.source.statementPositions = structuredClone(positions);
    const before = structuredClone(episodeExecutions);
    const prefix = [first, second];
    const input = { executions: prefix, episode: { executions: episodeExecutions }, visibleExecutionIds: prefix.map(e => e.id), cursor: "2030-04-22", markPrice: "3.95" };
    const early = replayPositionAtPrice(input);
    expect(early).toMatchObject({ quantity: "200", unrealizedPnl: "-31" });
    expect(early.accuracy).toBeUndefined();
    expect(replayPositionAtPrice({ ...input, executions: episodeExecutions, visibleExecutionIds: episodeExecutions.map(e => e.id) }))
      .toMatchObject({ quantity: "250", unrealizedPnl: "-34.5" });
    expect(replayPositionAtPrice({ ...input, executions: episodeExecutions, episode: undefined })).toEqual(early);
    expect(replayPositionAtPrice(input)).toEqual(early);
    expect(episodeExecutions).toEqual(before);
  });

  it.each(["2026-03-04T07:00:00Z", "2026-03-04"])("bounds both rounds at a proven same-day re-entry (%s)", executedAt => {
    const fills = [10, -10, 10, 5, -5].map((size, index) => {
      const execution = fill(size > 0 ? "buy" : "sell", executedAt, String(Math.abs(size)), "1", "0");
      execution.id = String(index);
      execution.source = { platform: "test", fileFingerprint: "doc", page: 1, row: 5 - index, sourceOrder: index + 1, timePrecision: "date-only" };
      return execution;
    });
    const positions: StatementPosition[] = [10, 0, 10, 15, 10].map((quantity, index) => ({
      documentId: "test:doc", accountId: fills[0].accountId, market: "US", symbol: "TEST", phase: "closing",
      date: "2026-03-04", quantity: String(quantity), source: [{ page: 1, row: 5 - index, role: "transaction-position" }],
    }));
    const rounds = (positions: StatementPosition[], others: TradeExecution[] = []) => buildTradeEpisodes(applyMonthlyHistoryEvidence([...fills, ...others], [
      { documentId: "test:doc", positions, events: [], templateIds: [], reviewRequired: false },
    ]));
    const [first, episode] = rounds(positions);
    expect(episode.executions[0].source.openingPosition).toEqual(positions[1]);
    const read = (count: number, current = episode) => {
      const executions = current.executions.slice(0, count);
      return replayPositionAtPrice({ executions, visibleExecutionIds: executions.map(e => e.id), episode: current, cursor: "2026-03-04", markPrice: "2" });
    };
    for (const count of [1, 2, 1]) {
      const quantity = count === 1 ? "10" : "0";
      const position = read(count, first);
      expect(position).toMatchObject({ quantity, unrealizedPnl: quantity });
      expect(position.accuracy).toBeUndefined();
    }
    for (const [i, quantity] of ["10", "15", "10"].entries()) {
      expect(read(i + 1)).toMatchObject({ quantity, unrealizedPnl: quantity });
    }
    const [uncertainFirst, uncertain] = rounds([...positions, { ...positions[0], quantity: "23", source: [{ page: 1, row: 10, role: "transaction-position" }] }]);
    if (executedAt.length === 10) {
      const another = { ...fills[0], id: "other", source: { ...fills[0].source, fileFingerprint: "other" } };
      for (const other of [
        { ...another, accountId: "unrelated" },
        { ...another, instrument: { ...another.instrument, id: "US:OTHER", symbol: "OTHER" } },
      ]) {
        const reentry = rounds(positions, [other]).find(e => e.executions[0].id === fills[2].id)!;
        expect(read(1, reentry)).toMatchObject({ quantity: "10", unrealizedPnl: "10" });
        expect(read(1, reentry).accuracy).toBeUndefined();
      }
      expect(read(1, uncertainFirst).accuracy?.reasons).toContain("position-gap");
      expect(read(1, rounds(positions.filter((_, i) => i !== 1))[0]).accuracy?.reasons).toContain("position-gap");
    }
    expect(uncertain.directionKnown).toBe(false);
    expect(read(1, uncertain)).toMatchObject({ quantity: "23", accuracy: { reasons: expect.arrayContaining(["position-gap"]) } });
    episode.executions[0].source.statementPositions = positions.slice(0, -1);
    expect(read(1).accuracy?.reasons).toContain("position-gap");
    episode.executions[0].source.statementPositions = positions;
    positions[2].quantity = "12";
    expect(read(1)).toMatchObject({ quantity: "12", accuracy: { reasons: expect.arrayContaining(["position-gap"]) } });
  });

  it("keeps independent snapshots and genuine gaps, excluding hidden rows from month coverage too", () => {
    const buy = fill("buy", "2026-01-23", "2", "10", "0");
    const later = fill("buy", "2026-02-02", "3", "11", "0");
    later.source = { ...later.source, fileFingerprint: "doc", fragments: [{ page: 2, row: 72 }] };
    const balance: StatementPosition = {
      documentId: "doc", accountId: buy.accountId, market: "US", symbol: "TEST", phase: "closing",
      date: "2026-02-02", quantity: "5", source: [{ page: 2, row: 72, role: "transaction-position" }],
    };
    const input = { executions: [buy], visibleExecutionIds: [buy.id], cursor: "2026-03-01", markPrice: "11" };
    const read = (positions: StatementPosition[], owner = later) => replayPositionAtPrice({
      ...input, episode: { executions: [buy, owner] }, evidence: [{ events: [], positions }],
    });
    const opening: StatementPosition = { ...balance, phase: "opening", date: "2026-03-01", quantity: "2", source: [] };
    expect(read([balance, opening])).toMatchObject({
      quantity: "2", warnings: [{ code: "statement-coverage-gap", from: "2026-02", to: "2026-02" }],
    });
    const gap = { quantity: "5", accuracy: { reasons: expect.arrayContaining(["position-gap", "unknown-cost"]) } };
    expect(read([balance, { ...balance, source: [{ page: 2, row: 72, role: "closing" }] }])).toMatchObject(gap);
    expect(read([{ ...balance, documentId: "other" }])).toMatchObject(gap);
    expect(read([balance], { ...later, accountId: "other" })).toMatchObject(gap);
    expect(read([balance], { ...later, instrument: fixtureInstrument })).toMatchObject(gap);
    expect(read([balance], { ...buy, source: later.source })).toMatchObject(gap);

    const evidence = [{ events: [], positions: [balance] }];
    const unused = () => { throw new Error("unexpected episode lookup"); };
    expect(replayPositionAtPrice({ ...input, get episode() { return unused(); } })).toMatchObject({ quantity: "2", unrealizedPnl: "2" });
    expect(replayPositionAtPrice({ ...input, evidence, visibleExecutionIds: undefined, get episode() { return unused(); } })).toMatchObject(gap);
    expect(replayPositionAtPrice({ ...input, evidence, nativeFacts: vi.fn(), get episode() { return unused(); } })).toMatchObject(gap);
  });

  it("orders date-only transaction balances after their own explicitly ordered fills", () => {
    const first = fill("buy", "2026-02-02T07:00:00.000Z", "2000", "10", "0");
    const second = fill("buy", "2026-02-02T07:00:00.000Z", "3000", "11", "0");
    for (const [index, execution] of [first, second].entries()) {
      execution.source = { ...execution.source, timePrecision: "date-only", fileFingerprint: "document", page: 1, row: index + 1, sourceOrder: index + 1 };
      execution.source.statementPositions = [{ documentId: "test:document", accountId: execution.accountId, market: "US", symbol: "TEST", phase: "closing", date: "2026-02-02", quantity: index === 0 ? "2000" : "5000", source: [{ page: 1, row: index + 1, role: "transaction-position" }] }];
    }
    const result = replayPositionAtPrice({ executions: [second, first], markPrice: "12" });
    expect(result.accuracy).toBeUndefined();
    expect(result).toMatchObject({ quantity: "5000", averageCost: "10.6", netPnl: "7000" });
    second.source.statementPositions![0].quantity = "5100";
    expect(replayPositionAtPrice({ executions: [second, first], markPrice: "12" }).accuracy?.reasons).toContain("position-gap");
    second.source.statementPositions![0].quantity = "5000";
    second.source.sourceOrder = first.source.sourceOrder;
    expect(replayPositionAtPrice({ executions: [second, first], markPrice: "12" }).accuracy?.reasons).toContain("ambiguous-execution-order");
    second.source.sourceOrder = 2;
    second.source.timePrecision = "second";
    expect(replayPositionAtPrice({ executions: [second, first], markPrice: "12" }).accuracy?.reasons).toContain("ambiguous-execution-order");
  });

  it("adds known zero-cash bonus shares while preserving total cost and ignoring a reference price", () => {
    const instrument = { id: "CN-SH:516780", symbol: "516780", name: "稀土ETF", market: "CN-SH", currency: "CNY" };
    const bonus = fixtureEvent({
      id: "bonus-516780",
      accountId: "fixture-account",
      market: "CN-SH",
      symbol: "516780",
      date: "2026-05-22",
      kind: "corporate-action",
      quantity: "10000",
      amount: "0",
      currency: "CNY",
      description: "红股入账 1.8900",
    });
    const buy = fill("buy", "2026-05-20T02:00:00Z", "10000", "2.5", "0", { instrument });
    const sale = fill("sell", "2026-06-01T02:00:00Z", "20000", "2", "0", { instrument });
    buy.source.positionEvents = [bonus];
    sale.source.positionEvents = [bonus];

    expect(replayPositionAtPrice({
      executions: [buy, sale],
      cursor: "2026-05-21T23:59:59.999Z",
      markPrice: "2",
    })).toMatchObject({
      quantity: "10000",
      averageCost: "2.5",
      grossCapitalDeployed: "25000",
    });

    expect(replayPositionAtPrice({ executions: [buy, sale], markPrice: "2" })).toMatchObject({
      quantity: "0",
      averageCost: "0",
      grossCapitalDeployed: "25000",
      realizedPnl: "15000",
      netPnl: "15000",
    });
  });

  it("keeps a bonus-share event cost-unknown when there is no eligible prior inventory", () => {
    const bonus = fixtureEvent({
      id: "orphan-bonus",
      market: "US",
      symbol: "TEST",
      date: "2026-05-22",
      kind: "corporate-action",
      quantity: "10000",
      amount: "0",
      currency: "USD",
      description: "红股入账",
    });
    const sale = fill("sell", "2026-06-01T02:00:00Z", "10000", "2", "0");
    sale.source.positionEvents = [bonus];

    expect(replayPositionAtPrice({ executions: [sale], markPrice: "2" })).toMatchObject({
      quantity: "0",
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["unknown-cost"]) },
      realizedPnl: "0",
      netPnl: "0",
    });
  });

  it("does not apply non-zero-cash or unrelated corporate actions as bonus shares", () => {
    const buy = fill("buy", "2026-05-20T02:00:00Z", "10000", "2.5", "0", {
      instrument: { id: "CN-SH:516780", symbol: "516780", name: "稀土ETF", market: "CN-SH", currency: "CNY" },
    });
    buy.source.positionEvents = [fixtureEvent({
      id: "cash-action",
      market: "CN-SH",
      symbol: "516780",
      date: "2026-05-22",
      kind: "corporate-action",
      quantity: "10000",
      amount: "18900",
      currency: "CNY",
      description: "送股现金补差",
    })];

    expect(replayPositionAtPrice({ executions: [buy], markPrice: "2" })).toMatchObject({
      quantity: "10000",
      averageCost: "0",
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["position-event"]) },
    });
  });

  it("keeps same-day bonus-share order ambiguity unavailable", () => {
    const instrument = { id: "CN-SH:516780", symbol: "516780", name: "稀土ETF", market: "CN-SH", currency: "CNY" };
    const bonus = fixtureEvent({
      id: "same-day-bonus",
      market: "CN-SH",
      symbol: "516780",
      date: "2026-05-22",
      kind: "corporate-action",
      quantity: "10000",
      amount: "0",
      currency: "CNY",
      description: "红股入账",
    });
    const buy = fill("buy", "2026-05-22T02:00:00Z", "10000", "2.5", "0", { instrument });
    buy.source.positionEvents = [bonus];

    expect(replayPositionAtPrice({ executions: [buy], markPrice: "2" })).toMatchObject({
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["ambiguous-event-order"]) },
    });
  });

  it("does not double-count a bonus row repeated by another source", () => {
    const instrument = { id: "CN-SH:516780", symbol: "516780", name: "稀土ETF", market: "CN-SH", currency: "CNY" };
    const bonus = fixtureEvent({
      id: "bonus-primary",
      market: "CN-SH",
      symbol: "516780",
      date: "2026-05-22",
      kind: "corporate-action",
      quantity: "10000",
      amount: "0",
      currency: "CNY",
      description: "红股入账",
    });
    const duplicate = { ...bonus, id: "bonus-copy" };
    const buy = fill("buy", "2026-05-20T02:00:00Z", "10000", "2.5", "0", { instrument });
    const sale = fill("sell", "2026-06-01T02:00:00Z", "20000", "2", "0", { instrument });
    buy.source.positionEvents = [bonus, duplicate];
    sale.source.positionEvents = [bonus, duplicate];

    expect(replayPositionAtPrice({ executions: [buy, sale], markPrice: "2" })).toMatchObject({
      quantity: "0",
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["duplicate-position-event"]) },
      realizedPnl: "0",
      netPnl: "0",
    });
  });

  it("does not double-count numerically equivalent bonus rows and marks their cost unavailable", () => {
    const instrument = { id: "CN-SH:516780", symbol: "516780", name: "稀土ETF", market: "CN-SH", currency: "CNY" };
    const bonus = fixtureEvent({
      id: "bonus-primary",
      market: "CN-SH",
      symbol: "516780",
      date: "2026-05-22",
      kind: "corporate-action",
      quantity: "10000",
      amount: "0",
      currency: "CNY",
      description: "红股入账 1.89",
    });
    const duplicate = { ...bonus, id: "bonus-copy", documentId: "other-document", quantity: "10000.00", amount: "0.00", description: "红股入账 1.8900" };
    const buy = fill("buy", "2026-05-20T02:00:00Z", "10000", "2.5", "0", { instrument });
    buy.source.positionEvents = [bonus, duplicate];

    expect(replayPositionAtPrice({ executions: [buy], markPrice: "2" })).toMatchObject({
      quantity: "20000",
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["duplicate-position-event"]) },
    });
  });

  it("does not let another account with the same source ID suppress the target account event", () => {
    const instrument = { id: "CN-SH:516780", symbol: "516780", name: "稀土ETF", market: "CN-SH", currency: "CNY" };
    const target = fixtureEvent({
      id: "shared-source-row",
      accountId: "fixture-account",
      market: "CN-SH",
      symbol: "516780",
      date: "2026-05-22",
      kind: "corporate-action",
      quantity: "10000",
      amount: "0",
      currency: "CNY",
      description: "红股入账",
    });
    const foreign = { ...target, accountId: "other-account" };
    const buy = fill("buy", "2026-05-20T02:00:00Z", "10000", "2.5", "0", { instrument });
    buy.source.positionEvents = [foreign, target];

    expect(replayPositionAtPrice({ executions: [buy], markPrice: "2" })).toMatchObject({
      quantity: "20000",
      averageCost: "1.25",
    });
  });

  it("keeps a date-only bonus uncertain during the same-day intraday cursor", () => {
    const instrument = { id: "CN-SH:516780", symbol: "516780", name: "稀土ETF", market: "CN-SH", currency: "CNY" };
    const bonus = fixtureEvent({
      id: "intraday-bonus",
      market: "CN-SH",
      symbol: "516780",
      date: "2026-05-22",
      kind: "corporate-action",
      quantity: "10000",
      amount: "0",
      currency: "CNY",
      description: "红股入账",
    });
    const buy = fill("buy", "2026-05-20T02:00:00Z", "10000", "2.5", "10", { instrument });
    const sale = fill("sell", "2026-05-22T03:00:00Z", "20000", "2", "20", { instrument });
    buy.source.positionEvents = [bonus];
    sale.source.positionEvents = [bonus];

    expect(replayPositionAtPrice({ executions: [buy, sale], markPrice: "2", cursor: "2026-05-21T23:59:59.999Z" })).toMatchObject({
      quantity: "10000",
      averageCost: "2.5",
    });
    expect(replayPositionAtPrice({ executions: [buy, sale], markPrice: "2", cursor: "2026-05-22T04:00:00Z" })).toMatchObject({
      quantityKnown: false,
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["ambiguous-event-order"]) },
    });
  });

  it("keeps a month-only bonus uncertain throughout that month without tainting a future month", () => {
    const instrument = { id: "CN-SH:516780", symbol: "516780", name: "稀土ETF", market: "CN-SH", currency: "CNY" };
    const monthlyBonus = fixtureEvent({
      id: "monthly-bonus",
      market: "CN-SH",
      symbol: "516780",
      date: "2026-05",
      kind: "corporate-action",
      quantity: "10000",
      amount: "0",
      currency: "CNY",
      description: "红股入账",
    });
    const buy = fill("buy", "2026-05-20T02:00:00Z", "10000", "2.5", "10", { instrument });
    const sale = fill("sell", "2026-05-22T03:00:00Z", "20000", "2", "20", { instrument });
    buy.source.positionEvents = [monthlyBonus];
    sale.source.positionEvents = [monthlyBonus];

    expect(replayPositionAtPrice({ executions: [buy, sale], markPrice: "2", cursor: "2026-05-22T04:00:00Z" })).toMatchObject({
      quantityKnown: false,
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["ambiguous-event-order"]) },
    });

    const futureBonus = { ...monthlyBonus, id: "future-month-bonus", date: "2026-06" };
    const futureOnlyBuy = fill("buy", "2026-05-20T02:00:00Z", "10000", "2.5", "10", { instrument });
    futureOnlyBuy.source.positionEvents = [futureBonus];
    expect(replayPositionAtPrice({ executions: [futureOnlyBuy], markPrice: "2", cursor: "2026-05-22T04:00:00Z" })).toMatchObject({
      quantity: "10000",
      averageCost: "2.5",
    });
    expect(replayPositionAtPrice({ executions: [futureOnlyBuy], markPrice: "2", cursor: "2026-05-22T04:00:00Z" }).accuracy).toBeUndefined();
  });

  it("keeps same-day transfer quantity unknown intraday and reconciles it at day end", () => {
    const sale = fill("sell", "2025-01-03T14:30:00Z", "100", "10", "0");
    sale.source.positionEvents = [{ id: "in", accountId: "fixture-account", market: "US", symbol: "TEST", date: "2025-01-03", kind: "transfer-in", quantity: "100", description: "transfer", source: [] }];
    const during = replayPositionAtPrice({ executions: [sale], markPrice: "11", cursor: "2025-01-03T15:00:00Z" });
    expect(during).toMatchObject({ quantityKnown: false, quantity: "0", accuracy: { reasons: expect.arrayContaining(["ambiguous-event-order"]) } });
    const after = replayPositionAtPrice({ executions: [sale], markPrice: "11", cursor: "2025-01-04T00:00:00Z" });
    expect(after.quantity).toBe("0");
    expect(after.quantityKnown).toBeUndefined();
  });
  it("does not certify a monthly first sale with no initial inventory or short-opening evidence", () => {
    const sale = fill("sell", "2025-01-03T14:30:00Z", "2", "10", "0");
    sale.source.templateId = "monthly";
    expect(replayPositionAtPrice({ executions: [sale], markPrice: "9" }).accuracy?.reasons).toContain("ambiguous-opening");
    sale.source.positionEffect = "open-short";
    expect(replayPositionAtPrice({ executions: [sale], markPrice: "9" }).accuracy).toBeUndefined();
  });
  it("marks unknown fees unavailable even when quantity and entry price are known", () => {
    const buy = fill("buy", "2025-01-03T14:30:00Z", "2", "10", "0");
    buy.source.feeStatus = "unknown";
    expect(replayPositionAtPrice({ executions: [buy], markPrice: "11" })).toMatchObject({ accuracy: { pnl: "unavailable", reasons: ["unknown-fees"] }, netPnl: "0" });
  });
  it("blocks mixed quote and settlement currencies from producing PnL", () => {
    const buy = fill("buy", "2025-01-03T14:30:00Z", "2", "10", "1", {
      instrument: fixtureInstrument,
    });
    buy.source.settlement = {
      currency: "CNY",
      quantity: "2",
      grossAmount: "20",
      netAmount: "-21",
      fees: { commission: "1" },
    };

    expect(replayPositionAtPrice({ executions: [buy], markPrice: "11" })).toMatchObject({
      accuracy: {
        pnl: "unavailable",
        reasons: expect.arrayContaining(["settlement-currency-mismatch"]),
      },
      quantity: "2",
      realizedPnl: "0",
      unrealizedPnl: "0",
      netPnl: "0",
      fees: "1",
    });
  });
  it("uses initial inventory and returns unavailable accuracy rather than false zero-cost profit", () => {
    const sale = fill("sell", "2025-01-03T14:30:00Z", "40", "12", "1");
    sale.source.openingPosition = { accountId: "fixture-account", market: "US", symbol: "TEST", phase: "opening", date: "2025-01-01", quantity: "100", source: [] };
    expect(replayPositionAtPrice({ executions: [sale], markPrice: "11" })).toMatchObject({ quantity: "60", costKnown: false, accuracy: { pnl: "unavailable", reasons: expect.arrayContaining(["unknown-cost"]) }, realizedPnl: "0", netPnl: "0" });
  });

  it("keeps a stock-only IPO allotment cost unknown without a cash trail", () => {
    const sale = fill("sell", "2025-06-24T05:20:15.000Z", "500", "24", "0");
    sale.source.positionEvents = [{
      id: "ipo-allotment",
      accountId: "fixture-account",
      market: "US",
      symbol: "TEST",
      date: "2025-06-19",
      kind: "ipo",
      quantity: "500",
      amount: "11265",
      displayTimePolicy: "session-open",
      description: "IPO allotment",
      source: [],
    }];

    expect(replayPositionAtPrice({ executions: [sale], markPrice: "24" })).toMatchObject({
      quantity: "0",
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["position-event", "initial-position", "unknown-cost"]) },
      realizedPnl: "0",
      netPnl: "0",
      grossCapitalDeployed: "0",
    });
  });

  it("uses only cursor-visible IPO cash evidence and separates cash cost from fees", () => {
    const events = [
      fixtureEvent({ id: "ipo-application", date: "2025-06-18", kind: "ipo", amount: "-68271.65", description: "2025/06/18 減少 港股IPO公開發售 HKD -68,271.65 Dr. - IPO Application Amount - #02050" }),
      fixtureEvent({ id: "ipo-fee", date: "2025-06-18", kind: "fee", amount: "-100", description: "IPO Application Handling Fee - #02050" }),
      fixtureEvent({ id: "ipo-refund", date: "2025-06-19", kind: "ipo", amount: "56893.04", description: "2025/06/19 增加 港股IPO公開發售 HKD 56,893.04 Cr. - IPO Refund - #02050" }),
      fixtureEvent({ id: "ipo-allotment", date: "2025-06-19", kind: "ipo", quantity: "500", amount: "11265", displayTimePolicy: "session-open", description: "IPO allotment - #02050" }),
    ];
    const sale = fill("sell", "2025-06-24T05:20:15.000Z", "500", "24", "3", {
      instrument: fixtureInstrument,
    });
    const evidence = [{ accountId: sale.accountId, month: "2025-06", events, positions: [] }];

    const beforeRefund = replayPositionAtPrice({
      executions: [sale],
      evidence,
      cursor: "2025-06-19T12:00:00.000Z",
      markPrice: "24",
    });
    expect(beforeRefund).toMatchObject({ quantity: "500", costKnown: false, accuracy: { reasons: expect.arrayContaining(["position-event", "initial-position", "unknown-cost"]) } });

    expect(replayPositionAtPrice({ executions: [sale], evidence, markPrice: "24" })).toMatchObject({
      quantity: "0",
      averageCost: "0",
      realizedPnl: "621.39",
      netPnl: "518.39",
      fees: "103",
      grossCapitalDeployed: "11378.61",
    });
  });
  it("does not let conflicting live currencies certify IPO cost by input order", () => {
    const allocation: StatementEvent = {
      documentId: "fixture-document",
      id: "currency-conflict-allocation",
      accountId: "fixture-account",
      market: "HK",
      symbol: "02050",
      date: "2025-06-19",
      kind: "ipo",
      quantity: "50",
      amount: "1000",
      displayTimePolicy: "session-open",
      description: "IPO allotment - #02050",
      source: [],
    };
    const events = [
      fixtureEvent({ id: "currency-conflict-application", date: "2025-06-18", kind: "ipo", amount: "-1500", description: "IPO Application Amount - #02050" }),
      fixtureEvent({ id: "currency-conflict-refund", date: "2025-06-19", kind: "ipo", amount: "500", description: "IPO Refund Amount - #02050" }),
      fixtureEvent({ id: "currency-conflict-fee", date: "2025-06-18", kind: "fee", amount: "-10", currency: "USD", description: "IPO Application Handling Fee - #02050" }),
      allocation,
    ];
    const hkdSale = fill("sell", "2025-06-24T05:20:15.000Z", "50", "24", "0", { instrument: fixtureInstrument });
    const usdSale = fill("sell", "2025-06-25T05:20:12.000Z", "50", "24", "0", {
      instrument: { ...fixtureInstrument, id: "HK:fixture-02050-usd", currency: "USD" },
    });
    const evidence = [{ accountId: "fixture-account", month: "2025-06", events, positions: [] }];
    const replay = (executions: TradeExecution[]) => replayPositionAtPrice({ executions, evidence, markPrice: "24" });

    expect(replay([hkdSale, usdSale])).toMatchObject({ costKnown: false, realizedPnl: "0", netPnl: "0", accuracy: { reasons: expect.arrayContaining(["unknown-cost"]) } });
    expect(replay([usdSale, hkdSale])).toMatchObject({ costKnown: false, realizedPnl: "0", netPnl: "0", accuracy: { reasons: expect.arrayContaining(["unknown-cost"]) } });
  });

  it("does not add an IPO evidence row twice when the allotment is also a buy fill", () => {
    const buy = fill("buy", "2025-06-10T01:00:00.000Z", "100", "10", "0");
    const sale = fill("sell", "2025-06-12T01:00:00.000Z", "100", "12", "0");
    const allotment = {
      id: "ipo-allotment",
      accountId: "fixture-account",
      market: "US" as const,
      symbol: "TEST",
      date: "2025-06",
      kind: "ipo" as const,
      quantity: "100",
      amount: "1000",
      displayTimePolicy: "session-open" as const,
      description: "IPO allotment repeated in the asset table",
      source: [],
    };
    buy.source.grossAmount = "1000";
    buy.source.positionEvents = [allotment];
    sale.source.positionEvents = [allotment];

    expect(replayPositionAtPrice({ executions: [buy, sale], markPrice: "12" })).toMatchObject({
      quantity: "0",
      averageCost: "0",
      realizedPnl: "200",
      netPnl: "200",
    });
  });

  it("does not mark an exact-date session-open IPO as ambiguously ordered", () => {
    const sale = fill("sell", "2025-06-19T12:00:00.000Z", "100", "12", "0");
    sale.source.positionEvents = [{
      id: "dated-ipo",
      accountId: "fixture-account",
      market: "US",
      symbol: "TEST",
      date: "2025-06-19",
      kind: "ipo",
      quantity: "100",
      amount: "1000",
      displayTimePolicy: "session-open",
      description: "IPO allotment",
      source: [],
    }];

    expect(replayPositionAtPrice({ executions: [sale], markPrice: "12" }).accuracy?.reasons).toEqual(expect.arrayContaining(["position-event", "initial-position", "unknown-cost"]));
  });

  it("keeps month-only session-open IPO evidence ambiguous", () => {
    const sale = fill("sell", "2025-06-19T12:00:00.000Z", "100", "12", "0");
    sale.source.statementMonth = "2025-06";
    sale.source.positionEvents = [{
      id: "month-only-ipo",
      accountId: "fixture-account",
      market: "US",
      symbol: "TEST",
      date: "2025-06",
      kind: "ipo",
      quantity: "100",
      amount: "1000",
      displayTimePolicy: "session-open",
      description: "IPO allotment",
      source: [],
    }];

    expect(replayPositionAtPrice({ executions: [sale], markPrice: "12" }).accuracy?.reasons).toEqual(expect.arrayContaining(["ambiguous-event-order"]));
  });

  it("does not let a future matching buy hide an IPO allocation from an earlier cursor", () => {
    const allocation = fixtureEvent({ id: "future-cursor-ipo", date: "2025-06-19", kind: "ipo", quantity: "500", amount: "11265", displayTimePolicy: "session-open", description: "IPO allotment - #02050" });
    const futureBuy = fill("buy", "2025-06-19T12:00:00.000Z", "500", "22.53", "0", {
      accountId: allocation.accountId,
      instrument: fixtureInstrument,
    });
    futureBuy.source.positionEffect = "open-long";
    futureBuy.source.displayTimePolicy = "execution-time";
    futureBuy.source.grossAmount = "11265";
    const beforeBuy = replayPositionAtPrice({
      executions: [futureBuy],
      evidence: [{ accountId: allocation.accountId, month: "2025-06", events: [allocation], positions: [] }],
      cursor: "2025-06-19T10:00:00.000Z",
      markPrice: "22.53",
    });

    expect(beforeBuy.quantity).toBe("500");
  });

  it("does not let a zero-allotment fixture row contaminate a later ordinary round", () => {
    const zeroAllotment = fixtureEvent({
      id: "zero-ipo",
      date: "2021-02",
      kind: "ipo",
      quantity: "0",
      amount: "0.00",
      description: "IPO allotment: 0 shares - #01024",
      market: "HK",
      symbol: "01024",
    });
    const buy = fill("buy", "2022-01-03T01:00:00Z", "100", "10", "0", {
      accountId: zeroAllotment.accountId,
      instrument: { id: "HK:fixture-01024", symbol: "01024", name: "Fixture ordinary", market: "HK", currency: "HKD" },
    });
    const sell = fill("sell", "2022-01-04T01:00:00Z", "100", "12", "0", {
      accountId: zeroAllotment.accountId,
      instrument: { id: "HK:fixture-01024", symbol: "01024", name: "Fixture ordinary", market: "HK", currency: "HKD" },
    });

    expect(replayPositionAtPrice({ executions: [buy, sell], evidence: [{ accountId: zeroAllotment.accountId, month: "2021-02", events: [zeroAllotment], positions: [] }], markPrice: "12" })).toMatchObject({
      quantity: "0",
      realizedPnl: "200",
      netPnl: "200",
    });
  });

  it("does not turn a negative IPO quantity into a positive inventory lot", () => {
    const negativeAllotment: StatementEvent = {
      id: "negative-ipo",
      accountId: "fixture-account",
      market: "US",
      symbol: "TEST",
      date: "2025-06-19",
      kind: "ipo",
      quantity: "-100",
      amount: "0",
      currency: "USD",
      description: "IPO allotment cancelled",
      source: [],
    };
    const buy = fill("buy", "2025-06-20T01:00:00Z", "100", "10", "0");
    const sell = fill("sell", "2025-06-21T01:00:00Z", "100", "12", "0");

    expect(replayPositionAtPrice({ executions: [buy, sell], evidence: [{ accountId: "fixture-account", month: "2025-06", events: [negativeAllotment], positions: [] }], markPrice: "12" })).toMatchObject({
      quantity: "0",
      costKnown: false,
      accuracy: { reasons: expect.arrayContaining(["position-event"]) },
    });
  });

  it("deduplicates source transfers and reconciles later opening snapshots", () => {
    const first = fill("sell", "2025-01-03T14:30:00Z", "1", "12", "0");
    const second = fill("sell", "2025-02-03T14:30:00Z", "1", "12", "0");
    first.source.positionEvents = [{ id: "transfer", accountId: "fixture-account", market: "US", symbol: "TEST", kind: "transfer-in", date: "2025-01-02", quantity: "2", description: "transfer", source: [] }];
    second.source.positionEvents = first.source.positionEvents;
    second.source.openingPosition = { accountId: "fixture-account", market: "US", symbol: "TEST", phase: "opening", date: "2025-02-01", quantity: "1", source: [] };
    expect(replayPositionAtPrice({ executions: [first, second], markPrice: "11" })).toMatchObject({ quantity: "0", costKnown: false });
    second.source.openingPosition.quantity = "3";
    expect(replayPositionAtPrice({ executions: [first, second], markPrice: "11" })).toMatchObject({ quantity: "2", costKnown: false, accuracy: { reasons: expect.arrayContaining(["position-gap"]) } });
  });

  it("flags date-only same-day transfers and excludes another account's evidence", () => {
    const sale = fill("sell", "2025-01-03T14:30:00Z", "2", "12", "0");
    sale.source.positionEvents = [{ id: "transfer", accountId: "fixture-account", market: "US", symbol: "TEST", kind: "transfer-in", date: "2025-01-03", quantity: "2", description: "transfer", source: [] }];
    expect(replayPositionAtPrice({ executions: [sale], markPrice: "11" }).accuracy?.reasons).toContain("ambiguous-event-order");
    sale.source.positionEvents[0].accountId = "other";
    expect(replayPositionAtPrice({ executions: [sale], markPrice: "11" })).toMatchObject({ quantity: "-2", averageCost: "12" });
    expect(replayPositionAtPrice({ executions: [sale], markPrice: "11" }).accuracy).toBeUndefined();
  });
  it("reports a missing month as a warning when the inventory snapshot matches", () => {
    const buy = fill("buy", "2025-01-03T14:30:00Z", "2", "10", "0");
    const sale = fill("sell", "2025-03-03T14:30:00Z", "2", "12", "0");
    buy.source.statementMonth = "2025-01";
    sale.source.openingPosition = { accountId: "fixture-account", market: "US", symbol: "TEST", phase: "opening", date: "2025-03-01", quantity: "2", source: [] };
    expect(replayPositionAtPrice({ executions: [buy, sale], markPrice: "11" })).toMatchObject({
      quantity: "0",
      warnings: [{ code: "statement-coverage-gap", from: "2025-02", to: "2025-02" }],
    });
    expect(replayPositionAtPrice({ executions: [buy, sale], markPrice: "11" }).accuracy).toBeUndefined();
  });
  it("does not let a same-account US snapshot cover a missing HK month", () => {
    const buy = fill("buy", "2024-12-03T14:30:00Z", "2", "10", "0", { instrument: fixtureInstrument });
    buy.source.statementMonth = "2024-12";
    const hkOpening: StatementPosition = {
      documentId: "fixture-document",
      accountId: "fixture-account",
      market: "HK",
      symbol: "02050",
      phase: "opening",
      date: "2025-02-01",
      quantity: "2",
      source: [{ page: 2, row: 1, role: "position" }],
    };
    const usJanuary: StatementPosition = {
      documentId: "fixture-document",
      accountId: "fixture-account",
      market: "US",
      symbol: "FIXTURE-US",
      phase: "closing",
      date: "2025-01-31",
      quantity: "1",
      source: [{ page: 1, row: 1, role: "position" }],
    };

    expect(replayPositionAtPrice({
      executions: [buy],
      evidence: [
        { accountId: "fixture-account", month: "2025-01", events: [], positions: [usJanuary] },
        { accountId: "fixture-account", month: "2025-02", events: [], positions: [hkOpening] },
      ],
      markPrice: "10",
    })).toMatchObject({
      quantity: "2",
      warnings: [{ code: "statement-coverage-gap", from: "2025-01", to: "2025-01" }],
    });
  });
  it("does not treat an unknown-market event without a trade document as coverage", () => {
    const buy = fill("buy", "2024-12-03T14:30:00Z", "2", "10", "0", { instrument: fixtureInstrument });
    buy.source.statementMonth = "2024-12";
    const hkOpening: StatementPosition = {
      documentId: "fixture-document",
      accountId: "fixture-account",
      market: "HK",
      symbol: "02050",
      phase: "opening",
      date: "2025-02-01",
      quantity: "2",
      source: [{ page: 2, row: 1, role: "position" }],
    };
    const unknownMarketEvent: StatementEvent = {
      documentId: "fixture-document",
      id: "unknown-market-january",
      accountId: "fixture-account",
      date: "2025-01",
      kind: "other",
      amount: "0",
      description: "Monthly statement row with no trusted market",
      source: [{ page: 1, row: 1, role: "other" }],
    };

    expect(replayPositionAtPrice({
      executions: [buy],
      evidence: [
        { accountId: "fixture-account", month: "2025-01", events: [unknownMarketEvent], positions: [] },
        { accountId: "fixture-account", month: "2025-02", events: [], positions: [hkOpening] },
      ],
      markPrice: "10",
    })).toMatchObject({
      quantity: "2",
      warnings: [{ code: "statement-coverage-gap", from: "2025-01", to: "2025-01" }],
    });
  });
  it("calculates a partially closed long position including fees and cumulative opening exposure", () => {
    expect(
      replayPositionAtPrice({
        executions: [
          fill("buy", "2025-01-02T14:30:00Z", "100", "10", "2"),
          fill("sell", "2025-01-03T14:30:00Z", "40", "12", "1"),
        ],
        markPrice: "11",
      }),
    ).toEqual({
      quantity: "60",
      averageCost: "10",
      realizedPnl: "80",
      unrealizedPnl: "60",
      netPnl: "137",
      fees: "3",
      grossCapitalDeployed: "1000",
      returnPercent: "13.7",
    });
  });

  it("calculates a partially covered short position", () => {
    expect(
      replayPositionAtPrice({
        executions: [
          fill("sell", "2025-01-02T14:30:00Z", "100", "10", "2"),
          fill("buy", "2025-01-03T14:30:00Z", "40", "8", "1"),
        ],
        markPrice: "9",
      }),
    ).toMatchObject({
      quantity: "-60",
      averageCost: "10",
      realizedPnl: "80",
      unrealizedPnl: "60",
      netPnl: "137",
      fees: "3",
      grossCapitalDeployed: "1000",
      returnPercent: "13.7",
    });
  });

  it("counts only the excess reversing fill as new capital deployment", () => {
    expect(
      replayPositionAtPrice({
        executions: [
          fill("buy", "2025-01-02T14:30:00Z", "100", "10", "1"),
          fill("sell", "2025-01-03T14:30:00Z", "150", "12", "2"),
        ],
        markPrice: "11",
      }),
    ).toMatchObject({
      quantity: "-50",
      averageCost: "12",
      realizedPnl: "200",
      unrealizedPnl: "50",
      netPnl: "247",
      fees: "3",
      grossCapitalDeployed: "1600",
      returnPercent: "15.4375",
    });
  });
});

it("uses an explicit inventory identity for evidence-only replay without admitting other accounts or instruments", () => {
  const positions: StatementPosition[] = [
    { accountId: "evidence-account", market: "US", symbol: "TEST", phase: "opening", date: "2026-09-17", quantity: "5", source: [] },
    { accountId: "other-account", market: "US", symbol: "TEST", phase: "opening", date: "2026-09-17", quantity: "90", source: [] },
    { accountId: "evidence-account", market: "US", symbol: "OTHER", phase: "opening", date: "2026-09-17", quantity: "80", source: [] },
  ];
  expect(replayPositionAtPrice({ executions: [], inventoryIdentity: { accountId: "evidence-account", symbol: "TEST", market: "US" }, evidence: [{ positions, events: [] }], cursor: "2026-09-17", markPrice: "12" })).toMatchObject({ quantity: "5", costKnown: false });
  expect(replayPositionAtPrice({ executions: [], evidence: [{ positions, events: [] }], cursor: "2026-09-17", markPrice: "12" }).quantity).toBe("0");
});

it("scopes evidence-only inventory events and ignores identity overrides when real executions exist", () => {
  const event = fixtureEvent({ id: "received", accountId: "evidence-account", symbol: "TEST", market: "US", date: "2026-09-17", kind: "transfer-in", quantity: "5", description: "received" });
  const events = [event, { ...event, id: "other-account", accountId: "other-account", quantity: "90" }, { ...event, id: "other-instrument", symbol: "OTHER", quantity: "80" }];
  expect(replayPositionAtPrice({ executions: [], inventoryIdentity: { accountId: "evidence-account", symbol: "TEST", market: "US" }, evidence: [{ positions: [], events }], cursor: "2026-09-17", markPrice: "12" })).toMatchObject({ quantity: "5", costKnown: false });
  const execution = fill("buy", "2026-09-17", "2", "10", "0");
  expect(replayPositionAtPrice({ executions: [execution], inventoryIdentity: { accountId: "evidence-account", symbol: "TEST", market: "US" }, evidence: [{ positions: [], events }], cursor: "2026-09-17", markPrice: "12" }).quantity).toBe("2");
});

it('certifies ordinary-long gross independently of unknown fees and rounded cost', () => {
 const executions=[fill('buy','2025-01-01T15:00:00Z','100','10','1'),fill('sell','2025-01-02T15:00:00Z','40','12','0.4')];
 executions.forEach(e=>{e.source.tradeNature='live';});
 executions[0].source.feeStatus='unknown';
 let gross: unknown;
 replayPositionAtPrice({executions,markPrice:'0',certifyOrdinaryLongGross:true,nativeFacts:f=>{gross=f.grossContributions;}});
 expect(gross).toEqual({[executions[1].id]:{currency:'USD',amount:'80',reasons:[]}});
});
it('does not certify precision lost inside gross subtraction or expose opt-in facts to old calls',()=>{
 const es=[fill('buy','2025-01-01T15:00:00Z','1','1000000000000000000000000000000000000000000000001','0'),fill('sell','2025-01-02T15:00:00Z','1','1000000000000000000000000000000000000000000000002','0')];es.forEach(e=>{e.source.tradeNature='live';});
 let amount:unknown;
 replayPositionAtPrice({executions:es,markPrice:'0',certifyOrdinaryLongGross:true,nativeFacts:f=>{amount=f.grossContributions?.[es[1].id].amount;}});expect(amount).toBeNull();
 replayPositionAtPrice({executions:es,markPrice:'0',nativeFacts:f=>{expect(f.grossContributions).toBeUndefined();}});
});

it("neutralizes a proved IPO cancellation without inventing a realized close", () => {
  const allocation = fixtureEvent({ id: "allot", date: "2020-11-04", kind: "ipo", quantity: "50", description: "IPO allotment" });
  const reversal: StatementEvent = { ...allocation, id: "reverse", kind: "corporate-action", ipoAction: "ipo-cancellation", quantity: "-50", reversesEventId: "allot", description: "Cancel Listing" };
  const input = { executions: [], inventoryIdentity: { accountId: allocation.accountId, symbol: allocation.symbol!, market: allocation.market! }, evidence: [{ positions: [], events: [allocation, reversal] }], cursor: "2020-11-30", markPrice: "10" };
  expect(replayPositionAtPrice(input)).toMatchObject({ quantity: "0", realizedPnl: "0" });
  expect(replayPositionAtPrice(input).accuracy).toBeUndefined();
  // Unrelated malformed evidence must not throw while searching for pairs.
  expect(() => replayPositionAtPrice({ ...input, evidence: [{ positions: [], events: [allocation, { ...reversal, quantity: "invalid" }] }] })).not.toThrow();
  const noDocument = replayPositionAtPrice({ ...input, evidence: [{ positions: [], events: [{ ...allocation, documentId: undefined }, { ...reversal, documentId: undefined }] }] });
  expect(noDocument.accuracy?.reasons).toContain("position-event");
  const unmatched = replayPositionAtPrice({ ...input, evidence: [{ positions: [], events: [allocation, { ...reversal, reversesEventId: "missing" }] }] });
  expect(unmatched.accuracy?.reasons).toContain("position-event");
});


it("revalues an owned exact ledger and preserves independent result containers", () => {
  const executions = [fill("buy", "2025-01-02T10:00:00Z", "1", "1", "0"), fill("buy", "2025-01-02T11:00:00Z", "2", "2", "0")];
  for (const e of executions) { Object.freeze(e.source); Object.freeze(e.instrument); Object.freeze(e); }
  Object.freeze(executions);
  const owner = { generation: {}, executions };
  const ids = executions.map(e => e.id);
  const slot = createOrdinaryPositionLedgerSlot();
  const input = { executions, visibleExecutionIds: ids, cursor: "2025-01-02T12:00:00Z", markPrice: "2" };
  const first = slot.read(input, owner);
  expect(first).toMatchObject({ quantity: "3", averageCost: "1.66666667", unrealizedPnl: "1" });
  expect(slot.read({ ...input, markPrice: "3" }, owner)).toMatchObject({ unrealizedPnl: "4" });
  expect(first).toEqual(replayPositionAtPrice(input));
  const staleInput = { ...input, nativeFacts: undefined as Parameters<typeof replayPositionAtPrice>[0]["nativeFacts"] };
  slot.clear();
  slot.read(staleInput, owner);
  staleInput.nativeFacts = () => { throw new Error("stale callback"); };
  expect(slot.read({ ...input, markPrice: "3" }, owner)).toEqual(replayPositionAtPrice({ ...input, markPrice: "3" }));
  const short = fill("sell", "2025-01-02T10:00:00Z", "2", "10", "0");
  short.source.positionEffect = "open-short";
  expect(replayPositionAtPrice({ executions: [short], markPrice: "8" }).unrealizedPnl).toBe("4");
  expect(replayPositionAtPrice({ executions: [short], markPrice: "12" }).unrealizedPnl).toBe("-4");
});

it("recomputes on date-only ambiguity boundaries and output mutations", () => {
  const executions = [fill("buy", "2025-01-02T07:00:00Z", "1", "10", "0"), fill("buy", "2025-01-02T07:00:00Z", "1", "20", "0")];
  executions.forEach((e, i) => { e.id = `date-${i}`; e.source.timePrecision = "date-only"; Object.freeze(e.source); Object.freeze(e.instrument); Object.freeze(e); });
  Object.freeze(executions);
  const owner = { generation: {}, executions };
  const slot = createOrdinaryPositionLedgerSlot();
  const input = { executions, visibleExecutionIds: executions.map(e => e.id), cursor: "2025-01-02T10:00:00Z", markPrice: "20" };
  expect(slot.read(input, owner).unrealizedPnl).toBe("10");
  expect(slot.read({ ...input, cursor: "2025-01-02T11:00:00Z", markPrice: "21" }, owner).unrealizedPnl).toBe("12");
  const after = { ...input, cursor: "2025-01-02T23:59:59.999Z" };
  const value = slot.read(after, owner);
  expect(value).toEqual(replayPositionAtPrice(after));
  expect(value.accuracy?.reasons).toContain("ambiguous-execution-order");
  value.accuracy?.reasons.push("corrupted");
  expect(slot.read(after, owner).accuracy?.reasons).not.toContain("corrupted");
  expect(slot.read(input, owner)).toEqual(replayPositionAtPrice(input));
});

it("falls back on replacement, selection, mutable inputs and external evidence", () => {
  const execution = fill("buy", "2025-01-02T10:00:00Z", "1", "10", "0");
  Object.freeze(execution.source); Object.freeze(execution.instrument); Object.freeze(execution);
  const executions = Object.freeze([execution]) as unknown as TradeExecution[];
  const owner = { generation: {}, executions };
  const slot = createOrdinaryPositionLedgerSlot();
  const input = { executions, markPrice: "20", cursor: "2025-01-02T12:00:00Z", visibleExecutionIds: [execution.id] };
  expect(slot.read(input, owner)).toEqual(replayPositionAtPrice(input));
  const unselected = { ...input, visibleExecutionIds: [] };
  expect(slot.read(unselected, owner)).toEqual(replayPositionAtPrice(unselected));
  const replacement = { ...input, executions: [{ ...execution, price: "15" }] };
  expect(slot.read(replacement, owner)).toEqual(replayPositionAtPrice(replacement));
  const mutable = [{ ...execution, source: { ...execution.source }, price: "12" }];
  const mutableOwner = { generation: {}, executions: mutable };
  const mutableInput = { ...input, executions: mutable };
  expect(slot.read(mutableInput, mutableOwner)).toEqual(replayPositionAtPrice(mutableInput));
  mutable[0].price = "18";
  expect(slot.read(mutableInput, mutableOwner)).toEqual(replayPositionAtPrice(mutableInput));
  const evidence = { ...input, evidence: [] };
  expect(slot.read(evidence, owner)).toEqual(replayPositionAtPrice(evidence));
  slot.clear();
  expect(slot.read(input, owner)).toEqual(replayPositionAtPrice(input));
});

it("matches the fresh ledger for owned ordinary fills, selected duplicates, and cross-zero replay", () => {
  const rows = [fill("buy", "2025-01-01T10:00:00Z", "3", "10.25", "1"), fill("sell", "2025-01-02T10:00:00Z", "5", "12", "2"), fill("buy", "2025-01-03T10:00:00Z", "4", "8", "0")];
  rows[1].id = rows[0].id;
  rows.forEach(row => { Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row); });
  Object.freeze(rows);
  const owner = { generation: {}, executions: rows }, slot = createOrdinaryPositionLedgerSlot();
  for (const ids of [[rows[0].id], rows.map(row => row.id), []]) {
    const input = { executions: rows, visibleExecutionIds: ids, cursor: "2025-01-04T12:00:00Z", markPrice: "11" };
    expect(slot.read(input, owner)).toEqual(replayPositionAtPrice(input));
    expect(slot.read({ ...input, markPrice: "9" }, owner)).toEqual(replayPositionAtPrice({ ...input, markPrice: "9" }));
  }
});

it("preserves fresh errors and accessors outside the owned ordinary numeric domain", () => {
  const invalid = fill("buy", "2025-01-01T10:00:00Z", "1", "10", "bad-fee");
  Object.freeze(invalid.source); Object.freeze(invalid.instrument); Object.freeze(invalid);
  const executions = Object.freeze([invalid]) as unknown as TradeExecution[];
  const input = { executions, visibleExecutionIds: [invalid.id], cursor: "2025-01-02T00:00:00Z", markPrice: "10" };
  let expected: unknown;
  try { replayPositionAtPrice(input); } catch (error) { expected = error; }
  expect(expected).toBeInstanceOf(Error);
  expect(() => createOrdinaryPositionLedgerSlot().read(input, { generation: {}, executions })).toThrow((expected as Error).message);
  let reads = 0;
  const mutable = fill("buy", "2025-01-01T10:00:00Z", "1", "10", "0");
  Object.defineProperty(mutable, "fee", { enumerable: true, get() { reads++; return "1"; } });
  Object.freeze(mutable.source); Object.freeze(mutable.instrument); Object.freeze(mutable);
  const getterRows = Object.freeze([mutable]) as unknown as TradeExecution[];
  const getterInput = { ...input, executions: getterRows, visibleExecutionIds: [mutable.id] };
  const expectedSnapshot = replayPositionAtPrice(getterInput);
  expect(createOrdinaryPositionLedgerSlot().read(getterInput, { generation: {}, executions: getterRows })).toEqual(expectedSnapshot);
  expect(reads).toBeGreaterThan(0);
});

it("retains the fresh result with non-default Decimal settings and out-of-domain fees", () => {
  const row = fill("buy", "2025-01-01T10:00:00Z", "3", "10.25", "-1");
  Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row);
  const executions = Object.freeze([row]) as unknown as TradeExecution[];
  const input = { executions, visibleExecutionIds: [row.id], cursor: "2025-01-02T00:00:00Z", markPrice: "11" };
  const slot = createOrdinaryPositionLedgerSlot(), owner = { generation: {}, executions };
  const rounding = Decimal.rounding;
  try {
    Decimal.set({ rounding: Decimal.ROUND_DOWN });
    expect(slot.read(input, owner)).toEqual(replayPositionAtPrice(input));
  } finally {
    Decimal.set({ rounding });
  }
});

it("uses the original fee allocation under a non-default Decimal formatting configuration", () => {
  const rows = [fill("buy", "2025-01-01T10:00:00Z", "3", "10", "1"), fill("sell", "2025-01-02T10:00:00Z", "1", "12", "1")];
  rows.forEach(row => { Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row); });
  Object.freeze(rows);
  const input = { executions: rows, visibleExecutionIds: rows.map(row => row.id), cursor: "2025-01-03T00:00:00Z", markPrice: "11" };
  const toExpNeg = Decimal.toExpNeg;
  const format = vi.spyOn(Decimal.prototype, "toFixed");
  try {
    Decimal.set({ toExpNeg: -8 });
    const expected = replayPositionAtPrice(input);
    const freshCalls = format.mock.calls.length;
    format.mockClear();
    expect(createOrdinaryPositionLedgerSlot().read(input, { generation: {}, executions: rows })).toEqual(expected);
    expect(format.mock.calls.length).toBe(freshCalls);
  } finally {
    format.mockRestore();
    Decimal.set({ toExpNeg });
  }
});

it("restores full fee facts for a cache hit with a changing nativeFacts getter", () => {
  const rows = [fill("buy", "2025-01-01T10:00:00Z", "3", "10", "1"), fill("sell", "2025-01-02T10:00:00Z", "1", "12", "1")];
  rows.forEach(row => { Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row); });
  Object.freeze(rows);
  const input = { executions: rows, visibleExecutionIds: rows.map(row => row.id), cursor: "2025-01-03T00:00:00Z", markPrice: "11" };
  const owner = { generation: {}, executions: rows };
  const run = (forceFull: boolean) => {
    const slot = createOrdinaryPositionLedgerSlot();
    // An unused accessor disqualifies fee omission on the first fold.
    const initial = forceFull ? Object.defineProperty({ ...input }, "unused", { get: () => undefined }) : { ...input };
    slot.read(initial, owner);
    let reads = 0;
    let facts: unknown;
    const capture = (value: unknown) => { facts = value; };
    const next = Object.defineProperty({ ...input }, "nativeFacts", {
      get() { reads++; return reads === 1 ? undefined : capture; },
    });
    const snapshot = slot.read(next, owner);
    return { snapshot, facts, reads };
  };
  const original = run(true);
  expect(original.facts).toBeDefined();
  expect(run(false)).toEqual(original);
});

it("restores full fee facts for inherited getters and selection side effects", () => {
  const rows = [fill("buy", "2025-01-01T10:00:00Z", "3", "10", "1"), fill("sell", "2025-01-02T10:00:00Z", "1", "12", "1")];
  rows.forEach(row => { Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row); });
  Object.freeze(rows);
  const input = { executions: rows, visibleExecutionIds: rows.map(row => row.id), cursor: "2025-01-03T00:00:00Z", markPrice: "11" };
  const owner = { generation: {}, executions: rows };
  const run = (forceFull: boolean, variant: "inherited" | "selection") => {
    const slot = createOrdinaryPositionLedgerSlot();
    const initial = forceFull ? Object.defineProperty({ ...input }, "unused", { get: () => undefined }) : { ...input };
    slot.read(initial, owner);
    let reads = 0;
    let facts: unknown;
    const capture = (value: unknown) => { facts = value; };
    const next = { ...input, visibleExecutionIds: [...input.visibleExecutionIds] };
    if (variant === "inherited") {
      Object.setPrototypeOf(next, { get nativeFacts() { reads++; return reads === 1 ? undefined : capture; } });
    } else {
      const first = next.visibleExecutionIds[0];
      Object.defineProperty(next.visibleExecutionIds, "0", { get() { reads++; Object.assign(next, { nativeFacts: capture }); return first; } });
    }
    const snapshot = slot.read(next, owner);
    return { snapshot, facts, reads };
  };
  for (const variant of ["inherited", "selection"] as const) {
    const original = run(true, variant);
    expect(original.facts).toBeDefined();
    expect(run(false, variant)).toEqual(original);
  }
});

it("does not inspect unused owner records on an empty slot read", () => {
  let accesses = 0;
  const unused = fill("buy", "2025-01-02T10:00:00Z", "1", "10", "0");
  Object.defineProperty(unused, "unused", { enumerable: true, get() { accesses++; return 1; } });
  Object.freeze(unused.source); Object.freeze(unused.instrument); Object.freeze(unused);
  const owner = { generation: {}, executions: Object.freeze([unused]) };
  const input = { executions: [], visibleExecutionIds: [], cursor: "2025-01-02T12:00:00Z", markPrice: "20" };
  expect(createOrdinaryPositionLedgerSlot().read(input, owner)).toEqual(replayPositionAtPrice(input));
  expect(accesses).toBe(0);
});

it("matches fresh folds across empty reads, owner changes and first fills", () => {
  const first = fill("buy", "2025-01-02T10:00:00Z", "2", "10", "1");
  const second = fill("buy", "2025-01-02T10:00:00Z", "3", "12", "2");
  for (const row of [first, second]) { Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row); }
  const owner1 = { generation: {}, executions: Object.freeze([first]) };
  const owner2 = { generation: {}, executions: Object.freeze([second]) };
  const slot = createOrdinaryPositionLedgerSlot();
  const empty = { executions: [] as TradeExecution[], visibleExecutionIds: [] as string[], cursor: "2025-01-02T12:00:00Z", markPrice: "20" };
  const filled = (row: TradeExecution) => ({ ...empty, executions: [row], visibleExecutionIds: [row.id] });
  expect(slot.readPrepared(empty, owner1).snapshot).toEqual(replayPositionAtPrice(empty));
  const a = slot.readPrepared(filled(first), owner1);
  expect(a.snapshot).toEqual(replayPositionAtPrice(filled(first)));
  expect(slot.readPrepared(empty, owner1).foldIdentity).toBeUndefined();
  expect(slot.readPrepared(empty, owner2).snapshot).toEqual(replayPositionAtPrice(empty));
  const b = slot.readPrepared(filled(second), owner2);
  expect(b.snapshot).toEqual(replayPositionAtPrice(filled(second)));
  expect(b.foldIdentity).not.toBe(a.foldIdentity);
  for (const input of [{ ...empty, markPrice: "invalid" }, { ...empty, evidence: [] }, { ...empty, nativeFacts: () => undefined }]) {
    let expected: unknown, actual: unknown;
    try { expected = replayPositionAtPrice(input); } catch (error) { expected = error; }
    try { actual = slot.read(input, owner2); } catch (error) { actual = error; }
    expect(actual).toEqual(expected);
  }
});

it("retains a prepared fold across an owned empty read but invalidates it for a new owner", () => {
  const row = fill("buy", "2025-01-02T10:00:00Z", "2", "10", "1");
  Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row);
  const executions = Object.freeze([row]);
  const owner = { generation: {}, executions };
  const input = { executions: [row], visibleExecutionIds: [row.id], cursor: "2025-01-02T12:00:00Z", markPrice: "20" };
  const empty = { ...input, executions: [], visibleExecutionIds: [] };
  const slot = createOrdinaryPositionLedgerSlot();
  const first = slot.readPrepared(input, owner);
  expect(first.foldIdentity).toBeDefined();
  expect(slot.readPrepared(empty, owner).snapshot).toEqual(replayPositionAtPrice(empty));
  const again = slot.readPrepared(input, owner);
  expect(again.snapshot).toEqual(replayPositionAtPrice(input));
  expect(again.foldIdentity).toBe(first.foldIdentity);
  slot.readPrepared(empty, { generation: {}, executions });
  const replaced = slot.readPrepared(input, { generation: {}, executions });
  expect(replaced.snapshot).toEqual(replayPositionAtPrice(input));
  expect(replaced.foldIdentity).not.toBe(first.foldIdentity);
});

it("rechecks fee eligibility for each changed subset and Decimal configuration", () => {
  const rows = [fill("buy", "2025-01-02T10:00:00Z", "2", "10", "1"), fill("buy", "2025-01-02T11:00:00Z", "1.5", "12", "0.25")];
  rows.forEach(row => { Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row); });
  const owner = { generation: {}, executions: Object.freeze(rows) };
  const slot = createOrdinaryPositionLedgerSlot();
  const input = (row: TradeExecution) => ({ executions: [row], visibleExecutionIds: [row.id], cursor: "2025-01-02T12:00:00Z", markPrice: "20" });
  for (const row of [rows[0], rows[1], rows[0]]) expect(slot.read(input(row), owner)).toEqual(replayPositionAtPrice(input(row)));
  const precision = Decimal.precision;
  try {
    Decimal.set({ precision: 12 });
    expect(slot.read(input(rows[0]), owner)).toEqual(replayPositionAtPrice(input(rows[0])));
  } finally { Decimal.set({ precision }); }
});

it("falls back when the empty guard cannot reflect on an input", () => {
  const input = { executions: [] as TradeExecution[], markPrice: "20" };
  const proxy = new Proxy(input, { getOwnPropertyDescriptor() { throw new Error("reflection blocked"); } });
  const owner = { generation: {}, executions: [] as TradeExecution[] };
  expect(createOrdinaryPositionLedgerSlot().read(proxy, owner)).toEqual(replayPositionAtPrice(proxy));
  expect(createOrdinaryPositionLedgerSlot().read(proxy)).toEqual(replayPositionAtPrice(proxy));
});

it("preserves accessor execution reads without reflecting on their returned arrays", () => {
  const row = fill("buy", "2025-01-02T10:00:00Z", "2", "10", "1");
  Object.freeze(row.source); Object.freeze(row.instrument); Object.freeze(row);
  const executions = Object.freeze([row]);
  let reads = 0;
  const sensitive = new Proxy([row], { getPrototypeOf() { throw new Error("unexpected reflection"); } });
  const input = { get executions() { reads++; return reads === 3 ? sensitive : [row]; }, visibleExecutionIds: [row.id], cursor: "2025-01-02T12:00:00Z", markPrice: "20" };
  const result = createOrdinaryPositionLedgerSlot().read(input, { generation: {}, executions });
  expect(reads).toBe(12);
  expect(result).toEqual(replayPositionAtPrice({ executions: [row], visibleExecutionIds: [row.id], cursor: input.cursor, markPrice: input.markPrice }));
});
