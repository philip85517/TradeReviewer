import { describe, expect, it } from "vitest";

import { DEFAULT_SHARED_SCOPE, type SharedScope } from "../../lib/reviews/shared-scope";
import { defaultFullRequest } from "../../lib/home/full-contracts";
import { fullLibraryParameters } from "../home/full-client";
import {
  liveBrowseHref,
  readLiveBrowse,
} from "./live-browse-url";
import { DEFAULT_TRADE_LIBRARY_BROWSE_STATE } from "./library-browse-state";

const liveScope = (overrides: Partial<SharedScope> = {}): SharedScope => ({
  ...DEFAULT_SHARED_SCOPE,
  reportCurrency: "CNY",
  ...overrides,
});

describe("live browse URL protocol", () => {
  it("keeps native currency and source position together through a homepage handoff and reload", () => {
    const request = defaultFullRequest("2026-12-21");
    request.selection.nativeCurrency = "USD";
    const item = { instrumentId: "US:ONE", accountId: "A", market: "US" as const, currency: "USD" };
    const params = fullLibraryParameters(request, ["A"], item);
    const { browse, reportCurrency } = readLiveBrowse(Object.fromEntries(params));
    expect(reportCurrency).toBe("CNY");
    expect(browse.roomFilters).toMatchObject({ currencies: ["USD"], instrumentIds: ["US:ONE"] });
    const href = liveBrowseHref(`/trades?${params}`, { ...DEFAULT_TRADE_LIBRARY_BROWSE_STATE, ...browse },
      liveScope({ accountIds: ["A"] }), request.currentPeriod);
    const restored = readLiveBrowse(Object.fromEntries(new URL(href, "http://localhost").searchParams));
    expect(restored.browse.roomFilters).toEqual(browse.roomFilters);
    const day = fullLibraryParameters(request, ["A"], undefined, "2026-12-08");
    expect(readLiveBrowse(Object.fromEntries(day)).browse.roomFilters).toMatchObject({ currencies: ["USD"], instrumentIds: [] });
    expect(fullLibraryParameters(request, ["A"], { ...item, currency: "CNY" }).has("localCurrencies")).toBe(false);
  });

  it("keeps homepage source fields for fullLibraryEntry and reads only page-local state", () => {
    const result = readLiveBrowse({
      accounts: JSON.stringify(["示例券商 · 尾号9001"]),
      market: "CN",
      instrument: "600660",
      browseMarket: "CN-SH",
      localAccounts: JSON.stringify([]),
      q: " 招商 ",
      sort: "net-profit",
      page: "2",
      currency: "HKD",
    });

    expect(result.browse).toMatchObject({
      market: "CN-SH",
      accounts: [],
      account: "all",
      query: "招商",
      sort: "net-profit",
      stockPage: 2,
    });
    expect(result.reportCurrency).toBe("HKD");
  });

  it("keeps fill dates and order distinct from an explicit grouped view and its closing range", () => {
    const fields = {fillRange: {from: "2026-10-08", to: "2026-10-08"}, fillPage: 2, fillDescending: true, showFills: false};
    const state = {...DEFAULT_TRADE_LIBRARY_BROWSE_STATE, mode: "stocks" as const, ...fields};
    const href = liveBrowseHref("/trades", state, liveScope(), null);
    expect(readLiveBrowse(Object.fromEntries(new URL(href, "http://localhost").searchParams)).browse)
      .toEqual({mode: "stocks", ...fields});
    expect(readLiveBrowse({fillPage: "-1", fillFrom: "2026-02-30", fillTo: "2026-03-06"}).browse).toEqual({});
    expect(readLiveBrowse({tab: "fills", fillOrder: "desc"}).browse).toMatchObject({mode: "stocks", showFills: true, fillDescending: true});
    expect(liveBrowseHref("/trades", {...DEFAULT_TRADE_LIBRARY_BROWSE_STATE, fillDescending: true}, liveScope(), null))
      .toBe("/trades?tab=fills&fillOrder=desc");
    const queueHref = liveBrowseHref("/trades", {...DEFAULT_TRADE_LIBRARY_BROWSE_STATE, mode: "queue", showFills: true, fillDescending: true}, liveScope(), null);
    expect(new URL(queueHref, "http://localhost").searchParams.get("mode")).toBe("queue");
    expect(new URL(queueHref, "http://localhost").searchParams.has("tab")).toBe(false);
  });

  it("rejects object-shaped or unsafe values without throwing", () => {
    const result = readLiveBrowse({
      localAccounts: JSON.stringify({ account: "wrong" }),
      localInstrument: "bad\u0000value",
      year: "2026-01",
      page: "0",
      currency: "JPY",
    });

    expect(result.browse).toEqual({});
    expect(result.notice).toContain("无效");
    expect(result.reportCurrency).toBe("CNY");
    expect(readLiveBrowse({ localAccounts: JSON.stringify(["示例券商 · 尾号9001"]) }).browse.accounts)
      .toEqual(["示例券商 · 尾号9001"]);
  });

  it("uses the empty-query fast path and preserves source scope and range", () => {
    expect(liveBrowseHref("/trades", DEFAULT_TRADE_LIBRARY_BROWSE_STATE, liveScope(), null)).toBe("/trades");
    expect(liveBrowseHref("/trades", DEFAULT_TRADE_LIBRARY_BROWSE_STATE, liveScope({ reportCurrency: "original" }), null))
      .toBe("/trades?currency=original");

    const href = liveBrowseHref(
      "/trades?accounts=%5B%22old%22%5D&market=CN&instrument=600660&returnTo=%2Fhome&rangeMode=custom&from=2026-01-01&to=2026-01-31",
      {
        ...DEFAULT_TRADE_LIBRARY_BROWSE_STATE,
        market: "CN-SH",
        query: "600660",
        sort: "oldest",
        roomFilters: {
          assetCategory: "all",
          assetType: "all",
          query: "",
          instrumentIds: ["600660"],
          markets: [],
          currencies: [],
          reviewStatuses: [],
        },
      },
      liveScope({ accountIds: ["示例券商 · 尾号9001"], reportCurrency: "HKD" }),
      { from: "2026-02-01", to: "2026-02-28" },
    );

    const params = Object.fromEntries(new URL(href, "http://localhost").searchParams);
    expect(params).toEqual({
      market: "CN", instrument: "600660", returnTo: "/home", accounts: '["示例券商 · 尾号9001"]',
      rangeMode: "custom", from: "2026-02-01", to: "2026-02-28", q: "600660",
      browseMarket: "CN-SH", localAccounts: "[]", sort: "oldest", currency: "HKD",
    });
    expect(readLiveBrowse(params).browse).toMatchObject({ query: "600660", accounts: [], sort: "oldest" });
    const resetHref = liveBrowseHref(href, DEFAULT_TRADE_LIBRARY_BROWSE_STATE, liveScope({ accountIds: ["示例券商 · 尾号9001"] }), null);
    expect(resetHref).not.toContain("market=CN");
    expect(resetHref).not.toContain("instrument=600660");
    expect(resetHref).not.toContain("from=2026-02-01");
  });
});
