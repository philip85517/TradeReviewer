import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildBusinessPracticeModels, type Raw } from "./business-practice-builder";

const row = (run: string, role: "entry" | "exit", file = "source_2026-01-01.csv"): Raw => ({
  id: `${run}-${role}`, simulation_run_id: run, account: "account", instrument_id: "CN-SH:1", side: role === "entry" ? "buy" : "sell", executed_at: role === "entry" ? "2020-01-01" : "2020-01-02", quantity: "2", price: role === "entry" ? "10" : "15", fee: role === "entry" ? "1" : "2", currency: "CNY", evidence_json: JSON.stringify({source: {platform: "tradingview", simulationRunId: run, simulationTradeId: "1", simulationRole: role, fileName: file}, accountLabel: "account"}), created_at: "2026-01-01", symbol: "1", name: "name", market: "CN-SH"
});
describe("business practice builder", () => {
  it("preserves complete pairs, fees and same-date sequences", () => {
    const models = buildBusinessPracticeModels([row("a", "entry"), row("a", "exit"), row("b", "entry", "source_20260101.csv"), row("b", "exit", "source_20260101.csv")], []);
    expect(models.map(m => m.row.practiceDate)).toEqual(["2026-01-01", "2026-01-01"]);
    expect(models.map(m => m.row.sequence)).toEqual([1, 2]);
    expect(models[0].row.net).toEqual({state: "known", value: {amount: "7", currency: "CNY"}});
    expect(models[0].fees).toEqual({state: "known", value: {amount: "3", currency: "CNY"}});
  });
  it("binds date precision to each source row even when two pairs share the same timestamps", () => {
    const rows = (["entry", "entry", "exit", "exit"] as const).map((role, index) => {
      const base = row("r", role);
      const evidence = JSON.parse(base.evidence_json);
      evidence.source.simulationTradeId = String(1 + index % 2);
      evidence.source.timePrecision = ["date-only", "second", undefined, "unknown"][index];
      return { ...base, id: String(index), evidence_json: JSON.stringify(evidence),
        executed_at: role === "entry" ? "2021-02-18T16:00:00Z" : "2021-03-01T00:00:00+08:00" };
    });
    const [model] = buildBusinessPracticeModels(rows, []);
    expect(model.row).toMatchObject({ historicalFrom: rows[0].executed_at, historicalFromDateOnly: true, historicalTo: rows[3].executed_at });
    expect(model.row).not.toHaveProperty("historicalToDateOnly");
    expect(model.pairs).toStrictEqual(["1", "2"].map(pairId => ({
      key: model.row.key, pairId, openedAt: rows[0].executed_at, closedAt: rows[2].executed_at,
      ...(pairId === "1" ? { openedAtDateOnly: true } : {}),
      quantity: "2", net: { state: "known", value: { amount: "7", currency: "CNY" } },
    })));
  });
  it("preserves both full-array versions and financial results beyond 128 rows", () => {
    const rows = Array.from({ length: 65 }, (_, i) =>
      (["entry", "exit"] as const).map((role) => {
        const base = row("large", role);
        const evidence = JSON.parse(base.evidence_json);
        evidence.source.simulationTradeId = String(i);
        evidence.accountLabel = '中文😀 "quoted" \\ path\nnext';
        return { ...base, id: `${i}-${role}`, evidence_json: JSON.stringify(evidence), extra_field: '额外😀 "\\', nullable_field: null };
      }),
    ).flat();
    const [model] = buildBusinessPracticeModels(rows, []);
    const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
    expect(model.row.key.revisionId).toBe(hash(rows.map((r) => r.evidence_json)));
    expect(model.row.key.practiceVersion).toBe(hash(rows));
    expect(model.pairs).toHaveLength(65);
    expect(model.row.net).toEqual({ state: "known", value: { amount: "455", currency: "CNY" } });
  });
  it.each([
    ["current opaque ID", "leg-α-07", undefined, "leg-α-07"],
    ["equal IDs", "01", "01", "01"],
    ["conflict", "1", "2", undefined],
    ["different leading zeros", "01", "1", undefined],
    ["missing", undefined, undefined, undefined],
    ["blank", "  ", undefined, undefined],
    ["untrimmed", " 1", undefined, undefined],
    ["null current", null, "1", undefined],
    ["numeric current", 1, "1", undefined],
    ["null legacy", "1", null, undefined],
  ] as const)("resolves pair evidence with %s", (_case, sourceTradeId, simulationTradeId, expectedId) => {
    const rows = (["entry", "exit"] as const).map((role) => {
      const base = row("practice", role);
      const evidence = JSON.parse(base.evidence_json);
      evidence.source = { ...evidence.source, sourceTradeId, simulationTradeId };
      return { ...base, evidence_json: JSON.stringify(evidence) };
    });
    const [model] = buildBusinessPracticeModels(rows, []);
    if (expectedId === undefined) {
      expect(model.pairs).toEqual([]);
      expect(model.row.pairCount.state).toBe("unknown");
      expect(model.row.net.state).toBe("unknown");
    } else {
      expect(model.pairs.map((pair) => pair.pairId)).toEqual([expectedId]);
      expect(model.row.net).toEqual({ state: "known", value: { amount: "7", currency: "CNY" } });
    }
  });
  it("does not count invalid prices as closed or open profit", () => {
    const broken = { ...row("a", "entry"), price: "Infinity" };
    for (const rows of [[broken], [broken, row("a", "exit")]]) {
      const [model] = buildBusinessPracticeModels(rows, []);
      expect(model.row.net.state).toBe("unknown");
      expect(model.row.openQuantity.state).toBe("unknown");
      expect(model.pairs).toEqual([]);
    }
  });
  it("marks missing exit unknown", () => {
    const [model] = buildBusinessPracticeModels([row("a", "entry")], []);
    expect(model.row.net.state).toBe("unknown"); expect(model.pairs).toEqual([]);
    expect(model.row.openQuantity).toEqual({ state: "known", value: "2" });
    expect(model.openFees).toMatchObject({ value: { amount: "1" } });
    expect(model.fees).toMatchObject({ value: { amount: "0" } });
  });
  it.each(["bad.csv", "bad_20260229.csv", "bad_20260101_2026-01-01.csv"])("isolates invalid source date in %s", (file) => {
    expect(buildBusinessPracticeModels([row("a", "entry", file), row("a", "exit", file)], [])).toEqual([]);
  });
  it("retains closed pairs and closed financials for an open tail", () => {
    const rows = [row("tail", "entry"), row("tail", "exit"), { ...row("tail", "entry"), id: "tail-open", price: "20", executed_at: "2020-01-03", evidence_json: JSON.stringify({ source: { platform: "tradingview", simulationRunId: "tail", simulationTradeId: "2", simulationRole: "entry", fileName: "source_2026-01-01.csv" }, accountLabel: "account" }) }];
    const [model] = buildBusinessPracticeModels(rows, []);
    expect(model.pairs).toHaveLength(1);
    expect(model.row.pairCount).toEqual({ state: "known", value: 1 });
    expect(model.row.openQuantity).toEqual({ state: "known", value: "2" });
    expect(model.row.net.state).toBe("unknown");
    expect(model.gross).toEqual({ state: "known", value: { amount: "10", currency: "CNY" } });
    expect(model.fees).toEqual({ state: "known", value: { amount: "3", currency: "CNY" } });
    expect(model.openFees).toEqual({ state: "known", value: { amount: "1", currency: "CNY" } });
  });
});
