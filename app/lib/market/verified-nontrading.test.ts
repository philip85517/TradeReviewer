import { expect, it } from "vitest";
import { regularSessionRanges, verifiedSessionExclusion } from "./verified-nontrading";

const hk = { market: "HK", id: "HK:1357", symbol: "1357", name: "美图公司" };
const range = { startTime: "2026-03-25T01:30:00.000Z", endTime: "2026-03-30T07:59:59.999Z" };

it("preserves the last active and first resumed sessions on either side of a halt", () => {
  expect(regularSessionRanges(hk, range)).toEqual([
    { ...range, endTime: "2026-03-25T23:59:59.999Z" },
    { ...range, startTime: "2026-03-28T00:00:00.000Z" },
  ]);
  expect(regularSessionRanges(hk, { startTime: "2026-03-26T01:30:00.000Z", endTime: "2026-03-27T07:00:00.000Z" })).toEqual([]);
  for (const change of [{id:"US:1357"}, {symbol:"1358"}, {name:"other"}, {market:"US"}]) {
    expect(regularSessionRanges({ ...hk, ...change }, range)).toEqual([range]);
  }
});

it("keeps a partially traded halt day, and does not project a reused ticker into a different era", () => {
  const stock = { market: "US", id: "US:LFIN", symbol: "LFIN", name: "名称待行情源补充" };
  const history = { startDate: "2017-01-01", endDate: "2018-12-31" };
  const exclude = verifiedSessionExclusion(stock, history);
  expect(["2017-12-12", "2017-12-13", "2018-04-06", "2018-04-09", "2018-05-23", "2018-05-24"].map(d => exclude?.(d)))
    .toEqual([true, false, false, true, true, false]);
  expect(verifiedSessionExclusion(stock, { ...history, endDate: "2026-12-24" })).toBeUndefined();
});
