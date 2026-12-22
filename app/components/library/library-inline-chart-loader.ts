export type LibraryInlineChartModule = typeof import("../chart/replay-chart");

let replayChartLoad: Promise<LibraryInlineChartModule> | null = null;

/** Load the optional inline chart once, but allow an explicit retry after a
 * rejected chunk. Successful modules stay cached for later detail visits. */
export function createReplayChartLoad() {
  if (replayChartLoad) return replayChartLoad;
  const pending = import("../chart/replay-chart");
  replayChartLoad = pending;
  pending.catch(() => {
    if (replayChartLoad === pending) replayChartLoad = null;
  });
  return pending;
}
