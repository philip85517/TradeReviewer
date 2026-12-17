const PRICE_FORMATTER = new Intl.NumberFormat("zh-CN", {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Format a quoted price for display without changing the source value.
 * The cached formatter performs decimal two-place rounding without grouping.
 */
export function formatPrice(value: number): string {
  return Number.isFinite(value) ? PRICE_FORMATTER.format(value) : "—";
}
