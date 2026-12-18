const commonFormatters: Partial<Record<"CNY" | "HKD" | "USD", Intl.NumberFormat>> = {};

// Intl rounds half a cent away from zero. Leave all other rounding to the formatter.
export function displayMoneyValue(value: number) {
  return Math.abs(value) < 0.005 ? 0 : value;
}

export function libraryMoneyClass(value: string | null) {
  if (value === null) return undefined;
  const amount = displayMoneyValue(Number(value));
  if (!Number.isFinite(amount)) return undefined;
  if (amount === 0) return value.trim() ? "library-money-zero" : undefined;
  return amount > 0 ? "positive" : "negative";
}

export function formatLibraryMoney(value: string | null, currency: string) {
  if (value === null) return "数据待补齐";
  const common = currency === "CNY" || currency === "HKD" || currency === "USD";
  const formatter = common && commonFormatters[currency] || new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
    signDisplay: "always",
  });
  if (common) commonFormatters[currency] = formatter;
  const amount = displayMoneyValue(Number(value));
  const formatted = formatter.format(amount);
  return amount === 0 && value.trim() ? formatted.replace(/^\+/, "") : formatted;
}
