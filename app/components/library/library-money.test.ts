import { describe, expect, it } from "vitest";

describe("library money contract", () => {
  it("uses Decimal rounding and keeps zero free of a positive sign", async () => {
    const { formatLibraryMoney } = await import("./library-money");
    expect(formatLibraryMoney("12.34", "CNY")).toBe("+¥12.34");
    expect(formatLibraryMoney("-12.34", "USD")).toBe("-US$12.34");
    expect(formatLibraryMoney("0", "HKD")).toBe("HK$0.00");
    expect(formatLibraryMoney("0.005", "CNY")).toBe("+¥0.01");
    expect(formatLibraryMoney("-0.005", "CNY")).toBe("-¥0.01");
    expect(formatLibraryMoney("123456789012345.675", "CNY")).toBe("+¥123,456,789,012,345.68");
  });
  it("does not let blank, invalid, or non-ISO currencies crash or become zero", async () => {
    const { formatLibraryMoney, formatLibraryNumber, libraryMoneyClass } = await import("./library-money");
    for (const currency of ["CNY", "HKD", "USD", "JPY", "usd"]) {
      expect(formatLibraryMoney("1234.56", currency)).toMatch(/1,234\.56/);
      expect(formatLibraryMoney("-12.34", currency)).toMatch(/-.*12\.34/);
      for (const invalid of ["", "NaN", "Infinity", "-Infinity"]) expect(formatLibraryMoney(invalid, currency)).toBe("—");
      expect(formatLibraryMoney("1.235", currency)).toMatch(/1\.24/);
      for (const value of ["0", "-0", "0.0037", "-0.0037"]) {
        expect(formatLibraryMoney(value, currency)).toMatch(/0\.00/);
      }
    }
    expect(formatLibraryMoney("", "CNY")).toBe("—");
    expect(formatLibraryMoney("NaN", "CNY")).toBe("—");
    expect(formatLibraryMoney("120.5", "USDT")).toBe("+120.50 USDT");
    expect(formatLibraryMoney("120.5", "UNKNOWN")).toBe("+120.50 UNKNOWN");
    expect(formatLibraryMoney("120.5", "")).toBe("+120.50 币种待核对");
    expect(formatLibraryMoney("1", "invalid")).toBe("+1.00 INVALID");
    expect(formatLibraryMoney(null, "INVALID")).toBe("数据待补齐");
    expect(formatLibraryMoney("1", "EUR")).toBe("+€1.00");
    expect(formatLibraryMoney("0", "USDT", "always")).toBe("+0.00 USDT");
    expect(formatLibraryMoney("1", "USDT", "auto")).toBe("1.00 USDT");
    expect(formatLibraryMoney("1e999999999", "CNY")).toBe("—");
    expect(formatLibraryNumber("-0.001")).toBe("0.00");
    expect(formatLibraryNumber("-1000.005")).toBe("-1,000.01");
    expect(libraryMoneyClass("")).toBeUndefined();
    expect(libraryMoneyClass("NaN")).toBeUndefined();
  });
});
