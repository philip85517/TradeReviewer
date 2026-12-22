import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { openSqliteDatabase } from "../../../db/sqlite";
import { buildTradeEpisodes } from "../trades/episodes";
import type { TradeExecution } from "../trades/types";
import { getSqliteStore } from "../storage/sqlite-store";
import { createRecallDocument, retainRecallSnapshot, validateRecallDocument } from "./document";
import { getRecallDocument, saveRecallDocument, RecallConflictError } from "./server-repository";
import type { RecallSnapshot } from "./types";

const directories: string[] = [];

function execution(id: string, side: TradeExecution["side"] = "buy"): TradeExecution {
  return {
    id,
    source: { platform: "test", row: 0 },
    accountId: "account",
    accountLabel: "Test",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    side,
    executedAt: side === "sell" ? "2026-01-02T00:00:00.000Z" : "2026-01-01T00:00:00.000Z",
    quantity: "1",
    price: "10",
    fee: "0",
  };
}

function snapshot(decisionId: string): RecallSnapshot {
  return {
    id: `snapshot-${decisionId}`,
    decisionId,
    timeframe: "1D",
    cursor: "2026-01-01T00:00:00.000Z",
    executionCursor: decisionId,
    candles: [{ time: "2026-01-01T00:00:00.000Z", open: 10, high: 11, low: 9, close: 10, volume: 1 }],
    drawings: [],
    imageDataUrl: "data:image/png;base64,AAAA",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function binding() {
  return {
    strategyId: "strategy-1",
    strategyVersionId: "strategy-version-1",
    strategyVersion: 1,
    name: "开盘规则",
    rules: {
      entry: [{ id: "entry-1", label: "趋势成立", enabled: true }],
      risk: [{ id: "risk-1", label: "风险可接受", enabled: true }],
      exit: [{ id: "exit-1", label: "按计划退出", enabled: true }],
    },
    boundAt: "2026-01-01T00:00:00.000Z",
    boundPhase: "pre-entry" as const,
    entryChecks: { "entry-1": "checked" as const },
    riskChecks: { "risk-1": "unknown" as const },
    checksCutoff: {
      cursor: "2026-01-01T00:00:00.000Z",
      executionCursor: "buy-1",
      hasSeenFuture: false,
    },
  };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("Recall strategy binding contract", () => {
  it("keeps legacy documents valid and rejects malformed binding identities", () => {
    const document = createRecallDocument({
      id: "episode-legacy",
      accountId: "account",
      accountLabel: "Test",
      instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
      direction: "long",
      status: "closed",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: "2026-01-01T00:00:00.000Z",
      openingQuantity: "1",
      remainingQuantity: "0",
      executions: [execution("buy-1")],
    });
    expect(() => validateRecallDocument(document)).not.toThrow();
    expect(() => validateRecallDocument({
      ...document,
      strategyBinding: {
        ...binding(),
        exitChecks: [{
          decisionId: document.decisions[0].id,
          executionIds: ["not-owned"],
          adherence: "deviated",
          recordedPhase: "post-review",
          comparedRuleIds: ["exit-1"],
          comparedPlanVersionId: null,
          recordedAt: "2026-01-01T00:00:00.000Z",
        }],
      },
    })).toThrow(/not-owned|not owned/);
  });

  it("persists the bind-time snapshot, exit identities, completion, and CAS conflict", () => {
    const directory = mkdtempSync(join(tmpdir(), "trade-review-strategy-binding-"));
    directories.push(directory);
    const database = openSqliteDatabase(join(directory, "recall.sqlite"));
    const strategy = binding();
    database.prepare(`
      insert into strategy_definitions(id,name,market,currency,kind,description,created_at,updated_at)
      values(?,?,?,?,?,?,?,?)
    `).run(strategy.strategyId, strategy.name, "US", "USD", "custom", "", strategy.boundAt, strategy.boundAt);
    database.prepare(`
      insert into strategy_versions(id,strategy_id,version,rules_json,input_json,created_at,updated_at)
      values(?,?,?,?,?,?,?)
    `).run(strategy.strategyVersionId, strategy.strategyId, strategy.strategyVersion, JSON.stringify(strategy.rules), "{}", strategy.boundAt, strategy.boundAt);
    const store = getSqliteStore(database);
    store.mergeExecutions([execution("buy-1"), execution("sell-1", "sell")]);
    const episode = buildTradeEpisodes(store.getExecutions())[0];
    let document = createRecallDocument(episode);
    document.strategyBinding = binding();
    document = retainRecallSnapshot(document, snapshot(document.decisions[0].id));
    document = retainRecallSnapshot(document, snapshot(document.decisions[1].id));
    document = retainRecallSnapshot(document, { ...snapshot("global"), id: "snapshot-global", decisionId: "global" });

    expect(() => saveRecallDocument(database, {
      document: { ...document, strategyBinding: { ...document.strategyBinding!, strategyVersionId: "forged-version" } },
      expectedRevision: 0,
    })).toThrow(/unknown immutable strategy version/);

    const first = saveRecallDocument(database, { document, expectedRevision: 0 });
    const loaded = getRecallDocument(database, episode.id)!;
    expect(loaded.strategyBinding?.strategyVersionId).toBe("strategy-version-1");
    expect(loaded.strategyBinding?.rules.entry[0].label).toBe("趋势成立");
    database.prepare("update strategy_definitions set name=?, archived=1 where id=?").run("已归档规则", "strategy-1");
    const finalizedInitial = saveRecallDocument(database, { document: first.document, expectedRevision: 1, finalize: true });
    expect(finalizedInitial.document.status).toBe("completed");

    const withExit = {
      ...finalizedInitial.document,
      strategyBinding: {
        ...finalizedInitial.document.strategyBinding!,
        exitChecks: [{
          decisionId: finalizedInitial.document.decisions[1].id,
          executionIds: ["sell-1"],
          adherence: "as-planned" as const,
          recordedPhase: "post-review" as const,
          comparedRuleIds: ["exit-1"],
          comparedPlanVersionId: null,
          recordedAt: "2026-01-02T00:00:00.000Z",
        }],
      },
    };
    const forgedExit = {
      ...withExit,
      strategyBinding: {
        ...withExit.strategyBinding!,
        exitChecks: [{
          decisionId: withExit.decisions[0].id,
          executionIds: ["buy-1"],
          adherence: "deviated" as const,
          recordedPhase: "post-review" as const,
          comparedRuleIds: ["exit-1"],
          comparedPlanVersionId: null,
          recordedAt: "2026-01-02T00:00:00.000Z",
        }],
      },
    };
    expect(() => saveRecallDocument(database, { document: forgedExit, expectedRevision: 2 })).toThrow(/authoritative closing/);
    const second = saveRecallDocument(database, { document: withExit, expectedRevision: 2 });
    expect(getRecallDocument(database, episode.id)?.strategyBinding?.exitChecks?.[0].executionIds).toEqual(["sell-1"]);
    expect(second.document.strategyBinding?.strategyVersionId).toBe("strategy-version-1");
    expect(second.document.lastCompleted?.strategyBinding?.exitChecks).toBeUndefined();

    expect(() => saveRecallDocument(database, { document: withExit, expectedRevision: 2 })).toThrow(RecallConflictError);
    expect(second.document.lastCompleted?.strategyBinding?.strategyVersionId).toBe("strategy-version-1");
    database.close();
  });
});
