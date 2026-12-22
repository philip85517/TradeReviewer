export function formatMarketLabel(market: string): string | null {
  switch (market) {
    case 'CN': return 'A股';
    case 'CN-SH': return '沪市';
    case 'CN-SZ': return '深市';
    case 'US': return '美股';
    case 'HK': return '港股';
    default: return null;
  }
}
