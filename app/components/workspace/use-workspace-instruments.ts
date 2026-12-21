import { useEffect, useMemo, useRef } from "react";
import type { RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import {
  buildCachedHoldingIds,
  buildCachedInstrumentOverlay,
  buildCachedInstrumentSummaries,
  type InstrumentHoldingCache,
  type InstrumentOverlayCache,
  type InstrumentSummaryCache,
} from "../../lib/reviews/instrument-derived-cache";
import type { TradingRoomMetadataInput, TradingRoomInstrumentMetadata } from "../../lib/reviews/trading-room-scope";
import { sortedEpisodes } from "./market-read";
import type { RetainedDisplay } from "./workspace-bootstrap";
import { DEMO_INSTRUMENT } from "./demo-session";
import type { StoredInstrument } from "../../lib/storage/sqlite-contracts";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";

type UseWorkspaceInstrumentsInput = {
  evidencePublication?: RecallEvidencePublication;
  importedExecutions: TradeExecution[];
  retained?: RetainedDisplay;
  reloadKey: number;
  selectedInstrumentId: string;
  selectedEpisodeId: string;
  storedInstruments: StoredInstrument[];
  showDemo: boolean;
};

export function useWorkspaceInstruments({
  evidencePublication,
  importedExecutions,
  retained,
  reloadKey,
  selectedInstrumentId,
  selectedEpisodeId,
  storedInstruments,
  showDemo,
}: UseWorkspaceInstrumentsInput) {
  const instrumentSummaryCacheRef = useRef<InstrumentSummaryCache | undefined>(undefined);
  const currentPublication = evidencePublication?.effectiveExecutions === importedExecutions ? evidencePublication : undefined;
  const currentDisplay = currentPublication?.displaySnapshot ?? (
    retained && retained.executions === importedExecutions && retained.reloadKey === reloadKey
      ? retained.display
      : undefined
  );
  const rawImportedResult = useMemo(
    // The cache is deliberately render-local state carried across publications;
    // this preserves the host's identity reuse without scheduling a rerender.
    // eslint-disable-next-line react-hooks/refs
    () => currentDisplay ? undefined : buildCachedInstrumentSummaries(instrumentSummaryCacheRef.current, importedExecutions),
    [currentDisplay, importedExecutions],
  );
  useEffect(() => {
    if (rawImportedResult) instrumentSummaryCacheRef.current = rawImportedResult.cache;
  }, [rawImportedResult]);
  const rawImportedInstruments = currentDisplay?.summaries ?? rawImportedResult!.summaries;
  const rawImportedInstrumentHydrationKey = useMemo(
    () => rawImportedInstruments
      .map((summary) => `${summary.instrument.id}:${summary.tradeCount}:${summary.firstTradeAt}:${summary.lastTradeAt}`)
      .join("|"),
    [rawImportedInstruments],
  );

  const instrumentHoldingCacheRef = useRef<InstrumentHoldingCache | undefined>(undefined);
  const holdingResult = useMemo(
    // eslint-disable-next-line react-hooks/refs
    () => buildCachedHoldingIds(instrumentHoldingCacheRef.current, rawImportedInstruments),
    [rawImportedInstruments],
  );
  useEffect(() => { instrumentHoldingCacheRef.current = holdingResult.cache; }, [holdingResult.cache]);

  const instrumentOverlayCacheRef = useRef<InstrumentOverlayCache | undefined>(undefined);
  const importedResult = useMemo(
    // eslint-disable-next-line react-hooks/refs
    () => buildCachedInstrumentOverlay(instrumentOverlayCacheRef.current, rawImportedInstruments, storedInstruments),
    [rawImportedInstruments, storedInstruments],
  );
  useEffect(() => { instrumentOverlayCacheRef.current = importedResult.cache; }, [importedResult.cache]);
  const importedInstruments = importedResult.summaries;
  const instrumentMetadata = useMemo<TradingRoomMetadataInput>(() => {
    const metadata = new Map<string, TradingRoomInstrumentMetadata>();
    for (const storedInstrument of storedInstruments) {
      const resolved = storedInstrument.metadata;
      if (!resolved) continue;
      metadata.set(storedInstrument.id, {
        market: resolved.market,
        symbol: resolved.symbol,
        assetType: resolved.assetType,
      });
    }
    return metadata;
  }, [storedInstruments]);
  const selectedRawImportedInstrument = rawImportedInstruments.find(
    (item) => item.instrument.id === selectedInstrumentId,
  );
  const selectedImportedInstrument = importedInstruments.find(
    (item) => item.instrument.id === selectedInstrumentId,
  );
  const episodes = useMemo(
    () => currentDisplay && selectedInstrumentId
      ? currentDisplay.episodesForInstrument(selectedInstrumentId)
      : sortedEpisodes(selectedImportedInstrument),
    [currentDisplay, selectedInstrumentId, selectedImportedInstrument],
  );
  const selectedEpisode: TradeEpisode | undefined = selectedEpisodeId
    ? episodes.find((episode) => episode.id === selectedEpisodeId)
    : episodes[0];
  const selectedReplayIdentity = `${selectedRawImportedInstrument?.instrument.id ?? ""}:${selectedEpisode?.id ?? ""}`;
  const searchableInstruments = useMemo(
    () => [
      ...(showDemo
        ? [{
            id: "demo",
            name: DEMO_INSTRUMENT.name,
            symbol: DEMO_INSTRUMENT.symbol,
            market: DEMO_INSTRUMENT.market,
          }]
        : []),
      ...importedInstruments.map(({ instrument }) => ({
        id: instrument.id,
        name: instrument.name,
        symbol: instrument.symbol,
        market: instrument.market,
      })),
    ],
    [importedInstruments, showDemo],
  );

  return {
    currentPublication, currentDisplay, rawImportedInstruments,
    rawImportedInstrumentHydrationKey, holdingResult, importedInstruments,
    instrumentMetadata, selectedRawImportedInstrument, selectedImportedInstrument,
    episodes, selectedEpisode, selectedReplayIdentity, searchableInstruments,
    instrumentSummaryCacheRef,
  };
}
