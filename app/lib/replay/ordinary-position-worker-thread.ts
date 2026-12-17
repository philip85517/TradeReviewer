import Decimal from "decimal.js";
import { createOrdinaryPositionLedgerSlot } from "./position-ledger";
import type { TradeExecution } from "../trades/types";
import type { WorkerRequest, WorkerReply } from "./ordinary-position-worker";

let executions: TradeExecution[] = [];
const generation = {};
const slot = createOrdinaryPositionLedgerSlot();
function freeze(value: unknown, seen = new WeakSet<object>()): void {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  for (const child of Object.values(value)) freeze(child, seen);
  Object.freeze(value);
}
self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (message.kind === "base") { executions = [...message.executions]; freeze(executions); slot.clear(); return; }
  let reply: WorkerReply = { id: message.id };
  try {
    Decimal.set(message.config);
    const rows = message.indexes.map(index => executions[index]);
    const snapshot = slot.read({ executions: rows, visibleExecutionIds: message.ids, cursor: message.cursor, markPrice: message.mark }, { generation, executions });
    reply = { id: message.id, snapshot };
  } catch { /* The real action retains the original synchronous error. */ }
  self.postMessage(reply);
});
