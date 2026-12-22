import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { openSqliteDatabase } from "../../../db/sqlite";
import { SqliteStore } from "../storage/sqlite-store";
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../import/statement-evidence";
import { buildTradeEpisodes } from "../trades/episodes";
import type { TradeExecution } from "../trades/types";
import { createRecallDocument } from "./document";
import { upsertRecallPlanDraft } from "./plans";
import { getRecallDocument, saveRecallDocument } from "./server-repository";

function trade(id: string, instrumentId = "US:TEST"): TradeExecution {
  return {
    id, source: { platform: "test", row: 0 }, accountId: "account", accountLabel: "Test",
    instrument: { id: instrumentId, symbol: instrumentId.split(":")[1], name: "Test", market: "US", currency: "USD" },
    side: "buy", executedAt: "2026-01-01T00:00:00.000Z", quantity: "1", price: "9.55", fee: "0",
  };
}

function planned(db: ReturnType<typeof openSqliteDatabase>, input: TradeExecution) {
  const store = new SqliteStore(db);
  store.mergeExecutions([input]);
  const episode = buildTradeEpisodes(store.getExecutions()).find(e => e.executions.some(x => x.id === input.id))!;
  let document = createRecallDocument(episode);
  document = upsertRecallPlanDraft(document, {
    id: "draft", planId: "plan", decisionId: document.decisions[0].id, kind: "initial",
    input: { direction: "long", currency: "USD", priceBasis: "raw", entry: "9.51", initialStop: "9", targets: [{ id: "target", price: "12", quantity: null, ratio: null }], sizeInputMode: "quantity", sizeInputValue: "1", resolvedQuantity: "1", quantityUnit: "share", capital: null },
    recordedPhase: "pre-entry", source: "retrospective", recordedAt: "2026-01-03",
    knowledgeCutoff: { cursor: "2026-01-01", executionCursor: "2026-01-01" }, hasSeenFuture: false,
  });
  return { episode, document };
}

function oracle(db: ReturnType<typeof openSqliteDatabase>, id: string) {
  const store = new SqliteStore(db);
  return buildTradeEpisodes(applyMonthlyHistoryEvidence(store.getExecutions(), selectMonthlyEvidenceHistory(store.getImportHistory()))).find(e => e.id === id)!;
}

function withDatabase(run: (db: ReturnType<typeof openSqliteDatabase>, path: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), "recall-cache-"));
  const path = join(directory, "test.sqlite");
  let db: ReturnType<typeof openSqliteDatabase> | undefined;
  try {
    db = openSqliteDatabase(path);
    run(db, path);
  } finally {
    vi.restoreAllMocks();
    db?.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

function save(db: ReturnType<typeof openSqliteDatabase>, document: ReturnType<typeof createRecallDocument>) {
  return saveRecallDocument(db, { document, expectedRevision: document.revision }).document;
}

describe("authoritative episode cache through recall saves", () => {
  it("reuses one authority read for consecutive plan saves and persists each revision", () => withDatabase(db => {
    const { episode, document } = planned(db, trade("buy"));
    expect(oracle(db, episode.id).executions[0].price).toBe("9.55");
    const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
    const first = save(db, document);
    const second = save(db, first);
    const third = save(db, second);
    expect([first.revision, second.revision, third.revision]).toEqual([1, 2, 3]);
    expect(getRecallDocument(db, episode.id)).toEqual(third);
    expect(third.plans?.drafts[0].input.entry).toBe("9.51");
    expect(reads).toHaveBeenCalledTimes(1);
  }));

  it("invalidates same-ID facts and monthly evidence while keeping persisted plans", () => withDatabase(db => {
    const { episode, document } = planned(db, trade("buy"));
    const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
    let saved = save(db, document);
    db.prepare("update executions set fee='0.2' where id='buy'").run();
    const corrected = oracle(db, episode.id);
    expect(corrected.executions[0]).toMatchObject({ id: "buy", price: "9.55", fee: "0.2" });
    reads.mockClear();
    saved = save(db, saved);
    expect(reads).toHaveBeenCalledTimes(1);
    const history = { id: "month", fileName: "month.pdf", sourceLabel: "test", importedAt: "2026-02-01", tradeCount: 0, instrumentCount: 0, excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0, monthly: { documentId: "month", accountId: "account", templateIds: [], positions: [], events: [], reviewRequired: false } };
    db.prepare("insert into import_batches(id, imported_at, reconciliation_json) values(?,?,?)").run(history.id, history.importedAt, JSON.stringify(history));
    expect(oracle(db, episode.id).executions[0].fee).toBe("0.2");
    reads.mockClear();
    saved = save(db, saved);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(getRecallDocument(db, episode.id)).toEqual(saved);
    expect(saved.revision).toBe(3);
  }));

  it("detects display and currency updates, preserves CAS failures and recovers", () => withDatabase(db => {
    const { episode, document } = planned(db, trade("buy"));
    const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
    let saved = save(db, document);
    db.prepare("update instruments set name='Renamed', metadata_json='{}' where id='US:TEST'").run();
    expect(oracle(db, episode.id).instrument.name).toBe("Renamed");
    reads.mockClear();
    saved = save(db, saved);
    expect(reads).toHaveBeenCalledTimes(1);
    const localized = { name: "本地名称", locale: "zh-CN", source: "tencent", resolvedAt: "2026-02-01T00:00:00.000Z" };
    db.prepare("update instruments set localized_name_json=? where id='US:TEST'").run(JSON.stringify(localized));
    expect(oracle(db, episode.id).instrument.localizedName).toEqual(localized);
    reads.mockClear();
    saved = save(db, saved);
    expect(reads).toHaveBeenCalledTimes(1);
    db.prepare("update instruments set currency='HKD' where id='US:TEST'").run();
    expect(oracle(db, episode.id).instrument.currency).toBe("HKD");
    reads.mockClear();
    expect(() => save(db, saved)).toThrow(/currency/);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(getRecallDocument(db, episode.id)).toEqual(saved);
    expect(() => saveRecallDocument(db, { document: saved, expectedRevision: 0 })).toThrow();
    db.prepare("update instruments set currency='USD' where id='US:TEST'").run();
    saved = save(db, saved);
    expect(saved.revision).toBe(4);
    // This isolated fixture simulates damage already on disk. The live name index
    // parses JSON during UPDATE before the read path under test can see it.
    db.exec("drop trigger live_index_names");
    const projection = db.prepare("select * from recall_plan_versions order by entity_id").all();
    db.exec("pragma ignore_check_constraints=on");
    try {
      db.prepare("update instruments set metadata_json='{' where id='US:TEST'").run();
    } finally { db.exec("pragma ignore_check_constraints=off"); }
    expect(() => save(db, saved)).toThrow();
    expect(getRecallDocument(db, episode.id)).toEqual(saved);
    expect(db.prepare("select * from recall_plan_versions order by entity_id").all()).toEqual(projection);
    db.prepare("update instruments set metadata_json='{}' where id='US:TEST'").run();
    saved = save(db, saved);
    expect(saved.revision).toBe(5);
    expect(getRecallDocument(db, episode.id)).toEqual(saved);
  }));

  it("falls back on unsupported or absent evidence head", () => withDatabase(db => {
    const { episode, document } = planned(db, trade("buy"));
    const reads = vi.spyOn(SqliteStore.prototype, "getExecutions");
    let saved = save(db, document);
    db.prepare("update recall_evidence_head set rule='future-rule' where id=1").run();
    reads.mockClear();
    saved = save(db, saved);
    saved = save(db, saved);
    expect(reads).toHaveBeenCalledTimes(2);
    db.prepare("delete from recall_evidence_head where id=1").run();
    reads.mockClear();
    saved = save(db, saved);
    saved = save(db, saved);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(saved.revision).toBe(5);
    expect(saved.plans?.drafts[0].input.entry).toBe("9.51");
    expect(getRecallDocument(db, episode.id)).toEqual(saved);
  }));

  it("rolls back failed plan projection and clears the cached authority", () => withDatabase(db => {
    const { episode, document } = planned(db, trade("buy"));
    const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
    let saved = save(db, document);
    const projection = db.prepare("select * from recall_plan_versions order by entity_id").all();
    db.exec("create trigger fail_plan before insert on recall_plan_versions begin select raise(abort,'projection failure'); end");
    try {
      reads.mockClear();
      expect(() => save(db, saved)).toThrow(/projection failure/);
      expect(reads).toHaveBeenCalledTimes(0);
      expect(getRecallDocument(db, episode.id)).toEqual(saved);
      expect(db.prepare("select * from recall_plan_versions order by entity_id").all()).toEqual(projection);
    } finally { db.exec("drop trigger fail_plan"); }
    reads.mockClear();
    saved = save(db, saved);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(saved.revision).toBe(2);
    expect(getRecallDocument(db, episode.id)).toEqual(saved);
  }));

  it("isolates same-ID databases and invalidates a recorded trade revision", () => withDatabase(db => {
    withDatabase(other => {
      const original = trade("buy");
      const first = planned(db, original);
      const second = planned(other, { ...trade("buy"), fee: "1" });
      expect(first.episode.id).toBe(second.episode.id);
      expect(oracle(other, second.episode.id).executions[0].fee).toBe("1");
      const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
      let saved = save(db, first.document);
      let otherSaved = save(other, second.document);
      expect(reads).toHaveBeenCalledTimes(2);
      const store = new SqliteStore(db);
      store.reviseTrades({
        id: "correction", instrumentId: original.instrument.id, accountId: original.accountId,
        reason: "correct fee", changes: [{ before: original, after: { ...original, fee: "0.7" } }],
      });
      expect(oracle(db, first.episode.id).executions[0].fee).toBe("0.7");
      reads.mockClear();
      saved = save(db, saved);
      expect(reads).toHaveBeenCalledTimes(1);
      reads.mockClear();
      otherSaved = save(other, otherSaved);
      expect(reads).toHaveBeenCalledTimes(0);
      expect(getRecallDocument(db, first.episode.id)).toEqual(saved);
      expect(getRecallDocument(other, second.episode.id)).toEqual(otherSaved);
    });
  }));

  it("rejects an evidence change between qualification and the write lock", () => withDatabase((db, path) => {
    const { document, episode } = planned(db, trade("buy"));
    const other = new DatabaseSync(path);
    const read = SqliteStore.prototype.getLibraryScope;
    try {
      vi.spyOn(SqliteStore.prototype, "getLibraryScope").mockImplementationOnce(function (this: SqliteStore, scope) {
        const result = read.call(this, scope);
        expect(db.isTransaction).toBe(false);
        other.exec("update executions set fee='0.75' where id='buy'");
        return result;
      });
      expect(() => save(db, document)).toThrow(/Recall evidence changed/);
      expect(db.isTransaction).toBe(false);
      expect(db.prepare("select revision from recall_documents where episode_id=?").get(episode.id)).toBeUndefined();
      expect(save(db, document).revision).toBe(1);
    } finally { other.close(); }
  }));

  it("respects other-connection commit and rollback while retaining both LRU entries", () => withDatabase((db, path) => {
    const first = planned(db, trade("first"));
    const second = planned(db, trade("second", "US:OTHER"));
    const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
    let saved = save(db, first.document);
    const other = new DatabaseSync(path);
    try {
      other.exec("begin immediate; update executions set fee='0.8' where id='first'; rollback");
      reads.mockClear();
      saved = save(db, saved);
      expect(reads).toHaveBeenCalledTimes(0);
      other.exec("begin immediate; update executions set fee='0.9' where id='first'; commit");
      expect(oracle(db, first.episode.id).executions[0].fee).toBe("0.9");
      reads.mockClear();
      saved = save(db, saved);
      expect(reads).toHaveBeenCalledTimes(1);
      save(db, second.document);
      reads.mockClear();
      saved = save(db, saved);
      expect(reads).toHaveBeenCalledTimes(0);
      expect(getRecallDocument(db, first.episode.id)).toEqual(saved);
    } finally { other.close(); }
  }));

  it("keeps sixteen authoritative episodes and evicts the least recently used seventeenth", () => withDatabase(db => {
    const fixtures = Array.from({ length: 17 }, (_, index) => planned(db, trade(`buy-${index}`, `US:TEST${index}`)));
    const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
    const saved = fixtures.slice(0, 16).map(({ document }) => save(db, document));
    expect(reads).toHaveBeenCalledTimes(16);

    // Touch the oldest entry so the second entry becomes the LRU, then load a
    // seventeenth entry. The touched first entry must survive the eviction.
    save(db, saved[0]!);
    save(db, fixtures[16]!.document);
    expect(reads).toHaveBeenCalledTimes(17);
    save(db, getRecallDocument(db, fixtures[0]!.episode.id)!);
    expect(reads).toHaveBeenCalledTimes(17);
    save(db, getRecallDocument(db, fixtures[1]!.episode.id)!);
    expect(reads).toHaveBeenCalledTimes(18);
  }));
});

describe("execution instrument metadata dependencies", () => {
  it("ignores metadata lookup changes on target and other traded instruments", () => withDatabase(db => {
    const { episode, document } = planned(db, trade("buy"));
    const store = new SqliteStore(db);
    store.mergeExecutions([trade("other", "US:OTHER")]);
    const head = () => db.prepare("select facts_version from recall_evidence_head where id=1").get();
    const beforeHead = head();
    const beforeExecutions = store.getExecutions();
    const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
    let saved = save(db, document);
    for (const symbol of ["TEST", "OTHER"]) {
      store.putInstrumentMetadata({
        market: "US", symbol, name: "lookup name", assetType: "stock", source: "nasdaq",
        confidence: "official", resolvedAt: "2026-02-01T00:00:00.000Z",
        localizedNameLookup: { source: "nasdaq", checkedAt: "2026-02-02T00:00:00.000Z" },
      });
      expect(head()).toEqual(beforeHead);
      expect(store.getExecutions()).toEqual(beforeExecutions);
      reads.mockClear();
      saved = save(db, saved);
      expect(reads).toHaveBeenCalledTimes(0);
      expect(getRecallDocument(db, episode.id)).toEqual(saved);
    }
    expect(saved.revision).toBe(3);
    expect(saved.plans?.drafts[0].input.entry).toBe("9.51");
  }));

  it("invalidates when the metadata localized-name fallback changes", () => withDatabase(db => {
    const { episode, document } = planned(db, trade("buy"));
    const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
    let saved = save(db, document);
    const localized = { name: "回退名称", locale: "zh-CN", source: "tencent", resolvedAt: "2026-02-01T00:00:00.000Z" };
    db.prepare("update instruments set localized_name_json=null, metadata_json=? where id='US:TEST'")
      .run(JSON.stringify({ localizedName: localized }));
    expect(oracle(db, episode.id).instrument.localizedName).toEqual(localized);
    reads.mockClear();
    saved = save(db, saved);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(getRecallDocument(db, episode.id)).toEqual(saved);
    expect(saved.revision).toBe(2);
  }));

  it("preserves JSON errors for traded instruments but ignores an untraded instrument", () => withDatabase(db => {
    const { episode, document } = planned(db, trade("buy"));
    const store = new SqliteStore(db);
    store.mergeExecutions([trade("other", "US:OTHER")]);
    db.prepare("insert into instruments(id,symbol,name,market,currency) values('US:UNUSED','UNUSED','Unused','US','USD')").run();
    db.exec("pragma ignore_check_constraints=on");
    // This isolated fixture simulates damage already on disk. The live name index
    // parses JSON during UPDATE before the read path under test can see it.
    db.exec("drop trigger live_index_names");
    try { db.prepare("update instruments set metadata_json='{' where id='US:UNUSED'").run(); }
    finally { db.exec("pragma ignore_check_constraints=off"); }
    let saved = save(db, document);
    expect(getRecallDocument(db, episode.id)).toEqual(saved);
    const projection = () => db.prepare("select * from recall_plan_versions order by entity_id").all();
    for (const field of ["metadata_json", "localized_name_json"] as const) {
      const beforeProjection = projection();
      db.exec("pragma ignore_check_constraints=on");
      try { db.prepare(`update instruments set ${field}='{' where id='US:OTHER'`).run(); }
      finally { db.exec("pragma ignore_check_constraints=off"); }
      expect(() => store.getExecutions()).toThrow();
      expect(() => save(db, saved)).toThrow();
      expect(getRecallDocument(db, episode.id)).toEqual(saved);
      expect(projection()).toEqual(beforeProjection);
      db.prepare(`update instruments set ${field}=null where id='US:OTHER'`).run();
      expect(oracle(db, episode.id).executions[0].price).toBe("9.55");
      saved = save(db, saved);
      expect(getRecallDocument(db, episode.id)).toEqual(saved);
    }
    expect(saved.revision).toBe(3);
  }));
});

it("matches deduplicated execution instruments for JSON fallback and truthy inputs", () => withDatabase(db => {
  const store = new SqliteStore(db);
  store.mergeExecutions([trade("first"), trade("second"), trade("other", "US:OTHER")]);
  const fallback = { name: "回退", locale: "zh-CN", source: "tencent", resolvedAt: "2026-02-01T00:00:00.000Z" };
  const explicit = { ...fallback, name: "独立名称" };
  // This isolated fixture simulates damage already on disk. The live name index
  // parses JSON during UPDATE before the read path under test can see it.
  db.exec("drop trigger live_index_names");
  const check = (metadata: string | null, localized: string | null) => {
    db.exec("pragma ignore_check_constraints=on");
    try {
      db.prepare("update instruments set metadata_json=?, localized_name_json=? where id='US:TEST'").run(metadata, localized);
    } finally { db.exec("pragma ignore_check_constraints=off"); }
    const expected = [...new Map(store.getExecutions().map(({ instrument }) => [instrument.id, instrument])).values()]
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(store.getExecutionInstruments()).toEqual(expected);
    expect(expected).toHaveLength(2);
    return expected.find(instrument => instrument.id === "US:TEST")!;
  };
  const metadata = JSON.stringify({ localizedName: fallback, source: "nasdaq" });
  expect(check(metadata, null).localizedName).toEqual(fallback);
  expect(check(metadata, JSON.stringify(explicit)).localizedName).toEqual(explicit);
  expect(check(metadata, "").localizedName).toEqual(fallback);
  expect(check(metadata, "null").localizedName).toBeUndefined();
  expect(check("", null).localizedName).toBeUndefined();
  expect(check("null", null).localizedName).toBeUndefined();
  expect(check(null, null).localizedName).toBeUndefined();
}));

it("recomputes when localized JSON changes from an overflowing number to null", () => withDatabase(db => {
  const { episode, document } = planned(db, trade("buy"));
  db.prepare("update instruments set localized_name_json=? where id='US:TEST'")
    .run('{"name":"名称","locale":"zh-CN","source":"test","resolvedAt":"2026-02-01","extra":{"value":1e400}}');
  const oldName = oracle(db, episode.id).instrument.localizedName as unknown as { extra: { value: number | null } };
  expect(oldName.extra.value).toBe(Infinity);
  const reads = vi.spyOn(SqliteStore.prototype, "getLibraryScope");
  let saved = save(db, document);
  db.prepare("update instruments set localized_name_json=? where id='US:TEST'")
    .run('{"name":"名称","locale":"zh-CN","source":"test","resolvedAt":"2026-02-01","extra":{"value":null}}');
  const newName = oracle(db, episode.id).instrument.localizedName as unknown as { extra: { value: number | null } };
  expect(newName.extra.value).toBeNull();
  expect(JSON.stringify(oldName)).toBe(JSON.stringify(newName));
  reads.mockClear();
  saved = save(db, saved);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(saved.revision).toBe(2);
  expect(getRecallDocument(db, episode.id)).toEqual(saved);
}));
