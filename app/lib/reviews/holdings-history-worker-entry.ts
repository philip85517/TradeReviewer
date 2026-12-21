import {
  computeHoldingsHistory,
  type HoldingsHistoryWorkerDataset,
  type HoldingsHistoryWorkerRequestMessage,
  type HoldingsHistoryWorkerResponseMessage,
} from "./holdings-history-worker-protocol";

type WorkerScope = {
  addEventListener(type: "message", listener: (event: MessageEvent<HoldingsHistoryWorkerRequestMessage>) => void): void;
  postMessage(message: HoldingsHistoryWorkerResponseMessage): void;
};

const workerScope = globalThis as unknown as WorkerScope;

let dataset: HoldingsHistoryWorkerDataset | null = null;

workerScope.addEventListener("message", event => {
  const message = event.data;
  if (message.kind === "set-dataset") {
    dataset = message.dataset;
    return;
  }
  const { requestId, datasetId, observationScope, currentDayScope, asOf, fxSnapshot, targetCurrency } = message.query;
  try {
    if (!dataset || dataset.datasetId !== datasetId) throw new Error("持仓历史 Worker 数据集未就绪");
    workerScope.postMessage({ requestId, result: computeHoldingsHistory({
      identity: datasetId,
      entries: dataset.entries,
      observationScope,
      currentDayScope,
      instrumentMetadata: dataset.instrumentMetadata,
      candlesByInstrument: dataset.candlesByInstrument,
      asOf,
      fxSnapshot,
      targetCurrency,
    }) });
  } catch (error) {
    workerScope.postMessage({
      requestId,
      error: error instanceof Error && error.message ? error.message : String(error),
    });
  }
});
