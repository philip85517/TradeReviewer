import type { RecallDrawing, RecallSnapshot } from "./types";

function textIds(drawings: readonly RecallDrawing[]) {
  return drawings.filter((drawing) => drawing.tool === "text" && typeof drawing.text === "string")
    .map((drawing) => drawing.id);
}

export function isSnapshotTextOrder(drawings: readonly RecallDrawing[], order: unknown): order is string[] {
  if (!Array.isArray(order)) return false;
  const ids = textIds(drawings);
  const remaining = new Set(ids);
  return order.length === ids.length && order.every((id) => remaining.delete(id));
}

// Keep the surviving text in export order and append new annotations. The
// drawing array itself is part of the immutable capture and must stay intact.
export function withSnapshotTextOrder(snapshot: RecallSnapshot, order: readonly string[] | undefined) {
  if (!order) return snapshot;
  const ids = textIds(snapshot.drawings);
  const remaining = new Set(ids);
  const next = order.filter((id) => remaining.delete(id));
  next.push(...remaining);
  if (next.every((id, index) => id === ids[index])) {
    if (!snapshot.exportTextOrder) return snapshot;
    const natural = { ...snapshot };
    delete natural.exportTextOrder;
    return natural;
  }
  return { ...snapshot, exportTextOrder: next };
}
