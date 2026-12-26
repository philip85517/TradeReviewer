import { canonicalMigrationPlanDigest } from "./tradingview-account-migration-plan";
import type {
  TradingViewMigrationCommitRequest,
  TradingViewMigrationExpectedAffectedRow,
  TradingViewMigrationRollbackRequest,
} from "./tradingview-account-migration-contracts";

type TradingViewMigrationRequestSummary = Readonly<Record<string, unknown>>;

function normalizedAffectedRows(rows: readonly TradingViewMigrationExpectedAffectedRow[] | undefined): TradingViewMigrationExpectedAffectedRow[] {
  return [...(rows ?? [])]
    .map((row) => ({ table: row.table, key: row.key, beforeDigest: row.beforeDigest }))
    .sort((left, right) => `${left.table}\u0000${left.key}\u0000${left.beforeDigest}`.localeCompare(`${right.table}\u0000${right.key}\u0000${right.beforeDigest}`));
}

export function normalizedCommitRequest(request: TradingViewMigrationCommitRequest): TradingViewMigrationRequestSummary {
  return {
    operationId: request.operationId,
    idempotencyKey: request.idempotencyKey,
    planDigest: request.planDigest,
    baseSnapshotDigest: request.baseSnapshotDigest,
    episodeMapDigest: request.episodeMapDigest ?? null,
    expectedAffectedRows: normalizedAffectedRows(request.expectedAffectedRows),
    provisionalPrincipalAction: request.provisionalPrincipalAction ?? null,
  };
}

export function normalizedRollbackRequest(request: TradingViewMigrationRollbackRequest): TradingViewMigrationRequestSummary {
  return {
    operationId: request.operationId,
    rollbackOperationId: request.rollbackOperationId,
    expectedAfterSnapshotDigest: request.expectedAfterSnapshotDigest,
  };
}

export function requestDigest(value: unknown): string {
  return canonicalMigrationPlanDigest(value);
}
