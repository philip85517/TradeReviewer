import type { ReviewQueueItem } from "../../lib/reviews/review-queue";
import { tradeNatureForReviewRow } from "./library-browse-state";
import { tradingViewEpisodeBusinessScope } from "../../lib/trades/tradingview-account-identity";

type LibraryRoundGroupBase = Readonly<{ key: string; rows: ReviewQueueItem[] }>;

type LibraryRoundGroupIdentity =
  | Readonly<{ kind: "live"; scope: null; runId: null }>
  | Readonly<{ kind: "unknown"; scope: null; runId: null }>
  | Readonly<{ kind: "simulation"; scope: "canonical-account"; runId: null }>
  | Readonly<{ kind: "simulation"; scope: "missing-run"; runId: null }>
  | Readonly<{ kind: "simulation"; scope: "run"; runId: string }>;

export type LibraryRoundGroup = LibraryRoundGroupBase & LibraryRoundGroupIdentity;

/** Keep the existing episode-then-entry run lookup order at the display boundary. */
function libraryRoundRunId(row: ReviewQueueItem): string | null {
  return row.item.episode.simulationRunId ?? row.entry.simulationRunId ?? null;
}

function identityForRow(row: ReviewQueueItem): LibraryRoundGroupIdentity {
  const nature = tradeNatureForReviewRow(row);
  if (nature === "live") return { kind: "live", scope: null, runId: null };
  if (nature === "unknown") return { kind: "unknown", scope: null, runId: null };

  // A canonical TradingView account is one business identity. Source runs are
  // provenance and must not split its visible rounds into separate groups.
  if (tradingViewEpisodeBusinessScope(row.item.episode)) {
    return { kind: "simulation", scope: "canonical-account", runId: null };
  }

  const runId = libraryRoundRunId(row);
  return runId === null || runId.trim().length === 0
    ? { kind: "simulation", scope: "missing-run", runId: null }
    : { kind: "simulation", scope: "run", runId };
}

// JSON keeps the identity structured for grouping while distinguishing a
// missing run from a real run whose ID happens to be "unknown". Consumers use
// the identity fields below; no caller parses this key back into an ID.
function identityKey(identity: LibraryRoundGroupIdentity) {
  return JSON.stringify(identity);
}

export function groupLibraryRoundRows(rows: ReviewQueueItem[]): LibraryRoundGroup[] {
  const grouped = new Map<string, LibraryRoundGroup>();
  for (const row of rows) {
    const identity = identityForRow(row);
    const key = identityKey(identity);
    const group = grouped.get(key);
    if (group) group.rows.push(row);
    else grouped.set(key, { key, ...identity, rows: [row] });
  }
  return [...grouped.values()];
}

/** Count real non-canonical simulation runs without allocating grouped rows. */
export function librarySimulationRunIds(rows: ReviewQueueItem[]): Set<string> {
  const runIds = new Set<string>();
  for (const row of rows) {
    const identity = identityForRow(row);
    if (identity.kind === "simulation" && identity.scope === "run") runIds.add(identity.runId);
  }
  return runIds;
}
