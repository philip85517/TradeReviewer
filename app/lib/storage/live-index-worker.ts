import { prepareHoldingQuotes, publishHoldingQuotes } from "./live-index-holding-quotes";
import { marketBadgesReady, prepareMarketBadges, publishMarketBadges } from "./live-market-badges";
import { packEffective, takeEffective } from "../trades/live-effective";
import type { DatabaseSync } from "node:sqlite";
import { withSqliteTransaction } from "../../../db/sqlite";
import { RecallEvidenceIndex } from "../recall/evidence-index";
import { buildTradeEpisodes } from "../trades/episodes";
import { buildLiveDirectoryPublication, buildLiveDetail } from "../trades/live-directory";
import { LIVE_FILL_PAGE_SIZE, liveFillPage } from "../trades/live-fills";
import { prepareLivePairIndex, validateLivePairIndex } from "../trades/live-pair-index";
import { SqliteStore } from "./sqlite-store";
import { changeLiveJob, detailDigest, directoryDigest, liveBody, liveDigest, liveIndexRevision, liveJob, matchingLiveDirectory, matchingLiveResult, requestLiveIndex, type LiveJob } from "./live-index-store";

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
      const reuse = matchingLiveDirectory(db, job.revision) && matchingLiveResult(db, job.revision);
      return { badges, trades: reuse ? null : {
        executions: store.getExecutions(), importHistory: store.getImportHistory(),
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

    // Formal completion bridging uses raw, unfiltered episodes, including demo.
    // Its identity can differ from the episodes after applying monthly evidence.
    const bridge = JSON.stringify(buildTradeEpisodes(input.trades.executions).map(e => [e.id, e.instrument.id]));
    const wire = JSON.parse(JSON.stringify(input.trades)) as typeof input.trades;
    const { index, counts, effective, prepared } = prepareLivePairIndex(wire);
    if (!changeLiveJob(db, job, "validating")) return "stale";
    job.phase = "validating";
    const body = [
      JSON.stringify({ importHistory: wire.importHistory, livePairIndex: index }),
      JSON.stringify({ executions: wire.executions }),
      JSON.stringify({ liveEffective: packEffective(effective) }),
    ].join("\n");
    const encoded = JSON.parse(liveBody(body, false));
    validateLivePairIndex(encoded, encoded.livePairIndex, counts, index);
    const restored = takeEffective(JSON.parse(liveBody(body, true)).liveEffective);
    if (JSON.stringify(restored) !== JSON.stringify(effective)) throw Error("Effective fill mismatch");
    const row = { revision: job.revision, updated_at: new Date().toISOString(),
      counts: JSON.stringify(counts), bridge, body };
    const digest = liveDigest(row);
    // Finish all projection and serialization outside the write transaction.
    const { directory: projection, fills } = buildLiveDirectoryPublication(prepared);
    // Line zero is the catalog. Line N is page N, including one empty page for an empty catalog.
    const { fillPage, ...catalog } = projection;
    const lines = [JSON.stringify(catalog), JSON.stringify(fillPage)];
    for (let page = 2; page <= Math.ceil(fills.length / LIVE_FILL_PAGE_SIZE); page++) {
      lines.push(JSON.stringify(liveFillPage(fills, page)));
    }
    const directory = lines.join("\n");
    const seal = directoryDigest(row.revision, bridge, directory);
    const details = prepared.map(item => {
      const instrumentId = item.summary.instrument.id;
      const detail = JSON.stringify(buildLiveDetail(item));
      return { instrumentId, detail, digest: detailDigest(seal, instrumentId, detail) };
    });
    const quotes = prepareHoldingQuotes(db, projection, seal);
    return withSqliteTransaction(db, () => {
      if (!claimPublication(db, job)) return "stale";
      publishHoldingQuotes(db, quotes);
      publishMarketBadges(db, input.badges);
      db.prepare(`INSERT OR REPLACE INTO live_index_result(id,revision,updated_at,counts,bridge,body,digest)
        VALUES(1,?,?,?,?,?,?)`).run(row.revision, row.updated_at, row.counts, bridge, body, digest);
      db.exec("DELETE FROM live_index_detail");
      const insert = db.prepare("INSERT INTO live_index_detail(instrument_id,revision,body,digest) VALUES(?,?,?,?)");
      for (const item of details) insert.run(item.instrumentId, row.revision, item.detail, item.digest);
      db.prepare("INSERT INTO live_index_directory(id,revision,bridge,body,digest) VALUES(1,?,?,?,?)")
        .run(row.revision, bridge, directory, seal);
      return finishPublication(db, job);
    });
  } catch {
    changeLiveJob(db, job, "failed");
    return "failed";
  }
}
