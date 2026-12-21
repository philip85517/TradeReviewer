import type { DatabaseSync } from 'node:sqlite';

import { resolvedEpisodeTradeNatureOf, resolvedTradeNatureOf } from '../trades/nature-resolution';
import { SqliteStore } from '../storage/sqlite-store';
import { FullHomeStore } from './full-store';
import { validateFull } from './full-persistence';
import { executionContentVersion, type ExecutionContentRef } from './execution-content-ref';
import { HomeReadError } from './store';

export type HoldingReview = {
  releaseId: string;
  holdingId: string;
  accountId: string;
  instrumentId: string;
  market: string;
  episodeId: string;
  executionIds: string[];
  scopeRevision: string;
};

function fail(status: number, message: string): never {
  throw new HomeReadError(status, message);
}

function inputText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(400, `${label}无效`);
  return value as string;
}

function sameRef(a: ExecutionContentRef, b: ExecutionContentRef): boolean {
  return a.schemaVersion === b.schemaVersion &&
    a.executionId === b.executionId &&
    a.rawVersion === b.rawVersion &&
    a.effectiveVersion === b.effectiveVersion;
}

function sourceRefList(value: unknown): ExecutionContentRef[] {
  if (!Array.isArray(value) || !value.length) fail(409, '持仓没有唯一的发布成交来源');
  const result: ExecutionContentRef[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(409, '持仓发布成交来源无效');
    const ref = item as Partial<ExecutionContentRef>;
    if (ref.schemaVersion !== 1 || typeof ref.executionId !== 'string' || !ref.executionId ||
      typeof ref.rawVersion !== 'string' || !ref.rawVersion ||
      typeof ref.effectiveVersion !== 'string' || !ref.effectiveVersion || ids.has(ref.executionId)) {
      fail(409, '持仓发布成交来源存在歧义');
    }
    const executionId = ref.executionId as string;
    const rawVersion = ref.rawVersion as string;
    const effectiveVersion = ref.effectiveVersion as string;
    ids.add(executionId);
    result.push({ schemaVersion: 1, executionId, rawVersion, effectiveVersion });
  }
  return result;
}

function sameSet(left: Set<string>, right: Set<string>): boolean {
  return left.size === right.size && [...left].every(value => right.has(value));
}

/** Resolve an open real-trading holding to the one current episode it owns. */
export function resolveHoldingReview(
  db: DatabaseSync,
  version: string,
  holdingId: string,
  accountId: string,
): HoldingReview {
  // Keep this guard even though full-http validates the query parameters: this
  // function is also a direct read API and must not silently coerce input.
  const releaseId = inputText(version, '首页版本');
  const requestedHoldingId = inputText(holdingId, '持仓');
  const requestedAccountId = inputText(accountId, '账户');

  const detail = new FullHomeStore(db).detail(releaseId, {
    kind: 'position',
    id: requestedHoldingId,
    accountScope: [requestedAccountId],
    sourceContext: 'holding-review',
  });
  if (detail.items.length !== 1 || detail.holding?.id !== requestedHoldingId) fail(409, '持仓身份存在歧义，无法安全进入复盘');
  const item = detail.items[0]!;
  if (item.accountId !== requestedAccountId) fail(404, '持仓不属于当前账户');
  if (!item.open) fail(409, '该持仓已平仓，无法进入当前复盘');

  let full;
  try {
    full = validateFull(db, releaseId);
  } catch (error) {
    if (error instanceof HomeReadError) throw error;
    fail(503, '首页发布版本校验失败，请刷新后重试');
  }
  if (!full) fail(503, '首页发布版本校验失败，请刷新后重试');

  const allocations = full.modules.allocations.filter(allocation =>
    allocation.positionKey === item.positionKey &&
    allocation.accountId === requestedAccountId &&
    allocation.instrumentId === item.instrumentId,
  );
  if (allocations.length !== 1) fail(409, '持仓发布分配不存在或不唯一');
  const allocation = allocations[0]!;
  const refs = sourceRefList(allocation.sourceRefs);
  const partRefs = allocation.parts?.length
    ? sourceRefList(allocation.parts.map(part => part.sourceRef))
    : refs;
  const expectedIds = new Set(refs.map(ref => ref.executionId));
  if (!sameSet(expectedIds, new Set(partRefs.map(ref => ref.executionId)))) {
    fail(409, '持仓发布成交分配不完整');
  }

  // Read the current effective source, including raw/effective versioning and
  // monthly-history overlays. A stale publication must never choose a fill by
  // ordinal or by the first matching row.
  let source: ReturnType<SqliteStore['getLibraryScope']>;
  try {
    source = new SqliteStore(db).getLibraryScope({ accountId: requestedAccountId, instrumentId: item.instrumentId });
  } catch (error) {
    if (error instanceof HomeReadError) throw error;
    fail(503, '当前实盘成交来源不可读，请刷新后重试');
  }
  if (source.bootstrap.executions.some(execution => resolvedTradeNatureOf(execution) === 'unknown')) {
    fail(409, '当前账户标的存在未确认交易性质，请核对后重试');
  }
  const rawById = new Map(source.bootstrap.executions.map(execution => [execution.id, execution]));
  const effectiveById = new Map(source.effectiveExecutions.map(execution => [execution.id, execution]));
  const scoped = source.effectiveExecutions.filter(execution =>
    execution.accountId === requestedAccountId &&
    execution.instrument.id === item.instrumentId &&
    resolvedTradeNatureOf(execution) === 'live',
  );

  const currentIds = new Set(scoped.map(execution => execution.id));
  if (!sameSet(expectedIds, currentIds)) {
    fail(410, '持仓来源成交已删除或变更，请刷新首页后重试');
  }
  for (const ref of refs) {
    const raw = rawById.get(ref.executionId);
    const effective = effectiveById.get(ref.executionId);
    if (!raw || !effective) {
      fail(410, '持仓来源成交版本已变更，请刷新首页后重试');
    }
    const current: ExecutionContentRef = {
      schemaVersion: 1,
      executionId: ref.executionId,
      rawVersion: executionContentVersion(raw, 'raw'),
      effectiveVersion: executionContentVersion(effective, 'effective'),
    };
    if (!sameRef(ref, current)) {
      fail(410, '持仓来源成交版本已变更，请刷新首页后重试');
    }
  }

  // Use the library's effective episodes, including monthly document replacement
  // and cross-account IPO evidence, without rebuilding from partial history.
  const openEpisodes = source.evidenceEpisodes.filter(episode =>
    resolvedEpisodeTradeNatureOf(episode) === 'live' && episode.status === 'open',
  );
  if (openEpisodes.length === 0) fail(410, '该持仓已平仓或当前回合已过期');
  if (openEpisodes.length !== 1) fail(409, '当前账户标的存在多个未平回合，无法安全进入复盘');
  const episode = openEpisodes[0]!;
  if (episode.accountId !== requestedAccountId || episode.instrument.id !== item.instrumentId) {
    fail(409, '未平回合身份与持仓不一致');
  }
  if (episode.accuracy?.reasons.length || episode.directionKnown === false) {
    fail(409, '当前未平回合存在成交顺序歧义，无法安全进入复盘');
  }

  const episodeSourceIds = new Set(episode.executions.map(execution => {
    if (expectedIds.has(execution.id)) return execution.id;
    // buildTradeEpisodes gives a close/reverse leg a deterministic suffix;
    // preserve that replay identity while checking its underlying source fill.
    const match = execution.id.match(/^(.*):(close|reverse)$/);
    return match && expectedIds.has(match[1]!) ? match[1]! : execution.id;
  }));
  if (!episodeSourceIds.size || [...episodeSourceIds].some(id => !expectedIds.has(id))) {
    fail(409, '未平回合成交来源与发布分配不一致');
  }

  return {
    releaseId,
    holdingId: requestedHoldingId,
    accountId: requestedAccountId,
    instrumentId: item.instrumentId,
    market: item.market,
    episodeId: episode.id,
    executionIds: episode.executions.map(execution => execution.id),
    scopeRevision: source.revision,
  };
}
