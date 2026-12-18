export function formatMarketLabel(market: string): string | null {
  switch (market) {
    case 'CN': return 'A股';
    case 'CN-SH': return '沪市';
    case 'CN-SZ': return '深市';
    default: return null;
  }
}
