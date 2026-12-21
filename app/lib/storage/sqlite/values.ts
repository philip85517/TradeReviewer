export type Row = Record<string, unknown>;

export function asString(value: unknown, field: string) {
  if (typeof value !== "string") throw new Error(`Invalid ${field}`);
  return value;
}

export function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid ${field}`);
  }
  return value as Record<string, unknown>;
}

export function assertStringFields(
  record: Record<string, unknown>,
  fields: readonly string[],
  label: string,
): void {
  for (const field of fields) asString(record[field], label);
}

export function assertOptionalStringFields(
  record: Record<string, unknown>,
  fields: readonly string[],
  label: string,
): void {
  for (const field of fields) {
    if (record[field] !== undefined) asString(record[field], label);
  }
}

export function parseJson<T>(value: unknown, field: string): T {
  if (typeof value !== "string") throw new Error(`Invalid ${field}`);
  try { return JSON.parse(value) as T; } catch { throw new Error(`Invalid ${field}`); }
}

export function json(value: unknown, field: string) {
  try {
    assertJsonSafe(value, field);
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error(`Invalid ${field}`);
    return serialized;
  } catch { throw new Error(`Invalid ${field}`); }
}

export function assertJsonSafe(value: unknown, field: string, seen = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (Number.isFinite(value)) return;
    throw new Error(`Invalid ${field}`);
  }
  if (typeof value !== "object" || value === undefined) throw new Error(`Invalid ${field}`);
  if (seen.has(value)) throw new Error(`Invalid ${field}`);
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((item) => assertJsonSafe(item, field, seen));
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error(`Invalid ${field}`);
    Object.values(value).forEach((item) => assertJsonSafe(item, field, seen));
  }
  seen.delete(value);
}

export function sameJson(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}
