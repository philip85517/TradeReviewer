import { useMemo, type RefObject } from "react";
import type { DemoReplayFrame } from "../../lib/demo/replay-frame";
import { aggregateCandles } from "../../lib/market/aggregate";
import { candleKnowledgeAt, type Candle, type Timeframe } from "../../lib/market/types";
import {
  createImportedReplay,
  latestImportedHistoryCursor,
} from "../../lib/replay/imported-replay";
import { createReplaySnapshot } from "../../lib/replay/replay-engine";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { TradeEpisode } from "../../lib/trades/types";
import {
  dailyRecordToKnowledgeCandle,
  intervalRecordToCandle,
  isIntradayTimeframe,
  aggregateVisibleCandles,
  resolveEpisodeTimeframeAvailability,
} from "./episode-timeline";
import { emptyMarketState, type InstrumentMarketState } from "./market-read";

type UseWorkspaceReplayOptions = {
  selectedImportedInstrument: InstrumentTradeSummary | undefined;
  selectedRawImportedInstrument: InstrumentTradeSummary | undefined;
  selectedEpisode: TradeEpisode | undefined;
  marketStates: Record<string, InstrumentMarketState>;
  marketIntradayReadyKeys: Record<string, string>;
  marketIntradayKeys: RefObject<ReadonlyMap<string, string>>;
  timeframe: Timeframe;
  importedCursor: string;
  historyMode: "history" | "replay";
  frame: DemoReplayFrame;
};

export function useWorkspaceReplay({
  selectedImportedInstrument,
  selectedRawImportedInstrument,
  selectedEpisode,
  marketStates,
  marketIntradayReadyKeys,
  marketIntradayKeys,
  timeframe,
  importedCursor,
  historyMode,
  frame,
}: UseWorkspaceReplayOptions) {
  const selectedImportedInstrumentId = selectedImportedInstrument?.instrument.id;
  const selectedImportedInstrumentMarket = selectedImportedInstrument?.instrument.market;
  const hasSelectedImportedInstrument = Boolean(selectedImportedInstrument);
  const selectedMarketState = useMemo(
    () =>
      selectedImportedInstrumentId !== undefined
        ? marketStates[selectedImportedInstrumentId] ??
          emptyMarketState()
        : emptyMarketState("complete"),
    [marketStates, selectedImportedInstrumentId],
  );
  const selectedMarketHydrationKey = selectedRawImportedInstrument
    ? `${selectedRawImportedInstrument.instrument.id}:${selectedRawImportedInstrument.tradeCount}:${selectedRawImportedInstrument.firstTradeAt}:${selectedRawImportedInstrument.lastTradeAt}`
    : undefined;
  const selectedIntradayReady = Boolean(
    selectedRawImportedInstrument &&
      selectedMarketHydrationKey &&
      marketIntradayReadyKeys[selectedRawImportedInstrument.instrument.id] === selectedMarketHydrationKey &&
      marketIntradayKeys.current.get(selectedRawImportedInstrument.instrument.id) === selectedMarketHydrationKey,
  );
  const importedAvailability = useMemo(
    () =>
      resolveEpisodeTimeframeAvailability(
        selectedMarketState,
        selectedEpisode,
      ),
    [selectedEpisode, selectedMarketState],
  );
  const selectedDailySource = useMemo(
    () => hasSelectedImportedInstrument ? selectedMarketState.daily.map(dailyRecordToKnowledgeCandle) : [],
    [hasSelectedImportedInstrument, selectedMarketState.daily],
  );
  const selectedIntradaySource = useMemo(
    () => hasSelectedImportedInstrument ? selectedMarketState.intraday.map(intervalRecordToCandle) : [],
    [hasSelectedImportedInstrument, selectedMarketState.intraday],
  );
  const activeImportedSource = isIntradayTimeframe(timeframe) ? selectedIntradaySource : selectedDailySource;
  const is15mSourceUnavailable = timeframe === "15m" && selectedMarketState.intradayInterval !== "15m";
  const importedSourceCandles = useMemo(
    () => !hasSelectedImportedInstrument || is15mSourceUnavailable ? [] : activeImportedSource,
    [hasSelectedImportedInstrument, activeImportedSource, is15mSourceUnavailable],
  );
  const importedTimelineCandles = useMemo(
    () =>
      hasSelectedImportedInstrument && selectedImportedInstrumentMarket !== undefined
        ? aggregateVisibleCandles(
            importedSourceCandles,
          timeframe,
          selectedImportedInstrumentMarket,
          selectedMarketState.intradayInterval,
        )
        : [],
    [
      importedSourceCandles,
      hasSelectedImportedInstrument,
      selectedImportedInstrumentMarket,
      selectedMarketState.intradayInterval,
      timeframe,
    ],
  );
  const recallIntradayCandles = useMemo<Partial<Record<Timeframe, Candle[]>>>(
    () => {
      if (!hasSelectedImportedInstrument || selectedImportedInstrumentMarket === undefined) return {};
      return Object.fromEntries(
        (["15m", "1h", "4h"] as Timeframe[]).map((nextTimeframe) => [
          nextTimeframe,
          aggregateVisibleCandles(
            nextTimeframe === "15m" && selectedMarketState.intradayInterval !== "15m" ? [] : selectedIntradaySource,
            nextTimeframe,
            selectedImportedInstrumentMarket,
            selectedMarketState.intradayInterval,
          ),
        ]),
      );
    },
    [hasSelectedImportedInstrument, selectedImportedInstrumentMarket, selectedIntradaySource, selectedMarketState.intradayInterval],
  );
  const recallDailyCandles = useMemo<Partial<Record<Timeframe, Candle[]>>>(
    () => {
      if (!hasSelectedImportedInstrument || selectedImportedInstrumentMarket === undefined) return {};
      return {
        "1D": [...selectedDailySource].sort((left, right) => left.time.localeCompare(right.time)),
        "1W": aggregateCandles(
          selectedDailySource,
          "1W",
          { sourceInterval: "1D", market: selectedImportedInstrumentMarket },
        ),
      };
    },
    [hasSelectedImportedInstrument, selectedImportedInstrumentMarket, selectedDailySource],
  );
  const recallCandlesByTimeframe = useMemo<Partial<Record<Timeframe, Candle[]>>>(
    () => ({ ...recallIntradayCandles, ...recallDailyCandles }),
    [recallIntradayCandles, recallDailyCandles],
  );
  const effectiveImportedCursor = importedCursor;
  const selectedReplayExecutions = selectedEpisode?.executions;
  const activeCursor = useMemo(
    () => hasSelectedImportedInstrument
      ? historyMode === "history"
        ? latestImportedHistoryCursor(effectiveImportedCursor, importedTimelineCandles, selectedReplayExecutions ?? [])
        : effectiveImportedCursor
      : frame.cursor,
    [hasSelectedImportedInstrument, historyMode, effectiveImportedCursor, importedTimelineCandles, selectedReplayExecutions, frame.cursor],
  );
  const importedReplay = useMemo(() => createImportedReplay({
    candles: importedTimelineCandles,
    executions: selectedReplayExecutions ?? [],
    storedCursor: effectiveImportedCursor,
  }), [importedTimelineCandles, selectedReplayExecutions, effectiveImportedCursor]);
  const importedCanGoForward = importedTimelineCandles.some(
    (candle) => candleKnowledgeAt(candle) > activeCursor,
  );

  const demoChartCandles = useMemo(
    () => aggregateCandles(frame.candles15m, timeframe),
    [frame.candles15m, timeframe],
  );
  // The sidebar also consumes the demo snapshot while an imported chart is open.
  const demoSnapshot = useMemo(() => createReplaySnapshot({
    candles: demoChartCandles, executions: frame.executions, cursor: frame.cursor,
  }), [demoChartCandles, frame.executions, frame.cursor]);
  const legacyChartData = useMemo(() => selectedImportedInstrument ? null : {
    snapshot: demoSnapshot,
    positionEvents: [...new Map(demoSnapshot.executions.flatMap(execution => execution.source.positionEvents ?? []).map(event => [event.id, event])).values()],
  }, [selectedImportedInstrument, demoSnapshot]);

  return {
    selectedImportedInstrumentId,
    legacyChartData,
    importedAvailability,
    importedCanGoForward,
    selectedMarketState,
    selectedMarketHydrationKey,
    effectiveImportedCursor,
    importedTimelineCandles,
    importedReplay,
    demoSnapshot,
    selectedIntradayReady,
    recallCandlesByTimeframe,
    activeCursor,
  };
}
