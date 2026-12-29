import { expect, it } from "vitest";
import { auditHistoricalEvidence } from "./research-authorization";

const day = "2025-10-24";
const asOf = day + "T15:20:00+08:00";
const input = {
  query: { instrumentId: "x", market: "CN-SH", symbol: "600000", dates: [day] },
  batch: {
    source: "eastmoney",
    adjustment: "raw",
    fetchedAt: "2025-10-26T08:00:00Z",
    quotes: { rc: 0, data: { market: 1, code: "600000", klines: [day + ",9,10,11,8,2,1999.50"] } },
    capital: {
      lngbbd: [
        { SECUCODE: "600000.SH", SECURITY_CODE: "600000", END_DATE: day + " 00:00:00", TOTAL_SHARES: 1000 },
      ],
    },
    authorized: true,
    publicAt: asOf,
  },
} as const;

it("requires independent evidence for each source even with claimed authorization and publication", () => {
  const report = auditHistoricalEvidence(input, asOf);
  expect(report.runnable).toBe(false);
  expect(report.observations.map((r) => [r.source, r.issues])).toEqual([
    ["eastmoney", ["authorization", "publicAt", "revisionEvidence"]],
    ["eastmoney/lngbbd", ["authorization", "publicAt", "revisionEvidence"]],
  ]);
});

const file = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const rawSha256 = "669af26887be8c5f4eee71667522e92e1f3688a31ac1e3917d0c97c65befc22b";
const proof = {
  source: "eastmoney",
  tradingDate: day,
  effectiveAt: day + "T15:00:00+08:00",
  grant: { document: file, validFrom: "2025-01-01T00:00:00Z", validUntil: "2099-01-01T00:00:00Z" },
  revisions: [
    { id: "v1", publicAt: asOf, document: file, rawSha256 },
    { id: "v2", publicAt: "2025-10-25T10:00:00+08:00", document: file, rawSha256: "a".repeat(64) },
  ],
};
const bundle = { ...input, evidence: [proof], documents: { [file]: "YWJj" }, approved: true };

it("binds document bytes and raw content and checks the revision at the inclusive publication boundary", () => {
  const check = (when: string) => auditHistoricalEvidence(bundle, when).observations[0];
  expect(check(asOf).issues).toEqual(["manualReview"]);
  expect(check("2025-10-24T07:19:59.999Z").issues).toContain("notPublicAtCutoff");
  expect(check("2025-10-25T02:00:00Z").issues).toContain("revisionMismatch");
  expect(
    auditHistoricalEvidence({ ...bundle, documents: { [file]: "YQ==" } }, asOf).observations[0].issues,
  ).toContain("documentMismatch");
});

it("returns a trace of the claimed revision without promoting it or exposing documents", () => {
  const report = auditHistoricalEvidence(bundle, asOf);
  expect(report.observations[0]).toMatchObject({
    claimed: {
      effectiveAt: proof.effectiveAt,
      grantDocument: file,
      selected: { id: "v1", document: file, publicAt: asOf },
    },
    issues: ["manualReview"],
  });
  expect(JSON.stringify(report)).not.toContain("YWJj");
  expect(report.evidenceVerified).toBe(false);
  expect(() => auditHistoricalEvidence({ ...bundle, evidence: [proof, proof] }, asOf)).toThrow("重复证据");
  expect(() =>
    auditHistoricalEvidence({ ...bundle, evidence: [{ ...proof, source: "tencent" }] }, asOf),
  ).toThrow("没有对应");
});

it("checks the announced Shanghai schedule without granting rights to individual quotes", () => {
  const report = auditHistoricalEvidence(input, asOf);
  expect(report.exchangeSchedule).toMatchObject([
    { date: day, status: "scheduled", announcedOn: "2024-12-23" },
  ]);
  expect(report.evidenceVerified).toBe(false);
  expect(auditHistoricalEvidence(input, "2024-12-23T12:00:00+08:00").exchangeSchedule[0].status).toBe(
    "unverified",
  );
  const query = {
    ...input.query,
    dates: ["2023-10-06", "2023-10-09", "2024-02-09", "2024-06-15", "2025-10-08", day, "2026-01-05"],
  };
  expect(
    auditHistoricalEvidence({ ...input, query }, asOf).exchangeSchedule.map((row) => row.status),
  ).toEqual(["closed", "scheduled", "closed", "closed", "closed", "scheduled", "unverified"]);
});

it("compares only disclosed, date-matched issuer capital without backdating evidence", () => {
  const compare = (at: string) => auditHistoricalEvidence(input, at).issuerCapital;
  expect(compare(asOf)).toEqual([]);
  expect(compare("2025-10-25T15:59:59.999Z")).toEqual([]);
  expect(compare("2025-10-25T16:00:00Z")).toMatchObject([
    { date: day, shares: "33305769783", comparison: "mismatch", eligible: false },
  ]);
});

it("separates later exact checks from earlier capital known by both the row date and the audit cutoff", () => {
  const query = { ...input.query, dates: ["2024-06-14", "2025-10-17", day] };
  const audit = (at: string) => auditHistoricalEvidence({ ...input, query }, at);
  const before = audit("2025-10-18T15:59:59.999Z");
  expect(before.issuerCapital).toEqual([]);
  expect(before.latestKnownCapital.at(-1)).toMatchObject({ basisDate: "2025-10-15" });
  const after = audit("2025-10-18T16:00:00Z");
  expect(after.issuerCapital).toMatchObject([
    { date: "2025-10-17", comparison: "missing", reportedOn: "2025-10-18", eligible: false },
  ]);
  expect(after.latestKnownCapital).toMatchObject([
    { date: "2024-06-14", basisDate: "2024-03-31", ageDays: 75, shares: "29352177224" },
    { date: "2025-10-17", basisDate: "2025-10-13", ageDays: 4, shares: "31828841478" },
    { date: day, basisDate: "2025-10-17", ageDays: 7, shares: "32693020951", eligible: false },
  ]);
  expect(audit("2025-10-26T00:00:00+08:00").latestKnownCapital).toEqual(after.latestKnownCapital);
  expect(after.missingFields[0].missing).toContain("datedShares");
  expect(after.runnable).toBe(false);
});

it("keeps later SSE cross-checks separate from the evidence and original missing fields", () => {
  const readAt = "2025-10-27T08:00:00Z";
  const added = {
    ...input,
    sseDailyDisplays: [
      { symbol: "600000", tradingDate: day, readAt, unit: "万元", close: "10", low: "8", turnover: "0.2", totalCap: "1" },
    ],
  } as const;
  expect(auditHistoricalEvidence(added, asOf)).toEqual({
    ...auditHistoricalEvidence(input, asOf),
    sseComparisons: [],
  });
  const { sseComparisons, ...rest } = auditHistoricalEvidence(added, readAt);
  expect(sseComparisons).toMatchObject([{ eligible: false, turnover: { within50Cny: true } }]);
  expect(rest).toEqual(auditHistoricalEvidence(input, readAt));
});

it("keeps listing warnings, suspension and planned removal separate from verified membership", () => {
  const query = {
    instrumentId: "CN-SH:600220",
    market: "CN-SH",
    symbol: "600220",
    dates: ["2024-06-13", "2024-06-14"],
  } as const;
  const batch = {
    ...input.batch,
    quotes: { rc: 0, data: { market: 1, code: "600220", klines: [] } },
    capital: { lngbbd: [] },
  };
  const at = (time: string) => auditHistoricalEvidence({ query, batch }, time);
  expect(at("2024-06-14T16:00:00+08:00").listingNotices?.notices.map((n) => n.kind)).toEqual([
    "riskWarning",
    "riskWarning",
  ]);
  expect(at("2024-06-14T16:00:00Z").listingNotices?.notices.at(-1)).toMatchObject({
    kind: "suspension",
    startsOn: "2024-06-14",
  });
  const later = at("2024-07-05T00:00:00+08:00");
  expect(later.listingNotices?.notices.at(-1)).toMatchObject({
    kind: "delistingNotice",
    delistingOn: "2024-07-10",
  });
  expect(later.listingNotices?.eligible).toBe(false);
  expect(later.collectionGaps).toContain("historicalMembership");
  expect(later.evidenceVerified).toBe(false);
  expect(later.observations).toEqual([]);
  expect(auditHistoricalEvidence(input, asOf)).not.toHaveProperty("listingNotices");
});

it("flags daily evidence before Shanghai close, including equivalent instants with other offsets", () => {
  const check = (effectiveAt: string, publicAt: string) => {
    const evidence = [{ ...proof, effectiveAt, revisions: [{ ...proof.revisions[0], publicAt }] }];
    return auditHistoricalEvidence({ ...bundle, evidence }, asOf).observations[0].issues;
  };
  const early = "2025-10-24T06:59:59.999Z";
  const close = "2025-10-24T16:00:00+09:00";
  expect(check(early, early)).toEqual(["effectiveAt", "publicAt", "manualReview"]);
  expect(check(early, close)).toEqual(["effectiveAt", "manualReview"]);
  expect(check(close, early)).toEqual(["publicAt", "manualReview"]);
  expect(check(close, proof.effectiveAt)).toEqual(["manualReview"]);
});

it("rejects a daily bar on a known closure without assuming unknown schedules or restricting capital", () => {
  const dates = ["2022-10-01", "2025-10-08"];
  const { quotes, capital } = input.batch;
  const sample = {
    query: { ...input.query, dates },
    batch: {
      ...input.batch,
      quotes: {
        ...quotes,
        data: { ...quotes.data, klines: dates.map((date) => quotes.data.klines[0].replace(day, date)) },
      },
      capital: { lngbbd: [{ ...capital.lngbbd[0], END_DATE: "2025-10-08 00:00:00" }] },
    },
  };
  const evidence = auditHistoricalEvidence(sample, asOf).observations.map(({ source, tradingDate, rawSha256 }) => {
    const shares = source === "eastmoney/lngbbd";
    const effectiveAt = tradingDate + (shares ? "T00:00:00+08:00" : "T15:00:00+08:00");
    const publicAt = shares ? "2025-10-07T11:00:00+08:00" : effectiveAt;
    return {
      ...proof,
      source,
      tradingDate,
      effectiveAt,
      revisions: [{ ...proof.revisions[0], publicAt, rawSha256 }],
    };
  });
  const report = auditHistoricalEvidence({ ...sample, evidence, documents: bundle.documents }, asOf);
  expect(report.exchangeSchedule.map((s) => s.status)).toEqual(["unverified", "closed"]);
  expect(report.observations.map((o) => o.issues)).toEqual([
    ["manualReview"],
    ["effectiveAt", "manualReview"],
    ["manualReview"],
  ]);
  expect(report.evidenceVerified).toBe(false);
  expect(report.runnable).toBe(false);
});
