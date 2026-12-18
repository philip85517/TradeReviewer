import { afterEach, describe, expect, it, vi } from "vitest";

const original = (value: string | null, currency: string) => {
  if (value === null) return "数据待补齐";
  return new Intl.NumberFormat("zh-CN", { style: "currency", currency, maximumFractionDigits: 2, signDisplay: "always" }).format(Number(value));
};

afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); });

describe("library money contract", () => {
  it("keeps nonzero and invalid inputs unchanged across currencies", async () => {
    const { formatLibraryMoney } = await import("./library-money");
    for (const currency of ["CNY", "HKD", "USD", "JPY", "usd"]) {
      for (const value of [null, "1234.56", "-12.34", "", "NaN", "Infinity", "-Infinity", "1.235"]) {
        expect(formatLibraryMoney(value, currency)).toBe(original(value, currency));
      }
      for (const value of ["0", "-0", "0.0037", "-0.0037"]) {
        expect(formatLibraryMoney(value, currency)).toBe(original("0", currency).slice(1));
      }
    }
    expect(formatLibraryMoney(null, "INVALID")).toBe("数据待补齐");
    expect(() => formatLibraryMoney("1", "INVALID")).toThrow(RangeError);
    expect(() => original("1", "INVALID")).toThrow(RangeError);
  });
  it("keeps independently checked golden amounts", async () => {
    const { formatLibraryMoney } = await import("./library-money");
    expect(formatLibraryMoney("12.34", "CNY")).toBe("+¥12.34");
    expect(formatLibraryMoney("-12.34", "USD")).toBe("-US$12.34");
    expect(formatLibraryMoney("0", "HKD")).toBe("HK$0.00");
    expect(formatLibraryMoney("0.005", "CNY")).toBe("+¥0.01");
    expect(formatLibraryMoney("-0.005", "CNY")).toBe("-¥0.01");
  });
});

it("constructs common currency formatters lazily once and leaves other currencies uncached", async () => {
  const Native = Intl.NumberFormat;
  const construct = vi.spyOn(Intl, "NumberFormat").mockImplementation(function (locales, options) {
    return new Native(locales, options);
  } as typeof Intl.NumberFormat);
  const { formatLibraryMoney } = await import("./library-money");
  expect(formatLibraryMoney(null, "INVALID")).toBe("数据待补齐");
  expect(construct).toHaveBeenCalledTimes(0);
  for (const currency of ["CNY", "HKD", "USD"]) {
    formatLibraryMoney("1", currency);
    formatLibraryMoney("-0.0037", currency);
    formatLibraryMoney("2", currency);
  }
  expect(construct).toHaveBeenCalledTimes(3);
  formatLibraryMoney("1", "JPY");
  formatLibraryMoney("2", "JPY");
  formatLibraryMoney("1", "usd");
  formatLibraryMoney("2", "usd");
  expect(construct).toHaveBeenCalledTimes(7);
});
