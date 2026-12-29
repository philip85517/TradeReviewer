/** Only derive a currency for new instrument metadata without an explicit currency. */
export function marketCurrency(market: string) {
  switch (market) {
    case "CN-SH":
    case "CN-SZ": return "CNY";
    case "HK": return "HKD";
    case "US": return "USD";
    default: throw new Error("Unsupported instrument market");
  }
}
