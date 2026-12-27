import type { MarketDataSourceId } from "./contracts";

export function providerLabel(
  provider: MarketDataSourceId | undefined,
) {
  if (provider === "tencent") return "腾讯行情";
  if (provider === "tiger") return "Tiger OpenAPI";
  if (provider === "baostock") return "BaoStock";
  if (provider === "eastmoney") return "东方财富";
  if (provider === "yahoo") return "Yahoo Finance";
  if (provider === "sina") return "新浪美股";
  if (provider === "baidu") return "百度行情";
  if (provider === "neigezhu") return "Neigezhu 分钟档案";
  if (provider === "finnhub-archive") return "Finnhub 分钟档案";
  if (provider === "sina-cn-archive") return "新浪沪深小时档案";
  if (provider === "ths-cn-archive") return "同花顺沪深小时档案";
  if (provider === "syncster-archive") return "Syncster 分钟档案";
  return null;
}
