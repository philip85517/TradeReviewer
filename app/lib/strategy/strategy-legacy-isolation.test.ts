import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { openSqliteDatabase } from "../../../db/sqlite";
import { allocation, newDraft } from "../contracts/strategy-experiments";
import { createRecallDocument, retainRecallSnapshot } from "../recall/document";
import { freezeRecallSnapshotBundle } from "../recall/retained-bundles";
import { getRecallDocument, saveRecallDocument } from "../recall/server-repository";
import type { RecallDrawing } from "../recall/types";
import { getSqliteStore } from "../storage/sqlite-store";
import { builtInMethods } from "./catalog-packages";
import { writeExperiment } from "./experiment-service";
import { replay } from "./replay-service";
import { readStrategyAttribution } from "./strategy-attribution-service";
import { DEMO_RULES } from "./strategy-sample";
import {
  advanceRun,
  createRun,
  createStrategy,
  getRunProjection,
  getStrategy,
  updateStrategy,
} from "./strategy-service";

function bindReview(db: DatabaseSync) {
  const instrument = { id: "CN-SH:600000", market: "CN-SH", symbol: "600000", name: "样本甲", currency: "CNY" };
  const strategy = createStrategy(db, {
    name: "盘前纪律",
    market: "CN",
    currency: "CNY",
    kind: "custom",
    rules: { entry: [{ id: "entry", label: "突破前高", enabled: true }], risk: [], exit: [] },
    input: {
      kind: "market-database",
      provider: "fixture",
      version: "v1",
      calendar: "CN",
      universe: [instrument.id],
    },
  });
  const store = getSqliteStore(db);
  store.mergeExecutions(
    (["buy", "sell"] as const).map((side, i) => ({
      id: side,
      accountId: "p7",
      accountLabel: "验收账户",
      instrument,
      side,
      quantity: "20",
      price: i ? "12" : "10",
      fee: "0",
      executedAt: i ? "2024-06-18T02:00:00.000Z" : "2024-06-17T02:00:00.000Z",
      source: { platform: "fixture", row: i + 1, tradeNature: "live" as const },
    })),
  );
  const [episode] = store.getLibraryScope({ accountId: "p7", instrumentId: instrument.id }).evidenceEpisodes;
  const at = episode.endedAt!;
  let document = createRecallDocument(episode, at);
  document.strategyBinding = {
    strategyId: strategy.id,
    strategyVersionId: strategy.versionId,
    strategyVersion: 1,
    name: strategy.name,
    rules: strategy.rules,
    boundAt: episode.startedAt,
    boundPhase: "pre-entry",
    entryChecks: { entry: "checked" },
    riskChecks: {},
    checksCutoff: {
      cursor: episode.startedAt,
      executionCursor: "__recall_before_first_execution__",
      hasSeenFuture: false,
    },
  };
  const note: RecallDrawing = {
    version: 2,
    episodeId: episode.id,
    id: "note",
    name: "原始记录",
    tool: "text",
    anchors: [{ time: "2024-06-17", price: 10 }],
    text: "保留盘前原始锚点。".repeat(32),
    style: { color: "#1677ff", lineWidth: 1, opacity: 1 },
    zIndex: 0,
    hidden: false,
    locked: false,
    visibleOn: "all",
    stage: "post-review",
    createdAtCursor: "2024-06-18",
  };
  for (const decisionId of [...document.decisions.map((d) => d.id), "global"]) {
    const cursor = decisionId === "buy" ? episode.startedAt : at;
    document = retainRecallSnapshot(document, {
      id: decisionId,
      decisionId,
      timeframe: "1D",
      cursor,
      executionCursor: decisionId === "buy" ? "buy" : "sell",
      candles: [{ time: cursor, open: 10, high: 12, low: 10, close: 10, volume: 200 }],
      drawings: decisionId === "global" ? [note] : [],
      imageDataUrl: "data:image/png;base64,AAAA",
      createdAt: at,
      updatedAt: at,
    });
  }
  document = freezeRecallSnapshotBundle(document, "global", { bundleId: "bundle", retainedAt: at, episode });
  const saved = saveRecallDocument(db, { document, expectedRevision: 0, finalize: true });
  saved.document.working.drawings = [{ ...note, text: "待复核草稿" }];
  saveRecallDocument(db, { document: saved.document, expectedRevision: 1 });
  return { strategy, episodeId: episode.id, note };
}

function experiment(db: DatabaseSync, cash: string, method = builtInMethods[0]) {
  const draft = {
    ...newDraft(),
    name: "测试" + cash,
    step: 2,
    term: "1w",
    groups: [{ ...allocation(method), cash, fee: "0", tax: "0", slippage: "0" }],
  };
  const preview = writeExperiment(db, { action: "preview", draft });
  if (!("fingerprint" in preview)) throw Error("Missing preview");
  writeExperiment(db, { action: "confirm", draft: { ...draft, step: 4 }, fingerprint: preview.fingerprint });
  return draft.id;
}

it("keeps the v1 review, live ledger and old run intact across publication, independent experiments and reopen", () => {
  const directory = mkdtempSync(join(tmpdir(), "strategy-legacy-"));
  const path = join(directory, "isolated.sqlite");
  let db = openSqliteDatabase(path);
  try {
    const { strategy, episodeId, note } = bindReview(db);
    const legacy = createStrategy(db, { name: "旧版轮动", market: "CN", currency: "CNY", rules: DEMO_RULES });
    const run = advanceRun(db, createRun(db, legacy.id).id, { expectedRevision: 0, idempotencyKey: "old" });
    expect(run.checkpoint).toMatchObject({ date: "2024-06-17", cash: "99000.00", netAsset: "100100.00" });
    function protectedState() {
      const { episodes, groups, exclusions } = readStrategyAttribution(db, {
        strategy: null,
        version: null,
        currency: undefined,
      });
      return {
        episodes,
        groups,
        exclusions,
        review: getRecallDocument(db, episodeId),
        run: getRunProjection(db, run.id),
        v1: db.prepare("select * from strategy_versions where version=1 order by id").all(),
        rows: ["executions", "recall_documents", "strategy_fills", "strategy_holdings"].map((table) =>
          db.prepare("select * from " + table + " order by rowid").all(),
        ),
      };
    }
    const before = protectedState();
    expect(before.review?.strategyBinding).toMatchObject({
      strategyVersionId: strategy.versionId,
      rules: strategy.rules,
    });
    expect(before.rows.map((rows) => rows.length)).toEqual([2, 1, 1, 1]);
    expect(before.episodes).toMatchObject([{ episodeId, strategyVersionId: strategy.versionId, netPnl: "40" }]);
    expect(before.exclusions).toEqual([]);
    expect(before.review?.lastCompleted?.snapshots.find((s) => s.decisionId === "global")?.drawings).toEqual([
      note,
    ]);
    expect(before.review?.working.drawings[0].text).toBe("待复核草稿");
    const v2 = updateStrategy(
      db,
      strategy.id,
      {
        ...strategy,
        rules: { ...strategy.rules, entry: [{ id: "entry", label: "等待回踩", enabled: true }] },
      },
      1,
    );
    expect(v2.version).toBe(2);
    expect(v2.versionId).not.toBe(strategy.versionId);
    expect(v2.rules.entry[0].label).toBe("等待回踩");
    expect(() => createRun(db, strategy.id)).toThrow(/isolated demo/);
    expect(() => experiment(db, "100000", { ...builtInMethods[0], id: v2.id, version: 2 })).toThrow(
      /策略版本不存在/,
    );

    const a = experiment(db, "100000");
    const b = experiment(db, "20000");
    const step = (id: string) =>
      replay(db, { id, action: "step", source: "step", version: 0, group: 0, expected: 0, key: "first" });
    const open = (id: string) => replay(db, { id, action: "open" });
    const first = step(a);
    const fills = [{ instrumentId: "B", quantity: 100, price: "20", amount: "2000" }];
    expect(first.days[1]).toMatchObject({
      date: "2024-06-17",
      book: { cash: "98000", netAsset: "100100", fills },
    });
    expect(open(b).days).toMatchObject([{ date: "2024-06-14", book: { cash: "20000", fills: [] } }]);
    const second = step(b);
    expect(second.days[1]).toMatchObject({
      date: "2024-06-17",
      book: { cash: "18000", netAsset: "20100", fills },
    });
    db.close();
    db = openSqliteDatabase(path);
    expect(open(a)).toEqual(first);
    expect(open(b)).toEqual(second);
    expect(getStrategy(db, strategy.id)).toEqual(v2);
    expect(protectedState()).toEqual(before);
  } finally {
    if (db.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 15000);
