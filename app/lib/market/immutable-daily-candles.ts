import type { DailyCandleRecord } from "./contracts";

const owned = new WeakSet<object>();
const requiredFields = ["instrumentId", "tradingDate", "open", "high", "low", "close", "volume", "currency", "provider", "providerSymbol", "adjustmentMode", "fetchedAt"] as const;

/** Copy only ordinary, flat data records; unsupported inputs keep the original path. */
export function createImmutableDailyCandles(input: DailyCandleRecord[]): DailyCandleRecord[] {
  try {
    if (owned.has(input)) return input;
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return input;
    const keys = Reflect.ownKeys(input);
    if (keys.length !== input.length + 1 || !keys.includes("length")) return input;
    const copy: DailyCandleRecord[] = [];
    for (let index = 0; index < input.length; index++) {
      const element = Object.getOwnPropertyDescriptor(input, String(index));
      if (!element || !("value" in element)) return input;
      const record = element.value;
      if (!record || typeof record !== "object" || Object.getPrototypeOf(record) !== Object.prototype) return input;
      // Common JSON rows contain exactly these fields. Keep the descriptor
      // path for extensions, hidden properties and unusual key order.
      const fields = Reflect.ownKeys(record);
      if (fields.length === requiredFields.length && fields.every((key, i) => key === requiredFields[i])) {
        const flat: Record<string, string> = {};
        for (const key of requiredFields) {
          const field = Object.getOwnPropertyDescriptor(record, key);
          if (!field || !("value" in field) || typeof field.value !== "string") return input;
          if (!field.enumerable) break;
          flat[key] = field.value;
        }
        if (Object.hasOwn(flat, "fetchedAt")) {
          copy.push(Object.freeze(flat) as DailyCandleRecord);
          continue;
        }
      }
      for (const key of requiredFields) {
        const descriptor = Object.getOwnPropertyDescriptor(record, key);
        if (!descriptor || !("value" in descriptor) || typeof descriptor.value !== "string") return input;
      }
      const cloned: Record<string, unknown> = {};
      for (const key of fields) {
        if (typeof key !== "string") return input;
        const descriptor = Object.getOwnPropertyDescriptor(record, key);
        if (!descriptor || !("value" in descriptor)) return input;
        const value = descriptor.value;
        if (value !== null && (typeof value === "object" || typeof value === "function")) return input;
        Object.defineProperty(cloned, key, { value, enumerable: descriptor.enumerable, writable: true, configurable: true });
      }
      copy.push(Object.freeze(cloned) as DailyCandleRecord);
    }
    Object.freeze(copy);
    owned.add(copy);
    return copy;
  } catch { return input; }
}

export function isImmutableDailyCandles(input: readonly DailyCandleRecord[]): boolean {
  return owned.has(input);
}
