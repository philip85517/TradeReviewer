import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRecallPlanRevision, freezeRecallPlanDraft, upsertRecallPlanDraft } from "../../lib/recall/plans";
import { emptyRecallPlanInput } from "./recall-plan-sidebar";
import * as retainedModule from "../../lib/recall/retained-bundles";
import { confirmRecallRetainedState, freezeRecallSnapshotBundle } from "../../lib/recall/retained-bundles";
import { createRecallDocument, validateRecallDocument } from "../../lib/recall/document";
import * as documentModule from "../../lib/recall/document";
import { RecallRepositoryError } from "../../lib/recall/repository";
import { calculateRecallActualMetrics } from "../../lib/recall/actual-metrics";
import * as metricsModule from "../../lib/recall/actual-metrics";
import * as summaryModule from "./use-evidence-summary";
import type { RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import { createScopedRecallEvidencePublication } from "../../lib/recall/evidence-publication";
import { retainRecallActualMetrics } from "../../lib/recall/metric-retention";
import { upsertRecallManualEvaluationDraft } from "../../lib/recall/manual-evaluations";
import { applyRecallSizing } from "../../lib/recall/sizing";
import type { RecallDocument, RecallSnapshot, RecallWorkingContext } from "../../lib/recall/types";
import type { Candle } from "../../lib/market/types";
import type { TradeEpisode } from "../../lib/trades/types";
import type { NormalizedDrawing } from "../../lib/chart/drawings";
import type { ReplayChartRevealRequest } from "../chart/replay-chart";
import { NO_REVEALED_EXECUTIONS } from "../../lib/replay/recall-replay";
import * as replayModule from "../../lib/replay/recall-replay";
import {
  RecallWorkspace,
  reconcileRecallSaveResponse,
  type RecallRepository,
} from "./recall-workspace";
import type { RecallLeaveGuard } from "./recall-workspace-types";

type ReplayViewProps = { executions?: TradeEpisode["executions"]; viewportKey?: string; timeframe?: string; revealRequest?: ReplayChartRevealRequest };

const replayChartHarness = vi.hoisted(() => {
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
    deferReady: false,
    pendingReady: null as (() => void) | null,
    lastProps: null as ReplayViewProps & { averageCost?: number; settings?: { showAverageCost?: boolean }; onPlanPriceChange?: (id: string, price: string) => void; onPlanPriceSelect?: (id: string) => void; planLinesEditable?: boolean } | null,
    handle: {
      captureGlobal: vi.fn(),
      capture: vi.fn().mockResolvedValue({ imageDataUrl: "data:image/png;base64,AA==", viewport }),
      flush: vi.fn().mockResolvedValue(undefined),
      getViewport: vi.fn(() => viewport),
      restoreViewport: vi.fn(),
      restoreWorkingViewport: undefined as ReturnType<typeof vi.fn> | undefined,
      fitAll: vi.fn(),
    },
  };
});

vi.mock("../chart/replay-chart", () => ({
  ReplayChart: ({
    onCommand,
    onReady,
    timeframe,
    viewportKey,
    revealRequest,
    cursor,
    candles,
    executions,
    averageCost,
    settings,
    onPlanPriceChange,
    onPlanPriceSelect,
    planLinesEditable,
  }: ReplayViewProps & {
    onCommand: (command: unknown) => void;
    onReady?: (handle: typeof replayChartHarness.handle | null) => void;
    cursor?: string;
    candles?: Array<{ time: string; open: number; high: number; low: number; close: number }>;
    averageCost?: number;
    settings?: { showAverageCost?: boolean };
    onPlanPriceChange?: (id: string, price: string) => void;
    onPlanPriceSelect?: (id: string) => void;
    planLinesEditable?: boolean;
  }) => {
    const replayDrawing = {
      version: 2,
      id: "drawing-1",
      episodeId: "episode-1",
      name: "测试线",
      tool: "horizontal-line",
      anchors: [{ time: "2025-01-02T10:00:00.000Z", price: 10 }],
      style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
      zIndex: 0,
      hidden: false,
      locked: false,
      visibleOn: "all",
      stage: "during-replay",
      createdAtCursor: "2025-01-02T10:00:00.000Z",
    };
    useEffect(() => {
      if (replayChartHarness.deferReady) {
        replayChartHarness.pendingReady = () => onReady?.(replayChartHarness.handle);
        return () => {
          replayChartHarness.pendingReady = null;
          onReady?.(null);
        };
      }
      onReady?.(replayChartHarness.handle);
      return () => onReady?.(null);
    }, [onReady]);
    replayChartHarness.lastProps = { timeframe, viewportKey, revealRequest, executions, averageCost, settings, onPlanPriceChange, onPlanPriceSelect, planLinesEditable };
    return <>
      <div className="drawing-canvas" data-testid="mock-replay-chart" data-cursor={cursor} data-execution-cursor={executions?.at(-1)?.id} data-revealed-candles={candles?.map((candle) => candle.time).join(",")} data-ohlc={JSON.stringify(candles?.map(({ open, high, low, close }) => ({ open, high, low, close })))} onPointerDown={() => onCommand({ type: "add", drawing: replayDrawing })} />
      <button type="button" onClick={() => onCommand({ type: "add", drawing: replayDrawing })}>add drawing</button>
      <button type="button" onClick={() => onCommand({ type: "add", drawing: {...replayDrawing, id: "text-1", tool: "text", text: "新 Text"} })}>add Text</button>
    </>;
  },
}));

const drawing = {
  version: 2 as const,
  id: "drawing-1",
  episodeId: "episode-1",
  name: "测试线",
  tool: "horizontal-line" as const,
  anchors: [{ time: "2025-01-02T10:00:00.000Z", price: 10 }],
  style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
  zIndex: 0,
  hidden: false,
  locked: false,
  visibleOn: "all" as const,
  stage: "during-replay" as const,
  createdAtCursor: "2025-01-02T10:00:00.000Z",
};

const candle: Candle = {
  time: "2025-01-02T10:00:00.000Z",
  knowledgeAt: "2025-01-02T10:15:00.000Z",
  open: 10,
  high: 11,
  low: 9,
  close: 10.5,
  volume: 100,
};

const episode: TradeEpisode = {
  id: "episode-1",
  accountId: "account-1",
  accountLabel: "Test account",
  instrument: {
    id: "US:TEST",
    symbol: "TEST",
    name: "Test",
    market: "US",
    currency: "USD",
  },
  direction: "long",
  status: "closed",
  startedAt: "2025-01-02T10:00:00.000Z",
  endedAt: "2025-01-02T10:20:00.000Z",
  openingQuantity: "1",
  remainingQuantity: "0",
  executions: [{
    id: "fill-1",
    source: { platform: "test", row: 1 },
    accountId: "account-1",
    accountLabel: "Test account",
    instrument: {
      id: "US:TEST",
      symbol: "TEST",
      name: "Test",
      market: "US",
      currency: "USD",
    },
    side: "buy",
    executedAt: "2025-01-02T10:00:00.000Z",
    quantity: "1",
    price: "10",
    fee: "0",
  }],
};

const availability = {
  "15m": { enabled: true },
  "1h": { enabled: false, reason: "no hourly" },
  "4h": { enabled: false, reason: "no hourly" },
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

const replayCandles = [
  candle,
  { ...candle, time: "2025-01-02T10:15:00.000Z", knowledgeAt: "2025-01-02T10:30:00.000Z" },
  { ...candle, time: "2025-01-02T10:30:00.000Z", knowledgeAt: "2025-01-02T10:45:00.000Z" },
];
const incompleteWeeklyCandle = {
  ...candle,
  time: "2025-01-01T00:00:00.000Z",
  knowledgeAt: "2025-01-10T00:00:00.000Z",
};
const replayEpisode: TradeEpisode = {
  ...episode,
  executions: [
    episode.executions[0],
    { ...episode.executions[0], id: "fill-2", executedAt: "2025-01-02T10:16:00.000Z", side: "buy" },
    { ...episode.executions[0], id: "fill-3", executedAt: "2025-01-02T10:31:00.000Z", side: "sell" },
  ],
};

const dateOnlyPreEntryEpisode: TradeEpisode = {
  ...episode,
  id: "date-only-pre-entry-episode",
  executions: [
    {
      ...episode.executions[0],
      id: "date-entry",
      executedAt: "2025-01-02T08:00:00.000Z",
      source: { ...episode.executions[0].source, timePrecision: "date-only" },
    },
    {
      ...episode.executions[0],
      id: "date-exit",
      executedAt: "2025-01-02T07:00:00.000Z",
      side: "sell",
      source: { ...episode.executions[0].source, timePrecision: "date-only" },
    },
  ],
};

const completionEpisode: TradeEpisode = {
  ...episode,
  id: "completion-episode",
  status: "closed",
  startedAt: "2025-01-02T10:00:00.000Z",
  endedAt: "2025-01-02T10:31:00.000Z",
  openingQuantity: "10",
  remainingQuantity: "0",
  executions: [
    { ...episode.executions[0], id: "completion-entry", executedAt: "2025-01-02T10:00:00.000Z", quantity: "10", price: "10", fee: "1" },
    { ...episode.executions[0], id: "completion-partial", executedAt: "2025-01-02T10:16:00.000Z", side: "sell", quantity: "6", price: "14", fee: "1" },
    { ...episode.executions[0], id: "completion-close", executedAt: "2025-01-02T10:31:00.000Z", side: "sell", quantity: "4", price: "12", fee: "1" },
  ],
};

function renderRecall(
  nextEpisode: TradeEpisode,
  initial: RecallDocument,
  repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi.fn().mockResolvedValue({ ...initial, revision: initial.revision + 1 }),
    fetch: vi.fn(),
  },
  onLeaveGuardChange?: (guard: RecallLeaveGuard | null) => void,
  candlesByTimeframe = { "15m": replayCandles, "1D": replayCandles, "1W": replayCandles },
  initialDrawings: NormalizedDrawing[] = [],
  evidencePublication?: RecallEvidencePublication,
  evidenceClient?: Pick<import("../../lib/storage/sqlite-http-client").SqliteHttpClient, "getRecallEvidence" | "retryRecallEvidence">,
  returnAction?: ReactNode,
) {
  const view = (currentEpisode: TradeEpisode, currentPublication?: RecallEvidencePublication, candles = candlesByTimeframe) => (
    <RecallWorkspace
      episode={currentEpisode}
      evidencePublication={currentPublication}
      evidenceClient={evidenceClient}
      episodes={[currentEpisode]}
      instrument={currentEpisode.instrument}
      instruments={[{ ...currentEpisode.instrument, market: "US" }]}
      timeframeAvailability={availability}
      importedTimelineCandles={replayCandles}
      candlesByTimeframe={candles}
      settings={settings}
      initialDrawings={initialDrawings}
      repository={repository}
      onEpisodeChange={vi.fn()}
      onInstrumentChange={vi.fn()}
      onSettingsChange={vi.fn()}
      onLeaveGuardChange={onLeaveGuardChange}
      returnAction={returnAction}
    />
  );
  const rendered = render(view(nextEpisode, evidencePublication));
  return {
    ...rendered,
    rerenderEpisode: (episode: TradeEpisode, publication?: RecallEvidencePublication) => rendered.rerender(view(episode, publication)),
    refreshCandles: () => rendered.rerender(view(nextEpisode, evidencePublication, { ...candlesByTimeframe, "1D": [...candlesByTimeframe["1D"]] })),
  };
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
  const trigger = screen.getByRole("button", { name: "完成本次复盘…" });
  fireEvent.click(trigger);
  return screen.getByRole("button", { name: "保存并完成回合复盘" });
}

async function completeFromMore() {
  fireEvent.click(await openCompletionConfirmation());
}

/** Full history is a deliberately confirmed reveal in the B flow. */
async function openFullHistory() {
  await openMoreRecords();
  fireEvent.click(screen.getByRole("button", { name: "查看完整历史" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "查看完整历史" }));
}

async function openReplayTools() {
  const toggle = await screen.findByRole("button", { name: "复盘工具" });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
}

async function openTradeList() {
  const rail = await screen.findByRole("button", { name: "展开交易列表" });
  fireEvent.click(rail);
  await waitFor(() => expect(rail).toHaveAttribute("aria-expanded", "true"));
  expect(await screen.findByRole("complementary", { name: "本回合交易" })).toBeInTheDocument();
}

async function openPlanRecords() {
  let toggle = screen.queryByRole("button", { name: "写复盘" });
  if (!toggle) {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    toggle = screen.getByRole("button", { name: "写复盘" });
  }
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
}

function phaseControl() {
  const control = screen.getByRole("combobox", { name: "复盘阶段" });
  if (!(control instanceof HTMLSelectElement)) throw new Error("复盘阶段控件不是 select");
  return control;
}

async function openPlanSecondaryDetails() {
  await openPlanRecords();
  const sidebar = screen.getByRole("complementary", { name: "阶段计划" });
  const summary = sidebar.querySelector(".recall-plan-secondary-content details > summary");
  const details = summary?.closest("details");
  if (!(details instanceof HTMLDetailsElement) || !summary) throw new Error("Plan secondary disclosure is missing");
  if (!details.open) act(() => fireEvent.click(summary));
  expect(details.open).toBe(true);
}

async function openAllSnapshotRecords() {
  await openMoreRecords();
  const summary = screen.getByText(/全部记录与快照/);
  const details = summary.closest("details");
  if (!(details instanceof HTMLDetailsElement)) throw new Error("Snapshot disclosure is missing");
  if (!details.open) fireEvent.click(summary);
  expect(details.open).toBe(true);
}

async function openStoryboard() {
  await openMoreRecords();
  const details = document.querySelector('details[aria-label="三阶段代表图"]');
  if (!(details instanceof HTMLDetailsElement)) throw new Error("Storyboard disclosure is missing");
  if (!details.open) {
    const summary = details.querySelector("summary");
    expect(summary).not.toBeNull();
    fireEvent.click(summary!);
  }
  expect(details.open).toBe(true);
}

function retainedSnapshot(nextEpisode: TradeEpisode, decisionId = nextEpisode.executions[0].id): RecallSnapshot {
  return {
    id: "snapshot-1",
    decisionId,
    timeframe: "1D",
    cursor: replayCandles[0].knowledgeAt ?? replayCandles[0].time,
    executionCursor: nextEpisode.executions[0].id,
    candles: [replayCandles[0]],
    drawings: [],
    viewport: replayChartHarness.viewport,
    imageDataUrl: "data:image/png;base64,AA==",
    createdAt: "2025-01-02T10:01:00.000Z",
    updatedAt: "2025-01-02T10:01:00.000Z",
  };
}

describe("replay navigation keeps record panels explicit", () => {
  function preEntryDocument() {
    const initial = createRecallDocument(replayEpisode, "2025-01-01T23:59:59.999Z");
    initial.working.phase = "pre-entry";
    initial.working.cursor = "2025-01-01T23:59:59.999Z";
    initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
    return initial;
  }

  it("does not open or close the plan panel when a bar reveals a fill", async () => {
    renderRecall(replayEpisode, preEntryDocument());
    await screen.findByTestId("mock-replay-chart");

    const plan = screen.getByRole("button", { name: "写复盘" });
    expect(plan).toHaveAttribute("aria-expanded", "false");
    const more = screen.getByRole("button", { name: "更多" });
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(plan).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-1"));
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(plan).toHaveAttribute("aria-expanded", "false");
  });

  it("does not open or close the plan panel when navigating to a decision", async () => {
    renderRecall(replayEpisode, preEntryDocument());
    await screen.findByTestId("mock-replay-chart");

    const plan = screen.getByRole("button", { name: "写复盘" });
    expect(plan).toHaveAttribute("aria-expanded", "false");
    const more = screen.getByRole("button", { name: "更多" });
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-1"));
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(plan).toHaveAttribute("aria-expanded", "false");
  });

  it("pauses at the first newly revealed fill and keeps later bars hidden", async () => {
    renderRecall(replayEpisode, preEntryDocument());
    await screen.findByTestId("mock-replay-chart");
    vi.useFakeTimers();

    const play = screen.getByRole("button", { name: "播放" });
    fireEvent.click(play);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-1");
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-revealed-candles", replayCandles[0].time);
    expect(play).toHaveAttribute("aria-pressed", "false");

    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-1");
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-revealed-candles", replayCandles[0].time);
  });
});

beforeEach(() => {
  replayChartHarness.deferReady = false;
  replayChartHarness.pendingReady = null;
  replayChartHarness.lastProps = null;
  replayChartHarness.handle.capture.mockReset();
  replayChartHarness.handle.captureGlobal.mockReset().mockImplementation(() => replayChartHarness.handle.capture());
  replayChartHarness.handle.capture.mockResolvedValue({
    imageDataUrl: "data:image/png;base64,AA==",
    viewport: replayChartHarness.viewport,
  });
  replayChartHarness.handle.getViewport.mockClear();
  replayChartHarness.handle.getViewport.mockReturnValue(replayChartHarness.viewport);
  replayChartHarness.handle.restoreViewport.mockClear();
  replayChartHarness.handle.restoreWorkingViewport = undefined;
  replayChartHarness.handle.fitAll.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("RecallWorkspace autosave reconciliation", () => {
  it("reserves completion synchronously so repeated clicks create one formal save", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.snapshots = replayEpisode.executions.map((execution, index) => ({
      ...retainedSnapshot(replayEpisode, execution.id),
      id: `completion-dedupe-${index}`,
      executionCursor: execution.id,
    }));
    let submitted: RecallDocument | undefined;
    let resolveSave!: (document: RecallDocument) => void;
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation((document: RecallDocument) => {
        submitted = document;
        return new Promise<RecallDocument>(resolve => { resolveSave = resolve; });
      }),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository);
    await screen.findByTestId("mock-replay-chart");
    const completeButton = await openCompletionConfirmation();
    fireEvent.click(completeButton);
    await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));
    expect(screen.getByText("正在保存复盘…", { exact: true })).toBeInTheDocument();
    await act(async () => {
      resolveSave({ ...submitted!, revision: submitted!.revision + 1 });
      await Promise.resolve();
    });
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  it("keeps the blind cursor when isolated capture fails or the user declines clipping", async () => {
    const initial = createRecallDocument(replayEpisode);
    initial.snapshots = replayEpisode.executions.map((execution, index) => ({
      ...retainedSnapshot(replayEpisode, execution.id),
      id: `isolated-${index}`,
      executionCursor: execution.id,
    }));
    const save = vi.fn();
    renderRecall(replayEpisode, initial, { load: vi.fn().mockResolvedValue(initial), save, fetch: vi.fn() });
    const chart = await screen.findByTestId("mock-replay-chart");
    const visible = chart.dataset.revealedCandles;
    replayChartHarness.handle.captureGlobal.mockRejectedValueOnce(new Error("独立截图失败"))
      .mockResolvedValueOnce({ imageDataUrl: "data:image/png;base64,AA==", viewport: replayChartHarness.viewport, warnings: ["文字超出边界"] });
    const button = await openCompletionConfirmation();
    fireEvent.click(button);
    await screen.findByText("独立截图失败");
    expect(chart.dataset.revealedCandles).toBe(visible);
    fireEvent.click(await openCompletionConfirmation());
    await screen.findByRole("button", { name: "仍然留存" });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await screen.findByText(/已取消完成/);
    expect(screen.getByTestId("mock-replay-chart").dataset.revealedCandles).toBe(visible);
    expect(save).not.toHaveBeenCalled();
  });

  it("releases the round reservation after failure and allows an explicit retry", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.snapshots = replayEpisode.executions.map((execution, index) => ({
      ...retainedSnapshot(replayEpisode, execution.id),
      id: `completion-retry-${index}`,
      executionCursor: execution.id,
    }));
    let formalAttempts = 0;
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async (document: RecallDocument, options?: { finalize?: boolean }) => {
        if (options?.finalize) {
          formalAttempts += 1;
          if (formalAttempts === 1) throw new Error("temporary completion failure");
        }
        return { ...document, revision: document.revision + 1 };
      }),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository);
    await screen.findByTestId("mock-replay-chart");
    const completeButton = await openCompletionConfirmation();
    fireEvent.click(completeButton);
    const retry = await screen.findByRole("button", { name: "重试保存原版本" });
    expect(repository.load).toHaveBeenCalledTimes(2);
    expect(formalAttempts).toBe(1);
    expect(formalAttempts).toBe(1);
    fireEvent.click(retry);
    await waitFor(() => expect(formalAttempts).toBe(2));
    expect(vi.mocked(repository.save).mock.calls[1]).toEqual(vi.mocked(repository.save).mock.calls[0]);
    expect(screen.queryByText("重试保存原版本")).not.toBeInTheDocument();
  });

  it("requires an explicit reveal before previewing exports during blind replay", async () => {
    const initial = createRecallDocument(replayEpisode);
    const save = vi.fn(async (draft: RecallDocument) => ({ ...draft, revision: draft.revision + 1 }));
    renderRecall(replayEpisode, initial, { load: vi.fn().mockResolvedValue(initial), save, fetch: vi.fn() });
    const chart = await screen.findByTestId("mock-replay-chart");
    const cursor = chart.getAttribute("data-cursor");
    await openMoreRecords();
    await openReplayTools();
    const trigger = screen.getByRole("button", { name: "导出" });
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog", { name: "导出复盘" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "继续导出" }));
    expect(await screen.findByRole("dialog", { name: "导出复盘" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭导出" }));
    expect(screen.getByRole("button", { name: "复盘工具" })).toHaveFocus();
    await waitFor(() => expect(save.mock.calls.at(-1)?.[0].working.hasSeenFuture).toBe(true));
    expect(chart.getAttribute("data-cursor")).toBe(cursor);
  });

  it("guides missing snapshot recovery without advancing or naming unrevealed decisions", async () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1440);
    const initial = createRecallDocument(replayEpisode);
    initial.snapshots = [retainedSnapshot(replayEpisode)];
    renderRecall(replayEpisode, initial);
    await openTradeList();
    const entries = await screen.findByRole("complementary", { name: "本回合交易" });
    const chart = screen.getByTestId("mock-replay-chart");
    const cursor = chart.getAttribute("data-cursor");
    await completeFromMore();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/下一笔决策.*留存当前快照/);
    expect(alert).not.toHaveTextContent(/本回合记录|第[23]笔|卖/);
    expect(chart).toHaveAttribute("data-cursor", cursor);
    expect(chart).toHaveAttribute("data-execution-cursor", "fill-1");
    expect(replayChartHarness.handle.capture).not.toHaveBeenCalled();
    expect(entries).toHaveTextContent("待记录");

    fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
    expect(chart).toHaveAttribute("data-execution-cursor", "fill-2");
    expect(alert).toHaveTextContent(/本回合记录.*第2笔决策.*留存当前快照/);
    expect(alert).toHaveTextContent(/下一笔决策.*留存当前快照/);
    expect(alert).not.toHaveTextContent(/第3笔|卖/);
  });

  it("points to the collapsed trade list only for revealed missing snapshots", async () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
    const initial = createRecallDocument(replayEpisode);
    initial.working = { ...initial.working, executionCursor: "fill-3", cursor: replayCandles[2].knowledgeAt! };
    initial.snapshots = [retainedSnapshot(replayEpisode)];
    renderRecall(replayEpisode, initial);
    await screen.findByRole("button", { name: "展开交易列表" });
    await openMoreRecords();
    await completeFromMore();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/展开交易列表.*本回合记录.*第2笔决策.*第3笔决策.*留存当前快照/);
    expect(alert).not.toHaveTextContent(/第1笔决策|下一笔决策/);
    fireEvent.click(screen.getByRole("button", { name: "展开交易列表" }));
    expect(alert).not.toHaveTextContent("展开交易列表");
    expect(screen.getByRole("complementary", { name: "本回合交易" })).toHaveTextContent("待记录");
    expect(screen.getAllByText("待留存快照", { exact: true })).toHaveLength(2);
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-3");
  });

  it("keeps compact desktop missing snapshot guidance within the revealed boundary", async () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1080);
    const initial = createRecallDocument(replayEpisode);
    initial.snapshots = [retainedSnapshot(replayEpisode)];
    renderRecall(replayEpisode, initial);
    await openTradeList();
    await screen.findByRole("button", { name: "更多" });
    await openMoreRecords();
    await completeFromMore();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/下一笔决策.*留存当前快照/);
    expect(alert).not.toHaveTextContent(/第2笔决策|第3笔决策/);
    expect(screen.getByText("已显示 1 笔", { exact: true })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
    expect(alert).toHaveTextContent(/第2笔决策/);
    expect(alert).not.toHaveTextContent(/第3笔决策/);
    expect(screen.getByText("已显示 2 笔", { exact: true })).toBeInTheDocument();

    await openFullHistory();
    expect(screen.getByText("已显示 3 笔", { exact: true })).toBeInTheDocument();
  });

  it("keeps the replay bar compact while preserving record actions behind More", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    renderRecall(replayEpisode, initial);

    const replayBar = await waitFor(() => {
      const element = document.querySelector(".recall-replay-bar");
      expect(element).not.toBeNull();
      return element!;
    });
    const positionStrip = replayBar.querySelector(".recall-position-details");
    expect(positionStrip).not.toBeNull();
    expect(positionStrip).toHaveTextContent("持仓");
    expect(replayBar.querySelector(".recall-controls")).not.toBeNull();
    const more = replayBar.querySelector(":scope > .recall-replay-more") as HTMLDivElement | null;
    expect(more).not.toBeNull();
    expect(more).toHaveAttribute("data-open", "false");
    const moreBody = more?.querySelector(":scope > .recall-replay-more__body");
    expect(moreBody).not.toBeNull();
    expect(moreBody).toHaveAttribute("hidden");
    const moreButton = screen.getByRole("button", { name: "更多" });
    expect(moreButton).toHaveAttribute("aria-controls", moreBody?.getAttribute("id") ?? "");

    fireEvent.click(moreButton);
    expect(more).toHaveAttribute("data-open", "true");
    expect(moreButton).toHaveAttribute("aria-expanded", "true");
    expect(moreBody).not.toHaveAttribute("hidden");
    expect(screen.getByRole("button", { name: "查看完整历史" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "完成本次复盘…" })).toBeInTheDocument();
    expect(replayBar.querySelector(".recall-replay-more__panel[aria-label=\"三阶段代表图\"]")).not.toBeNull();
    expect(replayBar.querySelector(".recall-replay-more__panel[aria-label=\"阶段快照\"]")).not.toBeNull();

    fireEvent.click(moreButton);
    expect(more).toHaveAttribute("data-open", "false");
    expect(moreButton).toHaveAttribute("aria-expanded", "false");
    expect(moreBody).toHaveAttribute("hidden");
  });

  it("labels a saved intrabar view with the last frozen close, not the pending bar cursor", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const snapshot = retainedSnapshot(replayEpisode);
    snapshot.candles = [{ ...candle, time: "2024-12-31T00:00:00.000Z", knowledgeAt: "2024-12-31T21:00:00.000Z" }];
    initial.snapshots = [snapshot];
    initial.working.cursor = snapshot.cursor;
    renderRecall(replayEpisode, initial);

    await screen.findByTestId("mock-replay-chart");
    fireEvent.click(screen.getByRole("button", { name: "已存 1 张快照" }));
    const open = screen.getByRole("button", { name: /查看第 1 张快照并编辑/ });
    expect(open).toHaveTextContent("最后可见 K 线 美东 2024-12-31 16:00:00");
    expect(open).toHaveAccessibleDescription(/最后可见 K 线 美东 2024-12-31 16:00:00 回放游标 .+/);
  });

  it("shows retained and record totals in the collapsed footer without renaming actions", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.snapshots = [retainedSnapshot(replayEpisode)];
    initial.working.cursor = replayCandles[0].knowledgeAt!;
    renderRecall(replayEpisode, initial);

    await screen.findByTestId("mock-replay-chart");
    const retainButton = screen.getByRole("button", { name: "保存快照" });
    const moreButton = screen.getByRole("button", { name: "更多" });

    // B keeps the save action scoped to the currently selected decision; the
    // aggregate retained total is exposed by the saved-snapshots control and
    // the More disclosure's accessible summary.
    expect(screen.getByRole("button", { name: "已存 1 张快照" })).toBeInTheDocument();
    expect(retainButton).toHaveAttribute("title", expect.stringContaining("已留存"));
    expect(moreButton).not.toHaveTextContent("共 1 份");
    expect(moreButton).toHaveAttribute("aria-label", "更多");
    expect(moreButton).toHaveAttribute("title", expect.stringContaining("共 1 份已留存快照"));
    expect(screen.getByText("共 1 份已留存快照", { exact: true })).toHaveClass("sr-only");
  });

  it("keeps the holding quantity in the closed replay summary slot", async () => {
    const quantityEpisode: TradeEpisode = {
      ...replayEpisode,
      openingQuantity: "1000",
      remainingQuantity: "1000",
      executions: replayEpisode.executions.map((execution) => ({ ...execution, quantity: "1000" })),
    };
    const initial = createRecallDocument(quantityEpisode, "2025-01-02T10:00:00.000Z");
    renderRecall(quantityEpisode, initial);

    const summary = await waitFor(() => screen.getByLabelText("完整持仓摘要"));
    expect(summary).toHaveTextContent("持仓 1000");
  });

  it.each([
    ["买入", { direction: "long" }],
    ["卖出", { direction: "short" }],
    ["入场", { direction: "short", directionKnown: false }],
    ["入场", { direction: "short", accuracy: { pnl: "unavailable", reasons: ["ambiguous-opening"] } }],
  ] satisfies [string, Partial<TradeEpisode>][])("uses %s for the episode's entry labels independently of plan direction", async (verb, direction) => {
    const current: TradeEpisode = {
      ...episode,
      ...direction,
      executions: [{ ...episode.executions[0], side: direction.direction === "long" ? "buy" : "sell" }],
    };
    const initial = createRecallDocument(current, current.startedAt);
    initial.working.phase = "pre-entry";
    initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
    renderRecall(current, initial);
    await screen.findByTestId("mock-replay-chart");
    const phase = phaseControl();
    expect(phase).toHaveValue("pre-entry");
    expect(phase.selectedOptions[0]).toHaveTextContent("入场前判断");
    await openPlanRecords();
    fireEvent.change(screen.getByLabelText("计划方向"), { target: { value: "long" } });
    expect(screen.getByRole("heading", { name: "复盘记录" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "入场前判断" })).toBeInTheDocument();
    expect(phase).toHaveValue("pre-entry");
  });

  it("keeps the pre-entry expected R and risk values in the closed replay summary slot", async () => {
    let initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "pre-entry";
    initial = upsertRecallPlanDraft(initial, {
      id: "summary-plan-draft",
      planId: "summary-plan",
      decisionId: initial.decisions[0].id,
      kind: "initial",
      input: {
        ...emptyRecallPlanInput("CNY"),
        sizing: undefined,
        direction: "long",
        entry: "56",
        initialStop: "52",
        targets: [{ id: "target-1", price: "68", quantity: null, ratio: null }],
        sizeInputValue: "1000",
        resolvedQuantity: "1000",
      },
      recordedPhase: "pre-entry",
      recordedAt: "2025-01-02T09:00:00.000Z",
      source: "retrospective",
      knowledgeCutoff: { cursor: "2025-01-02T09:00:00.000Z", executionCursor: NO_REVEALED_EXECUTIONS },
      hasSeenFuture: false,
    });
    renderRecall(replayEpisode, initial);

    await openPlanRecords();
    const sidebar = screen.getByRole("complementary", { name: "阶段计划" });
    expect(sidebar).toHaveTextContent("4000 CNY");
    expect(sidebar).toHaveTextContent("3R");
  });

  it("keeps derived-number keyboard focus inside the plan sidebar", async () => {
    let initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "pre-entry";
    initial = upsertRecallPlanDraft(initial, {
      id: "keyboard-plan-draft",
      planId: "keyboard-plan",
      decisionId: initial.decisions[0].id,
      kind: "initial",
      input: {
        ...emptyRecallPlanInput("CNY"),
        sizing: undefined,
        direction: "long",
        entry: "56",
        initialStop: "51.6",
        targets: [{ id: "target-1", price: "76.6", quantity: null, ratio: null }],
        sizeInputValue: "4200",
        resolvedQuantity: "4200",
      },
      recordedPhase: "pre-entry",
      recordedAt: "2025-01-02T09:00:00.000Z",
      source: "retrospective",
      knowledgeCutoff: { cursor: "2025-01-02T09:00:00.000Z", executionCursor: NO_REVEALED_EXECUTIONS },
      hasSeenFuture: false,
    });
    renderRecall(replayEpisode, initial);
    await openPlanRecords();

    const chart = await waitFor(() => screen.getByTestId("mock-replay-chart"));
    const cursor = chart.getAttribute("data-cursor");
    const toggle = await waitFor(() => screen.getAllByRole("button", { name: "查看完整数值 4.6818181818181818182" }).find(button => button.textContent?.includes("R"))!);
    fireEvent.keyDown(toggle, { key: " ", code: "Space" });
    fireEvent.keyDown(toggle, { key: "ArrowRight", code: "ArrowRight" });
    fireEvent.keyDown(toggle, { key: "j", code: "KeyJ" });
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", cursor);
    fireEvent.click(toggle);
    expect(toggle).toHaveTextContent("4.6818181818181818182R");
  });

  it("exposes an awaitable leave guard that blocks navigation when saving fails", async () => {
    const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockRejectedValue(new Error("network unavailable")),
      fetch: vi.fn(),
    };
    let guard: (() => Promise<boolean>) | null = null;
    renderRecall(episode, initial, repository, (next) => { guard = next; });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "add drawing" }));
    await waitFor(() => expect(guard).not.toBeNull());
    await expect(guard!()).resolves.toBe(false);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("未收到服务端确认"));
    expect(repository.save).toHaveBeenCalled();
  });

  it("requires a second confirmation before discarding local edits and never saves them", async () => {
    const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockResolvedValue({ ...initial, revision: initial.revision + 1 }),
      fetch: vi.fn(),
    };
    let guard: RecallLeaveGuard | null = null;
    renderRecall(episode, initial, repository, next => { guard = next; });
    await screen.findByTestId("mock-replay-chart");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "add drawing" }));

    let leave: Promise<boolean>;
    await act(async () => {
      leave = guard!("交易库");
      await Promise.resolve();
    });
    expect(screen.getByRole("dialog")).toHaveTextContent("保存成功后将前往交易库");
    expect(screen.getByRole("button", { name: "继续编辑" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("已保存记录不会被删除或改写");
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));

    await expect(leave!).resolves.toBe(true);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it("keeps the newer local draft when an older save response arrives", () => {
    const original = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    const retainedSnapshot = {
      id: "snapshot-2",
      decisionId: "fill-1",
      timeframe: "15m" as const,
      cursor: "2025-01-02T10:15:00.000Z",
      executionCursor: "fill-1",
      candles: [candle],
      drawings: [drawing],
      viewport: {
        version: 1 as const,
        logicalRange: { from: 0, to: 1 },
        barSpacing: 6,
        rightOffset: 0,
        width: 600,
        height: 400,
      },
      imageDataUrl: "data:image/png;base64,AA==",
      createdAt: "2025-01-02T10:01:00.000Z",
      updatedAt: "2025-01-02T10:01:00.000Z",
    };
    const current: RecallDocument = {
      ...original,
      revision: 0,
      working: { ...original.working, drawings: [drawing] },
      snapshots: [retainedSnapshot],
    };
    const saved: RecallDocument = { ...original, revision: 1 };
    const result = reconcileRecallSaveResponse(current, saved, 1, 2);
    expect(result.dirty).toBe(true);
    expect(result.document.revision).toBe(1);
    expect(result.document.working.drawings).toEqual([drawing]);
    expect(result.document.snapshots).toEqual([retainedSnapshot]);
  });

  it("keeps a local edit dirty when the first delayed save resolves", async () => {
    vi.useFakeTimers();
    let resolveSave!: (document: RecallDocument) => void;
    const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(() => new Promise<RecallDocument>((resolve) => {
        resolveSave = resolve;
      })),
      fetch: vi.fn(),
    };

    render(
      <RecallWorkspace
        episode={episode}
        episodes={[episode]}
        instrument={episode.instrument}
        instruments={[{ ...episode.instrument, market: "US" }]}
        timeframeAvailability={availability}
        importedTimelineCandles={[candle]}
        candlesByTimeframe={{ "15m": [candle], "1D": [candle], "1W": [candle] }}
        settings={settings}
        repository={repository}
        onEpisodeChange={vi.fn()}
        onInstrumentChange={vi.fn()}
        onSettingsChange={vi.fn()}
      />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await openAllSnapshotRecords();
    expect(screen.getByText("阶段快照")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "add drawing" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(repository.save).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "add drawing" }));
    await act(async () => {
      resolveSave({ ...initial, revision: 1 });
      await Promise.resolve();
    });
    expect(screen.getByText(/有草稿修改/)).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("restores both replay cursors after visiting full history", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    renderRecall(replayEpisode, initial);
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    // The first candle is the current incomplete bar; one more step reveals
    // the next completed bar and its execution boundary.
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2"));
    const chart = screen.getByTestId("mock-replay-chart");
    const replayCursor = chart.getAttribute("data-cursor");
    const replayExecutionCursor = chart.getAttribute("data-execution-cursor");

    fireEvent.click(screen.getByRole("button", { name: "add drawing" }));
    const undo = screen.getByRole("button", { name: "撤销绘图" });
    expect(undo).toBeEnabled();
    await openFullHistory();
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-3"));
    expect(screen.getByRole("button", { name: "更多" })).toHaveAttribute("aria-expanded", "false");
    expect(undo).toBeDisabled();
    expect(screen.getByRole("button", { name: "锁定全部图形" })).toBeDisabled();
    fireEvent.keyDown(undo, { key: "z", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "add Text" }));
    fireEvent.click(screen.getAllByRole("button", { name: "返回回放" }).at(-1)!);
    await waitFor(() => {
      expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", replayCursor);
      expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", replayExecutionCursor);
    });
    expect(undo).toBeEnabled();
    fireEvent.click(undo);
    expect(undo).toBeDisabled();
  });

  it("keeps both replay cursors when switching to a timeframe with an incomplete bar", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    render(
      <RecallWorkspace
        episode={replayEpisode}
        episodes={[replayEpisode]}
        instrument={replayEpisode.instrument}
        instruments={[{ ...replayEpisode.instrument, market: "US" }]}
        timeframeAvailability={availability}
        importedTimelineCandles={replayCandles}
        candlesByTimeframe={{ "15m": replayCandles, "1D": replayCandles, "1W": [incompleteWeeklyCandle] }}
        settings={settings}
        repository={{ load: vi.fn().mockResolvedValue(initial), save: vi.fn().mockResolvedValue({ ...initial, revision: 1 }), fetch: vi.fn() }}
        onEpisodeChange={vi.fn()}
        onInstrumentChange={vi.fn()}
        onSettingsChange={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2"));
    const chart = screen.getByTestId("mock-replay-chart");
    const marketCursor = chart.getAttribute("data-cursor");

    fireEvent.click(screen.getByRole("button", { name: "切换到 1W" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2"));
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", marketCursor);
    fireEvent.click(screen.getByRole("button", { name: "切换到 1D" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute(
      "data-revealed-candles",
      replayCandles.slice(0, 2).map((item) => item.time).join(","),
    ));
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", marketCursor);
  });

  it("does not dirty or remap an existing draft when the active timeframe is clicked again", async () => {
    const base = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const initial = {
      ...base,
      snapshots: [retainedSnapshot(replayEpisode)],
      working: { ...base.working, drawings: [drawing] },
    };
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockResolvedValue({ ...initial, revision: initial.revision + 1 }),
      fetch: vi.fn(),
    };
    const onTimeframeChange = vi.fn();
    render(
      <RecallWorkspace
        episode={replayEpisode}
        episodes={[replayEpisode]}
        instrument={replayEpisode.instrument}
        instruments={[{ ...replayEpisode.instrument, market: "US" }]}
        timeframeAvailability={availability}
        importedTimelineCandles={replayCandles}
        candlesByTimeframe={{ "15m": replayCandles, "1D": replayCandles, "1W": replayCandles }}
        settings={settings}
        repository={repository}
        onEpisodeChange={vi.fn()}
        onInstrumentChange={vi.fn()}
        onSettingsChange={vi.fn()}
        onTimeframeChange={onTimeframeChange}
      />,
    );

    const chart = await screen.findByTestId("mock-replay-chart");
    const cursor = chart.getAttribute("data-cursor");
    fireEvent.click(screen.getByRole("button", { name: "切换到 1D" }));

    expect(onTimeframeChange).not.toHaveBeenCalled();
    expect(repository.save).not.toHaveBeenCalled();
    expect(screen.queryByText(/有草稿修改/)).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", cursor);

    fireEvent.click(screen.getByRole("button", { name: "切换到 15m" }));
    expect(onTimeframeChange).toHaveBeenCalledTimes(1);
    expect(onTimeframeChange).toHaveBeenLastCalledWith("15m");
    expect(screen.getByText(/有草稿修改/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "切换到 15m" }));
    expect(onTimeframeChange).toHaveBeenCalledTimes(1);
  });

  it("keeps period windows separate for colon-rich episode ids and saves the active decision view", async () => {
    const trade = { ...replayEpisode, id: "episode:%5B%22CN-SH%3A518880%22%5D:1" };
    const initial = createRecallDocument(trade);
    const holding: RecallWorkingContext = {
      mode: "decision", decisionId: "fill-1", drawings: [], timeframe: "1D",
      cursor: replayCandles[1].knowledgeAt!, revealedCandleCursor: replayCandles[1].knowledgeAt!, executionCursor: "fill-2",
    };
    initial.working.phase = "holding";
    initial.working.phaseContexts = { holding };
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async doc => ({ ...doc, revision: doc.revision + 1 })),
      fetch: vi.fn(),
    };
    const day = { ...replayChartHarness.viewport, logicalRange: { from: -8, to: 3 } };
    const week = { ...replayChartHarness.viewport, logicalRange: { from: -3, to: 2 } };
    let currentDay = day;
    replayChartHarness.handle.getViewport.mockImplementation(() =>
      replayChartHarness.lastProps?.timeframe === "1W" ? week : currentDay);
    const rendered = renderRecall(trade, initial, repository);
    await screen.findByTestId("mock-replay-chart");
    const switchTo = (period: string) => {
      fireEvent.click(screen.getByRole("button", { name: `切换到 ${period}` }));
      const props = replayChartHarness.lastProps!;
      expect(props.timeframe).toBe(period);
      expect(JSON.parse(props.viewportKey!).slice(0, 3)).toEqual([trade.id, null, period]);
      return props.revealRequest?.timeframeViewport;
    };
    expect(switchTo("1W")).toBeNull();
    await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));
    const saved = vi.mocked(repository.save).mock.calls[0][0].working;
    expect(saved.phaseContexts?.holding).toEqual({ ...holding, timeframe: "1W", viewport: week, otherTimeframeViews: { "1D": day } });
    expect(saved.editingContext).toEqual(saved.phaseContexts?.holding);
    expect(saved.decisionDrafts).toEqual([saved.editingContext]);
    expect(saved.timeframe).toBe("1D");
    rendered.unmount();
    const reopened = JSON.parse(JSON.stringify(vi.mocked(repository.save).mock.calls[0][0]));
    renderRecall(trade, reopened);
    await screen.findByTestId("mock-replay-chart");
    expect(switchTo("1D")).toEqual(day);
    currentDay = { ...day, logicalRange: { from: -4, to: 3 } };
    expect(switchTo("1W")).toEqual(week);
    expect(switchTo("1D")).toEqual(currentDay);
  });

  it("restores the saved market cutoff after an empty weekly timeframe is reopened", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const candlesByTimeframe = {
      "15m": replayCandles,
      "1D": replayCandles,
      "1W": [incompleteWeeklyCandle],
    };
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
      fetch: vi.fn(),
    };
    const rendered = renderRecall(replayEpisode, initial, repository, undefined, candlesByTimeframe);
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2"));
    const marketCursor = screen.getByTestId("mock-replay-chart").getAttribute("data-cursor");

    fireEvent.click(screen.getByRole("button", { name: "切换到 1W" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", marketCursor));
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });
    const saved = [...vi.mocked(repository.save).mock.calls]
      .reverse()
      .map(([document]) => document)
      .find((document) => document.working.timeframe === "1W");
    expect(saved).toBeDefined();
    const savedContext = Object.values(saved?.working.phaseContexts ?? {})
      .find((context) => context.timeframe === "1W");
    expect(savedContext?.revealedCandleCursor).toBe(marketCursor);
    expect(savedContext?.viewport).toBeUndefined();
    expect(savedContext).toMatchObject({ mode: "global", decisionId: "global" });

    rendered.unmount();
    renderRecall(replayEpisode, saved!, {
      load: vi.fn().mockResolvedValue(saved),
      save: vi.fn().mockResolvedValue({ ...saved!, revision: saved!.revision + 1 }),
      fetch: vi.fn(),
    }, undefined, candlesByTimeframe);
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", marketCursor));
    fireEvent.click(screen.getByRole("button", { name: "切换到 1D" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute(
      "data-revealed-candles",
      replayCandles.slice(0, 2).map((item) => item.time).join(","),
    ));
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", marketCursor);
  });

  it("does not replace the daily market cutoff with an older completed weekly bar", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const olderWeeklyCandle = {
      ...incompleteWeeklyCandle,
      time: "2024-12-30T00:00:00.000Z",
      knowledgeAt: "2025-01-02T10:20:00.000Z",
    };
    renderRecall(replayEpisode, initial, {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockResolvedValue({ ...initial, revision: 1 }),
      fetch: vi.fn(),
    }, undefined, {
      "15m": replayCandles,
      "1D": replayCandles,
      "1W": [olderWeeklyCandle],
    });
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2"));
    const marketCursor = screen.getByTestId("mock-replay-chart").getAttribute("data-cursor");

    fireEvent.click(screen.getByRole("button", { name: "切换到 1W" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-revealed-candles", olderWeeklyCandle.time));
    fireEvent.click(screen.getByRole("button", { name: "切换到 1D" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute(
      "data-revealed-candles",
      replayCandles.slice(0, 2).map((item) => item.time).join(","),
    ));
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", marketCursor);
  });

  it("keeps legacy missing market cutoffs compatible while honoring explicit empty cutoffs", async () => {
    const base = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const context: RecallWorkingContext = {
      mode: "global",
      decisionId: "global",
      drawings: [],
      timeframe: "1D",
      cursor: replayCandles[1].knowledgeAt!,
      executionCursor: "fill-2",
    };
    const legacy: RecallDocument = {
      ...base,
      working: {
        ...base.working,
        phase: "holding",
        cursor: context.cursor,
        executionCursor: context.executionCursor,
        phaseContexts: { holding: context },
      },
    };
    const legacyRepository: RecallRepository = {
      load: vi.fn().mockResolvedValue(legacy),
      save: vi.fn().mockResolvedValue({ ...legacy, revision: 1 }),
      fetch: vi.fn(),
    };
    const rendered = renderRecall(replayEpisode, legacy, legacyRepository);
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute(
      "data-revealed-candles",
      replayCandles[0].time,
    ));
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
    rendered.unmount();

    const explicitEarlier: RecallWorkingContext = {
      ...context,
      revealedCandleCursor: "2025-01-02T10:00:00.000Z",
    };
    const explicitEarlierDocument: RecallDocument = {
      ...legacy,
      working: {
        ...legacy.working,
        cursor: "2025-01-02T10:45:00.000Z",
        phaseContexts: { holding: explicitEarlier },
      },
    };
    const explicitEarlierRender = renderRecall(replayEpisode, explicitEarlierDocument, {
      load: vi.fn().mockResolvedValue(explicitEarlierDocument),
      save: vi.fn().mockResolvedValue({ ...explicitEarlierDocument, revision: 1 }),
      fetch: vi.fn(),
    });
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-revealed-candles", ""));
    // The stable fill prefix can be later than the explicit market boundary;
    // restoring the old global cursor must not override that saved context.
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
    explicitEarlierRender.unmount();

    const explicitEmpty: RecallWorkingContext = { ...context, revealedCandleCursor: null };
    const explicitDocument: RecallDocument = {
      ...legacy,
      working: { ...legacy.working, phaseContexts: { holding: explicitEmpty } },
    };
    const emptyRender = renderRecall(replayEpisode, explicitDocument, {
      load: vi.fn().mockResolvedValue(explicitDocument),
      save: vi.fn().mockResolvedValue({ ...explicitDocument, revision: 1 }),
      fetch: vi.fn(),
    });
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-revealed-candles", ""));
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", explicitEmpty.cursor);
    emptyRender.unmount();

    const rewound: RecallDocument = {
      ...legacy,
      working: { ...legacy.working, phaseContexts: {
        holding: { ...explicitEmpty, executionCursor: NO_REVEALED_EXECUTIONS },
      } },
    };
    const save = vi.fn();
    renderRecall(replayEpisode, rewound, { load: vi.fn().mockResolvedValue(rewound), save, fetch: vi.fn() });
    const chart = await screen.findByTestId("mock-replay-chart");
    expect(chart).toHaveAttribute("data-cursor", "2025-01-02T09:59:59.999Z");
    expect(chart).not.toHaveAttribute("data-execution-cursor");
    expect(screen.getByLabelText(/行情时间 尚未揭示/)).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the pre-entry clock after an earlier bar becomes available", async () => {
    const pre = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const cursor = "2025-01-02T09:59:59.999Z";
    pre.working.phase = "pre-entry";
    pre.working.phaseContexts = {
      "pre-entry": { mode: "global", decisionId: "global", timeframe: "15m", drawings: [],
        cursor, executionCursor: NO_REVEALED_EXECUTIONS, revealedCandleCursor: null },
    };
    const earlier = { ...candle, time: "2025-01-02T09:30:00.000Z", knowledgeAt: "2025-01-02T09:45:00.000Z" };
    renderRecall(replayEpisode, pre, undefined, undefined,
      { "15m": [earlier, ...replayCandles], "1D": replayCandles, "1W": replayCandles });
    const chart = await screen.findByTestId("mock-replay-chart");
    expect(chart).toHaveAttribute("data-cursor", cursor);
    expect(chart).toHaveAttribute("data-revealed-candles", "");
    expect(chart).not.toHaveAttribute("data-execution-cursor");
  });

  it("reveals exactly one cached completed candle at its knowledge boundary", async () => {
    const cachedEpisode: TradeEpisode = {
      ...episode,
      id: "cached-imported-episode",
      startedAt: "2025-01-02T02:00:00.000Z",
      endedAt: "2025-01-02T02:45:00.000Z",
      openingQuantity: "100",
      remainingQuantity: "0",
      executions: [
        { ...episode.executions[0], id: "cached-buy", executedAt: "2025-01-02T02:00:00.000Z", quantity: "100" },
        { ...episode.executions[0], id: "cached-sell", executedAt: "2025-01-02T02:45:00.000Z", side: "sell", quantity: "100", price: "36.5" },
      ],
    };
    const cachedCandles: Candle[] = [
      { ...candle, time: "2025-01-02T02:00:00.000Z", knowledgeAt: "2025-01-02T02:15:00.000Z" },
      { ...candle, time: "2025-01-02T02:15:00.000Z", knowledgeAt: "2025-01-02T02:30:00.000Z" },
      { ...candle, time: "2025-01-02T02:30:00.000Z", knowledgeAt: "2025-01-02T02:45:00.000Z" },
      { ...candle, time: "2025-01-02T02:45:00.000Z", knowledgeAt: "2025-01-02T03:00:00.000Z" },
    ];
    const hourlyCandle: Candle = {
      ...candle,
      time: "2025-01-02T02:00:00.000Z",
      knowledgeAt: "2025-01-02T03:00:00.000Z",
    };
    const initial = createRecallDocument(cachedEpisode, "2025-01-03T00:00:00.000Z");
    initial.working.phase = "holding";
    initial.working.timeframe = "15m";
    initial.working.cursor = "2025-01-02T02:45:00.000Z";
    initial.working.executionCursor = "cached-sell";
    initial.working.selectedDecisionId = "cached-sell";
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockResolvedValue({ ...initial, revision: 1 }),
      fetch: vi.fn(),
    };

    render(
      <RecallWorkspace
        episode={cachedEpisode}
        episodes={[cachedEpisode]}
        instrument={cachedEpisode.instrument}
        instruments={[{ ...cachedEpisode.instrument, market: "HK" }]}
        timeframeAvailability={{ ...availability, "1h": { enabled: true } }}
        importedTimelineCandles={cachedCandles}
        candlesByTimeframe={{ "15m": cachedCandles, "1h": [hourlyCandle], "1D": cachedCandles, "1W": cachedCandles }}
        settings={settings}
        repository={repository}
        onEpisodeChange={vi.fn()}
        onInstrumentChange={vi.fn()}
        onSettingsChange={vi.fn()}
      />,
    );

    const chart = await waitFor(() => screen.getByTestId("mock-replay-chart"));
    const nextCandle = screen.getByRole("button", { name: "下一根 K 线" });
    expect(chart).toHaveAttribute("data-revealed-candles", cachedCandles.slice(0, 3).map(({ time }) => time).join(","));
    expect(chart).toHaveAttribute("data-execution-cursor", "cached-sell");
    expect(nextCandle).toBeEnabled();

    fireEvent.click(nextCandle);
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute(
      "data-revealed-candles",
      cachedCandles.map(({ time }) => time).join(","),
    ));
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", "2025-01-02T03:00:00.000Z");
    expect(nextCandle).toBeDisabled();

    const frozenCursor = screen.getByTestId("mock-replay-chart").getAttribute("data-cursor");
    fireEvent.click(screen.getByRole("button", { name: "切换到 1h" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "切换到 1h" })).toHaveClass("active"));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", frozenCursor));
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-revealed-candles", hourlyCandle.time);
  });

  it("reuses frozen execution ranking on unrelated rerenders", async () => {
    const executions = Object.freeze(replayEpisode.executions.map(execution => Object.freeze({
      ...execution, source: Object.freeze({ ...execution.source }),
    }))) as unknown as TradeEpisode["executions"];
    const frozenEpisode = { ...replayEpisode, executions };
    const initial = createRecallDocument(frozenEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "pre-entry";
    initial.working.cursor = "2025-01-01T23:59:59.999Z";
    initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
    const original = replayModule.orderedRecallExecutions;
    let rankingCalls = 0;
    vi.spyOn(replayModule, "orderedRecallExecutions").mockImplementation(value => {
      if (/firstDecisionInExecutionOrder|executionRankMap/.test(new Error().stack ?? "")) rankingCalls++;
      return original(value);
    });
    renderRecall(frozenEpisode, initial);
    await screen.findByTestId("mock-replay-chart");
    const before = rankingCalls;
    expect(before).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(rankingCalls).toBe(before);
  });

  it("recomputes ranking when frozen executions contain mutable sources", async () => {
    const executions = Object.freeze(dateOnlyPreEntryEpisode.executions.map(execution => Object.freeze({
      ...execution, source: { ...execution.source },
    }))) as unknown as TradeEpisode["executions"];
    const mutableSourceEpisode = { ...dateOnlyPreEntryEpisode, executions };
    const initial = createRecallDocument(mutableSourceEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "pre-entry";
    initial.working.cursor = "2025-01-01T23:59:59.999Z";
    initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
    renderRecall(mutableSourceEpisode, initial);
    await screen.findByTestId("mock-replay-chart");
    executions[0].source.marketCalendarDate = "2025-01-03";
    fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "date-exit"));
  });

  it("reads live decisions again when advancing from pre-entry", async () => {
    const executions = Object.freeze(replayEpisode.executions.map(execution => Object.freeze({
      ...execution, source: Object.freeze({ ...execution.source }),
    }))) as unknown as TradeEpisode["executions"];
    const frozenEpisode = { ...replayEpisode, executions };
    const initial = createRecallDocument(frozenEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "pre-entry";
    initial.working.cursor = "2025-01-01T23:59:59.999Z";
    initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
    const reconcile = documentModule.reconcileRecallDocument;
    let live: RecallDocument | undefined;
    vi.spyOn(documentModule, "reconcileRecallDocument").mockImplementation((...args) => {
      const result = reconcile(...args);
      live = result.document;
      return result;
    });
    renderRecall(frozenEpisode, initial);
    await screen.findByTestId("mock-replay-chart");
    expect(live).toBeDefined();
    live!.decisions[0].executionIds = [];
    fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2"));
  });

  it("rebuilds frozen ordering for a same-ID replacement array", async () => {
    const freeze = (items: TradeEpisode["executions"]) => Object.freeze(items.map(execution => Object.freeze({
      ...execution, source: Object.freeze({ ...execution.source }),
    }))) as unknown as TradeEpisode["executions"];
    const first = { ...replayEpisode, executions: freeze([replayEpisode.executions[1], replayEpisode.executions[0], replayEpisode.executions[2]]) };
    const replacement = { ...first, executions: freeze(first.executions.map(execution => execution.id === "fill-2"
      ? { ...execution, executedAt: "2025-01-02T09:59:00.000Z" } : execution)) };
    const initial = createRecallDocument(first, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "pre-entry";
    initial.working.cursor = "2025-01-01T23:59:59.999Z";
    initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
    const repository = { load: vi.fn().mockResolvedValue(initial), save: vi.fn().mockResolvedValue(initial), fetch: vi.fn() };
    const view = (value: TradeEpisode) => <RecallWorkspace episode={value} episodes={[value]} instrument={value.instrument} instruments={[value.instrument]} timeframeAvailability={availability} importedTimelineCandles={replayCandles} candlesByTimeframe={{ "15m": replayCandles, "1D": replayCandles, "1W": replayCandles }} settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()} />;
    const rendered = render(view(first));
    await screen.findByTestId("mock-replay-chart");
    rendered.rerender(view(replacement));
    await waitFor(() => expect(screen.getByRole("button", { name: "下一笔决策" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2"));
  });

  it("uses replay order for the pre-entry next-decision boundary", async () => {
    const created = createRecallDocument(dateOnlyPreEntryEpisode, "2025-01-02T10:00:00.000Z");
    const initial: RecallDocument = {
      ...created,
      working: {
        ...created.working,
        phase: "pre-entry",
        cursor: "2025-01-01T23:59:59.999Z",
        executionCursor: NO_REVEALED_EXECUTIONS,
      },
    };
    renderRecall(dateOnlyPreEntryEpisode, initial);

    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "下一笔决策" }));
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "date-entry"));
    expect(screen.getByLabelText(/行情时间/)).toHaveTextContent("成交至 2025-01-02（仅日期）");
  });

  it("saves future exposure only once when reopening a snapshot without edits", async () => {
    vi.useFakeTimers();
    const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    initial.working.hasSeenFuture = false;
    initial.snapshots = [{ ...retainedSnapshot(episode), hasSeenFuture: true }];
    initial.working.cursor = initial.snapshots[0].cursor;
    initial.working.executionCursor = initial.snapshots[0].executionCursor;
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn(async (draft: RecallDocument) => ({ ...draft, revision: draft.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(episode, initial, repository);
    await act(async () => { await Promise.resolve(); });
    for (let visit = 0; visit < 2; visit++) {
      await openAllSnapshotRecords();
      fireEvent.click(screen.getByRole("button", { name: "编辑决策 1快照" }));
      fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
      expect(repository.save).toHaveBeenCalledTimes(1);
      expect(vi.mocked(repository.save).mock.calls[0][0].working.hasSeenFuture).toBe(true);
    }
  });

  it("restores a retained viewport while editing and the working viewport on exit after switching snapshots", async () => {
    const workingViewport = { ...replayChartHarness.viewport, rightOffset: 9 };
    replayChartHarness.handle.getViewport.mockReturnValue(workingViewport);
    const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    const snapshot = retainedSnapshot(episode);
    const globalSnapshot = { ...retainedSnapshot(episode, "global"), id: "snapshot-global", viewport: { ...replayChartHarness.viewport, rightOffset: 5 } };
    const withSnapshot: RecallDocument = { ...initial, snapshots: [snapshot, globalSnapshot] };
    withSnapshot.working.cursor = snapshot.cursor;
    withSnapshot.working.executionCursor = snapshot.executionCursor;
    renderRecall(episode, withSnapshot);
    await waitFor(() => expect(screen.getByRole("button", { name: "更多" })).toBeInTheDocument());
    await openAllSnapshotRecords();
    await waitFor(() => expect(screen.getByRole("button", { name: "编辑决策 1快照" })).toBeInTheDocument());

    await openFullHistory();
    expect(screen.getByText("本回合成交已全部显示", { exact: true })).toBeInTheDocument();
    await openAllSnapshotRecords();
    fireEvent.click(screen.getByRole("button", { name: "编辑决策 1快照" }));
    expect(screen.queryByText("本回合成交已全部显示", { exact: true })).toBeNull();
    await waitFor(() => expect(replayChartHarness.handle.restoreViewport).toHaveBeenCalledWith(snapshot.viewport));
    replayChartHarness.handle.getViewport.mockReturnValue(replayChartHarness.viewport);
    fireEvent.click(screen.getByRole("button", { name: "编辑全局总结快照" }));
    await waitFor(() => expect(replayChartHarness.handle.restoreViewport).toHaveBeenLastCalledWith(globalSnapshot.viewport));
    const workspace = screen.getByLabelText("导入交易回忆复盘工作区");
    const textTool = screen.getByRole("button", { name: "文字标注" });
    expect(textTool).toHaveAttribute("aria-pressed", "false");
    fireEvent.keyDown(workspace, { key: "t", isComposing: true });
    expect(textTool).toHaveAttribute("aria-pressed", "false");
    for (const key of ["ArrowRight", "ArrowLeft", "j", "k", " "]) {
      expect(fireEvent.keyDown(workspace, { key })).toBe(true);
    }
    fireEvent.keyDown(workspace, { key: "t" });
    expect(textTool).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "add drawing" }));
    expect(screen.getByRole("button", { name: "删除全局总结快照" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "编辑决策 1快照" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "删除决策 1快照" })).toBeEnabled();
    expect(screen.getByText(/当前快照有未提交编辑/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("当前快照有未提交编辑");
    fireEvent.click(screen.getByRole("dialog").querySelector("button")!);
    await waitFor(() => expect(replayChartHarness.handle.restoreViewport).toHaveBeenLastCalledWith(workingViewport));
    expect(screen.getByText("本回合成交已全部显示", { exact: true })).toBeInTheDocument();
  });

  it("restores the saved phase viewport when the chart handle becomes ready asynchronously", async () => {
    const pendingFrames: Array<(timestamp: number) => void> = [];
    const requestAnimationFrameSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      pendingFrames.push(callback);
      return pendingFrames.length;
    });
    const cancelAnimationFrameSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    try {
      const savedViewport = { ...replayChartHarness.viewport, rightOffset: 17, logicalRange: { from: 12, to: 22 } };
      const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
      initial.working.phase = "holding";
      initial.working.phaseContexts = {
        holding: {
          mode: "global",
          decisionId: "global",
          drawings: [],
          timeframe: "1D",
          cursor: replayCandles[0].knowledgeAt!,
          executionCursor: NO_REVEALED_EXECUTIONS,
          viewport: savedViewport,
        },
      };
      replayChartHarness.deferReady = true;
      renderRecall(replayEpisode, initial);

      await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
      // DOM commit can precede the passive effect that registers chart readiness.
      await waitFor(() => expect(replayChartHarness.pendingReady).not.toBeNull());
      pendingFrames.splice(0).forEach((callback) => callback(0));
      expect(replayChartHarness.handle.restoreViewport).not.toHaveBeenCalledWith(savedViewport);

      await act(async () => {
        replayChartHarness.pendingReady?.();
        await Promise.resolve();
      });
      pendingFrames.splice(0).forEach((callback) => callback(0));
      await waitFor(() => expect(replayChartHarness.handle.restoreViewport).toHaveBeenCalledWith(savedViewport));
    } finally {
      requestAnimationFrameSpy.mockRestore();
      cancelAnimationFrameSpy.mockRestore();
    }
  });

  it.each([
    ["the working viewport restore is available", true],
    ["the working viewport restore is unavailable", false],
  ] as const)("keeps a saved phase viewport from being overwritten during the phase switch when %s", async (_label, hasWorkingViewportRestore) => {
    const preEntryViewport = { ...replayChartHarness.viewport, rightOffset: 12 };
    const collapsedViewport = { ...replayChartHarness.viewport, rightOffset: 1, logicalRange: { from: 26, to: 28 } };
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "holding";
    initial.working.phaseContexts = {
      "pre-entry": {
        mode: "global",
        decisionId: "global",
        drawings: [],
        timeframe: "1D",
        cursor: replayCandles[0].knowledgeAt!,
        executionCursor: NO_REVEALED_EXECUTIONS,
        viewport: preEntryViewport,
      },
    };
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository);
    await waitFor(() => expect(phaseControl()).toHaveValue("holding"));
    replayChartHarness.handle.getViewport.mockReturnValue(collapsedViewport);
    replayChartHarness.handle.restoreViewport.mockClear();
    replayChartHarness.handle.restoreWorkingViewport = hasWorkingViewportRestore ? vi.fn() : undefined;

    fireEvent.change(phaseControl(), { target: { value: "pre-entry" } });

    if (hasWorkingViewportRestore) {
      await waitFor(() => expect(replayChartHarness.handle.restoreWorkingViewport).toHaveBeenCalledWith(preEntryViewport));
      expect(replayChartHarness.handle.restoreViewport).not.toHaveBeenCalledWith(preEntryViewport);
    } else {
      await waitFor(() => expect(replayChartHarness.handle.restoreViewport).toHaveBeenCalledWith(preEntryViewport));
    }
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });
    const saved = vi.mocked(repository.save).mock.calls.at(-1)![0];
    expect(saved.working.phaseContexts?.["pre-entry"]?.viewport).toEqual(preEntryViewport);
  });

  it("does not restore the current future viewport when a phase has no saved viewport", async () => {
    const futureViewport = { ...replayChartHarness.viewport, rightOffset: 18, logicalRange: { from: 18, to: 22 } };
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "holding";
    initial.working.phaseContexts = undefined;
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository);
    await waitFor(() => expect(phaseControl()).toHaveValue("holding"));
    expect(phaseControl()).toHaveValue("holding");
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    replayChartHarness.handle.getViewport.mockReturnValue(futureViewport);
    replayChartHarness.handle.restoreViewport.mockClear();

    fireEvent.change(phaseControl(), { target: { value: "pre-entry" } });

    await waitFor(() => expect(phaseControl()).toHaveValue("pre-entry"));
    await waitFor(() => expect(replayChartHarness.handle.getViewport).toHaveBeenCalled());
    expect(replayChartHarness.handle.getViewport.mock.results.at(-1)?.value).toEqual(futureViewport);
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });
    const saved = vi.mocked(repository.save).mock.calls.at(-1)![0];
    expect(saved.working.phaseContexts?.["pre-entry"]?.viewport).toBeUndefined();
    expect(replayChartHarness.handle.restoreViewport).not.toHaveBeenCalledWith(futureViewport);
  });

  it("ignores a phase restore callback after a newer replay reveal", async () => {
    const pendingFrames: Array<(timestamp: number) => void> = [];
    const requestAnimationFrameSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      pendingFrames.push(callback);
      return pendingFrames.length;
    });
    const cancelAnimationFrameSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    try {
      const savedViewport = { ...replayChartHarness.viewport, rightOffset: 12 };
      const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
      initial.working.phase = "holding";
      initial.working.phaseContexts = {
        "pre-entry": {
          mode: "global",
          decisionId: "global",
          drawings: [],
          timeframe: "1D",
          cursor: replayCandles[0].knowledgeAt!,
          executionCursor: NO_REVEALED_EXECUTIONS,
          viewport: savedViewport,
        },
      };
      const repository: RecallRepository = {
        load: vi.fn().mockResolvedValue(initial),
        save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
        fetch: vi.fn(),
      };
      renderRecall(replayEpisode, initial, repository);
      await waitFor(() => expect(phaseControl()).toHaveValue("holding"));

      fireEvent.change(phaseControl(), { target: { value: "pre-entry" } });
      await waitFor(() => expect(pendingFrames.length).toBeGreaterThan(0));
      const staleRestore = pendingFrames.at(-1)!;

      fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
      await act(async () => {
        staleRestore(0);
        await Promise.resolve();
      });

      expect(replayChartHarness.handle.restoreViewport).not.toHaveBeenCalledWith(savedViewport);
    } finally {
      requestAnimationFrameSpy.mockRestore();
      cancelAnimationFrameSpy.mockRestore();
    }
  });

  it("keeps a completed text draft marked as modified after autosave", async () => {
    vi.useFakeTimers();
    const base = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    const completed: RecallDocument = {
      ...base,
      status: "completed",
      completedAt: "2025-01-02T10:20:00.000Z",
    };
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(completed),
      save: vi.fn().mockImplementation((document: RecallDocument) => Promise.resolve({ ...document, revision: document.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(episode, completed, repository);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "add drawing" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });
    expect(screen.getByText(/草稿 · 基于上次完成版/)).toBeInTheDocument();
    await openMoreRecords();
    expect(screen.getByRole("button", { name: "完成本次复盘…" })).not.toBeDisabled();
    vi.useRealTimers();
  });

  it("waits for autosave and finalizes a fresh global capture with the returned revision", async () => {
    vi.useFakeTimers();
    const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    const withDecisionSnapshot: RecallDocument = { ...initial, snapshots: [retainedSnapshot(episode)] };
    let resolveAutosave!: (document: RecallDocument) => void;
    let autosaveInput: RecallDocument | undefined;
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(withDecisionSnapshot),
      save: vi.fn().mockImplementation((document: RecallDocument, options?: { finalize?: boolean }) => {
        if (!options?.finalize) {
          autosaveInput = document;
          return new Promise<RecallDocument>((resolve) => { resolveAutosave = resolve; });
        }
        const completedAt = "2025-01-02T10:30:00.000Z";
        const formal = { ...document };
        delete formal.lastCompleted;
        delete formal.reconciliation;
        const finalized: RecallDocument = {
          ...document,
          revision: 9,
          status: "completed",
          completedAt,
          lastCompleted: { ...formal, revision: 9, status: "completed", completedAt },
        };
        // The chart can settle on a slightly different range after capture.
        replayChartHarness.handle.getViewport.mockReturnValueOnce({ ...replayChartHarness.viewport, rightOffset: 0.25 });
        return Promise.resolve(finalized);
      }),
      fetch: vi.fn(),
    };
    renderRecall(episode, withDecisionSnapshot, repository);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "add drawing" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(repository.save).toHaveBeenCalledTimes(1);
    const completeButton = await openCompletionConfirmation();
    completeButton.focus();
    fireEvent.click(completeButton);
    expect(repository.save).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveAutosave({ ...autosaveInput!, revision: 1 });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(repository.save).toHaveBeenCalledTimes(2);
    expect(vi.mocked(repository.save).mock.calls[1]?.[1]).toEqual({ expectedRevision: 1, finalize: true });
    expect(replayChartHarness.handle.capture).toHaveBeenCalled();
    expect(screen.getByText("已完成", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(/有草稿修改/)).not.toBeInTheDocument();
    const completedButton = screen.getByRole("button", { name: "完成本次复盘…" });
    expect(completedButton).toHaveAttribute("aria-disabled", "true");
    expect(completedButton).not.toBeDisabled();
    expect(screen.queryByRole("button", { name: "保存并完成回合复盘" })).not.toBeInTheDocument();
  });
});

describe("RecallWorkspace mark time", () => {
  it.each([
    ["daily", "2025-01-02T00:00:00.000Z", "2025-01-02T21:00:00.000Z", "2025-01-02 16:00:00"],
    ["intraday", "2025-01-02T10:30:00.000Z", "2025-01-02T10:45:00.000Z", "2025-01-02 05:45:00"],
  ])("shows the completed %s candle knowledge time", async (_kind, time, knowledgeAt, expected) => {
    const bars = [{ ...candle, time, knowledgeAt }];
    const usEpisode = { ...replayEpisode, instrument: { ...replayEpisode.instrument, market: "US" } };
    renderRecall(usEpisode, createRecallDocument(usEpisode, "2025-01-02T10:00:00.000Z"), undefined, undefined, { "15m": bars, "1D": bars, "1W": bars });
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
    await openFullHistory();
    await openReplayTools();
    fireEvent.click(screen.getByRole("button", { name: "统计" }));
    expect(screen.getByRole("complementary", { name: "当前统计" })).toHaveTextContent(`标记时间${expected}`);
  });

  it("shows the rounded marked close together with an extra-precision source value", async () => {
    const bars = [{ ...candle, close: 10.575 }];
    renderRecall(replayEpisode, createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z"), undefined, undefined, { "15m": bars, "1D": bars, "1W": bars });
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
    await openFullHistory();
    await openReplayTools();
    fireEvent.click(screen.getByRole("button", { name: "统计" }));
    const stats = screen.getByRole("complementary", { name: "当前统计" });
    expect(stats).toHaveTextContent("标记收盘价10.58");
    expect(stats).toHaveTextContent("原始 10.575");
  });
});

describe("RecallWorkspace accounting safeguards", () => {
  it.each([
    ["conflicting effect", false, "open-short"],
    ["missing effect", false, undefined],
    ["confirmed short", true, "open-short"],
  ] as const)("shows only supported position facts on a revealed sale: %s", async (_, confirmed, positionEffect) => {
    const sale: TradeEpisode = {
      ...episode,
      status: "open",
      direction: "short",
      directionKnown: confirmed ? undefined : false,
      executions: [{
        ...episode.executions[0], side: "sell",
        source: { ...episode.executions[0].source, positionEffect },
      }],
    };
    renderRecall(sale, createRecallDocument(sale, sale.startedAt));
    await screen.findByTestId("mock-replay-chart");
    const { buildReplayChartMarkers } = await vi.importActual<typeof import("../chart/replay-chart")>("../chart/replay-chart");
    const visible = replayChartHarness.lastProps!.executions!;
    expect(visible).toMatchObject([{ id: "fill-1", side: "sell", quantity: "1", price: "10", executedAt: sale.startedAt }]);
    expect(buildReplayChartMarkers(replayCandles, visible)[0].actionLabel).toBe(confirmed ? "卖出开仓" : "卖出");
    expect(sale.executions[0].source.positionEffect).toBe(positionEffect);
    fireEvent.click(screen.getByRole("button", { name: "展开交易列表" }));
    expect(document.querySelector(".ledger-total")).toHaveTextContent(confirmed ? "持仓 -1" : "持仓 待核对");
    expect(replayChartHarness.lastProps).toMatchObject({ averageCost: confirmed ? 10 : 0, settings: { showAverageCost: confirmed } });
  });

  it("hides cost and PnL when a revealed HK Connect fill has a mismatched settlement currency", async () => {
    const hkConnectEpisode: TradeEpisode = {
      ...episode,
      instrument: { ...episode.instrument, id: "HK:TEST", market: "HK", currency: "HKD" },
      executions: [{
        ...episode.executions[0],
        instrument: { ...episode.executions[0].instrument, id: "HK:TEST", market: "HK", currency: "HKD" },
        fee: "8",
        source: {
          ...episode.executions[0].source,
          feeStatus: "reported",
          settlement: {
            currency: "CNY",
            quantity: "1",
            grossAmount: "10",
            netAmount: "18",
            fees: { commission: "8" },
          },
        },
      }],
    };
    renderRecall(hkConnectEpisode, createRecallDocument(hkConnectEpisode, "2025-01-02T10:00:00.000Z"));

    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
    expect(screen.getByText(/报价币种与结算币种不同/)).toBeInTheDocument();
    expect(document.querySelector(".recall-position-stats")).toHaveTextContent("持仓 1");
    expect(document.querySelector(".recall-position-stats")).toHaveTextContent("均价 币种待换算");
    expect(document.querySelector(".recall-position-stats")).toHaveTextContent("净盈亏 币种待换算");
    expect(replayChartHarness.lastProps).toMatchObject({ averageCost: 0, settings: { showAverageCost: false } });

    await openReplayTools();
    fireEvent.click(screen.getByRole("button", { name: "统计" }));
    expect(screen.getByRole("complementary", { name: "当前统计" })).toHaveTextContent("累计费用¥8.00");
  });

  it("keeps the TradingView notice permanent while source reports follow the revealed boundary", async () => {
    const sourceReport = {
      netPnl: "12",
      returnPercent: "4.5",
      favorableExcursion: "20",
      favorableExcursionPercent: "7.5",
      adverseExcursion: "-3",
      adverseExcursionPercent: "-1.1",
      cumulativePnl: "12",
      cumulativeReturnPercent: "4.5",
      durationBars: 6,
    };
    const simulationEpisode: TradeEpisode = {
      ...replayEpisode,
      tradeNature: "simulation",
      simulationRunId: "run-a",
      executions: replayEpisode.executions.map((execution, index) => ({
        ...execution,
        source: {
          ...execution.source,
          tradeNature: "simulation",
          simulationRunId: "run-a",
          ...(index === 1 ? { sourceReport } : {}),
        },
      })),
    };
    renderRecall(simulationEpisode, createRecallDocument(simulationEpisode, "2025-01-02T10:00:00.000Z"));

    await waitFor(() => expect(screen.getByTestId("tradingview-replay-notice")).toBeInTheDocument());
    expect(screen.getByText("TradingView · 模拟盘", { exact: true })).toBeInTheDocument();
    const notice = screen.getByTestId("tradingview-replay-notice");
    const runIdDisclosure = notice.querySelector("details");
    const runIdSummary = runIdDisclosure?.querySelector("summary");
    expect(runIdDisclosure).not.toBeNull();
    expect(runIdSummary).toHaveTextContent("运行标识");
    expect(runIdDisclosure).not.toHaveAttribute("open");
    fireEvent.click(runIdSummary!);
    expect(runIdDisclosure).toHaveAttribute("open");
    expect(notice.querySelector("code")).toHaveTextContent("run-a");
    expect(screen.queryByTestId("tradingview-source-report")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    await waitFor(() => expect(screen.getByTestId("tradingview-source-report")).toBeInTheDocument());
    expect(screen.getByTestId("tradingview-replay-notice")).toBeInTheDocument();
    expect(screen.getByTestId("tradingview-source-report")).toHaveTextContent("报告收益率4.5%");
    expect(screen.getByTestId("tradingview-source-report")).toHaveTextContent("持仓 K 线6");
  });

  it("pairs legacy TradingView exit fields with their own run only after reveal", async () => {
    const sample: TradeEpisode = {
      ...replayEpisode, tradeNature: "simulation", simulationRunId: "initial-run",
      executions: replayEpisode.executions.map((execution, index) => ({
        ...execution,
        source: {
          ...execution.source, tradeNature: "simulation", simulationRunId: "initial-run",
          ...(index === 1 ? {
            simulationRunId: "exit-run", simulationRole: "exit" as const,
            simulationReport: { "净损益 CNY": "4050", "回报 %": "6.52", "持续时间（K线）": "21" },
          } : {}),
        },
      })),
    };
    renderRecall(sample, createRecallDocument(sample, "2025-01-02T10:00:00.000Z"));
    const notice = await screen.findByTestId("tradingview-replay-notice");
    expect(notice).not.toHaveTextContent("exit-run");
    expect(screen.queryByTestId("tradingview-source-report")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    const report = await screen.findByTestId("tradingview-source-report");
    expect(report).toHaveTextContent("报告收益率6.52%");
    expect(report).toHaveTextContent("持仓 K 线21");
    expect(notice.querySelector("code")).toHaveTextContent("exit-run");
  });

  it("keeps hidden current drawings manageable without exposing future or other timeframe layers", async () => {
    const user = userEvent.setup();
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const drawing: NormalizedDrawing = {
      version: 2, id: "layer-current", episodeId: replayEpisode.id, name: "当前图层", tool: "trend-line",
      anchors: [{ time: replayCandles[0].time, price: 10 }, { time: replayCandles[1].time, price: 11 }],
      style: { color: "#2f80ed", lineWidth: 2, opacity: 1 }, zIndex: 0,
      hidden: false, locked: false, visibleOn: "all", stage: "during-replay",
      createdAtCursor: "2025-01-02T09:59:00.000Z",
    };
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockImplementation(async document => ({ ...document, revision: document.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository, undefined, undefined, [
      drawing,
      { ...drawing, id: "future", name: "未来图层", createdAtCursor: "2099-01-01T00:00:00.000Z" },
      { ...drawing, id: "other-timeframe", name: "其他周期", visibleOn: ["1W"] },
    ]);
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());
    const layersButton = screen.getByRole("button", { name: "打开图层管理" });
    await user.click(layersButton);
    const panel = screen.getByRole("region", { name: "绘图图层面板" });
    expect(within(panel).queryByRole("textbox", { name: "重命名未来图层" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("textbox", { name: "重命名其他周期" })).not.toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "隐藏当前图层" }));
    expect(within(panel).getByRole("button", { name: "显示当前图层" })).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "关闭绘图图层" }));
    expect(layersButton).toBeEnabled();
    await user.click(layersButton);
    await user.click(within(screen.getByRole("region", { name: "绘图图层面板" })).getByRole("button", { name: "显示当前图层" }));
    expect(within(screen.getByRole("region", { name: "绘图图层面板" })).getByRole("button", { name: "隐藏当前图层" })).toBeInTheDocument();
  });

  it("closes the drawing layer panel and leaves the chart frame available", async () => {
    const user = userEvent.setup();
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const drawing: NormalizedDrawing = {
      version: 2,
      id: "compact-panel-drawing",
      episodeId: replayEpisode.id,
      name: "紧凑面板绘图",
      tool: "trend-line",
      anchors: [
        { time: replayCandles[0].time, price: 10 },
        { time: replayCandles[1].time, price: 11 },
      ],
      style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
      zIndex: 0,
      hidden: false,
      locked: false,
      visibleOn: "all",
      stage: "during-replay",
      createdAtCursor: "2025-01-02T09:59:00.000Z",
    };
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockImplementation(async document => ({ ...document, revision: document.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository, undefined, undefined, [drawing]);
    await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument());

    const layersButton = screen.getByRole("button", { name: "打开图层管理" });
    expect(layersButton).toBeEnabled();
    await user.click(layersButton);
    const layerPanel = screen.getByRole("region", { name: "绘图图层面板" });
    expect(within(layerPanel).getByRole("textbox", { name: "重命名紧凑面板绘图" })).toBeInTheDocument();
    await user.click(within(layerPanel).getByRole("button", { name: "关闭绘图图层" }));

    expect(screen.queryByRole("region", { name: "绘图图层面板" })).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-replay-chart")).toBeVisible();
    expect(screen.getByRole("button", { name: "打开图层管理" })).toHaveAttribute("aria-pressed", "false");
  });

  function renderLayerWorkspace() {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const layerDrawing: NormalizedDrawing = {
      ...drawing,
      createdAtCursor: "2025-01-02T09:59:00.000Z",
    };
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockImplementation(async document => ({ ...document, revision: document.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository, undefined, undefined, [layerDrawing]);
  }

  it("closes the drawing layer panel on Escape even after focus falls to the body", async () => {
    const user = userEvent.setup();
    renderLayerWorkspace();
    await screen.findByTestId("mock-replay-chart");

    await user.click(screen.getByRole("button", { name: "打开图层管理" }));
    const panel = screen.getByRole("region", { name: "绘图图层面板" });
    const topMove = within(panel).getByRole("button", { name: "上移测试线" });
    expect(topMove).toBeDisabled();
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("region", { name: "绘图图层面板" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开图层管理" })).toHaveFocus();
  });

  it("closes on the first chart click without starting an underlying drawing gesture", async () => {
    const user = userEvent.setup();
    renderLayerWorkspace();
    const chart = await screen.findByTestId("mock-replay-chart");
    await user.click(screen.getByRole("button", { name: "打开图层管理" }));
    expect(screen.getByRole("region", { name: "绘图图层面板" })).toBeInTheDocument();

    chart.classList.add("lightweight-chart");
    const startGesture = vi.fn();
    chart.addEventListener("pointerdown", startGesture);
    await user.click(chart);
    expect(startGesture).not.toHaveBeenCalled();
    await user.click(chart);
    expect(startGesture).toHaveBeenCalledOnce();
    expect(screen.queryByRole("region", { name: "绘图图层面板" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "重命名测试线" })).not.toBeInTheDocument();
  });
});

describe("structured plan sidebar", () => {
  it("orders the post-review sidebar as compact summary, evaluation, then folded details", async () => {
    vi.spyOn(summaryModule, "useEvidenceSummary").mockReturnValue({ status: "ready", digest: "verified-digest", executionCount: replayEpisode.executions.length, retry: vi.fn(), reload: vi.fn() });
    let initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "post-review";
    initial.working.hasSeenFuture = true;
    initial = upsertRecallPlanDraft(initial, {
      id: "post-plan-draft",
      planId: "post-plan",
      decisionId: initial.decisions[0]?.id ?? "fill-1",
      kind: "initial",
      input: {
        ...emptyRecallPlanInput("USD"),
        direction: "long",
        entry: "10",
        initialStop: "9",
        targets: [{ id: "target-1", price: "13", quantity: null, ratio: null }],
        sizeInputValue: "1",
        resolvedQuantity: "1",
        sizing: undefined,
      },
      recordedPhase: "pre-entry",
      recordedAt: "2025-01-02T09:00:00.000Z",
      source: "retrospective",
      knowledgeCutoff: { cursor: "2025-01-02T09:00:00.000Z", executionCursor: NO_REVEALED_EXECUTIONS },
      hasSeenFuture: true,
    });
    renderRecall(replayEpisode, initial);
    await openPlanRecords();
    const sidebar = await waitFor(() => screen.getByRole("complementary", { name: "阶段计划" }));
    expect(sidebar.querySelector(".recall-plan-compact-summary")).not.toBeNull();
    expect(sidebar.querySelectorAll(".recall-plan-compact-summary > div")).toHaveLength(2);
    expect(sidebar.querySelector(".recall-plan-primary-content")).not.toBeNull();
    expect(sidebar.querySelectorAll(".recall-actual-metrics--compact > dl > div")).toHaveLength(4);
    expect(sidebar.querySelector(".recall-actual-metrics--compact")).toHaveTextContent("尚未平仓");
    const fullDetails = sidebar.querySelector(".recall-plan-secondary-content details");
    expect(fullDetails).not.toBeNull();
    expect((fullDetails as HTMLDetailsElement).open).toBe(false);
    expect(sidebar.querySelector(".recall-exit-evaluations")).not.toBeNull();
  });

  it("keeps the execution cutoff separate from the aligned market-axis cutoff", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    renderRecall(replayEpisode, initial);
    await waitFor(() => screen.getByRole("button", { name: "下一根 K 线" }));
    fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
    const cutoff = screen.getByLabelText(/行情时间/);
    expect(cutoff).toHaveTextContent("成交至");
    expect(cutoff).not.toHaveTextContent("仅日期");
  });

  it("captures a full post-review global summary and refits an offscreen same-timeframe viewport", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const lastCandle = replayCandles.at(-1)!;
    const postContext = {
      mode: "decision" as const,
      decisionId: "fill-3",
      drawings: [],
      timeframe: "1D" as const,
      cursor: lastCandle.knowledgeAt!,
      executionCursor: "fill-3",
      viewport: replayChartHarness.viewport,
    };
    initial.working = {
      ...initial.working,
      phase: "post-review",
      hasSeenFuture: true,
      // The global graph is intentionally still at the old pre-entry cutoff.
      cursor: replayCandles[0].knowledgeAt!,
      executionCursor: NO_REVEALED_EXECUTIONS,
      selectedDecisionId: "fill-3",
      editingContext: postContext,
      phaseContexts: { "post-review": postContext },
    };
    initial.snapshots = [
      ...replayEpisode.executions.map((execution, index) => ({
        ...retainedSnapshot(replayEpisode, execution.id),
        id: `snapshot-${index + 1}`,
      })),
      { ...retainedSnapshot(replayEpisode, "global"), id: "snapshot-global", decisionId: "global" },
    ];
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository);
    await waitFor(() => expect(screen.getByRole("button", { name: "更多" })).toBeInTheDocument());
    const offscreenViewport = {
      ...replayChartHarness.viewport,
      logicalRange: { from: replayCandles.length, to: replayCandles.length + 1 },
    };
    const fittedViewport = {
      ...replayChartHarness.viewport,
      logicalRange: { from: 0, to: replayCandles.length - 1 },
    };
    replayChartHarness.handle.getViewport.mockReturnValue(offscreenViewport);
    replayChartHarness.handle.capture.mockReset();
    replayChartHarness.handle.capture
      .mockResolvedValueOnce({ imageDataUrl: "data:image/png;base64,decision", viewport: replayChartHarness.viewport })
      .mockResolvedValueOnce({ imageDataUrl: "data:image/png;base64,global", viewport: fittedViewport });
    await completeFromMore();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });

    const saved = vi.mocked(repository.save).mock.calls.at(-1)![0];
    expect(replayChartHarness.handle.fitAll).toHaveBeenCalled();
    expect(saved.working.executionCursor).toBe("fill-3");
    expect(saved.working.cursor).toBe(lastCandle.knowledgeAt);
    expect(saved.working.phase).toBe("post-review");
    expect(saved.working.selectedDecisionId).toBe("global");
    expect(saved.working.phaseContexts?.["post-review"]).toMatchObject({ mode: "global", decisionId: "global", executionCursor: "fill-3", viewport: fittedViewport });
    const globalSnapshot = saved.snapshots.find(snapshot => snapshot.decisionId === "global");
    expect(globalSnapshot?.executionCursor).toBe("fill-3");
    expect(globalSnapshot?.cursor).toBe(lastCandle.knowledgeAt);
    expect(globalSnapshot?.viewport).toEqual(fittedViewport);
  });

  it("uses the same post-review full-history boundary when completion starts from global", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    const lastCandle = replayCandles.at(-1)!;
    const postContext = {
      mode: "decision" as const,
      decisionId: "fill-3",
      drawings: [],
      timeframe: "1D" as const,
      cursor: lastCandle.knowledgeAt!,
      executionCursor: "fill-3",
      viewport: replayChartHarness.viewport,
    };
    initial.working = {
      ...initial.working,
      phase: "post-review",
      hasSeenFuture: true,
      cursor: replayCandles[0].knowledgeAt!,
      executionCursor: NO_REVEALED_EXECUTIONS,
      // B keeps the decision navigator collapsed on the chart edge; seed the
      // same global selection directly so this test focuses on completion's
      // post-review boundary rather than navigator presentation.
      selectedDecisionId: "global",
      editingContext: postContext,
      phaseContexts: { "post-review": postContext },
    };
    initial.snapshots = [
      ...replayEpisode.executions.map((execution, index) => ({
        ...retainedSnapshot(replayEpisode, execution.id),
        id: `global-path-snapshot-${index + 1}`,
        executionCursor: execution.id,
        phase: "holding" as const,
      })),
    ];
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(replayEpisode, initial, repository);
    await completeFromMore();
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });

    const saved = vi.mocked(repository.save).mock.calls.at(-1)![0];
    expect(saved.working.phase).toBe("post-review");
    expect(saved.working.executionCursor).toBe("fill-3");
    expect(saved.snapshots.find(snapshot => snapshot.decisionId === "global")?.phase).toBe("post-review");
  });

  it("freezes full-history metrics and manual evidence for a decision completion while keeping Text ownership", async () => {
    const lastCandle = replayCandles.at(-1)!;
    const initialText = { ...drawing, id: "global-text", tool: "text" as const, text: "全局说明", textRevision: 1, recallOwnerId: "global" };
    const decisionText = { ...drawing, id: "decision-text", tool: "text" as const, text: "决策说明", textRevision: 1, recallOwnerId: "completion-close" };
    let initial = createRecallDocument(completionEpisode, "2025-01-02T10:00:00.000Z");
    initial = upsertRecallPlanDraft(initial, {
      id: "completion-plan-draft",
      planId: "completion-plan",
      decisionId: "completion-entry",
      kind: "initial",
      input: {
        ...emptyRecallPlanInput("USD"),
        direction: "long",
        entry: "10",
        initialStop: "8",
        targets: [{ id: "target-1", price: "16", quantity: null, ratio: null }],
        sizeInputValue: "10",
        resolvedQuantity: "10",
        sizing: undefined,
      },
      recordedPhase: "pre-entry",
      recordedAt: "2025-01-02T09:00:00.000Z",
      source: "retrospective",
      knowledgeCutoff: { cursor: "2025-01-02T09:00:00.000Z", executionCursor: NO_REVEALED_EXECUTIONS },
      hasSeenFuture: false,
    });
    initial.snapshots = [
      ...completionEpisode.executions.map((execution, index) => ({
        ...retainedSnapshot(completionEpisode, execution.id),
        id: `completion-snapshot-${index + 1}`,
        executionCursor: execution.id,
        phase: "holding" as const,
      })),
      { ...retainedSnapshot(completionEpisode, "global"), id: "completion-global", decisionId: "global", executionCursor: NO_REVEALED_EXECUTIONS },
    ];
    initial = upsertRecallManualEvaluationDraft(initial, {
      id: "completion-manual-draft",
      evaluationId: "completion-manual",
      target: { scope: "episode", decisionId: null },
      tags: ["analysis"],
      tagDictionaryVersion: "manual-v1",
      evidence: [{ kind: "snapshot", snapshotId: "completion-global" }],
      source: "manual-retrospective",
      recordedBy: "user",
      recordedPhase: "post-review",
      recordedAt: "2025-01-02T11:00:00.000Z",
      knowledgeCutoff: { cursor: lastCandle.knowledgeAt!, executionCursor: "completion-close" },
      hasSeenFuture: true,
    });
    const postContext = {
      mode: "decision" as const,
      decisionId: "completion-close",
      drawings: [decisionText],
      timeframe: "15m" as const,
      cursor: lastCandle.knowledgeAt!,
      executionCursor: "completion-close",
      viewport: replayChartHarness.viewport,
    };
    initial.working = {
      ...initial.working,
      phase: "post-review",
      hasSeenFuture: true,
      timeframe: "1D",
      cursor: replayCandles[0].knowledgeAt!,
      executionCursor: NO_REVEALED_EXECUTIONS,
      selectedDecisionId: "completion-close",
      drawings: [initialText],
      editingContext: postContext,
      phaseContexts: { "post-review": postContext },
    };
    let persisted: RecallDocument | null = null;
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => {
        const saved = structuredClone(value);
        retainRecallActualMetrics(undefined, saved);
        persisted = saved;
        return { ...saved, revision: saved.revision + 1 };
      }),
      fetch: vi.fn(),
    };
    renderRecall(completionEpisode, initial, repository);
    await waitFor(() => expect(screen.getByRole("button", { name: "更多" })).toBeInTheDocument());
    await completeFromMore();
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });

    const saved = persisted!;
    const globalSnapshot = saved.snapshots.find(snapshot => snapshot.decisionId === "global");
    const globalBundle = saved.retainedBundles?.find(bundle => bundle.snapshotId === globalSnapshot?.id);
    expect(saved.working.phase).toBe("post-review");
    expect(saved.working.drawings).toEqual([initialText]);
    expect(saved.working.decisionDrafts?.find(draft => draft.decisionId === "completion-close")?.drawings).toEqual([decisionText]);
    expect(replayChartHarness.handle.fitAll).toHaveBeenCalled();
    expect(saved.working.phaseContexts?.["post-review"]).toMatchObject({
      mode: "global",
      decisionId: "global",
      timeframe: "1D",
      executionCursor: "completion-close",
      cursor: lastCandle.knowledgeAt,
      viewport: replayChartHarness.viewport,
    });
    expect(globalSnapshot).toMatchObject({ phase: "post-review", executionCursor: "completion-close", cursor: lastCandle.knowledgeAt });
    expect(globalBundle?.captureContext).toMatchObject({ phase: "post-review", executionCursor: "completion-close", cursor: lastCandle.knowledgeAt });
    expect(globalBundle?.manualEvaluationRevisionIds).toHaveLength(1);
    expect(globalBundle?.actualMetrics?.executionIds).toEqual(completionEpisode.executions.map(execution => execution.id));
    expect(globalBundle?.actualMetrics?.metrics.netPnl.value).not.toBeNull();

    const reopened = structuredClone(saved);
    cleanup();
    renderRecall(completionEpisode, reopened, {
      load: vi.fn().mockResolvedValue(reopened),
      save: vi.fn().mockResolvedValue({ ...reopened, revision: reopened.revision + 1 }),
      fetch: vi.fn(),
    });
    await openTradeList();
    await waitFor(() => expect(phaseControl()).toHaveValue("post-review"));
    expect(document.querySelector(".recall-nav-item.global")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "completion-close");
  });

  it("keeps holding secondary details folded while retaining the revision entry", async () => {
    const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "holding";
    renderRecall(replayEpisode, initial);
    await openPlanRecords();
    const sidebar = await waitFor(() => screen.getByRole("complementary", { name: "阶段计划" }));
    const details = sidebar.querySelector(".recall-plan-secondary-content details");
    expect(details).toBeInstanceOf(HTMLDetailsElement);
    expect((details as HTMLDetailsElement).open).toBe(false);
    expect(details).toHaveTextContent("计划修订与来源详情");
  });

  it("keeps the post-review manual tag entry available when an episode has no exits", async () => {
    const openEpisode: TradeEpisode = {
      ...episode,
      status: "open",
      endedAt: undefined,
      remainingQuantity: "1",
    };
    const initial = createRecallDocument(openEpisode, "2025-01-02T10:00:00.000Z");
    initial.working.phase = "post-review";
    initial.working.hasSeenFuture = true;
    renderRecall(openEpisode, initial);
    await openPlanRecords();

    expect(await screen.findByRole("group", { name: "人工回合标签" })).toBeInTheDocument();
    expect(screen.getByText("暂无可确认的退出决策")).toBeInTheDocument();
    const positionTag = screen.getByRole("checkbox", { name: "仓位" });
    fireEvent.click(positionTag);
    expect(positionTag).toBeChecked();
  });

  it("adjusts holding prices without replacing the retained initial risk", async () => {
    let initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    initial = upsertRecallPlanDraft(initial, {
      id: "initial-draft", planId: "initial-plan", decisionId: initial.decisions[0].id, kind: "initial",
      input: { ...emptyRecallPlanInput("USD"), sizing: undefined, direction: "long", entry: "10", initialStop: "8", targets: [{ id: "target-1", price: "14", quantity: null, ratio: null }], sizeInputValue: "1", resolvedQuantity: "1" },
      recordedPhase: "pre-entry", recordedAt: "2025-01-02T09:00:00.000Z", source: "retrospective",
      knowledgeCutoff: { cursor: "2025-01-02T09:00:00.000Z", executionCursor: "__recall_before_first_execution__" }, hasSeenFuture: false,
    });
    initial.snapshots = [{ ...retainedSnapshot(episode), phase: "holding" }];
    initial = freezeRecallSnapshotBundle(initial, "snapshot-1", { bundleId: "initial-bundle", retainedAt: "2025-01-02T10:20:00.000Z", episode });
    initial.working.phase = "holding";
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(episode, initial, repository);
    await openPlanSecondaryDetails();
    fireEvent.change(await screen.findByLabelText("修订理由"), { target: { value: "结构收紧" } });
    fireEvent.click(screen.getByRole("button", { name: "调整持仓计划" }));
    fireEvent.change(await screen.findByLabelText("初始止损"), { target: { value: "9" } });
    expect(replayChartHarness.lastProps?.planLinesEditable).toBe(true);
    act(() => replayChartHarness.lastProps?.onPlanPriceChange?.("stop", "9.5"));
    await waitFor(() => expect(screen.getByLabelText("初始止损")).toHaveValue("9.5"));
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });
    const saved = vi.mocked(repository.save).mock.calls.at(-1)![0];
    expect(saved.plans?.drafts[0].input.initialStop).toBe("9.5");
    expect(saved.plans?.versions[0].input.initialStop).toBe("8");
    expect(saved.plans?.riskBaselines.map(baseline => baseline.amount)).toEqual(["2"]);

    const sidebar = screen.getByRole("complementary", { name: "阶段计划" });
    const details = sidebar.querySelector(".recall-plan-secondary-content details");
    const summary = details?.querySelector("summary");
    if (!(details instanceof HTMLDetailsElement) || !summary) throw new Error("Plan secondary disclosure is missing");
    fireEvent.click(summary);
    expect(details.open).toBe(false);
    act(() => replayChartHarness.lastProps?.onPlanPriceSelect?.("stop"));
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(screen.getByLabelText("初始止损"));
  });

  it("keeps independent exit edits and blocks retention while another exit has an incomplete reason", async () => {
    const exitEpisode: TradeEpisode = {
      ...episode, executions: [
        { ...episode.executions[0], quantity: "1000", price: "56" },
        { ...episode.executions[0], id: "exit-1", side: "sell", quantity: "600", price: "64", executedAt: "2025-01-02T10:16:00.000Z" },
        { ...episode.executions[0], id: "exit-2", side: "sell", quantity: "400", price: "61", executedAt: "2025-01-02T10:31:00.000Z" },
      ],
    };
    const initial = createRecallDocument(exitEpisode, "2025-01-02T10:00:00.000Z");
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(exitEpisode, initial, repository);
    fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "post-review" } });
    const postReviewDialog = await screen.findByRole("dialog");
    fireEvent.click(within(postReviewDialog).getByRole("button", { name: "进入事后复盘" }));
    await openPlanRecords();
    fireEvent.click(await screen.findByRole("radio", { name: "是" }));
    fireEvent.change(screen.getByLabelText("退出原因"), { target: { value: "other" } });
    fireEvent.change(screen.getByLabelText("退出决策"), { target: { value: "exit-2" } });
    fireEvent.click(screen.getByRole("radio", { name: "否" }));
    await openPlanRecords();
    fireEvent.click(screen.getByRole("button", { name: "保存快照" }));
    await waitFor(() => expect(screen.getAllByRole("alert").some(node => node.textContent?.includes("请先修正结构化记录"))).toBe(true));
    expect(replayChartHarness.handle.capture).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("退出决策"), { target: { value: "exit-1" } });
    expect(screen.getByRole("radio", { name: "是" })).toBeChecked();
    fireEvent.change(screen.getByLabelText("其他原因说明"), { target: { value: "调低风险敞口" } });
    await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });
    const saved = vi.mocked(repository.save).mock.calls.at(-1)![0];
    expect(saved.exitEvaluations?.drafts.map(draft => [draft.decisionId, draft.earlyExit]).sort()).toEqual([["exit-1", "yes"], ["exit-2", "no"]]);
  });

  it("saves a dragged entry price through the same plan as the numeric field", async () => {
    const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    const repository: RecallRepository = {
      load: vi.fn().mockResolvedValue(initial),
      save: vi.fn().mockImplementation(async value => ({ ...value, revision: value.revision + 1 })),
      fetch: vi.fn(),
    };
    renderRecall(episode, initial, repository);
    fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
    await openPlanRecords();
    fireEvent.change(await screen.findByLabelText("计划入场"), { target: { value: "10" } });
    expect(replayChartHarness.lastProps?.planLinesEditable).toBe(true);
    expect(replayChartHarness.lastProps?.onPlanPriceChange).toBeTypeOf("function");
    act(() => replayChartHarness.lastProps?.onPlanPriceChange?.("entry", "11"));
    expect(screen.getByLabelText("计划入场")).toHaveValue("11");
    await waitFor(() => expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({ plans: expect.objectContaining({ drafts: [expect.objectContaining({ input: expect.objectContaining({ entry: "11" }) })] }) }),
      expect.anything(),
    ), { timeout: 2500 });
  });

  it("keeps invalid price text across closing and blocks capturing the stale valid draft", async () => {
    const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    renderRecall(episode, initial);
    fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
    await openPlanRecords();
    await screen.findByLabelText("计划入场");
    fireEvent.change(screen.getByLabelText("计划入场"), {target:{value:"10"}});
    fireEvent.change(screen.getByLabelText("计划入场"), {target:{value:"10oops"}});
    expect(document.querySelector(".recall-status")).toHaveTextContent("未提交");
    expect(document.querySelector(".recall-status")).not.toHaveTextContent("已保存");
    await openPlanRecords();
    expect(screen.getByLabelText("计划入场")).toHaveValue("10oops");
    fireEvent.click(screen.getByRole("button",{name:"保存快照"}));
    await waitFor(()=>expect(screen.getAllByRole("alert").some(node=>node.textContent?.includes("请先修正计划输入"))).toBe(true));
    expect(replayChartHarness.handle.capture).not.toHaveBeenCalled();
  });

  it("protects browser unload while invalid local input is pending", async () => {
    renderRecall(episode, createRecallDocument(episode, "2025-01-02T10:00:00.000Z"));
    fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
    await openPlanRecords();
    fireEvent.change(await screen.findByLabelText("计划入场"), { target: { value: "10oops" } });
    const beforeUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(beforeUnload);
    expect(beforeUnload.defaultPrevented).toBe(true);
  });

  it("carries accepted capture stamps into a newer local edit without replacing a newer capture", () => {
    const original = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
    original.snapshots = [retainedSnapshot(episode)];
    const captured = freezeRecallSnapshotBundle(original, "snapshot-1", {bundleId:"bundle-1",retainedAt:"2025-01-02T10:01:00.000Z",episode});
    const saved = structuredClone(captured);
    saved.revision = 1;
    saved.retainedBundles![0].documentRevision = 1;
    const local = freezeRecallSnapshotBundle(captured, "snapshot-1", {bundleId:"bundle-2",retainedAt:"2025-01-02T10:02:00.000Z",episode});
    local.working.drawings = [drawing];
    const reconciled = reconcileRecallSaveResponse(local, saved, 1, 2);
    expect(reconciled.document.retainedBundles?.map(bundle=>bundle.documentRevision)).toEqual([1,0]);
    expect(reconciled.document.snapshots[0].retainedBundleId).toBe("bundle-2");
    expect(reconciled.document.working.drawings).toEqual([drawing]);
    expect(reconciled.dirty).toBe(true);
  });
});

it("shows the entry plan on exit selection but does not inject it into a legacy snapshot", async () => {
  let initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
  initial = upsertRecallPlanDraft(initial, {
    id: "draft-1", planId: "plan-1", decisionId: initial.decisions[0].id,
    kind: "initial", input: {...emptyRecallPlanInput("USD"),entry:"123.45"},
    source: "retrospective", recordedPhase: "pre-entry", recordedAt: "2025-01-02T10:00:00.000Z",
    knowledgeCutoff: {cursor: initial.working.cursor,executionCursor:initial.working.executionCursor},hasSeenFuture:false,
  });
  initial.snapshots=[retainedSnapshot(replayEpisode)];
  initial.working.selectedDecisionId = initial.decisions.at(-1)!.id;
  initial.working.phase = "post-review";
  renderRecall(replayEpisode, initial);
  expect(await screen.findByText("123.45")).toBeInTheDocument();
  await openAllSnapshotRecords();
  fireEvent.click(screen.getByRole("button",{name:"编辑决策 1快照"}));
  expect(await screen.findByText("原计划未记录")).toBeInTheDocument();
  expect(screen.queryByText("123.45")).not.toBeInTheDocument();
});

it("autosaves a representative stage selection through the existing repository", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.snapshots = [{...retainedSnapshot(episode),phase:"holding"}];
  initial.working.cursor = initial.snapshots[0].cursor;
  initial.working.executionCursor = initial.snapshots[0].executionCursor;
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi.fn().mockImplementation(async document=>({...document,revision:document.revision+1})),
    fetch:vi.fn(),
  };
  renderRecall(episode,initial,repository);
  await waitFor(() => expect(screen.getByRole("button", { name: "更多" })).toBeInTheDocument());
  await openStoryboard();
  fireEvent.change(await screen.findByLabelText("持仓过程代表快照"),{target:{value:"snapshot-1"}});
  await waitFor(()=>expect(repository.save).toHaveBeenCalledWith(expect.objectContaining({storyboard:{holding:{snapshotId:"snapshot-1"}}}),expect.anything()),{timeout:2500});
});

it("keeps a server-stamped capture when Text changes during its save", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  let resolveCapture!: (value: { imageDataUrl: string; viewport: typeof replayChartHarness.viewport }) => void;
  const pendingCapture = new Promise<{ imageDataUrl: string; viewport: typeof replayChartHarness.viewport }>(resolve => {
    resolveCapture = resolve;
  });
  replayChartHarness.handle.capture.mockReturnValueOnce(pendingCapture);
  let resolveFirst!: (document: RecallDocument) => void;
  let submitted!: RecallDocument;
  let guard: (() => Promise<boolean>) | null = null;
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi.fn().mockImplementationOnce((document: RecallDocument) => {
      submitted = structuredClone(document);
      return new Promise<RecallDocument>(resolve => { resolveFirst = resolve; });
    }).mockImplementation(async (document: RecallDocument) => {
      expect(document.retainedBundles?.[0].documentRevision).toBe(1);
      expect(document.revision).toBe(1);
      return {...document,revision:2};
    }),
    fetch: vi.fn(),
  };
  renderRecall(episode,initial,repository,next=>{guard=next;});
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-1"));
  fireEvent.click(await screen.findByRole("button",{name:"保存快照"}));
  await act(async () => {
    resolveCapture({ imageDataUrl: "data:image/png;base64,AA==", viewport: replayChartHarness.viewport });
    await pendingCapture;
  });
  await openAllSnapshotRecords();
  await screen.findByRole("button",{name:"编辑决策 1快照"});
  let first!: Promise<boolean>;
  act(()=>{first=guard!();});
  await waitFor(()=>expect(repository.save).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button",{name:"add drawing"}));
  let queued!: Promise<boolean>;
  act(()=>{queued=guard!();});
  await act(async()=>{
    resolveFirst({...submitted,revision:1,retainedBundles:submitted.retainedBundles?.map(bundle=>({...bundle,documentRevision:1}))});
    await first;
    await queued;
  });
  expect(await queued).toBe(true);
  const last = vi.mocked(repository.save).mock.calls.at(-1)![0];
  expect(last.working.drawings).toHaveLength(1);
  expect(last.retainedBundles?.[0].documentRevision).toBe(1);
});

it("reopens the later entry's own frozen plan instead of the first bundled entry plan", async () => {
  let initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
  for (const [index, decision] of initial.decisions.slice(0,2).entries()) {
    initial = upsertRecallPlanDraft(initial, {
      id:`draft-${index}`,planId:`plan-${index}`,decisionId:decision.id,kind:"initial",
      input:{...emptyRecallPlanInput("USD"),entry:index===0?"111.11":"222.22"},
      source:"retrospective",recordedPhase:"pre-entry",recordedAt:"2025-01-02T10:00:00.000Z",
      knowledgeCutoff:{cursor:"2025-01-02T09:00:00.000Z",executionCursor:"__recall_before_first_execution__"},hasSeenFuture:false,
    });
  }
  const owner = initial.decisions[1].id;
  initial.snapshots=[{...retainedSnapshot(replayEpisode,owner),phase:"holding",cursor:"2025-01-02T10:30:00.000Z",executionCursor:"fill-2"}];
  initial.working.cursor = initial.snapshots[0].cursor;
  initial.working.executionCursor = initial.snapshots[0].executionCursor;
  initial=freezeRecallSnapshotBundle(initial,"snapshot-1",{bundleId:"two-entry-bundle",retainedAt:"2025-01-02T10:30:00.000Z",episode:replayEpisode});
  expect(initial.retainedBundles![0].planVersionIds).toHaveLength(2);
  // Current associations deliberately disagree: historical owner identity wins.
  initial.planAssociations=initial.plans!.versions.map(version=>({planId:version.planId,decisionId:initial.decisions[0].id,status:"linked"}));
  renderRecall(replayEpisode,initial);
  await waitFor(() => expect(screen.getByRole("button", { name: "更多" })).toBeInTheDocument());
  await openAllSnapshotRecords();
  fireEvent.click(await screen.findByRole("button",{name:"编辑决策 2快照"}));
  expect(await screen.findByText("222.22")).toBeInTheDocument();
  expect(screen.queryByText("111.11")).not.toBeInTheDocument();
});

it("coalesces queued leave saves already acknowledged by the first save", async () => {
  const initial=createRecallDocument(episode,"2025-01-02T10:00:00.000Z");
  let resolve!: (document:RecallDocument)=>void;
  let submitted!:RecallDocument;
  let guard:(()=>Promise<boolean>)|null=null;
  const repository:RecallRepository={load:vi.fn().mockResolvedValue(initial),fetch:vi.fn(),save:vi.fn().mockImplementation((document:RecallDocument)=>{submitted=document;return new Promise<RecallDocument>(done=>{resolve=done;});})};
  renderRecall(episode,initial,repository,next=>{guard=next;});
  fireEvent.click(await screen.findByRole("button",{name:"add drawing"}));
  let first!:Promise<boolean>,second!:Promise<boolean>;
  act(()=>{first=guard!();second=guard!();});
  await waitFor(()=>expect(repository.save).toHaveBeenCalledTimes(1));
  await act(async()=>{resolve({...submitted,revision:1});await first;await second;});
  expect(repository.save).toHaveBeenCalledTimes(1);
  expect(await second).toBe(true);
});

it("serializes finalization with an autosave scheduled while chart capture is pending", async () => {
  vi.useFakeTimers();
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.snapshots = [retainedSnapshot(episode)];
  let releaseCapture!: (value: {imageDataUrl: string; viewport: typeof replayChartHarness.viewport}) => void;
  replayChartHarness.handle.capture.mockImplementationOnce(() => new Promise(resolve => { releaseCapture = resolve; }));
  let revision = 0;
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial), fetch: vi.fn(),
    save: vi.fn().mockImplementation(async (document: RecallDocument, options?: {expectedRevision: number; finalize?: boolean}) => {
      if (options?.expectedRevision !== revision) throw new RecallRepositoryError(409, "revision-conflict", "Stale completion revision");
      revision += 1;
      return {...document, revision};
    }),
  };
  renderRecall(episode, initial, repository);
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(screen.getByRole("button", {name: "add drawing"}));
  fireEvent.click(await openCompletionConfirmation());
  await act(async () => { await Promise.resolve(); });
  expect(replayChartHarness.handle.capture).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => {
    releaseCapture({imageDataUrl: "data:image/png;base64,AA==", viewport: replayChartHarness.viewport});
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(screen.queryByText("Stale completion revision")).not.toBeInTheDocument();
  expect(screen.getByText("已完成", { exact: true })).toBeInTheDocument();
  expect(vi.mocked(repository.save).mock.calls.some(([, options]) => options?.finalize)).toBe(true);
  expect(repository.save).toHaveBeenCalledTimes(1);
});

it("keeps a plan edit made during the final save dirty and saves it after the frozen formal candidate", async () => {
  vi.useFakeTimers();
  let initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = "holding";
  initial.snapshots = [retainedSnapshot(episode)];
  initial = upsertRecallPlanDraft(initial, {
    id: "draft-1", planId: "plan-1", decisionId: initial.decisions[0].id, kind: "initial",
    input: {...emptyRecallPlanInput("USD"), entry: "10"}, source: "retrospective", recordedPhase: "pre-entry",
    recordedAt: "2025-01-02T10:00:00.000Z", knowledgeCutoff: {cursor: initial.working.cursor, executionCursor: initial.working.executionCursor}, hasSeenFuture: false,
  });
  initial = freezeRecallPlanDraft(initial, "draft-1", {versionId: "initial-version", riskBaselineId: "initial-risk", retainedAt: "2025-01-02T10:00:00.000Z"});
  initial = createRecallPlanRevision(initial, {planId: "plan-1", kind: "adjustment", reason: "调整执行价格", id: "adjustment", recordedAt: "2025-01-02T10:00:00.000Z", recordedPhase: "holding", knowledgeCutoff: {cursor: initial.working.cursor, executionCursor: initial.working.executionCursor}, hasSeenFuture: false});
  let releaseFinalize!: () => void;
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial), fetch: vi.fn(),
    save: vi.fn().mockImplementation(async (document: RecallDocument, options?: {finalize?: boolean}) => {
      const saved = {...document, revision: document.revision + 1};
      if (options?.finalize) {
        await new Promise<void>(resolve => { releaseFinalize = resolve; });
        saved.retainedBundles = saved.retainedBundles?.map(bundle => ({...bundle, documentRevision: saved.revision}));
        const formal = {...saved};
        delete formal.lastCompleted;
        saved.lastCompleted = {...formal, status: "completed", completedAt: formal.completedAt ?? "2025-01-02T10:30:00.000Z"};
      }
      return saved;
    }),
  };
  renderRecall(episode, initial, repository);
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(await openCompletionConfirmation());
  await act(async () => { await Promise.resolve(); });
  await openPlanSecondaryDetails();
  const entryField = screen.getByLabelText("计划入场");
  fireEvent.change(entryField, {target: {value: "11"}});
  await act(async () => {
    releaseFinalize();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(screen.getByText(/有草稿修改/)).toBeInTheDocument();
  const formal = vi.mocked(repository.save).mock.calls[0][0];
  expect(formal.plans?.drafts[0].input.entry).toBe("10");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(repository.save).toHaveBeenCalledTimes(2);
  const [draft, options] = vi.mocked(repository.save).mock.calls[1];
  expect(options?.finalize).not.toBe(true);
  expect(draft.plans?.drafts[0].input.entry).toBe("11");
  expect(draft.lastCompleted?.plans?.drafts[0].input.entry).toBe("10");
  expect(draft.retainedBundles).toHaveLength(1);
  expect(draft.retainedBundles![0].documentRevision).toBe(1);
  expect(draft.plans?.versions.map(version => version.id)).toEqual(formal.plans?.versions.map(version => version.id));
  expect(() => validateRecallDocument(draft)).not.toThrow();
  expect(() => confirmRecallRetainedState(draft.lastCompleted, draft, episode, 2)).not.toThrow();
});

it("preserves newer local edits and blocks leaving on a genuine external revision conflict", async () => {
  // Isolate explicit leave guards from the independent 1000ms autosave path.
  vi.useFakeTimers();
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  let guard: (() => Promise<boolean>) | null = null;
  let action = "initial-load";
  const submissions: {action: string; snapshots: number; drawings: number; revision: number; expectedRevision: number}[] = [];
  let releaseCapture!: (value: {imageDataUrl: string; viewport: typeof replayChartHarness.viewport}) => void;
  replayChartHarness.handle.capture.mockImplementationOnce(() => new Promise(resolve => {releaseCapture = resolve;}));
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial), fetch: vi.fn(),
    save: vi.fn().mockImplementation(async (document: RecallDocument, options: {expectedRevision: number}) => {
      submissions.push({action, snapshots: document.snapshots.length, drawings: document.working.drawings.length,
        revision: document.revision, expectedRevision: options.expectedRevision});
      if (action === "save-drawing-before-capture") return {...document, revision: 1};
      throw new RecallRepositoryError(409, "revision-conflict", "External edit");
    }),
  };
  renderRecall(episode, initial, repository, next => { guard = next; });
  await act(async () => {await Promise.resolve();});
  fireEvent.click(screen.getByRole("button", {name: "add drawing"}));
  action = "save-drawing-before-capture";
  await act(async () => { expect(await guard!()).toBe(true); });
  expect(submissions).toEqual([{action, snapshots: 0, drawings: 1, revision: 0, expectedRevision: 0}]);
  action = "capture-pending";
  fireEvent.click(screen.getByRole("button", {name: "保存快照"}));
  expect(replayChartHarness.handle.capture).toHaveBeenCalledTimes(1);
  expect(repository.save).toHaveBeenCalledTimes(1);
  await act(async () => {
    releaseCapture({imageDataUrl: "data:image/png;base64,AA==", viewport: replayChartHarness.viewport});
  });
  await openAllSnapshotRecords();
  expect(screen.getByRole("button", {name: "编辑决策 1快照"})).toBeInTheDocument();
  action = "leave-after-completed-capture";
  await act(async () => { expect(await guard!()).toBe(false); });
  expect(screen.getByText("版本冲突 · 当前编辑已保留")).toBeInTheDocument();
  expect(screen.getByRole("button", {name: "编辑决策 1快照"})).toBeInTheDocument();
  expect(submissions).toEqual([
    {action: "save-drawing-before-capture", snapshots: 0, drawings: 1, revision: 0, expectedRevision: 0},
    {action: "leave-after-completed-capture", snapshots: 1, drawings: 1, revision: 1, expectedRevision: 1},
  ]);
});

it("reloads server plan input after a conflict instead of reusing the stale local overlay", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = "pre-entry";
  initial.plans = {
    drafts: [{
      id: "initial-draft",
      planId: "initial-plan",
      decisionId: initial.decisions[0].id,
      kind: "initial",
      input: applyRecallSizing({ ...emptyRecallPlanInput("USD"), direction: "long", entry: "10", initialStop: "8", targets: [{ id: "target-1", price: "14", quantity: null, ratio: null }], sizeInputValue: "1100" }),
      recordedPhase: "pre-entry",
      recordedAt: "2025-01-02T09:00:00.000Z",
      source: "retrospective",
      knowledgeCutoff: { cursor: "2025-01-02T09:00:00.000Z", executionCursor: NO_REVEALED_EXECUTIONS },
      hasSeenFuture: false,
    }],
    versions: [],
    riskBaselines: [],
  };
  initial.planAssociations = [{ planId: "initial-plan", decisionId: initial.decisions[0].id, status: "linked" }];
  const server = structuredClone(initial);
  server.revision = 1;
  server.plans!.drafts[0].input = applyRecallSizing({ ...server.plans!.drafts[0].input, sizeInputValue: "1200" });
  const reloadResponse = Promise.withResolvers<RecallDocument>();
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValueOnce(initial).mockReturnValue(reloadResponse.promise),
    fetch: vi.fn(),
    save: vi.fn()
      .mockRejectedValueOnce(new RecallRepositoryError(409, "revision-conflict", "External edit"))
      .mockImplementation(async (document: RecallDocument) => ({ ...document, revision: document.revision + 1 })),
  };

  const rendered = renderRecall(episode, initial, repository);
  fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
  const quantity = await screen.findByLabelText("计划数量");
  expect(quantity).toHaveValue("1100");
  fireEvent.change(quantity, { target: { value: "1300" } });
  await waitFor(() => expect(repository.save).toHaveBeenCalled(), { timeout: 2500 });
  const reload = await screen.findByRole("button", { name: "重新载入" });
  fireEvent.click(reload);
  expect(screen.getByRole("dialog")).toHaveTextContent("重新载入将用服务端版本");
  fireEvent.click(screen.getByRole("dialog").querySelector("button")!);
  expect(quantity).toHaveValue("1300");
  expect(repository.load).toHaveBeenCalledTimes(1);
  fireEvent.click(reload);
  fireEvent.click(screen.getByRole("dialog", { name: "确认操作" }).querySelector("button.primary")!);

  await waitFor(() => expect(repository.load).toHaveBeenCalledTimes(2));
  // Quotes can arrive after the discard confirmation but before the server draft.
  rendered.refreshCandles();
  await act(async () => reloadResponse.resolve(server));
  await waitFor(() => expect(screen.getByLabelText("计划数量")).toHaveValue("1200"));
  expect(repository.load).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText("计划数量"), { target: { value: "1300" } });
  fireEvent.change(screen.getByLabelText("计划入场"), { target: { value: "11" } });
  await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(2), { timeout: 2500 });
  const [saved] = vi.mocked(repository.save).mock.calls.at(-1)!;
  expect(saved.plans?.drafts[0].input).toMatchObject({
    sizeInputValue: "1300",
    resolvedQuantity: "1300",
    entry: "11",
  });
  expect(screen.getByLabelText("计划数量")).toHaveValue("1300");
});

it("does not rebase a new episode onto an accepted save from another episode", async () => {
  const otherEpisode = {...episode, id: "episode-other"};
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const other = createRecallDocument(otherEpisode, "2025-01-02T10:00:00.000Z");
  let guard: (() => Promise<boolean>) | null = null;
  const repository: RecallRepository = {
    load: vi.fn().mockImplementation(async id => id === episode.id ? initial : other),
    fetch: vi.fn(),
    save: vi.fn().mockImplementation(async (document: RecallDocument) => ({...document, revision: document.revision + 1})),
  };
  const onGuard = (next: typeof guard) => { guard = next; };
  const view = (selected: TradeEpisode) => <RecallWorkspace
    episode={selected} episodes={[episode, otherEpisode]} instrument={selected.instrument}
    instruments={[{...selected.instrument, market: "US"}]} timeframeAvailability={availability}
    importedTimelineCandles={replayCandles} candlesByTimeframe={{"15m": replayCandles, "1D": replayCandles, "1W": replayCandles}}
    settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()}
    onSettingsChange={vi.fn()} onLeaveGuardChange={onGuard}
  />;
  const rendered = render(view(episode));
  fireEvent.click(await screen.findByRole("button", {name: "add drawing"}));
  await act(async () => { expect(await guard!()).toBe(true); });
  rendered.rerender(view(otherEpisode));
  await waitFor(() => expect(repository.load).toHaveBeenCalledWith(otherEpisode.id));
  fireEvent.click(await screen.findByRole("button", {name: "add drawing"}));
  await act(async () => { expect(await guard!()).toBe(true); });
  const [submitted, options] = vi.mocked(repository.save).mock.calls.at(-1)!;
  expect(submitted.episodeId).toBe(otherEpisode.id);
  expect(submitted.revision).toBe(0);
  expect(options?.expectedRevision).toBe(0);
});

it("leaves loading when market hydration restores the current draft after a cancelled episode load", async () => {
  const otherEpisode = {...episode, id: "episode-other"};
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValueOnce(initial).mockImplementation(() => new Promise(() => {})),
    fetch: vi.fn(), save: vi.fn(),
  };
  const view = (selected: TradeEpisode, candles = replayCandles) => <RecallWorkspace
    episode={selected} episodes={[episode, otherEpisode]} instrument={selected.instrument}
    instruments={[{...selected.instrument, market: "US"}]} timeframeAvailability={availability}
    importedTimelineCandles={candles} candlesByTimeframe={{"15m": candles, "1D": candles, "1W": candles}}
    settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()}
  />;
  const rendered = render(view(episode));
  await screen.findByRole("button", {name: "add drawing"});
  rendered.rerender(view(otherEpisode));
  await waitFor(() => expect(repository.load).toHaveBeenCalledTimes(2));
  rendered.rerender(view(episode));
  await waitFor(() => expect(repository.load).toHaveBeenCalledTimes(3));
  expect(screen.getByText("正在读取复盘草稿…")).toBeInTheDocument();
  rendered.rerender(view(episode, [...replayCandles]));
  expect(await screen.findByRole("button", {name: "add drawing"})).toBeInTheDocument();
  expect(screen.queryByText("正在读取复盘草稿…")).not.toBeInTheDocument();
  expect(repository.load).toHaveBeenCalledTimes(3);
});

it("does not show the previous round chart or playback after a same-instrument round load fails", async () => {
  const otherEpisode = { ...episode, id: "episode-other" };
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const retry = Promise.withResolvers<RecallDocument>();
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error("B 回合读取失败"))
      .mockReturnValueOnce(retry.promise).mockResolvedValueOnce(initial),
    fetch: vi.fn(),
    save: vi.fn(),
  };

  const rendered = renderRecall(episode, initial, repository, undefined, undefined, undefined, undefined, undefined, (
    <button type="button" onClick={() => undefined}>返回交易库</button>
  ));
  expect(await screen.findByTestId("mock-replay-chart")).toBeInTheDocument();

  rendered.rerenderEpisode(otherEpisode);

  await waitFor(() => expect(repository.load).toHaveBeenCalledWith(otherEpisode.id));
  expect(await screen.findByRole("alert")).toHaveTextContent("B 回合读取失败");
  expect(screen.getByRole("button", { name: "返回交易库" })).toBeInTheDocument();
  expect(screen.queryByTestId("mock-replay-chart")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "下一根 K 线" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "add drawing" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "重试读取复盘草稿" }));
  await waitFor(() => expect(repository.load).toHaveBeenCalledTimes(3));
  rendered.rerenderEpisode(episode);
  await screen.findByTestId("mock-replay-chart");
  await act(async () => retry.resolve(createRecallDocument(otherEpisode)));
  expect(screen.getByTestId("mock-replay-chart")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps an orphaned pre-entry context unrevealed and explicitly unassigned after fill replacement", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T09:59:59.999Z");
  const owner = initial.decisions[0].id;
  const originalDrawing = {...drawing, recallOwnerId: owner, stage: "pre-trade" as const};
  const context = {
    mode: "decision" as const, decisionId: owner, drawings: [originalDrawing], timeframe: "15m" as const,
    cursor: "2025-01-02T09:59:59.999Z", executionCursor: NO_REVEALED_EXECUTIONS, revealedCandleCursor: null,
  };
  initial.working = {...initial.working, phase: "pre-entry", cursor: context.cursor, executionCursor: context.executionCursor,
    drawings: [originalDrawing], editingContext: context, phaseContexts: {"pre-entry": context}};
  const replacement = {...episode, executions: [{...episode.executions[0], id: "replacement-fill"}]};
  let guard: (() => Promise<boolean>) | null = null;
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial), fetch: vi.fn(),
    save: vi.fn().mockImplementation(async (document: RecallDocument) => ({...document, revision: document.revision + 1})),
  };
  const onGuard = (next: typeof guard) => { guard = next; };
  const view = (selected: TradeEpisode) => <RecallWorkspace
    episode={selected} episodes={[selected]} instrument={selected.instrument}
    instruments={[{...selected.instrument, market: "US"}]} timeframeAvailability={availability}
    importedTimelineCandles={replayCandles} candlesByTimeframe={{"15m": replayCandles, "1D": replayCandles}}
    settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()}
    onSettingsChange={vi.fn()} onLeaveGuardChange={onGuard}
  />;
  const rendered = render(view(episode));
  await screen.findByTestId("mock-replay-chart");
  rendered.rerender(view(replacement));
  fireEvent.click(await screen.findByRole("button", {name: "成交变更待核对"}));
  expect(await screen.findByText("导入行情已有变更")).toBeInTheDocument();
  expect(screen.queryByText(/新增 1 笔成交|移除 1 笔成交/)).toBeNull();
  expect(document.getElementById("recall-retained-count")).toHaveTextContent("原决策待重新关联");
  expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", context.cursor);
  expect(screen.getByTestId("mock-replay-chart")).not.toHaveAttribute("data-execution-cursor");
  expect(screen.queryByRole("button", {name: "确认已处理行情变更"})).toBeNull();
  await act(async () => { expect(await guard!()).toBe(true); });
  const saved = vi.mocked(repository.save).mock.calls.at(-1)![0];
  expect(saved.reconciliation?.stale).toBe(true);
  expect(saved.decisions.find(decision => decision.id === owner)?.executionIds).toEqual([]);
  expect(saved.working.phaseContexts?.["pre-entry"]?.decisionId).toBe(owner);
  expect(saved.working.phaseContexts?.["pre-entry"]?.drawings).toEqual([originalDrawing]);
});

it("keeps focus on reconciliation retry after the confirmed save fails", async () => {
  const initial = createRecallDocument(replayEpisode, "2025-01-02T09:59:59.999Z");
  initial.decisions[0].executionIds = [];
  initial.reconciliation = { addedExecutionIds: [], removedExecutionIds: ["fill-1"], stale: true };
  initial.working = {
    ...initial.working,
    cursor: replayCandles[2].knowledgeAt!,
    executionCursor: "fill-3",
  };
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    fetch: vi.fn(),
    save: vi.fn()
      .mockRejectedValueOnce(new RecallRepositoryError(503, "unavailable", "Unavailable"))
      .mockRejectedValueOnce(new RecallRepositoryError(503, "unavailable", "Unavailable"))
      .mockImplementation(async (draft: RecallDocument) => ({ ...draft, revision: draft.revision + 1 })),
  };
  renderRecall(replayEpisode, initial, repository);
  await screen.findByTestId("mock-replay-chart");

  fireEvent.click(await screen.findByRole("button", { name: "成交变更待核对" }));
  const confirm = await screen.findByRole("button", { name: "确认已处理行情变更" });
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);

  const retry = await screen.findByRole("button", { name: "重试保存复盘草稿" });
  expect(document.activeElement).toBe(retry);

  fireEvent.click(retry);
  await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
});

it("cancels first initial-plan freezing if that input changes during completion capture", async () => {
  vi.useFakeTimers();
  let initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = "pre-entry";
  initial.snapshots = [retainedSnapshot(episode)];
  initial.working.cursor = initial.snapshots[0].cursor;
  initial.working.executionCursor = initial.snapshots[0].executionCursor;
  initial = upsertRecallPlanDraft(initial, {
    id: "draft-1", planId: "plan-1", decisionId: initial.decisions[0].id, kind: "initial",
    input: {...emptyRecallPlanInput("USD"), entry: "10"}, source: "retrospective", recordedPhase: "pre-entry",
    recordedAt: "2025-01-02T10:00:00.000Z", knowledgeCutoff: {cursor: initial.working.cursor, executionCursor: initial.working.executionCursor}, hasSeenFuture: false,
  });
  let releaseCapture!: (value: {imageDataUrl: string; viewport: typeof replayChartHarness.viewport}) => void;
  replayChartHarness.handle.capture.mockImplementationOnce(() => new Promise(resolve => { releaseCapture = resolve; }));
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial), fetch: vi.fn(),
    save: vi.fn().mockImplementation(async document => ({...document, revision: document.revision + 1})),
  };
  renderRecall(episode, initial, repository);
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(await openCompletionConfirmation());
  await act(async () => { await Promise.resolve(); });
  fireEvent.change(screen.getByLabelText("计划入场"), {target: {value: "11"}});
  await act(async () => { releaseCapture({imageDataUrl: "data:image/png;base64,AA==", viewport: replayChartHarness.viewport}); });
  expect(screen.getByText("截图期间内容已修改，未留存或完成，请重试。")).toBeInTheDocument();
  expect(repository.save).not.toHaveBeenCalled();
  expect(screen.getByLabelText("计划入场")).toHaveValue("11");
  expect(screen.getByText(/有草稿修改/)).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  const [draft, options] = vi.mocked(repository.save).mock.calls[0];
  expect(options?.finalize).not.toBe(true);
  expect(draft.plans?.drafts[0].input.entry).toBe("11");
  expect(draft.lastCompleted).toBeUndefined();
});

it("rejects completion when a Text edit lands while the global flush is pending, then allows retry", async () => {
  vi.useFakeTimers();
  const lastCandle = replayCandles.at(-1)!;
  const initial = createRecallDocument(completionEpisode, "2025-01-02T10:00:00.000Z");
  initial.snapshots = initial.decisions.map((decision, index) => ({
    ...retainedSnapshot(completionEpisode, decision.id),
    id: `flush-snapshot-${index + 1}`,
    executionCursor: decision.id,
    phase: "holding" as const,
  }));
  const postContext = {
    mode: "decision" as const,
    decisionId: "completion-close",
    drawings: [],
    timeframe: "15m" as const,
    cursor: lastCandle.knowledgeAt!,
    executionCursor: "completion-close",
    viewport: replayChartHarness.viewport,
  };
  initial.working = {
    ...initial.working,
    phase: "post-review",
    hasSeenFuture: true,
    timeframe: "1D",
    cursor: lastCandle.knowledgeAt!,
    executionCursor: "completion-close",
    selectedDecisionId: "completion-close",
    editingContext: postContext,
    phaseContexts: { "post-review": postContext },
  };

  let releaseFlush!: () => void;
  const pendingFlush = new Promise<void>(resolve => { releaseFlush = resolve; });
  replayChartHarness.handle.flush.mockReset();
  replayChartHarness.handle.flush.mockImplementationOnce(() => pendingFlush).mockResolvedValue(undefined);
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi.fn().mockImplementation(async document => ({ ...document, revision: document.revision + 1 })),
    fetch: vi.fn(),
  };
  renderRecall(completionEpisode, initial, repository);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  fireEvent.click(await openCompletionConfirmation());
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(replayChartHarness.handle.capture).toHaveBeenCalledTimes(1);
  expect(replayChartHarness.handle.flush).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "add Text" }));
  await act(async () => {
    releaseFlush();
    await pendingFlush;
    await Promise.resolve();
  });
  expect(screen.getByText("截图期间内容已修改，未留存或完成，请重试。")).toBeInTheDocument();
  expect(repository.save).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ finalize: true }));

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(repository.save).toHaveBeenCalled();
  const [draft, options] = vi.mocked(repository.save).mock.calls.at(-1)!;
  expect(options?.finalize).not.toBe(true);
  // A pending capture never changes the live editor from the decision to global.
  expect(draft.working.drawings).toHaveLength(0);
  expect(draft.working.editingContext?.decisionId).toBe("completion-close");
  expect(draft.working.decisionDrafts?.find(item => item.decisionId === "completion-close")?.drawings).toHaveLength(1);
  expect(screen.getByRole("button", { name: "add Text" })).toBeInTheDocument();

  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  fireEvent.click(await openCompletionConfirmation());
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  expect(vi.mocked(repository.save).mock.calls.some(([, saveOptions]) => saveOptions?.finalize === true)).toBe(true);
  expect(screen.queryByText("截图期间内容已修改，未留存或完成，请重试。")).not.toBeInTheDocument();
});

it("does not install a previous episode's late completion as the current formal baseline", async () => {
  const otherEpisode = {...episode, id: "episode-other"};
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.snapshots = [retainedSnapshot(episode)];
  const other = createRecallDocument(otherEpisode, "2025-01-02T10:00:00.000Z");
  let submitted!: RecallDocument;
  let resolveSave!: (document: RecallDocument) => void;
  const repository: RecallRepository = {
    load: vi.fn().mockImplementation(async id => id === episode.id ? initial : other), fetch: vi.fn(),
    save: vi.fn().mockImplementation((document: RecallDocument) => {submitted = document; return new Promise(resolve => {resolveSave = resolve;});}),
  };
  const view = (selected: TradeEpisode) => <RecallWorkspace
    episode={selected} episodes={[episode, otherEpisode]} instrument={selected.instrument}
    instruments={[{...selected.instrument, market: "US"}]} timeframeAvailability={availability}
    importedTimelineCandles={replayCandles} candlesByTimeframe={{"15m": replayCandles, "1D": replayCandles, "1W": replayCandles}}
    settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()}
  />;
  const rendered = render(view(episode));
  await waitFor(() => expect(screen.getByRole("button", { name: "更多" })).toBeInTheDocument());
  fireEvent.click(await openCompletionConfirmation());
  await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));
  rendered.rerender(view(otherEpisode));
  await screen.findByRole("button", {name: "add drawing"});
  await act(async () => {resolveSave({...submitted, revision: 1});});
  expect(screen.queryByText(/有草稿修改/)).not.toBeInTheDocument();
  expect(screen.queryByText(/已完成/)).not.toBeInTheDocument();
});

it("locks the original plan only while its first finalization request is pending and unlocks on failure", async () => {
  let initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = "pre-entry";
  initial.snapshots = [retainedSnapshot(episode)];
  initial = upsertRecallPlanDraft(initial, {
    id: "draft-1", planId: "plan-1", decisionId: initial.decisions[0].id, kind: "initial",
    input: {...emptyRecallPlanInput("USD"), entry: "10"}, source: "retrospective", recordedPhase: "pre-entry",
    recordedAt: "2025-01-02T10:00:00.000Z", knowledgeCutoff: {cursor: initial.working.cursor, executionCursor: initial.working.executionCursor}, hasSeenFuture: false,
  });
  let rejectSave!: (error: Error) => void;
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial), fetch: vi.fn(),
    save: vi.fn().mockImplementation(() => new Promise((_resolve, reject) => {rejectSave = reject;})),
  };
  renderRecall(episode, initial, repository);
  await screen.findByLabelText("计划入场");
  const oldPriceHandler = replayChartHarness.lastProps?.onPlanPriceChange;
  fireEvent.click(await openCompletionConfirmation());
  await waitFor(() => expect(repository.save).toHaveBeenCalledTimes(1));
  expect(screen.queryByLabelText("计划入场")).not.toBeInTheDocument();
  expect(replayChartHarness.lastProps?.planLinesEditable).toBe(false);
  // A callback captured by the chart before the lock cannot bypass it.
  act(() => oldPriceHandler?.("entry", "11"));
  await act(async () => {rejectSave(new Error("finalize unavailable"));});
  expect(await screen.findByLabelText("计划入场")).toHaveValue("10");
  expect(replayChartHarness.lastProps?.planLinesEditable).toBe(true);
});

it.each(["pre-entry", "holding"] as const)("renders a retained post-review metric using its captured phase when opened from %s", async phase => {
  let initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = phase;
  initial.snapshots = [{...retainedSnapshot(episode), phase: "post-review"}];
  initial = freezeRecallSnapshotBundle(initial, "snapshot-1", {bundleId: "post-review-bundle", retainedAt: "2025-01-02T10:30:00.000Z", episode});
  const frozen = calculateRecallActualMetrics({episode, decisions: initial.decisions, planVersions: [], riskBaselines: [], context: {phase: "post-review", cursor: initial.snapshots[0].cursor, executionCursor: initial.snapshots[0].executionCursor}, source: {documentRevision: 1, evidenceDigest: "frozen", computedAt: "2025-01-02T10:30:00.000Z"}});
  frozen.metrics.netPnl = {...frozen.metrics.netPnl, value: "777", reason: null};
  initial.retainedBundles![0].actualMetrics = frozen;
  vi.spyOn(summaryModule, "useEvidenceSummary").mockReturnValue({status: "ready", digest: "current", executionCount: episode.executions.length, retry: vi.fn(), reload: vi.fn()});
  renderRecall(episode, initial);
  await waitFor(() => expect(screen.getByRole("button", { name: "更多" })).toBeInTheDocument());
  await openFullHistory();
  await openAllSnapshotRecords();
  fireEvent.click(await screen.findByRole("button", {name: "编辑决策 1快照"}));
  expect(screen.getByText("回合净盈亏").parentElement).toHaveTextContent("777.00 USD");
  expect(screen.getByText("实际 R")).toBeInTheDocument();
});

it("uses only revealed frozen fills in the chart and summary until returning to the corrected work chart", async () => {
  const buy = { ...episode.executions[0], quantity: "100", fee: "1" };
  const sell = { ...buy, id: "exit", side: "sell" as const, price: "10.45", executedAt: episode.endedAt! };
  const original = { ...episode, openingQuantity: "100", executions: [buy, sell] };
  const corrected = { ...original, executions: [buy, { ...sell, price: "10.55" }] };
  const cursor = "2025-01-02T10:30:00.000Z";
  let initial = createRecallDocument(original, cursor);
  initial.working = { ...initial.working, phase: "post-review", cursor, executionCursor: sell.id, hasSeenFuture: true };
  initial.snapshots = initial.decisions.map((decision, index) => ({
    ...retainedSnapshot(original, decision.id), id: `capture-${index}`, phase: "holding", cursor,
    executionCursor: original.executions[index].id,
  }));
  for (const snapshot of initial.snapshots) {
    initial = freezeRecallSnapshotBundle(initial, snapshot.id, { bundleId: `bundle-${snapshot.id}`, retainedAt: cursor, episode: original });
  }
  retainRecallActualMetrics(undefined, initial);
  renderRecall(corrected, initial);
  await screen.findByRole("button", { name: "更多" });
  await openAllSnapshotRecords();
  const summary = screen.getByLabelText("完整持仓摘要");
  expect(summary).toHaveTextContent("53.00");
  fireEvent.click(screen.getByRole("button", { name: "编辑决策 1快照" }));
  expect(replayChartHarness.lastProps?.executions?.map(fill => fill.id)).toEqual([buy.id]);
  expect(summary).toHaveTextContent("持仓 100");
  expect(document.body).not.toHaveTextContent(/卖 100 @/);
  fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));
  await openAllSnapshotRecords();
  fireEvent.click(screen.getByRole("button", { name: "编辑决策 2快照" }));
  expect(replayChartHarness.lastProps?.executions?.at(-1)?.price).toBe("10.45");
  expect(summary).toHaveTextContent("43.00");
  expect(screen.getByText("当前决策首笔成交").parentElement).toHaveTextContent("卖 100 @ 10.45");
  expect(document.body).not.toHaveTextContent("10.55");
  fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));
  expect(summary).toHaveTextContent("53.00");
  expect(replayChartHarness.lastProps?.executions?.at(-1)?.price).toBe("10.55");
});

it("uses a safe historical metric fallback for a legacy snapshot opened before entry", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = "pre-entry";
  initial.snapshots = [retainedSnapshot(episode)];
  initial.working.cursor = initial.snapshots[0].cursor;
  initial.working.executionCursor = initial.snapshots[0].executionCursor;
  renderRecall(episode, initial);
  await waitFor(() => expect(screen.getByRole("button", { name: "更多" })).toBeInTheDocument());
  await openFullHistory();
  await openAllSnapshotRecords();
  fireEvent.click(await screen.findByRole("button", {name: "编辑决策 1快照"}));
  expect(screen.getByLabelText("完整持仓摘要")).toHaveTextContent("该快照未留存成交证据");
  expect(replayChartHarness.lastProps?.executions).toEqual([]);
  expect(screen.getByText(/该快照未留存统计口径/)).toBeInTheDocument();
});

it.each([
  ["retain", "drawing"], ["retain", "plan"], ["retain", "evaluation"],
  ["complete", "drawing"], ["complete", "plan"], ["complete", "evaluation"],
] as const)("cancels %s when %s changes after the chart scene was frozen", async (action, edit) => {
  vi.useFakeTimers();
  const targetEpisode = edit === "evaluation" ? {...episode, executions: [episode.executions[0], {...episode.executions[0], id: "exit", side: "sell" as const, price: "12", executedAt: "2025-01-02T10:20:00.000Z"}]} : episode;
  const initial = createRecallDocument(targetEpisode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = edit === "plan" ? "pre-entry" : "post-review";
  initial.snapshots = initial.decisions.map((decision, index) => ({...retainedSnapshot(targetEpisode, decision.id), id: `existing-${index}`}));
  let releaseCapture!: (value: {imageDataUrl: string; viewport: typeof replayChartHarness.viewport}) => void;
  replayChartHarness.handle.capture.mockImplementationOnce(() => new Promise(resolve => {releaseCapture = resolve;}));
  const repository: RecallRepository = {load: vi.fn().mockResolvedValue(initial), fetch: vi.fn(), save: vi.fn().mockImplementation(async document => ({...document, revision: document.revision + 1}))};
  renderRecall(targetEpisode, initial, repository);
  await act(async () => {await Promise.resolve();});
  if (action === "retain") {
    fireEvent.click(screen.getByRole("button", {name: "保存快照"}));
  } else {
    fireEvent.click(await openCompletionConfirmation());
  }
  await act(async () => {await Promise.resolve();});
  if (edit === "drawing") fireEvent.click(screen.getByRole("button", {name: "add Text"}));
  if (edit === "plan" || edit === "evaluation") {
    await openPlanRecords();
  }
  if (edit === "plan") fireEvent.change(screen.getByLabelText("计划入场"), {target: {value: "11"}});
  if (edit === "evaluation") fireEvent.click(screen.getByRole("radio", {name: "是"}));
  await act(async () => {releaseCapture({imageDataUrl: "data:image/png;base64,T0xE", viewport: replayChartHarness.viewport});});
  expect(screen.getByText("截图期间内容已修改，未留存或完成，请重试。")).toBeInTheDocument();
  expect(repository.save).not.toHaveBeenCalled();
  await act(async () => {await vi.advanceTimersByTimeAsync(1000);});
  const [draft, options] = vi.mocked(repository.save).mock.calls[0];
  expect(options?.finalize).not.toBe(true);
  expect(draft.snapshots).toHaveLength(initial.snapshots.length);
  expect(draft.retainedBundles).toBeUndefined();
  if (edit === "drawing") expect(draft.working.drawings).toHaveLength(1);
  if (edit === "plan") expect(draft.plans?.drafts[0].input.entry).toBe("11");
  if (edit === "evaluation") expect(draft.exitEvaluations?.drafts[0].earlyExit).toBe("yes");
});

it("accepts the synchronous Text commit performed before the chart freezes its scene", async () => {
  // Keep autosave separate from this synchronous editor/capture barrier.
  vi.useFakeTimers();
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  replayChartHarness.handle.capture.mockImplementationOnce(() => {
    fireEvent.click(screen.getByRole("button", {name: "add Text"}));
    return Promise.resolve({imageDataUrl: "data:image/png;base64,committed", viewport: replayChartHarness.viewport});
  });
  let guard: (() => Promise<boolean>) | null = null;
  const repository: RecallRepository = {load: vi.fn().mockResolvedValue(initial), fetch: vi.fn(), save: vi.fn().mockImplementation(async document => ({...document, revision: document.revision + 1}))};
  renderRecall(episode, initial, repository, next => {guard = next;});
  await act(async () => {await Promise.resolve();});
  await act(async () => {
    fireEvent.click(screen.getByRole("button", {name: "保存快照"}));
  });
  await openAllSnapshotRecords();
  expect(screen.getByRole("button", {name: "编辑决策 1快照"})).toBeInTheDocument();
  expect(replayChartHarness.handle.capture).toHaveBeenCalledTimes(1);
  expect(repository.save).not.toHaveBeenCalled();
  await act(async () => {expect(await guard!()).toBe(true);});
  // Identify the save by the captured image, never by its position in a race
  // with autosave. There must be exactly one explicit guard submission.
  const captureSubmissions = vi.mocked(repository.save).mock.calls.filter(([document]) =>
    document.snapshots.some(snapshot => snapshot.imageDataUrl === "data:image/png;base64,committed"));
  expect(repository.save).toHaveBeenCalledTimes(1);
  expect(captureSubmissions).toHaveLength(1);
  const [saved, options] = captureSubmissions[0];
  expect(options?.expectedRevision).toBe(0);
  expect(saved.snapshots).toHaveLength(1);
  expect(saved.snapshots[0].drawings).toHaveLength(1);
  expect(saved.snapshots[0].drawings[0]).toMatchObject({tool: "text", text: "新 Text"});
  expect(saved.snapshots[0].imageDataUrl).toBe("data:image/png;base64,committed");
});

it("keeps footer inventory on the same market cutoff as holding results", async () => {
  const futureEvidenceEpisode: TradeEpisode = {
    ...replayEpisode,
    executions: replayEpisode.executions.map(execution => ({ ...execution, source: {
      ...execution.source,
      statementPositions: [{ documentId: "future-month", accountId: execution.accountId,
        market: execution.instrument.market, symbol: execution.instrument.symbol,
        phase: "closing" as const, date: "2025-02-28", quantity: "7", source: [] }],
    } })),
  };
  const initial = createRecallDocument(futureEvidenceEpisode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = "holding";
  renderRecall(futureEvidenceEpisode, initial);
  await waitFor(() => expect(screen.getByLabelText("完整持仓摘要")).toHaveTextContent("持仓 1"));
  expect(screen.queryByText(/持仓历史、成本或费用尚未补齐/)).toBeNull();
});


it("preserves full history and replay boundaries when market data refreshes", async () => {
  const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
  const repository = { load: vi.fn().mockResolvedValue(initial), save: vi.fn().mockResolvedValue(initial), fetch: vi.fn() };
  const view = (candles: typeof replayCandles, nextAvailability: typeof availability) => <RecallWorkspace
    episode={replayEpisode} episodes={[replayEpisode]} instrument={replayEpisode.instrument}
    instruments={[{ ...replayEpisode.instrument, market: "US" }]} timeframeAvailability={nextAvailability}
    importedTimelineCandles={candles} candlesByTimeframe={{ "15m": candles, "1D": candles, "1W": candles }}
    settings={settings} initialDrawings={[]} repository={repository} onEpisodeChange={vi.fn()}
    onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()} />;
  const rendered = render(view(replayCandles, availability));
  await screen.findByTestId("mock-replay-chart");
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2"));
  const chart = screen.getByTestId("mock-replay-chart");
  const cursor = chart.getAttribute("data-cursor");
  const executionCursor = chart.getAttribute("data-execution-cursor");
  await openFullHistory();
  await waitFor(() => expect(screen.getByText("本回合成交已全部显示", { exact: true })).toBeInTheDocument());
  const updated = replayCandles.map(item => ({ ...item, open: 101, high: 103, low: 99, close: 102 }));
  rendered.rerender(view(updated, { ...availability }));
  await waitFor(() => expect(screen.getByText("本回合成交已全部显示", { exact: true })).toBeInTheDocument());
  expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-ohlc", JSON.stringify(updated.map(({ open, high, low, close }) => ({ open, high, low, close }))));
  fireEvent.click(screen.getAllByRole("button", { name: "返回回放" }).at(-1)!);
  await waitFor(() => {
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", cursor);
    expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", executionCursor);
  });
});

it("preserves a null market cutoff during market refresh", async () => {
  const base = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
  const context: RecallWorkingContext = { mode: "global", decisionId: "global", drawings: [], timeframe: "1D", cursor: replayCandles[1].knowledgeAt!, executionCursor: "fill-2", revealedCandleCursor: null };
  const initial: RecallDocument = { ...base, working: { ...base.working, phase: "holding", phaseContexts: { holding: context } } };
  const repository = { load: vi.fn().mockResolvedValue(initial), save: vi.fn().mockResolvedValue(initial), fetch: vi.fn() };
  const view = (candles: typeof replayCandles) => <RecallWorkspace episode={replayEpisode} episodes={[replayEpisode]} instrument={replayEpisode.instrument} instruments={[replayEpisode.instrument]} timeframeAvailability={{ ...availability }} importedTimelineCandles={candles} candlesByTimeframe={{ "15m": candles, "1D": candles, "1W": candles }} settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()} />;
  const rendered = render(view(replayCandles));
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-revealed-candles", ""));
  rendered.rerender(view(replayCandles.map(item => ({ ...item, open: 101 }))));
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-revealed-candles", ""));
  expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-execution-cursor", "fill-2");
});

it("preserves local plan input during market refresh", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const repository = { load: vi.fn().mockResolvedValue(initial), save: vi.fn().mockResolvedValue(initial), fetch: vi.fn() };
  const view = (candles: typeof replayCandles) => <RecallWorkspace episode={episode} episodes={[episode]} instrument={episode.instrument} instruments={[episode.instrument]} timeframeAvailability={{ ...availability }} importedTimelineCandles={candles} candlesByTimeframe={{ "15m": candles, "1D": candles, "1W": candles }} settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()} />;
  const rendered = render(view(replayCandles));
  fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
  fireEvent.change(await screen.findByLabelText("计划入场"), { target: { value: "10oops" } });
  rendered.rerender(view(replayCandles.map(item => ({ ...item, open: 101 }))));
  await waitFor(() => expect(screen.getByLabelText("计划入场")).toHaveValue("10oops"));
});

it("keeps snapshot candles frozen during refresh and returns to updated working timeframe", async () => {
  const base = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const initial = { ...base, snapshots: [retainedSnapshot(episode)] };
  const repository = { load: vi.fn().mockResolvedValue(initial), save: vi.fn().mockResolvedValue(initial), fetch: vi.fn() };
  const view = (candles: typeof replayCandles) => <RecallWorkspace episode={episode} episodes={[episode]} instrument={episode.instrument} instruments={[episode.instrument]} timeframeAvailability={{ ...availability }} importedTimelineCandles={candles} candlesByTimeframe={{ "15m": candles, "1D": candles, "1W": candles }} settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()} />;
  const rendered = render(view(replayCandles));
  await screen.findByTestId("mock-replay-chart");
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  await openAllSnapshotRecords();
  fireEvent.click(await screen.findByRole("button", { name: "编辑决策 1快照" }));
  const frozen = screen.getByTestId("mock-replay-chart").getAttribute("data-ohlc");
  const updated = replayCandles.map(item => ({ ...item, open: 101, high: 103, low: 99, close: 102 }));
  rendered.rerender(view(updated));
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-ohlc", frozen));
  fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart").getAttribute("data-ohlc")).toContain('"open":101'));
});

it("maps history backup in its own timeframe while a snapshot uses another timeframe during refresh", async () => {
  const base = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
  const initial = { ...base, snapshots: [retainedSnapshot(replayEpisode)] };
  const repository = { load: vi.fn().mockResolvedValue(initial), save: vi.fn().mockResolvedValue(initial), fetch: vi.fn() };
  const view = (version: number) => {
    const intraday = replayCandles.map(item => ({ ...item, open: 100 + version }));
    const daily = replayCandles.map(item => ({ ...item, open: 200 + version }));
    return <RecallWorkspace episode={replayEpisode} episodes={[replayEpisode]} instrument={replayEpisode.instrument} instruments={[replayEpisode.instrument]} timeframeAvailability={{ ...availability }} importedTimelineCandles={intraday} candlesByTimeframe={{ "15m": intraday, "1D": daily, "1W": daily }} settings={settings} repository={repository} onEpisodeChange={vi.fn()} onInstrumentChange={vi.fn()} onSettingsChange={vi.fn()} />;
  };
  const rendered = render(view(0));
  await screen.findByTestId("mock-replay-chart");
  fireEvent.click(screen.getByRole("button", { name: "切换到 15m" }));
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  await openFullHistory();
  await openAllSnapshotRecords();
  fireEvent.click(await screen.findByRole("button", { name: "编辑决策 1快照" }));
  const frozen = screen.getByTestId("mock-replay-chart").getAttribute("data-ohlc");
  rendered.rerender(view(1));
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-ohlc", frozen));
  fireEvent.click(screen.getByRole("button", { name: "返回工作图" }));
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart").getAttribute("data-ohlc")).toContain('"open":101'));
  fireEvent.click(screen.getAllByRole("button", { name: "返回回放" }).at(-1)!);
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart").getAttribute("data-ohlc")).toContain('"open":101'));
});


it("uses only ready matching evidence for live metrics", async () => {
  const summary = vi.spyOn(summaryModule, "useEvidenceSummary");
  const calculate = vi.spyOn(metricsModule, "calculateRecallActualMetrics");
  const capture = vi.spyOn(retainedModule, "captureRecallExecutionEvidence");
  summary.mockReturnValue({ status: "unavailable", reason: "unavailable", retry: vi.fn(), reload: vi.fn() });
  const initial = createRecallDocument(replayEpisode, "2025-01-02T10:00:00.000Z");
  renderRecall(replayEpisode, initial);
  const status = await screen.findByText("交易摘要不可用");
  expect(status.closest("header")?.querySelector(".recall-status")).toContainElement(status);
  expect(status.closest(".recall-main")).toBeNull();
  expect(calculate).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
  cleanup();
  summary.mockReturnValue({ status: "ready", digest: "verified-digest", executionCount: replayEpisode.executions.length + 1, retry: vi.fn(), reload: vi.fn() });
  renderRecall(replayEpisode, initial);
  await screen.findByText("交易摘要与当前成交不一致，请重新读取");
  expect(calculate).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
  cleanup();
  const retry = vi.fn();
  const reload = vi.fn();
  const publication: RecallEvidencePublication = { generation: {}, effectiveExecutions: [], summaries: [], displaySnapshot: { effectiveExecutions: [], summaries: [], episodesForInstrument: () => [] }, episodesForInstrument: () => [], tokenFor: () => undefined, revoke: () => {} };
  summary.mockReturnValue({ status: "failed", reason: "background-not-ready", retry, reload });
  renderRecall(replayEpisode, initial, undefined, undefined, undefined, undefined, publication);
  await openReplayTools();
  const retryButton = await screen.findByRole("button", { name: "重试交易摘要" });
  const reloadButton = screen.getByRole("button", { name: "重新读取交易事实" });
  for (const button of [retryButton, reloadButton]) {
    expect(button.closest(".recall-header-controls")).not.toBeNull();
    expect(button.closest(".recall-status")).toBeNull();
  }
  fireEvent.click(retryButton);
  fireEvent.click(reloadButton);
  expect(retry).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
  cleanup();
  summary.mockReturnValue({ status: "ready", digest: "verified-digest", executionCount: replayEpisode.executions.length, retry: vi.fn(), reload: vi.fn() });
  renderRecall(replayEpisode, initial);
  await screen.findByText("交易摘要已就绪");
  await waitFor(() => expect(calculate).toHaveBeenCalledWith(expect.objectContaining({ source: expect.objectContaining({ evidenceDigest: "verified-digest" }) })));
  expect(capture).not.toHaveBeenCalled();
  summary.mockRestore();
  calculate.mockRestore();
});

it("observes a same-array candle change at the actual replay control", async () => {
  const executions = Object.freeze(replayEpisode.executions.map(execution => Object.freeze({
    ...execution, source: Object.freeze({ ...execution.source }), instrument: Object.freeze({ ...execution.instrument }),
  }))) as unknown as TradeEpisode["executions"];
  const frozenEpisode = { ...replayEpisode, executions };
  const candles = replayCandles.map(item => ({ ...item }));
  const initial = createRecallDocument(frozenEpisode, "2025-01-02T10:00:00.000Z");
  initial.working.phase = "pre-entry";
  initial.working.cursor = "2025-01-01T23:59:59.999Z";
  initial.working.executionCursor = NO_REVEALED_EXECUTIONS;
  renderRecall(frozenEpisode, initial, undefined, undefined, { "15m": candles, "1D": candles, "1W": candles });
  await screen.findByTestId("mock-replay-chart");
  candles[0].knowledgeAt = "2025-01-02T10:12:00.000Z";
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  await waitFor(() => expect(screen.getByTestId("mock-replay-chart")).toHaveAttribute("data-cursor", "2025-01-02T10:12:00.000Z"));
});

it("updates position marks through a published episode when advancing and rewinding", async () => {
  const observations: Array<{ input: Parameters<ReturnType<typeof metricsModule.createRecallActualMetricsSlot>["read"]>[0]; output: ReturnType<ReturnType<typeof metricsModule.createRecallActualMetricsSlot>["read"]> }> = [];
  const originalFactory = metricsModule.createRecallActualMetricsSlot;
  const factory = vi.spyOn(metricsModule, "createRecallActualMetricsSlot").mockImplementation(() => {
    const slot = originalFactory();
    return { ...slot, read(input, owner) { const output = slot.read(input, owner); observations.push({ input, output }); return output; } };
  });
  const executions = replayEpisode.executions.map(e => ({ ...e, source: { ...e.source }, instrument: { ...e.instrument } }));
  const publishedEpisode = { ...replayEpisode, executions, instrument: { ...replayEpisode.instrument } };
  for (const e of executions) { Object.freeze(e.source); Object.freeze(e.instrument); Object.freeze(e); }
  Object.freeze(executions);
  const token = { account: publishedEpisode.accountId, instrument: publishedEpisode.instrument.id, instance: "fixture", rule: "fixture", version: 1 };
  const publication = createScopedRecallEvidencePublication({ effectiveExecutions: executions, evidenceEpisodes: [publishedEpisode], tokens: [token] });
  const client = { getRecallEvidence: vi.fn().mockResolvedValue({ status: "ready", token, episodeId: publishedEpisode.id, digest: "live-digest", executionCount: executions.length }), retryRecallEvidence: vi.fn() };
  const initial = createRecallDocument(publishedEpisode, "2025-01-02T10:00:00.000Z");
  const decisionId = initial.decisions[0].id;
  initial.plans = { drafts: [], versions: [{ id: "live-v", planId: "live-p", decisionId, kind: "initial", input: { ...emptyRecallPlanInput("USD"), sizing: undefined, direction: "long", entry: "9", initialStop: "8", resolvedQuantity: "1", sizeInputValue: "1", targets: [{ id: "target", price: "13", quantity: "1", ratio: null }] }, recordedPhase: "pre-entry", source: "retrospective", recordedAt: "2025-01-01", retainedAt: "2025-01-01", knowledgeCutoff: { cursor: "2025-01-01", executionCursor: NO_REVEALED_EXECUTIONS }, hasSeenFuture: false }], riskBaselines: [{ id: "live-r", scope: "decision", decisionId, planVersionId: "live-v", amount: "1", currency: "USD", method: "planned-price-risk", methodVersion: "risk-v1", frozenAt: "2025-01-01" }] };
  initial.planAssociations = [{ planId: "live-p", decisionId, status: "linked" }];
  const bars = replayCandles.map((c, i) => ({ ...c, close: 11 + i }));
  const rendered = renderRecall(publishedEpisode, initial, undefined, undefined, { "15m": bars, "1D": bars, "1W": bars }, [], publication, client);
  await screen.findByText("交易摘要已就绪");
  await screen.findByTestId("mock-replay-chart");
  await openReplayTools();
  fireEvent.click(screen.getByRole("button", { name: "统计" }));
  const stats = screen.getByRole("complementary", { name: "当前统计" });
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  await waitFor(() => expect(stats).toHaveTextContent("标记收盘价11.00"));
  expect(stats).toHaveTextContent("净盈亏+US$1.00");
  await waitFor(() => expect(observations.at(-1)?.output.metrics.unrealizedGross.value).toBe("1"));
  expect(observations.at(-1)?.output.source.evidenceDigest).toBe("live-digest");
  const live = observations.at(-1)!;
  expect(live.output.denominator?.amount).toBe("1");
  expect(live.output.metrics.entryPriceDeviation.value).toBe("1");
  live.input.planVersions[0].input.entry = "8.5";
  live.input.riskBaselines[0].amount = "0.5";
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  await waitFor(() => expect(stats).toHaveTextContent("标记收盘价12.00"));
  expect(observations.at(-1)?.output.metrics.unrealizedGross.value).toBe("4");
  fireEvent.click(screen.getByRole("button", { name: "上一根 K 线" }));
  await waitFor(() => expect(stats).toHaveTextContent("标记收盘价11.00"));
  expect(observations.at(-1)?.output.metrics.unrealizedGross.value).toBe("1");
  expect(observations.at(-1)?.output.denominator?.amount).toBe("0.5");
  expect(observations.at(-1)?.output.metrics.entryPriceDeviation.value).toBe("1.5");
  const current = observations.at(-1)!;
  current.input.decisions[0].executionIds.push(current.input.decisions[1].executionIds[0]);
  current.input.decisions[1].executionIds = [];
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  await waitFor(() => expect(stats).toHaveTextContent("标记收盘价12.00"));
  expect(observations.at(-1)?.output.denominator?.amount).toBe("0.5");
  expect(observations.at(-1)?.output.metrics.quantityDeviation.value).toBe("1");
  expect(observations.at(-1)?.output.metrics.unrealizedGross.reason).toBeNull();
  const replacementExecutions = replayEpisode.executions.map(e => ({ ...e, price: "8", source: { ...e.source }, instrument: { ...e.instrument } }));
  const replacement = { ...replayEpisode, executions: replacementExecutions, instrument: { ...replayEpisode.instrument } };
  const replacementToken = { ...token, version: 2 };
  const replacementPublication = createScopedRecallEvidencePublication({ effectiveExecutions: replacementExecutions, evidenceEpisodes: [replacement], tokens: [replacementToken] });
  client.getRecallEvidence.mockResolvedValue({ status: "ready", token: replacementToken, episodeId: replacement.id, digest: "replacement-digest", executionCount: replacementExecutions.length });
  rendered.rerenderEpisode(replacement, replacementPublication);
  await waitFor(() => expect(observations.at(-1)?.output.source.evidenceDigest).toBe("replacement-digest"));
  expect(observations.at(-1)?.output.metrics.averageEntryPrice.value).toBe("8");
  replacementPublication.revoke();
  fireEvent.click(screen.getByRole("button", { name: "下一根 K 线" }));
  await screen.findByText("交易摘要不可用");
  factory.mockRestore();
});

it("coalesces rapid plan edits until 250ms after the last input", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi.fn().mockImplementation(async document => ({ ...document, revision: document.revision + 1 })),
    fetch: vi.fn(),
  };
  renderRecall(episode, initial, repository);
  fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
  const entry = await screen.findByLabelText("计划入场");
  vi.useFakeTimers();
  fireEvent.change(entry, { target: { value: "9.5" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  fireEvent.change(entry, { target: { value: "9.51" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(249); });
  expect(repository.save).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(repository.save).toHaveBeenCalledTimes(1);
  expect(repository.save).toHaveBeenCalledWith(
    expect.objectContaining({ plans: expect.objectContaining({ drafts: [expect.objectContaining({ input: expect.objectContaining({ entry: "9.51" }) })] }) }),
    expect.objectContaining({ expectedRevision: 0 }),
  );
});

it("serializes an in-flight autosave and keeps newer plan edits until revision advances", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  let resolveFirst!: (document: RecallDocument) => void;
  let resolveSecond!: (document: RecallDocument) => void;
  let submitted!: RecallDocument;
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi.fn().mockImplementationOnce((document: RecallDocument) => {
      submitted = structuredClone(document);
      return new Promise<RecallDocument>(resolve => { resolveFirst = resolve; });
    }).mockImplementation(() => new Promise<RecallDocument>(resolve => { resolveSecond = resolve; })),
    fetch: vi.fn(),
  };
  renderRecall(episode, initial, repository);
  fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
  const entry = await screen.findByLabelText("计划入场");
  vi.useFakeTimers();
  fireEvent.change(entry, { target: { value: "9.50" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(repository.save).toHaveBeenCalledTimes(1);
  fireEvent.change(entry, { target: { value: "9.51" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(repository.save).toHaveBeenCalledTimes(1);
  await act(async () => { resolveFirst({ ...submitted, revision: 1 }); await Promise.resolve(); });
  expect(entry).toHaveValue("9.51");
  expect(screen.getByText(/有草稿修改/)).toBeInTheDocument();
  expect(repository.save).toHaveBeenCalledTimes(2);
  expect(vi.mocked(repository.save).mock.calls[1]).toEqual([
    expect.objectContaining({ revision: 1, plans: expect.objectContaining({ drafts: [expect.objectContaining({ input: expect.objectContaining({ entry: "9.51" }) })] }) }),
    expect.objectContaining({ expectedRevision: 1 }),
  ]);
  const second = vi.mocked(repository.save).mock.calls[1][0];
  await act(async () => { resolveSecond({ ...second, revision: 2 }); await Promise.resolve(); });
  expect(entry).toHaveValue("9.51");
});


it("retains the plan input and blocks leaving after autosave and retry fail", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi.fn().mockRejectedValue(new Error("network unavailable")),
    fetch: vi.fn(),
  };
  let guard: (() => Promise<boolean>) | null = null;
  renderRecall(episode, initial, repository, next => { guard = next; });
  fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
  const entry = await screen.findByLabelText("计划入场");
  vi.useFakeTimers();
  fireEvent.change(entry, { target: { value: "9.51" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(repository.save).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "重试保存复盘草稿" }).closest('[role="alert"]')).toHaveTextContent("未收到服务端确认");
  expect(screen.queryByText("已保存")).not.toBeInTheDocument();
  let allowed = true;
  await act(async () => { allowed = await guard!(); });
  expect(allowed).toBe(false);
  expect(repository.save).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重试保存复盘草稿" })); });
  expect(repository.save).toHaveBeenCalledTimes(2);
  expect(entry).toHaveValue("9.51");
  expect(screen.getByRole("button", { name: "重试保存复盘草稿" }).closest('[role="alert"]')).toHaveTextContent("未收到服务端确认");
});

it("holds a failed autosave for explicit retry and preserves the latest edit", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    fetch: vi.fn(),
    save: vi.fn().mockRejectedValueOnce(new RecallRepositoryError(503, "unavailable", "Unavailable"))
      .mockImplementation(async (draft: RecallDocument) => ({ ...draft, revision: 1 })),
  };
  let guard: (() => Promise<boolean>) | null = null;
  const { container } = renderRecall(episode, initial, repository, next => { guard = next; });
  const add = await screen.findByRole("button", { name: "add drawing" });
  vi.useFakeTimers();
  fireEvent.click(add);
  expect(container.querySelector(".recall-status")).toHaveTextContent("保存中");
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(screen.getAllByRole("alert").some(node => node.textContent?.includes("服务暂不可用（503）"))).toBe(true);
  fireEvent.click(add);
  await act(async () => { await vi.advanceTimersByTimeAsync(500); expect(await guard!()).toBe(false); });
  expect(repository.save).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重试保存复盘草稿" })); });
  expect(container.querySelector(".recall-status")).toHaveTextContent("已保存");
  expect(await guard!()).toBe(true);
  expect(repository.save).toHaveBeenCalledTimes(2);
  expect(vi.mocked(repository.save).mock.calls[1][0].working.drawings).toHaveLength(2);
});

it("returns to the initial stop field after repeated 503 retries", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    fetch: vi.fn(),
    save: vi.fn()
      .mockRejectedValueOnce(new RecallRepositoryError(503, "unavailable", "Unavailable"))
      .mockRejectedValueOnce(new RecallRepositoryError(503, "unavailable", "Unavailable"))
      .mockImplementation(async (draft: RecallDocument) => ({ ...draft, revision: draft.revision + 1 })),
  };
  renderRecall(episode, initial, repository);
  fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
  await openPlanRecords();
  const entry = await screen.findByLabelText("计划入场");
  const stop = screen.getByLabelText("初始止损");
  vi.useFakeTimers();
  entry.focus();
  fireEvent.change(entry, { target: { value: "87.16" } });
  fireEvent.keyDown(entry, { key: "Tab" });
  stop.focus();
  fireEvent.change(stop, { target: { value: "85" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(screen.getAllByRole("alert").some(node => node.textContent?.includes("服务暂不可用（503）"))).toBe(true);

  const retry = screen.getByRole("button", { name: "重试保存复盘草稿" });
  entry.focus(); // Shift+Tab passes the entry field on the way to Retry.
  retry.focus();
  fireEvent.click(retry);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(screen.getAllByRole("alert").some(node => node.textContent?.includes("服务暂不可用（503）"))).toBe(true);

  expect(document.activeElement).toBe(screen.getByRole("button", { name: "重试保存复盘草稿" }));
  fireEvent.click(screen.getByRole("button", { name: "重试保存复盘草稿" }));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(repository.save).toHaveBeenCalledTimes(3);
  expect(document.activeElement).toBe(stop);
  expect(stop).toHaveValue("85");
});

it("offers the failed plan field an inline keyboard retry without removing the header retry", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    fetch: vi.fn(),
    save: vi.fn()
      .mockRejectedValueOnce(new RecallRepositoryError(503, "unavailable", "Unavailable"))
      .mockRejectedValueOnce(new RecallRepositoryError(503, "unavailable", "Unavailable"))
      .mockImplementation(async (draft: RecallDocument) => ({ ...draft, revision: draft.revision + 1 })),
  };
  renderRecall(episode, initial, repository);
  fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
  await openPlanRecords();
  const stop = await screen.findByLabelText("初始止损");
  vi.useFakeTimers();
  stop.focus();
  fireEvent.change(stop, { target: { value: "85" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });

  const inlineRetry = screen.getByRole("button", { name: "重试保存整份复盘草稿" });
  expect(inlineRetry.closest(".recall-plan-field-with-retry")).toContainElement(stop);
  expect(screen.getByRole("button", { name: "重试保存复盘草稿" })).toBeInTheDocument();
  fireEvent.click(inlineRetry);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(repository.save).toHaveBeenCalledTimes(2);
  expect(screen.getAllByRole("alert").some(node => node.textContent?.includes("服务暂不可用（503）"))).toBe(true);
  const repeatedInlineRetry = screen.getByRole("button", { name: "重试保存整份复盘草稿" });
  expect(document.activeElement).toBe(repeatedInlineRetry);
  fireEvent.click(repeatedInlineRetry);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(repository.save).toHaveBeenCalledTimes(3);
  expect(stop).toHaveValue("85");
  expect(document.activeElement).toBe(stop);
});

it("does not steal focus when the user moves to the target while retry is pending", async () => {
  const initial = createRecallDocument(episode, "2025-01-02T10:00:00.000Z");
  let resolveSave!: (document: RecallDocument) => void;
  const repository: RecallRepository = {
    load: vi.fn().mockResolvedValue(initial),
    fetch: vi.fn(),
    save: vi.fn()
      .mockRejectedValueOnce(new RecallRepositoryError(503, "unavailable", "Unavailable"))
      .mockImplementation(() => new Promise<RecallDocument>(resolve => { resolveSave = resolve; })),
  };
  renderRecall(episode, initial, repository);
  fireEvent.change(await screen.findByRole("combobox", { name: "复盘阶段" }), { target: { value: "pre-entry" } });
  await openPlanRecords();
  const entry = await screen.findByLabelText("计划入场");
  const stop = screen.getByLabelText("初始止损");
  const target = screen.getByLabelText("止盈目标");
  vi.useFakeTimers();
  entry.focus();
  fireEvent.change(entry, { target: { value: "87.16" } });
  stop.focus();
  fireEvent.change(stop, { target: { value: "85" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  const retry = screen.getByRole("button", { name: "重试保存整份复盘草稿" });
  retry.focus();
  fireEvent.click(retry);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(repository.save).toHaveBeenCalledTimes(2);
  target.focus();
  fireEvent.change(target, { target: { value: "90" } });
  vi.useRealTimers();
  await act(async () => { resolveSave({ ...initial, revision: 1 }); });
  await waitFor(() => expect(document.activeElement).toBe(target));
});
