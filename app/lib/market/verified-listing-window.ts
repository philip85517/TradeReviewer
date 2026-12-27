import { canonicalInstrumentSymbol } from "../instruments/display-name";
import type { Instrument } from "../trades/types";
import type { IntradayTimeRange } from "./intraday-sync-service";

import { VERIFIED_US_CN_LISTINGS } from "./verified-us-cn-listings";

/** Source-backed first sessions. Keep this list finite. */
const VERIFIED_LISTINGS = [
  ...VERIFIED_US_CN_LISTINGS,
  // HKEX issuer disclosure: https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0304/2026030401828.pdf
  { market: "HK", symbol: "2677", name: "卓正医疗", listingDate: "2026-02-06", listingStartUtc: "2026-02-06T01:30:00.000Z" },
  // HKEX issuer disclosure: https://www.hkexnews.hk/listedco/listconews/sehk/2025/1203/2025120302156.pdf#page=2
  { market: "HK", symbol: "2698", name: "乐舒适", listingDate: "2025-11-10", listingStartUtc: "2025-11-10T01:30:00.000Z" },
  // HKEX issuer disclosure: https://www.hkexnews.hk/listedco/listconews/sehk/2026/0128/2026012800799_c.pdf#page=3
  { market: "HK", symbol: "2657", name: "林清轩", listingDate: "2025-12-30", listingStartUtc: "2025-12-30T01:30:00.000Z" },
  // HKEX listing records / issuer announcements for the 35 frozen HK instruments:
  { market: "HK", symbol: "100", name: "MINIMAX-W", listingDate: "2026-01-09", listingStartUtc: "2026-01-09T01:30:00.000Z" },
  { market: "HK", symbol: "1021", name: "华沿机器人", listingDate: "2026-03-30", listingStartUtc: "2026-03-30T01:30:00.000Z" },
  { market: "HK", symbol: "1024", name: "快手-W", listingDate: "2021-02-05", listingStartUtc: "2021-02-05T01:30:00.000Z" },
  { market: "HK", symbol: "1357", name: "美图公司", listingDate: "2016-12-15", listingStartUtc: "2016-12-15T01:30:00.000Z" },
  { market: "HK", symbol: "1810", name: "小米集团-W", listingDate: "2018-07-09", listingStartUtc: "2018-07-09T01:30:00.000Z" },
  { market: "HK", symbol: "1879", name: "曦智科技-P", listingDate: "2026-04-28", listingStartUtc: "2026-04-28T01:30:00.000Z" },
  { market: "HK", symbol: "2050", name: "三花智控", listingDate: "2025-06-23", listingStartUtc: "2025-06-23T01:30:00.000Z" },
  { market: "HK", symbol: "2101", name: "福禄控股", listingDate: "2020-09-18", listingStartUtc: "2020-09-18T01:30:00.000Z" },
  { market: "HK", symbol: "2127", name: "汇森股份", listingDate: "2020-12-29", listingStartUtc: "2020-12-29T01:30:00.000Z" },
  // HKEX Fact Book identifies the issuer as Vesync; 02148 is the frozen DB name.
  { market: "HK", symbol: "2148", name: "02148", listingDate: "2020-12-18", listingStartUtc: "2020-12-18T01:30:00.000Z" },
  { market: "HK", symbol: "2259", name: "紫金黄金国际", listingDate: "2025-09-30", listingStartUtc: "2025-09-30T01:30:00.000Z" },
  { market: "HK", symbol: "2290", name: "龙丰集团", listingDate: "2026-06-05", listingStartUtc: "2026-06-05T01:30:00.000Z" },
  { market: "HK", symbol: "2788", name: "创新实业", listingDate: "2025-11-24", listingStartUtc: "2025-11-24T01:30:00.000Z" },
  { market: "HK", symbol: "3288", name: "海天味业", listingDate: "2025-06-19", listingStartUtc: "2025-06-19T01:30:00.000Z" },
  { market: "HK", symbol: "3296", name: "华勤技术", listingDate: "2026-04-23", listingStartUtc: "2026-04-23T01:30:00.000Z" },
  { market: "HK", symbol: "3347", name: "泰格医药", listingDate: "2020-08-07", listingStartUtc: "2020-08-07T01:30:00.000Z" },
  { market: "HK", symbol: "3355", name: "飞速创新", listingDate: "2026-03-23", listingStartUtc: "2026-03-23T01:30:00.000Z" },
  { market: "HK", symbol: "3986", name: "兆易创新", listingDate: "2026-01-13", listingStartUtc: "2026-01-13T01:30:00.000Z" },
  { market: "HK", symbol: "470", name: "先导智能", listingDate: "2026-02-11", listingStartUtc: "2026-02-11T01:30:00.000Z" },
  { market: "HK", symbol: "6049", name: "保利物业", listingDate: "2019-12-19", listingStartUtc: "2019-12-19T01:30:00.000Z" },
  { market: "HK", symbol: "6228", name: "自由黄金-DRS", listingDate: "2026-06-26", listingStartUtc: "2026-06-26T01:30:00.000Z" },
  { market: "HK", symbol: "6603", name: "IFBH", listingDate: "2025-06-30", listingStartUtc: "2025-06-30T01:30:00.000Z" },
  { market: "HK", symbol: "6618", name: "京东健康", listingDate: "2020-12-08", listingStartUtc: "2020-12-08T01:30:00.000Z" },
  { market: "HK", symbol: "6809", name: "澜起科技", listingDate: "2026-02-09", listingStartUtc: "2026-02-09T01:30:00.000Z" },
  { market: "HK", symbol: "6960", name: "双登股份", listingDate: "2025-08-26", listingStartUtc: "2025-08-26T01:30:00.000Z" },
  { market: "HK", symbol: "6969", name: "思摩尔国际", listingDate: "2020-07-10", listingStartUtc: "2020-07-10T01:30:00.000Z" },
  { market: "HK", symbol: "6996", name: "德琪医药-B", listingDate: "2020-11-20", listingStartUtc: "2020-11-20T01:30:00.000Z" },
  { market: "HK", symbol: "7226", name: "CSOP Hang Seng TECH Index Daily (2x) Leveraged Product", listingDate: "2020-12-10", listingStartUtc: "2020-12-10T01:30:00.000Z" },
  { market: "HK", symbol: "7500", name: "CSOP HSI Daily (-2x) Inverse Product", listingDate: "2019-05-28", listingStartUtc: "2019-05-28T01:30:00.000Z" },
  { market: "HK", symbol: "7552", name: "CSOP Hang Seng TECH Index Daily (-2x) Inverse Product", listingDate: "2020-12-10", listingStartUtc: "2020-12-10T01:30:00.000Z" },
  { market: "HK", symbol: "7666", name: "剂泰科技-P", listingDate: "2026-05-13", listingStartUtc: "2026-05-13T01:30:00.000Z" },
  { market: "HK", symbol: "9887", name: "维立志博-B", listingDate: "2025-07-25", listingStartUtc: "2025-07-25T01:30:00.000Z" },
  { market: "HK", symbol: "9903", name: "天数智芯", listingDate: "2026-01-08", listingStartUtc: "2026-01-08T01:30:00.000Z" },
  { market: "HK", symbol: "9960", name: "康圣环球", listingDate: "2021-07-16", listingStartUtc: "2021-07-16T01:30:00.000Z" },
  // HKEX identifies the issuer as Kangji Medical; 09997 is the frozen DB name.
  { market: "HK", symbol: "9997", name: "09997", listingDate: "2020-06-29", listingStartUtc: "2020-06-29T01:30:00.000Z" },
  // SEC issuer filing: https://www.sec.gov/Archives/edgar/data/1764757/000110465926042350/didi-20251231x20f.htm
  { market: "US", symbol: "DIDIY", name: "DiDi Global Inc.", listingDate: "2021-06-30", listingStartUtc: "2021-06-30T13:30:00.000Z" },
  // Nasdaq IPO announcement: https://www.globenewswire.com/news-release/2021/06/25/2253387/0/en/Missfresh-Limited-Announces-Pricing-of-Initial-Public-Offering.html
  // This is intentionally an exact legacy identity and bounded historical clip.
  { market: "US", symbol: "MF", name: "MindForge Inc. - Class A Ordinary Shares", listingDate: "2021-06-25", listingStartUtc: "2021-06-25T13:30:00.000Z" },
] as const;

export function verifiedListing(instrument: Pick<Instrument, "id" | "symbol" | "name" | "market">) {
  const market = instrument.market.toUpperCase();
  const symbol = canonicalInstrumentSymbol(instrument.symbol, instrument.market);
  return VERIFIED_LISTINGS.find(
    (item) => item.market === market && item.symbol === symbol &&
      instrument.id === `${market}:${item.symbol}` &&
      instrument.name === item.name,
  );
}

/**
 * Return the regular-market portion of a verified listing window. A range
 * wholly before the disclosed first regular session has no eligible regular
 * hourly bars and must not fall back to the entire original date range.
 */
export function eligibleVerifiedListingIntradayRange(
  instrument: Pick<Instrument, "id" | "symbol" | "name" | "market">,
  range: IntradayTimeRange,
): IntradayTimeRange | undefined {
  const listing = verifiedListing(instrument);
  if (!listing) return range;
  // Keep MF's historical correction narrow: this legacy identity is only
  // valid for the requested IPO-era window, never for modern imports.
  if (
    listing.symbol === "MF" &&
    (range.startTime < "2020-01-01T00:00:00.000Z" ||
      range.endTime >= "2023-01-01T00:00:00.000Z")
  ) {
    return range;
  }
  if (range.endTime < listing.listingStartUtc) return undefined;
  return clipVerifiedListingIntradayRange(instrument, range);
}

/**
 * Clip only a verified issuer's range when it crosses the regular-market
 * listing date. Ranges wholly before listing remain untouched: this function
 * does not infer whether a prelisting/when-issued session was valid.
 */
export function clipVerifiedListingIntradayRange(
  instrument: Pick<Instrument, "id" | "symbol" | "name" | "market">,
  range: IntradayTimeRange,
): IntradayTimeRange {
  const listing = verifiedListing(instrument);
  if (
    listing?.symbol === "MF" &&
    (range.startTime < "2020-01-01T00:00:00.000Z" ||
      range.endTime >= "2023-01-01T00:00:00.000Z")
  ) {
    return range;
  }
  if (!listing || range.endTime < listing.listingStartUtc) return range;
  const listingStart = listing.listingStartUtc;
  return range.startTime < listingStart
    ? { ...range, startTime: listingStart }
    : range;
}

export function clipVerifiedListingDailyRange<T extends { startDate: string; endDate: string }>(
  instrument: Pick<Instrument, "id" | "symbol" | "name" | "market">,
  range: T,
): T {
  const listing = verifiedListing(instrument);
  if (
    listing?.symbol === "MF" &&
    (range.startDate < "2020-01-01" || range.endDate >= "2023-01-01")
  ) {
    return range;
  }
  if (!listing || range.endDate < listing.listingDate || range.startDate >= listing.listingDate) return range;
  return { ...range, startDate: listing.listingDate };
}
