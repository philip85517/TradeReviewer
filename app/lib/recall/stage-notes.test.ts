import { describe, expect, it } from "vitest";
import {
  createRecallStageNote,
  selectLatestRecallStageNote,
  selectRecallStageNotes,
  upsertRecallStageNote,
} from "./stage-notes";
import type { RecallStageNote } from "./types";

function note(patch: Partial<RecallStageNote> = {}): RecallStageNote {
  return {
    version: 1,
    id: "n-1",
    phase: "pre-entry",
    scope: "global",
    decisionId: "global",
    text: "等待突破后入场",
    source: "original",
    knowledgeCutoff: { cursor: "2026-04-09T16:00:00.000Z", executionCursor: "__recall_before_first_execution__" },
    hasSeenFuture: false,
    createdAt: "2026-04-09T16:00:00.000Z",
    updatedAt: "2026-04-09T16:00:00.000Z",
    ...patch,
  };
}

describe("recall stage notes", () => {
  it("keeps phase and owner isolated and selects the latest visible content", () => {
    const latest = note({ id: "n-2", text: "补记", source: "supplement", updatedAt: "2026-04-10T12:00:00.000Z", hasSeenFuture: true });
    const hidden = note({ id: "future", knowledgeCutoff: { cursor: "2026-04-12T16:00:00.000Z", executionCursor: "later" } });
    const otherPhase = note({ id: "holding", phase: "holding" });
    const otherOwner = note({ id: "decision", decisionId: "decision-1", scope: "decision" });
    const notes = [note(), latest, hidden, otherPhase, otherOwner];
    const query = {
      phase: "pre-entry" as const,
      scope: "global" as const,
      decisionId: "global" as const,
      boundary: { cursor: "2026-04-11T16:00:00.000Z", executionCursor: "execution-1" },
    };
    expect(selectRecallStageNotes(notes, query).map((item) => item.id)).toEqual(["n-2", "n-1"]);
    expect(selectLatestRecallStageNote(notes, query)?.text).toBe("补记");
  });

  it("retains a prior-candle note when the opaque execution cursor advances", () => {
    const query = {
      phase: "pre-entry" as const,
      scope: "global" as const,
      decisionId: "global" as const,
      boundary: { cursor: "2026-04-10T16:00:00.000Z", executionCursor: "execution-2" },
    };
    expect(selectRecallStageNotes([note()], query)).toHaveLength(1);
  });

  it("replaces by ID without mutating the prior note list", () => {
    const original = note();
    const next = upsertRecallStageNote([original], { ...original, text: "改写" });
    expect(original.text).toBe("等待突破后入场");
    expect(next).toEqual([{ ...original, text: "改写" }]);
  });

  it("creates an original-boundary note with one timestamp", () => {
    const created = createRecallStageNote({
      id: "created",
      now: "2026-04-09T16:00:00.000Z",
      phase: "holding",
      scope: "decision",
      decisionId: "decision-1",
      text: "跌破止损就退出",
      source: "original",
      knowledgeCutoff: { cursor: "2026-04-09T16:00:00.000Z", executionCursor: "entry" },
      hasSeenFuture: false,
    });
    expect(created.createdAt).toBe(created.updatedAt);
    expect(created.version).toBe(1);
    expect(created.decisionId).toBe("decision-1");
  });
});
