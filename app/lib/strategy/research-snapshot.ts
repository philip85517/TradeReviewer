import "server-only";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { historyIndex, type ResearchSource } from "../market/research-history";
import { researchWindow, strictInstant, type ResearchTerm } from "../market/research-calendar";

type SnapshotRequest = {
  t0: string;
  term: ResearchTerm;
  allowPartial: boolean;
  warmup: number;
  requireFundamentals?: boolean;
  exclude?: string[];
};

function assess(source: ResearchSource, request: SnapshotRequest, index: ReturnType<typeof historyIndex>) {
  const { t0, term, allowPartial, warmup, requireFundamentals } = request;
  const window = researchWindow(source.calendar, t0, term, allowPartial);
  if (!Number.isSafeInteger(warmup) || warmup < 1) throw new Error("Invalid warmup");
  const gaps: Array<{ id: string; reason: string }> = [];
  const start = index.sessions.findIndex((s) => s.date === window.start);
  const visible = index.projection(t0, [], warmup, gaps);
  const excluded = [...new Set(request.exclude)].sort();
  for (const [id, row] of Object.entries(visible)) {
    if (row.series.length !== warmup) gaps.push({ id, reason: "missing complete warmup" });
    const last = row.series.at(-1);
    if (requireFundamentals && (!last?.totalCap || !last.turnover))
      gaps.push({ id, reason: "missing historical total capitalization or reported turnover" });
  }
  const eligible = Object.keys(visible).filter((id) => !excluded.includes(id));
  // Calendar coverage alone is not proof that the data batch reaches the
  // same endpoint. Individual holes inside the batch block the affected day.
  while (window.dates.length && !index.hasMarketData(window.dates.at(-1)!, eligible)) {
    if (!allowPartial) throw new Error("Insufficient market data coverage");
    window.partial = true;
    window.dates.pop();
  }
  window.actualEnd = window.dates.at(-1) ?? window.start;
  const quality = {
    reproducible: true,
    knowledge: source.kind,
    universe: source.universe,
    execution: source.kind,
    excluded,
    gaps,
    warmupStart: index.sessions[start - warmup + 1]?.date,
  };
  return { window, quality, gaps, eligible };
}

export function inspectHistory(source: ResearchSource, request: SnapshotRequest) {
  return assess(source, request, historyIndex(source));
}

function digest(payload: string) {
  return createHash("sha256").update(payload).digest("hex");
}

function prepare(source: ResearchSource, request: SnapshotRequest) {
  const { window, quality, gaps, eligible } = inspectHistory(source, request);
  if (
    !eligible.length ||
    gaps.some((g) => !quality.excluded.includes(g.id)) ||
    quality.excluded.some((id) => !gaps.some((g) => g.id === id))
  )
    throw new Error("Missing historical inputs or invalid explicit exclusions");
  const payload = JSON.stringify({ format: 1, source, request, window, quality });
  return { id: digest(payload), payload, window, quality };
}

export function previewSnapshot(source: ResearchSource, request: SnapshotRequest) {
  const { id, payload } = prepare(source, request);
  return { id, snapshot: decode(payload, id) };
}

export function lockSnapshot(db: DatabaseSync, source: ResearchSource, request: SnapshotRequest) {
  const { id, payload, window, quality } = prepare(source, request);
  db.prepare(
    "insert into strategy_research_snapshots(id,payload_json) values (?,?) on conflict(id) do nothing",
  ).run(id, payload);
  return { id, window, quality };
}

type Manifest = { format: number; source: ResearchSource; request: SnapshotRequest } & Pick<
  ReturnType<typeof assess>,
  "window" | "quality"
>;

function decode(payload: string, id: string) {
  if (digest(payload) !== id) throw new Error("Invalid snapshot digest");
  const { format, source, request, quality, window } = JSON.parse(payload) as Manifest;
  if (format !== 1) throw new Error("Unsupported snapshot");
  const index = historyIndex(source);
  const { market, currency, executionVersion } = source;
  // An intraday T0 can skip a close before the first executable session.
  // Late publications and membership changes can rewrite the visible prefix.
  const start = index.sessions.findIndex((s) => s.date === window.start);
  const closes = new Map(index.sessions.map((s) => [s.date, s.closeAt]));
  const appendOnlyBars =
    start >= 0 &&
    window.dates.every((date, i) => date === index.sessions[start + i + 1]?.date) &&
    source.instruments.every(({ membership, bars, openings }) =>
      membership.length === 1 &&
      membership[0].effective <= index.sessions[0].date &&
      strictInstant(membership[0].publicAt) <= index.sessions[0].close &&
      bars.every((bar) => bar.publicAt === closes.get(bar.tradingDate)) &&
      openings.every((o) => Array.isArray(o.actions) && o.actions.length === 0),
    );
  function view(at: string, limit?: number) {
    return index.projection(at, quality.excluded, limit);
  }
  // Never seed an indicator from a partial first week. A calendar that
  // starts after Monday needs an earlier boundary before its first usable week.
  function weeklyLength(date: string) {
    const first = index.sessions[0];
    const skip = new Date(first.date).getUTCDay() === 1 ? 0 : index.sessions.findIndex((s) => s.weekEnd) + 1;
    const length = index.sessions.findIndex((s) => s.date === date) + 1 - skip;
    if (length < 1) throw new Error("Incomplete weekly history");
    return length;
  }
  function day(revision: number) {
    const date = window.dates[revision - 1];
    const session = index.sessions.find((s) => s.date === date);
    if (!session) throw new Error("Outside locked research window");
    return {
      date,
      at: session.closeAt,
      quotes: (ids: string[]) =>
        ids.map((instrumentId) => {
          if (quality.excluded.includes(instrumentId)) throw new Error("Excluded instrument");
          const { opening, close } = index.tradingDay(instrumentId, date);
          const { open, lot, maxVolume, status, actions } = opening;
          return { instrumentId, open, lot, maxVolume, status, actions: structuredClone(actions), close };
        }),
    };
  }
  Object.freeze(request.exclude);
  Object.freeze(request);
  Object.freeze(window.dates);
  Object.freeze(window);
  Object.freeze(quality.excluded);
  quality.gaps.forEach(Object.freeze);
  Object.freeze(quality.gaps);
  Object.freeze(quality);
  return Object.freeze({
    view,
    day,
    weeklyLength,
    appendOnlyBars,
    market,
    currency,
    executionVersion,
    request,
    window,
    quality,
  });
}

// HTTP closes the connection after each request. Keep at most one decoded
// immutable manifest across requests. A new connection must still supply the
// exact bytes previously verified by decode, never just the same row id.
// No cursor, portfolio state or as-of projection is shared.
let recent: { id: string; payload: string; index: ReturnType<typeof decode> } | undefined;
const cache = new WeakMap<DatabaseSync, { id: string; index: ReturnType<typeof decode> }>();
/** Internal ledger capability. The only public historical reader is readAsOf. */
export function ledgerSnapshot(db: DatabaseSync, id: string) {
  const last = cache.get(db);
  const row = db.prepare("select rowid from strategy_research_snapshots where id=?").get(id);
  if (!row) throw new Error("Unknown snapshot");
  if (last?.id === id) return last.index;
  const payload = db
    .prepare("select payload_json from strategy_research_snapshots where id=?")
    .get(id)!.payload_json;
  const index = recent?.id === id && recent.payload === payload ? recent.index : decode(String(payload), id);
  recent = { id, payload: String(payload), index };
  cache.set(db, { id, index });
  return index;
}

export function readAsOf(db: DatabaseSync, id: string, at: string, runId?: string) {
  const snapshot = ledgerSnapshot(db, id);
  let frontier = snapshot.request.t0;
  if (runId !== undefined) {
    const run = db
      .prepare("select revision from strategy_research_runs where id=? and snapshot_id=?")
      .get(runId, id);
    if (!run) throw new Error("Snapshot does not belong to run");
    if (run.revision) frontier = snapshot.day(Number(run.revision)).at;
  }
  if (strictInstant(at) > strictInstant(frontier)) throw new Error("Beyond committed knowledge cutoff");
  return snapshot.view(at);
}
