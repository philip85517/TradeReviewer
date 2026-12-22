import { marketBadgesReady } from "./live-market-badges";
import { isUtf8 } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withSqliteTransaction } from "../../../db/sqlite";
import { RecallEvidenceIndex } from "../recall/evidence-index";
import { hasResolvedLiveAccount } from "./library-account-directory";
import type { LiveIndexCounts, LiveIndexStatus } from "./live-index-contract";
import type { LiveDirectoryBootstrap } from "./sqlite-contracts";
import { isLiveCounts, isLiveCatalog, isLiveFillPage } from "./live-projection-guards";
import { liveFillPage, LIVE_FILL_PAGE_SIZE, type LiveFillPage } from "../trades/live-fills";

// Bump when the pairing rules, serialization or raw row mapping change.
// Rebuild indexes that could have paired tied fills before normalizing
// overflowing JSON numbers in the execution evidence.
const FORMAT = "live-pairs-v1/bootstrap-v1/effective-v1/directory-v4/source-scope-v8";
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

type LiveDigestInput = Omit<LiveResult, "digest" | "body"> & { body: string | Uint8Array };

export function liveDigest(row: LiveDigestInput): string {
  return createHash("sha256")
    .update(JSON.stringify([row.revision, row.updated_at, row.counts, row.bridge]))
    .update(row.body).digest("hex");
}

type DirectoryRow = Pick<LiveResult, "revision" | "bridge" | "body" | "digest">;

export function directoryDigest(revision: string, bridge: string, body: string | Buffer) {
  return createHash("sha256").update(JSON.stringify([revision, bridge])).update(body).digest("hex");
}

type LiveBridgeTuple = readonly [string, string];

/** Decode the episode/instrument bridge without allocating a lookup map. */
export function parseLiveBridge(value: string): LiveBridgeTuple[] | null {
  const parsed = parsePublishedJson(value);
  if (!Array.isArray(parsed)) return null;
  for (const pair of parsed) {
    if (!Array.isArray(pair) || pair.length !== 2 ||
        typeof pair[0] !== "string" || typeof pair[1] !== "string") return null;
  }
  return parsed as LiveBridgeTuple[];
}

/** Treat malformed JSON in a verified publication as a cache miss. */
export function parsePublishedJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** The caller verifies the entire publication seal. Decode only the requested JSON line. */
export type LiveFillPageOptions = {
  descending?: boolean;
  from?: string;
  to?: string;
};

type FillPublicationCache = {
  body: string;
  fills: LiveFillPage["rows"];
  range?: FilteredFillCache;
};

type FilteredFillCache = {
  key: string;
  fills: LiveFillPage["rows"];
  episodeIds: string[];
};

// A verified directory row is request-scoped to the current publication. The
// weak key lets a replaced publication release its decoded fills with the row;
// no unbounded cache keyed by response text is retained.
const fillPublicationCache = new WeakMap<object, FillPublicationCache>();

function parsePublishedFills(body: string): LiveFillPage["rows"] | null {
  const catalogEnd = body.indexOf("\n");
  if (catalogEnd < 0) return null;
  const fills: LiveFillPage["rows"] = [];
  let start = catalogEnd + 1;
  for (let pageNumber = 1; ; pageNumber++) {
    const end = body.indexOf("\n", start);
    const result = parsePublishedJson(body.slice(start, end < 0 ? undefined : end));
    if (!isLiveFillPage(result, pageNumber)) return null;
    fills.push(...result.rows);
    if (end < 0) break;
    start = end + 1;
  }
  return fills;
}

function copyLiveFillPage(page: LiveFillPage): LiveFillPage {
  return {
    ...page,
    rows: page.rows.map(row => ({ ...row, episodeIds: [...row.episodeIds] })),
    ...(page.episodeIds ? { episodeIds: [...page.episodeIds] } : {}),
  };
}

/** Return a defensive response copy for paths that scan the publication. */
export function readLiveFillPage(body: string, page: number, options?: LiveFillPageOptions, publication?: object): LiveFillPage | null {
  if (!Number.isSafeInteger(page) || page < 1) return null;
  const hasDateFilter = Boolean(options?.from || options?.to);
  if (!options || (!options.descending && !hasDateFilter)) {
    let start = 0;
    for (let i = 0; i < page; i++) {
      const newline = body.indexOf("\n", start);
      if (newline < 0) return null;
      start = newline + 1;
    }
    const end = body.indexOf("\n", start);
    const result = parsePublishedJson(body.slice(start, end < 0 ? undefined : end));
    return isLiveFillPage(result, page) ? result : null;
  }

  const cached = publication && fillPublicationCache.get(publication);
  let publicationCache = cached;

  const fills = cached?.body === body
    ? cached.fills
    : parsePublishedFills(body);
  if (!fills) return null;
  if (publication && (!cached || cached.body !== body)) {
    publicationCache = { body, fills };
    fillPublicationCache.set(publication, publicationCache);
  }

  // Keep descending, no-date reads on the original full-publication
  // validation path, but do not run an identity filter over every fill.
  if (!hasDateFilter) return copyLiveFillPage(liveFillPage(fills, page, options.descending));

  // Filtered requests need the complete publication sequence before slicing;
  // taking a page first would make a narrow date range depend on page layout.
  const rangeKey = JSON.stringify([options.from ?? null, options.to ?? null]);
  let filtered = publicationCache?.range?.key === rangeKey ? publicationCache.range : undefined;
  if (!filtered) {
    const rangeFills = fills.filter(fill =>
      (!options.from || fill.tradingDate >= options.from) &&
      (!options.to || fill.tradingDate <= options.to));
    filtered = {
      key: rangeKey,
      fills: rangeFills,
      episodeIds: [...new Set(rangeFills.flatMap(fill => fill.episodeIds))],
    };
    if (publicationCache) publicationCache.range = filtered;
  }
  const result = liveFillPage(filtered.fills, page, options.descending);
  result.episodeIds = filtered.episodeIds;
  return copyLiveFillPage(result);
}

export function detailDigest(directorySeal: string, instrumentId: string, body: string) {
  return detailDigestParts(directorySeal, instrumentId, [body]);
}

/** Hash detail text in the same order as detailDigest without joining chunks. */
export function detailDigestParts(directorySeal: string, instrumentId: string, parts: readonly string[]) {
  const digest = createHash("sha256").update(JSON.stringify([directorySeal, instrumentId]));
  for (const part of parts) digest.update(part);
  return digest.digest("hex");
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

// Only completed status checks and worker reuse need every page. Walk the
// lines once, retaining just one decoded page and the first page's total.
function completeDirectory(body: string): boolean {
  const first = body.indexOf("\n");
  if (first < 0 || !isLiveCatalog(parsePublishedJson(body.slice(0, first)))) return false;
  let start = first + 1;
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const end = body.indexOf("\n", start);
    const value = parsePublishedJson(body.slice(start, end < 0 ? undefined : end));
    if (!isLiveFillPage(value, page)) return false;
    total ??= value.total;
    if (total !== value.total) return false;
    if (end < 0) return page * LIVE_FILL_PAGE_SIZE >= total;
    start = end + 1;
  }
}

type LiveResultMetadata = Pick<LiveResult, "bridge" | "counts">;

export function matchingPublicationCounts(row: LiveResultMetadata, directory: DirectoryRow): LiveIndexCounts | null {
  if (row.bridge !== directory.bridge || !parseLiveBridge(row.bridge)) return null;
  const counts = parsePublishedJson(row.counts);
  return isLiveCounts(counts) && completeDirectory(directory.body) ? counts : null;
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

export function sqliteUsesUtf8(db: DatabaseSync): boolean {
  return db.prepare("PRAGMA encoding").get()?.encoding === "UTF-8";
}

/** Status and badge refresh need the verified counts and bridge only.
 * Hash valid UTF-8 directly without decoding the full result into a JS string. */
export function matchingLiveResultMetadata(db: DatabaseSync, revision: string): LiveResultMetadata | undefined {
  if (sqliteUsesUtf8(db)) {
    const row = db.prepare(`
      SELECT revision,updated_at,counts,bridge,digest,CAST(body AS BLOB) AS body
      FROM live_index_result WHERE id=1 AND revision=?
    `).get(revision) as (Omit<LiveResult, "body"> & { body: Uint8Array }) | undefined;
    if (!row) return;
    // node:sqlite truncates TEXT at a literal NUL, even when the bytes are valid UTF-8.
    const bytes = Buffer.from(row.body.buffer, row.body.byteOffset, row.body.byteLength);
    if (!bytes.includes(0) && isUtf8(bytes)) {
      return liveDigest(row) === row.digest ? { bridge: row.bridge, counts: row.counts } : undefined;
    }
  }
  // Preserve SQLite's text decoding for UTF-16, embedded NUL and malformed UTF-8.
  const row = matchingLiveResult(db, revision);
  return row && { bridge: row.bridge, counts: row.counts };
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
    const row = matchingLiveResultMetadata(db, revision);
    // Independently sealed rows can still disagree on the episode-to-instrument mapping.
    const directory = row && matchingLiveDirectory(db, revision);
    const counts = row && directory && matchingPublicationCounts(row, directory);
    if (counts) {
      if (marketBadgesReady(db)) return { ...base, state: "ready", counts };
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
  // Hash and decode outside the writer lock. Another connection may have
  // published or claimed a lease before BEGIN IMMEDIATE. In that case take
  // a fresh snapshot instead of queuing a repair based on stale evidence.
  const version = db.prepare("PRAGMA data_version");
  for (let attempt = 0; attempt < 3; attempt++) {
    const observed = version.get()!.data_version;
    const current = liveIndexStatus(db);
    if (["running", "ready", "empty"].includes(current.state)) return current;
    const queued = withSqliteTransaction(db, () => {
      if (version.get()!.data_version !== observed) return null;
      return enqueueLiveIndex(db, current);
    });
    if (queued) return queued;
  }
  throw Error("Live index changed during request");
}

function enqueueLiveIndex(db: DatabaseSync, current: LiveIndexStatus): LiveIndexStatus {
  // Repair missing stamps only when requesting a build. A directory GET is read-only.
  db.exec(`DELETE FROM live_market_badge WHERE stamp='';
    INSERT OR IGNORE INTO live_market_badge(id)
    SELECT id FROM market_data_jobs WHERE id IS NOT NULL`);
  db.prepare("INSERT OR REPLACE INTO live_index_job VALUES(1,?,?,'queued',?)")
    .run(randomUUID(), current.revision, Date.now() + LEASE_MS);
  if (current.marketBadgesOnly) return { ...current, state: "running" };
  return { revision: current.revision, updatedAt: current.updatedAt, state: "running", phase: "calculating" };
}

/** Advance only the job we claimed. A new request can replace a stale/expired lease. */
export function changeLiveJob(db: DatabaseSync, job: LiveJob, phase: LiveJob["phase"]): boolean {
  return db.prepare("UPDATE live_index_job SET phase=?, expires=? WHERE token=? AND phase=? AND expires>?")
    .run(phase, Date.now() + LEASE_MS, job.token, job.phase, Date.now()).changes === 1;
}
