import "server-only";

import type { DatabaseSync } from "node:sqlite";
import type {
  StrategyExecutionModel,
  StrategyInputSource,
  StrategyRun,
} from "../contracts/strategy";
import { barsThrough } from "./strategy-market-read";
import { readJson, readRunCheckpoints, readRunDecisions } from "./strategy-read";
import { DEMO_EXECUTION, DEMO_SOURCE } from "./strategy-sample";

type Row = Record<string, unknown>;

const text = (value: unknown) => String(value ?? "");
const validDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

export type StrategyRunProjectionRead =
  | { kind: "not-found" }
  | { kind: "invalid-view-date" }
  | { kind: "incomplete-view-date" }
  | { kind: "ok"; run: StrategyRun };

/**
 * Read one run and assemble its historical projection without API concerns.
 * Query order is intentional and matches the legacy service path.
 */
export function readStrategyRunProjection(
  db: DatabaseSync,
  runId: string,
  requestedViewDate?: string,
): StrategyRunProjectionRead {
  const row = db
    .prepare(
      "SELECT r.*,v.strategy_id FROM strategy_runs r JOIN strategy_versions v ON v.id=r.strategy_version_id WHERE r.id=?",
    )
    .get(runId) as Row | undefined;
  if (!row) return { kind: "not-found" };

  const latest = text(row.last_complete_date);
  const viewDate = requestedViewDate ?? text(row.view_date);
  if (
    !validDate(viewDate) ||
    viewDate < text(row.start_date) ||
    viewDate > latest
  ) {
    return { kind: "invalid-view-date" };
  }
  if (
    !db
      .prepare("SELECT 1 FROM strategy_checkpoints WHERE run_id=? AND date=?")
      .get(runId, viewDate)
  ) {
    return { kind: "incomplete-view-date" };
  }

  const visibleBars = barsThrough(db, runId, viewDate);
  const checkpoints = readRunCheckpoints(db, runId, viewDate);
  return {
    kind: "ok",
    run: {
      id: text(row.id),
      strategyId: text(row.strategy_id),
      strategyVersionId: text(row.strategy_version_id),
      status: text(row.status) as StrategyRun["status"],
      source: readJson<StrategyInputSource>(row.source_json, DEMO_SOURCE),
      execution: readJson<StrategyExecutionModel>(
        row.execution_json,
        DEMO_EXECUTION,
      ),
      startDate: text(row.start_date),
      viewDate,
      latestDate: latest,
      revision: Number(row.revision),
      bars: visibleBars,
      checkpoints,
      checkpoint: checkpoints.at(-1),
      decisions: readRunDecisions(db, runId, viewDate),
      createdAt: text(row.created_at),
      updatedAt: text(row.updated_at),
    },
  };
}
