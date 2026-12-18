import { marketBadgesReady } from "./live-market-badges";
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withSqliteTransaction } from "../../../db/sqlite";
import { RecallEvidenceIndex } from "../recall/evidence-index";
import { hasResolvedLiveAccount } from "./library-account-directory";
import type { LiveIndexStatus } from "./live-index-contract";
import type { LiveDirectoryBootstrap } from "./sqlite-contracts";
import type { LiveFillPage } from "../trades/live-fills";

// Bump when the pairing rules, serialization or raw row mapping change.
const FORMAT = "live-pairs-v1/bootstrap-v1/effective-v1/directory-v3/source-scope-v6";
const LEASE_MS = 120_000;
export type LiveJob = {
  token: string;
  revision: string;
  phase: "queued" | "calculating" | "validating" | "failed" | "stale";
  expires: number;
};
export type LiveResult = {
  revision: string;
  updated_at: string;
  counts: string;
  bridge: string;
  body: string;
  digest: string;
};

export function liveIndexRevision(db: DatabaseSync): string {
  const identity = db.prepare(`
    SELECT h.instance,h.rule,h.facts_version,c.names_version
    FROM recall_evidence_head h,live_index_control c WHERE h.id=1 AND c.id=1
  `).get();
  if (!identity) throw Error("Missing index identity");
  const file = db.prepare("pragma database_list").get()?.file;
  return createHash("sha256").update(JSON.stringify([FORMAT, file, identity])).digest("hex");
}

export function liveDigest(row: Omit<LiveResult, "digest">): string {
  return createHash("sha256")
    .update(JSON.stringify([row.revision, row.updated_at, row.counts, row.bridge]))
    .update(row.body).digest("hex");
}

type DirectoryRow = Pick<LiveResult, "revision" | "bridge" | "body" | "digest">;

export function directoryDigest(revision: string, bridge: string, body: string) {
  return createHash("sha256").update(JSON.stringify([revision, bridge])).update(body).digest("hex");
}

/** The caller verifies the entire publication seal. Decode only the requested JSON line. */
export function readLiveFillPage(body: string, page: number): LiveFillPage | null {
  if (!Number.isSafeInteger(page) || page < 1) return null;
  let start = 0;
  for (let i = 0; i < page; i++) {
    const newline = body.indexOf("\n", start);
    if (newline < 0) return null;
    start = newline + 1;
  }
  const end = body.indexOf("\n", start);
  const result = JSON.parse(body.slice(start, end < 0 ? undefined : end)) as LiveFillPage;
  return result.page === page ? result : null;
}

export function detailDigest(directorySeal: string, instrumentId: string, body: string) {
  return createHash("sha256").update(JSON.stringify([directorySeal, instrumentId])).update(body).digest("hex");
}

// Quote format changes must not invalidate trade or detail revisions.
export const HOLDING_QUOTE_FORMAT = "library-market-v1";
export function holdingQuoteDigest(seal: string, body: string) {
  return createHash("sha256").update(JSON.stringify([HOLDING_QUOTE_FORMAT, seal])).update(body).digest("hex");
}

type HoldingBatch = Required<Pick<LiveDirectoryBootstrap, "initialHoldingQuotes" | "holdingQuoteRevision">>;

/** Use the already verified directory seal, or look it up by the verified
 * full publication's revision without loading the directory body. */
export function readHoldingQuotes(db: DatabaseSync, source: { seal: string } | { revision: string }): HoldingBatch | undefined {
  try {
    const row = "seal" in source
      ? db.prepare(`SELECT body,digest,directory_seal FROM live_index_holding_quote
          WHERE id=1 AND format=? AND directory_seal=?`).get(HOLDING_QUOTE_FORMAT, source.seal)
      : db.prepare(`SELECT q.body,q.digest,q.directory_seal FROM live_index_holding_quote q
          JOIN live_index_directory d ON d.id=1 AND d.digest=q.directory_seal
          WHERE q.id=1 AND q.format=? AND d.revision=?`).get(HOLDING_QUOTE_FORMAT, source.revision);
    if (typeof row?.body !== "string" || typeof row.directory_seal !== "string") return;
    const holdingQuoteRevision = holdingQuoteDigest(row.directory_seal, row.body);
    if (holdingQuoteRevision !== row.digest) return;
    const quotes = JSON.parse(row.body);
    if (Array.isArray(quotes) && quotes.length >= 1 && quotes.length <= 8 && quotes.every(q => q?.hasDaily && q.holding)) {
      return { initialHoldingQuotes: quotes, holdingQuoteRevision };
    }
  } catch {
    // A missing or damaged optional projection falls back to the ordinary batch.
  }
}

/** Read only the directory inside the same transaction as the dynamic fields. */
export function matchingLiveDirectory(db: DatabaseSync, revision: string): DirectoryRow | null {
  const row = db.prepare("SELECT revision,bridge,body,digest FROM live_index_directory WHERE id=1 AND revision=?")
    .get(revision) as DirectoryRow | undefined;
  return row && directoryDigest(revision, row.bridge, row.body) === row.digest ? row : null;
}

export function matchingLiveDetail(db: DatabaseSync, directory: DirectoryRow, instrumentId: string): string | null {
  const row = db.prepare("SELECT body,digest FROM live_index_detail WHERE instrument_id=? AND revision=?")
    .get(instrumentId, directory.revision) as Pick<LiveResult, "body" | "digest"> | undefined;
  return row && detailDigest(directory.digest, instrumentId, row.body) === row.digest ? row.body : null;
}

// The three single-line JSON objects are sealed together. A literal line
// break in any user value is escaped by JSON.stringify.
export function liveBody(body: string, effective: boolean): string {
  const [common, raw, indexed, ...extra] = body.split("\n");
  if (!common || !raw || !indexed || extra.length) throw Error("Invalid live index envelope");
  return common.slice(0, -1) + "," + (effective ? indexed : raw).slice(1);
}

/** Caller holds the same SQLite snapshot as the dynamic fields in the response. */
export function matchingLiveResult(db: DatabaseSync, revision: string): LiveResult | undefined {
  const row = db.prepare("SELECT * FROM live_index_result WHERE id=1 AND revision=?")
    .get(revision) as LiveResult | undefined;
  return row && liveDigest(row) === row.digest ? row : undefined;
}

export function liveJob(db: DatabaseSync): LiveJob | undefined {
  return db.prepare("SELECT * FROM live_index_job WHERE id=1").get() as LiveJob | undefined;
}

function status(db: DatabaseSync): LiveIndexStatus {
  const revision = liveIndexRevision(db);
  const last = db.prepare("SELECT revision,updated_at FROM live_index_result WHERE id=1").get();
  const base = { revision, ...(last ? { updatedAt: String(last.updated_at) } : {}) };
  if (!last && !hasResolvedLiveAccount(db)) return { ...base, state: "empty" };
  const job = liveJob(db);
  if (job && job.revision !== revision) return { ...base, state: "stale" };
  if (job && job.phase !== "failed" && job.phase !== "stale" && job.expires > Date.now()) {
    // Polls cannot distinguish a repair from a badge update without rereading the full publication.
    if (last?.revision === revision) return { ...base, state: "running" };
    return { ...base, state: "running", phase: job.phase === "queued" ? "calculating" : job.phase };
  }
  if (last?.revision === revision) {
    const row = matchingLiveResult(db, revision);
    if (row && matchingLiveDirectory(db, revision)) {
      if (marketBadgesReady(db)) return { ...base, state: "ready", counts: JSON.parse(row.counts) };
      return { ...base, marketBadgesOnly: true, state: !job ? "dirty" : job.phase === "stale" ? "stale" : "failed" };
    }
    return { ...base, state: "failed" };
  }
  if (job) return { ...base, state: job.phase === "stale" ? "stale" : "failed" };
  return { ...base, state: last ? "dirty" : "missing" };
}

export function liveIndexStatus(db: DatabaseSync): LiveIndexStatus {
  return new RecallEvidenceIndex(db).capture(() => status(db)).facts;
}

export function requestLiveIndex(db: DatabaseSync): LiveIndexStatus {
  return withSqliteTransaction(db, () => {
    const current = status(db);
    if (["running", "ready", "empty"].includes(current.state)) return current;
    // Repair missing stamps only when requesting a build. A directory GET is read-only.
    db.exec(`DELETE FROM live_market_badge WHERE stamp='';
      INSERT OR IGNORE INTO live_market_badge(id)
      SELECT id FROM market_data_jobs WHERE id IS NOT NULL`);
    db.prepare("INSERT OR REPLACE INTO live_index_job VALUES(1,?,?,'queued',?)")
      .run(randomUUID(), current.revision, Date.now() + LEASE_MS);
    if (current.marketBadgesOnly) return { ...current, state: "running" };
    return { revision: current.revision, updatedAt: current.updatedAt, state: "running", phase: "calculating" };
  });
}

/** Advance only the job we claimed. A new request can replace a stale/expired lease. */
export function changeLiveJob(db: DatabaseSync, job: LiveJob, phase: LiveJob["phase"]): boolean {
  return db.prepare("UPDATE live_index_job SET phase=?, expires=? WHERE token=? AND phase=? AND expires>?")
    .run(phase, Date.now() + LEASE_MS, job.token, job.phase, Date.now()).changes === 1;
}
