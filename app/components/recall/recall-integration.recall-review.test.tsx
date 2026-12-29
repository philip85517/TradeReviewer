import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { completeRecallDocument, createRecallDocument, validateRecallDocument } from "../../lib/recall/document";
import { createRecallStageNote } from "../../lib/recall/stage-notes";
import { RecallRepositoryError } from "../../lib/recall/repository";
import { freezeRecallSnapshotBundle } from "../../lib/recall/retained-bundles";
import type { RecallDocument, RecallSnapshot } from "../../lib/recall/types";
import type { NormalizedDrawing } from "../../lib/chart/drawings";
import type { Candle, MarketReadIssue } from "../../lib/market/types";
import type { TradeEpisode } from "../../lib/trades/types";
import { NO_REVEALED_EXECUTIONS } from "../../lib/replay/recall-replay";
import {
  RecallWorkspace,
  type RecallChartHandle,
  type RecallRepository,
  type RecallWorkspaceProps,
} from "./recall-workspace";

const chartHarness = vi.hoisted(() => {
  const viewport = {
    version: 1 as const,
    logicalRange: { from: 0, to: 1 },
    barSpacing: 6,
    rightOffset: 0,
    width: 600,
    height: 400,
  };
  return {
    viewport,
    onCommand: undefined as ((command: unknown) => void) | undefined,
    onExecutionSelect: undefined as ((executionId: string) => void) | undefined,
    onReady: undefined as ((handle: RecallChartHandle | null) => void) | undefined,
    nextDrawing: undefined as NormalizedDrawing | undefined,
    pending: undefined as { cursor?: string; executionCursor?: string; drawings: NormalizedDrawing[] } | undefined,
    rendered: undefined as { cursor?: string; executionCursor?: string; drawings: NormalizedDrawing[] } | undefined,
    handle: {
      capture: vi.fn(),
      flush: vi.fn(async () => {
        if (chartHarness.pending) chartHarness.rendered = chartHarness.pending;
      }),
      getViewport: vi.fn(() => viewport),
      restoreViewport: vi.fn(),
      fitAll: vi.fn(),
    },
  };
});

vi.mock("../chart/replay-chart", () => ({
  ReplayChart: ({
    drawings,
    candles,
    cursor,
    executions,
    onCommand,
    onExecutionSelect,
    onReady,
  }: {
    drawings: NormalizedDrawing[];
    candles: Candle[];
    cursor?: string;
    executions?: Array<{ id: string }>;
    onCommand: (command: unknown) => void;
    onExecutionSelect?: (executionId: string) => void;
    onReady?: (handle: RecallChartHandle | null) => void;
  }) => {
    chartHarness.onCommand = onCommand;
    chartHarness.onExecutionSelect = onExecutionSelect;
    chartHarness.onReady = onReady;
    chartHarness.pending = {
      cursor,
      executionCursor: executions?.at(-1)?.id,
      drawings,
    };
    if (!chartHarness.rendered) chartHarness.rendered = chartHarness.pending;
    useEffect(() => {
      onReady?.(chartHarness.handle as unknown as RecallChartHandle);
      return () => onReady?.(null);
    }, [onReady]);
    return (
      <>
        <div
          data-testid="review-chart"
          data-cursor={cursor}
          data-candle-count={candles.length}
          data-execution-cursor={executions?.at(-1)?.id}
          data-execution-ids={JSON.stringify(executions?.map(({ id }) => id))}
          data-drawings={JSON.stringify(drawings)}
        />
        <button
          type="button"
          onClick={() => onCommand({ type: "add", drawing: chartHarness.nextDrawing ?? drawing("ui-text", "普通编辑") })}
        >
          add text
        </button>
      </>
    );
  },
}));

const candle: Candle = {
  time: "2026-01-20T10:00:00.000Z",
  knowledgeAt: "2026-01-20T10:15:00.000Z",
  open: 10,
  high: 11,
  low: 9,
  close: 10.5,
  volume: 100,
};

const secondCandle: Candle = {
  ...candle,
  time: "2026-01-20T10:15:00.000Z",
  knowledgeAt: "2026-01-20T10:30:00.000Z",
};

const availability = {
  "15m": { enabled: true },
  "1h": { enabled: false, reason: "no hourly" },
  "4h": { enabled: false, reason: "no four-hour" },
  "1D": { enabled: true },
  "1W": { enabled: true },
} as const;

const settings = {
  version: 1 as const,
  showGrid: true,
  showVolume: true,
  showExecutions: true,
  showAverageCost: true,
  colorScheme: "teal-red" as const,
};

function execution(id: string, executedAt: string, side: "buy" | "sell" = "buy") {
  return {
    id,
    source: { platform: "review-test", row: 1 },
    accountId: "account-1",
    accountLabel: "Review account",
    instrument: {
      id: "CN:TEST",
      symbol: "TEST",
      name: "Test instrument",
      market: "CN",
      currency: "CNY",
    },
    side,
    executedAt,
    quantity: "1",
    price: "10",
    fee: "0",
  };
}

function episodeWithExecutions(id: string, count = 2): TradeEpisode {
  const executions = [
    execution("fill-1", candle.time),
    execution("fill-2", secondCandle.time),
  ].slice(0, count);
  if (executions.length > 1) executions[executions.length - 1] = { ...executions.at(-1)!, side: "sell" };
  return {
    id,
    accountId: "account-1",
    accountLabel: "Review account",
    instrument: executions[0]!.instrument,
    direction: "long",
    status: "closed",
    startedAt: candle.time,
    endedAt: "2026-01-20T10:30:00.000Z",
    openingQuantity: "1",
    remainingQuantity: "0",
    executions,
  };
}

const episode = episodeWithExecutions("episode-1", 2);

function drawing(id: string, text: string): NormalizedDrawing {
  return {
    version: 2,
    id,
    episodeId: episode.id,
    name: id,
    tool: "text",
    anchors: [{ time: candle.time, price: 10 }],
    style: { color: "#ffffff", lineWidth: 1, opacity: 1 },
    text,
    zIndex: 0,
    hidden: false,
    locked: false,
    visibleOn: "all",
    stage: "during-replay",
    createdAtCursor: candle.knowledgeAt!,
  };
}

function snapshot(id: string, decisionId: string, drawings: NormalizedDrawing[] = []): RecallSnapshot {
  return {
    id,
    decisionId,
    timeframe: "1D",
    cursor: candle.knowledgeAt!,
    executionCursor: decisionId === "fill-2" ? "fill-2" : "fill-1",
    candles: [candle, secondCandle],
    drawings,
    viewport: chartHarness.viewport,
    imageDataUrl: "data:image/png;base64,AA==",
    createdAt: "2026-01-20T10:31:00.000Z",
    updatedAt: "2026-01-20T10:31:00.000Z",
  };
}

function documentWithDecisionSnapshots(sourceEpisode = episode): RecallDocument {
  const base = createRecallDocument(sourceEpisode, "2026-01-20T10:00:00.000Z");
  return {
    ...base,
    snapshots: sourceEpisode.executions.map((item) => snapshot(`snapshot-${item.id}`, item.id)),
  };
}

function documentWithLaterHoldingSnapshot(sourceEpisode: TradeEpisode): RecallDocument {
  const initial = createRecallDocument(sourceEpisode);
  const later: RecallSnapshot = {
    ...snapshot("holding-later", initial.decisions[1].id),
    phase: "holding",
    hasSeenFuture: false,
    executionCursor: "fill-2",
    cursor: secondCandle.knowledgeAt!,
  };
  initial.snapshots = [later];
  return freezeRecallSnapshotBundle(initial, later.id, {
    bundleId: "holding-later-bundle",
    retainedAt: later.createdAt,
    episode: sourceEpisode,
  });
}

function withLatestSnapshotVisible(document: RecallDocument): RecallDocument {
  return {
    ...document,
    working: {
      ...document.working,
      phase: "holding",
      cursor: secondCandle.knowledgeAt!,
      executionCursor: "fill-2",
      selectedDecisionId: "fill-2",
    },
  };
}

function completedDocument(sourceEpisode = episode): RecallDocument {
  const withSnapshots = {
    ...documentWithDecisionSnapshots(sourceEpisode),
    snapshots: [
      ...sourceEpisode.executions.map((item) => snapshot(`snapshot-${item.id}`, item.id)),
      snapshot("snapshot-global", "global"),
    ],
  };
  return completeRecallDocument(withSnapshots, sourceEpisode, "2026-01-20T10:40:00.000Z");
}

function repositoryFor(initial: RecallDocument, save = (document: RecallDocument) => Promise.resolve({ ...document, revision: document.revision + 1 })) {
  return {
    load: vi.fn().mockResolvedValue(initial),
    save: vi.fn(save),
    fetch: vi.fn(),
  } satisfies RecallRepository;
}

function renderRecall(
  currentEpisode: TradeEpisode,
  initial: RecallDocument,
  repository: RecallRepository,
  episodes: TradeEpisode[] = [currentEpisode],
  onFormalCompletion?: RecallWorkspaceProps["onFormalCompletion"],
) {
  return render(
    <RecallWorkspace
      episode={currentEpisode}
      episodes={episodes}
      instrument={currentEpisode.instrument}
      instruments={[currentEpisode.instrument]}
      timeframeAvailability={availability}
      importedTimelineCandles={[candle, secondCandle]}
      candlesByTimeframe={{ "15m": [candle, secondCandle], "1D": [candle, secondCandle], "1W": [candle, secondCandle] }}
      settings={settings}
      repository={repository}
      onFormalCompletion={onFormalCompletion}
      onEpisodeChange={vi.fn()}
      onInstrumentChange={vi.fn()}
      onSettingsChange={vi.fn()}
    />,
  );
}

function decisionButton(number: number): HTMLElement {
  if (!document.querySelector(".recall-decision-wrap")) {
    const toggle = screen.queryByRole("button", { name: "展开交易列表" });
    if (toggle) fireEvent.click(toggle);
  }
  const button = document.querySelectorAll<HTMLElement>(".recall-decision-wrap > .recall-nav-item")[number - 1];
  if (!button) throw new Error(`decision ${number} navigation button not found`);
  return button;
}

function revealSecondDecision() {
  if (!document.querySelector(".recall-decision-wrap")) {
    const toggle = screen.queryByRole("button", { name: "展开交易列表" });
    if (toggle) fireEvent.click(toggle);
  }
  expect(document.querySelectorAll(".recall-decision-wrap")).toHaveLength(1);
  expect(screen.queryByRole("checkbox", { name: "选择决策 2 进行合并" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
  expect(decisionButton(2)).toHaveAttribute("aria-current", "true");
}

function phaseControl(): HTMLSelectElement {
  return screen.getByRole("combobox", { name: "复盘阶段" }) as unknown as HTMLSelectElement;
}

function selectPhase(phase: "pre-entry" | "holding" | "post-review") {
  fireEvent.change(phaseControl(), { target: { value: phase } });
}

async function selectPostReview() {
  await act(async () => selectPhase("post-review"));
  const dialog = screen.queryByRole("dialog", { name: "进入事后复盘？" });
  if (dialog) {
    fireEvent.click(within(dialog).getByRole("button", { name: "进入事后复盘" }));
    await settleLoad();
  }
}

async function settleLoad() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function openMoreRecords() {
  let summary = screen.queryByRole("button", { name: "更多" });
  if (!summary) {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    summary = screen.getByRole("button", { name: "更多" });
  }
  if (summary.getAttribute("aria-expanded") !== "true") fireEvent.click(summary);
  expect(summary).toHaveAttribute("aria-expanded", "true");
}

/** B footer exposes completion as an explicit action followed by confirmation. */
async function openCompletionConfirmation() {
  await openMoreRecords();
  fireEvent.click(screen.getByRole("button", { name: "完成本次复盘…" }));
  return screen.getByRole("button", { name: "保存并完成回合复盘" });
}

async function openFullHistory() {
  await openMoreRecords();
  fireEvent.click(screen.getByRole("button", { name: "查看完整历史" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "查看完整历史" }));
  await settleLoad();
}

async function openAllSnapshotRecords() {
  await openMoreRecords();
  const summary = screen.getByText(/全部记录与快照/);
  const details = summary.closest("details");
  if (!(details instanceof HTMLDetailsElement)) throw new Error("Snapshot disclosure is missing");
  if (!details.open) fireEvent.click(summary);
  expect(details.open).toBe(true);
}

async function continueViewingRecordsIfPrompted() {
  await act(async () => { await Promise.resolve(); });
  const dialog = screen.queryByRole("dialog", { name: "查看这份记录的后续行情？" });
  if (dialog) fireEvent.click(within(dialog).getByRole("button", { name: "继续查看记录" }));
}

beforeEach(() => {
  chartHarness.onCommand = undefined;
  chartHarness.onExecutionSelect = undefined;
  chartHarness.onReady = undefined;
  chartHarness.nextDrawing = undefined;
  chartHarness.pending = undefined;
  chartHarness.rendered = undefined;
  chartHarness.handle.capture.mockReset();
  chartHarness.handle.capture.mockImplementation(async () => ({
    imageDataUrl: `data:image/png;base64,${chartHarness.rendered?.executionCursor === "fill-2" ? "R0xPQkFM" : "U1RBR0U="}`,
    viewport: chartHarness.viewport,
  }));
  chartHarness.handle.flush.mockClear();
  chartHarness.handle.getViewport.mockClear();
  chartHarness.handle.getViewport.mockReturnValue(chartHarness.viewport);
  chartHarness.handle.restoreViewport.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("independent Recall integration review", () => {
  it("notifies the parent only after a formal Recall completion is accepted", async () => {
    const initial = documentWithDecisionSnapshots(episode);
    const repository = repositoryFor(initial);
    const onFormalCompletion = vi.fn();
    renderRecall(episode, initial, repository, [episode], onFormalCompletion);
    await settleLoad();

    fireEvent.click(await openCompletionConfirmation());
    await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));

    expect(onFormalCompletion).toHaveBeenCalledOnce();
    expect(onFormalCompletion).toHaveBeenCalledWith(expect.objectContaining({ episodeId: episode.id, status: "completed" }));
  });

  it("does not notify the parent when formal Recall save is rejected", async () => {
    const initial = documentWithDecisionSnapshots(episode);
    const repository = repositoryFor(initial, async () => {
      throw new RecallRepositoryError(400, "formal-save-rejected", "formal save rejected");
    });
    const onFormalCompletion = vi.fn();
    renderRecall(episode, initial, repository, [episode], onFormalCompletion);
    await settleLoad();

    fireEvent.click(await openCompletionConfirmation());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("formal save rejected"));
    expect(onFormalCompletion).not.toHaveBeenCalled();
  });

  it("keeps completion pending without notifying the parent when the response is lost and the old revision is read", async () => {
    const initial = documentWithDecisionSnapshots(episode);
    const repository = repositoryFor(initial, async () => {
      throw new Error("response lost");
    });
    const onFormalCompletion = vi.fn();
    renderRecall(episode, initial, repository, [episode], onFormalCompletion);
    await settleLoad();

    const complete = await openCompletionConfirmation();
    // Let the rejected save and the read-back settle before querying the full toolbar.
    await act(async () => { fireEvent.click(complete); });
    expect(repository.save).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("button", { name: "重试保存原版本" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "保存并完成回合复盘" })).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "核对保存结果" })); });
    expect(await screen.findByText("仍是旧版本 · 已保留本地内容")).toBeVisible();
    expect(repository.save).toHaveBeenCalledTimes(1);
    expect(onFormalCompletion).not.toHaveBeenCalled();
  });

  it("does not synthesize a draft when reopening a completed legacy holding context", async () => {
    const initial = completedDocument();
    const holding = {
      mode: "global" as const, decisionId: "global", drawings: [], timeframe: "15m" as const,
      cursor: candle.knowledgeAt!, executionCursor: "fill-1",
    };
    for (const working of [initial.working, initial.lastCompleted!.working]) {
      delete working.phase;
      working.phaseContexts = { holding };
    }
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();
    expect(screen.getByText("已完成", { exact: true })).not.toHaveTextContent("有草稿修改");
    expect(screen.getByText("已完成 · 共 3 张（阶段 2 · 全局总结 1） · 编辑后可再次完成", { exact: true })).toBeInTheDocument();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it("autosaves an ordinary completed Text edit while preserving the frozen formal version", async () => {
    vi.useFakeTimers();
    const initial = completedDocument();
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });

    expect(repository.save).toHaveBeenCalledTimes(1);
    const saved = repository.save.mock.calls[0]![0] as RecallDocument;
    expect(saved.status).toBe("completed");
    expect(saved.working.drawings.some((item) => item.text === "普通编辑")).toBe(true);
    expect(saved.lastCompleted).toEqual(initial.lastCompleted);
    expect(screen.getByText(/草稿 · 基于上次完成版/)).toBeTruthy();
  });

  it("keeps a completed decision overlay marked as a formal draft after autosave", async () => {
    vi.useFakeTimers();
    const initial = completedDocument();
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(decisionButton(1));
    await continueViewingRecordsIfPrompted();
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });

    const saved = repository.save.mock.calls[0]?.[0] as RecallDocument | undefined;
    expect(saved?.working.editingContext?.decisionId).toBe("fill-1");
    expect(saved?.working.editingContext?.drawings.some((item) => item.text === "普通编辑")).toBe(true);
    expect(screen.getByText(/草稿 · 基于上次完成版/)).toBeTruthy();
  });

  it("includes Text committed by capture in the atomic completion payload", async () => {
    const initial = documentWithDecisionSnapshots(episode);
    const repository = repositoryFor(initial);
    chartHarness.handle.capture.mockImplementationOnce(async () => {
      chartHarness.onCommand?.({ type: "add", drawing: drawing("focused-text", "确认前提交") });
      return { imageDataUrl: "data:image/png;base64,AA==", viewport: chartHarness.viewport };
    });
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(await openCompletionConfirmation());
    await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));

    const [saved, options] = repository.save.mock.calls[0]! as unknown as [RecallDocument, { finalize?: boolean }];
    const global = saved.snapshots.find((item) => item.decisionId === "global");
    expect(options).toEqual({ expectedRevision: initial.revision, finalize: true });
    expect(global?.drawings.some((item) => item.text === "确认前提交")).toBe(true);
    expect(saved.working.drawings.some((item) => item.text === "确认前提交")).toBe(true);
  });

  it("restores an earlier decision boundary instead of retaining a later decision's Text", async () => {
    const firstText = { ...drawing("first-text", "买入判断"), createdAtCursor: candle.time };
    const laterText = drawing("later-text", "后续判断");
    const initial = {
      ...documentWithDecisionSnapshots(episode),
      working: {
        ...documentWithDecisionSnapshots(episode).working,
        drawings: [firstText],
      },
      snapshots: [
        snapshot("snapshot-fill-1", "fill-1", [firstText]),
        snapshot("snapshot-fill-2", "fill-2", [laterText]),
      ],
    } satisfies RecallDocument;
    const repository = repositoryFor(initial);
    chartHarness.nextDrawing = laterText;
    renderRecall(episode, initial, repository);
    await settleLoad();

    revealSecondDecision();
    fireEvent.click(decisionButton(2));
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!).some((item: NormalizedDrawing) => item.id === "later-text")).toBe(true);

    fireEvent.click(decisionButton(1));
    await waitFor(() => {
      const visible = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
      expect(visible.some((item) => item.id === "first-text")).toBe(true);
      expect(visible.some((item) => item.id === "later-text")).toBe(false);
    });
  });

  it("keeps next-decision Text ownership through autosave and later navigation", async () => {
    vi.useFakeTimers();
    const base = createRecallDocument(episode, "2026-01-20T10:00:00.000Z");
    const initial = {
      ...base,
      snapshots: [snapshot("snapshot-fill-1", "fill-1")],
    } satisfies RecallDocument;
    let persisted = initial;
    const repository: RecallRepository = {
      load: vi.fn(() => Promise.resolve(persisted)),
      save: vi.fn(async (next) => {
        persisted = { ...next, revision: next.revision + 1 };
        return persisted;
      }),
      fetch: vi.fn(),
    };
    chartHarness.nextDrawing = drawing("next-decision-text", "下一阶段判断");
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });

    const persistedDrawing = persisted.working.editingContext?.drawings.find((item) => item.id === "next-decision-text");
    expect(persisted.working.selectedDecisionId).toBe("fill-2");
    expect(persistedDrawing?.recallOwnerId).toBe("fill-2");
    expect(persisted.working.editingContext?.decisionId).toBe("fill-2");
    expect(persisted.working.editingContext?.drawings.some((item) => item.id === "next-decision-text")).toBe(true);

    vi.useRealTimers();
    cleanup();
    renderRecall(episode, persisted, repository);
    await settleLoad();
    const visibleText = () => {
      const drawings = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
      return drawings.find((item) => item.id === "next-decision-text");
    };
    expect(visibleText()?.recallOwnerId).toBe("fill-2");
    fireEvent.click(decisionButton(1));
    expect(visibleText()).toBeUndefined();
    revealSecondDecision();
    expect(visibleText()?.recallOwnerId).toBe("fill-2");
    fireEvent.click(decisionButton(2));
    await waitFor(() => {
      const visible = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
      expect(visible.some((item) => item.id === "next-decision-text")).toBe(true);
    });
  });

  it("inherits the nearest earlier stage drawings when the next decision has no snapshot", async () => {
    const inherited = drawing("inherited-text", "同回合继承");
    const initial = {
      ...documentWithDecisionSnapshots(episode),
      working: {
        ...documentWithDecisionSnapshots(episode).working,
        selectedDecisionId: "fill-1",
        drawings: [inherited],
      },
      snapshots: [snapshot("snapshot-fill-1", "fill-1", [inherited])],
    } satisfies RecallDocument;
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();

    revealSecondDecision();
    fireEvent.click(decisionButton(2));
    await waitFor(() => {
      const visible = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
      expect(visible.some((item) => item.id === "inherited-text")).toBe(true);
    });
  });

  it("preserves unsaved global working drawings when returning from a decision", async () => {
    const globalDraft = drawing("global-draft", "全局草稿");
    const globalRetained = drawing("global-retained", "旧全局留存");
    const base = documentWithDecisionSnapshots(episode);
    const initial = {
      ...base,
      working: {
        ...base.working,
        selectedDecisionId: "global",
        drawings: [globalDraft],
        cursor: candle.knowledgeAt!,
      },
      snapshots: [
        snapshot("snapshot-fill-1", "fill-1"),
        snapshot("snapshot-fill-2", "fill-2"),
        snapshot("snapshot-global", "global", [globalRetained]),
      ],
    } satisfies RecallDocument;
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(decisionButton(1));
    fireEvent.click(document.querySelector(".recall-nav-item.global")!);
    await waitFor(() => {
      const visible = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
      expect(visible.some((item) => item.id === "global-draft")).toBe(true);
    });
  });

  it("reloads a persisted decision overlay without replacing the global working graph", async () => {
    vi.useFakeTimers();
    const globalDraft = drawing("global-draft", "全局草稿");
    const stageDraft = drawing("stage-draft", "阶段草稿");
    const base = documentWithDecisionSnapshots(episode);
    const initial = {
      ...base,
      working: {
        ...base.working,
        selectedDecisionId: "global",
        drawings: [globalDraft],
        cursor: candle.knowledgeAt!,
      },
    } satisfies RecallDocument;
    let persisted = initial;
    const repository: RecallRepository = {
      load: vi.fn(() => Promise.resolve(persisted)),
      save: vi.fn(async (next) => {
        persisted = { ...next, revision: next.revision + 1 };
        return persisted;
      }),
      fetch: vi.fn(),
    };
    chartHarness.nextDrawing = stageDraft;
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(decisionButton(1));
    await continueViewingRecordsIfPrompted();
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });
    expect(persisted.working.drawings.some((item) => item.id === "global-draft")).toBe(true);
    expect(persisted.working.editingContext?.decisionId).toBe("fill-1");
    expect(persisted.working.editingContext?.drawings.some((item) => item.id === "stage-draft")).toBe(true);

    cleanup();
    renderRecall(episode, persisted, repository);
    await settleLoad();
    const restoredStage = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
    expect(restoredStage.some((item) => item.id === "stage-draft")).toBe(true);
    expect(restoredStage.some((item) => item.id === "global-draft")).toBe(false);

    await openMoreRecords();
    fireEvent.click(screen.getByRole("button", { name: "展开交易列表" }));
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector(".recall-nav-item.global")).not.toBeNull();
    fireEvent.click(document.querySelector(".recall-nav-item.global")!);
    await continueViewingRecordsIfPrompted();
    await act(async () => {
      await Promise.resolve();
    });
    const restoredGlobal = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
    expect(restoredGlobal.some((item) => item.id === "global-draft")).toBe(true);
    expect(restoredGlobal.some((item) => item.id === "stage-draft")).toBe(false);
  });

  it("keeps a future global drawing hidden before its replay cursor", async () => {
    const futureDrawing = drawing("future-global", "尚未可知");
    const base = documentWithDecisionSnapshots(episode);
    const initial = {
      ...base,
      working: {
        ...base.working,
        selectedDecisionId: "global",
        drawings: [futureDrawing],
        cursor: candle.time,
      },
    } satisfies RecallDocument;
    renderRecall(episode, initial, repositoryFor(initial));
    await settleLoad();

    const visible = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
    expect(visible.some((item) => item.id === "future-global")).toBe(false);
  });

  it("uses the revealed market cutoff for same-day drawings while keeping the draft", async () => {
    const marketCutoff = "2026-01-20T11:54:00.000Z";
    const knowledgeCutoff = "2026-01-20T16:00:00.000Z";
    const futureDrawing = { ...drawing("same-day-future", "未来标注"), createdAtCursor: knowledgeCutoff };
    const initial = createRecallDocument(episode);
    initial.working = {
      ...initial.working,
      phase: "holding",
      selectedDecisionId: "global",
      cursor: knowledgeCutoff,
      executionCursor: "fill-1",
      drawings: [futureDrawing],
      phaseContexts: {
        holding: {
          mode: "global",
          decisionId: "global",
          drawings: [futureDrawing],
          timeframe: "1D",
          cursor: knowledgeCutoff,
          executionCursor: "fill-1",
          revealedCandleCursor: marketCutoff,
        },
      },
    };
    let persisted = initial;
    const repository = repositoryFor(initial, async next => {
      persisted = { ...next, revision: next.revision + 1 };
      return persisted;
    });
    renderRecall(episode, initial, repository);
    await settleLoad();

    expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toEqual([]);
    chartHarness.nextDrawing = { ...drawing("same-day-now", "当前标注"), createdAtCursor: knowledgeCutoff };
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    const visible = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
    expect(visible).toEqual(expect.arrayContaining([expect.objectContaining({ id: "same-day-now", createdAtCursor: marketCutoff })]));
    expect(visible.some((item) => item.id === "same-day-future")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "清空绘图" }));
    expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toEqual([]);
    await waitFor(() => expect(persisted.working.drawings).toEqual([
      expect.objectContaining({ id: "same-day-future", createdAtCursor: knowledgeCutoff }),
    ]), { timeout: 2000 });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存快照" })));
    await waitFor(() => expect(persisted.snapshots.at(-1)?.drawings).toEqual([]), { timeout: 2000 });
  });

  it("captures the global working graph when completion starts from a decision overlay", async () => {
    const globalDraft = drawing("global-draft", "全局草稿");
    const stageDraft = drawing("stage-draft", "阶段草稿");
    const base = documentWithDecisionSnapshots(episode);
    const initial = {
      ...base,
      working: {
        ...base.working,
        selectedDecisionId: "global",
        drawings: [globalDraft],
      },
    } satisfies RecallDocument;
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(decisionButton(1));
    chartHarness.handle.capture.mockImplementationOnce(async () => {
      chartHarness.onCommand?.({ type: "add", drawing: stageDraft });
      return { imageDataUrl: "data:image/png;base64,AA==", viewport: chartHarness.viewport };
    });
    fireEvent.click(await openCompletionConfirmation());
    await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));

    const saved = repository.save.mock.calls[0]![0] as RecallDocument;
    const global = saved.snapshots.find((item) => item.decisionId === "global");
    expect(global?.drawings.some((item) => item.id === "global-draft")).toBe(true);
  });

  it("keeps a future global drawing hidden before its replay cursor", async () => {
    const futureDrawing = drawing("future-global", "尚未可知");
    const base = documentWithDecisionSnapshots(episode);
    const initial = {
      ...base,
      working: {
        ...base.working,
        selectedDecisionId: "global",
        drawings: [futureDrawing],
        cursor: candle.time,
      },
    } satisfies RecallDocument;
    renderRecall(episode, initial, repositoryFor(initial));
    await settleLoad();

    const visible = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
    expect(visible.some((item) => item.id === "future-global")).toBe(false);
  });

  it("preserves an unretained decision Text draft through completion and reload", async () => {
    const initial = completedDocument();
    let persisted = initial;
    let finalized = false;
    const save = vi.fn(async (
      next: RecallDocument,
      options?: Parameters<RecallRepository["save"]>[1],
    ) => {
      finalized = finalized || Boolean(options?.finalize);
      validateRecallDocument(next);
      persisted = { ...next, revision: next.revision + 1 };
      return persisted;
    });
    const repository: RecallRepository = {
      load: vi.fn(() => Promise.resolve(persisted)),
      save,
      fetch: vi.fn(),
    };
    const globalBefore = initial.snapshots.find((item) => item.decisionId === "global");
    const retainedBefore = initial.snapshots.find((item) => item.decisionId === "fill-1");
    chartHarness.handle.capture.mockResolvedValue({
      imageDataUrl: globalBefore!.imageDataUrl,
      viewport: chartHarness.viewport,
    });
    chartHarness.nextDrawing = drawing("unretained-stage-text", "完成前阶段判断");
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(decisionButton(1));
    await continueViewingRecordsIfPrompted();
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    fireEvent.click(await openCompletionConfirmation());
    await waitFor(() => expect(finalized).toBe(true));

    const savedDraft = persisted.working.decisionDrafts?.find((draft) => draft.decisionId === "fill-1");
    const savedFormalDraft = persisted.lastCompleted?.working.decisionDrafts?.find((draft) => draft.decisionId === "fill-1");
    const savedGlobal = persisted.snapshots.find((item) => item.decisionId === "global");
    expect(savedDraft?.drawings.some((item) => item.id === "unretained-stage-text")).toBe(true);
    expect(savedFormalDraft?.drawings.some((item) => item.id === "unretained-stage-text")).toBe(true);
    expect(savedGlobal?.drawings.some((item) => item.id === "unretained-stage-text")).toBe(false);
    expect(savedGlobal?.decisionId).toBe(globalBefore?.decisionId);
    expect(savedGlobal?.imageDataUrl).toBe(globalBefore?.imageDataUrl);
    expect(savedGlobal?.drawings).toEqual(globalBefore?.drawings);
    expect(persisted.snapshots.find((item) => item.id === retainedBefore?.id)?.drawings).toEqual(retainedBefore?.drawings);
    expect(persisted.snapshots.find((item) => item.id === retainedBefore?.id)?.imageDataUrl).toBe(retainedBefore?.imageDataUrl);

    cleanup();
    renderRecall(episode, persisted, repository);
    await settleLoad();
    fireEvent.click(decisionButton(1));
    await waitFor(() => {
      const visible = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!) as NormalizedDrawing[];
      expect(visible.some((item) => item.id === "unretained-stage-text")).toBe(true);
    });
  });

  it("flushes the rendered global chart before completion capture", async () => {
    const base = documentWithDecisionSnapshots(episode);
    const initial = {
      ...base,
      working: {
        ...base.working,
        cursor: secondCandle.knowledgeAt!,
        executionCursor: "fill-2",
        selectedDecisionId: "global",
      },
    } satisfies RecallDocument;
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();

    fireEvent.click(decisionButton(1));
    await act(async () => {
      await chartHarness.handle.flush();
    });
    expect(chartHarness.rendered?.executionCursor).toBe("fill-1");

    fireEvent.click(await openCompletionConfirmation());
    await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));

    const saved = repository.save.mock.calls[0]![0] as RecallDocument;
    const global = saved.snapshots.find((item) => item.decisionId === "global");
    expect(chartHarness.handle.flush).toHaveBeenCalled();
    expect(chartHarness.rendered?.executionCursor).toBe("fill-2");
    expect(global?.imageDataUrl).toBe("data:image/png;base64,R0xPQkFM");
  });

  it("keeps the newer round and its snapshots when the earlier load finishes last", async () => {
    const other = { ...episode, id: "next-episode" };
    const first = withLatestSnapshotVisible(documentWithDecisionSnapshots(episode));
    const second = createRecallDocument(other);
    let release!: (value: RecallDocument) => void;
    const held = new Promise<RecallDocument>(resolve => { release = resolve; });
    const repository = repositoryFor(first);
    repository.load.mockImplementation(async (id: string) => id === episode.id ? held : second);
    const view = (current: TradeEpisode) => (
      <RecallWorkspace
        episode={current} episodes={[episode, other]} instrument={current.instrument} instruments={[current.instrument]}
        timeframeAvailability={availability} importedTimelineCandles={[candle, secondCandle]}
        candlesByTimeframe={{ "15m": [candle, secondCandle] }} settings={settings} repository={repository}
        onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()}
      />
    );
    const rendered = render(view(episode));
    await waitFor(() => expect(repository.load).toHaveBeenCalledTimes(1));
    rendered.rerender(view(other));
    await settleLoad();
    fireEvent.click(screen.getByRole("button", { name: "展开交易列表" }));
    const checkRound = () => {
      expect(screen.getByLabelText("交易回合")).toHaveValue(other.id);
      expect(screen.getByLabelText("切换所属回合")).toHaveValue(other.id);
      expect(screen.getByLabelText("已存 0 张快照")).toHaveAttribute("aria-controls", "recall-saved-body-next-episode");
    };
    checkRound();
    await act(async () => { release(first); await held; });
    checkRound();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it("clears snapshot undo when switching episodes, including a round trip", async () => {
    const other = { ...episode, id: "other-episode" };
    let first = withLatestSnapshotVisible(documentWithDecisionSnapshots(episode));
    const second = createRecallDocument(other);
    const repository = repositoryFor(first, async next => {
      first = { ...next, revision: next.revision + 1 };
      return first;
    });
    repository.load.mockImplementation(async (id: string) => id === episode.id ? first : second);
    const view = (current: TradeEpisode) => (
      <RecallWorkspace
        episode={current} episodes={[episode, other]} instrument={current.instrument} instruments={[current.instrument]}
        timeframeAvailability={availability} importedTimelineCandles={[candle, secondCandle]}
        candlesByTimeframe={{ "15m": [candle, secondCandle] }} settings={settings} repository={repository}
        onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()}
      />
    );
    const rendered = render(view(episode));
    await settleLoad();
    await openAllSnapshotRecords();
    fireEvent.click(screen.getByRole("button", { name: "删除决策 1快照" }));
    expect(screen.getByRole("button", { name: "撤销" })).toBeInTheDocument();
    await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));
    expect(first.snapshots).toHaveLength(1);
    for (const next of [other, episode]) {
      rendered.rerender(view(next));
      await settleLoad();
      await openAllSnapshotRecords();
      expect(screen.queryByRole("button", { name: "撤销" })).not.toBeInTheDocument();
    }
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  it("waits for an explicit pending snapshot update before leaving the snapshot editor", async () => {
    vi.useFakeTimers();
    const initial = withLatestSnapshotVisible(documentWithDecisionSnapshots(episode));
    const repository = repositoryFor(initial);
    let resolveCapture!: (value: { imageDataUrl: string; viewport: typeof chartHarness.viewport }) => void;
    chartHarness.handle.capture.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCapture = resolve;
    }));
    renderRecall(episode, initial, repository);
    await settleLoad();

    await openAllSnapshotRecords();
    fireEvent.click(screen.getByRole("button", { name: "编辑决策 1快照" }));
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));
    expect(screen.getByRole("button", { name: "更新此快照" })).toBeTruthy();
    const confirmDialog = screen.getByRole("dialog", { name: "确认操作" });
    expect(confirmDialog).toHaveTextContent("当前快照有未提交编辑");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "更新快照" }));
    expect(chartHarness.handle.capture).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "更新此快照" })).toBeInTheDocument();
    expect(repository.save).not.toHaveBeenCalled();

    await act(async () => {
      resolveCapture({ imageDataUrl: "data:image/png;base64,AA==", viewport: chartHarness.viewport });
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText(/1 段文字/)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });

    const saved = repository.save.mock.calls[0]?.[0] as RecallDocument | undefined;
    expect(saved?.snapshots.find((item) => item.id === "snapshot-fill-1")?.drawings.some((item) => item.text === "普通编辑")).toBe(true);
  });

  it("warns before discarding a snapshot cursor change", async () => {
    const initial = withLatestSnapshotVisible(documentWithDecisionSnapshots(episode));
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();

    await openAllSnapshotRecords();
    fireEvent.click(screen.getByRole("button", { name: "编辑决策 1快照" }));
    const nextDecisionButton = screen.getByRole("button", { name: "下一笔决策" });
    expect(nextDecisionButton).toBeDisabled();
    expect(nextDecisionButton).toHaveAttribute("title", expect.stringMatching(/正在编辑快照/));
    fireEvent.click(screen.getByRole("button", { name: "切换到 15m" }));
    fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));

    const confirmDialog = screen.getByRole("dialog", { name: "确认操作" });
    expect(confirmDialog).toHaveTextContent("当前快照有未提交编辑");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "取消" }));
    expect(confirmDialog).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "更新此快照" })).not.toBeInTheDocument();
    expect(chartHarness.handle.capture).not.toHaveBeenCalled();
  });

  it("keeps execution reconciliation visible until the user explicitly acknowledges it", async () => {
    vi.useFakeTimers();
    const previousEpisode = episodeWithExecutions("episode-1", 1);
    const currentEpisode = episodeWithExecutions("episode-1", 2);
    const initial = documentWithDecisionSnapshots(previousEpisode);
    const repository = repositoryFor(initial);
    renderRecall(currentEpisode, initial, repository);
    await settleLoad();

    await selectPostReview();
    fireEvent.click(screen.getByRole("button", {name: "成交变更待核对"}));
    expect(screen.getByText("导入行情已有变更")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认已处理行情变更" }));
    expect(screen.queryByText("导入行情已有变更")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });

    const saved = repository.save.mock.calls[0]?.[0] as RecallDocument | undefined;
    expect(saved?.reconciliation).toEqual({ addedExecutionIds: [], removedExecutionIds: [], stale: false });
  });

  it.each([
    { startBars: 1, endBars: 0, cutoff: "2026-01-20T09:59:59.999Z" },
    { startBars: 2, endBars: 1, cutoff: candle.knowledgeAt },
  ])("saves and reloads a replay boundary before the first fill from $startBars completed bars", async ({ startBars, endBars, cutoff }) => {
    vi.useFakeTimers();
    const source = episodeWithExecutions("episode-prefill", 1);
    const prefillEpisode: TradeEpisode = {
      ...source,
      startedAt: secondCandle.time,
      endedAt: "2026-01-20T10:30:00.000Z",
      executions: [{ ...source.executions[0]!, id: "prefill-fill", executedAt: secondCandle.time }],
    };
    let persisted = createRecallDocument(prefillEpisode, "2026-01-20T10:00:00.000Z");
    const repository: RecallRepository = {
      load: vi.fn(() => Promise.resolve(persisted)),
      save: vi.fn(async (next) => {
        validateRecallDocument(next);
        persisted = { ...next, revision: next.revision + 1 };
        return persisted;
      }),
      fetch: vi.fn(),
    };
    renderRecall(prefillEpisode, persisted, repository);
    await settleLoad();

    // The first fill is at the start of bar two. Only a rewind from two
    // completed bars may retain the first close without that fill.
    if (startBars === 2) fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", String(startBars));
    fireEvent.click(screen.getByRole("button", { name: "上一根 K 线" }));
    expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", String(endBars));
    expect(screen.getByTestId("review-chart")).toHaveAttribute("data-cursor", cutoff);
    expect(screen.getByTestId("review-chart")).not.toHaveAttribute("data-execution-cursor");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });
    expect(persisted.working.executionCursor).toBe(NO_REVEALED_EXECUTIONS);
    expect(persisted.working.cursor).toBe(cutoff);

    vi.useRealTimers();
    cleanup();
    renderRecall(prefillEpisode, persisted, repository);
    await settleLoad();
    expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", String(endBars));
    expect(screen.getByTestId("review-chart")).toHaveAttribute("data-cursor", cutoff);
    expect(screen.getByTestId("review-chart")).not.toHaveAttribute("data-execution-cursor");
  });
});


describe("three phase chart workspace", () => {
  it("replays only the current phase viewport when chart readiness arrives late", async () => {
    const initial = createRecallDocument(episode);
    // A legacy draft without a phase opens in holding and may restore its
    // window on the very first paint, before the simulated disconnect.
    initial.working.phase = "pre-entry";
    initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
    initial.working.cursor = new Date(Date.parse(episode.executions[0].executedAt) - 1).toISOString();
    const savedViewport = { ...chartHarness.viewport, logicalRange: { from: 7, to: 11 }, rightOffset: 3 };
    initial.working.phaseContexts = {
      holding: {
        mode: "global",
        decisionId: "global",
        drawings: [],
        timeframe: "1D",
        cursor: candle.knowledgeAt!,
        executionCursor: "fill-1",
        viewport: savedViewport,
      },
    };
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();

    act(() => chartHarness.onReady?.(null));
    await act(async () => selectPhase("holding"));
    expect(chartHarness.handle.restoreViewport).not.toHaveBeenCalled();

    act(() => chartHarness.onReady?.(chartHarness.handle as unknown as RecallChartHandle));
    await waitFor(() => expect(chartHarness.handle.restoreViewport).toHaveBeenCalledOnce(), { timeout: 2000 });
    expect(chartHarness.handle.restoreViewport).toHaveBeenCalledWith(savedViewport);
  });

  it("restores early boundaries and stamps later additions after explicit future reveal", async () => {
    const episode = episodeWithExecutions("phase-round");
    const initial = createRecallDocument(episode);
    const repository = repositoryFor(initial);
    renderRecall(episode, initial, repository);
    await settleLoad();
    await act(async () => selectPhase("pre-entry"));
    expect(screen.getByTestId("review-chart").getAttribute("data-execution-cursor")).toBeNull();
    const earlyCursor = screen.getByTestId("review-chart").getAttribute("data-cursor");
    await selectPostReview();
    expect(screen.getByTestId("review-chart").getAttribute("data-execution-cursor")).toBe("fill-2");
    await act(async () => selectPhase("pre-entry"));
    expect(screen.getByTestId("review-chart").getAttribute("data-cursor")).toBe(earlyCursor);
    expect(screen.getByTestId("review-chart").getAttribute("data-execution-cursor")).toBeNull();
    chartHarness.nextDrawing = { ...drawing("phase-text", "后补判断"), createdAtCursor: earlyCursor! };
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    const drawings = JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!);
    expect(drawings[0]).toMatchObject({ stage: "pre-trade", recallHasSeenFuture: true, textRevision: 1 });
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2000 });
    const saved = repository.save.mock.calls.at(-1)![0];
    expect(saved.working).toMatchObject({ phase: "pre-entry", hasSeenFuture: true });
  });
});

describe("phase persistence and input safety", () => {
  it("preserves holding annotations when replaying forward again after returning to pre-entry", async () => {
    const replayEpisode = episodeWithExecutions("phase-replay-annotations");
    const base = createRecallDocument(replayEpisode);
    const initial: RecallDocument = {
      ...base,
      working: {
        ...base.working,
        phase: "pre-entry",
        cursor: new Date(Date.parse(replayEpisode.executions[0]!.executedAt) - 1).toISOString(),
        executionCursor: NO_REVEALED_EXECUTIONS,
        hasSeenFuture: false,
      },
    };
    let persisted = initial;
    const repository = repositoryFor(initial, async next => {
      persisted = { ...next, revision: next.revision + 1 };
      return persisted;
    });
    repository.load.mockImplementation(async () => persisted);
    renderRecall(replayEpisode, initial, repository);
    await settleLoad();

    await act(async () => selectPhase("pre-entry"));
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    expect(phaseControl()).toHaveValue("holding");

    chartHarness.nextDrawing = { ...drawing("holding-text", "持仓判断"), episodeId: replayEpisode.id };
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    chartHarness.nextDrawing = {
      ...drawing("holding-line", ""),
      episodeId: replayEpisode.id,
      tool: "trend-line",
      anchors: [
        { time: candle.time, price: 10 },
        { time: secondCandle.time, price: 10.5 },
      ],
    };
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "holding-text" }), expect.objectContaining({ id: "holding-line" })]),
    );

    await act(async () => selectPhase("pre-entry"));
    expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toEqual([]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" })));

    await waitFor(() => expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "holding-text" }), expect.objectContaining({ id: "holding-line" })]),
    ), { timeout: 2000 });
    await waitFor(() => expect(persisted.working.phaseContexts?.holding?.drawings).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "holding-text" }),
      expect.objectContaining({ id: "holding-line" }),
    ])), { timeout: 2000 });
  });

  it("preserves the same decision owner when replaying forward again", async () => {
    const replayEpisode = episodeWithExecutions("decision-replay-annotations");
    const base = createRecallDocument(replayEpisode);
    const decisionId = replayEpisode.executions[0]!.id;
    const earlyCursor = new Date(Date.parse(replayEpisode.executions[0]!.executedAt) - 1).toISOString();
    const preEntryContext = {
      mode: "decision" as const,
      decisionId,
      drawings: [],
      timeframe: "1D" as const,
      cursor: earlyCursor,
      executionCursor: NO_REVEALED_EXECUTIONS,
    };
    const initial: RecallDocument = {
      ...base,
      working: {
        ...base.working,
        phase: "pre-entry",
        selectedDecisionId: decisionId,
        cursor: earlyCursor,
        executionCursor: NO_REVEALED_EXECUTIONS,
        hasSeenFuture: false,
        editingContext: preEntryContext,
        phaseContexts: { "pre-entry": preEntryContext },
        decisionDrafts: [preEntryContext],
      },
    };
    let persisted = initial;
    const repository = repositoryFor(initial, async next => {
      persisted = { ...next, revision: next.revision + 1 };
      return persisted;
    });
    repository.load.mockImplementation(async () => persisted);
    renderRecall(replayEpisode, initial, repository);
    await settleLoad();

    await act(async () => selectPhase("pre-entry"));
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    expect(phaseControl()).toHaveValue("holding");

    chartHarness.nextDrawing = { ...drawing("decision-holding-text", "决策持仓"), episodeId: replayEpisode.id };
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    await act(async () => selectPhase("pre-entry"));
    expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toEqual([]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" })));

    await waitFor(() => expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "decision-holding-text" })]),
    ), { timeout: 2000 });
    await waitFor(() => expect(persisted.working.phaseContexts?.holding?.decisionId).toBe(decisionId), { timeout: 2000 });
    expect(persisted.working.phaseContexts?.holding?.drawings).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "decision-holding-text" })]),
    );
  });

  it("freezes phase snapshots, restores edits on reload, and retains the decision owner", async () => {
    const episode = episodeWithExecutions("phase-persist");
    let persisted = createRecallDocument(episode);
    persisted.working = {
      ...persisted.working,
      phase: "pre-entry",
      cursor: new Date(Date.parse(episode.executions[0]!.executedAt) - 1).toISOString(),
      executionCursor: NO_REVEALED_EXECUTIONS,
      hasSeenFuture: false,
    };
    const repository = repositoryFor(persisted, async (value) => { persisted = { ...value, revision: value.revision + 1 }; return persisted; });
    repository.load.mockImplementation(async () => persisted);
    renderRecall(episode, persisted, repository);
    await settleLoad();
    await act(async () => selectPhase("pre-entry"));
    const cursor = screen.getByTestId("review-chart").getAttribute("data-cursor")!;
    chartHarness.nextDrawing = { ...drawing("before-entry", "初始判断"), createdAtCursor: cursor };
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存快照" })));
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2000 });
    expect(persisted.snapshots[0]).toMatchObject({ phase: "pre-entry", hasSeenFuture: false, executionCursor: NO_REVEALED_EXECUTIONS, decisionId: persisted.decisions[0].id });
    await selectPostReview();
    await act(async () => selectPhase("pre-entry"));
    chartHarness.nextDrawing = { ...drawing("later-entry", "补记"), createdAtCursor: cursor };
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
    await waitFor(() => expect(persisted.working.phaseContexts?.["pre-entry"]?.drawings).toHaveLength(2), { timeout: 2000 });
    expect(persisted.snapshots[0].drawings).toHaveLength(1);
    expect(persisted.snapshots[0].hasSeenFuture).toBe(false);
    cleanup();
    renderRecall(episode, persisted, repository);
    await settleLoad();
    expect(phaseControl()).toHaveValue("pre-entry");
    expect(screen.getByTestId("review-chart").getAttribute("data-execution-cursor")).toBeNull();
    expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toHaveLength(2);
  });

  it("ignores IME and input arrows and advances into holding without requiring retention", async () => {
    const episode = episodeWithExecutions("phase-input");
    const initial = createRecallDocument(episode);
    renderRecall(episode, initial, repositoryFor(initial));
    await settleLoad();
    await act(async () => selectPhase("pre-entry"));
    const workspace = screen.getByRole("region", { name: "导入交易回忆复盘工作区" });
    const cursor = screen.getByTestId("review-chart").getAttribute("data-cursor");
    fireEvent.keyDown(workspace, { key: "ArrowRight", isComposing: true });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "交易回合" }), { key: "ArrowRight" });
    expect(screen.getByTestId("review-chart").getAttribute("data-cursor")).toBe(cursor);
    await act(async () => fireEvent.keyDown(workspace, { key: "ArrowRight" }));
    expect(phaseControl()).toHaveValue("holding");
    expect(screen.getByTestId("review-chart").getAttribute("data-candle-count")).toBe("1");
  });
});


it("restores the completed bar boundary independently of its last execution", async () => {
  const episode = episodeWithExecutions("phase-bars");
  const initial = createRecallDocument(episode);
  renderRecall(episode, initial, repositoryFor(initial));
  await settleLoad();
  await act(async () => selectPhase("pre-entry"));
  await act(async () => selectPhase("holding"));
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  expect(screen.getByTestId("review-chart").getAttribute("data-candle-count")).toBe("2");
  await act(async () => selectPhase("pre-entry"));
  expect(screen.getAllByText(/已看过后续行情/).length).toBeGreaterThan(0);
  expect(screen.getByRole("combobox", { name: "交易回合" })).not.toHaveTextContent("平仓");
  await act(async () => selectPhase("holding"));
  expect(screen.getByTestId("review-chart").getAttribute("data-candle-count")).toBe("2");
});

it("does not persist the current future viewport as a new phase context", async () => {
  const initial = createRecallDocument(episode);
  initial.working.phase = "holding";
  initial.working.phaseContexts = undefined;
  let persisted = initial;
  const futureViewport = { ...chartHarness.viewport, rightOffset: 16, logicalRange: { from: 18, to: 22 } };
  chartHarness.handle.getViewport.mockReturnValue(futureViewport);
  const repository = repositoryFor(persisted, async next => {
    persisted = { ...next, revision: next.revision + 1 };
    return persisted;
  });
  repository.load.mockImplementation(async () => persisted);
  renderRecall(episode, persisted, repository);
  await settleLoad();

  await act(async () => selectPhase("pre-entry"));
  await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2000 });

  expect(persisted.working.phaseContexts?.["pre-entry"]?.viewport).toBeUndefined();
});

it("keeps future provenance when an existing holding cutoff returns to pre-entry", async () => {
  const initial = createRecallDocument(episode);
  renderRecall(episode, initial, repositoryFor(initial));
  await settleLoad();

  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  expect(screen.getByRole("combobox", { name: "交易回合" })).not.toHaveTextContent("平仓");
  await act(async () => selectPhase("pre-entry"));

  expect(screen.getAllByText(/已看过后续行情/).length).toBeGreaterThan(0);
  expect(screen.getByRole("combobox", { name: "交易回合" })).not.toHaveTextContent("平仓");
});

it("marks a legacy holding cutoff at the first buy as future when returning to pre-entry", async () => {
  const base = createRecallDocument(episode);
  let persisted: RecallDocument = {
    ...base,
    working: {
      ...base.working,
      phase: "holding",
      cursor: candle.knowledgeAt!,
      executionCursor: "fill-1",
      selectedDecisionId: base.decisions[0]?.id ?? null,
      hasSeenFuture: false,
    },
  };
  const repository = repositoryFor(persisted, async next => {
    persisted = { ...next, revision: next.revision + 1 };
    return persisted;
  });
  repository.load.mockImplementation(async () => persisted);
  renderRecall(episode, persisted, repository);
  await settleLoad();

  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-1");
  await act(async () => selectPhase("pre-entry"));
  expect(phaseControl()).toHaveValue("pre-entry");
  expect(screen.getAllByText(/已看过后续行情/).length).toBeGreaterThan(0);
  await waitFor(() => expect(persisted.working).toMatchObject({ phase: "pre-entry", hasSeenFuture: true }), { timeout: 2000 });
});

it("distinguishes failed, denied and empty market reads from the end of replay", async () => {
  const repository = repositoryFor(createRecallDocument(episode));
  repository.load.mockResolvedValue(null);
  const view = (candles: Candle[], daily?: MarketReadIssue) => (
    <RecallWorkspace
      episode={episode} episodes={[episode]} instrument={episode.instrument} instruments={[episode.instrument]}
      timeframeAvailability={{ ...availability, "15m": { enabled: false, reason: "daily only" } }}
      importedTimelineCandles={candles} candlesByTimeframe={{ "1D": candles }}
      marketReadIssues={{ daily }} onRetryMarketRead={vi.fn()}
      settings={settings} repository={repository}
      onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()}
    />
  );
  const rendered = render(view([], "failed"));
  await settleLoad();
  const next = screen.getByRole("button", { name: "下一根 K 线" });
  expect(next).toBeDisabled();
  expect(next).toHaveAttribute("title", expect.stringContaining("行情读取失败"));
  expect(screen.queryByText(/回放结束|行情末尾|行情与决策末尾/)).not.toBeInTheDocument();
  expect(screen.getByText("读取失败")).toBeInTheDocument();
  rendered.rerender(view([], "denied"));
  expect(screen.getByText("无权限")).toBeInTheDocument();
  expect(next).toHaveAttribute("title", expect.stringContaining("无权限读取行情"));
  rendered.rerender(view([], "calendar"));
  expect(screen.getByText("日历待核实")).toBeInTheDocument();
  expect(document.querySelector(".recall-market-notice")).toHaveTextContent(/交易日历信息不足/);
  expect(next).toHaveAttribute("title", expect.stringContaining("交易日历信息不足"));
  expect(screen.queryByRole("button", { name: "重新读取行情" })).not.toBeInTheDocument();
  expect(screen.queryByText(/检查\/修复数据|请重新读取行情/)).not.toBeInTheDocument();
  rendered.rerender(view([]));
  expect(screen.getByText("暂无行情")).toBeInTheDocument();
  expect(next).toHaveAttribute("title", expect.stringContaining("本地暂无行情数据"));
  expect(screen.getByRole("button", { name: "下一笔决策" })).toBeEnabled();
  rendered.rerender(view([candle, secondCandle]));
  await waitFor(() => expect(next).toBeEnabled());
  expect(screen.queryByText(/本地暂无行情数据/)).not.toBeInTheDocument();
});

it("explains terminal replay controls and offers a non-destructive early return", async () => {
  const initial = createRecallDocument(episode);
  const repository = repositoryFor(initial);
  repository.load.mockResolvedValue(null);
  renderRecall(episode, initial, repository);
  await settleLoad();

  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));

  expect(screen.getByRole("button", { name: "下一根 K 线" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "播放" })).toBeDisabled();
  expect(screen.getByText(/当前行情与决策末尾/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "回到买入前判断" }));
  await settleLoad();
  expect(phaseControl()).toHaveValue("pre-entry");
  expect(screen.getAllByText(/已看过后续行情/).length).toBeGreaterThan(0);
  expect(screen.getByRole("combobox", { name: "交易回合" })).not.toHaveTextContent("平仓");
});

it("plays exactly one replay bar per second", async () => {
  vi.useFakeTimers();
  const initial = createRecallDocument(episode);
  const repository = repositoryFor(initial);
  repository.load.mockResolvedValue(null);
  renderRecall(episode, initial, repository);
  await settleLoad();

  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", "0");
  const play = screen.getByRole("button", { name: "播放" });
  // Space on a focused button must reach the native click, not the workspace shortcut.
  expect(fireEvent.keyDown(play, { key: " ", code: "Space" })).toBe(true);
  expect(play).toHaveAttribute("aria-pressed", "false");
  fireEvent.keyDown(screen.getByRole("region", { name: "导入交易回忆复盘工作区" }), { key: " " });
  await act(async () => { await vi.advanceTimersByTimeAsync(999); });
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", "0");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", "1");
  expect(screen.getByTestId("review-chart").getAttribute("data-execution-ids")).toContain("fill-1");
  expect(play).toHaveAttribute("aria-pressed", "false");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", "1");
  fireEvent.click(play);
  expect(play).toHaveAttribute("aria-pressed", "true");
  await act(async () => { await vi.advanceTimersByTimeAsync(999); });
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", "1");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", "2");
  expect(screen.getByRole("button", { name: "播放" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "播放" })).toHaveAttribute("aria-pressed", "false");
  fireEvent.keyDown(screen.getByRole("region", { name: "导入交易回忆复盘工作区" }), { key: " " });
  expect(screen.getByRole("button", { name: "播放" })).toHaveAttribute("aria-pressed", "false");
});

describe("rewinding while editing the second decision", () => {
  const chart = () => screen.getByTestId("review-chart");
  const visibleDrawings = (): NormalizedDrawing[] => JSON.parse(chart().getAttribute("data-drawings")!);
  const previousBar = () => screen.getByRole("button", { name: "上一根 K 线" });
  const nextBar = () => screen.getByRole("button", { name: "下一根 K 线" });

  function addText(id: string, text: string) {
    chartHarness.nextDrawing = { ...drawing(id, text), createdAtCursor: chart().getAttribute("data-cursor")! };
    fireEvent.click(screen.getByRole("button", { name: "add text" }));
  }

  function checkChart(bars: number, fills: string[]) {
    expect(chart()).toHaveAttribute("data-candle-count", String(bars));
    expect(chart()).toHaveAttribute("data-execution-ids", JSON.stringify(fills));
    if (!document.querySelector(".recall-decision-wrap")) {
      const toggle = screen.queryByRole("button", { name: "展开交易列表" });
      if (toggle) fireEvent.click(toggle);
    }
    expect(document.querySelectorAll(".recall-decision-wrap")).toHaveLength(fills.length);
    if (fills.includes("fill-2")) {
      expect(decisionButton(2)).toHaveAttribute("aria-current", "true");
      expect(document.querySelector(".recall-selected-fill")).not.toBeNull();
    } else {
      expect(screen.queryByRole("checkbox", { name: "选择决策 2 进行合并" })).not.toBeInTheDocument();
      expect(document.querySelector(".recall-selected-fill")).toBeNull();
    }
  }

  async function openSecondDecision(initial: RecallDocument) {
    let persisted = initial;
    const repository = repositoryFor(initial, async next => {
      persisted = { ...next, revision: next.revision + 1 };
      return persisted;
    });
    repository.load.mockImplementation(async () => persisted);
    vi.useFakeTimers();
    const view = renderRecall(episode, initial, repository);
    await settleLoad();
    revealSecondDecision();
    fireEvent.click(decisionButton(2));
    checkChart(1, ["fill-1", "fill-2"]);
    return {
      async autosave() {
        const revision = persisted.revision;
        await act(async () => { await vi.advanceTimersByTimeAsync(350); });
        expect(persisted.revision).toBe(revision + 1);
        expect(persisted.working.selectedDecisionId).toBe("fill-2");
        return persisted.working.editingContext;
      },
      async reopen() {
        const revision = persisted.revision;
        view.unmount();
        renderRecall(episode, persisted, repository);
        await settleLoad();
        await act(async () => { await vi.advanceTimersByTimeAsync(350); });
        expect(persisted.revision).toBe(revision);
      },
      document() {
        return persisted;
      },
    };
  }

  it("hides all fills and later Text before the only completed bar", async () => {
    const initial = createRecallDocument(episode);
    initial.working.phase = "holding";
    const session = await openSecondDecision(initial);
    addText("late-text", "卖出后判断");
    expect(visibleDrawings()).toMatchObject([{ id: "late-text", createdAtCursor: secondCandle.time }]);
    fireEvent.click(previousBar());

    function checkEmpty() {
      expect(screen.getByText(/推进回放后可查看成交/)).toBeInTheDocument();
      checkChart(0, []);
      expect(previousBar()).toBeDisabled();
      expect(visibleDrawings()).toEqual([]);
      expect(Date.parse(chart().getAttribute("data-cursor")!)).toBeLessThan(Date.parse(candle.time));
    }
    checkEmpty();
    expect(await session.autosave()).toMatchObject({
      revealedCandleCursor: null, executionCursor: NO_REVEALED_EXECUTIONS, decisionId: "fill-2",
      drawings: [{ id: "late-text", recallOwnerId: "fill-2" }],
    });
    await session.reopen();
    checkEmpty();
  });

  it("hides a selected future fill after rewinding to an earlier cutoff and restores its new Text without an explicit phase", async () => {
    const initial = createRecallDocument(episode);
    expect(initial.working.phase).toBeUndefined();
    const session = await openSecondDecision(initial);
    fireEvent.click(nextBar());
    checkChart(2, ["fill-1", "fill-2"]);
    addText("late-text", "卖出后判断");
    const later = { id: "late-text", text: "卖出后判断", recallOwnerId: "fill-2", createdAtCursor: secondCandle.knowledgeAt };
    expect(visibleDrawings()).toMatchObject([later]);
    fireEvent.click(previousBar());

    function checkFirstBar() {
      expect(screen.getByText(/点击图中已揭示的成交可切换决策/)).toBeInTheDocument();
      checkChart(1, ["fill-1"]);
      expect(chart()).toHaveAttribute("data-execution-cursor", "fill-1");
      expect(chart()).toHaveAttribute("data-cursor", candle.knowledgeAt);
    }
    checkFirstBar();
    expect(visibleDrawings()).toEqual([]);
    const cutoff = { revealedCandleCursor: candle.knowledgeAt, executionCursor: "fill-1", decisionId: "fill-2" };
    expect(await session.autosave()).toMatchObject({
      ...cutoff,
      drawings: [expect.objectContaining({ id: "late-text", recallOwnerId: "fill-2" })],
    });

    addText("rewind-text", "保留末笔归属");
    expect(visibleDrawings()).toEqual([]);
    const revisionBeforeRejectedWrite = session.document().revision;
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(session.document().revision).toBe(revisionBeforeRejectedWrite);
    expect(session.document().working.editingContext?.drawings).toEqual([expect.objectContaining(later)]);
    await session.reopen();
    checkFirstBar();
    expect(visibleDrawings()).toEqual([]);
    fireEvent.click(nextBar());
    checkChart(2, ["fill-1", "fill-2"]);
    expect(visibleDrawings()).toMatchObject([later]);
    addText("rewind-text", "保留末笔归属");
    expect(visibleDrawings()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "rewind-text", recallOwnerId: "fill-2" }),
    ]));
  });
});

it("selects a chart execution only after it is visible at the current cutoff", async () => {
  const initial = createRecallDocument(episode);
  initial.working.phase = "pre-entry";
  initial.working.cursor = new Date(Date.parse(episode.executions[0]!.executedAt) - 1).toISOString();
  initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
  renderRecall(episode, initial, repositoryFor(initial));
  await settleLoad();

  await act(async () => chartHarness.onExecutionSelect?.("fill-2"));
  expect(document.querySelectorAll(".recall-decision-wrap")).toHaveLength(0);
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-ids", "[]");

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "下一笔决策" })));
  expect(screen.getByText("已有成交，尚无完整 K 线")).toBeInTheDocument();
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", "0");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "下一笔决策" })));
  expect(screen.queryByText("已有成交，尚无完整 K 线")).not.toBeInTheDocument();
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
  await act(async () => chartHarness.onExecutionSelect?.("fill-2"));
  expect(decisionButton(2)).toHaveAttribute("aria-current", "true");
});

it("uses the clicked execution boundary while retaining that decision's Text draft", async () => {
  const markerEpisode: TradeEpisode = {
    ...episodeWithExecutions("marker-boundary", 2),
    executions: [
      { ...episode.executions[0]!, id: "fill-1" },
      { ...episode.executions[1]!, id: "fill-2", side: "sell" },
      { ...episode.executions[1]!, id: "fill-3", side: "sell" },
    ],
  };
  const base = createRecallDocument(markerEpisode);
  const lateText = { ...drawing("marker-late-text", "晚期阶段判断"), episodeId: markerEpisode.id };
  const initial: RecallDocument = {
    ...base,
    working: {
      ...base.working,
      phase: "holding",
      cursor: secondCandle.knowledgeAt!,
      executionCursor: "fill-3",
      selectedDecisionId: "fill-1",
      decisionDrafts: [{
        mode: "decision",
        decisionId: "fill-1",
        timeframe: "1D",
        cursor: candle.knowledgeAt!,
        executionCursor: "fill-1",
        revealedCandleCursor: candle.time,
        drawings: [{ ...drawing("marker-first-text", "买入判断"), episodeId: markerEpisode.id, createdAtCursor: candle.time }],
      }, {
        mode: "decision",
        decisionId: "fill-2",
        timeframe: "1D",
        cursor: secondCandle.knowledgeAt!,
        executionCursor: "fill-3",
        revealedCandleCursor: secondCandle.knowledgeAt!,
        drawings: [lateText],
      }],
    },
  };
  const repository = repositoryFor(initial, async next => {
    validateRecallDocument(next);
    return { ...next, revision: next.revision + 1 };
  });
  renderRecall(markerEpisode, initial, repository);
  await settleLoad();

  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-3");
  const cursor = screen.getByTestId("review-chart").getAttribute("data-cursor");
  const marketBarsBeforeInspection = screen.getByTestId("review-chart").getAttribute("data-candle-count");
  await act(async () => chartHarness.onExecutionSelect?.("fill-2"));

  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", marketBarsBeforeInspection);
  expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "marker-late-text", text: "晚期阶段判断" }),
  ]));

  await act(async () => chartHarness.onExecutionSelect?.("fill-1"));
  const chart = screen.getByTestId("review-chart");
  expect(chart).toHaveAttribute("data-candle-count", marketBarsBeforeInspection);
  expect(chart).toHaveAttribute("data-cursor", cursor);
  expect(screen.getByRole("textbox", { name: "阶段笔记：为什么在这里买入？" })).toHaveFocus();
  expect(JSON.parse(chart.getAttribute("data-drawings")!)).toEqual([
    expect.objectContaining({ id: "marker-first-text" }),
  ]);
  expect(JSON.parse(chart.getAttribute("data-drawings")!)).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ id: "marker-late-text" })]),
  );
  expect(screen.queryByText("已有成交，尚无完整 K 线")).not.toBeInTheDocument();
  // Selecting a revealed fill keeps the currently known market bars visible;
  // the first-close hint must not regress the chart to an empty market view.
  expect(screen.queryByText(/查看首根收盘价/)).not.toBeInTheDocument();
});

it("separates buy and sell comments within one merged decision on the same bar", async () => {
  const sameBar = { ...episode, executions: [
    execution("fill-1", candle.time), execution("fill-2", candle.time, "sell"),
  ] };
  const initial = createRecallDocument(sameBar);
  initial.decisions = [{ id: "fill-1", executionIds: ["fill-1", "fill-2"] }];
  const cursor = candle.knowledgeAt!;
  initial.working = {
    ...initial.working, phase: "holding", cursor, executionCursor: "fill-2", selectedDecisionId: "fill-1",
    notes: [createRecallStageNote({
      phase: "holding", scope: "decision", decisionId: "fill-1", source: "original", text: "买入判断",
      hasSeenFuture: false, knowledgeCutoff: { cursor: candle.time, executionCursor: "fill-1" },
    })],
  };
  const repository = repositoryFor(initial);
  renderRecall(sameBar, initial, repository);
  await settleLoad();
  await act(async () => chartHarness.onExecutionSelect?.("fill-2"));
  const sell = screen.getByRole("textbox", { name: "阶段笔记：为什么在这里卖出？" });
  expect(sell).toHaveValue("");
  fireEvent.change(sell, { target: { value: "卖出判断" } });
  await act(async () => chartHarness.onExecutionSelect?.("fill-1"));
  expect(screen.getByRole("textbox", { name: "阶段笔记：为什么在这里买入？" })).toHaveValue("买入判断");
  await waitFor(() => expect(repository.save.mock.calls.at(-1)?.[0].working.notes).toHaveLength(2), { timeout: 3000 });
  const saved = repository.save.mock.calls.at(-1)![0];
  validateRecallDocument(saved);
  expect(saved.working.notes?.map(note => [note.knowledgeCutoff.executionCursor, note.text])).toEqual([
    ["fill-1", "买入判断"], ["fill-2", "卖出判断"],
  ]);
});

it("ignores chart execution selection while editing a retained snapshot", async () => {
  const initial = withLatestSnapshotVisible(documentWithLaterHoldingSnapshot(episode));
  renderRecall(episode, initial, repositoryFor(initial));
  await settleLoad();

  await openAllSnapshotRecords();
  fireEvent.click(screen.getByRole("button", { name: "编辑决策 2快照" }));
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-2");

  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-ids", JSON.stringify(["fill-1", "fill-2"]));
  expect(chartHarness.onExecutionSelect).toBeTypeOf("function");
  await act(async () => chartHarness.onExecutionSelect?.("fill-1"));

  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
  expect(screen.getByRole("button", { name: "更新此快照" })).toBeInTheDocument();
});

it("leaves explicit full history when a chart execution is selected", async () => {
  const initial = createRecallDocument(episode);
  renderRecall(episode, initial, repositoryFor(initial));
  await settleLoad();

  await act(async () => selectPhase("pre-entry"));
  const beforeHistory = screen.getByTestId("review-chart").getAttribute("data-cursor");
    await openFullHistory();
  expect(screen.getByText(/完整历史查看中/)).toBeInTheDocument();

  expect(screen.queryByText(/事实尚未揭示/)).toBeNull();
  expect(screen.getByText("原回放停在买入前，历史图已显示全部成交")).toBeInTheDocument();
  expect(screen.getByLabelText("完整历史")).toBeInTheDocument();
  expect(screen.getByText("原回放停在买入前，历史图已显示全部成交")).toBeInTheDocument();

  await act(async () => chartHarness.onExecutionSelect?.("fill-1"));

  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-1");
  expect(screen.queryByText(/完整历史查看中/)).toBeNull();

  await act(async () => selectPhase("pre-entry"));
  expect(screen.getByTestId("review-chart").getAttribute("data-cursor")).toBe(beforeHistory);
  expect(screen.getByTestId("review-chart")).not.toHaveAttribute("data-execution-cursor");
});

it("persists the first full-history exposure once and keeps repeated views read-only", async () => {
  const initial = createRecallDocument(episode);
  const repository = repositoryFor(initial);
  renderRecall(episode, initial, repository);
  await settleLoad();

  await openFullHistory();
  await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1), { timeout: 3000 });
  const firstSaved = repository.save.mock.calls[0]![0] as RecallDocument;
  expect(firstSaved.working.hasSeenFuture).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "返回回放" }));
  await settleLoad();
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 350)); });
  expect(repository.save).toHaveBeenCalledTimes(1);

  await openFullHistory();
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 350)); });
  expect(repository.save).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("完整历史")).toBeInTheDocument();
});

it("marks future exposure when an early view opens a later holding snapshot", async () => {
  const episode = episodeWithExecutions("holding-exposure");
  const initial = documentWithLaterHoldingSnapshot(episode);
  const earlyCursor = new Date(Date.parse(episode.executions[0]!.executedAt) - 1).toISOString();
  initial.working = {
    ...initial.working,
    phase: "pre-entry",
    cursor: earlyCursor,
    executionCursor: NO_REVEALED_EXECUTIONS,
    hasSeenFuture: false,
  };
  const repository = repositoryFor(initial);
  renderRecall(episode, initial, repository);
  await settleLoad();
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-cursor", earlyCursor);
  expect(screen.getByTestId("review-chart")).not.toHaveAttribute("data-execution-cursor");
  expect(screen.queryByText(/已看过后续行情/)).toBeNull();
  await openFullHistory();
  await openAllSnapshotRecords();
  fireEvent.click(screen.getByRole("button", { name: "编辑决策 2快照" }));
  expect(screen.getByTestId("review-chart").getAttribute("data-execution-cursor")).toBe("fill-2");
  fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));
  fireEvent.click(document.querySelector(".recall-replay-cutoff button")!);
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-cursor", earlyCursor);
  expect(screen.getByTestId("review-chart")).not.toHaveAttribute("data-execution-cursor");
  chartHarness.nextDrawing = { ...drawing("exposed-text", "后来补充"), createdAtCursor: earlyCursor };
  fireEvent.click(screen.getByRole("button", { name: "add text" }));
  expect(JSON.parse(screen.getByTestId("review-chart").getAttribute("data-drawings")!)[0].recallHasSeenFuture).toBe(true);
});

it("keeps blind episode choices free of closed outcome labels", async () => {
  const base = createRecallDocument(episode);
  const initial = {
    ...base,
    working: {
      ...base.working,
      phase: "pre-entry" as const,
      cursor: new Date(Date.parse(episode.executions[0]!.executedAt) - 1).toISOString(),
      executionCursor: NO_REVEALED_EXECUTIONS,
      hasSeenFuture: false,
    },
  };
  renderRecall(episode, initial, repositoryFor(initial), [episode]);
  await settleLoad();

  expect(screen.getByRole("combobox", { name: "交易回合" })).not.toHaveTextContent("平仓");
});

it("starts next decision from the first fill after returning to pre-entry", async () => {
  const initial = createRecallDocument(episode);
  initial.working.phase = "pre-entry";
  initial.working.cursor = new Date(Date.parse(episode.executions[0]!.executedAt) - 1).toISOString();
  initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
  renderRecall(episode, initial, repositoryFor(initial));
  await settleLoad();

  fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
  await settleLoad();
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-1");
  fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
  await settleLoad();
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-2");

  selectPhase("pre-entry");
  await settleLoad();
  expect(screen.getByTestId("review-chart")).not.toHaveAttribute("data-execution-cursor");
  fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
  await settleLoad();
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-1");
});

it("does not restore a date-only execution from an old session-close draft", async () => {
  const source = episodeWithExecutions("date-only-restore", 1);
  const dateOnlyExecution = {
    ...source.executions[0]!,
    id: "date-only-fill",
    executedAt: candle.knowledgeAt!,
    source: {
      ...source.executions[0]!.source,
      platform: "china-merchants",
      timePrecision: "date-only" as const,
      sourceTimestampText: "20260120",
      sourceTimezone: "Asia/Shanghai",
    },
  };
  const dateOnlyEpisode: TradeEpisode = {
    ...source,
    executions: [dateOnlyExecution],
    startedAt: candle.time,
    endedAt: secondCandle.time,
  };
  const base = createRecallDocument(dateOnlyEpisode);
  const initial: RecallDocument = {
    ...base,
    working: {
      ...base.working,
      phase: "holding",
      cursor: candle.knowledgeAt!,
      executionCursor: dateOnlyExecution.id,
      editingContext: {
        mode: "global",
        decisionId: "global",
        drawings: [],
        timeframe: "1D",
        cursor: candle.knowledgeAt!,
        executionCursor: dateOnlyExecution.id,
        revealedCandleCursor: candle.knowledgeAt!,
      },
    },
  };
  renderRecall(dateOnlyEpisode, initial, repositoryFor(initial));
  await settleLoad();

  expect(screen.getByTestId("review-chart")).not.toHaveAttribute("data-execution-cursor");
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-candle-count", "1");
});

it("keeps same-candle decisions in stable execution order", async () => {
  const sameCandleEpisode = episodeWithExecutions("same-candle");
  sameCandleEpisode.executions = [
    execution("same-fill-1", candle.time),
    { ...execution("same-fill-2", candle.time), side: "sell" },
  ];
  const base = createRecallDocument(sameCandleEpisode);
  const initial = {
    ...base,
    working: {
      ...base.working,
      phase: "pre-entry" as const,
      cursor: new Date(Date.parse(candle.time) - 1).toISOString(),
      executionCursor: NO_REVEALED_EXECUTIONS,
    },
  };
  renderRecall(sameCandleEpisode, initial, repositoryFor(initial));
  await settleLoad();

  fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "same-fill-1");
  fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "same-fill-2");
});

it("keeps future provenance after direct decision navigation and returning early", async () => {
  const initial = createRecallDocument(episode);
  renderRecall(episode, initial, repositoryFor(initial));
  await settleLoad();

  if (!document.querySelector(".recall-decision-wrap")) {
    fireEvent.click(screen.getByRole("button", { name: "展开交易列表" }));
  }
  revealSecondDecision();
  fireEvent.click(decisionButton(2));
  expect(screen.getByTestId("review-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
  selectPhase("pre-entry");
  await settleLoad();

  expect(screen.getAllByText(/已看过后续行情/).length).toBeGreaterThan(0);
  expect(screen.getByRole("combobox", { name: "交易回合" })).not.toHaveTextContent("平仓");
});

it("requires explicit reassignment of orphan phase evidence before resolving import changes", async () => {
  const previous = episodeWithExecutions("orphan-phase");
  const current = episodeWithExecutions("orphan-phase", 1);
  const initial = createRecallDocument(previous);
  const oldOwner = initial.decisions[1].id;
  initial.working.phaseContexts = { holding: {
    mode: "decision", decisionId: oldOwner, timeframe: "1D", cursor: secondCandle.knowledgeAt!, executionCursor: "fill-2",
    drawings: [{ ...drawing("orphan-note", "保留我的判断"), recallOwnerId: oldOwner }],
  } };
  const repository = repositoryFor(initial);
  renderRecall(current, initial, repository);
  await settleLoad();
    await selectPostReview();
  fireEvent.click(screen.getByRole("button", {name: "成交变更待核对"}));
  const confirm = screen.getByRole("button", { name: "确认已处理行情变更" });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: "重新关联持仓过程草稿" }), { target: { value: "global" } });
  expect((confirm as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(confirm);
  expect(screen.queryByText("导入行情已有变更")).toBeNull();
  await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2000 });
  const saved = repository.save.mock.calls.at(-1)![0];
  expect(saved.working.phaseContexts?.holding).toMatchObject({ mode: "global", decisionId: "global", drawings: [{ id: "orphan-note", text: "保留我的判断", recallOwnerId: "global" }] });
});
