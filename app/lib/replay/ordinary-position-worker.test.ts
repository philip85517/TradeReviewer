import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import type { TradeExecution } from "../trades/types";
import { replayPositionAtPrice } from "./position-ledger";
import { createOrdinaryPositionWorker, ordinaryPredictionData, type WorkerReply, type WorkerRequest } from "./ordinary-position-worker";

const fill = (id: string, side: "buy" | "sell", quantity: string, price: string, fee: string): TradeExecution => ({
  id, source: { platform: "test", row: 1 }, accountId: "account", accountLabel: "Test",
  instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
  side, executedAt: side === "buy" ? "2025-01-01T10:00:00Z" : "2025-01-02T10:00:00Z", quantity, price, fee,
});
function freezeRows(rows: TradeExecution[]) {
  rows.forEach(row => { Object.freeze(row.instrument); Object.freeze(row.source); Object.freeze(row); });
  return Object.freeze(rows) as unknown as TradeExecution[];
}
class FakeWorker {
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  requests: WorkerRequest[] = [];
  terminated = false;
  postMessage(message: WorkerRequest) { this.requests.push(message); }
  terminate() { this.terminated = true; }
  reply(message: WorkerReply) { this.onmessage?.({ data: message } as MessageEvent<WorkerReply>); }
  complete(index: number, base: TradeExecution[]) {
    const request = this.requests[index];
    if (request.kind !== "fold") throw new Error("not a fold");
    const snapshot = replayPositionAtPrice({ executions: request.indexes.map(i => base[i]), visibleExecutionIds: request.ids, cursor: request.cursor, markPrice: request.mark });
    this.reply({ id: request.id, snapshot });
  }
}
const input = (rows: TradeExecution[]) => ({ executions: rows, visibleExecutionIds: rows.map(row => row.id), cursor: "2025-01-03T00:00:00Z", markPrice: "13" });

describe("ordinary position prediction", () => {
  it("only returns an exact ready candidate and preserves the independently checkable ledger", () => {
    const rows = freezeRows([fill("b", "buy", "2", "10", "1"), fill("s", "sell", "1", "12", "1")]);
    const owner = { generation: {}, executions: rows }, fake = new FakeWorker();
    const worker = createOrdinaryPositionWorker(owner, () => fake as unknown as Worker);
    const current = input(rows);
    worker.prepare(current);
    expect(worker.read(current, owner)).toBeUndefined();
    fake.complete(1, rows);
    expect(worker.read(current, owner)).toEqual(replayPositionAtPrice(current));
    expect(worker.read(current, owner)).toMatchObject({ quantity: "1", averageCost: "10", realizedPnl: "2", unrealizedPnl: "3", netPnl: "3", fees: "2", grossCapitalDeployed: "20", returnPercent: "15" });
    const rounding = Decimal.rounding;
    try { Decimal.set({ rounding: Decimal.ROUND_DOWN }); expect(worker.read(current, owner)).toBeUndefined(); } finally { Decimal.set({ rounding }); }
    expect(worker.read(current, owner)).toEqual(replayPositionAtPrice(current));
    expect(worker.read({ ...current, markPrice: "14" }, owner)).toBeUndefined();
    expect(worker.read({ ...current, executions: [...rows].reverse() }, owner)).toBeUndefined();
    expect(worker.read({ ...current, visibleExecutionIds: [...current.visibleExecutionIds].reverse() }, owner)).toBeUndefined();
    expect(worker.read({ ...current, cursor: "2025-01-04" }, owner)).toBeUndefined();
    expect(worker.read(current, { generation: {}, executions: rows })).toBeUndefined();
    worker.prepare({ ...current, executions: [{ ...rows[0] }, rows[1]] });
    expect(worker.read(current, owner)).toBeUndefined();
    expect(fake.requests).toHaveLength(2);
    worker.dispose();
    expect(fake.terminated).toBe(true);
    expect(worker.read(current, owner)).toBeUndefined();
  });
  it("drops stale responses, keeps only latest queued request, and handles errors", () => {
    const rows = freezeRows([fill("b", "buy", "2", "10", "1"), fill("b", "sell", "3", "12", "1")]);
    const owner = { generation: {}, executions: rows }, fake = new FakeWorker();
    const worker = createOrdinaryPositionWorker(owner, () => fake as unknown as Worker);
    const first = input(rows), latest = { ...first, markPrice: "9" };
    worker.prepare(first); worker.prepare({ ...first, markPrice: "10" }); worker.prepare(latest);
    fake.complete(1, rows);
    expect(worker.read(first, owner)).toBeUndefined();
    expect(fake.requests).toHaveLength(3);
    fake.complete(2, rows);
    expect(worker.read(latest, owner)).toEqual(replayPositionAtPrice(latest));
    worker.invalidate();
    expect(worker.read(latest, owner)).toBeUndefined();
    worker.prepare(first);
    fake.reply({ id: (fake.requests[3] as Extract<WorkerRequest, {kind: "fold"}>).id });
    expect(worker.read(first, owner)).toBeUndefined();
    fake.onmessageerror?.();
    expect(fake.terminated).toBe(true);
  });
  it("rejects accessors while preserving the worker path for attached evidence", () => {
    let reads = 0;
    const row = fill("x", "buy", "1", "10", "0");
    Object.defineProperty(row.source, "feeStatus", { get() { reads++; return "unknown"; } });
    const rows = freezeRows([row]);
    const worker = createOrdinaryPositionWorker({ generation: {}, executions: rows }, () => { throw new Error("must not create worker"); });
    expect(worker.eligible).toBe(false);
    expect(reads).toBe(0);
    expect(ordinaryPredictionData({ get candle() { reads++; return 1; } })).toBe(false);
    expect(reads).toBe(0);
    const evidence = fill("y", "buy", "1", "10", "0");
    evidence.source.openingPosition = { documentId: "d", accountId: "account", market: "US", symbol: "TEST", phase: "opening", date: "2025-01-01", quantity: "1", source: [] };
    Object.freeze(evidence.source.openingPosition.source); Object.freeze(evidence.source.openingPosition);
    const evidenceRows = freezeRows([evidence]), evidenceFake = new FakeWorker(), evidenceOwner = { generation: {}, executions: evidenceRows }, evidenceWorker = createOrdinaryPositionWorker(evidenceOwner, () => evidenceFake as unknown as Worker);
    expect(evidenceWorker.eligible).toBe(true);
    const evidenceInput = input(evidenceRows);
    evidenceWorker.prepare(evidenceInput);
    evidenceFake.complete(1, evidenceRows);
    expect(evidenceWorker.read(evidenceInput, evidenceOwner)).toEqual(replayPositionAtPrice(evidenceInput));
    evidenceWorker.dispose();
  });
  it("keeps opening, statement-position, and position-event evidence eligible at multiple cursors", () => {
    const row = fill("evidence", "buy", "2", "10", "0");
    row.source = {
      ...row.source,
      openingPosition: {
        documentId: "statement-2025-01",
        accountId: "account",
        market: "US",
        symbol: "TEST",
        phase: "opening",
        date: "2025-01-01",
        quantity: "5",
        source: [{ page: 1, row: 1, role: "opening" }],
      },
      statementPositions: [{
        documentId: "statement-2025-01",
        accountId: "account",
        market: "US",
        symbol: "TEST",
        phase: "closing",
        date: "2025-01-02",
        quantity: "6",
        source: [{ page: 1, row: 2, role: "closing" }],
      }],
      positionEvents: [{
        documentId: "statement-2025-01",
        id: "transfer-in-1",
        accountId: "account",
        market: "US",
        symbol: "TEST",
        date: "2025-01-02",
        kind: "transfer-in",
        quantity: "1",
        currency: "USD",
        description: "statement transfer",
        source: [{ page: 1, row: 3, role: "event" }],
      }],
    };
    const deepFreeze = (value: unknown, seen = new WeakSet<object>()): void => {
      if (!value || typeof value !== "object" || seen.has(value)) return;
      seen.add(value);
      Reflect.ownKeys(value).forEach(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor && "value" in descriptor) deepFreeze(descriptor.value, seen);
      });
      Object.freeze(value);
    };
    deepFreeze(row);
    const rows = Object.freeze([row]) as unknown as TradeExecution[];
    const owner = { generation: {}, executions: rows };
    const fake = new FakeWorker();
    const worker = createOrdinaryPositionWorker(owner, () => fake as unknown as Worker);
    expect(worker.eligible).toBe(true);

    for (const cursor of ["2025-01-01T00:00:00Z", "2025-01-02T00:00:00Z", "2025-01-04T00:00:00Z"]) {
      const current = { ...input(rows), cursor };
      worker.prepare(current);
      fake.complete(fake.requests.length - 1, rows);
      expect(worker.read(current, owner)).toEqual(replayPositionAtPrice(current));
    }
    worker.dispose();
  });
  it("preserves unknown-fee results", () => {
    const row = fill("b", "buy", "1", "10", "0");
    row.source.feeStatus = "unknown";
    const rows = freezeRows([row]), owner = { generation: {}, executions: rows }, fake = new FakeWorker();
    const worker = createOrdinaryPositionWorker(owner, () => fake as unknown as Worker);
    const current = input(rows);
    worker.prepare(current); fake.complete(1, rows);
    expect(worker.read(current, owner)).toEqual(replayPositionAtPrice(current));
  });
});
