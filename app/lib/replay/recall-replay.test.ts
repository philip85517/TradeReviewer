import { describe, expect, it, vi } from "vitest";

import type { Candle } from "../market/types";
import type { RecallDecision } from "../recall/types";
import type { TradeExecution } from "../trades/types";
import {
  createRecallReplaySourceSlot,
  prepareRecallReplaySource,
  recallCursorBeforeFirstBar,
  recallExecutionCandleIndex,
  orderedRecallExecutions,
  executionBoundaryForCursor,
  executionsThroughCursor,
  mapRecallExecutionToCandle,
  nextRecallDecisionState,
  previousRecallDecisionState,
  NO_REVEALED_EXECUTIONS,
  revealRecallBar,
  revealableCandlesThroughCursor,
  revealRecallDecision,
  rewindRecallBar,
  visibleRecallExecutions,
  type RecallReplayCursor,
} from "./recall-replay";

it("navigates using current membership and execution order without sorting per decision", () => {
  const early = fill("early", "2025-01-02T08:00:00Z");
  const late = fill("late", "2025-01-02T10:00:00Z");
  const duplicate = fill("early", "2025-01-02T11:00:00Z");
  const invalid = fill("invalid", "invalid");
  const executions = [late, duplicate, early];
  const decision = { id: "d", executionIds: ["late", "early"] };
  const decisions = [decision, ...Array.from({ length: 20 }, (_, i) => ({ id: `unknown-${i}`, executionIds: ["missing"] }))];
  const current: RecallReplayCursor = { cursor: "2025-01-02T07:00:00Z", executionCursor: NO_REVEALED_EXECUTIONS, mode: "replay", revealedCandles: [], revealedExecutions: [] };
  const parse = vi.spyOn(Date, "parse");
  try {
    const next = nextRecallDecisionState({ candles: [], executions, decisions, current });
    expect(next.executionCursor).toBe("early");
    expect(next.revealedExecutions).toEqual([early]);
    expect(parse.mock.calls.length).toBeLessThan(40);
    decision.executionIds = ["late"];
    expect(nextRecallDecisionState({ candles: [], executions, decisions, current }).executionCursor).toBe("late");
    late.executedAt = "2025-01-02T06:00:00Z";
    decision.executionIds = ["early", "late"];
    const changed = nextRecallDecisionState({ candles: [], executions, decisions, current });
    expect(changed.executionCursor).toBe("late");
    expect(previousRecallDecisionState({ candles: [], executions, decisions, current: { ...changed, executionCursor: NO_REVEALED_EXECUTIONS } }).executionCursor).toBe("late");
    decision.executionIds = ["missing"];
    expect(nextRecallDecisionState({ candles: [], executions, decisions, current })).toBe(current);
    expect(() => nextRecallDecisionState({ candles: [], executions: [invalid, early], decisions, current })).toThrow();
  } finally { parse.mockRestore(); }
});

const instrument = {
  id: "US:TEST",
  symbol: "TEST",
  name: "Test",
  market: "US",
  currency: "USD",
};

const cnInstrument = {
  id: "CN-SH:TEST",
  symbol: "TEST",
  name: "Test CN",
  market: "CN-SH",
  currency: "CNY",
};

function fill(id: string, executedAt: string, side: "buy" | "sell" = "buy"): TradeExecution {
  return {
    id,
    source: { platform: "test", row: Number(id.replace(/\D/g, "")) || 1 },
    accountId: "account-1",
    accountLabel: "Test account",
    instrument,
    side,
    executedAt,
    quantity: "1",
    price: "10",
    fee: "0",
  };
}

function candle(time: string, knowledgeAt: string): Candle {
  return {
    time,
    knowledgeAt,
    open: 10,
    high: 11,
    low: 9,
    close: 10.5,
    volume: 100,
  };
}

function dailyCandle(date: string, knowledgeAt = `${date}T07:00:00.000Z`): Candle {
  return { ...candle(`${date}T00:00:00.000Z`, knowledgeAt), tradingDates: [date] };
}

it("recomputes bar ordering for duplicate IDs and changed execution times", () => {
  const candles = [dailyCandle("2025-01-02"), dailyCandle("2025-01-03")];
  const first = fill("dup", "2025-01-02T01:00:00Z");
  const middle = fill("middle", "2025-01-02T02:00:00Z");
  const last = fill("dup", "2025-01-02T03:00:00Z");
  const executions = [last, middle, first];
  const current: RecallReplayCursor = { cursor: "2025-01-01T00:00:00Z", executionCursor: NO_REVEALED_EXECUTIONS, mode: "replay", revealedCandles: [], revealedExecutions: [] };
  const forward = revealRecallBar({ candles, executions, current });
  expect(forward.executionCursor).toBe("middle");
  const second = revealRecallBar({ candles, executions, current: forward });
  expect(rewindRecallBar({ candles, executions, current: second }).executionCursor).toBe("middle");
  first.executedAt = "2025-01-02T04:00:00Z";
  expect(revealRecallBar({ candles, executions, current }).executionCursor).toBe("dup");
  expect(rewindRecallBar({ candles, executions, current: second }).executionCursor).toBe("dup");
});

function dateOnlyFill(id: string, date: string, row: number): TradeExecution {
  return {
    id,
    source: {
      platform: "china-merchants",
      row,
      timePrecision: "date-only",
      sourceTimestampText: date.replaceAll("-", ""),
      sourceTimezone: "Asia/Shanghai",
    },
    accountId: "account-1",
    accountLabel: "Test account",
    instrument: cnInstrument,
    side: "buy",
    // Source precision remains date-only. This is only the parser's close anchor.
    executedAt: `${date}T07:00:00.000Z`,
    quantity: "30",
    price: "1.10",
    fee: "0",
  };
}

it("orders original executions by a single knowledge-time parse per item", () => {
  const late = fill("same", "2025-01-02T12:00:00.000Z");
  const day = dateOnlyFill("day", "2025-01-02", 1);
  const early = fill("early", "2025-01-02T08:00:00.000Z");
  const tie = fill("same", "2025-01-02T12:00:00.000Z");
  const invalid1 = fill("invalid1", "bad-date!!");
  const invalid2 = fill("invalid2", "bad-date??");
  const input = [late, invalid1, day, early, tie, invalid2];
  const parse = vi.spyOn(Date, "parse");
  try {
    const result = orderedRecallExecutions(input);
    expect(result).toEqual([early, late, tie, day, invalid1, invalid2]);
    expect(result.every((value, index) => value === [early, late, tie, day, invalid1, invalid2][index])).toBe(true);
    expect(parse).toHaveBeenCalledTimes(input.length);
  } finally { parse.mockRestore(); }
  expect(orderedRecallExecutions([])).toEqual([]);
  expect(orderedRecallExecutions([early])[0]).toBe(early);
  const malformed = fill("malformed", "invalid timestamp");
  expect(orderedRecallExecutions([malformed])[0]).toBe(malformed);
});

describe("recall replay cursors", () => {
  const candles = [
    candle("2025-01-02T10:00:00.000Z", "2025-01-02T10:15:00.000Z"),
    candle("2025-01-02T10:15:00.000Z", "2025-01-02T10:30:00.000Z"),
  ];
  const executions = [
    fill("fill-1", "2025-01-02T10:05:00.000Z"),
    fill("fill-2", "2025-01-02T10:05:00.000Z"),
    fill("fill-3", "2025-01-02T10:20:00.000Z", "sell"),
  ];
  const decisions: RecallDecision[] = [
    { id: "decision-1", executionIds: ["fill-1"] },
    { id: "decision-2", executionIds: ["fill-2"] },
    { id: "decision-3", executionIds: ["fill-3"] },
  ];

  it("keeps same-candle decisions ordered by episode execution order", () => {
    const first = revealRecallDecision({
      candles,
      executions,
      decisions,
      decisionId: "decision-1",
    });
    expect(first.cursor).toBe("2025-01-02T10:15:00.000Z");
    expect(first.executionCursor).toBe("fill-1");
    expect(first.revealedExecutions.map(({ id }) => id)).toEqual(["fill-1"]);

    const second = nextRecallDecisionState({
      candles,
      executions,
      decisions,
      current: first,
    });
    expect(second.executionCursor).toBe("fill-2");
    expect(second.revealedExecutions.map(({ id }) => id)).toEqual([
      "fill-1",
      "fill-2",
    ]);
    expect(second.cursor).toBe(first.cursor);
  });

  it("keeps date-only decisions distinct when raw timestamps disagree within one replay day", () => {
    const sameDayExecutions = executions.map((execution, index) => ({
      ...execution,
      executedAt: index === 0
        ? execution.executedAt
        : `2025-01-02T${index === 1 ? "10:20" : "10:05"}:00.000Z`,
      source: { ...execution.source, timePrecision: "date-only" as const },
    }));
    const sameDayDecisions: RecallDecision[] = [
      { id: "decision-1", executionIds: ["fill-1"] },
      { id: "decision-2", executionIds: ["fill-2"] },
      { id: "decision-3", executionIds: ["fill-3"] },
    ];
    const first = revealRecallDecision({
      candles,
      executions: sameDayExecutions,
      decisions: sameDayDecisions,
      decisionId: "decision-2",
    });
    const next = nextRecallDecisionState({
      candles,
      executions: sameDayExecutions,
      decisions: sameDayDecisions,
      current: first,
    });
    expect(first.executionCursor).toBe("fill-2");
    expect(first.revealedExecutions.map(({ id }) => id)).toEqual(["fill-1", "fill-2"]);
    expect(next.executionCursor).toBe("fill-3");
    expect(next.revealedExecutions.map(({ id }) => id)).toEqual(["fill-1", "fill-2", "fill-3"]);
  });

  it("advances the bar cursor to a complete candle and reveals fills through its close", () => {
    const first = revealRecallDecision({
      candles,
      executions,
      decisions,
      decisionId: "decision-1",
    });
    const completedFirst = revealRecallBar({ candles, executions, current: first });
    expect(completedFirst.revealedExecutions.map(({ id }) => id)).toEqual(["fill-1", "fill-2"]);
    const next = revealRecallBar({ candles, executions, current: completedFirst });
    expect(next.cursor).toBe("2025-01-02T10:30:00.000Z");
    expect(next.revealedExecutions.map(({ id }) => id)).toEqual([
      "fill-1",
      "fill-2",
      "fill-3",
    ]);
  });

  it("updates the independent market boundary on decision, bar, and rewind transitions", () => {
    const first = revealRecallDecision({
      candles,
      executions,
      decisions,
      decisionId: "decision-1",
    });
    expect(first.revealedCandleCursor).toBe("2025-01-02T10:05:00.000Z");

    const completedFirst = revealRecallBar({ candles, executions, current: first });
    expect(completedFirst.revealedCandleCursor).toBe(candles[0].knowledgeAt);

    const advanced = revealRecallBar({ candles, executions, current: completedFirst });
    expect(advanced.revealedCandleCursor).toBe(candles[1].knowledgeAt);

    const rewound = rewindRecallBar({
      candles,
      executions,
      current: { ...advanced, revealedCandleCursor: "2025-01-02T11:00:00.000Z" },
    });
    expect(rewound.revealedCandleCursor).toBe(candles[0].knowledgeAt);

    const beforeFirst = rewindRecallBar({
      candles,
      executions,
      current: { ...completedFirst, revealedCandleCursor: "2025-01-02T11:00:00.000Z" },
    });
    expect(beforeFirst.revealedCandleCursor).toBeNull();
    expect(beforeFirst.revealedCandles).toEqual([]);
  });

  it("does not reveal a trading-date-mapped fill after the candle knowledge cutoff", () => {
    const datedCandles = [
      { ...candle("2025-01-02T10:00:00.000Z", "2025-01-02T10:05:00.000Z"), tradingDates: ["2025-01-02"] },
      { ...candle("2025-01-02T10:05:00.000Z", "2025-01-02T10:10:00.000Z"), tradingDates: ["2025-01-02"] },
    ];
    const future = fill("future", "2025-01-02T10:20:00.000Z", "sell");
    const current: RecallReplayCursor = {
      cursor: "2025-01-02T10:05:00.000Z",
      executionCursor: NO_REVEALED_EXECUTIONS,
      mode: "replay",
      revealedCandles: [datedCandles[0]],
      revealedExecutions: [],
      currentCandle: datedCandles[0],
    };
    const next = revealRecallBar({ candles: datedCandles, executions: [future], current });
    expect(next.revealedExecutions).toEqual([]);
  });

  it("rewinds the market and execution boundaries together", () => {
    const first = revealRecallDecision({
      candles,
      executions,
      decisions,
      decisionId: "decision-1",
    });
    const completedFirst = revealRecallBar({ candles, executions, current: first });
    const advanced = revealRecallBar({ candles, executions, current: completedFirst });

    expect(advanced.revealedExecutions.map(({ id }) => id)).toEqual([
      "fill-1",
      "fill-2",
      "fill-3",
    ]);

    const rewound = rewindRecallBar({ candles, executions, current: advanced });

    expect(rewound.cursor).toBe("2025-01-02T10:15:00.000Z");
    expect(rewound.executionCursor).toBe("fill-2");
    expect(rewound.revealedExecutions.map(({ id }) => id)).toEqual([
      "fill-1",
      "fill-2",
    ]);
  });

  it("rewinds the drawing cursor before the first visible bar and clears both boundaries", () => {
    const fills = [fill("buy", candles[0].time), fill("sell", candles[1].time, "sell")];
    const input = { candles, executions: fills };
    const source = prepareRecallReplaySource(candles, fills);
    const current = revealRecallDecision({
      ...input, decisions: [{ id: "d2", executionIds: ["sell"] }], decisionId: "d2",
    });
    expect(current.cursor).toBe(candles[1].knowledgeAt);
    expect(current.revealedCandles).toEqual([candles[0]]);
    expect(current.revealedExecutions).toEqual(fills);

    const rewound = rewindRecallBar({ ...input, current });
    const prepared = source.rewindBar(current);
    expect(prepared).toEqual(rewound);
    expect(rewound).toEqual({
      cursor: "2025-01-02T09:59:59.999Z", mode: "replay",
      executionCursor: NO_REVEALED_EXECUTIONS, revealedCandleCursor: null,
      revealedCandles: [], revealedExecutions: [], currentCandle: undefined,
    });
    const forward = revealRecallBar({ ...input, current: rewound });
    expect(source.revealBar(prepared)).toEqual(forward);
    expect(forward.cursor).toBe(candles[0].knowledgeAt);
    expect(forward.revealedExecutions).toEqual(fills);
  });

  it("keeps an earlier cursor or one with no valid preceding instant", () => {
    const earlier = "2025-01-02T09:00:00.000Z";
    expect(recallCursorBeforeFirstBar(candles[0], earlier)).toBe(earlier);
    for (const time of ["invalid", "-271821-04-20T00:00:00.000Z"]) {
      expect(recallCursorBeforeFirstBar({ ...candles[0], time }, earlier)).toBe(earlier);
    }
  });

  it("uses a persistent empty execution boundary before the first fill", () => {
    const prefillCandle = candle("2025-01-02T10:00:00.000Z", "2025-01-02T10:15:00.000Z");
    const firstFillCandle = candle("2025-01-02T10:15:00.000Z", "2025-01-02T10:30:00.000Z");
    const prefillExecution = fill("prefill", "2025-01-02T10:15:00.000Z");
    const initial = revealRecallDecision({
      candles: [prefillCandle, firstFillCandle],
      executions: [prefillExecution],
      decisions: [{ id: "prefill-decision", executionIds: [prefillExecution.id] }],
      decisionId: "prefill-decision",
    });

    const rewound = rewindRecallBar({
      candles: [prefillCandle, firstFillCandle],
      executions: [prefillExecution],
      current: initial,
    });

    expect(rewound.executionCursor).toBe(NO_REVEALED_EXECUTIONS);
    expect(rewound.revealedExecutions).toEqual([]);
  });

  it("maps the same execution boundary to another timeframe without advancing fills", () => {
    const first = revealRecallDecision({
      candles,
      executions,
      decisions,
      decisionId: "decision-2",
    });
    const hourly = [
      candle("2025-01-02T10:00:00.000Z", "2025-01-02T11:00:00.000Z"),
    ];
    const mapped = mapRecallExecutionToCandle(
      executions[1],
      hourly,
    );
    expect(mapped?.time).toBe(hourly[0].time);
    expect(first.executionCursor).toBe("fill-2");
    expect(executionBoundaryForCursor(executions, first.executionCursor)).toBe(1);
  });

  it("preserves a replay cursor when entering and leaving full history", () => {
    const first = revealRecallDecision({
      candles,
      executions,
      decisions,
      decisionId: "decision-1",
    });
    const full: RecallReplayCursor = {
      ...first,
      mode: "history",
      cursor: "2025-01-02T10:30:00.000Z",
      executionCursor: "fill-3",
    };
    expect(full.mode).toBe("history");
    expect(first.mode).toBe("replay");
    expect(first.executionCursor).toBe("fill-1");
  });

  it("masks OHLCV for a candle whose knowledge boundary is still ahead of the replay cursor", () => {
    const partial = revealRecallDecision({
      candles,
      executions,
      decisions,
      decisionId: "decision-1",
    });
    const persistedEarlyCursor: RecallReplayCursor = {
      ...partial,
      cursor: "2025-01-02T10:05:00.000Z",
      currentCandle: candles[0],
    };
    expect(partial.currentCandle).toBeUndefined();
    expect(partial.revealedCandles).toEqual([]);
    const replayed = revealableCandlesThroughCursor(candles, persistedEarlyCursor.cursor);
    expect(replayed).toEqual([]);
  });

  it("keeps a date-only fill hidden at session close and reveals it at source day end", () => {
    const target = dateOnlyFill("date-only", "2025-01-03", 1);
    const candles = [
      dailyCandle("2025-01-02"),
      dailyCandle("2025-01-03"),
      { ...candle("2025-01-03T07:00:00.000Z", "2025-01-03T08:00:00.000Z") },
      dailyCandle("2025-01-04"),
    ];
    expect(mapRecallExecutionToCandle(target, [
      candle("2025-01-03T07:00:00.000Z", "2025-01-03T08:00:00.000Z"),
    ])).toBeUndefined();
    const before: RecallReplayCursor = {
      cursor: candles[0].knowledgeAt!,
      executionCursor: NO_REVEALED_EXECUTIONS,
      mode: "replay",
      revealedCandles: [candles[0]],
      revealedExecutions: [],
      currentCandle: candles[0],
    };

    const atSessionClose = revealRecallBar({ candles, executions: [target], current: before });
    expect(atSessionClose.revealedExecutions).toEqual([]);
    expect(atSessionClose.executionCursor).toBe(NO_REVEALED_EXECUTIONS);
    expect(atSessionClose.revealedCandles).toEqual([candles[0], candles[1]]);

    const atExecutionKnowledge = nextRecallDecisionState({
      candles,
      executions: [target],
      decisions: [{ id: "decision", executionIds: [target.id] }],
      current: atSessionClose,
    });
    expect(atExecutionKnowledge.cursor).toBe("2025-01-03T23:59:59.999Z");
    expect(atExecutionKnowledge.executionCursor).toBe(target.id);
    expect(atExecutionKnowledge.revealedExecutions.map(({ id }) => id)).toEqual([target.id]);
    expect(atExecutionKnowledge.revealedCandles).toEqual([candles[0], candles[1]]);

    const rewound = rewindRecallBar({ candles, executions: [target], current: atExecutionKnowledge });
    expect(rewound.revealedExecutions).toEqual([]);
    expect(rewound.executionCursor).toBe(NO_REVEALED_EXECUTIONS);
  });

  it("treats a hidden saved execution id as unrevealed for the next decision", () => {
    const target = dateOnlyFill("saved-date-only", "2025-01-03", 1);
    const current: RecallReplayCursor = {
      cursor: "2025-01-03T07:00:00.000Z",
      executionCursor: target.id,
      mode: "replay",
      revealedCandles: [dailyCandle("2025-01-02")],
      revealedExecutions: [],
      currentCandle: dailyCandle("2025-01-02"),
    };

    expect(visibleRecallExecutions([target], current.executionCursor, current.cursor)).toEqual([]);
    const next = nextRecallDecisionState({
      candles: [dailyCandle("2025-01-02"), dailyCandle("2025-01-03")],
      executions: [target],
      decisions: [{ id: "saved-decision", executionIds: [target.id] }],
      current,
    });

    expect(next.cursor).toBe("2025-01-03T23:59:59.999Z");
    expect(next.executionCursor).toBe(target.id);
    expect(next.revealedExecutions.map(({ id }) => id)).toEqual([target.id]);
  });

  it("rewinds the first revealed market bar even when no execution is visible", () => {
    const first = dailyCandle("2025-01-02");
    const current: RecallReplayCursor = {
      cursor: first.knowledgeAt!,
      executionCursor: NO_REVEALED_EXECUTIONS,
      mode: "replay",
      revealedCandles: [first],
      revealedExecutions: [],
      currentCandle: first,
    };

    const rewound = rewindRecallBar({ candles: [first, dailyCandle("2025-01-03")], executions: [], current });

    expect(rewound.executionCursor).toBe(NO_REVEALED_EXECUTIONS);
    expect(rewound.revealedCandles).toEqual([]);
    expect(rewound.revealedExecutions).toEqual([]);
    expect(rewound.currentCandle).toBeUndefined();
  });

  it("orders mixed precision fills by knowledge and keeps same-day date-only source order", () => {
    const firstDateOnly = dateOnlyFill("date-only-1", "2025-01-03", 1);
    const precise = {
      ...fill("precise", "2025-01-03T10:00:00.000Z"),
      instrument: cnInstrument,
      source: { platform: "test", row: 2, timePrecision: "second" as const },
    };
    const secondDateOnly = dateOnlyFill("date-only-2", "2025-01-03", 3);
    const executions = [firstDateOnly, precise, secondDateOnly];

    expect(executionsThroughCursor(executions, precise.id).map(({ id }) => id)).toEqual([precise.id]);
    expect(executionsThroughCursor(executions, secondDateOnly.id).map(({ id }) => id)).toEqual([
      precise.id,
      firstDateOnly.id,
      secondDateOnly.id,
    ]);
  });
  it("reveals the first completed bar when a decision has no visible candles yet", () => {
    const initial = revealRecallDecision({ candles, executions, decisions, decisionId: "decision-1" });
    expect(initial.revealedCandles).toEqual([]);
    const next = revealRecallBar({ candles, executions, current: initial });
    expect(next.revealedCandles).toEqual([candles[0]]);
    expect(next.currentCandle).toEqual(candles[0]);
    expect(next.cursor).toBe(candles[0].knowledgeAt);
  });

});


it("prepared source preserves same-bar decisions, bar navigation and fresh mutable inputs", () => {
  const candles = [candle("2025-01-02T10:00:00.000Z", "2025-01-02T10:15:00.000Z"), candle("2025-01-02T10:15:00.000Z", "2025-01-02T10:30:00.000Z")];
  const executions = [fill("a", "2025-01-02T10:05:00.000Z"), fill("b", "2025-01-02T10:05:00.000Z")];
  const decisions: RecallDecision[] = [{ id: "a", executionIds: ["a"] }, { id: "b", executionIds: ["b"] }];
  const source = prepareRecallReplaySource(candles, executions);
  const first = source.revealDecision(decisions, "a");
  expect(first.revealedExecutions).toEqual([executions[0]]);
  expect(source.hasNextDecision(decisions, first)).toBe(true);
  const next = source.nextDecision(decisions, first);
  expect(next.revealedExecutions).toEqual(executions);
  expect(next).toEqual(nextRecallDecisionState({ candles, executions, decisions, current: first }));
  expect(source.previousDecision(decisions, next)).toEqual(previousRecallDecisionState({ candles, executions, decisions, current: next }));
  const bar = source.revealBar(first);
  expect(bar).toEqual(revealRecallBar({ candles, executions, current: first }));
  expect(source.rewindBar(bar)).toEqual(rewindRecallBar({ candles, executions, current: bar }));
  expect(source.executionCandleIndex()).toEqual(recallExecutionCandleIndex(candles, executions));
  decisions[1].executionIds = ["missing"];
  expect(source.nextDecision(decisions, first)).toBe(first);
  expect(source.hasNextDecision(decisions, first)).toBe(false);
  executions[0].executedAt = "2025-01-02T10:20:00.000Z";
  const fresh = prepareRecallReplaySource(candles, executions);
  expect(fresh.executionCandleIndex()).toEqual(recallExecutionCandleIndex(candles, executions));
});

it("rewinds to the second-last revealed candle after a saved cursor is reopened", () => {
  const bars = ["2025-02-06", "2025-02-12", "2025-02-13", "2025-02-24"].map((date) => dailyCandle(date));
  const executions = [
    dateOnlyFill("x06", "2025-02-06", 1),
    { ...fill("x13-precise", "2025-02-13T06:00:00.000Z"), instrument: cnInstrument },
    dateOnlyFill("x13", "2025-02-13", 2),
  ];
  const current: RecallReplayCursor = {
    cursor: bars[3].knowledgeAt!,
    executionCursor: executions[2].id,
    mode: "replay",
    // Reopen can restore the execution's candle rather than the chart's right edge.
    currentCandle: bars[2],
    revealedCandles: bars,
    revealedExecutions: executions,
  };

  const expected = rewindRecallBar({ candles: bars, executions, current });
  expect(expected.revealedCandles.map(({ time }) => time)).toEqual(bars.slice(0, 3).map(({ time }) => time));
  expect(expected.currentCandle?.time).toBe(bars[2].time);
  expect(expected.revealedCandleCursor).toBe(bars[2].knowledgeAt);
  expect(expected.executionCursor).toBe("x13-precise");
  expect(expected.revealedExecutions.map(({ id }) => id)).toEqual(["x06", "x13-precise"]);

  const prepared = prepareRecallReplaySource(bars, executions).rewindBar(current);
  expect(prepared).toEqual(expected);
});

it("does not rewind when the current target knowledge moved beyond the revealed boundary", () => {
  const original = [dailyCandle("2025-02-06"), dailyCandle("2025-02-13"), dailyCandle("2025-02-24")];
  const revised = [...original.slice(0, 1), dailyCandle("2025-02-13", "2025-02-27T07:00:00.000Z"), original[2]];
  const current: RecallReplayCursor = {
    cursor: "2025-02-24T07:00:00.000Z",
    revealedCandleCursor: "2025-02-24T07:00:00.000Z",
    executionCursor: NO_REVEALED_EXECUTIONS,
    mode: "replay",
    revealedCandles: original,
    revealedExecutions: [],
    currentCandle: original[2],
  };
  expect(rewindRecallBar({ candles: revised, executions: [], current })).toBe(current);
  expect(prepareRecallReplaySource(revised, []).rewindBar(current)).toBe(current);
  const hidden = { ...current, revealedCandleCursor: null };
  expect(prepareRecallReplaySource(original, []).rewindBar(hidden)).toBe(hidden);
});

it("does not advance when no revealed target exists or the target is beyond the cursor", () => {
  const bars = [dailyCandle("2025-02-06"), dailyCandle("2025-02-13")];
  const empty: RecallReplayCursor = {
    cursor: bars[1].knowledgeAt!, executionCursor: NO_REVEALED_EXECUTIONS, mode: "replay",
    revealedCandles: [], revealedExecutions: [],
  };
  expect(rewindRecallBar({ candles: bars, executions: [], current: empty })).toBe(empty);

  const stale: RecallReplayCursor = {
    ...empty,
    cursor: "2025-02-06T06:00:00.000Z",
    revealedCandles: bars,
    currentCandle: bars[1],
  };
  expect(rewindRecallBar({ candles: bars, executions: [], current: stale })).toBe(stale);
  expect(prepareRecallReplaySource(bars, []).rewindBar(stale)).toBe(stale);
});

it("keeps lazy invalid-time no-op and error boundaries", () => {
  const bad = fill("bad", "invalid");
  const current: RecallReplayCursor = { cursor: "2025-01-01T00:00:00Z", executionCursor: NO_REVEALED_EXECUTIONS, mode: "replay", revealedCandles: [], revealedExecutions: [] };
  const source = prepareRecallReplaySource([], [bad]);
  expect(source.executionCandleIndex().get("bad")).toBe(-1);
  expect(source.revealBar(current)).toBe(current);
  expect(source.nextDecision([], current)).toBe(current);
  expect(source.previousDecision([], current)).toBe(current);
  expect(source.hasNextDecision([], current)).toBe(false);
  expect(() => source.revealDecision([], "missing")).toThrow("未知复盘决策 missing");
  expect(() => source.revealDecision([{ id: "bad", executionIds: ["bad"] }], "bad")).toThrow(RangeError);
  expect(() => prepareRecallReplaySource([], [bad, fill("ok", "2025-01-01T00:00:00Z")]).nextDecision([], current)).toThrow(RangeError);
});

it("invalidates the bounded slot on exact mutable candle changes and mutable executions", () => {
  const execution = fill("a", "2025-01-02T10:05:00Z");
  const frozen = Object.freeze([Object.freeze({ ...execution, source: Object.freeze({ ...execution.source }), instrument: Object.freeze({ ...execution.instrument }) })]) as unknown as TradeExecution[];
  const candles = [candle("2025-01-02T10:00:00Z", "2025-01-02T10:15:00Z")];
  const slot = createRecallReplaySourceSlot();
  let previous = slot.observe(candles, frozen);
  expect(slot.observe(candles, frozen)).toBe(previous);
  const changed = () => { const next = slot.observe(candles, frozen); expect(next).not.toBe(previous); previous = next; };
  candles[0].knowledgeAt = "2025-01-02T10:30:00Z"; changed();
  candles[0].tradingDates = []; changed();
  candles[0].tradingDates.push("2025-01-02"); changed();
  candles[0].open = NaN; changed();
  expect(slot.observe(candles, frozen)).toBe(previous);
  candles[0].open = -0; changed();
  candles[0].open = 0; changed();
  candles[0] = { ...candles[0] }; changed();
  const replacement = [...candles];
  expect(slot.observe(replacement, frozen)).not.toBe(previous);
  slot.clear();
  expect(slot.observe(replacement, frozen)).not.toBe(previous);
  expect(slot.observe(candles, [execution])).not.toBe(slot.observe(candles, [execution]));
});

it("matches bar boundaries with frozen duplicate ids, date-like ids and fresh candle generations", () => {
  const bars = [candle("2025-01-02T10:00:00.000Z", "2025-01-02T10:15:00.000Z"),
    candle("2025-01-02T10:15:00.000Z", "2025-01-02T10:30:00.000Z")];
  const rows = [fill("duplicate", "2025-01-02T10:20:00.000Z"),
    fill("2025-01-02T10:15:00.000Z", "2025-01-02T10:25:00.000Z"),
    fill("duplicate", "2025-01-02T10:05:00.000Z"),
    fill("same", "2025-01-02T10:05:00.000Z")];
  const frozen = Object.freeze(rows.map((row) => Object.freeze({ ...row,
    source: Object.freeze({ ...row.source }), instrument: Object.freeze({ ...row.instrument }) }))) as unknown as TradeExecution[];
  const slot = createRecallReplaySourceSlot();
  const start: RecallReplayCursor = { cursor: "2025-01-02T09:00:00.000Z", executionCursor: NO_REVEALED_EXECUTIONS,
    mode: "replay", revealedCandles: [], revealedExecutions: [] };
  let current = start;
  for (let i = 0; i < 2; i++) {
    const actual = slot.observe(bars, frozen).revealBar(current);
    const expected = revealRecallBar({ candles: bars, executions: frozen, current });
    expect(actual).toEqual(expected);
    expect(actual.currentCandle).toBe(expected.currentCandle);
    actual.revealedExecutions.forEach((execution, index) => expect(execution).toBe(expected.revealedExecutions[index]));
    current = actual;
  }
  bars[0].knowledgeAt = "2025-01-02T10:10:00.000Z";
  expect(slot.observe(bars, frozen).revealBar(start)).toEqual(revealRecallBar({ candles: bars, executions: frozen, current: start }));
  rows[0].executedAt = "2025-01-02T10:02:00.000Z";
  expect(slot.observe(bars, rows).revealBar(start)).toEqual(revealRecallBar({ candles: bars, executions: rows, current: start }));
});

it("does not prepare future invalid singleton execution on a no-next path", () => {
  const bad = fill("bad", "invalid");
  const bars = [candle("2025-01-02T10:00:00.000Z", "2025-01-02T10:15:00.000Z")];
  const current: RecallReplayCursor = { cursor: bars[0].knowledgeAt!, executionCursor: NO_REVEALED_EXECUTIONS,
    mode: "replay", revealedCandles: bars, revealedExecutions: [], currentCandle: bars[0] };
  const source = prepareRecallReplaySource(bars, [bad]);
  expect(source.revealBar(current)).toBe(current);
  expect(source.executionCandleIndex().get("bad")).toBe(-1);
});

it("preserves knowledge ordering across indexed bars with date-only and non-finite times", () => {
  const bars = [dailyCandle("2025-01-02"), dailyCandle("2025-01-03"), dailyCandle("2025-01-04")];
  const rows = [dateOnlyFill("date", "2025-01-03", 1), fill("invalid-date", "xxxxxxxxxx"),
    fill("late", "2025-01-04T03:00:00.000Z"), fill("early", "2025-01-02T03:00:00.000Z")];
  const frozen = Object.freeze(rows.map((row) => Object.freeze({ ...row,
    source: Object.freeze({ ...row.source }), instrument: Object.freeze({ ...row.instrument }) }))) as unknown as TradeExecution[];
  const source = prepareRecallReplaySource(bars, frozen);
  let actual: RecallReplayCursor = { cursor: "2025-01-01T00:00:00.000Z", executionCursor: NO_REVEALED_EXECUTIONS,
    mode: "replay", revealedCandles: [], revealedExecutions: [] };
  let expected = actual;
  for (let i = 0; i < bars.length; i++) {
    actual = source.revealBar(actual);
    expected = revealRecallBar({ candles: bars, executions: frozen, current: expected });
    expect(actual).toEqual(expected);
    expect(actual.currentCandle).toBe(expected.currentCandle);
    actual.revealedExecutions.forEach((execution, index) => expect(execution).toBe(expected.revealedExecutions[index]));
  }
});
