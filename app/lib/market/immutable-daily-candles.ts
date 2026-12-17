import type { DailyCandleRecord } from "./contracts";

const owned = new WeakSet<object>();
const requiredFields = ["instrumentId", "tradingDate", "open", "high", "low", "close", "volume", "currency", "provider", "providerSymbol", "adjustmentMode", "fetchedAt"] as const;

/** Copy only ordinary, flat data records; unsupported inputs keep the original path. */
export function createImmutableDailyCandles(input: DailyCandleRecord[]): DailyCandleRecord[] {
  try {
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return input;
    const keys = Reflect.ownKeys(input);
    if (keys.length !== input.length + 1 || !keys.includes("length")) return input;
    const copy: DailyCandleRecord[] = [];
    for (let index = 0; index < input.length; index++) {
      const element = Object.getOwnPropertyDescriptor(input, String(index));
      if (!element || !("value" in element)) return input;
      const record = element.value;
      if (!record || typeof record !== "object" || Object.getPrototypeOf(record) !== Object.prototype) return input;
      for (const key of requiredFields) {
        const descriptor = Object.getOwnPropertyDescriptor(record, key);
        if (!descriptor || !("value" in descriptor) || typeof descriptor.value !== "string") return input;
      }
      const cloned: Record<string, unknown> = {};
      for (const key of Reflect.ownKeys(record)) {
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
