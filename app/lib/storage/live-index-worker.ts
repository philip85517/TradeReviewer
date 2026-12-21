import { prepareHoldingQuotes, publishHoldingQuotes } from "./live-index-holding-quotes";
import { marketBadgesReady, prepareMarketBadges, publishMarketBadges } from "./live-market-badges";
import { packEffective, takeEffective } from "../trades/live-effective";
import type { DatabaseSync } from "node:sqlite";
import { withSqliteTransaction } from "../../../db/sqlite";
import { RecallEvidenceIndex } from "../recall/evidence-index";
import { buildTradeEpisodes } from "../trades/episodes";
import type { TradeEpisode, TradeExecution } from "../trades/types";
import { canonicalInstrumentId } from "../instruments/display-name";
import { executionHasExactTime, replayExecutionAt } from "../import/statement-evidence";
import { resolvedTradeNatureOf } from "../trades/nature-resolution";
import { buildLiveDirectoryPublication, buildLiveDetail, buildLiveDetailWithArchive } from "../trades/live-directory";
import { LIVE_FILL_PAGE_SIZE, liveFillPage } from "../trades/live-fills";
import { prepareLivePairIndexForWorker, validateLivePairIndex, type LivePreparedGroup } from "../trades/live-pair-index";
import { isDeepStrictEqual } from "node:util";
import { SqliteStore } from "./sqlite-store";
import { changeLiveJob, detailDigestParts, directoryDigest, liveDigest, liveIndexRevision, liveJob, matchingLiveDirectory, matchingLiveResultMetadata, matchingPublicationCounts, requestLiveIndex, sqliteUsesUtf8, type LiveJob } from "./live-index-store";

type PublicationText = string | Buffer;

// Keep the stored detail byte-for-byte equal to JSON.stringify(buildLiveDetail(item))
// while retaining the two largest members as separate SQLite text parameters.
// The tuple is deliberately fixed: the SQL publisher below has the same arity.
type DetailParts = readonly [string, string, string, string, string];

function buildLiveDetailParts(item: LivePreparedGroup, archiveJson?: string): DetailParts {
  const detail = archiveJson === undefined ? buildLiveDetail(item) : buildLiveDetailWithArchive(item, archiveJson);
  const { header, group, effective } = detail;
  // Future members or a changed order must take the whole-object path.
  if (header === undefined || effective === undefined ||
      Object.keys(detail).join() !== "header,group,effective" ||
      Object.keys(group).join() !== "instrument,order,pairs,entries" ||
      group.instrument === undefined || group.order === undefined || group.pairs === undefined || group.entries === undefined) {
    return [JSON.stringify(archiveJson === undefined ? detail : buildLiveDetail(item)), "", "", "", ""];
  }
  return [
    `{"header":${JSON.stringify(header)},"group":{"instrument":${JSON.stringify(group.instrument)},"order":${JSON.stringify(group.order)},"pairs":`,
    JSON.stringify(group.pairs),
    `,"entries":${JSON.stringify(group.entries)}},"effective":`,
    archiveJson ?? JSON.stringify(effective),
    "}",
  ];
}

type PublicationLine = string | readonly string[];

/** Encode a sequence of JSON lines with one exact LF between adjacent lines.
 * UTF-8 SQLite databases use a byte buffer so the text bytes are allocated
 * once; other database encodings keep the original string path. A line may
 * contain fragments, but fragments never receive an extra LF. */
function encodeLines(lines: readonly PublicationLine[], useUtf8Buffer: boolean): PublicationText {
  const partsOf = (line: PublicationLine): readonly string[] =>
    typeof line === "string" ? [line] : line;
  const joinLine = (line: PublicationLine) => typeof line === "string" ? line : line.join("");
  if (!useUtf8Buffer) return lines.map(joinLine).join("\n");

  let byteLength = Math.max(0, lines.length - 1);
  for (const line of lines) {
    for (const part of partsOf(line)) byteLength += Buffer.byteLength(part, "utf8");
  }
  const result = Buffer.allocUnsafe(byteLength);
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) result[offset++] = 0x0a;
    for (const part of partsOf(lines[i])) {
      offset += result.write(part, offset, byteLength - offset, "utf8");
    }
  }
  if (offset === byteLength) return result;
  return lines.map(joinLine).join("\n");
}

// The current directory DTO starts with these two large-field members. Verify
// their positions explicitly; serialize all remaining DTO members as one tail
// object so new tail fields stay on the normal JSON.stringify path.
function splitCatalogRows(catalog: object): readonly string[] | undefined {
  const keys = Object.keys(catalog);
  if (keys.length < 2 || keys[0] !== "instruments" || keys[1] !== "rows") return undefined;
  const { instruments: items, rows: entries, ...tail } = catalog as Record<string, unknown>;
  const instruments = JSON.stringify(items);
  const rows = JSON.stringify(entries);
  if (instruments === undefined || rows === undefined) return undefined;
  const tailJson = JSON.stringify(tail);
  if (tailJson === undefined || !tailJson.startsWith("{") || !tailJson.endsWith("}")) return undefined;
  // The first two keys are already emitted. Remove only the known outer `{`;
  // no search or content-based substring matching is used.
  const tailRest = tailJson === "{}" ? "}" : `,${tailJson.slice(1)}`;
  return [`{"instruments":${instruments},"rows":`, rows, tailRest];
}

// SQLite supplies acyclic JSON data with own enumerable properties.
function needsJsonNumberNormalization(value: unknown): boolean {
  if (typeof value === "number") return !Number.isFinite(value) || Object.is(value, -0);
  if (value === null || typeof value !== "object") return false;
  for (const key in value) {
    if (Object.hasOwn(value, key) &&
        needsJsonNumberNormalization((value as Record<string, unknown>)[key])) return true;
  }
  return false;
}

// The original pairing pass saw JSON numbers after a round trip. Preserve
// that behavior for overflow and negative zero without copying ordinary rows.
// A changed execution loses its identity so the raw bridge cannot reuse it.
function normalizePairingRows<T>(rows: T[]): T[] {
  let normalized: T[] | undefined;
  for (let i = 0; i < rows.length; i++) {
    if (!needsJsonNumberNormalization(rows[i])) continue;
    normalized ??= rows.slice();
    normalized[i] = JSON.parse(JSON.stringify(rows[i])) as T;
  }
  return normalized ?? rows;
}

function claimPublication(db: DatabaseSync, job: LiveJob): boolean {
  if (liveIndexRevision(db) !== job.revision) {
    changeLiveJob(db, job, "stale");
    return false;
  }
  return !!db.prepare("SELECT 1 FROM live_index_job WHERE token=? AND phase='validating' AND expires>?")
    .get(job.token, Date.now());
}

// The same write transaction holds the lease from claim through completion.
// A damaged progress record must not invalidate a good trade publication.
function finishPublication(db: DatabaseSync, job: LiveJob): "published" | "failed" {
  if (!marketBadgesReady(db)) {
    changeLiveJob(db, job, "failed");
    return "failed";
  }
  db.prepare("DELETE FROM live_index_job WHERE token=? AND phase='validating'").run(job.token);
  return "published";
}

// With a single live account and no carried evidence, each instrument has
// independent inventory. Strict replay order also keeps opening IDs unique.
// If any condition fails, rebuild from the complete raw stream.
function reusePreparedEpisodes(
  raw: TradeExecution[],
  prepared: readonly LivePreparedGroup[],
): TradeEpisode[] | undefined {
  if (prepared.length < 2 || raw.length === 0) return undefined;
  const accountId = raw[0].accountId;
  const cursors = new Map<string, { rows: TradeExecution[]; offset: number }>();
  let count = 0;
  // Count and identity checks exclude filtered, transformed or reordered fills.
  for (const { summary } of prepared) {
    if (cursors.has(summary.instrument.id) || !summary.executions.length) return undefined;
    cursors.set(summary.instrument.id, { rows: summary.executions, offset: 0 });
    count += summary.executions.length;
  }
  if (count !== raw.length) return undefined;
  let previousAt: string | undefined;
  for (const row of raw) {
    const { source, instrument, executedAt } = row;
    if (row.accountId !== accountId || resolvedTradeNatureOf(row) !== "live" ||
        (previousAt !== undefined && previousAt.localeCompare(executedAt) >= 0) ||
        !executionHasExactTime(row) || "openingPosition" in source ||
        "statementPositions" in source || "positionEvents" in source ||
        "historyIncomplete" in source) return undefined;
    // The full timeline skips zero-quantity rows before parsing replay time.
    // A malformed timestamp on one of those rows must not abort publication.
    try {
      if (replayExecutionAt(row) !== executedAt) return undefined;
    } catch {
      return undefined;
    }
    const cursor = cursors.get(canonicalInstrumentId(instrument.symbol, instrument.market));
    if (!cursor || cursor.rows[cursor.offset] !== row) return undefined;
    cursor.offset++;
    previousAt = executedAt;
  }
  const episodes: TradeEpisode[] = [];
  for (const group of prepared) for (const episode of group.pairs) episodes.push(episode);
  episodes.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  // Tied starts depend on the global order of closed and open episodes.
  for (let i = 1; i < episodes.length; i++) {
    if (episodes[i - 1].startedAt.localeCompare(episodes[i].startedAt) === 0) return undefined;
  }
  return episodes;
}

/** Per-connection maintenance for the managed daemon only. A failed publication
 * stays visible until a manual request, a new revision or a daemon restart. */
export function createManagedLiveIndexRunner(db: DatabaseSync) {
  let requestedRevision: string | undefined;
  let checkedExpiredToken: string | undefined;
  return () => {
    const job = liveJob(db);
    const abandoned = job && job.token !== checkedExpiredToken && job.phase !== "failed" && job.phase !== "stale" && job.expires <= Date.now();
    if (abandoned || requestedRevision !== liveIndexRevision(db)) {
      // Use the revision observed inside the request transaction. Another writer
      // may have committed between the lightweight check and the request.
      requestedRevision = requestLiveIndex(db).revision;
      if (abandoned) checkedExpiredToken = job.token;
      return runLiveIndexJob(db);
    }
    return runQueuedJob(db, job);
  };
}

/** Standalone and one-shot workers consume explicit requests only. */
export function runLiveIndexJob(db: DatabaseSync): "published" | "stale" | "failed" | undefined {
  return runQueuedJob(db, liveJob(db));
}

function runQueuedJob(db: DatabaseSync, job: LiveJob | undefined): "published" | "stale" | "failed" | undefined {
  if (job?.phase !== "queued" || job.expires <= Date.now()) return;
  if (!changeLiveJob(db, job, "calculating")) return;
  job.phase = "calculating";
  try {
    const store = new SqliteStore(db);
    const input = new RecallEvidenceIndex(db).capture(() => {
      if (liveIndexRevision(db) !== job.revision) return;
      const badges = prepareMarketBadges(db);
      // A missing directory should short-circuit before loading the full result.
      const directory = matchingLiveDirectory(db, job.revision);
      const result = directory && matchingLiveResultMetadata(db, job.revision);
      const reuse = Boolean(directory && result && matchingPublicationCounts(result, directory));
      return { badges, trades: reuse ? null : {
        executions: store.getLiveIndexExecutions(), importHistory: store.getImportHistory(),
      } };
    }).facts;
    if (!input) {
      changeLiveJob(db, job, "stale");
      return "stale";
    }

    if (!input.trades) {
      // An upgraded or externally edited job does not invalidate the trade publication.
      if (!changeLiveJob(db, job, "validating")) return "stale";
      job.phase = "validating";
      return withSqliteTransaction(db, () => {
        if (!claimPublication(db, job)) return "stale";
        publishMarketBadges(db, input.badges);
        return finishPublication(db, job);
      });
    }

    const pairingInput = {
      executions: normalizePairingRows(input.trades.executions),
      importHistory: normalizePairingRows(input.trades.importHistory),
    };
    const { index, counts, effective, prepared } = prepareLivePairIndexForWorker(pairingInput);
    // Formal completion uses raw fills, including demo. Reuse pairs only when
    // their entire input was identical, including order and evidence.
    const raw = input.trades.executions;
    const only = prepared.length === 1 ? prepared[0] : undefined;
    const episodes = only && only.summary.executions.length === raw.length &&
      only.summary.executions.every((row, i) => row === raw[i])
      ? only.pairs : reusePreparedEpisodes(raw, prepared) ?? buildTradeEpisodes(raw);
    const bridge = JSON.stringify(episodes.map(e => [e.id, e.instrument.id]));
    if (!changeLiveJob(db, job, "validating")) return "stale";
    job.phase = "validating";
    // Build the directory before the archive and joined result body are live.
    // Its temporary lookup tables can then be reclaimed during serialization.
    const { directory: projection, fills } = buildLiveDirectoryPublication(prepared);
    // Keep one compact effective archive for the stored body. Validate the
    // single in-memory archive before takeEffective consumes its references;
    // the old path serialized and parsed the complete input twice here.
    const result = (() => {
      const effectiveArchive = packEffective(effective);
      const effectiveJson = JSON.stringify({ liveEffective: effectiveArchive });
      const restored = takeEffective(effectiveArchive);
      if (!isDeepStrictEqual(restored, effective)) throw Error("Effective fill mismatch");
      const linesToPublish = validateLivePairIndex(pairingInput, index, counts);
      const useUtf8Buffer = sqliteUsesUtf8(db);
      const body = encodeLines([...linesToPublish, effectiveJson], useUtf8Buffer);
      const row = { revision: job.revision, updated_at: new Date().toISOString(),
        counts: JSON.stringify(counts), bridge, body };
      // The detail dictionary uses first occurrence order. Only the same
      // objects in the same order can reuse the global archive verbatim.
      const groupRows = only?.summary.executions;
      const prefix = '{"liveEffective":';
      const archiveJson = groupRows?.length === effective.length &&
        groupRows.every((row, i) => row === effective[i]) && effectiveJson.startsWith(prefix)
        ? effectiveJson.slice(prefix.length, -1) : undefined;
      return { row, digest: liveDigest(row), useUtf8Buffer, archiveJson };
    })();
    // Line zero is the catalog. Line N is page N, including one empty page for an empty catalog.
    const { fillPage, ...catalog } = projection;
    const catalogLine = result.useUtf8Buffer
      ? splitCatalogRows(catalog) ?? JSON.stringify(catalog)
      : JSON.stringify(catalog);
    const lines: PublicationLine[] = [catalogLine, JSON.stringify(fillPage)];
    for (let page = 2; page <= Math.ceil(fills.length / LIVE_FILL_PAGE_SIZE); page++) {
      lines.push(JSON.stringify(liveFillPage(fills, page)));
    }
    const directory = encodeLines(lines, result.useUtf8Buffer);
    const seal = directoryDigest(result.row.revision, bridge, directory);
    const details = prepared.map(item => {
      const instrumentId = item.summary.instrument.id;
      const parts = buildLiveDetailParts(item, result.archiveJson);
      return { instrumentId, parts, digest: detailDigestParts(seal, instrumentId, parts) };
    });
    const quotes = prepareHoldingQuotes(db, projection, seal);
    const resultInsert = db.prepare(`INSERT OR REPLACE INTO live_index_result(id,revision,updated_at,counts,bridge,body,digest)
      VALUES(1,?,?,?,?,CAST(? AS TEXT),?)`);
    const directoryInsert = db.prepare(`INSERT INTO live_index_directory(id,revision,bridge,body,digest)
      VALUES(1,?,?,CAST(? AS TEXT),?)`);
    return withSqliteTransaction(db, () => {
      if (!claimPublication(db, job)) return "stale";
      publishHoldingQuotes(db, quotes);
      publishMarketBadges(db, input.badges);
      resultInsert.run(result.row.revision, result.row.updated_at, result.row.counts, bridge, result.row.body, result.digest);
      db.exec("DELETE FROM live_index_detail");
      const insert = db.prepare(`INSERT INTO live_index_detail(instrument_id,revision,body,digest)
        VALUES(?,?,concat(?,?,?,?,?),?)`);
      for (const item of details) insert.run(item.instrumentId, result.row.revision, ...item.parts, item.digest);
      directoryInsert.run(result.row.revision, bridge, directory, seal);
      return finishPublication(db, job);
    });
  } catch {
    changeLiveJob(db, job, "failed");
    return "failed";
  }
}
