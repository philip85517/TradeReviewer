import type { DailyCandleRecord } from "../market/contracts";
import type { TradeLibraryEntry } from "../trades/library";
import {
  buildHoldingsHistory,
  type HoldingsHistoryModel,
} from "./trading-room-history";
import type {
  RoomFxSnapshot,
  RoomScope,
  RoomTargetCurrency,
  TradingRoomMetadataInput,
} from "./trading-room-scope";

/** Full input retained by the controller/fallback path. */
export type HoldingsHistoryWorkerInput = {
  identity: string;
  entries: readonly TradeLibraryEntry[];
  observationScope: RoomScope;
  currentDayScope: RoomScope;
  instrumentMetadata?: TradingRoomMetadataInput;
  candlesByInstrument?: Readonly<Record<string, readonly DailyCandleRecord[] | undefined>>;
  /** Both windows use this same as-of instant so the result is one snapshot. */
  asOf?: string;
  fxSnapshot?: RoomFxSnapshot;
  targetCurrency?: RoomTargetCurrency;
};

/** Immutable, reusable worker dataset. It is sent only when one of the base
 * references changes (entries, candles, or instrument metadata). */
export type HoldingsHistoryWorkerDataset = {
  datasetId: string;
  entries: readonly TradeLibraryEntry[];
  instrumentMetadata?: TradingRoomMetadataInput;
  candlesByInstrument?: Readonly<Record<string, readonly DailyCandleRecord[] | undefined>>;
};

/** Small per-filter query. It deliberately contains no entries/candles. */
export type HoldingsHistoryWorkerQuery = {
  requestId: number;
  datasetId: string;
  observationScope: RoomScope;
  currentDayScope: RoomScope;
  asOf?: string;
  fxSnapshot?: RoomFxSnapshot;
  targetCurrency?: RoomTargetCurrency;
};

export type HoldingsHistoryWorkerResult = {
  observation: HoldingsHistoryModel;
  currentDay: HoldingsHistoryModel;
};

export type HoldingsHistoryWorkerRequestMessage =
  | { kind: "set-dataset"; dataset: HoldingsHistoryWorkerDataset }
  | { kind: "query"; query: HoldingsHistoryWorkerQuery };

export type HoldingsHistoryWorkerResponseMessage =
  | { requestId: number; result: HoldingsHistoryWorkerResult }
  | { requestId: number; error: string };

export function computeHoldingsHistory(input: HoldingsHistoryWorkerInput): HoldingsHistoryWorkerResult {
  const shared = {
    instrumentMetadata: input.instrumentMetadata,
    candlesByInstrument: input.candlesByInstrument,
    asOf: input.asOf,
    fxSnapshot: input.fxSnapshot,
    targetCurrency: input.targetCurrency,
  };
  return {
    observation: buildHoldingsHistory(input.entries, { ...shared, scope: input.observationScope }),
    currentDay: buildHoldingsHistory(input.entries, { ...shared, scope: input.currentDayScope }),
  };
}
