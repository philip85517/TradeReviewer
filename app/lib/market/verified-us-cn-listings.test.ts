import { describe, expect, it } from "vitest";
import { VERIFIED_US_CN_LISTINGS } from "./verified-us-cn-listings";

describe("verified US/CN listing manifest", () => {
  it("contains unique exact identities and same-day UTC opens", () => {
    expect(VERIFIED_US_CN_LISTINGS.length).toBeGreaterThan(0);
    const ids = new Set<string>();
    for (const item of VERIFIED_US_CN_LISTINGS) {
      expect(["US", "CN-SH", "CN-SZ"]).toContain(item.market);
      expect(item.symbol).toMatch(/^[A-Z0-9]+$/);
      expect(item.name.trim()).toBe(item.name);
      expect(item.listingDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(item.listingStartUtc).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:30:00\.000Z$/);
      expect(item.listingStartUtc.slice(0, 10)).toBe(item.listingDate);
      const id = `${item.market}:${item.symbol}`;
      expect(ids.has(id)).toBe(false);
      ids.add(id);
    }
  });

  it("pins independently checked modern issuer and exchange examples", () => {
    expect(VERIFIED_US_CN_LISTINGS.find((x) => x.symbol === "BILI")?.listingDate).toBe("2018-03-28");
    expect(VERIFIED_US_CN_LISTINGS.find((x) => x.symbol === "ADAG")?.listingDate).toBe("2021-02-09");
    expect(VERIFIED_US_CN_LISTINGS.find((x) => x.symbol === "XPEV")?.listingDate).toBe("2020-08-27");
    expect(VERIFIED_US_CN_LISTINGS.find((x) => x.symbol === "588000")?.listingDate).toBe("2020-11-16");
    expect(VERIFIED_US_CN_LISTINGS.find((x) => x.symbol === "300857")?.listingDate).toBe("2020-07-27");
  });
});
