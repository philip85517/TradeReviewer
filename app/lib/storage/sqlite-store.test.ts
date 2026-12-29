import { createEmptyEpisodeReviewRecord } from "../reviews/review-metrics";
import { parseBrokerStatement } from "../import/dispatcher";
import { parseTradingViewCsv } from "../import/tradingview";
import { csv, fileFor } from "../import/__fixtures__/tradingview";
import { buildTradeEpisodes } from "../trades/episodes";
import { columnStatement } from "../import/__fixtures__/china-merchants-columns";
import { enrichStatementImport } from "../import/enrich-import";
import { createImportPreview } from "../import/import-preview";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { openSqliteDatabase } from "../../../db/sqlite";
import { SQLITE_MIGRATIONS } from "../../../db/sqlite-schema";
import type { BrowserStatePayload } from "./sqlite-contracts";
import { SqliteStore } from "./sqlite-store";
import { FOUR_MARKET_METADATA, HK_EXPLICIT_METADATA } from "./__fixtures__/market-metadata";

const directories: string[] = [];

it("orders executions through both store read paths", () => {
  const store = createStore();
  const entries = [
    { ...execution, id: "later", executedAt: "2026-01-02T00:00:00.000000001Z", source: { ...execution.source, row: 3 } },
    { ...execution, id: "first", executedAt: "2026-01-02T08:00:00+08:00", source: { ...execution.source, row: 1 } },
    { ...execution, id: "invalid", executedAt: "invalid", source: { ...execution.source, row: 4 } },
  ];
  store.mergeExecutions(entries);
  const ids = (items: readonly { id: string }[]) => items.map(item => item.id);
  expect(ids(store.getExecutions())).toEqual(["first", "later", "invalid"]);
  expect(ids(store.getBootstrap().executions)).toEqual(["first", "later", "invalid"]);
});

it("persists focused answers and rule evidence, and rejects malformed extensions", () => {
  const store = createStore();
  store.mergeExecutions([execution]);
  const record = createEmptyEpisodeReviewRecord("focused-store", instrument.id);
  record.review.keyDecision = "离场确认";
  record.review.planAdherence = "no-plan";
  record.review.ruleChecks = [{sourceEpisodeId:"prior", sourceUpdatedAt:"2026-09-01T00:00:00Z", ruleText:"等待确认", result:"followed"}];
  store.putReview(record);
  expect(store.getReview(record.episodeId)?.review).toMatchObject({keyDecision:"离场确认", planAdherence:"no-plan", ruleChecks:[{ruleText:"等待确认", result:"followed"}]});
  const invalid = JSON.parse(JSON.stringify(record));
  invalid.review.ruleChecks[0].result = "guessed";
  expect(() => store.putReview(invalid)).toThrow("Invalid review");
  expect(store.getReview(record.episodeId)?.review.ruleChecks?.[0].result).toBe("followed");
});

function createStore() {
  const directory = mkdtempSync(join(tmpdir(), "tradereview-store-"));
  directories.push(directory);
  return new SqliteStore(openSqliteDatabase(join(directory, "store.sqlite")));
}

function databaseFor(store: SqliteStore) {
  return (store as unknown as {
    database: ReturnType<typeof openSqliteDatabase>;
  }).database;
}

function snapshotAllTables(store: SqliteStore) {
  const database = databaseFor(store);
  const tables = database.prepare(
    "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name",
  ).all() as Array<{ name: string }>;

  return Object.fromEntries(
    tables.map(({ name }) => [
      name,
      database.prepare(`select * from "${name}"`).all().sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),
    ]),
  );
}

function expectBrowserStateRejectionBeforeTransaction(
  store: SqliteStore,
  browserState: BrowserStatePayload,
) {
  const database = databaseFor(store);
  const before = snapshotAllTables(store);
  const exec = vi.spyOn(database, "exec");

  expect(() => store.mergeBrowserState(browserState)).toThrow();
  expect(exec).not.toHaveBeenCalledWith("begin immediate");
  expect(snapshotAllTables(store)).toEqual(before);
}

const instrument = {
  id: "HK:700",
  symbol: "700",
  name: "腾讯控股",
  market: "HK",
  currency: "HKD",
};

const execution = {
  id: "execution-1",
  source: { platform: "broker", row: 1, fileName: "trades.csv" },
  accountId: "account-1",
  accountLabel: "主账户",
  instrument,
  side: "buy" as const,
  executedAt: "2026-01-02T03:04:05.000Z",
  quantity: "100.000000000000000001",
  price: "123.450000000000000001",
  fee: "0.01",
};

function payload(overrides: Partial<BrowserStatePayload> = {}): BrowserStatePayload {
  return {
    version: 1,
    sourceClientId: "browser-a",
    sourceFingerprint: "migration-1",
    executions: [execution],
    importHistory: [],
    instruments: [instrument],
    reviews: [],
    reviewStates: [],
    tagSuggestions: [],
    marketDataJobs: [],
    settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    dailyCandles: [],
    marketCandles: [],
    coverage: [],
    intervalCoverage: [],
    providerSymbols: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("A股招商银行 import persistence",()=>{
  it("rejects malformed settlement evidence before saving a trade",async()=>{
    const parsed=await parseBrokerStatement({name:"test.pdf",arrayBuffer:async()=>new TextEncoder().encode("%PDF-test").buffer},{extractPdfPages:async()=>columnStatement()});
    const record=parsed.records[0];
    const store=createStore();
    const malformed={...record,source:{...record.source,settlement:{...record.source.settlement!,grossAmount:"NaN"}}};
    expect(()=>store.mergeExecutions([malformed])).toThrow();
    expect(store.getExecutions()).toEqual([]);
    databaseFor(store).close();
  });

  it("dispatches, previews and persists settlement and format evidence without duplicate rows",async()=>{
    const pages=columnStatement();
    const parsed=await parseBrokerStatement({name:"statement.pdf",arrayBuffer:async()=>new TextEncoder().encode("%PDF-test").buffer},{extractPdfPages:async()=>pages});
    if (parsed.broker==='unknown') throw new Error('Expected recognized format');
    const enriched=await enrichStatementImport(parsed,{resolver:async()=>{throw new Error('No external lookup needed');}});
    const preview=createImportPreview("statement.pdf",enriched);
    const store=createStore();
    expect(preview.sourceLabel).toBe("A股招商证券");
    store.mergeExecutions(preview.records);
    expect(store.getExecutions()).toEqual(preview.records);
    store.mergeExecutions(preview.records);
    expect(store.getExecutions()).toHaveLength(2);
    expect(store.getExecutions()[0].source.settlement?.grossAmount).toBe("4000");
    databaseFor(store).close();
  });
});

describe("SqliteStore", () => {
  it("persists four-market metadata currencies and rereads them without guessing unknown markets", () => {
    const store = createStore();
    for (const record of FOUR_MARKET_METADATA) store.putInstrumentMetadata(record);
    store.mergeTradeData({ instruments: [{ id: "HK:701", symbol: "701", name: "历史原币", market: "HK", currency: "USD" }], executions: [] });
    store.putInstrumentMetadata(HK_EXPLICIT_METADATA);

    expect(Object.fromEntries(store.getInstruments().map((item) => [item.id, item.currency]))).toEqual({
      "CN-SH:600000": "CNY", "CN-SZ:000001": "CNY", "HK:700": "HKD", "HK:701": "USD", "US:SPY": "USD",
    });
    expect(store.getInstrumentMetadata(FOUR_MARKET_METADATA.map((record) => `${record.market}:${record.symbol}`))).toEqual(
      expect.arrayContaining(FOUR_MARKET_METADATA.map((record) => expect.objectContaining({ market: record.market, symbol: record.symbol, metadata: expect.objectContaining({ name: record.name }) }))),
    );
    expect(store.getInstrumentMetadata(["HK:701"])[0]).toMatchObject({ currency: "USD", metadata: HK_EXPLICIT_METADATA });
    expect(() => store.putInstrumentMetadata({ ...FOUR_MARKET_METADATA[0], market: "JP" } as unknown as Parameters<SqliteStore["putInstrumentMetadata"]>[0])).toThrow("证券元数据结果无效");
  });

  it("preserves a confirmed account correction when a richer duplicate reimport replaces the row", () => {
    const store = createStore();
    const correction = {
      originalAccountId: "account-1",
      canonicalAccountId: "account-canonical",
      reason: "User confirmed the account identity",
      confirmedOn: "2026-09-12",
      confirmedBy: "user",
    };
    const corrected = { ...execution, accountId: correction.canonicalAccountId };
    store.mergeExecutions([corrected]);
    const originalCreatedAt = "2025-12-01T00:00:00.000Z";
    databaseFor(store).prepare("update executions set evidence_json = ? where id = ?").run(
      JSON.stringify({
        source: corrected.source,
        accountLabel: corrected.accountLabel,
        accountCorrection: correction,
        importAudit: { sourceVersion: "original-parser" },
      }),
      corrected.id,
    );
    databaseFor(store).prepare("update executions set created_at = ? where id = ?").run(originalCreatedAt, corrected.id);

    const reimport = {
      ...execution,
      source: { ...execution.source, inputKind: "statement" as const, feeStatus: "reported" as const },
    };
    expect(store.mergeExecutions([reimport])).toEqual({ inserted: 0, duplicate: 1, conflict: 0 });
    expect(store.getExecutions()[0]).toMatchObject({
      id: execution.id,
      accountId: correction.canonicalAccountId,
      source: reimport.source,
    });
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(execution.id)).toEqual({
      evidence_json: JSON.stringify({
        source: reimport.source,
        accountLabel: reimport.accountLabel,
        accountCorrection: correction,
        importAudit: { sourceVersion: "original-parser" },
      }),
    });
    expect(databaseFor(store).prepare("select created_at from executions where id = ?").get(execution.id)).toEqual({ created_at: originalCreatedAt });
    expect(store.mergeExecutions([reimport])).toEqual({ inserted: 0, duplicate: 1, conflict: 0 });
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(execution.id)).toEqual({
      evidence_json: JSON.stringify({
        source: reimport.source,
        accountLabel: reimport.accountLabel,
        accountCorrection: correction,
        importAudit: { sourceVersion: "original-parser" },
      }),
    });
  });

  it("does not count an explicit same-id filename completion as a new execution", () => {
    const store = createStore();
    const sourceWithoutFilename = { platform: execution.source.platform, row: execution.source.row };
    const original = { ...execution, source: sourceWithoutFilename };
    store.mergeExecutions([original]);
    const originalCreatedAt = "2025-11-01T00:00:00.000Z";
    const originalEvidence = {
      source: original.source,
      accountLabel: original.accountLabel,
      importAudit: { sourceVersion: "original-parser", batch: "original-batch" },
      reviewAudit: { checkedBy: "reviewer", checkedAt: "2025-11-02T00:00:00.000Z" },
    };
    databaseFor(store).prepare("update executions set created_at = ?, evidence_json = ? where id = ?").run(
      originalCreatedAt,
      JSON.stringify(originalEvidence),
      original.id,
    );

    const completed = { ...original, source: { ...original.source, fileName: "statement.csv" } };
    expect(store.mergeTradeData({ executions: [completed], replaceExecutionIds: [original.id] })).toEqual({
      inserted: 0,
      duplicate: 0,
      conflict: 0,
    });
    expect(store.getExecutions()).toHaveLength(1);
    expect(store.getExecutions()[0]).toMatchObject({ id: original.id, source: completed.source });
    expect(databaseFor(store).prepare("select created_at, evidence_json from executions where id = ?").get(original.id)).toEqual({
      created_at: originalCreatedAt,
      evidence_json: JSON.stringify({ ...originalEvidence, source: completed.source }),
    });
  });

  it("keeps creation time and audit evidence when an automatic same-id fee upgrade wins", () => {
    const store = createStore();
    const original = {
      ...execution,
      fee: "0",
      source: { ...execution.source, feeStatus: "unknown" as const },
    };
    store.mergeExecutions([original]);
    const originalCreatedAt = "2025-10-01T00:00:00.000Z";
    const originalEvidence = {
      source: original.source,
      accountLabel: original.accountLabel,
      importAudit: { sourceVersion: "original-parser" },
    };
    databaseFor(store).prepare("update executions set created_at = ?, evidence_json = ? where id = ?").run(
      originalCreatedAt,
      JSON.stringify(originalEvidence),
      original.id,
    );

    const upgraded = {
      ...original,
      fee: "0.01",
      source: { ...original.source, feeStatus: "reported" as const },
    };
    expect(store.mergeExecutions([upgraded])).toEqual({ inserted: 0, duplicate: 1, conflict: 0 });
    expect(store.getExecutions()[0]).toMatchObject({ id: original.id, fee: upgraded.fee, source: upgraded.source });
    expect(databaseFor(store).prepare("select created_at, evidence_json from executions where id = ?").get(original.id)).toEqual({
      created_at: originalCreatedAt,
      evidence_json: JSON.stringify({ ...originalEvidence, source: upgraded.source }),
    });
  });

  it("retains corrected accounts only for the same reviewed printed F4 execution", () => {
    const correction={originalAccountId:execution.accountId,canonicalAccountId:'reviewed-account',reason:'confirmed'};
    const source={...execution.source,platform:'futu',fileFingerprint:'reviewed-file',page:2,row:6,templateId:'F4',timeEvidence:'inferred' as const,timePrecision:'second' as const,sourceTimestampText:'2024/10/30 22:03:16',grossAmount:'1000',cashChange:'998',settlementDate:'2024-10-31'};
    const old={...execution,accountId:correction.canonicalAccountId,executedAt:'2024-10-31T02:03:16Z',source};
    const incoming={...old,accountId:correction.originalAccountId,executedAt:'2024-10-30',source:{...source,timeEvidence:'document' as const,timePrecision:'date-only' as const}};
    const store=createStore();store.mergeExecutions([old]);
    const evidence={source:old.source,accountLabel:old.accountLabel,accountCorrection:correction};
    databaseFor(store).prepare('update executions set evidence_json=? where id=?').run(JSON.stringify(evidence),old.id);
    for(const changed of [
      {...incoming,accountId:'unrelated'},
      {...incoming,quantity:'999'},
      {...incoming,fee:'999'},
      {...incoming,instrument:{...incoming.instrument,id:'US:OTHER',symbol:'OTHER'}},
      {...incoming,source:{...incoming.source,fileFingerprint:'other'}},
      {...incoming,source:{...incoming.source,row:7}},
      {...incoming,source:{...incoming.source,sourceTimestampText:'2024/10/30 22:03:17'}},
      {...incoming,source:{...incoming.source,cashChange:'999'}},
    ]) expect(()=>store.mergeTradeData({executions:[changed],replaceExecutionIds:[old.id]})).toThrow('Account correction replacement identity conflict');
    store.mergeTradeData({executions:[incoming],replaceExecutionIds:[old.id]});
    expect(store.getExecutions()[0]).toMatchObject({accountId:correction.canonicalAccountId,executedAt:'2024-10-30'});
    expect(JSON.parse(databaseFor(store).prepare('select evidence_json from executions where id=?').get(old.id)!.evidence_json as string).accountCorrection).toEqual(correction);
  });

  it("fails closed when a same-id reimport changes the corrected trade quantity", () => {
    const store = createStore();
    const correction = {
      originalAccountId: "account-1",
      canonicalAccountId: "account-canonical",
      reason: "User confirmed the account identity",
      confirmedOn: "2026-09-12",
    };
    const corrected = { ...execution, accountId: correction.canonicalAccountId };
    store.mergeExecutions([corrected]);
    const evidence = {
      source: corrected.source,
      accountLabel: corrected.accountLabel,
      accountCorrection: correction,
    };
    databaseFor(store).prepare("update executions set evidence_json = ? where id = ?").run(
      JSON.stringify(evidence),
      corrected.id,
    );

    const changedQuantity = {
      ...execution,
      quantity: "101",
      source: { ...execution.source, inputKind: "statement" as const },
    };
    expect(() => store.mergeExecutions([changedQuantity])).toThrow(
      "Account correction replacement identity conflict",
    );
    expect(store.getExecutions()[0]).toMatchObject({
      id: execution.id,
      accountId: correction.canonicalAccountId,
      quantity: corrected.quantity,
    });
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(execution.id)).toEqual({
      evidence_json: JSON.stringify(evidence),
    });
  });

  it("carries a confirmed account correction through an explicit execution replacement", () => {
    const store = createStore();
    const correction = {
      originalAccountId: "account-1",
      canonicalAccountId: "account-canonical",
      reason: "User confirmed the account identity",
      confirmedOn: "2026-09-12",
      evidenceVersion: 1,
    };
    const oldExecution = { ...execution, id: "old-execution", accountId: correction.canonicalAccountId };
    store.mergeExecutions([oldExecution]);
    const oldEvidence = {
      source: oldExecution.source,
      accountLabel: oldExecution.accountLabel,
      accountCorrection: correction,
      importAudit: { sourceVersion: "original-parser" },
    };
    const oldCreatedAt = "2025-08-01T00:00:00.000Z";
    databaseFor(store).prepare("update executions set created_at = ?, evidence_json = ? where id = ?").run(
      oldCreatedAt,
      JSON.stringify(oldEvidence),
      oldExecution.id,
    );

    const replacement = {
      ...execution,
      id: "replacement-execution",
      source: { ...execution.source, inputKind: "screenshot" as const },
    };
    expect(store.mergeTradeData({ executions: [replacement], replaceExecutionIds: [oldExecution.id] })).toEqual({
      inserted: 1,
      duplicate: 0,
      conflict: 0,
    });
    expect(store.getExecutions()).toHaveLength(1);
    expect(store.getExecutions()[0]).toMatchObject({
      id: replacement.id,
      accountId: correction.canonicalAccountId,
      source: replacement.source,
    });
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(replacement.id)).toEqual({
      evidence_json: JSON.stringify({
        ...oldEvidence,
        source: replacement.source,
        accountLabel: replacement.accountLabel,
      }),
    });
    const replacementCreatedAt = databaseFor(store).prepare("select created_at from executions where id = ?").get(replacement.id) as { created_at: string };
    expect(replacementCreatedAt.created_at).not.toBe(oldCreatedAt);
  });

  it("fails closed instead of inheriting a correction across different documents with the same trade values", () => {
    const store = createStore();
    const correction = {
      originalAccountId: "account-1",
      canonicalAccountId: "account-canonical",
      reason: "User confirmed the account identity",
      confirmedOn: "2026-09-12",
    };
    const oldExecution = { ...execution, id: "automatic-old", accountId: correction.canonicalAccountId };
    store.mergeExecutions([oldExecution]);
    const oldEvidence = {
      source: oldExecution.source,
      accountLabel: oldExecution.accountLabel,
      accountCorrection: correction,
    };
    databaseFor(store).prepare("update executions set evidence_json = ? where id = ?").run(
      JSON.stringify(oldEvidence),
      oldExecution.id,
    );

    const replacement = {
      ...execution,
      id: "automatic-new",
      source: { ...execution.source, fileName: "different-document.csv", inputKind: "statement" as const },
    };
    expect(() => store.mergeExecutions([replacement])).toThrow(
      "Account correction replacement identity conflict",
    );
    expect(store.getExecutions()).toEqual([
      expect.objectContaining({ id: oldExecution.id, accountId: correction.canonicalAccountId }),
    ]);
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(oldExecution.id)).toEqual({
      evidence_json: JSON.stringify(oldEvidence),
    });
  });

  it("fails closed when source platform, currency, trade scope, simulation run, or row provenance changes", () => {
    const cases = [
      {
        name: "platform",
        incoming: {
          ...execution,
          source: { ...execution.source, platform: "other-broker", inputKind: "statement" as const },
        },
      },
      {
        name: "currency",
        incoming: {
          ...execution,
          instrument: { ...instrument, currency: "USD" },
          source: { ...execution.source, inputKind: "statement" as const },
        },
      },
      {
        name: "trade scope",
        incoming: {
          ...execution,
          source: { ...execution.source, tradeNature: "live" as const, inputKind: "statement" as const },
        },
      },
      {
        name: "row provenance",
        incoming: {
          ...execution,
          source: { ...execution.source, row: 2, inputKind: "statement" as const },
        },
      },
    ];

    for (const { name, incoming } of cases) {
      const store = createStore();
      const correction = {
        originalAccountId: "account-1",
        canonicalAccountId: "account-canonical",
        reason: `User confirmed the account identity for ${name}`,
        confirmedOn: "2026-09-12",
      };
      const corrected = { ...execution, accountId: correction.canonicalAccountId };
      store.mergeExecutions([corrected]);
      const evidence = {
        source: corrected.source,
        accountLabel: corrected.accountLabel,
        accountCorrection: correction,
      };
      databaseFor(store).prepare("update executions set evidence_json = ? where id = ?").run(
        JSON.stringify(evidence),
        corrected.id,
      );

      expect(() => store.mergeExecutions([incoming])).toThrow(
        "Account correction replacement identity conflict",
      );
      expect(store.getExecutions()).toMatchObject([
        expect.objectContaining({ id: corrected.id, accountId: correction.canonicalAccountId }),
      ]);
    }

    const simulationStore = createStore();
    const simulationSource = {
      platform: "tradingview",
      row: 1,
      fileName: "simulation.csv",
      fileFingerprint: "simulation-file",
      inputKind: "tradingview" as const,
      tradingNature: "simulated" as const,
      tradeNature: "simulation" as const,
      simulationRunId: "run-a",
      simulationTradeId: "1",
      simulationRole: "entry" as const,
      timePrecision: "date-only" as const,
      sourceTimezone: "Asia/Shanghai",
    };
    const simulationExecution = {
      ...execution,
      id: "simulation-corrected",
      executedAt: "2026-01-02",
      accountId: "account-canonical",
      source: simulationSource,
    };
    simulationStore.mergeExecutions([simulationExecution]);
    const simulationEvidence = {
      source: simulationSource,
      accountLabel: simulationExecution.accountLabel,
      accountCorrection: {
        originalAccountId: "account-1",
        canonicalAccountId: "account-canonical",
        reason: "User confirmed the simulated account identity",
        confirmedOn: "2026-09-12",
      },
    };
    databaseFor(simulationStore).prepare("update executions set evidence_json = ? where id = ?").run(
      JSON.stringify(simulationEvidence),
      simulationExecution.id,
    );
    const differentRun = {
      ...simulationExecution,
      accountId: "account-1",
      source: { ...simulationSource, simulationRunId: "run-b", inputKind: "statement" as const },
    };
    expect(() => simulationStore.mergeExecutions([differentRun])).toThrow(
      "Account correction replacement identity conflict",
    );
    expect(simulationStore.getExecutions()).toMatchObject([
      expect.objectContaining({ id: simulationExecution.id, accountId: "account-canonical" }),
    ]);
  });

  it("fails closed in ordinary mergeExecutions when a canonical same-id source changes", () => {
    const store = createStore();
    const correction = {
      originalAccountId: "account-1",
      canonicalAccountId: "account-canonical",
      reason: "User confirmed the account identity",
      confirmedOn: "2026-09-12",
    };
    const corrected = { ...execution, accountId: correction.canonicalAccountId };
    store.mergeExecutions([corrected]);
    const evidence = {
      source: corrected.source,
      accountLabel: corrected.accountLabel,
      accountCorrection: correction,
    };
    databaseFor(store).prepare("update executions set evidence_json = ? where id = ?").run(
      JSON.stringify(evidence),
      corrected.id,
    );

    const changedSource = {
      ...corrected,
      source: { ...corrected.source, platform: "other-broker", row: 2, inputKind: "statement" as const },
    };
    expect(() => store.mergeExecutions([changedSource])).toThrow(
      "Account correction identity conflict",
    );
    expect(store.getExecutions()).toMatchObject([
      expect.objectContaining({ id: corrected.id, accountId: correction.canonicalAccountId, source: corrected.source }),
    ]);
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(corrected.id)).toEqual({
      evidence_json: JSON.stringify(evidence),
    });
  });

  it("fails closed in mergeTradeData without replacements when a canonical same-id scope changes", () => {
    const store = createStore();
    const correction = {
      originalAccountId: "account-1",
      canonicalAccountId: "account-canonical",
      reason: "User confirmed the account identity",
      confirmedOn: "2026-09-12",
    };
    const corrected = { ...execution, accountId: correction.canonicalAccountId };
    store.mergeExecutions([corrected]);
    const evidence = {
      source: corrected.source,
      accountLabel: corrected.accountLabel,
      accountCorrection: correction,
    };
    databaseFor(store).prepare("update executions set evidence_json = ? where id = ?").run(
      JSON.stringify(evidence),
      corrected.id,
    );

    const changedScope = {
      ...corrected,
      source: { ...corrected.source, tradeNature: "live" as const, inputKind: "statement" as const },
    };
    expect(() => store.mergeTradeData({ executions: [changedScope] })).toThrow(
      "Account correction identity conflict",
    );
    expect(store.getExecutions()).toMatchObject([
      expect.objectContaining({ id: corrected.id, accountId: correction.canonicalAccountId, source: corrected.source }),
    ]);
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(corrected.id)).toEqual({
      evidence_json: JSON.stringify(evidence),
    });
  });

  it("preserves a confirmed account correction when reviseTrades rewrites the same execution", () => {
    const store = createStore();
    const correction = {
      originalAccountId: "account-1",
      canonicalAccountId: "account-canonical",
      reason: "User confirmed the account identity",
      confirmedOn: "2026-09-12",
    };
    const corrected = { ...execution, accountId: correction.canonicalAccountId };
    store.mergeExecutions([corrected]);
    const evidence = {
      source: corrected.source,
      accountLabel: corrected.accountLabel,
      accountCorrection: correction,
      importAudit: { sourceVersion: "original-parser" },
    };
    databaseFor(store).prepare("update executions set evidence_json = ? where id = ?").run(
      JSON.stringify(evidence),
      corrected.id,
    );

    const after = { ...corrected, quantity: "101" };
    store.reviseTrades({
      id: "revision-preserves-correction",
      instrumentId: instrument.id,
      accountId: correction.canonicalAccountId,
      reason: "Correct the reported quantity",
      changes: [{ before: corrected, after }],
    });

    expect(store.getExecutions()[0]).toMatchObject({
      id: corrected.id,
      accountId: correction.canonicalAccountId,
      quantity: "101",
    });
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(corrected.id)).toEqual({
      evidence_json: JSON.stringify({
        ...evidence,
        source: after.source,
        accountLabel: after.accountLabel,
      }),
    });
  });

  it("does not inherit a correction for a different explicit replacement trade", () => {
    const store = createStore();
    const correction = {
      originalAccountId: "account-1",
      canonicalAccountId: "account-canonical",
      reason: "User confirmed the account identity",
      confirmedOn: "2026-09-12",
    };
    const oldExecution = { ...execution, id: "old-corrected-execution", accountId: correction.canonicalAccountId };
    store.mergeExecutions([oldExecution]);
    const oldEvidence = {
      source: oldExecution.source,
      accountLabel: oldExecution.accountLabel,
      accountCorrection: correction,
    };
    databaseFor(store).prepare("update executions set evidence_json = ? where id = ?").run(
      JSON.stringify(oldEvidence),
      oldExecution.id,
    );

    const differentTrade = {
      ...execution,
      id: "different-replacement-execution",
      quantity: "101",
      source: { ...execution.source, inputKind: "screenshot" as const },
    };
    expect(() => store.mergeTradeData({ executions: [differentTrade], replaceExecutionIds: [oldExecution.id] })).toThrow(
      "Account correction replacement identity conflict",
    );
    expect(store.getExecutions()[0]).toMatchObject({
      id: oldExecution.id,
      accountId: correction.canonicalAccountId,
      quantity: oldExecution.quantity,
    });
    expect(databaseFor(store).prepare("select evidence_json from executions where id = ?").get(oldExecution.id)).toEqual({
      evidence_json: JSON.stringify(oldEvidence),
    });
  });

  it("persists monthly provenance and auxiliary evidence including no-trade months", () => {
    const store = createStore();
    const monthly = {
      documentId: "statement-a", templateIds: ["futu-combined"], month: "2025-06", accountId: "account-1", timePolicy: "原件香港时间",
      positions: [{ accountId: "account-1", market: "HK", symbol: "700", phase: "opening" as const, date: "2025-06-01", quantity: "100", source: [{ page: 2, row: 3 }] }],
      events: [], reviewRequired: true,
    };
    const history = { id: "import:statement-a", fileName: "2025-06.pdf", sourceLabel: "富途", importedAt: "2025-07-01T00:00:00Z", tradeCount: 0, instrumentCount: 0, excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0, monthly };
    store.mergeTradeData({ executions: [], importHistory: [history] });
    expect(store.getBootstrap().importHistory[0].monthly).toEqual(monthly);
    store.mergeTradeData({ executions: [{ ...execution, source: { ...execution.source, timeEvidence: "user", templateId: "futu-legacy", openingPosition: monthly.positions[0] } }] });
    expect(store.getExecutions()[0].source).toMatchObject({ timeEvidence: "user", templateId: "futu-legacy", openingPosition: monthly.positions[0] });
    expect(() => store.mergeTradeData({ executions: [], importHistory: [{ ...history, monthly: { ...monthly, positions: [{ ...monthly.positions[0], quantity: 123 as unknown as string }] } }] })).toThrow("Invalid monthly statement evidence");
  });

  it("derives a legacy supplement scope only from its exact trade revision audit", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const monthly = {
      documentId: "supplement-document",
      templateIds: ["tiger"],
      accountId: execution.accountId,
      positions: [],
      events: [],
      reviewRequired: true,
      historyIncomplete: true,
    };
    const history = {
      id: "supplement:legacy-scope",
      fileName: "scoped.pdf",
      sourceLabel: "补充",
      importedAt: "2026-09-29T00:00:00Z",
      tradeCount: 1,
      instrumentCount: 1,
      excludedInstrumentCount: 0,
      excludedRecordCount: 0,
      duplicateTradeCount: 0,
      unresolvedInstrumentCount: 0,
      monthly,
    };
    const after = { ...execution, source: { ...execution.source, batchId: history.id } };
    store.reviseTrades({
      id: history.id,
      instrumentId: execution.instrument.id,
      accountId: execution.accountId,
      reason: "补充证据",
      changes: [{ before: execution, after }],
      expectedScope: [execution],
      importHistory: history,
    });

    expect(store.getBootstrap().importHistory[0].monthly?.evidenceScope).toEqual({
      instrumentId: execution.instrument.id,
      accountId: execution.accountId,
    });
  });

  it("fails closed when a legacy supplement revision does not match the monthly account", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const history = {
      id: "supplement:mismatched-scope",
      fileName: "scoped.pdf",
      sourceLabel: "补充",
      importedAt: "2026-09-29T00:00:00Z",
      tradeCount: 1,
      instrumentCount: 1,
      excludedInstrumentCount: 0,
      excludedRecordCount: 0,
      duplicateTradeCount: 0,
      unresolvedInstrumentCount: 0,
      monthly: {
        documentId: "supplement-document",
        templateIds: ["tiger"],
        accountId: "another-account",
        positions: [],
        events: [],
        reviewRequired: true,
      },
    };
    const after = { ...execution, source: { ...execution.source, batchId: history.id } };
    store.reviseTrades({
      id: history.id,
      instrumentId: execution.instrument.id,
      accountId: execution.accountId,
      reason: "补充证据",
      changes: [{ before: execution, after }],
      expectedScope: [execution],
      importHistory: history,
    });

    expect(store.getBootstrap().importHistory[0].monthly).toBeUndefined();
  });

  it("does not treat a legacy supplement without a revision audit as full-document evidence", () => {
    const store = createStore();
    const history = {
      id: "supplement:without-audit",
      fileName: "scoped.pdf",
      sourceLabel: "补充",
      importedAt: "2026-09-29T00:00:00Z",
      tradeCount: 1,
      instrumentCount: 1,
      excludedInstrumentCount: 0,
      excludedRecordCount: 0,
      duplicateTradeCount: 0,
      unresolvedInstrumentCount: 0,
      monthly: {
        documentId: "supplement-document",
        templateIds: ["tiger"],
        accountId: execution.accountId,
        positions: [],
        events: [],
        reviewRequired: true,
      },
    };
    store.mergeTradeData({ executions: [], importHistory: [history] });

    expect(store.getBootstrap().importHistory[0].monthly).toBeUndefined();
  });

  it("drops a malformed persisted monthly scope instead of widening it during bootstrap", () => {
    const store = createStore();
    const history = {
      id: "import:corrupted-monthly-scope",
      fileName: "statement.pdf",
      sourceLabel: "账单",
      importedAt: "2026-09-29T00:00:00Z",
      tradeCount: 0,
      instrumentCount: 0,
      excludedInstrumentCount: 0,
      excludedRecordCount: 0,
      duplicateTradeCount: 0,
      unresolvedInstrumentCount: 0,
      monthly: {
        documentId: "statement-document",
        templateIds: ["tiger"],
        accountId: execution.accountId,
        positions: [],
        events: [],
        reviewRequired: false,
      },
    };
    store.mergeTradeData({ executions: [], importHistory: [history] });
    const corrupted = {
      ...history,
      monthly: { ...history.monthly, evidenceScope: { instrumentId: "HK:0700", accountId: execution.accountId } },
    };
    databaseFor(store).prepare("update import_batches set reconciliation_json = ? where id = ?").run(
      JSON.stringify(corrupted),
      history.id,
    );

    expect(store.getBootstrap().importHistory[0].monthly).toBeUndefined();
  });
  it("roundtrips simulated source evidence and retains canonical run provenance", async () => {
    const store = createStore();
    const {records} = await parseBrokerStatement(fileFor());
    const other = await parseBrokerStatement(fileFor(csv.replaceAll('signal, quoted','new run')));
    store.mergeExecutions(records);
    store.mergeExecutions(records);
    store.mergeExecutions(other.records);
    const restored=store.getBootstrap().executions;
    expect(restored).toHaveLength(4);
    expect(restored.find(r=>r.id===records[1].id)?.source).toEqual(records[1].source);
    const episodes=buildTradeEpisodes(restored);
    expect(episodes).toHaveLength(1);
    expect(new Set(episodes[0].executions.map(record=>record.source.simulationRunId)).size).toBe(2);
  });

  it("restores simulation notes and drawings for the exact episode after reopening SQLite", async () => {
    const directory=mkdtempSync(join(tmpdir(), 'simulation-reopen-'));
    directories.push(directory);
    const path=join(directory,'store.sqlite');
    const first=new SqliteStore(openSqliteDatabase(path));
    const {records}=await parseBrokerStatement(fileFor());
    first.mergeExecutions(records);
    const episode=buildTradeEpisodes(records)[0];
    const review=createEmptyEpisodeReviewRecord(episode.id,episode.instrument.id,'2026-09-07T00:00:00Z');
    review.plan.thesis='等待突破后再入场';
    first.putReview(review);
    const state={version:2 as const,episodeId:episode.id,replayCursor:episode.startedAt,timeframe:'1D' as const,activePanelTab:'notes' as const,drawings:[{version:2 as const,id:'simulation-line',episodeId:episode.id,name:'风险线',tool:'horizontal-line' as const,anchors:[{time:episode.startedAt,price:9}],style:{color:'#fff',lineWidth:1,opacity:1},zIndex:0,hidden:false,locked:false,visibleOn:'all' as const,stage:'during-replay' as const,createdAtCursor:episode.startedAt}]};
    first.putReviewState(state);
    const other=await parseBrokerStatement(fileFor(csv.replaceAll('signal, quoted','another run')));
    first.mergeExecutions(other.records);
    databaseFor(first).close();
    const reopened=new SqliteStore(openSqliteDatabase(path));
    expect(reopened.getBootstrap().reviews).toEqual([review]);
    expect(reopened.getBootstrap().reviewStates).toEqual([state]);
    const restoredEpisodes=buildTradeEpisodes(reopened.getExecutions());
    expect(restoredEpisodes.map(e=>e.id)).toContain(episode.id);
    expect(restoredEpisodes).toHaveLength(1);
    databaseFor(reopened).close();
  });

  it("rejects stale-client CSV security conflicts against persisted and incoming records", async () => {
    const store=createStore();
    const a=await parseBrokerStatement(fileFor());
    const b=await parseBrokerStatement(fileFor(csv,'演示回放_SSE_123457_2099-01-15.csv'));
    expect(a.records).toHaveLength(2);
    expect(b.records).toHaveLength(2);
    store.mergeExecutions(a.records);
    expect(()=>store.mergeExecutions(b.records)).toThrow(/simulation.*context/i);
    expect(store.getExecutions()).toEqual(a.records);
    const empty=createStore();
    expect(()=>empty.mergeExecutions([...a.records,...b.records])).toThrow(/simulation.*context/i);
    expect(empty.getExecutions()).toHaveLength(0);
  });

  it("rejects invalid simulation evidence atomically", async () => {
    const store=createStore();
    const {records}=await parseBrokerStatement(fileFor());
    const invalid={...records[0], source:{...records[0].source,simulationRunId:undefined}};
    expect(()=>store.mergeExecutions([records[1],invalid])).toThrow(/simulation/i);
    expect(store.getExecutions()).toHaveLength(0);
  });
  it("preserves text trade IDs and historical roleless TradingView source reports", async () => {
    const textIds=await parseBrokerStatement(fileFor(csv.replace(/^1,/gm,"trade-alpha,")));
    expect(textIds.records.map(record=>record.source.sourceTradeId)).toEqual(["trade-alpha","trade-alpha"]);
    const textIdStore=createStore();
    textIdStore.mergeExecutions(textIds.records);
    expect(textIdStore.getExecutions()).toEqual(textIds.records);

    const {records}=await parseBrokerStatement(fileFor());
    const historicalSource = { ...records[1].source };
    delete historicalSource.simulationRole;
    const historicalExit={ ...records[1], source: historicalSource };
    expect(historicalExit.source.sourceReport).toEqual(records[1].source.sourceReport);
    const historicalStore=createStore();
    historicalStore.mergeExecutions([historicalExit]);
    expect(historicalStore.getExecutions()).toEqual([historicalExit]);
  });
  it("roundtrips the legacy TradingView simulationTradeId and report evidence", () => {
    const legacy=parseTradingViewCsv({
      fileName: "演示回放_SSE_123456.csv",
      bytes: new TextEncoder().encode(csv),
      fileFingerprint: "legacy-fingerprint",
    });
    expect(legacy.records[1].source.simulationTradeId).toBe("1");
    expect(legacy.records[1].source.simulationReport).toBeDefined();
    const store=createStore();
    store.mergeExecutions(legacy.records);
    expect(store.getExecutions()).toEqual(legacy.records);
  });
  it("accepts current TradingView source reports but keeps nature and financial evidence strict", async () => {
    const {records}=await parseBrokerStatement(fileFor());
    const invalidRecords = [
      {
        ...records[0],
        source: { ...records[0].source, tradingNature: "live" as const },
      },
      {
        ...records[0],
        source: { ...records[0].source, simulationTradeId: "2" },
      },
      {
        ...records[1],
        source: {
          ...records[1].source,
          sourceReport: { ...records[1].source.sourceReport!, netPnl: "NaN" },
        },
      },
    ];

    for (const invalid of invalidRecords) {
      const store=createStore();
      expect(()=>store.mergeExecutions([invalid])).toThrow(/simulation|report/i);
      expect(store.getExecutions()).toHaveLength(0);
    }
  });
  it("returns a complete bootstrap with empty production data", () => {
    const store = createStore();
    const bootstrap = store.getBootstrap();
    const applied = databaseFor(store).prepare("select max(version) as version from schema_migrations").get() as { version: number };
    expect(applied.version).toBeGreaterThan(0);
    expect(applied.version).toBe(SQLITE_MIGRATIONS.at(-1)!.version);
    expect(bootstrap.schemaVersion).toBe(applied.version);

    expect(bootstrap).toMatchObject({
      executions: [], importHistory: [], instruments: [], reviews: [],
      tagSuggestions: [], marketDataJobs: [], settings: {},
    });
    expect(bootstrap.migration).toBeNull();
  });

  it("upserts an instrument and execution in one transaction", () => {
    const store = createStore();
    expect(store.mergeExecutions([execution])).toEqual({ inserted: 1, duplicate: 0, conflict: 0 });
    expect(store.getExecutions()).toEqual([execution]);
    expect(store.getInstruments()).toEqual([instrument]);
  });

  it("round-trips simulated trade scope and import history", () => {
    const store = createStore();
    const simulated = {
      ...execution,
      id: "simulation-execution-1",
      source: {
        ...execution.source,
        platform: "tradingview",
        inputKind: "tradingview" as const,
        tradeNature: "simulation" as const,
        simulationRunId: "tradingview:run-a",
        sourceTradeId: "1",
        simulationRole: "entry" as const,
        timePrecision: "date-only" as const,
        sourceTimezone: "Asia/Shanghai",
      },
    };
    const history = {
      id: "tradingview:run-a",
      fileName: "演示回放_SSE_123456_2099-01-15.csv",
      sourceLabel: "TradingView · 模拟盘",
      importedAt: "2026-09-09T00:00:00.000Z",
      tradeCount: 2,
      instrumentCount: 1,
      excludedInstrumentCount: 0,
      excludedRecordCount: 0,
      duplicateTradeCount: 0,
      unresolvedInstrumentCount: 0,
      sourceKind: "tradingview" as const,
      tradeNature: "simulation" as const,
      simulationRunId: "tradingview:run-a",
    };

    store.mergeTradeData({
      instruments: [instrument],
      executions: [simulated],
      importHistory: [history],
    });

    expect(store.getExecutions()).toEqual([simulated]);
    expect(store.getImportHistory()).toEqual([history]);
    expect(
      databaseFor(store)
        .prepare("select trade_nature, simulation_run_id from executions")
        .all(),
    ).toEqual([
      { trade_nature: "simulation", simulation_run_id: "tradingview:run-a" },
    ]);
  });

  it("preserves an explicitly confirmed grey-market session across reopening storage", () => {
    const directory = mkdtempSync(join(tmpdir(), "tradereview-session-"));
    directories.push(directory);
    const path = join(directory, "store.sqlite");
    const fill = { ...execution, source: { ...execution.source, tradingSession: "grey-market" as const } };
    const first = new SqliteStore(openSqliteDatabase(path));
    first.mergeExecutions([fill]);
    databaseFor(first).close();
    const reopened = new SqliteStore(openSqliteDatabase(path));
    expect(reopened.getExecutions()).toEqual([fill]);
    databaseFor(reopened).close();
  });

  it("persists trade, market data, and refresh jobs across a database reopen", () => {
    const directory = mkdtempSync(join(tmpdir(), "tradereview-reopen-"));
    directories.push(directory);
    const databasePath = join(directory, "store.sqlite");
    const firstStore = new SqliteStore(openSqliteDatabase(databasePath));
    const candle = {
      instrumentId: instrument.id,
      tradingDate: "2026-01-02",
      open: "120",
      high: "125",
      low: "119",
      close: "123.45",
      volume: "1000",
      currency: instrument.currency,
      provider: "eastmoney" as const,
      providerSymbol: "116.00700",
      adjustmentMode: "raw" as const,
      fetchedAt: "2026-01-03T00:00:00.000Z",
    };
    const job = {
      instrumentId: instrument.id,
      symbol: instrument.symbol,
      market: instrument.market,
      requestedAt: "2026-01-03T00:00:00.000Z",
      status: "complete" as const,
      intervals: [
        { interval: "1D" as const, status: "complete" as const },
        { interval: "15m" as const, status: "partial" as const, message: "部分区间无数据" },
      ],
    };

    firstStore.mergeExecutions([execution]);
    firstStore.commitMarketData({
      instrumentId: instrument.id,
      candles: [candle],
      coverage: [{ startDate: "2026-01-02", endDate: "2026-01-02", status: "complete", missingTradingDates: [] }],
      providerSymbol: { provider: "eastmoney", symbol: candle.providerSymbol },
    });
    firstStore.putMarketDataJob(job);
    databaseFor(firstStore).close();

    const reopenedStore = new SqliteStore(openSqliteDatabase(databasePath));
    expect(reopenedStore.getExecutions()).toEqual([execution]);
    expect(reopenedStore.getDailyCandles(instrument.id)).toEqual([candle]);
    expect(reopenedStore.getCoverageSegments(instrument.id)).toEqual([
      expect.objectContaining({ startDate: "2026-01-02", endDate: "2026-01-02", status: "complete" }),
    ]);
    expect(reopenedStore.getMarketDataJobs()).toEqual([job]);
  });

  it("persists refresh jobs that track the native 1h interval", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const job = {
      instrumentId: instrument.id,
      symbol: instrument.symbol,
      market: instrument.market,
      requestedAt: "2026-01-03T00:00:00.000Z",
      status: "partial" as const,
      intervals: [
        { interval: "1D" as const, status: "complete" as const },
        { interval: "1h" as const, status: "partial" as const },
      ],
    };

    store.putMarketDataJob(job);

    expect(store.getMarketDataJobs()).toEqual([job]);
  });

  it("persists the latest provider error both in the job payload and diagnostic column", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const job = {
      instrumentId: instrument.id,
      symbol: instrument.symbol,
      market: instrument.market,
      requestedAt: "2026-01-03T00:00:00.000Z",
      status: "source-unavailable" as const,
      error: {
        code: "source-unavailable",
        message: "百度行情源未返回该股票数据",
      },
      intervals: [
        { interval: "1D" as const, status: "complete" as const },
        {
          interval: "1h" as const,
          status: "source-unavailable" as const,
          error: {
            code: "source-unavailable",
            message: "百度行情源未返回该股票数据",
          },
        },
      ],
    };

    store.putMarketDataJob(job);

    expect(store.getMarketDataJobs()).toEqual([job]);
    expect(
      databaseFor(store)
        .prepare("select error_json from market_data_jobs where id = ?")
        .get(instrument.id),
    ).toEqual({
      error_json: JSON.stringify(job.error),
    });
  });

  it("preserves resolved instrument metadata when later executions upsert the core instrument", () => {
    const store = createStore();
    const metadata = {
      market: "HK" as const,
      symbol: "700",
      name: "腾讯控股",
      assetType: "stock" as const,
      source: "hkex" as const,
      confidence: "official" as const,
      resolvedAt: "2026-01-01T00:00:00.000Z",
    };

    store.mergeTradeData({ instruments: [{ ...instrument, metadata }], executions: [] });
    store.mergeExecutions([execution]);

    expect(store.getInstruments()).toEqual([{ ...instrument, metadata }]);
    expect(store.getBootstrap().instruments).toEqual([{ ...instrument, metadata }]);
  });

  it("projects only requested instrument rows for metadata hydration", () => {
    const store = createStore();
    const target = {
      id: "US:AAPL",
      symbol: "AAPL",
      name: "Apple Inc.",
      market: "US",
      currency: "USD",
      metadata: {
        market: "US" as const,
        symbol: "AAPL",
        name: "Apple Inc.",
        assetType: "stock" as const,
        source: "nasdaq" as const,
        confidence: "official" as const,
        resolvedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    store.mergeTradeData({ instruments: [instrument, target], executions: [] });
    const bootstrap = vi.spyOn(store, "getBootstrap");

    expect(store.getInstrumentMetadata([target.id, instrument.id])).toEqual([
      instrument,
      target,
    ]);
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("updates one instrument metadata row without reading or rewriting executions", () => {
    const store = createStore();
    const original = {
      id: "US:AAPL",
      symbol: "AAPL",
      name: "Historical Apple",
      market: "US",
      currency: "USD",
    };
    const originalExecution = { ...execution, id: "apple-execution", instrument: original };
    store.mergeTradeData({ instruments: [original], executions: [originalExecution] });
    const database = databaseFor(store);
    const before = database.prepare("select id, quantity, price, fee from executions").all();
    const metadata = {
      market: "US" as const,
      symbol: "AAPL",
      name: "Apple Inc.",
      localizedName: {
        name: "苹果公司",
        locale: "zh-CN" as const,
        source: "tencent",
        resolvedAt: "2026-01-01T00:00:00.000Z",
      },
      assetType: "stock" as const,
      source: "nasdaq" as const,
      confidence: "official" as const,
      resolvedAt: "2026-01-01T00:00:00.000Z",
    };

    store.putInstrumentMetadata(metadata);

    expect(database.prepare("select id, quantity, price, fee from executions").all()).toEqual(before);
    expect(store.getInstrumentMetadata([original.id])).toEqual([{
      ...original,
      localizedName: metadata.localizedName,
      metadata,
    }]);

    store.putInstrumentMetadata({
      ...metadata,
      source: "sec",
      localizedName: undefined,
      resolvedAt: "2026-02-01T00:00:00.000Z",
    });
    expect(store.getInstrumentMetadata([original.id])[0]).toMatchObject({
      name: "Historical Apple",
      currency: "USD",
      localizedName: metadata.localizedName,
      metadata: {
        source: "sec",
        localizedName: metadata.localizedName,
        resolvedAt: "2026-02-01T00:00:00.000Z",
      },
    });
  });

  it("merges exchange independently and rejects equal-time conflicts", () => {
    const store = createStore();
    const base = { market: "US" as const, symbol: "AAPL", name: "Apple Inc.", assetType: "stock" as const, source: "nasdaq" as const, confidence: "official" as const, resolvedAt: "2026-01-01T00:00:00.000Z" };
    const exchange = { code: "NASDAQ", source: "provider", resolvedAt: "2026-02-01T00:00:00.000Z" };
    store.putInstrumentMetadata({ ...base, exchange });
    store.putInstrumentMetadata({ ...base, resolvedAt: "2026-03-01T00:00:00.000Z" });
    store.putInstrumentMetadata({ ...base, exchange: { ...exchange, code: "OLD", resolvedAt: "2026-01-01T00:00:00.000Z" } });
    expect(store.getInstrumentMetadata(["US:AAPL"])[0]?.metadata?.exchange).toEqual(exchange);
    const newer = { ...exchange, code: "NEW", resolvedAt: "2026-04-01T00:00:00.000Z" };
    store.putInstrumentMetadata({ ...base, exchange: newer });
    expect(store.getInstrumentMetadata(["US:AAPL"])[0]?.metadata?.exchange).toEqual(newer);
    expect(() => store.putInstrumentMetadata({ ...base, exchange: { ...newer, code: "CONFLICT" } })).toThrow();
    expect(store.getInstrumentMetadata(["US:AAPL"])[0]?.metadata?.exchange).toEqual(newer);
  });

  it("rejects invalid exchange on a duplicate execution without changing stored data", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const before = store.getExecutions();
    const metadata = { market: execution.instrument.market, symbol: execution.instrument.symbol, name: execution.instrument.name, assetType: "stock", source: "nasdaq", confidence: "official", resolvedAt: "2026-01-01T00:00:00.000Z", exchange: null };
    const duplicate = { ...execution, instrument: { ...execution.instrument, metadata } } as unknown as typeof execution;
    expect(() => store.mergeExecutions([duplicate])).toThrow(/Invalid/);
    expect(store.getExecutions()).toEqual(before);
  });

  it("validates generic exchange on insert and preserves legacy observations on refresh", () => {
    const store = createStore();
    const base = { market: "US" as const, symbol: "AAPL", name: "Apple Inc.", assetType: "stock" as const, source: "nasdaq" as const, confidence: "official" as const, resolvedAt: "2026-01-01T00:00:00.000Z" };
    const instrument = { id: "US:AAPL", market: "US", symbol: "AAPL", name: "Apple Inc.", currency: "USD" };
    const exchange = { code: "NASDAQ", source: "legacy", resolvedAt: "2026-02-01T00:00:00.000Z" };
    const invalid = { ...base, exchange: null } as unknown as typeof base;
    expect(() => store.mergeTradeData({ executions: [], instruments: [{ ...instrument, metadata: invalid }] })).toThrow(/Invalid/);
    expect(store.getInstrumentMetadata([instrument.id])).toEqual([]);
    const legacy = { ...base, source: "legacy-provider", exchange } as unknown as typeof base;
    store.mergeTradeData({ executions: [], instruments: [{ ...instrument, metadata: legacy }] });
    expect(() => store.mergeTradeData({ executions: [], instruments: [{ ...instrument, metadata: invalid }] })).toThrow(/Invalid/);
    expect(store.getInstrumentMetadata([instrument.id])[0]?.metadata?.exchange).toEqual(exchange);
    store.putInstrumentMetadata({ ...base, resolvedAt: "2026-03-01T00:00:00.000Z" });
    expect(store.getInstrumentMetadata([instrument.id])[0]?.metadata?.exchange).toEqual(exchange);
  });

  it("preserves valid localized layers from a legacy envelope and ignores malformed lookup", () => {
    const store = createStore();
    const base = { market: "US" as const, symbol: "AAPL", name: "Apple Inc.", assetType: "stock" as const, source: "nasdaq" as const, confidence: "official" as const, resolvedAt: "2026-01-01T00:00:00.000Z" };
    const localizedName = { name: "苹果公司", locale: "zh-CN" as const, source: "tencent", resolvedAt: "2026-02-01T00:00:00.000Z" };
    const localizedNameLookup = { checkedAt: "2026-02-02T00:00:00.000Z", source: "nasdaq" as const };
    const instrument = { id: "US:AAPL", market: "US", symbol: "AAPL", name: "Apple Inc.", currency: "USD" };
    const legacy = { ...base, assetType: "legacy", localizedName, localizedNameLookup } as unknown as typeof base;
    store.mergeTradeData({ executions: [], instruments: [{ ...instrument, metadata: legacy }] });
    const malformed = { ...base, localizedNameLookup: { ...localizedNameLookup, checkedAt: "bad" } };
    store.mergeTradeData({ executions: [], instruments: [{ ...instrument, metadata: malformed }] });
    expect(store.getInstrumentMetadata([instrument.id])[0]).toMatchObject({ localizedName, metadata: { localizedName, localizedNameLookup } });
  });

  it("preserves localized layers across generic refresh", () => {
    const store = createStore();
    const base = { market: "US" as const, symbol: "AAPL", name: "Apple Inc.", assetType: "stock" as const, source: "nasdaq" as const, confidence: "official" as const, resolvedAt: "2026-01-01T00:00:00.000Z" };
    const localizedName = { name: "苹果公司", locale: "zh-CN" as const, source: "tencent", resolvedAt: "2026-02-01T00:00:00.000Z" };
    const localizedNameLookup = { checkedAt: "2026-02-02T00:00:00.000Z", source: "nasdaq" as const };
    store.putInstrumentMetadata({ ...base, localizedName, localizedNameLookup });
    store.mergeTradeData({ executions: [], instruments: [{ id: "US:AAPL", market: "US", symbol: "AAPL", name: "Apple Inc.", currency: "USD", metadata: base }] });
    expect(store.getInstrumentMetadata(["US:AAPL"])[0]).toMatchObject({ localizedName, metadata: { localizedName, localizedNameLookup } });
  });

  it("preserves exchange when generic instrument upsert omits it", () => {
    const store = createStore();
    const metadata = { market: "US" as const, symbol: "AAPL", name: "Apple Inc.", assetType: "stock" as const, source: "nasdaq" as const, confidence: "official" as const, resolvedAt: "2026-01-01T00:00:00.000Z" };
    const exchange = { code: "NASDAQ", source: "provider", resolvedAt: "2026-02-01T00:00:00.000Z" };
    store.putInstrumentMetadata({ ...metadata, exchange });
    store.mergeTradeData({ executions: [], instruments: [{ id: "US:AAPL", market: "US", symbol: "AAPL", name: "Apple Inc.", currency: "USD", metadata }] });
    expect(store.getInstrumentMetadata(["US:AAPL"])[0]?.metadata?.exchange).toEqual(exchange);
  });

  it("keeps newer main metadata and localized overlay when a late record carries stale layers", () => {
    const store = createStore();
    const newer = {
      market: "US" as const,
      symbol: "AAPL",
      name: "Apple Inc.",
      localizedName: {
        name: "苹果新名称",
        locale: "zh-CN" as const,
        source: "tencent",
        resolvedAt: "2026-09-28T00:00:00.000Z",
      },
      assetType: "stock" as const,
      source: "nasdaq" as const,
      confidence: "official" as const,
      resolvedAt: "2026-09-29T00:00:00.000Z",
    };
    store.putInstrumentMetadata(newer);

    store.putInstrumentMetadata({
      ...newer,
      resolvedAt: "2026-09-29T01:00:00.000Z",
      localizedName: {
        ...newer.localizedName,
        name: "苹果旧名称",
        resolvedAt: "2026-08-01T00:00:00.000Z",
      },
    });

    expect(store.getInstrumentMetadata(["US:AAPL"])[0]).toMatchObject({
      localizedName: newer.localizedName,
      metadata: {
        resolvedAt: "2026-09-29T01:00:00.000Z",
        localizedName: newer.localizedName,
      },
    });
  });

  it("does not let an older metadata request overwrite a newer persisted record", () => {
    const store = createStore();
    const newer = {
      market: "US" as const,
      symbol: "AAPL",
      name: "Apple Inc.",
      assetType: "stock" as const,
      source: "nasdaq" as const,
      confidence: "official" as const,
      resolvedAt: "2026-09-29T00:00:00.000Z",
    };
    store.putInstrumentMetadata(newer);

    store.putInstrumentMetadata({
      ...newer,
      name: "Old Apple",
      resolvedAt: "2026-08-01T00:00:00.000Z",
    });

    expect(store.getInstrumentMetadata(["US:AAPL"])[0]?.metadata?.resolvedAt).toBe(newer.resolvedAt);
  });

  it("keeps newer metadata and localized layers when a stale generic instrument arrives", () => {
    const store = createStore();
    const newerLocalized = {
      name: "苹果新名称",
      locale: "zh-CN" as const,
      source: "tencent",
      resolvedAt: "2026-05-05T10:00:00.000Z",
    };
    const newer = {
      market: "US" as const,
      symbol: "AAPL",
      name: "Current Equity",
      localizedName: newerLocalized,
      assetType: "stock" as const,
      source: "nasdaq" as const,
      confidence: "official" as const,
      resolvedAt: "2026-05-05T09:00:00.000Z",
      localizedNameLookup: { checkedAt: "2026-05-05T10:00:00.000Z", source: "nasdaq" as const },
    };
    store.putInstrumentMetadata(newer);

    const staleLocalized = { ...newerLocalized, name: "苹果旧名称", resolvedAt: "2026-04-05T10:00:00.000Z" };
    const stale = {
      id: "US:AAPL", symbol: "AAPL", name: "Earlier Equity", market: "US", currency: "USD",
      localizedName: staleLocalized,
      metadata: {
        ...newer, name: "Earlier Equity", source: "sec" as const, resolvedAt: "2026-04-01T09:00:00.000Z",
        localizedName: staleLocalized, localizedNameLookup: { source: "sec" as const, checkedAt: "2026-05-05T11:00:00.000Z" },
      },
    };
    const staleExecution = {
      ...execution,
      id: "stale-generic-instrument-execution",
      instrument: { id: stale.id, symbol: stale.symbol, name: stale.name, market: stale.market, currency: stale.currency },
    };
    store.mergeTradeData({ executions: [staleExecution], instruments: [stale] });
    expect(store.getInstrumentMetadata([stale.id])[0]).toMatchObject({
      name: newer.name, localizedName: newerLocalized, metadata: newer,
    });
    expect(store.getExecutions()[0]?.instrument.name).toBe(newer.name);

    const latest = { ...newerLocalized, name: "苹果更名", resolvedAt: "2026-05-06T10:00:00.000Z" };
    store.mergeTradeData({
      executions: [],
      instruments: [{ ...stale, metadata: { ...stale.metadata, localizedName: latest } }],
    });
    expect(store.getInstrumentMetadata([stale.id])[0]).toMatchObject({
      name: newer.name, localizedName: latest, metadata: { ...newer, localizedName: latest },
    });

    store.mergeTradeData({
      executions: [],
      instruments: [{ id: stale.id, symbol: stale.symbol, name: "Explicit Rename", market: stale.market, currency: stale.currency }],
    });
    expect(store.getInstrumentMetadata([stale.id])[0]?.name).toBe("Explicit Rename");
  });

  it("preserves an incoming screenshot replacement when the old conflicting id is removed atomically", () => {
    const store = createStore();
    const existing = { ...execution, id: "existing-conflict" };
    const incoming = { ...execution, id: "incoming-conflict", price: "999" };
    store.mergeExecutions([existing]);

    expect(store.mergeTradeData({ executions: [incoming], replaceExecutionIds: [existing.id] })).toEqual({ inserted: 1, duplicate: 0, conflict: 0 });
    expect(store.getExecutions().map((item) => item.id)).toEqual([incoming.id]);
    expect(store.getExecutions()[0]?.price).toBe("999");
    const history = store.getTradeRevisions(existing.instrument.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      accountId: existing.accountId,
      changes: [{ before: existing, after: null }],
    });
    expect(store.mergeTradeData({ executions: [incoming] }).inserted).toBe(0);
    expect(store.getTradeRevisions(existing.instrument.id)).toEqual(history);
  });

  it("rejects ambiguous, cross-account, or cross-source explicit replacements atomically", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const before = snapshotAllTables(store);
    const other = { ...execution, id: "other", price: "999" };
    const cases = [
      [{ ...execution, accountId: "other-account" }],
      [{ ...other, accountId: "other-account" }],
      [{ ...execution, source: { ...execution.source, fileName: "other.csv" } }],
      [execution, { ...execution, price: "102" }],
      [{ ...execution, price: "102" }],
    ];
    for (const executions of cases) {
      expect(() => store.mergeTradeData({ executions, replaceExecutionIds: [execution.id] }))
        .toThrow("Execution replacement identity conflict");
      expect(snapshotAllTables(store)).toEqual(before);
    }
    expect(() => store.mergeTradeData({
      executions: [other],
      replaceExecutionIds: [execution.id],
      expectedReplacements: [{ ...execution, fee: "2" }],
    })).toThrow("Execution replacement identity conflict");
    expect(snapshotAllTables(store)).toEqual(before);
  });

  it("retains both monthly conflict rows after an explicit keep-both replacement", () => {
    const store = createStore();
    const existing = { ...execution, id: "monthly-old", source: { ...execution.source, fileFingerprint: "old", statementMonth: "2026-01" } };
    const incoming = { ...existing, id: "monthly-new", price: "999", source: { ...existing.source, fileFingerprint: "new" } };
    store.mergeExecutions([existing]);
    const existingCreatedAt = "2025-09-01T00:00:00.000Z";
    databaseFor(store).prepare("update executions set created_at = ? where id = ?").run(existingCreatedAt, existing.id);
    expect(store.mergeTradeData({ executions: [existing, incoming], replaceExecutionIds: [existing.id] })).toEqual({ inserted: 1, duplicate: 0, conflict: 0 });
    expect(store.getExecutions().map(e => e.id).sort()).toEqual(["monthly-new", "monthly-old"]);
    expect(store.getTradeRevisions(existing.instrument.id)).toEqual([]);
    const rows = databaseFor(store).prepare("select id, created_at from executions order by id").all();
    expect(rows).toEqual([
      { id: "monthly-new", created_at: expect.not.stringMatching(existingCreatedAt) },
      { id: "monthly-old", created_at: existingCreatedAt },
    ]);
  });

  it("persists date-only monthly evidence without inventing a midnight instant", () => {
    const store = createStore();
    store.mergeExecutions([{ ...execution, executedAt: "2016-01-04", source: { ...execution.source, timePrecision: "date-only", sourceTimeKind: "date", statementMonth: "2016-01" } }]);
    expect(store.getBootstrap().executions[0].executedAt).toBe("2016-01-04");
  });

  it("accepts valid date-only trade revisions but rejects impossible dates and negative fees", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const after = { ...execution, executedAt: "2026-01-04", fee: "0.02", source: { ...execution.source, timePrecision: "date-only" as const, sourceTimeKind: "date" as const } };
    expect(store.reviseTrades({
      id: "date-only-revision", instrumentId: instrument.id, accountId: execution.accountId, reason: "修订凭证日期",
      changes: [{ before: execution, after }],
    }).executions[0]?.executedAt).toBe("2026-01-04");

    const invalid = (executedAt: string, fee: string) => ({
      id: `invalid-${executedAt}-${fee}`, instrumentId: instrument.id, accountId: execution.accountId, reason: "拒绝非法值",
      changes: [{ before: after, after: { ...after, executedAt, fee } }],
    });
    expect(() => store.reviseTrades(invalid("2026-02-30", "0.02"))).toThrow("Invalid trade values");
    expect(() => store.reviseTrades(invalid("2026-01-05", "-0.01"))).toThrow("Invalid trade values");
  });

  it("creates a placeholder review for a suggestion-only migration payload", () => {
    const store = createStore();
    const suggestion = {
      version: 1 as const, tagDictionaryVersion: 1, id: "orphan-suggestion", episodeId: "orphan-episode", instrumentId: instrument.id,
      tagId: "entry-20d-breakout" as const, finalTagId: null, ruleId: "entry-20d-breakout" as const, ruleVersion: 1 as const,
      status: "suggested" as const, suggestedAt: "2026-01-02T03:04:05.000Z", decidedAt: null, evidence: [],
    };

    expect(() => store.mergeBrowserState(payload({ sourceFingerprint: "suggestion-only", executions: [], tagSuggestions: [suggestion] }))).not.toThrow();
    expect(store.getTagSuggestions()).toEqual([suggestion]);
    expect(store.getReview("orphan-episode")).toMatchObject({ episodeId: "orphan-episode", instrumentId: instrument.id });
  });

  it("does not persist a suggestion when its combined review decision conflicts", () => {
    const store = createStore();
    store.mergeTradeData({ instruments: [instrument], executions: [] });
    const newerReview = {
      version: 1 as const, tagDictionaryVersion: 1, episodeId: "decision-episode", instrumentId: instrument.id, updatedAt: "2026-02-01T00:00:00.000Z",
      plan: { thesis: "new", expectedPath: "", invalidationCondition: "", targetRange: "", plannedRiskAmount: "", confidence: null },
      review: { decisionQuality: null, executionQuality: null, riskManagement: "", psychology: "", reusableRule: "", completed: false }, confirmedTagIds: [],
    };
    store.putReview(newerReview);
    const staleReview = { ...newerReview, updatedAt: "2026-01-01T00:00:00.000Z", confirmedTagIds: ["entry-20d-breakout"] };
    const suggestion = { version: 1 as const, tagDictionaryVersion: 1, id: "atomic-suggestion", episodeId: "decision-episode", instrumentId: instrument.id, tagId: "entry-20d-breakout" as const, finalTagId: "entry-20d-breakout" as const, ruleId: "entry-20d-breakout" as const, ruleVersion: 1 as const, status: "confirmed" as const, suggestedAt: "2026-01-01T00:00:00.000Z", decidedAt: "2026-01-01T00:00:00.000Z", evidence: [] };

    expect(store.putSuggestionDecision({ suggestion, review: staleReview })).toBe(false);
    expect(store.getTagSuggestions()).toEqual([]);
    expect(store.getReview("decision-episode")?.plan.thesis).toBe("new");
  });

  it("migrates resolved instrument metadata from browser state into bootstrap", () => {
    const store = createStore();
    const metadata = {
      market: "HK" as const,
      symbol: "700",
      name: "腾讯控股",
      assetType: "stock" as const,
      source: "hkex" as const,
      confidence: "official" as const,
      resolvedAt: "2026-01-01T00:00:00.000Z",
    };

    store.mergeBrowserState(payload({
      sourceFingerprint: "metadata-migration",
      instruments: [{ ...instrument, metadata }],
    }));

    expect(store.getBootstrap().instruments).toEqual([{ ...instrument, metadata }]);
  });

  it("projects localized metadata through bootstrap without changing the canonical instrument name", () => {
    const store = createStore();
    const localizedName = {
      name: "苹果公司",
      locale: "zh-CN" as const,
      source: "tencent",
      resolvedAt: "2026-01-01T00:00:00.000Z",
    };
    const original = {
      ...instrument,
      id: "US:AAPL",
      symbol: "AAPL",
      market: "US",
      currency: "USD",
      name: "Apple Inc.",
    };
    const metadata = {
      market: "US" as const,
      symbol: "AAPL",
      name: "Apple Inc.",
      localizedName,
      assetType: "stock" as const,
      source: "nasdaq" as const,
      confidence: "official" as const,
      resolvedAt: "2026-01-01T00:00:00.000Z",
    };

    store.mergeTradeData({ instruments: [{ ...original, metadata }], executions: [] });

    expect(store.getBootstrap().instruments).toEqual([
      { ...original, localizedName, metadata },
    ]);
    store.mergeExecutions([{ ...execution, instrument: original }]);
    expect(store.getExecutions()[0]?.instrument).toEqual({
      ...original,
      localizedName,
    });
  });

  it("restores the localized projection after reopening the SQLite database", () => {
    const directory = mkdtempSync(join(tmpdir(), "localized-reopen-"));
    directories.push(directory);
    const databasePath = join(directory, "store.sqlite");
    const localizedName = {
      name: "苹果公司",
      locale: "zh-CN" as const,
      source: "tencent",
      resolvedAt: "2026-01-01T00:00:00.000Z",
    };
    const original = {
      ...instrument,
      id: "US:AAPL",
      symbol: "AAPL",
      market: "US",
      currency: "USD",
      name: "Apple Inc.",
      localizedName,
    };

    const first = new SqliteStore(openSqliteDatabase(databasePath));
    first.mergeTradeData({ instruments: [original], executions: [] });
    databaseFor(first).close();

    const reopened = new SqliteStore(openSqliteDatabase(databasePath));
    expect(reopened.getBootstrap().instruments).toEqual([original]);
    databaseFor(reopened).close();
  });

  it("deduplicates a repeated browser migration by source fingerprint", () => {
    const store = createStore();
    expect(store.mergeBrowserState(payload())).toMatchObject({ inserted: 8, duplicate: 0, conflict: 0, failed: 0 });
    expect(store.mergeBrowserState(payload())).toMatchObject({ inserted: 0, duplicate: 8, conflict: 0, failed: 0 });
    expect(store.getExecutions()).toEqual([execution]);
  });

  it("reports duplicates for an overlapping migration with a new fingerprint", () => {
    const store = createStore();
    store.mergeBrowserState(payload());

    expect(store.mergeBrowserState(payload({ sourceFingerprint: "migration-2" }))).toMatchObject({ inserted: 0, duplicate: 8, conflict: 0 });
  });

  it("preserves a newer review when an older payload is retried", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const newer = {
      version: 1 as const, episodeId: "episode-1", instrumentId: instrument.id,
      updatedAt: "2026-02-01T00:00:00.000Z",
      plan: { thesis: "new", expectedPath: "up", invalidationCondition: "down", targetRange: "200", plannedRiskAmount: "10", confidence: 4 as const },
      review: { decisionQuality: 4 as const, executionQuality: 4 as const, riskManagement: "ok", psychology: "ok", reusableRule: "wait", completed: true },
      confirmedTagIds: [],
    };
    const older = { ...newer, updatedAt: "2026-01-01T00:00:00.000Z", plan: { ...newer.plan, thesis: "old" } };

    expect(store.putReview(newer)).toBe(true);
    expect(store.mergeBrowserState(payload({ sourceFingerprint: "migration-old", reviews: [older] }))).toMatchObject({ conflict: 1 });
    expect(store.getReview("episode-1")?.plan.thesis).toBe("new");
  });

  it("round-trips review UI state including drawings", () => {
    const store = createStore();
    const state = {
      version: 2 as const,
      episodeId: "episode-state",
      replayCursor: "2026-01-02T00:00:00.000Z",
      timeframe: "1D" as const,
      activePanelTab: "notes" as const,
      drawings: [{ version: 2 as const, id: "drawing-1", episodeId: "episode-state", name: "Line", tool: "horizontal-line" as const, anchors: [{ time: "2026-01-02T00:00:00.000Z", price: 1 }], style: { color: "#fff", lineWidth: 1, opacity: 1 }, zIndex: 0, hidden: false, locked: false, visibleOn: "all" as const, stage: "during-replay" as const, createdAtCursor: "2026-01-02T00:00:00.000Z" }],
    };

    store.mergeBrowserState(payload({ sourceFingerprint: "migration-state", reviewStates: [state] }));

    expect(store.getReviewStates()).toEqual([state]);
    expect(store.getBootstrap().reviewStates).toEqual([state]);
  });

  it("stores and reads decimal fields without numeric coercion", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const [stored] = store.getExecutions();

    expect(stored.quantity).toBe("100.000000000000000001");
    expect(stored.price).toBe("123.450000000000000001");
  });

  it("round-trips candle provenance and full interval coverage without provider joins", () => {
    const store = createStore();
    const daily = { instrumentId: instrument.id, tradingDate: "2026-01-02", open: "1.01", high: "2.02", low: "1.00", close: "2.00", volume: "3", currency: "HKD", provider: "yahoo" as const, providerSymbol: "0700.HK", adjustmentMode: "raw" as const, fetchedAt: "2026-01-03T00:00:00.000Z" };
    const intervalCoverage = { instrumentId: instrument.id, interval: "15m" as const, requestedStart: "2026-01-02T00:00:00.000Z", requestedEnd: "2026-01-02T04:00:00.000Z", actualStart: "2026-01-02T00:15:00.000Z", actualEnd: "2026-01-02T03:45:00.000Z", status: "partial" as const, provider: "yahoo" as const, fetchedAt: "2026-01-03T00:00:00.000Z", reason: "holiday" };

    store.mergeBrowserState(payload({ sourceFingerprint: "market-state", executions: [], instruments: [instrument], dailyCandles: [daily], intervalCoverage: [intervalCoverage], providerSymbols: [{ instrumentId: instrument.id, provider: "tencent", providerSymbol: "hk00700" }] }));

    expect(store.getDailyCandles()).toEqual([daily]);
    expect(store.getIntervalCoverage()).toEqual([{ ...intervalCoverage, adjustmentMode: "raw" }]);
    expect(store.mergeBrowserState(payload({ sourceFingerprint: "market-state-repeat", executions: [], instruments: [instrument], dailyCandles: [daily], intervalCoverage: [intervalCoverage], providerSymbols: [{ instrumentId: instrument.id, provider: "tencent", providerSymbol: "hk00700" }] }))).toMatchObject({ inserted: 0, duplicate: 10, conflict: 0 });
  });

  it("preserves complete daily coverage evidence from a browser-state migration", () => {
    const store = createStore();
    const segments = [{ startDate: "2026-01-02", endDate: "2026-01-04", status: "partial" as const, provider: "tencent" as const, fetchedAt: "2026-01-05T00:00:00.000Z", missingTradingDates: ["2026-01-03"], reason: "market holiday" }];

    store.mergeBrowserState(payload({
      sourceFingerprint: "daily-coverage-state",
      executions: [],
      instruments: [instrument],
      coverage: [{ instrumentId: instrument.id, adjustmentMode: "raw", startDate: "2026-01-02", endDate: "2026-01-04", segments }],
    }));

    expect(store.getCoverage()).toEqual([{ instrumentId: instrument.id, adjustmentMode: "raw", startDate: "2026-01-02", endDate: "2026-01-04", segments }]);
    expect(store.getCoverageSegments(instrument.id)).toEqual(segments);
  });

  it("commits repository market-data contracts atomically and returns daily 1D candles", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const daily = { instrumentId: instrument.id, tradingDate: "2026-01-02", open: "1", high: "2", low: "1", close: "2", volume: "3", currency: "HKD", provider: "tencent" as const, providerSymbol: "700", adjustmentMode: "raw" as const, fetchedAt: "2026-01-03T00:00:00.000Z" };
    store.commitMarketData({ instrumentId: instrument.id, candles: [daily], coverage: [{ startDate: "2026-01-02", endDate: "2026-01-02", status: "complete", missingTradingDates: [] }], providerSymbol: { provider: "tencent", symbol: "700" } });
    expect(store.getCandles(instrument.id, "1D", "2026-01-01T00:00:00.000Z", "2026-01-03T00:00:00.000Z")).toMatchObject([{ interval: "1D", timestamp: "2026-01-02T00:00:00.000Z", close: "2" }]);
    expect(store.getCoverageSegments(instrument.id)).toHaveLength(1);
    expect(() => store.commitMarketData({ instrumentId: instrument.id, candles: [daily], coverage: [{ startDate: "bad", endDate: "bad", status: "complete", missingTradingDates: "bad" as never }], providerSymbol: { provider: "tencent", symbol: "700" } })).toThrow("Invalid coverage");
    expect(store.getDailyCandles(instrument.id)).toEqual([daily]);
  });

  it("keeps daily and interval bars when a provider alias belongs to another instrument", () => {
    const store = createStore();
    const historical = {
      id: "US:FB",
      symbol: "FB",
      name: "Meta Platforms, Inc. (historical FB)",
      market: "US" as const,
      currency: "USD",
    };
    const current = {
      id: "US:META",
      symbol: "META",
      name: "Meta Platforms, Inc. - Class A Common Stock",
      market: "US" as const,
      currency: "USD",
    };
    store.mergeTradeData({ instruments: [historical, current], executions: [] });

    const providerSymbol = { provider: "tencent" as const, symbol: "usMETA.OQ" };
    const daily = {
      instrumentId: historical.id,
      tradingDate: "2026-01-02",
      open: "1",
      high: "2",
      low: "1",
      close: "2",
      volume: "3",
      currency: historical.currency,
      provider: providerSymbol.provider,
      providerSymbol: providerSymbol.symbol,
      adjustmentMode: "raw" as const,
      fetchedAt: "2026-01-03T00:00:00.000Z",
    };
    store.commitMarketData({
      instrumentId: historical.id,
      candles: [daily],
      coverage: [{
        startDate: daily.tradingDate,
        endDate: daily.tradingDate,
        status: "complete",
        missingTradingDates: [],
      }],
      providerSymbol,
    });
    store.putMarketData({
      providerSymbols: [{
        instrumentId: current.id,
        provider: providerSymbol.provider,
        providerSymbol: "usMETA.OLD",
      }],
    });
    expect(() => store.putMarketData({
      providerSymbols: [{
        instrumentId: current.id,
        provider: providerSymbol.provider,
        providerSymbol: providerSymbol.symbol,
      }],
    })).toThrow("UNIQUE constraint failed");

    const currentDaily = { ...daily, instrumentId: current.id, currency: current.currency };
    expect(() => store.commitMarketData({
      instrumentId: current.id,
      candles: [currentDaily],
      coverage: [{
        startDate: currentDaily.tradingDate,
        endDate: currentDaily.tradingDate,
        status: "complete",
        missingTradingDates: [],
      }],
      providerSymbol,
    })).not.toThrow();

    const hourly = {
      instrumentId: current.id,
      interval: "1h" as const,
      timestamp: "2026-01-02T01:00:00.000Z",
      open: "1",
      high: "2",
      low: "1",
      close: "2",
      volume: "3",
      currency: current.currency,
      provider: providerSymbol.provider,
      providerSymbol: providerSymbol.symbol,
      adjustmentMode: "raw" as const,
      fetchedAt: "2026-01-03T00:00:00.000Z",
    };
    expect(() => store.commitIntervalMarketData({
      instrumentId: current.id,
      interval: hourly.interval,
      candles: [hourly],
      coverage: [{
        interval: hourly.interval,
        requestedStart: hourly.timestamp,
        requestedEnd: hourly.timestamp,
        status: "complete",
      }],
      providerSymbol,
    })).not.toThrow();

    expect(store.getDailyCandles(current.id)).toEqual([currentDaily]);
    expect(store.getCandles(current.id, "1h", hourly.timestamp, hourly.timestamp)).toEqual([hourly]);
    expect(store.getProviderSymbol(historical.id, providerSymbol.provider)).toBe(providerSymbol.symbol);
    expect(store.getProviderSymbol(current.id, providerSymbol.provider)).toBe("usMETA.OLD");
  });

  it("commits daily coverage without inventing a provider symbol", () => {
    const store = createStore();
    store.mergeExecutions([execution]);

    store.commitMarketData({
      instrumentId: instrument.id,
      candles: [],
      coverage: [{
        startDate: "2024-01-02",
        endDate: "2024-01-02",
        status: "partial",
        missingTradingDates: [],
        reason: "no-data",
      }],
    });

    expect(store.getCoverageSegments(instrument.id)).toEqual([
      expect.objectContaining({
        startDate: "2024-01-02",
        endDate: "2024-01-02",
        reason: "no-data",
      }),
    ]);
  });

  it("persists native 1h candles and interval coverage", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const candle = {
      instrumentId: instrument.id,
      interval: "1h" as never,
      timestamp: "2026-01-02T01:30:00.000Z",
      open: "1",
      high: "2",
      low: "1",
      close: "2",
      volume: "3",
      currency: "HKD",
      provider: "yahoo" as const,
      providerSymbol: "00700.HK",
      adjustmentMode: "raw" as const,
      fetchedAt: "2026-01-03T00:00:00.000Z",
    };
    const coverage = {
      interval: "1h" as never,
      requestedStart: "2026-01-02T01:30:00.000Z",
      requestedEnd: "2026-01-02T02:30:00.000Z",
      actualStart: "2026-01-02T01:30:00.000Z",
      actualEnd: "2026-01-02T01:30:00.000Z",
      status: "complete" as const,
    };

    store.commitIntervalMarketData({
      instrumentId: instrument.id,
      interval: "1h" as never,
      candles: [candle],
      coverage: [coverage],
      providerSymbol: { provider: "yahoo", symbol: "00700.HK" },
    });

    expect(
      store.getCandles(
        instrument.id,
        "1h" as never,
        "2026-01-02T01:00:00.000Z",
        "2026-01-02T03:00:00.000Z",
      ),
    ).toEqual([candle]);
    expect(store.getIntervalCoverage()).toEqual([
      expect.objectContaining({ instrumentId: instrument.id, interval: "1h" }),
    ]);
  });

  it("persists every interval coverage segment instead of only the last upsert", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const first = {
      interval: "1h" as const,
      requestedStart: "2026-01-02T01:30:00.000Z",
      requestedEnd: "2026-01-02T02:30:00.000Z",
      actualStart: "2026-01-02T01:30:00.000Z",
      actualEnd: "2026-01-02T01:30:00.000Z",
      status: "complete" as const,
    };
    const second = {
      interval: "1h" as const,
      requestedStart: "2026-01-03T01:30:00.000Z",
      requestedEnd: "2026-01-03T02:30:00.000Z",
      actualStart: "2026-01-03T01:30:00.000Z",
      actualEnd: "2026-01-03T01:30:00.000Z",
      status: "complete" as const,
    };

    store.commitIntervalMarketData({
      instrumentId: instrument.id,
      interval: "1h",
      candles: [],
      coverage: [first, second],
    });

    expect(store.getIntervalCoverage()).toEqual([
      expect.objectContaining(first),
      expect.objectContaining(second),
    ]);
  });

  it("rejects malformed API market-data batches without partial writes", () => {
    const store = createStore();
    store.mergeExecutions([execution]);
    const candle = { instrumentId: instrument.id, interval: "15m" as const, timestamp: "2026-01-02T01:00:00.000Z", open: "1", high: "2", low: "1", close: "2", volume: "3", currency: "HKD", provider: "tencent" as const, providerSymbol: "700", adjustmentMode: "raw" as const, fetchedAt: "2026-01-03T00:00:00.000Z" };
    const intervalCoverage = { interval: "15m" as const, requestedStart: "2026-01-02T00:00:00.000Z", requestedEnd: "2026-01-02T02:00:00.000Z", status: "complete" as const };
    store.commitIntervalMarketData({ instrumentId: instrument.id, interval: "15m", candles: [candle], coverage: [intervalCoverage], providerSymbol: { provider: "tencent", symbol: "700" } });
    store.commitIntervalMarketData({ instrumentId: instrument.id, interval: "15m", candles: [candle], coverage: [intervalCoverage], providerSymbol: { provider: "tencent", symbol: "700" } });
    expect(store.getCandles(instrument.id, "15m", "2026-01-02T00:00:00.000Z", "2026-01-02T02:00:00.000Z")).toHaveLength(1);
    expect(() => store.commitIntervalMarketData({ instrumentId: instrument.id, interval: "1D", candles: [candle], coverage: [intervalCoverage], providerSymbol: { provider: "tencent", symbol: "700" } })).toThrow("Invalid market data");
    expect(() => store.commitIntervalMarketData({ instrumentId: instrument.id, interval: "15m", candles: [candle], coverage: [{ ...intervalCoverage, interval: "1D" }], providerSymbol: { provider: "tencent", symbol: "700" } })).toThrow("Invalid market data");
    expect(() => store.commitMarketData({ instrumentId: "missing", candles: [], coverage: [], providerSymbol: { provider: "tencent", symbol: "missing" } })).toThrow("Unknown instrument: missing");
    const before = snapshotAllTables(store);
    expect(() => store.commitIntervalMarketData({ instrumentId: instrument.id, interval: "15m", candles: [candle, { ...candle, instrumentId: "other" }], coverage: [intervalCoverage], providerSymbol: { provider: "tencent", symbol: "700" } })).toThrow("Invalid market data");
    expect(snapshotAllTables(store)).toEqual(before);
  });

  it("rolls back all tables when one browser-state record is invalid", () => {
    const store = createStore();
    expect(() => store.mergeBrowserState(payload({ reviews: [{ episodeId: "invalid" } as never] }))).toThrow("Invalid review");

    expect(store.getBootstrap()).toMatchObject({ executions: [], instruments: [], reviews: [] });
  });

  it("rolls back data when recording the migration marker fails", () => {
    const store = createStore();
    const database = (store as unknown as { database: ReturnType<typeof openSqliteDatabase> }).database;
    database.exec("create trigger fail_marker before insert on data_migrations begin select raise(abort, 'marker failed'); end");

    expect(() => store.mergeBrowserState(payload())).toThrow("marker failed");
    expect(store.getBootstrap()).toMatchObject({ executions: [], instruments: [] });
  });

  it("rejects invalid nested browser state before any table is written", () => {
    const store = createStore();
    const invalidJob = { instrumentId: instrument.id, symbol: "700", market: "HK", requestedAt: "2026-01-01T00:00:00.000Z", status: "complete", intervals: [{ interval: "15m", status: 42 }] };

    expect(() => store.mergeBrowserState(payload({ marketDataJobs: [invalidJob as never] }))).toThrow("Invalid market data job");
    expect(store.getStatus().counts).toMatchObject({ instruments: 0, executions: 0, market_data_jobs: 0 });
  });

  it("rejects an unknown market-data job status before migration", () => {
    const store = createStore();
    const job = { instrumentId: instrument.id, symbol: "700", market: "HK", requestedAt: "2026-01-01T00:00:00.000Z", status: "unknown", intervals: [] };

    expect(() => store.mergeBrowserState(payload({ marketDataJobs: [job as never] }))).toThrow("Invalid market data job");
    expect(store.getStatus().counts.instruments).toBe(0);
  });

  it("rejects an unknown market-data interval status before migration", () => {
    const store = createStore();
    const job = { instrumentId: instrument.id, symbol: "700", market: "HK", requestedAt: "2026-01-01T00:00:00.000Z", status: "complete", intervals: [{ interval: "15m", status: "unknown" }] };

    expect(() => store.mergeBrowserState(payload({ marketDataJobs: [job as never] }))).toThrow("Invalid market data job");
    expect(store.getStatus().counts.instruments).toBe(0);
  });

  it("rejects malformed drawing anchors and nested undefined JSON values", () => {
    const store = createStore();
    const drawing = { version: 2, id: "drawing", episodeId: "episode", name: "bad", tool: "horizontal-line", anchors: [{ time: "", price: Number.NaN }], style: { color: "#fff", lineWidth: 1, opacity: 1 }, zIndex: 0, hidden: false, locked: false, visibleOn: "all", stage: "during-replay", createdAtCursor: "2026-01-01T00:00:00.000Z" };
    const state = { version: 2, episodeId: "episode", replayCursor: "2026-01-01T00:00:00.000Z", timeframe: "1D", activePanelTab: "notes", drawings: [drawing] };

    expect(() => store.mergeBrowserState(payload({ reviewStates: [state as never] }))).toThrow();
    expect(() => store.mergeBrowserState(payload({ sourceFingerprint: "nested-undefined", providerSymbols: [{ instrumentId: instrument.id, provider: "yahoo", providerSymbol: "700", metadata: { invalid: undefined } }] }))).toThrow("Invalid provider metadata");
    expect(store.getStatus().counts.instruments).toBe(0);
  });

  it("rejects nested undefined in a market-data job before any table changes", () => {
    const store = createStore();
    const job = {
      instrumentId: instrument.id,
      symbol: instrument.symbol,
      market: instrument.market,
      requestedAt: "2026-01-01T00:00:00.000Z",
      status: "complete",
      intervals: [{
        interval: "15m",
        status: "complete",
        metadata: { invalid: undefined },
      }],
    };

    expectBrowserStateRejectionBeforeTransaction(
      store,
      payload({ marketDataJobs: [job as never] }),
    );
  });

  it("rejects nested undefined in settings before any table changes", () => {
    const store = createStore();

    expectBrowserStateRejectionBeforeTransaction(
      store,
      payload({ settings: { nested: { invalid: undefined } } }),
    );
  });

  it("rejects nested undefined in coverage before any table changes", () => {
    const store = createStore();
    const coverage = {
      instrumentId: instrument.id,
      adjustmentMode: "raw",
      metadata: { invalid: undefined },
    };

    expectBrowserStateRejectionBeforeTransaction(
      store,
      payload({ coverage: [coverage as never] }),
    );
  });
});

it('does not invalidate source projections when identical instrument metadata is written again', () => {
  const store = createStore();
  store.mergeExecutions([execution]);
  const database = databaseFor(store);
  const record = {
    market: 'US' as const, symbol: 'AAPL', name: 'Apple Inc.',
    assetType: 'stock' as const, source: 'nasdaq' as const,
    confidence: 'official' as const, resolvedAt: '2026-01-01T00:00:00.000Z',
  };
  store.putInstrumentMetadata(record);
  const sequence = () => database.prepare('select max(seq) as seq from home_source_change').get();
  const before = sequence();
  const rows = store.getInstrumentMetadata(['US:AAPL']);
  store.putInstrumentMetadata(record);
  expect(store.getInstrumentMetadata(['US:AAPL'])).toEqual(rows);
  expect(sequence()).toEqual(before);
  store.putInstrumentMetadata({ ...record, name: 'Apple Inc. updated', resolvedAt: '2026-02-01T00:00:00.000Z' });
  expect(sequence()).not.toEqual(before);
});

it('retains user gift confirmation when the same import history ID is overwritten only for the exact source event',()=>{
 const store=createStore();
 const event:import('../import/monthly-statement').StatementEvent={documentId:'gift-doc',id:'gift-row',accountId:'account-1',market:'HK',symbol:'700',date:'2020-12-22T03:31:04.000Z',kind:'transfer-in',quantity:'2',currency:'HKD',reportedUnitCost:'0.0000',description:'Transfer in',source:[{page:3,row:22}],giftAcquisition:{kind:'user-confirmed-zero-cost-gift',source:'user',note:'Confirmed gift',confirmedAt:'2026-11-25T00:00:00.000Z',currency:'HKD'}};
 const raw = { ...event };
 delete raw.giftAcquisition;
 const monthly={documentId:'gift-doc',templateIds:[],positions:[],events:[event],reviewRequired:false};
 const history={id:'same-gift-history',fileName:'gift.pdf',sourceLabel:'fixture',importedAt:'2026-11-24T00:00:00Z',tradeCount:0,instrumentCount:0,excludedInstrumentCount:0,excludedRecordCount:0,duplicateTradeCount:0,unresolvedInstrumentCount:0,monthly};
 store.mergeTradeData({executions:[],importHistory:[history]});
 store.mergeTradeData({executions:[],importHistory:[{...history,monthly:{...monthly,events:[raw]}}]});
 expect(store.getImportHistory()[0].monthly?.events[0].giftAcquisition).toEqual(event.giftAcquisition);
 store.mergeTradeData({executions:[],importHistory:[{...history,monthly:{...monthly,events:[{...raw,quantity:'3'}]}}]});
 expect(store.getImportHistory()[0].monthly?.events[0].giftAcquisition).toBeUndefined();
});
