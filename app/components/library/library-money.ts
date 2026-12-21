import Decimal from "decimal.js";

const CURRENCY_SYMBOLS: Record<string, string> = { CNY: "¥", HKD: "HK$", USD: "US$" };

function decimalValue(value: string | null): Decimal | null {
  if (value === null || value.length > 1024 || value.trim() === "") return null;
  try {
    const parsed = new Decimal(value.trim());
    return parsed.isFinite() && parsed.e <= 1024 ? parsed : null;
  } catch {
    return null;
  }
}

function grouped(value: string): string {
  const [integer, fraction] = value.split(".");
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? `.${fraction}` : "");
}

/** A two-decimal amount used where the currency is shown separately. */
export function formatLibraryNumber(value: string | null): string {
  const parsed = decimalValue(value);
  if (!parsed) return "—";
  const rounded = parsed.toDecimalPlaces(2);
  return grouped(rounded.toFixed(2));
}

// Keep this helper for chart/axis callers that already work with numbers.
export function displayMoneyValue(value: number) {
  return Math.abs(value) < 0.005 ? 0 : value;
}

export function libraryMoneyClass(value: string | null) {
  const amount = decimalValue(value);
  if (!amount) return undefined;
  const rounded = amount.toDecimalPlaces(2);
  if (rounded.isZero()) return value?.trim() ? "library-money-zero" : undefined;
  return rounded.isPositive() ? "positive" : "negative";
}

export function formatLibraryMoney(value: string | null, currency: string, signDisplay: "exceptZero" | "always" | "auto" = "exceptZero") {
  const amount = decimalValue(value);
  if (!amount) return value === null ? "数据待补齐" : "—";
  const rounded = amount.toDecimalPlaces(2);
  const positive = signDisplay === "always" || (signDisplay === "exceptZero" && !rounded.isZero());
  const sign = rounded.isNegative() && !rounded.isZero() ? "-" : positive ? "+" : "";
  const magnitude = grouped(rounded.abs().toFixed(2));
  const code = currency.trim().toUpperCase();
  let symbol = CURRENCY_SYMBOLS[code];
  if (!symbol && /^[A-Z]{3}$/.test(code)) {
    const parts = new Intl.NumberFormat("zh-CN", { style: "currency", currency: code }).formatToParts(1);
    symbol = parts.find(part => part.type === "currency")?.value ?? code;
    CURRENCY_SYMBOLS[code] = symbol;
  }
  if (symbol) return `${sign}${symbol}${magnitude}`;
  return `${sign}${magnitude} ${code || "币种待核对"}`;
}

export function formatUnsignedLibraryMoney(value: string, currency: string) {
  return formatLibraryMoney(value, currency, "auto");
}
