import { createHash } from "node:crypto";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { isLegacyMarketDataJob, type MarketDataJob } from "./market-job-contract";

type Badge = { id: string; stamp: string; body: string; digest: string };
type Row = { id: string | null; rowKey: string; stamp: string | null; body: string | null; digest: string | null };

// The job index supplies both the original order and membership, even when a
// badge is absent. Only a miss may open the job's progress payload.
function rows(db: DatabaseSync) {
  return db.prepare(`
    SELECT j.id, CAST(j.rowid AS TEXT) AS rowKey, b.stamp, b.body, b.digest
    FROM market_data_jobs AS j INDEXED BY sqlite_autoindex_market_data_jobs_1
    LEFT JOIN live_market_badge AS b ON b.id = j.id
    ORDER BY j.id
  `).all() as Row[];
}

function sourceReader(db: DatabaseSync) {
  let byId: StatementSync | undefined;
  return ({ id, rowKey }: Row) => {
    // The original non-STRICT text primary key permits legacy NULLs.
    if (id === null) return db.prepare("SELECT progress_json FROM market_data_jobs WHERE rowid=?")
      .get(rowKey)?.progress_json;
    byId ??= db.prepare("SELECT progress_json FROM market_data_jobs WHERE id=?");
    return byId.get(id)?.progress_json;
  };
}

function parseJob(value: unknown): MarketDataJob {
  if (typeof value !== "string") throw Error("Invalid market data job");
  try { return JSON.parse(value); } catch { throw Error("Invalid market data job"); }
}

function project({ instrumentId, symbol, market, requestedAt, status, intervals }: MarketDataJob): MarketDataJob {
  return { instrumentId, symbol, market, requestedAt, status,
    intervals: intervals.map(({ interval, status, reason, archive }) => ({
      interval,
      status,
      ...(reason ? { reason } : {}),
      ...(archive ? { archive } : {}),
    })) };
}

function digest(id: string, stamp: string, body: string) {
  return createHash("sha256").update(JSON.stringify([id, stamp])).update(body).digest("hex");
}

function cached(row: Row) {
  const { id, stamp, body } = row;
  if (id === null || !stamp || !body || digest(id, stamp, body) !== row.digest) return;
  try {
    const job = parseJob(body);
    if (isLegacyMarketDataJob(job)) return job;
  } catch { return; }
}

export function marketBadgesReady(db: DatabaseSync): boolean {
  const source = sourceReader(db);
  return rows(db).every(row => {
    if (row.id !== null) return cached(row) !== undefined;
    // Legacy unkeyed records cannot be cached. Check only their own source.
    const value = source(row);
    try { return isLegacyMarketDataJob(project(parseJob(value))); }
    catch { return false; }
  });
}

/** Caller keeps the directory snapshot open. Reads never repair the cache. */
export function readMarketBadges(db: DatabaseSync): MarketDataJob[] {
  const source = sourceReader(db);
  // Keep the original parse-before-projection error order for malformed jobs.
  return rows(db).map(row => cached(row) ?? parseJob(source(row))).map(project);
}

function prepare(id: string, stamp: string, json: unknown): Badge | undefined {
  // Unreadable jobs still fail directory reads, but do not block trade indexing.
  let body: string;
  try {
    const badge = project(parseJob(json));
    if (!isLegacyMarketDataJob(badge)) return;
    body = JSON.stringify(badge);
  } catch { return; }
  return { id, stamp, body, digest: digest(id, stamp, body) };
}

export function prepareMarketBadges(db: DatabaseSync): Badge[] {
  const source = sourceReader(db);
  const badges: Badge[] = [];
  for (const row of rows(db)) {
    if (row.id === null || !row.stamp || cached(row)) continue;
    const badge = prepare(row.id, row.stamp, source(row));
    if (badge) badges.push(badge);
  }
  return badges;
}

/** A later write or replacement owns a different stamp, even within one second. */
export function publishMarketBadges(db: DatabaseSync, badges: readonly Badge[]) {
  if (!badges.length) return;
  const update = db.prepare("UPDATE live_market_badge SET body=?, digest=? WHERE id=? AND stamp=?");
  for (const { id, stamp, body, digest } of badges) update.run(body, digest, id, stamp);
}

export function putMarketBadge(db: DatabaseSync, id: string, progressJson: string) {
  const stamp = db.prepare("SELECT stamp FROM live_market_badge WHERE id=?").get(id)?.stamp;
  if (typeof stamp !== "string" || !stamp) return;
  const badge = prepare(id, stamp, progressJson);
  if (badge) publishMarketBadges(db, [badge]);
}
