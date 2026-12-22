import { afterEach, describe, expect, it, vi } from "vitest";
import { readLiveFillPage } from "./live-index-store";

const catalog = JSON.stringify({ instruments: [], rows: [], stocks: [], order: [], markets: [], accounts: [] });

function bodyWithPages() {
  const rows = Array.from({ length: 101 }, (_, index) => ({
    id: String(index + 1), instrumentId: "US:AAA", accountId: "A",
    tradingDate: index < 50 ? "2026-01-01" : index < 100 ? "2026-01-02" : "2026-01-03",
    side: "buy" as const, quantity: "1", price: "1", fee: null,
    currency: "USD", feeCurrency: "USD", episodeIds: [`episode-${index + 1}`],
  }));
  return [catalog, ...Array.from({ length: 3 }, (_, page) => JSON.stringify({
    page: page + 1, total: rows.length, rows: rows.slice(page * 50, (page + 1) * 50),
  }))].join("\n");
}

afterEach(() => vi.restoreAllMocks());

describe("live fill range reads", () => {
  it("reuses one publication's filtered range across pages", () => {
    const body = bodyWithPages();
    const publication = {};
    const parse = vi.spyOn(JSON, "parse");
    const filter = vi.spyOn(Array.prototype, "filter");
    const flatMap = vi.spyOn(Array.prototype, "flatMap");
    expect(readLiveFillPage(body, 1, { from: "2026-01-01", to: "2026-01-02" }, publication)?.total).toBe(100);
    const firstReadCount = parse.mock.calls.length;
    const firstFilterCount = filter.mock.calls.length;
    const firstFlatMapCount = flatMap.mock.calls.length;
    expect(readLiveFillPage(body, 2, { from: "2026-01-01", to: "2026-01-02" }, publication)?.rows).toHaveLength(50);
    expect(parse).toHaveBeenCalledTimes(firstReadCount);
    expect(filter).toHaveBeenCalledTimes(firstFilterCount);
    expect(flatMap).toHaveBeenCalledTimes(firstFlatMapCount);
  });

  it("keeps deep descending pages equivalent to the published order", () => {
    const body = bodyWithPages();
    const publication = {};
    const parse = vi.spyOn(JSON, "parse");
    readLiveFillPage(body, 1, { descending: true }, publication);
    const firstReadCount = parse.mock.calls.length;
    const result = readLiveFillPage(body, 3, { descending: true }, publication);
    expect(parse).toHaveBeenCalledTimes(firstReadCount);
    expect(result).toMatchObject({ page: 3, total: 101 });
    expect(result?.rows.map(row => row.id)).toEqual(["1"]);
  });
});
