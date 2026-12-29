import type { ResolvedInstrument } from "../../instruments/metadata-contracts";

export const FOUR_MARKET_METADATA = [
  { market: "CN-SH", symbol: "600000", name: "沪样本", assetType: "stock", source: "tencent", confidence: "official", resolvedAt: "2025-01-02T03:04:05.000Z" },
  { market: "CN-SZ", symbol: "000001", name: "深样本", assetType: "stock", source: "tencent", confidence: "official", resolvedAt: "2025-01-02T03:04:05.000Z" },
  { market: "HK", symbol: "700", name: "港样本", assetType: "stock", source: "hkex", confidence: "official", resolvedAt: "2025-01-02T03:04:05.000Z" },
  { market: "US", symbol: "SPY", name: "美样本", assetType: "etf", source: "nasdaq", confidence: "official", resolvedAt: "2025-01-02T03:04:05.000Z" },
] satisfies readonly ResolvedInstrument[];

export const HK_EXPLICIT_METADATA = {
  market: "HK",
  symbol: "701",
  name: "港币原币样本",
  assetType: "stock",
  source: "hkex",
  confidence: "official",
  resolvedAt: "2025-01-02T03:04:05.000Z",
} satisfies ResolvedInstrument;
