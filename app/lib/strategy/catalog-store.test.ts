import { it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initializeSqlite } from "../../../db/sqlite";
import { readCatalog, mutateCatalog } from "./catalog-store";
it("persists identity preferences, prevents stale writes and restores at the unpinned tail", () => {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  try {
    const first = readCatalog(db),
      p = first.packages[0];
    const mutate = (changes: unknown) =>
      mutateCatalog(db, readCatalog(db).revision, { type: "manage", id: p.id, changes });
    mutate({ pinned: true, note: "保留", tags: ["精选"] });
    expect(() =>
      mutateCatalog(db, first.revision, { type: "manage", id: p.id, changes: { pinned: false } }),
    ).toThrow(/冲突/);
    const ids = first.packages
      .filter((x) => x.kind === p.kind)
      .map((x) => x.id)
      .reverse();
    expect(() => mutateCatalog(db, 1, { type: "sort", kind: p.kind, ids })).toThrow();
    mutate({ archived: true });
    expect(() => mutate({ pinned: true })).toThrow();
    mutate({ archived: false });
    const current = readCatalog(db);
    expect(current.packages.find((x) => x.id === p.id)).toMatchObject({
      ...p,
      note: "保留",
      tags: ["精选"],
      order: Math.max(...current.packages.filter((x) => x.kind === p.kind).map((x) => x.order)),
    });
    expect(current.methods).toEqual(first.methods);
  } finally {
    db.close();
  }
});

import { fixture, request } from "./research-fixture.test-support";
import { lockSnapshot } from "./research-snapshot";
import { startResearch, readResearch, stepResearch } from "./research-service";
it("locks effective rules and versions, counts one experiment across groups and replays receipts", () => {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  try {
    const snapshot = lockSnapshot(db, fixture(), request);
    const { name, description, slots, quantity, rebalance } = readCatalog(db).methods[0];
    const draft = { name, description, slots, quantity, rebalance };
    const create = { type: "save", key: "once", mode: "create", draft, keepArchived: false };
    expect(() => mutateCatalog(db, 0, { ...create, draft: { ...draft, slots: {} } })).toThrow();
    const m = mutateCatalog(db, 0, create).saved!;
    expect(mutateCatalog(db, 0, create).saved).toEqual(m);
    expect(() => mutateCatalog(db, 1, { ...create, draft: { ...draft, name: "other" } })).toThrow(/冲突/);
    const strategy = "catalog:" + m.id + "@1";
    const settings = {
      cash: "100000",
      model: {
        version: "sample-v1",
        market: "CN-SH",
        currency: "CNY",
        feeRate: "0",
        slippage: "0",
        sellTaxRate: "0",
      },
      strategies: [strategy, strategy],
    } as const;
    const run = (e: string, s = strategy) =>
      startResearch(db, e, snapshot.id, { ...settings, strategies: [s, s] });
    const ids = run("A");
    const initial = readResearch(db, ids[0]);
    expect(readResearch(db, ids[0]).plan.targets).toEqual([{ instrumentId: "A", quantity: 100 }]);
    const update = {
      ...create,
      key: "update",
      mode: "update",
      base: { id: m.id, version: 1 },
      draft: { ...draft, slots: { ...slots, entry: { ...slots.entry, value: 10 } } },
    };
    const next = mutateCatalog(db, 1, update);
    expect(next.saved?.version).toBe(2);
    expect(next.catalog.packages.find((p) => p.id === slots.entry.id)?.references.experiments).toBe(1);
    expect(readResearch(db, run("B", "catalog:" + m.id + "@2")[0]).plan.targets).toEqual([]);
    expect(() => mutateCatalog(db, 2, { ...update, key: "stale" })).toThrow(/冲突/);
    mutateCatalog(db, 2, { type: "manage", id: slots.entry.id, changes: { archived: true } });
    expect(() => mutateCatalog(db, 3, { ...create, key: "bad", keepArchived: true })).toThrow(/归档/);
    const copied = mutateCatalog(db, 3, { ...update, key: "copy", mode: "copy", keepArchived: true }).saved!;
    expect(copied.id).not.toBe(m.id);
    expect(readResearch(db, ids[0])).toEqual(initial);
    mutateCatalog(db, 4, { type: "manage", id: slots.entry.id, changes: { archived: false } });
    expect(readResearch(db, ids[0])).toEqual(initial);
    expect(run("A")).toEqual(ids);
    expect(stepResearch(db, ids[0], 0, "day1").book.holdings.A.quantity).toBe(100);
    expect(() => db.exec("delete from strategy_catalog_methods")).toThrow(/Immutable/);
  } finally {
    db.close();
  }
});
