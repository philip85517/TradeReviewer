import { describe, expect, it } from "vitest";
import { executeResearchDay, initialBook, validateModel, type ResearchQuote } from "./research-execution";

const model = {
  version: "sample-v1" as const,
  market: "CN-SH" as const,
  currency: "CNY",
  feeRate: "0.001",
  slippage: "0.01",
  sellTaxRate: "0",
};
const q = (extra: Partial<ResearchQuote> = {}): ResearchQuote => ({
  instrumentId: "A",
  open: "10",
  close: "11",
  lot: 100,
  maxVolume: 1000,
  status: "trading",
  actions: [],
  ...extra,
});

describe("research execution", () => {
  it("keeps Decimal accounting and books a buy", () => {
    const result = executeResearchDay(initialBook("100000"), [{ instrumentId: "A", quantity: 100 }], [q()], model);
    expect(result.cash).toBe("98988.99");
    expect(result.netAsset).toBe("100088.99");
    expect(result.holdings.A.quantity).toBe(100);
    expect(result.fills[0]).toMatchObject({ price: "10.1", fee: "1.01" });
  });
  it("applies split and dividend before a no-op hold", () => {
    const book = { ...initialBook("0.1"), cash: "0.1", holdings: { A: { quantity: 100, cost: "10" } } };
    const result = executeResearchDay(
      book,
      null,
      [
        q({
          actions: [
            { type: "split", factor: 2 },
            { type: "dividend", amount: "0.2", eligibleQuantity: 100 },
          ],
        }),
      ],
      model,
    );
    expect(result.holdings.A.quantity).toBe(200);
    expect(result.cash).toBe("20.1");
    expect(result.holdings.A.cost).toBe("5");
  });
  it("does not trade suspended quotes and expires the remainder", () => {
    const result = executeResearchDay(
      initialBook("1000"),
      [{ instrumentId: "A", quantity: 100 }],
      [q({ status: "suspended" })],
      model,
    );
    expect(result.fills).toHaveLength(0);
    expect(result.orders.at(-1)).toMatchObject({ status: "expired", reason: "suspended" });
  });
  it("validates market currency and rejects invalid models", () => {
    expect(() => validateModel({ ...model, currency: "USD" })).toThrow(/currency/);
  });
});

const free = { ...model, feeRate: "0", slippage: "0" };
const buy = [{ instrumentId: "A", quantity: 100 }];

it("keeps the last trustworthy mark only for suspension, never trades missing quotes or delisting", () => {
  const bought = executeResearchDay(initialBook("10000"), buy, [q()], free);
  const suspended = q({ status: "suspended", open: undefined, close: undefined });
  const day = executeResearchDay(bought, [], [suspended], free);
  expect(day.holdings.A).toMatchObject({ mark: "11", cost: "10", staleDays: 1 });
  expect(day.netAsset).toBe("10100");
  expect(day.fills).toEqual([]);
  expect(day.orders[0].reason).toBe("suspended");
  for (const quote of [q({ open: undefined }), q({ close: undefined }), q({ status: "delisted" })]) {
    expect(() => executeResearchDay(bought, null, [quote], free)).toThrow();
  }
  expect(() => executeResearchDay(bought, null, [], free)).toThrow();
  expect(executeResearchDay(initialBook("1010"), buy, [q()], model).fills).toHaveLength(0);
});

it("scales proportionally and allocates a spare lot by ID, sells before buys and expires constrained orders", () => {
  const quotes = [q({ instrumentId: "B" }), q()];
  const both = quotes.map(({ instrumentId }) => ({ instrumentId, quantity: 200 }));
  const book = executeResearchDay(initialBook("3000"), both, quotes, free);
  expect(book.holdings.A.quantity).toBe(200);
  expect(book.holdings.B.quantity).toBe(100);
  expect(book.cash).toBe("0");
  const rotate = executeResearchDay(book, [{ instrumentId: "B", quantity: 300 }], quotes, free);
  expect(rotate.fills.map((f) => f.side)).toEqual(["sell", "buy"]);
  expect(rotate.holdings.B.quantity).toBe(300);
  const blocked = executeResearchDay(
    book,
    [],
    [q({ status: "limit-down" }), q({ instrumentId: "B", maxVolume: 0 })],
    free,
  );
  expect(blocked.fills).toEqual([]);
  expect(blocked.orders.map((o) => o.reason)).toEqual(["limit-down", "liquidity"]);
  expect(executeResearchDay(initialBook("1000"), buy, [q({ status: "limit-up" })], free).fills).toEqual([]);
  expect(executeResearchDay(initialBook("1000"), buy, [q({ open: "11" })], free).orders[0].reason).toBe(
    "insufficient-cash",
  );
});
