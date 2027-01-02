"use client";

import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { TradeExecution } from "../../lib/trades/types";
import type { GlobalMarketRefreshInventoryItem } from "../../lib/market/refresh-summary";
import { buildInstrumentTradeSummaries } from "../../lib/trades/instruments";
import { summarizePersistedMarketDataJobs } from "../../lib/market/refresh-summary";

/** The recovery state is intentionally separate from the worker state. */
export type MarketRecoveryPhase =
  | "idle"
  | "preparing"
  | "reading"
  | "read-failed"
  | "verified"
  | "stale"
  | "confirming"
  | "running"
  | "cancelling"
  | "cancelled"
  | "checking-result"
  | "unconfirmed"
  | "completed";

export type MarketRecoveryJobIdentity = {
  instrumentId: string;
  symbol: string;
  market: string;
  requestedAt: string;
  status: MarketDataJob["status"];
  errorCode?: string;
  errorMessage?: string;
  intervals: ReadonlyArray<{
    interval: string;
    status: string;
    message?: string;
    errorCode?: string;
    errorMessage?: string;
    archive?: MarketDataJob["intervals"][number]["archive"];
  }>;
};

export type MarketRecoverySnapshot = {
  /** The data/account scope that was visible when the list was read. */
  scopeKey: string;
  readAt: string;
  /** Deterministic version of the saved jobs and inventory identities. */
  jobVersion: string;
  taskIdentity: string;
  ledgerIdentity: string;
  inventoryIds: readonly string[];
  unfinishedIds: readonly string[];
  savedIds: readonly string[];
  unsavedIds: readonly string[];
  retryableCount?: number;
  /** Full in-memory cancellation batch, retained for set comparison only. */
  temporaryIds: readonly string[];
  temporaryOnlyIds: readonly string[];
  currentOnlyIds: readonly string[];
  jobs: readonly MarketRecoveryJobIdentity[];
};

export type MarketRecoveryActions = {
  phase: MarketRecoveryPhase;
  scopeKey: string;
  snapshot?: MarketRecoverySnapshot;
  error?: string;
  start: () => Promise<MarketRecoverySnapshot | undefined>;
  /** Revalidates the snapshot under the global lock before starting work. */
  confirm: () => Promise<boolean>;
  cancel: () => void;
  exit: () => void;
};

export const duplicateRefreshNotice = "本页已请求更新行情，本次操作未重复提交。";
function jobIdentity(job: MarketDataJob): MarketRecoveryJobIdentity {
  return {
    instrumentId: job.instrumentId,
    symbol: job.symbol,
    market: job.market,
    requestedAt: job.requestedAt,
    status: job.status,
    ...(job.error?.code === undefined ? {} : { errorCode: job.error.code }),
    ...(job.error?.message === undefined ? {} : { errorMessage: job.error.message }),
    intervals: job.intervals.map(interval => ({
      interval: interval.interval,
      status: interval.status,
      ...(interval.message === undefined ? {} : { message: interval.message }),
      ...(interval.error?.code === undefined ? {} : { errorCode: interval.error.code }),
      ...(interval.error?.message === undefined ? {} : { errorMessage: interval.error.message }),
      ...(interval.archive === undefined ? {} : { archive: interval.archive }),
    })),
  };
}

function identityKey(value: unknown) {
  return JSON.stringify(value);
}

export function marketRecoveryJobIdentity(job: MarketDataJob) {
  return jobIdentity(job);
}

export function marketRecoveryVersion(
  scopeKey: string,
  inventoryIds: readonly string[],
  unfinishedIds: readonly string[],
  jobs: readonly MarketRecoveryJobIdentity[],
) {
  return identityKey({
    scopeKey,
    inventoryIds: [...inventoryIds].sort(),
    unfinishedIds: [...unfinishedIds].sort(),
    jobs: [...jobs].sort((a, b) => a.instrumentId.localeCompare(b.instrumentId)),
  });
}

export function recoverySnapshotMatches(
  snapshot: MarketRecoverySnapshot,
  next: MarketRecoverySnapshot,
) {
  return snapshot.scopeKey === next.scopeKey &&
    snapshot.jobVersion === next.jobVersion &&
    snapshot.taskIdentity === next.taskIdentity &&
    snapshot.ledgerIdentity === next.ledgerIdentity &&
    identityKey(snapshot.unfinishedIds) === identityKey(next.unfinishedIds);
}

export type ReadMarketRecoveryArgs = {
  storageClient: Pick<SqliteHttpClient, "getBootstrap">;
  currentExecutionSnapshot: () => TradeExecution[];
  resumeScopeKey: string;
  temporaryIds?: readonly string[];
};

/** Never project a preflight read into the visible queue before confirmation. */
export async function readUnfinishedMarketData({
  storageClient, currentExecutionSnapshot, resumeScopeKey, temporaryIds = [],
}: ReadMarketRecoveryArgs) {
  const bootstrap = await storageClient.getBootstrap();
  const inventory: GlobalMarketRefreshInventoryItem[] =
    buildInstrumentTradeSummaries(currentExecutionSnapshot()).map(({ instrument }) => ({
      instrumentId: instrument.id,
      symbol: instrument.symbol,
      market: instrument.market,
    }));
  const jobs = Object.fromEntries(
    bootstrap.marketDataJobs.map(job => [job.instrumentId, job]),
  );
  const summary = summarizePersistedMarketDataJobs(bootstrap.marketDataJobs, inventory);
  const unfinishedIds = summary.unfinishedInstrumentIds;
  const selectedJobs = unfinishedIds
    .map(id => jobs[id])
    .filter((job): job is MarketDataJob => Boolean(job));
  const inventoryIds = inventory.map(item => item.instrumentId);
  const identities = selectedJobs.map(jobIdentity);
  const savedIds = selectedJobs.map(job => job.instrumentId);
  const unsavedIds = unfinishedIds.filter(id => !jobs[id]);
  const temporary = [...new Set(temporaryIds)];
  const temporarySet = new Set(temporary);
  const currentSet = new Set(unfinishedIds);
  const taskIdentity = identityKey([...unfinishedIds].sort());
  const ledgerIdentity = identityKey([...inventoryIds].sort());
  const jobVersion = marketRecoveryVersion(
    resumeScopeKey,
    inventoryIds,
    unfinishedIds,
    identities,
  );

  const snapshot: MarketRecoverySnapshot = {
    scopeKey: resumeScopeKey,
    readAt: new Date().toISOString(),
    jobVersion,
    taskIdentity,
    ledgerIdentity,
    inventoryIds,
    unfinishedIds,
    savedIds,
    unsavedIds,
    retryableCount: summary.retryable,
    temporaryIds: temporary,
    temporaryOnlyIds: temporary.filter(id => !currentSet.has(id)),
    currentOnlyIds: unfinishedIds.filter(id => !temporarySet.has(id)),
    jobs: identities,
  };
  return { snapshot, jobs, summary };
}
