/** Shared policy and normalization for the two FX ingestion paths. */
export const FX_DEFAULT_TIMEOUT_MS = 10_000;
export const FX_ROOM_TIMEOUT_MS = 8_000;

export type NormalizedFxCurrency = "CNY" | "HKD" | "USD";

const CURRENCY_ALIASES: Readonly<Record<string, NormalizedFxCurrency>> = {
  CNY: "CNY",
  人民币: "CNY",
  人民币元: "CNY",
  HKD: "HKD",
  港币: "HKD",
  港元: "HKD",
  "港币(HKD)": "HKD",
  "港元(HKD)": "HKD",
  USD: "USD",
  美元: "USD",
  "美元(USD)": "USD",
};

export function normalizeFxCurrency(value: unknown): NormalizedFxCurrency | undefined {
  if (typeof value !== "string") return undefined;
  const compact = value.trim().replace(/[\s\u00a0]/g, "");
  return CURRENCY_ALIASES[compact] ?? CURRENCY_ALIASES[compact.toUpperCase()];
}
