import { listingDiagnostics } from "./research-listing-notices";
import { issuerDiagnostics } from "./research-issuer-capital";
import { publicActions } from "./research-public-actions";
import { createHash } from "node:crypto";
import { announcedSchedule } from "./research-sse-schedule";
import { compareSseDisplay, type SseDailyDisplay } from "./research-sse-comparison";
import { strictInstant } from "./research-calendar";
import { preflightDaily } from "./research-preflight";
import { assessTradingWeekWarmup } from "./research-warmup";

type Revision = { id: string; publicAt: string; document: string; rawSha256: string };
type Evidence = {
  source: string;
  tradingDate: string;
  effectiveAt: string;
  grant: { validFrom: string; validUntil: string; document: string };
  revisions: readonly Revision[];
};
type Input = {
  sseDailyDisplays?: readonly SseDailyDisplay[];
  evidence?: readonly Evidence[];
  documents?: Record<string, string>;
  query: Parameters<typeof preflightDaily>[0];
  batch: Parameters<typeof preflightDaily>[1];
};

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function indexRows({ query, batch }: Input) {
  const { quotes: payload } = batch;
  const symbol = query.market.slice(3).toLowerCase() + query.symbol;
  const quotes = new Map<string, unknown>();
  if (batch.source === "eastmoney") {
    const { data } = payload as { data: { klines: string[] } };
    for (const raw of data.klines) quotes.set(raw.split(",")[0], raw);
  } else if (batch.source === "tencent") {
    const { data } = payload as { data: Record<string, { day: string[][] }> };
    for (const raw of data[symbol].day) quotes.set(raw[0], raw);
  } else {
    const { rows, fetchedAt } = payload as { rows: { tradingDate: string }[]; fetchedAt: string };
    if (strictInstant(fetchedAt) > strictInstant(batch.fetchedAt)) throw new Error("行情采集晚于批次时间");
    for (const raw of rows) quotes.set(raw.tradingDate, raw);
  }
  const shares = new Map<string, unknown>();
  for (const raw of (batch.capital as { lngbbd: { END_DATE: string }[] }).lngbbd)
    shares.set(raw.END_DATE.slice(0, 10), raw);
  return { quotes, shares };
}

// Pins live outside the submitted bundle. Only add after independent review of
// entitlement, scope, original records, and the complete publication history.
const reviews: ReadonlyMap<string, string> = new Map();

function hasDocument(documents: Input["documents"], hash: string) {
  if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) return false;
  const content = documents?.[hash];
  if (!content || typeof content !== "string") return false;
  const bytes = Buffer.from(content, "base64");
  return bytes.toString("base64") === content && createHash("sha256").update(bytes).digest("hex") === hash;
}

function inspect(
  proof: Evidence,
  documents: Input["documents"],
  rawSha256: string,
  cutoff: number,
  fetched: number,
  now: number,
  dailySchedule: ReturnType<typeof announcedSchedule> | undefined,
) {
  const { grant, revisions } = proof;
  const issues = new Set<string>();
  if (
    !grant ||
    strictInstant(grant.validFrom) > fetched ||
    strictInstant(grant.validUntil) <= now ||
    fetched > now
  )
    issues.add("authorization");
  if (!hasDocument(documents, grant?.document)) issues.add("documentMismatch");
  const effective = strictInstant(proof.effectiveAt);
  const start = strictInstant(proof.tradingDate + "T00:00:00+08:00");
  // A completed daily bar cannot predate Shanghai close. This lower bound
  // neither proves publication nor applies to dated capital announcements.
  const earliest = dailySchedule ? start + 15 * 3_600_000 : start;
  if (
    dailySchedule?.status === "closed" ||
    effective < earliest ||
    effective >= start + 86_400_000 ||
    effective > cutoff
  )
    issues.add("effectiveAt");
  if (!Array.isArray(revisions) || !revisions.length)
    return { issues: [...issues, "publicAt", "revisionEvidence"], selected: undefined };
  const ids = new Set<string>();
  let previous = -Infinity;
  let selected: Revision | undefined;
  for (const rev of revisions) {
    const at = strictInstant(rev.publicAt);
    if (
      typeof rev.id !== "string" ||
      !rev.id.trim() ||
      ids.has(rev.id) ||
      at <= previous ||
      at > fetched ||
      typeof rev.rawSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(rev.rawSha256)
    )
      issues.add("revisionEvidence");
    if (!hasDocument(documents, rev.document)) issues.add("documentMismatch");
    if (dailySchedule && at < Math.max(earliest, effective)) issues.add("publicAt");
    if (at <= cutoff) selected = rev;
    previous = at;
    ids.add(rev.id);
  }
  if (!selected) issues.add("notPublicAtCutoff");
  else if (selected.rawSha256 !== rawSha256) issues.add("revisionMismatch");
  return { issues: [...issues], selected };
}

// Read-only diagnostics. Never manufacture a ResearchSource from this report.
export function auditHistoricalEvidence(input: Input, asOf: string, options: { warmup?: boolean } = {}) {
  const cutoff = strictInstant(asOf);
  const now = Date.now();
  const report = preflightDaily(input.query, input.batch);
  const raw = indexRows(input);
  const pending = new Map<string, Evidence>();
  for (const proof of input.evidence ?? []) {
    const key = JSON.stringify([proof.source, proof.tradingDate]);
    if (pending.has(key)) throw new Error("重复证据");
    pending.set(key, proof);
  }
  const { instrumentId, market, symbol, currency, fetchedAt } = report;
  const scope = {
    instrumentId,
    market,
    symbol,
    currency,
    fetchedAt,
    adjustment: input.batch.adjustment,
    purpose: "TradeReview/local-historical-research/v1",
  };
  const exchangeSchedule = report.rows.map(({ tradingDate }) => announcedSchedule(market, tradingDate, cutoff));
  const observations = report.rows.flatMap(
    ({ tradingDate, close, low, turnover, status, historicalShareBasis }, index) => {
      function record(source: string, values: Record<string, string | undefined>, row: unknown) {
        const fields = Object.keys(values).filter((k) => values[k] !== undefined);
        const rawSha256 = digest(row);
        const binding = { source, tradingDate, fields, rawSha256 };
        const key = JSON.stringify([source, tradingDate]);
        const proof = pending.get(key);
        if (!proof) return { ...binding, issues: ["authorization", "publicAt", "revisionEvidence"] };
        pending.delete(key);
        const { issues, selected } = inspect(
          proof,
          input.documents,
          rawSha256,
          cutoff,
          strictInstant(fetchedAt),
          now,
          source === report.source ? exchangeSchedule[index] : undefined,
        );
        const claimed = {
          effectiveAt: proof.effectiveAt,
          grantDocument: proof.grant?.document,
          selected: selected && {
            id: selected.id,
            publicAt: selected.publicAt,
            document: selected.document,
            rawSha256: selected.rawSha256,
          },
        };
        const fingerprint = digest({ scope, binding, values, proof });
        const review = reviews.get(fingerprint);
        if (!review) issues.push("manualReview");
        return { ...binding, claimed, fingerprint, review, issues };
      }
      return [
        ...(raw.quotes.has(tradingDate)
          ? [record(report.source, { close, low, turnover, status }, raw.quotes.get(tradingDate))]
          : []),
        ...(raw.shares.has(tradingDate)
          ? [record(report.capitalSource, { historicalShareBasis }, raw.shares.get(tradingDate))]
          : []),
      ];
    },
  );
  if (pending.size) throw new Error("证据没有对应的来源或原始行");
  // A later website lookup can flag discrepancies but cannot repair the original
  // observation, establish publication time or contribute to its approval.
  const comparisons = input.sseDailyDisplays;
  if (comparisons !== undefined && !Array.isArray(comparisons)) throw new Error("成交统计应为逐日列表");
  return {
    scope,
    asOf,
    observations,
    ...(comparisons === undefined ? {} : { sseComparisons: compareSseDisplay(report, comparisons, cutoff) }),
    publicActions: publicActions(symbol, market, asOf),
    ...issuerDiagnostics(report, cutoff),
    ...listingDiagnostics(report, cutoff),
    exchangeSchedule,
    ...(options.warmup ? { warmup: assessTradingWeekWarmup(report, cutoff) } : {}),
    missingFields: report.rows.map(({ tradingDate, missing }) => ({ tradingDate, missing })),
    collectionGaps: report.gaps,
    evidenceVerified: observations.length > 0 && observations.every((r) => !r.issues.length),
    runnable: false as const,
  };
}
