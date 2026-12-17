import Decimal from "decimal.js";
import type { PositionLedgerSnapshot } from "./position-ledger";
import type { TradeExecution } from "../trades/types";

export type OrdinaryPositionInput = { executions: TradeExecution[]; visibleExecutionIds: readonly string[]; cursor: string; markPrice: string };
export type DecimalSettings = { precision: number; rounding: Decimal.Rounding; toExpNeg: number; toExpPos: number; minE: number; maxE: number; modulo: Decimal.Modulo; crypto: boolean };
export const decimalSettings = (): DecimalSettings => ({ precision: Decimal.precision, rounding: Decimal.rounding, toExpNeg: Decimal.toExpNeg, toExpPos: Decimal.toExpPos, minE: Decimal.minE, maxE: Decimal.maxE, modulo: Decimal.modulo, crypto: Decimal.crypto });
export type WorkerRequest = { kind: "base"; executions: readonly TradeExecution[] } | { kind: "fold"; id: number; indexes: number[]; ids: string[]; cursor: string; mark: string; config: DecimalSettings };
export type WorkerReply = { id: number; snapshot?: PositionLedgerSnapshot };
type Owner = { generation: object; executions: readonly TradeExecution[] };
type Candidate = { id: number; input: OrdinaryPositionInput; config: DecimalSettings; snapshot?: PositionLedgerSnapshot };

// Only JSON-shaped, deeply frozen data is eligible. Reject accessors without reading them.
function dataTree(value: unknown, requireFrozen: boolean, seen = new WeakSet<object>()): boolean {
  if (value === null || value === undefined || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (seen.has(value)) return true;
  seen.add(value);
  const prototype = Object.getPrototypeOf(value);
  if (!(Array.isArray(value) ? prototype === Array.prototype : prototype === Object.prototype) || requireFrozen && !Object.isFrozen(value)) return false;
  if (Array.isArray(value)) for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) return false;
  return Reflect.ownKeys(value).every(key => {
    if (typeof key === "symbol") return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    return "value" in descriptor && (descriptor.enumerable || Array.isArray(value) && key === "length") && dataTree(descriptor.value, requireFrozen, seen);
  });
}
export const ordinaryPredictionData = (value: unknown) => dataTree(value, false);

export function createOrdinaryPositionWorker(owner: Owner, makeWorker: () => Worker = () => new Worker(new URL("./ordinary-position-worker-thread.ts", import.meta.url), { type: "module" })) {
  let worker: Worker | undefined;
  let stopped = false, serial = 0, active = false;
  let candidate: Candidate | undefined, pending: WorkerRequest | undefined;
  const index = new Map<TradeExecution, number>();
  let eligible = false;
  try {
    eligible = dataTree(owner.executions, true) && owner.executions.every(row => row && row.source && !row.source.openingPosition && !row.source.statementPositions?.length && !row.source.positionEvents?.length);
    if (eligible) {
      owner.executions.forEach((row, i) => { if (!index.has(row)) index.set(row, i); });
      worker = makeWorker();
      worker.postMessage({ kind: "base", executions: owner.executions } satisfies WorkerRequest);
    }
  } catch { worker?.terminate(); worker = undefined; eligible = false; }
  const fail = () => { stopped = true; eligible = false; candidate = undefined; pending = undefined; worker?.terminate(); worker = undefined; };
  const send = (message: WorkerRequest) => { try { active = true; worker!.postMessage(message); } catch { fail(); } };
  if (worker) {
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      active = false;
      if (candidate && event.data.id === candidate.id && event.data.snapshot) candidate.snapshot = event.data.snapshot;
      if (pending && !stopped) { const next = pending; pending = undefined; send(next); }
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
  }
  const matches = (a: OrdinaryPositionInput, b: OrdinaryPositionInput) => a.cursor === b.cursor && a.markPrice === b.markPrice &&
    a.executions.length === b.executions.length && a.executions.every((row, i) => row === b.executions[i]) &&
    a.visibleExecutionIds.length === b.visibleExecutionIds.length && a.visibleExecutionIds.every((id, i) => id === b.visibleExecutionIds[i]);
  const sameConfig = (a: DecimalSettings, b: DecimalSettings) => (Object.keys(a) as (keyof DecimalSettings)[]).every(key => a[key] === b[key]);
  return {
    get eligible() { return eligible && !stopped; },
    invalidate() { serial++; candidate = undefined; pending = undefined; },
    prepare(input: OrdinaryPositionInput) {
      if (!eligible || stopped || !worker) return;
      const indexes: number[] = [];
      for (const row of input.executions) { const i = index.get(row); if (i === undefined) { candidate = undefined; pending = undefined; return; } indexes.push(i); }
      const config = decimalSettings();
      candidate = { id: ++serial, input: { ...input, executions: [...input.executions], visibleExecutionIds: [...input.visibleExecutionIds] }, config };
      const message: WorkerRequest = { kind: "fold", id: serial, indexes, ids: [...input.visibleExecutionIds], cursor: input.cursor, mark: input.markPrice, config };
      if (active) pending = message; else send(message);
    },
    read(input: OrdinaryPositionInput, currentOwner: Owner): PositionLedgerSnapshot | undefined {
      if (stopped || currentOwner.generation !== owner.generation || currentOwner.executions !== owner.executions || !candidate?.snapshot ||
          !sameConfig(candidate.config, decimalSettings()) || !matches(candidate.input, input)) return undefined;
      const snapshot = candidate.snapshot;
      return { ...snapshot, ...(snapshot.accuracy ? { accuracy: { ...snapshot.accuracy, reasons: [...snapshot.accuracy.reasons] } } : {}),
        ...(snapshot.warnings ? { warnings: snapshot.warnings.map(warning => ({ ...warning })) } : {}) };
    },
    dispose() { fail(); },
  };
}
