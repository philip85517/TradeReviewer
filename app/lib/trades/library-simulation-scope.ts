import type { SharedScope } from "../reviews/shared-scope";
import type { ReviewQueueItem } from "../reviews/review-queue";
import type { TradeLibraryEntry } from "./library";
import { tradingViewEpisodeBusinessScope } from "./tradingview-account-identity";
import type { TradeEpisode } from "./types";

/** The local browse value used while a shared simulation scope has no run. */
const UNSELECTED_SIMULATION_RUN = "__unselected_simulation_run__";

/** Use the entry nature when the episode has no known nature. */
export function sharedEpisodeNature(
  entryNature: SharedScope["nature"] | undefined,
  episode: TradeEpisode,
): SharedScope["nature"] {
  if (episode.tradeNature && episode.tradeNature !== "unknown") return episode.tradeNature;
  return entryNature ?? "unknown";
}

/** Preserve the legacy run fallback order while keeping canonical evidence whole-account. */
function simulationRunIdForEpisode(
  entryRunId: string | null | undefined,
  episode: TradeEpisode,
  businessScope = tradingViewEpisodeBusinessScope(episode),
): string | null {
  if (businessScope) return businessScope.simulationRunId;
  return episode.simulationRunId ??
    entryRunId ??
    episode.executions.find(execution => execution.source.simulationRunId)?.source.simulationRunId ??
    null;
}

/** Shared fallback used by queue rows and the workspace's run option builder. */
export function simulationRunIdForReviewRow(row: ReviewQueueItem): string | null {
  return simulationRunIdForEpisode(row.entry.simulationRunId, row.item.episode);
}

type SimulationRunInstrument = { instrumentName: string; symbol: string };

type SharedSimulationRunOption = Readonly<{ id: string; label: string }>;
type SharedSimulationRunLabel = (id: string, instrument: SimulationRunInstrument) => string;

/** Build shared run options and report matched non-canonical executions with no run. */
export function buildSharedSimulationRunState(
  entries: readonly TradeLibraryEntry[],
  scope: Pick<SharedScope, "nature" | "accountIds">,
  formatLabel: SharedSimulationRunLabel,
): { options: SharedSimulationRunOption[]; hasMissingRun: boolean } {
  if (scope.nature !== "simulation") return { options: [], hasMissingRun: false };
  const runs = new Map<string, SimulationRunInstrument>();
  let hasMissingRun = false;
  for (const entry of entries) {
    for (const item of entry.episodes) {
      if (sharedEpisodeNature(entry.tradeNature, item.episode) !== "simulation") continue;
      if (scope.accountIds.length > 0 && !scope.accountIds.includes(item.episode.accountId)) continue;
      const businessScope = tradingViewEpisodeBusinessScope(item.episode);
      const runId = simulationRunIdForEpisode(entry.simulationRunId, item.episode, businessScope);
      if (item.episode.executions.length > 0 && !businessScope && !runId) {
        hasMissingRun = true;
      }
      if (runId && !runs.has(runId)) {
        runs.set(runId, { instrumentName: entry.instrument.name, symbol: entry.instrument.symbol });
      }
    }
  }
  const options = [...runs.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id, instrument]) => ({ id, label: formatLabel(id, instrument) }));
  return { options, hasMissingRun };
}

type SharedSimulationRunResolution = Readonly<{
  hasCanonicalSimulationScope: boolean;
  simulationScopeNeedsRun: boolean;
  effectiveSimulationRunId: string;
}>;

/** Keep a local run only when the library has no shared scope. */
export function resolveSharedSimulationRun(
  entries: readonly TradeLibraryEntry[],
  sharedScope: SharedScope | undefined,
  localSimulationRunId: string,
): SharedSimulationRunResolution {
  const hasCanonicalSimulationScope = Boolean(sharedScope?.nature === "simulation" &&
    sharedScope.simulationRunId === null &&
    entries.some(entry => entry.episodes.some(({ episode }) =>
      tradingViewEpisodeBusinessScope(episode)?.tradeNature === "simulation" &&
      (sharedScope.accountIds.length === 0 || sharedScope.accountIds.includes(episode.accountId)),
    )));
  const simulationScopeNeedsRun = Boolean(
    sharedScope?.nature === "simulation" && !sharedScope.simulationRunId && !hasCanonicalSimulationScope,
  );
  const effectiveSimulationRunId = sharedScope
    ? (sharedScope.nature === "simulation"
      ? sharedScope.simulationRunId ?? (hasCanonicalSimulationScope ? "all" : UNSELECTED_SIMULATION_RUN)
      : "all")
    : localSimulationRunId;
  return { hasCanonicalSimulationScope, simulationScopeNeedsRun, effectiveSimulationRunId };
}
