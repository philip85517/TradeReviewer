import type { RecallDocument } from "./types";

/** Shared validation identity kept outside document orchestration modules. */
export class RecallValidationError extends Error {
  readonly code = "invalid-recall-document";

  constructor(message: string) {
    super(message);
    this.name = "RecallValidationError";
  }
}

export function cloneRecallValue<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => cloneRecallValue(item)) as T;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (child !== undefined) output[key] = cloneRecallValue(child);
  }
  return output as T;
}

export function cloneRecallDocument(document: RecallDocument): RecallDocument {
  return cloneRecallValue(document);
}
