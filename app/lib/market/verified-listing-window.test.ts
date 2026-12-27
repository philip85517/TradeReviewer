import { describe, expect, it } from "vitest";
import {
  clipVerifiedListingDailyRange,
  clipVerifiedListingIntradayRange,
  eligibleVerifiedListingIntradayRange,
} from "./verified-listing-window";

const listing = (symbol: string, name: string, market = "HK") => ({
  id: `${market}:${symbol}`,
  symbol,
  name,
  market,
});

describe("verified listing windows", () => {
  it.each([
    ["2677", "卓正医疗", "2026-02-06"],
    ["2698", "乐舒适", "2025-11-10"],
    ["100", "MINIMAX-W", "2026-01-09"],
    ["1021", "华沿机器人", "2026-03-30"],
    ["1024", "快手-W", "2021-02-05"],
    ["1357", "美图公司", "2016-12-15"],
    ["1810", "小米集团-W", "2018-07-09"],
    ["1879", "曦智科技-P", "2026-04-28"],
    ["2050", "三花智控", "2025-06-23"],
    ["2101", "福禄控股", "2020-09-18"],
    ["2127", "汇森股份", "2020-12-29"],
    ["2148", "02148", "2020-12-18"],
    ["2259", "紫金黄金国际", "2025-09-30"],
    ["2290", "龙丰集团", "2026-06-05"],
    ["2788", "创新实业", "2025-11-24"],
    ["3288", "海天味业", "2025-06-19"],
    ["3296", "华勤技术", "2026-04-23"],
    ["3347", "泰格医药", "2020-08-07"],
    ["3355", "飞速创新", "2026-03-23"],
    ["3986", "兆易创新", "2026-01-13"],
    ["470", "先导智能", "2026-02-11"],
    ["6049", "保利物业", "2019-12-19"],
    ["6228", "自由黄金-DRS", "2026-06-26"],
    ["6603", "IFBH", "2025-06-30"],
    ["6618", "京东健康", "2020-12-08"],
    ["6809", "澜起科技", "2026-02-09"],
    ["6960", "双登股份", "2025-08-26"],
    ["6969", "思摩尔国际", "2020-07-10"],
    ["6996", "德琪医药-B", "2020-11-20"],
    ["7226", "CSOP Hang Seng TECH Index Daily (2x) Leveraged Product", "2020-12-10"],
    ["7500", "CSOP HSI Daily (-2x) Inverse Product", "2019-05-28"],
    ["7552", "CSOP Hang Seng TECH Index Daily (-2x) Inverse Product", "2020-12-10"],
    ["7666", "剂泰科技-P", "2026-05-13"],
    ["9887", "维立志博-B", "2025-07-25"],
    ["9903", "天数智芯", "2026-01-08"],
    ["9960", "康圣环球", "2021-07-16"],
    ["9997", "09997", "2020-06-29"],
  ])("clips %s to its disclosed first regular session", (symbol, name, date) => {
    const instrument = listing(symbol, name);
    expect(clipVerifiedListingDailyRange(instrument, {
      startDate: `${date.slice(0, 4)}-01-01`, endDate: `${date}T23:59:59.999Z`,
    })).toEqual({ startDate: date, endDate: `${date}T23:59:59.999Z` });
    expect(clipVerifiedListingIntradayRange(instrument, {
      startTime: `${date}T00:00:00.000Z`, endTime: `${date}T23:59:59.999Z`,
    })).toEqual({ startTime: `${date}T01:30:00.000Z`, endTime: `${date}T23:59:59.999Z` });
  });

  it("clips DIDIY at the original ADS listing open in US Eastern time", () => {
    const instrument = listing("DIDIY", "DiDi Global Inc.", "US");
    expect(clipVerifiedListingDailyRange(instrument, {
      startDate: "2021-01-01", endDate: "2021-07-01",
    })).toEqual({ startDate: "2021-06-30", endDate: "2021-07-01" });
    expect(clipVerifiedListingIntradayRange(instrument, {
      startTime: "2021-06-30T00:00:00.000Z", endTime: "2021-07-01T00:00:00.000Z",
    })).toEqual({ startTime: "2021-06-30T13:30:00.000Z", endTime: "2021-07-01T00:00:00.000Z" });
  });

  it("clips HK:2657 at its disclosed HKT listing open", () => {
    const instrument = listing("2657", "林清轩");
    expect(clipVerifiedListingIntradayRange(instrument, {
      startTime: "2025-12-29T00:00:00.000Z", endTime: "2025-12-31T00:00:00.000Z",
    })).toEqual({ startTime: "2025-12-30T01:30:00.000Z", endTime: "2025-12-31T00:00:00.000Z" });
  });

  it("clips only the exact legacy MF identity inside its historical window", () => {
    const instrument = listing("MF", "MindForge Inc. - Class A Ordinary Shares", "US");
    expect(eligibleVerifiedListingIntradayRange(instrument, {
      startTime: "2021-06-20T00:00:00.000Z",
      endTime: "2021-06-30T00:00:00.000Z",
    })).toEqual({
      startTime: "2021-06-25T13:30:00.000Z",
      endTime: "2021-06-30T00:00:00.000Z",
    });
    expect(eligibleVerifiedListingIntradayRange(instrument, {
      startTime: "2021-06-20T00:00:00.000Z",
      endTime: "2021-06-24T23:59:59.999Z",
    })).toBeUndefined();
    const modern = { ...instrument, name: "Missfresh Limited" };
    expect(eligibleVerifiedListingIntradayRange(modern, {
      startTime: "2021-06-20T00:00:00.000Z",
      endTime: "2021-06-30T00:00:00.000Z",
    })).toEqual({
      startTime: "2021-06-20T00:00:00.000Z",
      endTime: "2021-06-30T00:00:00.000Z",
    });
  });

  it("does not apply the MF historical clip to broad or modern ranges", () => {
    const instrument = listing("MF", "MindForge Inc. - Class A Ordinary Shares", "US");
    const broadDaily = { startDate: "2019-12-31", endDate: "2021-07-01" };
    const modernDaily = { startDate: "2021-06-01", endDate: "2023-01-01" };
    expect(clipVerifiedListingDailyRange(instrument, broadDaily)).toBe(broadDaily);
    expect(clipVerifiedListingDailyRange(instrument, modernDaily)).toBe(modernDaily);
    const broadIntraday = { startTime: "2019-12-31T00:00:00.000Z", endTime: "2021-07-01T00:00:00.000Z" };
    const modernIntraday = { startTime: "2021-06-01T00:00:00.000Z", endTime: "2023-01-01T00:00:00.000Z" };
    expect(clipVerifiedListingIntradayRange(instrument, broadIntraday)).toBe(broadIntraday);
    expect(clipVerifiedListingIntradayRange(instrument, modernIntraday)).toBe(modernIntraday);
  });

  it("does not infer a window for another name or an unrelated symbol", () => {
    const range = { startTime: "2026-01-01T00:00:00.000Z", endTime: "2026-02-10T23:59:59.999Z" };
    expect(clipVerifiedListingIntradayRange(listing("2677", "其他名称"), range)).toBe(range);
    expect(clipVerifiedListingIntradayRange(listing("2678", "卓正医疗"), range)).toBe(range);
    expect(clipVerifiedListingIntradayRange(listing("2148", "Vesync"), range)).toBe(range);
    expect(clipVerifiedListingIntradayRange(listing("9997", "康基医疗"), range)).toBe(range);
  });

  it("keeps a range wholly before the listing date unchanged", () => {
    const range = { startDate: "2026-01-01", endDate: "2026-02-05" };
    expect(clipVerifiedListingDailyRange(listing("2677", "卓正医疗"), range)).toBe(range);
  });
});
