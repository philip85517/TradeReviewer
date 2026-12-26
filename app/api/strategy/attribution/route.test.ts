import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradeEpisode, TradeExecution } from "../../../lib/trades/types";
import { captureRecallExecutionEvidence } from "../../../lib/recall/retained-bundles";
import { createRecallDocument } from "../../../lib/recall/document";

const { withStrategyDatabase, getSqliteStore } = vi.hoisted(() => ({
  withStrategyDatabase: vi.fn(),
  getSqliteStore: vi.fn(),
}));

vi.mock("../http", async importOriginal => ({
  ...(await importOriginal<typeof import("../http")>()),
  withStrategyDatabase,
}));

vi.mock("../../../lib/storage/sqlite-store", async importOriginal => ({
  ...(await importOriginal<typeof import("../../../lib/storage/sqlite-store")>()),
  getSqliteStore,
}));

import { GET } from "./route";

const databases: DatabaseSync[] = [];

const instrument = (id: string, currency: string) => ({
  id,
  symbol: id.split(":")[1],
  name: `Fixture ${id}`,
  market: id.split(":")[0],
  currency,
});

function execution(
  id: string,
  accountId: string,
  instrumentId: string,
  side: TradeExecution["side"],
  currency: string,
  tradeNature: TradeExecution["source"]["tradeNature"] = "live",
): TradeExecution {
  return {
    id,
    accountId,
    accountLabel: accountId,
    instrument: instrument(instrumentId, currency),
    side,
    quantity: "1",
    price: "10",
    fee: "0",
    executedAt: `2026-12-21T0${id.endsWith("-buy") ? "1" : "2"}:00:00.000Z`,
    source: { platform: "fixture", row: 1, tradeNature },
  };
}

function episode(
  id: string,
  accountId: string,
  instrumentId: string,
  currency: string,
  tradeNature: TradeExecution["source"]["tradeNature"] = "live",
  status: TradeEpisode["status"] = "closed",
): TradeEpisode {
  const fills = [
    execution(`${id}-buy`, accountId, instrumentId, "buy", currency, tradeNature),
    execution(`${id}-sell`, accountId, instrumentId, "sell", currency, tradeNature),
  ];
  return {
    id,
    accountId,
    accountLabel: accountId,
    instrument: fills[0].instrument,
    direction: "long",
    status,
    startedAt: fills[0].executedAt,
    endedAt: fills[1].executedAt,
    openingQuantity: "1",
    remainingQuantity: status === "closed" ? "0" : "1",
    executions: fills,
  };
}

function formalDocument(
  tradeEpisode: TradeEpisode,
  strategyId: string,
  strategyVersionId: string,
) {
  const document = createRecallDocument(tradeEpisode, "2026-12-22T00:00:00.000Z");
  const snapshot = {
    id: `${tradeEpisode.id}-global`,
    decisionId: "global" as const,
    timeframe: "1D" as const,
    cursor: tradeEpisode.endedAt!,
    executionCursor: tradeEpisode.executions.at(-1)!.id,
    candles: [{ time: tradeEpisode.endedAt!, open: 10, high: 11, low: 9, close: 10, volume: 1 }],
    drawings: [],
    imageDataUrl: "data:image/png;base64,AA==",
    createdAt: "2026-12-22T00:00:00.000Z",
    updatedAt: "2026-12-22T00:00:00.000Z",
    retainedBundleId: `${tradeEpisode.id}-bundle`,
  };
  document.status = "completed";
  document.completedAt = "2026-12-22T00:00:00.000Z";
  document.snapshots = [snapshot];
  document.strategyBinding = {
    strategyId,
    strategyVersionId,
    strategyVersion: 1,
    name: "Fixture strategy",
    rules: { entry: [], risk: [], exit: [] },
    boundAt: "2026-12-21T00:00:00.000Z",
    boundPhase: "pre-entry",
    entryChecks: {},
    riskChecks: {},
    checksCutoff: {
      cursor: tradeEpisode.startedAt,
      executionCursor: tradeEpisode.executions[0].id,
      hasSeenFuture: false,
    },
  };
  document.retainedBundles = [{
    id: `${tradeEpisode.id}-bundle`,
    snapshotId: snapshot.id,
    documentRevision: 0,
    retainedAt: "2026-12-22T00:00:00.000Z",
    executionEvidence: captureRecallExecutionEvidence(tradeEpisode),
    decisions: document.decisions,
    captureContext: {
      cursor: snapshot.cursor,
      executionCursor: snapshot.executionCursor,
      timeframe: snapshot.timeframe,
    },
    planVersionIds: [],
    riskBaselineIds: [],
  }];
  return document;
}

function addFormal(database: DatabaseSync, tradeEpisode: TradeEpisode, strategyId: string, strategyVersionId: string) {
  database.prepare("insert into recall_documents (episode_id, finalized_json) values (?, ?)")
    .run(tradeEpisode.id, JSON.stringify(formalDocument(tradeEpisode, strategyId, strategyVersionId)));
}

function addExecutionRows(database: DatabaseSync, tradeEpisodes: readonly TradeEpisode[]) {
  const insert = database.prepare("insert into executions (id, account, instrument_id) values (?, ?, ?)");
  for (const tradeEpisode of tradeEpisodes) {
    for (const fill of tradeEpisode.executions) insert.run(fill.id, fill.accountId, fill.instrument.id);
  }
}

function installDatabase(database: DatabaseSync, scopes: ReadonlyMap<string, TradeEpisode>) {
  withStrategyDatabase.mockImplementation((work: (db: DatabaseSync) => unknown) => work(database));
  getSqliteStore.mockImplementation(() => ({
    getLibraryScope: ({ accountId, instrumentId }: { accountId: string; instrumentId: string }) => ({
      evidenceEpisodes: [...scopes.values()].filter(episode => episode.accountId === accountId && episode.instrument.id === instrumentId),
    }),
  }));
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  vi.clearAllMocks();
});

describe("GET /api/strategy/attribution", () => {
  it("filters by strategy/version/currency and keeps malformed, missing, stale, and simulated rows excluded", async () => {
    const database = new DatabaseSync(":memory:");
    databases.push(database);
    database.exec(`
      create table executions (id text primary key, account text not null, instrument_id text not null);
      create table recall_documents (episode_id text primary key, finalized_json text);
    `);

    const included = episode("included", "acct-cny", "US:AAA", "CNY");
    const wrongStrategy = episode("wrong-strategy", "acct-cny-2", "US:BBB", "CNY");
    const wrongVersion = episode("wrong-version", "acct-cny-3", "US:BBC", "CNY");
    const wrongCurrency = episode("wrong-currency", "acct-usd", "US:CCC", "USD");
    const stale = episode("stale", "acct-stale", "US:DDD", "CNY", "live", "open");
    const simulated = episode("simulated", "acct-sim", "US:EEE", "CNY", "simulation");
    const scopes = new Map([included, wrongStrategy, wrongVersion, wrongCurrency, stale, simulated].map(item => [
      `${item.accountId}:${item.instrument.id}`,
      item,
    ]));
    addExecutionRows(database, [included, wrongStrategy, wrongVersion, wrongCurrency, stale, simulated]);
    addFormal(database, included, "s-1", "s-1-v1");
    addFormal(database, wrongStrategy, "s-2", "s-2-v1");
    addFormal(database, wrongVersion, "s-1", "s-1-v2");
    addFormal(database, wrongCurrency, "s-1", "s-1-v1");
    addFormal(database, stale, "s-1", "s-1-v1");
    addFormal(database, simulated, "s-1", "s-1-v1");
    database.prepare("insert into recall_documents (episode_id, finalized_json) values (?, ?)")
      .run("malformed", "{not-json");
    const missing = episode("missing", "acct-missing", "US:FFF", "CNY");
    database.prepare("insert into recall_documents (episode_id, finalized_json) values (?, ?)")
      .run("missing", JSON.stringify(formalDocument(missing, "s-1", "s-1-v1")));
    installDatabase(database, scopes);

    const response = await GET(new Request("http://localhost/api/strategy/attribution?strategyId=s-1&strategyVersionId=s-1-v1&currency=cny"));
    expect(response.status).toBe(200);
    const body = await response.json() as {
      episodes: Array<{ episodeId: string }>;
      exclusions: Array<{ episodeId: string; reason: string }>;
    };
    expect(body.episodes.map((item: { episodeId: string }) => item.episodeId)).toEqual(["included"]);
    expect(body.exclusions).toEqual(expect.arrayContaining([
      { episodeId: "malformed", reason: "malformed-formal" },
      { episodeId: "missing", reason: "missing-execution" },
      { episodeId: "stale", reason: "stale" },
      { episodeId: "simulated", reason: "simulated" },
    ]));
    expect(body.episodes).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ episodeId: "wrong-strategy" }),
      expect.objectContaining({ episodeId: "wrong-version" }),
      expect.objectContaining({ episodeId: "wrong-currency" }),
    ]));
    expect(database.isTransaction).toBe(false);
  });

  it("returns a storage 503 and rolls back the read snapshot when the schema is unavailable", async () => {
    const database = new DatabaseSync(":memory:");
    databases.push(database);
    database.exec("create table executions (id text primary key, account text, instrument_id text)");
    installDatabase(database, new Map());

    const response = await GET(new Request("http://localhost/api/strategy/attribution"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: { code: "storage-unavailable", message: "策略存储暂时不可用" },
    });
    expect(database.isTransaction).toBe(false);
  });
});
