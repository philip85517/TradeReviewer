import { describe, expect, it } from "vitest";
import { readLiveFillPage } from "./live-index-store";

const body = [
  JSON.stringify({ instruments: [], rows: [], stocks: [], order: [], markets: [], accounts: [] }),
  JSON.stringify({
    page: 1,
    total: 2,
    rows: [
      { id: "a", instrumentId: "US:AAA", accountId: "A", tradingDate: "2026-01-01", side: "buy", quantity: "1", price: "1", fee: null, currency: "USD", feeCurrency: "USD", episodeIds: ["episode-a"] },
      { id: "b", instrumentId: "US:AAA", accountId: "A", tradingDate: "2026-01-02", side: "sell", quantity: "2", price: "2", fee: null, currency: "USD", feeCurrency: "USD", episodeIds: ["episode-b"] },
    ],
  }),
].join("\n");

function publicationBody(price: string, episodePrefix: string) {
  const rows = Array.from({ length: 51 }, (_, index) => ({
    id: `${episodePrefix}-${index}`,
    instrumentId: "US:AAA",
    accountId: "A",
    tradingDate: index === 0 ? "2026-01-01" : index === 50 ? "2026-01-02" : "2026-01-03",
    side: "buy" as const,
    quantity: "1",
    price,
    fee: null,
    currency: "USD",
    feeCurrency: "USD",
    episodeIds: [`${episodePrefix}-episode-${index}`],
  }));
  return [
    JSON.stringify({ instruments: [], rows: [], stocks: [], order: [], markets: [], accounts: [] }),
    JSON.stringify({ page: 1, total: rows.length, rows: rows.slice(0, 50) }),
    JSON.stringify({ page: 2, total: rows.length, rows: rows.slice(50) }),
  ].join("\n");
}

describe("readLiveFillPage publication cache", () => {
  it("does not let a returned filtered page mutate the cached publication", () => {
    const publication = {};
    const first = readLiveFillPage(body, 1, { from: "2026-01-02", to: "2026-01-02" }, publication)!;
    first.rows[0].quantity = "changed";
    first.rows[0].episodeIds.push("changed");
    first.episodeIds!.push("changed");

    const second = readLiveFillPage(body, 1, { from: "2026-01-02", to: "2026-01-02" }, publication)!;
    expect(second).toMatchObject({
      page: 1,
      total: 1,
      episodeIds: ["episode-b"],
      rows: [{ id: "b", quantity: "2", episodeIds: ["episode-b"] }],
    });
  });

  it("keeps decoded fills scoped to the publication identity and rejects a damaged tail", () => {
    const bodyA = publicationBody("1", "A");
    const bodyB = publicationBody("2", "B");
    const firstPublication = {};
    const secondPublication = {};
    const range = { from: "2026-01-01", to: "2026-01-01" };
    const first = readLiveFillPage(bodyA, 1, range, firstPublication)!;
    const second = readLiveFillPage(bodyB, 1, range, secondPublication)!;
    expect(first.rows[0]).toMatchObject({ id: "A-0", price: "1", episodeIds: ["A-episode-0"] });
    expect(second.rows[0]).toMatchObject({ id: "B-0", price: "2", episodeIds: ["B-episode-0"] });

    const switched = readLiveFillPage(bodyB, 1, range, firstPublication)!;
    expect(switched.rows[0]).toMatchObject({ id: "B-0", price: "2" });

    const damagedTail = bodyB.slice(0, bodyB.lastIndexOf("\n") + 1) + "{}";
    expect(readLiveFillPage(damagedTail, 1, range, firstPublication)).toBeNull();

    const recovered = readLiveFillPage(bodyB, 1, range, firstPublication)!;
    expect(recovered.rows[0]).toMatchObject({ id: "B-0", price: "2" });

    const rereadA = readLiveFillPage(bodyA, 1, range, firstPublication)!;
    expect(rereadA.rows[0]).toMatchObject({ id: "A-0", price: "1", episodeIds: ["A-episode-0"] });
  });
});
