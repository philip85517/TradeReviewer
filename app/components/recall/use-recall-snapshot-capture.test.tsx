import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDrawingHistory } from "../../lib/chart/drawing-commands";
import type { RecallDocument, RecallSnapshot } from "../../lib/recall/types";
import type { TradeEpisode } from "../../lib/trades/types";
import { useRecallPersistence } from "./use-recall-persistence";
import { useRecallSnapshotCapture } from "./use-recall-snapshot-capture";
import type { RecallPersistence } from "./use-recall-persistence";
import type { RecallChartHandle } from "./recall-workspace";

vi.mock("./recall-snapshot", () => ({
  createSnapshot: vi.fn(() => ({ id: "next-snapshot" })),
  saveDecisionSnapshot: vi.fn((document: RecallDocument, snapshot: RecallSnapshot) => ({
    ...document,
    revision: document.revision + 1,
    snapshots: [snapshot],
  })),
}));

const episodeId = "episode-1";
const cursor = "2025-01-02T10:00:00.000Z";
const document = {
  version: 1,
  episodeId,
  revision: 0,
  decisions: [{ id: "fill-1", executionIds: ["fill-1"] }],
  snapshots: [{ id: "snapshot-1", decisionId: "fill-1" }],
  working: {
    drawings: [], timeframe: "1D", cursor, executionCursor: "fill-1", selectedDecisionId: "fill-1",
    notes: [],
  },
  status: "in-progress",
  updatedAt: cursor,
} as unknown as RecallDocument;
const snapshotEdit = {
  id: "snapshot-1",
  decisionId: "fill-1",
  phase: "holding",
  timeframe: "1D",
  cursor,
  executionCursor: "fill-1",
  candles: [],
  drawings: [],
  imageDataUrl: "data:image/png;base64,old",
  createdAt: cursor,
  updatedAt: cursor,
} as unknown as RecallSnapshot;
const episode = { id: episodeId, executions: [] } as unknown as TradeEpisode;
const replay = {
  cursor,
  executionCursor: "fill-1",
  mode: "replay" as const,
  revealedCandles: [],
  revealedExecutions: [],
};
const chartHandleRef = {
  current: {
    capture: vi.fn().mockResolvedValue({
      imageDataUrl: "data:image/png;base64,new",
      viewport: { version: 1, logicalRange: null, barSpacing: 6, rightOffset: 0, width: 600, height: 400 },
    }),
  } as unknown as RecallChartHandle,
};

function renderCapture(overrides: {
  saveTemporary: RecallPersistence["saveTemporary"];
  acknowledgeSave?: RecallPersistence["acknowledgeSave"];
  drawingHistoryRef?: { current: ReturnType<typeof createDrawingHistory> };
}) {
  const setError = vi.fn();
  const leaveSnapshotEditNow = vi.fn();
  const setDocument = vi.fn();
  const markDirty = vi.fn();
  const draftGenerationRef = { current: 4 };
  const drawingHistoryRef = overrides.drawingHistoryRef ?? { current: createDrawingHistory([]) };
  const acknowledgeSave = overrides.acknowledgeSave ?? vi.fn();
  const persistence = {
    document,
    setDocument,
    markDirty,
    draftGenerationRef,
    saveTemporary: overrides.saveTemporary,
    acknowledgeSave,
  };
  let hookValue: ReturnType<typeof useRecallSnapshotCapture> | null = null;
  function Harness() {
    hookValue = useRecallSnapshotCapture({
      chartHandleRef,
      drawingHistoryRef,
      episodeRef: { current: episode },
      persistence,
      setError,
      openConfirm: vi.fn(),
      planHasError: false,
      structuredInputError: null,
      episode,
      replay,
      selectedDecisionId: "fill-1",
      unmatchedDecisionIds: new Set(),
      timeframe: "1D",
      chartCandles: [],
      phase: "holding",
      snapshotEdit,
      leaveSnapshotEditNow,
    });
    return null;
  }
  const view = render(<Harness />);
  return {
    ...view,
    updateSnapshot: () => hookValue!.updateSnapshot(),
    setError,
    leaveSnapshotEditNow,
    setDocument,
    draftGenerationRef,
    drawingHistoryRef,
    acknowledgeSave,
  };
}

afterEach(() => vi.clearAllMocks());

describe("snapshot update transaction", () => {
  it("keeps the editor and retained document unchanged after a temporary 503, then retries", async () => {
    const saveTemporary = vi.fn()
      .mockRejectedValueOnce(new Error("服务暂不可用（503）"))
      .mockResolvedValueOnce({ ...document, revision: 1 });
    const acknowledgeSave = vi.fn();
    const rendered = renderCapture({ saveTemporary, acknowledgeSave });

    await act(async () => { await rendered.updateSnapshot(); });

    expect(rendered.leaveSnapshotEditNow).not.toHaveBeenCalled();
    expect(rendered.setDocument).not.toHaveBeenCalled();
    expect(rendered.setError).toHaveBeenCalledWith(expect.stringContaining("当前编辑仍保留"));

    await act(async () => { await rendered.updateSnapshot(); });

    expect(saveTemporary).toHaveBeenCalledTimes(2);
    expect(acknowledgeSave).toHaveBeenCalledTimes(1);
    expect(rendered.leaveSnapshotEditNow).toHaveBeenCalledTimes(1);
  });

  it("acknowledges the accepted revision but stays in edit mode when drawings change during save", async () => {
    const drawingHistoryRef = { current: createDrawingHistory([]) };
    const saveTemporary = vi.fn().mockImplementation(async () => {
      drawingHistoryRef.current = createDrawingHistory([{
        version: 2, id: "new-drawing", episodeId, name: "new", tool: "horizontal-line",
        anchors: [{ time: cursor, price: 10 }], style: { color: "#000", lineWidth: 1, opacity: 1 },
        zIndex: 0, hidden: false, locked: false, visibleOn: "all", stage: "during-replay",
        createdAtCursor: cursor,
      } as never]);
      return { ...document, revision: 1 };
    });
    const rendered = renderCapture({ saveTemporary, drawingHistoryRef });

    await act(async () => { await rendered.updateSnapshot(); });

    expect(rendered.leaveSnapshotEditNow).not.toHaveBeenCalled();
    expect(rendered.acknowledgeSave).toHaveBeenCalledTimes(1);
    expect(rendered.draftGenerationRef.current).toBe(4);
  });
});

describe("temporary persistence queue", () => {
  it("does not reuse an accepted candidate for a later snapshot update", async () => {
    const repository = {
      load: vi.fn(),
      fetch: vi.fn(),
      save: vi.fn(async (candidate: RecallDocument) => ({ ...candidate, revision: candidate.revision + 1 })),
    };
    let persistence!: RecallPersistence;
    function Harness() {
      persistence = useRecallPersistence({
        repository,
        episodeRef: { current: episode },
        setError: vi.fn(),
      });
      return null;
    }
    render(<Harness />);
    const candidateA = { ...document, snapshots: [{ id: "a" }] } as unknown as RecallDocument;
    const candidateB = { ...document, revision: 1, snapshots: [{ id: "b" }] } as unknown as RecallDocument;
    await act(async () => {
      await persistence.saveTemporary(candidateA, 0);
      await persistence.saveTemporary(candidateB, 0);
    });

    expect(repository.save).toHaveBeenCalledTimes(2);
    expect(repository.save).toHaveBeenNthCalledWith(2, candidateB, { expectedRevision: candidateB.revision });
  });
});
