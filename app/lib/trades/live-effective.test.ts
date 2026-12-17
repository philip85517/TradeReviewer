import { expect, it } from "vitest";
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../import/statement-evidence";
import type { ImportHistoryEntry } from "../storage/import-history";
import { packEffective, takeEffective } from "./live-effective";
import { prepareLivePairIndex } from "./live-pair-index";
import type { TradeExecution } from "./types";

it("restores a scoped no-trade correction without erasing the other instrument or changing raw evidence", () => {
  // Same two-instrument statement as the scoped revision in statement-evidence.test.ts.
  const rows = ["AAA", "BBB"].map((symbol, i): TradeExecution => {
    const evidence = { documentId: "statement", accountId: "acct", market: "US", symbol, date: "2026-01-01", source: [{ page: 1, row: i + 1 }] };
    const position = { ...evidence, phase: "opening" as const, quantity: i ? "20" : "10" };
    return {
      id: symbol, accountId: "acct", accountLabel: "Test",
      instrument: { id: "US:" + symbol, market: "US", symbol, name: symbol, currency: "USD" },
      side: "buy", executedAt: "2026-01-02T10:00:00Z", quantity: "10", price: "1", fee: "0",
      source: {
        platform: "tiger", row: i + 1, openingPosition: { ...position }, statementPositions: [position],
        positionEvents: [{ ...evidence, id: "event-" + symbol, kind: "fee", amount: "-1", description: "fee" }],
        historyIncomplete: ["statement"],
      },
    };
  });
  const correction: ImportHistoryEntry = {
    id: "correction", fileName: "jan", sourceLabel: "tiger", importedAt: "2026-02-01", tradeCount: 0, instrumentCount: 1,
    excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0,
    monthly: {
      documentId: "statement", accountId: "acct", templateIds: ["tiger"], reviewRequired: false,
      evidenceScope: { accountId: "acct", instrumentId: "US:AAA" }, positions: [], events: [],
    },
  };
  const demo: TradeExecution = { ...rows[0], id: "demo", source: { platform: "demo", row: 3 } };
  const input = { executions: [rows[0], demo, rows[1]], importHistory: [correction] };
  const original = structuredClone(input);
  const expected = applyMonthlyHistoryEvidence(rows, selectMonthlyEvidenceHistory(input.importHistory));
  const archive = packEffective(prepareLivePairIndex(input).effective);
  const unpack = () => structuredClone(archive);
  const restored = takeEffective(JSON.parse(JSON.stringify(archive)));
  expect(restored).toStrictEqual(expected);
  expect(restored.map(row => JSON.stringify(row))).toEqual(expected.map(row => JSON.stringify(row)));
  expect(restored[0].source).toStrictEqual({ platform: "tiger", row: 1 });
  expect(restored[1].source.openingPosition).toBe(restored[1].source.statementPositions![0]);
  for (const key of ["openingPosition","positionEvents","statementPositions"] as const) {
    const bad = unpack();
    bad.lines[1].source[key] = 999;
    expect(() => takeEffective(bad)).toThrow();
  }
  expect(input).toStrictEqual(original);
});

it("preserves ties, account identity, same id with different names, duplicate, absent and empty fields", () => {
  const fill: TradeExecution = {
    id:"1",accountId:"A",accountLabel:"A",side:"sell",executedAt:"2026-01-02T15:00:00Z",quantity:"1",price:"1",fee:"0",
    instrument:{id:"US:A",market:"US",symbol:"A",currency:"USD",name:"A"},
    source:{platform:"tiger", row:1,timeCandidates:[],statementPositions:[],positionEvents:[]},
  };
  const rows: TradeExecution[] = [fill,{...fill,id:"2",accountId:"B",accountLabel:"B",instrument:{...fill.instrument,name:"B"},
    source:{platform:"tiger",row:2}},{...fill,id:"3",source:{...fill.source,row:3}}];
  const archive=packEffective(rows);
  const restored=takeEffective(JSON.parse(JSON.stringify(archive)));
  expect(JSON.stringify(restored)).toBe(JSON.stringify(rows));
  expect(restored[0]).not.toBe(restored[2]);
  expect(restored[0].source).not.toBe(restored[2].source);
  expect(restored[0].instrument).toBe(restored[2].instrument);
  expect(restored[1].instrument).not.toBe(restored[2].instrument);
  const bad=structuredClone(archive);
  bad.lines[0].instrument = -1;
  expect(()=>takeEffective(bad)).toThrow();
  bad.lines[0].instrument = 0;
  bad.lines[0].source.timeCandidates = 0.5;
  expect(()=>takeEffective(bad)).toThrow();
});
