import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import * as sqlite from "../../../db/sqlite";
import { SQLITE_MIGRATIONS } from "../../../db/sqlite-schema";
import { openLibraryProjectionWorker } from "../../../scripts/library-build-entry";
import { GET as getEntry } from "../../api/storage/bootstrap/route";
import { GET as getDirectory } from "../../api/storage/live-directory/route";
import { createFxService } from "../fx/fx-service";
import { FX_SETTINGS_KEY } from "../fx/room-contracts";
import { createRecallDocument } from "../recall/document";
import { RecallEvidenceIndex } from "../recall/evidence-index";
import { saveRecallDocument } from "../recall/server-repository";
import { buildTradeEpisodes } from "../trades/episodes";
import { takeEffective } from "../trades/live-effective";
import { GET, POST } from "../../api/storage/live-index/route";
import * as pairing from "../trades/live-pair-index";
import type { TradeExecution } from "../trades/types";
import type { ImportHistoryEntry } from "./import-history";
import { liveIndexRevision, liveIndexStatus, liveJob, requestLiveIndex } from "./live-index-store";
import { runLiveIndexJob } from "./live-index-worker";
import { SqliteStore } from "./sqlite-store";

const instrument = { id: "US:AAA", market: "US", symbol: "AAA", currency: "USD", name: "AAA" };
const buy: TradeExecution = { id: "buy", side: "buy", instrument, accountId: "B", accountLabel: "B",
  executedAt: "2026-01-02T15:00:00Z", price: "10", fee: "1", quantity: "100", source: { platform: "tiger", row: 1, tradeNature: "live" } };
const sell: TradeExecution = { ...buy, id: "sell", side: "sell", price: "12",
  executedAt: "2026-01-03T15:00:00Z", source: { platform: "tiger", row: 2, tradeNature: "live" } };
const scope = { accountId: "B", instrumentId: instrument.id, reason: "test" };
const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dispose of cleanup.splice(0).reverse()) dispose();
});
function fixture(path = ":memory:") {
  const db = new DatabaseSync(path);
  cleanup.push(() => { if (db.isOpen) db.close(); });
  sqlite.initializeSqlite(db);
  const store = new SqliteStore(db);
  return { db, store, read: () => JSON.parse(store.getBootstrapJson()) };
}
function isolatedFile() {
  const dir = mkdtempSync(join(process.env.TRADEREVIEW_TEST_RESOURCE_ROOT ?? tmpdir(), "live-index-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "fixture.sqlite");
}

it("expires cached round evidence and live pairs once when upgrading from v30", () => {
  const { db, store } = fixture();
  store.mergeTradeData({ executions: [buy, sell] });
  const facts = store.getExecutions();
  const evidence = new RecallEvidenceIndex(db);
  const token = evidence.token({ account: buy.accountId, instrument: instrument.id });
  expect(evidence.publish(token, [{ episodeId: "saved", digest: "a".repeat(64), executionCount: 2 }])).toBe(true);
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  expect(evidence.read(token, "saved", token).status).toBe("ready");

  // Only a derived version changes. Replay the upgrade on a populated v30 database.
  db.exec("DELETE FROM schema_migrations WHERE version=31");
  sqlite.initializeSqlite(db);
  expect(evidence.read(token, "saved", token).status).toBe("updating");
  expect(liveIndexStatus(db).state).toBe("dirty");
  sqlite.initializeSqlite(db);
  expect(evidence.token(token).version).toBe(token.version + 1);
  expect(store.getExecutions()).toEqual(facts);
});

it.each(["attached", "revision", "monthly", "other account", "timestamp"])(
  "migration 28 invalidates a pure-date transaction balance once (%s)", source => {
    const { db, store } = fixture();
    const date = "2026-01-02";
    const position = { documentId: "jan", accountId: source === "other account" ? "A" : "B",
      symbol: "AAA", market: "US", phase: "closing" as const, date, quantity: "100",
      source: [{ page: 1, row: 1, role: "transaction-position" as const }] };
    const first = { ...buy, executedAt: source === "timestamp" ? buy.executedAt : date,
      source: { ...buy.source, timePrecision: "date-only" as const,
        ...(source === "attached" ? { statementPositions: [position] } : {}) } };
    const second = { ...sell, executedAt: date + "T16:00:00Z" };
    store.mergeTradeData({ executions: [first, second] });
    if (source === "revision") {
      store.reviseTradesDelta({ ...scope, id: "revision", changes: [{ before: second,
        after: { ...second, source: { ...second.source, statementPositions: [position] } } }] });
    } else if (source !== "attached") {
      store.mergeTradeData({ executions: [], importHistory: [{
        id: "jan", fileName: "jan", sourceLabel: "tiger", importedAt: "2026-02-01", tradeCount: 0, instrumentCount: 1,
        excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0,
        monthly: { documentId: "jan", accountId: position.accountId, templateIds: [], reviewRequired: false,
          events: [], positions: [position] },
      }] });
    }
    requestLiveIndex(db);
    expect(runLiveIndexJob(db)).toBe("published");
    const evidence = new RecallEvidenceIndex(db);
    const token = evidence.token({ account: "B", instrument: instrument.id });
    expect(evidence.publish(token, [{ episodeId: "saved", digest: "a".repeat(64), executionCount: 2 }])).toBe(true);
    // Both v28 and v29 only invalidate projections. Replay them from the v27 ledger in memory.
    db.exec(`DELETE FROM schema_migrations WHERE version IN (28, 29);
      INSERT INTO recall_documents(episode_id,draft_json,finalized_json,updated_at)
      VALUES('saved','{}','{"netPnl":"198"}','2026-01-02')`);
    const head = () => db.prepare("SELECT * FROM recall_evidence_head WHERE id=1").get()!;
    const facts = () => ["executions", "trade_revisions", "import_batches", "recall_documents"]
      .map(table => db.prepare("SELECT * FROM " + table).all());
    const before = head(), records = facts(), revision = liveIndexRevision(db);
    const affected = source !== "other account" && source !== "timestamp";
    if (source === "attached") {
      db.exec(`CREATE TEMP TRIGGER abort_upgrade BEFORE INSERT ON schema_migrations
        WHEN NEW.version=28 BEGIN SELECT RAISE(ABORT,'failed upgrade'); END`);
      expect(() => sqlite.initializeSqlite(db)).toThrow("failed upgrade");
      expect(head()).toEqual(before);
      expect(liveIndexStatus(db).state).toBe("ready");
      db.exec("DROP TRIGGER abort_upgrade");
    }
    sqlite.initializeSqlite(db);
    sqlite.initializeSqlite(db);
    expect(head()).toEqual({ ...before, facts_version: Number(before.facts_version) + Number(affected) });
    expect(liveIndexRevision(db) !== revision).toBe(affected);
    expect(liveIndexStatus(db).state).toBe(affected ? "dirty" : "ready");
    expect(evidence.read(token, "saved", token).status).toBe(affected ? "updating" : "ready");
    expect(facts()).toEqual(records);
  },
);

it("revalidates cached details against the directory including saved drafts without reading details", () => {
  const { db, store } = fixture();
  const open = vi.spyOn(sqlite, "openSqliteDatabase").mockReturnValue(db);
  const check = (revision: string, status: number) => {
    const response = getDirectory(new Request("http://localhost/api/storage/live-directory?checkRevision=" + revision));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.status).toBe(status);
    if (status === 204) expect(response.body).toBeNull();
  };
  const valid = "a".repeat(64);
  for (const invalid of ["", "a", valid.toUpperCase(), valid + "&checkRevision=" + valid,
    valid + "&instrumentId=US%3AAAA&revision=" + valid]) check(invalid, 400);
  expect(open).not.toHaveBeenCalled();
  check(valid, 409);
  store.mergeTradeData({ executions: [buy, sell] });
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  const before = store.getLiveDirectory()!;
  const sql = vi.spyOn(db, "prepare");
  check(before.liveDirectoryRevision, 204);
  expect(sql.mock.calls.some(([query]) => /live_index_detail/i.test(query))).toBe(false);
  const document = createRecallDocument(buildTradeEpisodes([buy, sell])[0], sell.executedAt);
  saveRecallDocument(db, { document, expectedRevision: 0 });
  expect(liveIndexRevision(db)).toBe(before.liveIndexRevision);
  check(before.liveDirectoryRevision, 409);
  const current = store.getLiveDirectory()!.liveDirectoryRevision;
  check(current, 204);
  db.exec("UPDATE live_index_directory SET body='{}'");
  check(current, 409);
  open.mockImplementationOnce(() => { throw Error("database unavailable"); });
  check(current, 503);
});

it("keeps an unqualified broker row visible to direct preparation but out of the live index", () => {
  const { db, store } = fixture();
  const unknown = { ...buy, id: "unknown", source: { platform: "tiger", row: 9 } };
  const prepared = pairing.prepareLivePairIndex({ executions: [buy, unknown], importHistory: [] });
  expect(prepared.counts.executionCount).toBe(1);
  expect(prepared.prepared.some(item => item.entries.some(entry =>
    entry.tradeNature === "unknown" && entry.executions.some(execution => execution.id === unknown.id)))).toBe(true);

  store.mergeTradeData({ executions: [unknown] });
  expect(liveIndexStatus(db).state).toBe("empty");
  expect(requestLiveIndex(db).state).toBe("empty");
  expect(runLiveIndexJob(db)).toBeUndefined();
});

it("replaces the directory covering index and expires the prior live publication on the latest migration", () => {
  const { db, store } = fixture();
  store.mergeTradeData({ executions: [buy, sell] });
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  const before = liveIndexRevision(db);
  const latest = SQLITE_MIGRATIONS.find(migration => migration.version === 30)!;
  db.prepare("DELETE FROM schema_migrations WHERE version=?").run(latest.version);

  sqlite.initializeSqlite(db);

  expect(db.prepare("SELECT max(version) AS version FROM schema_migrations").get()).toEqual({
    version: SQLITE_MIGRATIONS.at(-1)!.version,
  });
  const index = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='executions_library_account_directory'").get();
  expect(index?.sql).toContain('fileFingerprint');
  expect(liveIndexRevision(db)).not.toBe(before);
  expect(liveIndexStatus(db).state).toBe("dirty");
});

it("serves only the requested fill page from the sealed directory", async () => {
  const { db, store } = fixture();
  const buys = Array.from({ length: 50 }, (_, i) => ({
    ...buy, id: `buy-${i}`, executedAt: `2026-01-02T15:${String(i).padStart(2, "0")}:00Z`,
    source: { ...buy.source, row: i + 3 },
  }));
  store.mergeTradeData({ executions: [...buys, sell] });
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  const { liveDirectory: directory, liveDirectoryRevision: revision } = store.getLiveDirectory()!;
  expect(directory.fillPage).toMatchObject({ page: 1, total: 51 });
  expect(directory.fillPage.rows).toHaveLength(50);
  const open = vi.spyOn(sqlite, "openSqliteDatabase").mockReturnValue(db);
  const read = (page: string) => getDirectory(new Request(
    `http://localhost/api/storage/live-directory?fillPage=${page}&revision=${revision}`));
  for (const invalid of ["0", "-1", "1.5", "01", "2&fillPage=1", "2&instrumentId=AAA"]) {
    expect(read(invalid).status).toBe(400);
  }
  expect(open).not.toHaveBeenCalled();
  const sql = vi.spyOn(db, "prepare");
  expect(await read("1").json()).toEqual(directory.fillPage);
  expect(await read("2").json()).toMatchObject({ page: 2, total: 51, rows: [{ side: "sell" }] });
  expect(read("3").status).toBe(409);
  expect(sql.mock.calls.some(([query]) => /live_index_(detail|result)/i.test(query))).toBe(false);
  db.exec("UPDATE live_index_directory SET body=body || ' '");
  expect(read("2").status).toBe(409);
});

it("publishes a read-only directory, reads only the chosen stock, and refuses older or damaged snapshots", async () => {
  const path = isolatedFile();
  const { db, store } = fixture(path);
  const another = { ...buy, id: "other", instrument: { ...instrument, id: "US:BBB", symbol: "BBB" } };
  store.mergeTradeData({ executions: [buy, sell, another] });
  expect(store.getLiveDirectory()).toBeNull();
  expect(liveJob(db)).toBeUndefined();
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  const original = store.getLiveDirectory()!;
  expect(original.liveDirectory.stocks).toHaveLength(2);
  const episode = original.liveDirectory.rows.find(row => Number(row.netPnl) === 198)!;
  expect(episode.accountId).toBe("B");
  db.close();

  const { db: file, store: current } = fixture(path);
  expect(current.getLiveDirectory()).toEqual(original);
  const draft = createRecallDocument(buildTradeEpisodes([buy, sell])[0], sell.executedAt);
  file.prepare("INSERT INTO recall_documents(episode_id,draft_json,finalized_json,updated_at) VALUES(?,?,?,?)")
    .run(episode.episodeId, JSON.stringify(draft), JSON.stringify({ status: "completed", completedAt: sell.executedAt }), sell.executedAt);
  vi.spyOn(sqlite, "openSqliteDatabase").mockReturnValue(file);
  const sql = vi.spyOn(file, "prepare");
  const read = (query = "") => getDirectory(new Request("http://localhost/api/storage/live-directory" + query));
  const response = read();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const page = await response.json() as typeof original;
  expect(page.reviews).toHaveLength(1);
  expect(page.recallSummaries).toMatchObject([{ episodeId: episode.episodeId, status: "in-progress" }]);
  expect(page.liveIndexRevision).toEqual(original.liveIndexRevision);
  expect(page.liveDirectoryRevision).not.toEqual(original.liveDirectoryRevision);
  expect(read("?fillPage=1&revision=" + original.liveDirectoryRevision).status).toBe(409);
  for (const field of ["executions", "importHistory", "livePairIndex", "recallEvidenceTokens"]) {
    expect(page).not.toHaveProperty(field);
  }
  expect(sql.mock.calls.some(([q]) => /live_index_detail/i.test(q))).toBe(false);
  const query = "?instrumentId=US%3AAAA&revision=";
  expect(read(query).status).toBe(400);
  expect(read(query + original.liveDirectoryRevision).status).toBe(409);
  expect(read(query + page.liveDirectoryRevision + "&instrumentId=US%3ABBB").status).toBe(400);
  expect(current.getLiveDetail("HK:AAA", page.liveDirectoryRevision)).toBeNull();
  const detail = current.getLiveDetail(instrument.id, page.liveDirectoryRevision)!;
  const wire = await read(query + page.liveDirectoryRevision).json() as typeof detail;
  expect(wire).toEqual(detail);
  expect(takeEffective(wire.effective).map(row => row.id)).toEqual(["buy", "sell"]);
  expect(sql.mock.calls.some(([q]) => /\b(live_index_result|executions|import_batches)\b/i.test(q))).toBe(false);
  sql.mockRestore();

  file.exec("BEGIN; DELETE FROM executions; ROLLBACK;");
  expect(current.getLiveDetail(instrument.id, page.liveDirectoryRevision)).toEqual(detail);
  current.reviseTradesDelta({ ...scope, id: "edit", changes: [{ before: sell, after: { ...sell, price: "13" } }] });
  expect(read().status).toBe(409);
  expect(read(query + page.liveDirectoryRevision).status).toBe(409);
  expect(liveJob(file)).toBeUndefined();
  file.exec("CREATE TRIGGER full BEFORE INSERT ON live_index_directory BEGIN SELECT RAISE(ABORT,'full'); END;");
  requestLiveIndex(file);
  expect(runLiveIndexJob(file)).toBe("failed");
  expect(file.prepare("SELECT revision FROM live_index_directory").get()?.revision).toEqual(page.liveIndexRevision);
  expect(file.prepare("SELECT DISTINCT revision FROM live_index_detail").all()).toEqual([{ revision: page.liveIndexRevision }]);
  file.exec("DROP TRIGGER full");
  requestLiveIndex(file);
  expect(runLiveIndexJob(file)).toBe("published");
  expect(current.getLiveDirectory()!.liveDirectory.rows.some(row => Number(row.netPnl) === 298)).toBe(true);
  expect(read(query + page.liveDirectoryRevision).status).toBe(409);

  file.exec("UPDATE live_index_directory SET body='{}'");
  expect(read().status).toBe(409);
  expect(requestLiveIndex(file).state).toBe("running");
  expect(runLiveIndexJob(file)).toBe("published");
  const updated = current.getLiveDirectory()!;
  file.exec("UPDATE live_index_detail SET body='{}' WHERE instrument_id='US:AAA'");
  expect(read(query + updated.liveDirectoryRevision).status).toBe(409);
  const indexUrl = "http://localhost/api/storage/live-index";
  const poll = vi.spyOn(file, "prepare");
  expect(await GET(new Request(indexUrl)).json()).toMatchObject({ state: "failed" });
  expect(poll.mock.calls.some(([query]) => /live_index_detail/i.test(query))).toBe(false);
  poll.mockRestore();
  const retry = await POST(new Request(indexUrl, {
    method: "POST", body: "{}", headers: { "content-type": "application/json" },
  }));
  expect(await retry.json()).toMatchObject({ state: "running" });
  expect(runLiveIndexJob(file)).toBe("published");
  expect(await GET(new Request(indexUrl)).json()).toMatchObject({ state: "ready" });
  expect(current.getLiveDetail(instrument.id, updated.liveDirectoryRevision)).not.toBeNull();
});

it("binds saved drafts and reviews to one snapshot while allowing FX and market badges to refresh", async () => {
  const path = isolatedFile();
  const { db, store } = fixture(path);
  const writer = fixture(path);
  store.mergeTradeData({ executions: [buy, sell] });
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  const before = store.getLiveDirectory()!;
  const document = createRecallDocument(buildTradeEpisodes([buy, sell])[0], sell.executedAt);
  const instruments = store.getInstruments.bind(store);
  vi.spyOn(store, "getInstruments").mockImplementationOnce(() => {
    saveRecallDocument(writer.db, { document, expectedRevision: 0 });
    return instruments();
  });
  expect(store.getLiveDirectory()).toEqual(before);
  const after = store.getLiveDirectory()!;
  expect(after.reviews).toEqual(before.reviews);
  expect(after.recallSummaries).toMatchObject([{ episodeId: document.episodeId, status: "in-progress" }]);
  expect(after.liveIndexRevision).toBe(before.liveIndexRevision);
  expect(after.liveDirectoryRevision).not.toBe(before.liveDirectoryRevision);
  expect(store.getLiveDetail(instrument.id, before.liveDirectoryRevision)).toBeNull();
  const detail = store.getLiveDetail(instrument.id, after.liveDirectoryRevision);
  expect(detail).not.toBeNull();

  const fx = await createFxService({
    store: writer.store, now: () => new Date("2026-01-03T16:30:00Z"),
    fetcher: async () => new Response("", { status: 503 }), maxAttempts: 1,
  }).ensureDaily();
  expect(fx.lastAttemptDay).toBe("2026-01-04");
  expect(fx.error).toBeTruthy();
  expect(store.getLiveDetail(instrument.id, after.liveDirectoryRevision)).toEqual(detail);
  const status = "storage-error" as const;
  const interval = { interval: "1D" as const, status };
  const badge = { instrumentId: instrument.id, symbol: instrument.symbol, market: instrument.market,
    requestedAt: sell.executedAt, status, intervals: [interval] };
  const diagnostic = { message: "source failure", error: { code: "test", message: "full detail" } };
  const fullJob = { ...badge, ...diagnostic, intervals: [{ ...interval, ...diagnostic, coverageStart: "2026-01-01" }] };
  writer.store.putMarketDataJob(fullJob);
  const refreshed = store.getLiveDirectory()!;
  expect(refreshed.settings[FX_SETTINGS_KEY]).toEqual(fx);
  expect(refreshed.marketDataJobs).toEqual([badge]);
  expect(refreshed.liveDirectoryRevision).toBe(after.liveDirectoryRevision);
  expect(store.getLiveDetail(instrument.id, after.liveDirectoryRevision)).toEqual(detail);
  const full = store.getBootstrap();
  expect(full).not.toHaveProperty("recallSummaries");
  expect(full.marketDataJobs).toEqual([fullJob]);

  writer.db.prepare("UPDATE recall_documents SET finalized_json=? WHERE episode_id=?")
    .run(JSON.stringify({ status: "completed", completedAt: sell.executedAt }), document.episodeId);
  const reviewed = store.getLiveDirectory()!;
  expect(reviewed.recallSummaries).toEqual(after.recallSummaries);
  expect(reviewed.reviews).toHaveLength(1);
  expect(store.getLiveDetail(instrument.id, after.liveDirectoryRevision)).toBeNull();
  writer.db.exec("UPDATE instruments SET name='Renamed'");
  expect(store.getLiveDetail(instrument.id, reviewed.liveDirectoryRevision)).toBeNull();
});

it("requires a manual request, shares a job across connections and serves the reopened v27 result", async () => {
  const path = isolatedFile();
  const { db, store } = fixture(path);
  const second = fixture(path);
  vi.spyOn(sqlite, "openSqliteDatabase").mockReturnValue(db);
  const origin = "http://localhost:3000";
  const url = origin + "/api/storage/live-index";
  const post = (body = "{}", headers = {}) => POST(new Request(url, {
    method: "POST", body, headers: { origin, "content-type": "application/json", ...headers },
  }));
  expect((await post()).status).toBe(200);
  expect(liveIndexStatus(db).state).toBe("empty");
  store.mergeTradeData({ executions: [buy, sell] });
  expect((await post("{}", { origin: "https://elsewhere.example" })).status).toBe(403);
  expect((await post("{}", { "sec-fetch-site": "same-site" })).status).toBe(403);
  expect((await post("{}", { "content-type": "text/plain" })).status).toBe(415);
  expect((await post('{"file":"other"}')).status).toBe(400);
  expect((await post(" ".repeat(129))).status).toBe(413);
  expect(runLiveIndexJob(db)).toBeUndefined();
  const revision = liveIndexRevision(db);
  expect(await GET(new Request(url + "?revision=1")).json()).toEqual({ revision });
  expect(await GET(new Request(url)).json()).toEqual({ revision, state: "missing" });
  const response = await post();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ state: "running", phase: "calculating" });
  const token = liveJob(db)!.token;
  expect(requestLiveIndex(second.db).state).toBe("running");
  expect(liveJob(second.db)?.token).toBe(token);
  const worker = openLibraryProjectionWorker(path);
  try { expect(worker.runOnce()).toMatchObject({ queue: "live", result: "published" }); }
  finally { worker.close(); }
  expect(requestLiveIndex(db)).toMatchObject({ state: "ready", counts: {
    executionCount: 2, instrumentCount: 1, holdingCount: 0, episodeCount: 1,
  } });
  expect(liveJob(db)).toBeUndefined();
  db.close();
  second.db.close();
  const { read, store: reopened, db: file } = fixture(path);
  const [header, , , metrics] = read().livePairIndex.groups[0].pairs[0];
  expect(Number(metrics[8])).toBe(198);
  file.prepare("INSERT INTO recall_documents(episode_id,draft_json,finalized_json,updated_at) VALUES(?,'{}',?,?)")
    .run(header.id, JSON.stringify({ status: "completed", completedAt: sell.executedAt }), sell.executedAt);
  const full = JSON.parse(JSON.stringify(reopened.getBootstrap()));
  expect(full.reviews).toHaveLength(1);
  const reread = vi.spyOn(reopened, "getExecutions");
  expect(read()).toMatchObject({ ...full, schemaVersion: SQLITE_MIGRATIONS.at(-1)!.version, liveIndexRevision: revision });
  vi.spyOn(sqlite, "openSqliteDatabase").mockReturnValue(file);
  const reply = await getEntry(new Request("http://localhost/api/storage/bootstrap?live=effective"));
  expect(reply.status).toBe(200);
  const live = await reply.json() as { liveEffective: import("../trades/live-effective").EffectiveArchive };
  expect(live).not.toHaveProperty("executions");
  const {liveEffective, ...dynamic} = live;
  expect({...dynamic, executions:takeEffective(liveEffective)}).toEqual(read());
  const raw = await getEntry(new Request("http://localhost/api/storage/bootstrap"));
  expect(await raw.json()).toEqual(read());
  expect(reread).not.toHaveBeenCalled();
});

it("discards a superseded build, publishes 298 on retry and detects monthly-only changes and rollback", () => {
  const path = isolatedFile();
  const { db, store, read } = fixture(path);
  const other = fixture(path);
  store.mergeTradeData({ executions: [buy, sell] });
  requestLiveIndex(db);
  const prepare = pairing.prepareLivePairIndex;
  vi.spyOn(pairing, "prepareLivePairIndex").mockImplementationOnce(input => {
    const result = prepare(input);
    expect(runLiveIndexJob(other.db)).toBeUndefined();
    other.store.reviseTradesDelta({ ...scope, id: "rev", changes: [{ before: sell, after: { ...sell, price: "13" } }] });
    return result;
  });
  expect(runLiveIndexJob(db)).toBe("stale");
  expect(liveIndexStatus(db).state).toBe("stale");
  expect(read().livePairIndex).toBeUndefined();
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  const current = read();
  expect(Number(current.livePairIndex.groups[0].pairs[0][3][8])).toBe(298);
  db.exec("BEGIN; UPDATE instruments SET name='cancel'; DELETE FROM executions; ROLLBACK;");
  expect(read()).toEqual(current);
  const monthly: ImportHistoryEntry = {
    id: "jan", fileName: "jan", sourceLabel: "tiger", importedAt: "2026-02-01", tradeCount: 0, instrumentCount: 1,
    excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0,
    monthly: { documentId: "jan", accountId: "A", templateIds: [], reviewRequired: false, events: [], positions: [
      { accountId: "B", symbol: "AAA", market: "US", phase: "opening", date: "2026-01-01", quantity: "5", source: [] },
    ] },
  };
  const fast = () => JSON.parse(store.getBootstrapJson(true));
  const first = fast();
  const instruments = store.getInstruments.bind(store);
  vi.spyOn(store, "getInstruments").mockImplementationOnce(() => {
    other.store.mergeTradeData({ executions: [], importHistory: [monthly] });
    return instruments();
  });
  expect(fast()).toEqual(first); // Concurrent writer cannot split one response across snapshots.
  expect(liveIndexStatus(db).state).toBe("dirty");
  expect(JSON.parse(store.getBootstrapJson(true))).toEqual(read());
  expect(read().livePairIndex).toBeUndefined();
  expect(runLiveIndexJob(db)).toBeUndefined();
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  expect(read().importHistory[0]).toMatchObject(monthly);
  expect(read().livePairIndex.groups[0].pairs[0][0].initialPosition.quantity).toBe("5");
  expect(takeEffective(fast().liveEffective)[0].source.openingPosition?.quantity).toBe("5");
  expect(read().executions[0].source.openingPosition).toBeUndefined();
  const before = liveIndexRevision(db);
  store.mergeTradeData({ executions: [], importHistory: [{ ...monthly, monthly: { ...monthly.monthly!, positions: [] } }] });
  expect(liveIndexRevision(db)).not.toBe(before);
  expect(read().livePairIndex).toBeUndefined();
});

it("rejects expired claims and corrupt results, preserves the last publication on failure and can publish empty", () => {
  const { db, store, read } = fixture();
  store.mergeTradeData({ executions: [buy] });
  requestLiveIndex(db);
  const expired = liveJob(db)!;
  db.exec("UPDATE live_index_job SET phase='calculating',expires=0");
  expect(liveIndexStatus(db).state).toBe("failed");
  expect(runLiveIndexJob(db)).toBeUndefined();
  requestLiveIndex(db);
  expect(liveJob(db)?.token).not.toEqual(expired.token);
  expect(runLiveIndexJob(db)).toBe("published");
  const last = db.prepare("SELECT * FROM live_index_result").get();
  db.exec("UPDATE instruments SET name='Updated'");
  expect(liveIndexStatus(db).state).toBe("dirty");
  expect(JSON.parse(store.getBootstrapJson(true))).toEqual(read());
  expect(read().executions[0].instrument.name).toBe("Updated");
  db.exec("CREATE TRIGGER fail_publish BEFORE INSERT ON live_index_result BEGIN SELECT RAISE(ABORT,'full'); END;");
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("failed");
  expect(liveIndexStatus(db)).toMatchObject({ state: "failed", updatedAt: last!.updated_at });
  expect(db.prepare("SELECT * FROM live_index_result").get()).toEqual(last);
  db.exec("DROP TRIGGER fail_publish");
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  db.prepare("UPDATE instruments SET metadata_json=?").run(JSON.stringify({
    localizedName: { name: "新名称", source: "fixture", locale: "zh-CN", resolvedAt: buy.executedAt },
  }));
  expect(liveIndexStatus(db).state).toBe("dirty");
  expect(JSON.parse(store.getBootstrapJson(true))).toEqual(read());
  expect(read().executions[0].instrument.localizedName.name).toBe("新名称");
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  db.exec("UPDATE live_index_result SET body='{'");
  expect(JSON.parse(store.getBootstrapJson(true))).toEqual(read());
  expect(liveIndexStatus(db).state).toBe("failed");
  expect(read().livePairIndex).toBeUndefined();
  store.reviseTradesDelta({ ...scope, id: "clear", changes: [{ before: store.getExecutions()[0], after: null }] });
  expect(liveIndexStatus(db).state).toBe("dirty");
  expect(JSON.parse(store.getBootstrapJson(true))).toEqual(read());
  requestLiveIndex(db);
  expect(runLiveIndexJob(db)).toBe("published");
  expect(read()).toMatchObject({ executions: [], livePairIndex: { groups: [] } });
  expect(liveIndexStatus(db)).toMatchObject({ state: "ready", counts: { holdingCount: 0, executionCount: 0 } });
});

it("maintains live revisions only when managed and leaves failed work for manual recovery", () => {
  const path = isolatedFile();
  const { db, store } = fixture(path);
  store.mergeTradeData({ executions: [buy, sell] });
  const standalone = openLibraryProjectionWorker(path);
  try { expect(standalone.runOnce().queue).not.toBe("live"); }
  finally { standalone.close(); }
  expect(liveIndexStatus(db).state).toBe("missing");

  const worker = openLibraryProjectionWorker(path, { maintainLiveIndex: true });
  cleanup.push(() => worker.close());
  const published = { queue: "live", result: "published" };
  expect(worker.runOnce()).toMatchObject(published);
  const net = () => Number(store.getLiveDirectory()!.liveDirectory.rows[0].netPnl);
  expect(net()).toBe(198);
  db.exec("UPDATE executions SET fee='3' WHERE id='buy'");
  expect(worker.runOnce().queue).not.toBe("live");
  expect(worker.runOnce()).toMatchObject(published);
  expect(net()).toBe(196);

  db.exec("UPDATE instruments SET name='Renamed'");
  db.exec("CREATE TRIGGER fail_publish BEFORE INSERT ON live_index_result BEGIN SELECT RAISE(ABORT,'full'); END;");
  expect(worker.runOnce().queue).toBe("evidence");
  expect(worker.runOnce()).toMatchObject({ queue: "live", result: "failed" });
  const failed = liveJob(db);
  expect(failed?.phase).toBe("failed");
  db.exec("DROP TRIGGER fail_publish");
  for (let i = 0; i < 3; i++) expect(worker.runOnce().queue).not.toBe("live");
  expect(liveJob(db)).toEqual(failed);
  requestLiveIndex(db);
  expect(worker.runOnce()).toMatchObject(published);
  expect(net()).toBe(196);
  expect(store.getLiveDirectory()!.liveDirectory.instruments[0].instrument.name).toBe("Renamed");
});

it("respects a running lease at startup and recovers after its expiry", () => {
  const path = isolatedFile();
  const { db, store } = fixture(path);
  store.mergeTradeData({ executions: [buy, sell] });
  requestLiveIndex(db);
  db.exec("UPDATE live_index_job SET phase='calculating'");
  const running = liveJob(db);
  const worker = openLibraryProjectionWorker(path, { maintainLiveIndex: true });
  cleanup.push(() => worker.close());
  expect(worker.runOnce().queue).not.toBe("live");
  expect(liveJob(db)).toEqual(running);
  db.exec("UPDATE live_index_job SET expires=0");
  expect(worker.runOnce()).toMatchObject({ queue: "live", result: "published" });
  expect(liveIndexStatus(db).state).toBe("ready");
});
