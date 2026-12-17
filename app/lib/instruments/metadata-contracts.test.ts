import { describe, expect, it } from "vitest";
import {
  validateResolvedInstrument,
  type InstrumentLookup,
} from "./metadata-contracts";
import {
  InvalidInstrumentLookup,
  parseInstrumentLookup,
} from "./metadata-request-policy";
import { classifyExchangeTradedAsset } from "./asset-classification";

describe("instrument metadata contracts", () => {
  const lookup: InstrumentLookup = { market: "HK", symbol: "700" };

  it("rejects impossible exchange timestamps and accepts real offsets", () => {
    const base = { market: "US", symbol: "AAPL", name: "Apple Inc.", assetType: "stock", source: "nasdaq", confidence: "official", resolvedAt: "2026-01-01T00:00:00Z" };
    const exchange = { code: "NASDAQ", source: "provider", resolvedAt: "2027-02-30T00:00:00Z" };
    expect(() => validateResolvedInstrument({ ...base, exchange }, { market: "US", symbol: "AAPL" })).toThrow();
    expect(validateResolvedInstrument({ ...base, exchange: { ...exchange, resolvedAt: "2027-03-01T10:00:00+08:00" } }, { market: "US", symbol: "AAPL" }).exchange?.resolvedAt).toBe("2027-03-01T02:00:00.000Z");
  });

  it("validates and preserves exchange observations", () => {
    const base = { market: "US", symbol: "AAPL", name: "Apple Inc.", assetType: "stock", source: "nasdaq", confidence: "official", resolvedAt: "2026-01-01T00:00:00.000Z" };
    const exchange = { code: "NASDAQ", source: "custom-provider", resolvedAt: "2026-02-01T00:00:00.000Z" };
    expect(validateResolvedInstrument({ ...base, exchange }, { market: "US", symbol: "AAPL" })).toMatchObject({ exchange });
    for (const invalid of [null, {}, { ...exchange, resolvedAt: "bad" }, { ...exchange, code: "" }]) {
      expect(() => validateResolvedInstrument({ ...base, exchange: invalid }, { market: "US", symbol: "AAPL" })).toThrow();
    }
  });

  it("accepts a matching stock or ETF result", () => {
    expect(
      validateResolvedInstrument(
        {
          market: "HK",
          symbol: "700",
          name: "腾讯控股",
          localizedName: {
            name: " 腾讯控股 ",
            locale: "zh-CN",
            source: " tencent ",
            resolvedAt: "2026-07-29T00:00:00.000Z",
          },
          assetType: "stock",
          source: "tencent",
          confidence: "portal",
          resolvedAt: "2026-07-29T00:00:00.000Z",
        },
        lookup,
      ),
    ).toMatchObject({
      name: "腾讯控股",
      localizedName: {
        name: "腾讯控股",
        locale: "zh-CN",
        source: "tencent",
      },
    });
  });

  it("rejects malformed localized metadata without changing the original name", () => {
    for (const localizedName of [
      { name: "Apple", locale: "zh-CN", source: "tencent", resolvedAt: "2026-07-29T00:00:00.000Z" },
      { name: "苹果", locale: "en-US", source: "tencent", resolvedAt: "2026-07-29T00:00:00.000Z" },
      { name: "苹果", locale: "zh-CN", source: "", resolvedAt: "2026-07-29T00:00:00.000Z" },
      { name: "苹果", locale: "zh-CN", source: "tencent", resolvedAt: "not-a-time" },
    ]) {
      expect(() =>
        validateResolvedInstrument(
          {
            market: "US",
            symbol: "AAPL",
            name: "Apple Inc.",
            localizedName,
            assetType: "stock",
            source: "nasdaq",
            confidence: "official",
            resolvedAt: "2026-07-29T00:00:00.000Z",
          },
          { market: "US", symbol: "AAPL" },
        ),
      ).toThrow();
    }
  });

  it("rejects a mismatched code, blank name, or unsupported type", () => {
    expect(() =>
      validateResolvedInstrument(
        {
          market: "HK",
          symbol: "9988",
          name: " ",
          assetType: "bond",
          source: "tencent",
          confidence: "portal",
          resolvedAt: "2026-07-29T00:00:00.000Z",
        },
        lookup,
      ),
    ).toThrow();
  });

  it("rejects an invalid main metadata timestamp", () => {
    expect(() =>
      validateResolvedInstrument(
        {
          market: "US",
          symbol: "AAPL",
          name: "Apple Inc.",
          assetType: "stock",
          source: "nasdaq",
          confidence: "official",
          resolvedAt: "not-a-date",
        },
        { market: "US", symbol: "AAPL" },
      ),
    ).toThrow();
  });

  it("normalizes route input and rejects unsupported markets", () => {
    expect(
      parseInstrumentLookup(
        new URL("https://example.test/api/instruments/resolve?market=HK&symbol=00700"),
      ),
    ).toEqual({ market: "HK", symbol: "700" });
    expect(() =>
      parseInstrumentLookup(
        new URL("https://example.test/api/instruments/resolve?market=JP&symbol=7203"),
      ),
    ).toThrow(InvalidInstrumentLookup);
  });

  it("classifies only audited A-share stock and ETF code families", () => {
    expect(
      classifyExchangeTradedAsset(
        { market: "CN-SH", symbol: "600519" },
        "贵州茅台",
      ),
    ).toBe("stock");
    expect(
      classifyExchangeTradedAsset(
        { market: "CN-SZ", symbol: "159915" },
        "创业板ETF",
      ),
    ).toBe("etf");
    expect(
      classifyExchangeTradedAsset(
        { market: "CN-SH", symbol: "113703" },
        "翔26转债",
      ),
    ).toBeUndefined();
  });
});
