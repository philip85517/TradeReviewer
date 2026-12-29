import type { MarketDataSyncStatus } from "../market/sync-status";
import type { TradeLibraryEntry, TradeLibraryEpisode } from "../trades/library";
import type { Instrument } from "../trades/types";
import type { SharedScope } from "./shared-scope";
import { sharedScopeMatchesEpisode } from "./shared-scope";
import { reviewState } from "./review-queue";
import { tradingViewEpisodeBusinessScope } from "../trades/tradingview-account-identity";

/**
 * The global tools deliberately share identity only.  They do not inherit a
 * dashboard observation/statistics period, a local library filter, or a page.
 */
export type GlobalEntryScope = Pick<SharedScope, "nature" | "accountIds" | "simulationRunId">;

export type GlobalSearchResult = {
  instrumentId: string;
  symbol: string;
  name: string;
  market: string;
  currency: string;
  episodeId: string;
  episodeCount: number;
  openEpisodeCount: number;
  pendingEpisodeCount: number;
};

export type GlobalNotificationKind = "data" | "market" | "pending-review";

export type GlobalNotification = {
  id: string;
  kind: GlobalNotificationKind;
  label: string;
  description: string;
  instrumentId?: string;
  episodeId?: string;
  action: "open-data-check" | "open-market-data" | "open-review";
};

export type GlobalEntryState = "ready" | "needs-scope";

export type GlobalNotificationModel = {
  state: GlobalEntryState;
  items: GlobalNotification[];
};

/** One episode in shared scope, in source order, before local filters or pagination. */
export type GlobalEpisodeFact = {
  instrument: Instrument;
  episodeId: string;
  status: "open" | "closed";
  startedAt: string;
  endedAt?: string;
  dataIssue: string | null;
  pending: boolean;
};

type NotificationOptions = {
  marketDataStatuses?: Readonly<Record<string, MarketDataSyncStatus | undefined>>;
  marketDataLabels?: Readonly<Record<string, string | undefined>>;
};

const HEALTHY_MARKET_DATA = new Set<MarketDataSyncStatus>(["complete", "ready"]);

function normalized(value: string | null | undefined): string {
  return value?.trim().toLocaleLowerCase("zh-CN") ?? "";
}

function entryEpisodes(entries: readonly TradeLibraryEntry[], scope: GlobalEntryScope, includeIssues: boolean): GlobalEpisodeFact[] {
  const identity: SharedScope = { ...scope, reportCurrency: "original" };
  const rows: GlobalEpisodeFact[] = [];
  for (const entry of entries) {
    for (const item of entry.episodes) {
      const { episode } = item;
      if (!sharedScopeMatchesEpisode(entry, episode, identity)) continue;
      rows.push({
        instrument: entry.instrument,
        episodeId: episode.id,
        status: episode.status,
        startedAt: episode.startedAt,
        endedAt: episode.endedAt,
        dataIssue: includeIssues ? globalDataIssue(item) : null,
        pending: reviewState(item) === "pending",
      });
    }
  }
  return rows;
}

function hasCanonicalSimulationScope(entries: readonly TradeLibraryEntry[], scope: GlobalEntryScope): boolean {
  if (scope.nature !== "simulation" || scope.simulationRunId !== null) return false;
  return entries.some(entry => entry.episodes.some(({ episode }) => {
    const businessScope = tradingViewEpisodeBusinessScope(episode);
    return Boolean(
      businessScope &&
      (scope.accountIds.length === 0 || scope.accountIds.includes(businessScope.accountId)),
    );
  }));
}

function requiresSimulationRun(entries: readonly TradeLibraryEntry[], scope: GlobalEntryScope): boolean {
  return scope.nature === "simulation" &&
    scope.simulationRunId === null &&
    !hasCanonicalSimulationScope(entries, scope);
}

function newestFirst(left: GlobalEpisodeFact, right: GlobalEpisodeFact): number {
  return (right.endedAt ?? right.startedAt).localeCompare(left.endedAt ?? left.startedAt) ||
    left.episodeId.localeCompare(right.episodeId);
}

function matchesQuery(instrument: Instrument, needle: string): boolean {
  if (!needle) return true;
  return [instrument.id, instrument.symbol, instrument.name, instrument.localizedName?.name]
    .some(value => normalized(value).includes(needle));
}

/** Search imported identities across all dates in the current shared scope. */
export function searchGlobalInstruments(
  entries: readonly TradeLibraryEntry[],
  scope: GlobalEntryScope,
  query: string,
): GlobalSearchResult[] {
  if (scope.nature === "unknown" || requiresSimulationRun(entries, scope)) return [];
  return searchGlobalFacts(entryEpisodes(entries, scope, false), query);
}

export function searchGlobalFacts(rows: readonly GlobalEpisodeFact[], query: string): GlobalSearchResult[] {
  const needle = normalized(query);
  const grouped = new Map<string, GlobalEpisodeFact[]>();
  for (const row of rows) {
    if (!matchesQuery(row.instrument, needle)) continue;
    const bucket = grouped.get(row.instrument.id) ?? [];
    bucket.push(row);
    grouped.set(row.instrument.id, bucket);
  }
  return [...grouped.entries()]
    .map(([instrumentId, group]) => {
      const ordered = group.sort(newestFirst);
      const first = ordered[0].instrument;
      return {
        instrumentId,
        symbol: first.symbol,
        name: first.name || first.symbol,
        market: first.market,
        currency: first.currency,
        episodeId: ordered[0].episodeId,
        episodeCount: ordered.length,
        openEpisodeCount: ordered.filter(row => row.status === "open").length,
        pendingEpisodeCount: ordered.filter(row => row.status === "closed" && row.pending).length,
      };
    })
    .sort((left, right) => {
      // Rank the symbol the user can see, even if older episodes used an alias.
      const exact = (symbol: string) => Number(Boolean(needle) && normalized(symbol) === needle);
      return exact(right.symbol) - exact(left.symbol) ||
        left.name.localeCompare(right.name, "zh-CN") || left.symbol.localeCompare(right.symbol);
    });
}

export function globalDataIssue(item: TradeLibraryEpisode): string | null {
  if (item.episode.accuracy?.pnl === "unavailable") return "交易盈亏证据待核对";
  if (item.episode.executions.some(execution => execution.source.historyIncomplete?.length)) return "历史证据覆盖待核对";
  if (item.episode.executions.some(execution => execution.source.feeStatus === "unknown")) return "费用证据待核对";
  return null;
}

function marketIssueDescription(status: MarketDataSyncStatus): string {
  switch (status) {
    case "not-requested": return "尚未请求所需行情";
    case "syncing": return "行情正在更新";
    case "latest-available": return "行情仅覆盖到最新可用日期";
    case "partial": return "历史行情覆盖不完整";
    case "stale": return "行情已过期，可更新";
    case "source-rate-limited": return "行情源访问受限";
    case "source-forbidden": return "行情源拒绝访问";
    case "source-unavailable": return "行情源暂不可用";
    case "invalid-response": return "行情返回格式异常";
    case "storage-error": return "行情本地存储失败";
    case "needs-provider": return "行情源尚未连接";
    case "error": return "行情更新失败";
    default: return "行情状态待核对";
  }
}

/**
 * Build the red-dot panel from current shared identity.  Market status is
 * intentionally supplied by the workspace rather than inferred from a
 * dashboard quality model, whose period may be narrower than this entry.
 */
export function buildGlobalNotifications(
  entries: readonly TradeLibraryEntry[],
  scope: GlobalEntryScope,
  options: NotificationOptions = {},
): GlobalNotificationModel {
  if (scope.nature === "unknown" || requiresSimulationRun(entries, scope)) {
    return { state: "needs-scope", items: [] };
  }
  return globalFactNotifications(entryEpisodes(entries, scope, true), options);
}

export function globalFactNotifications(
  rows: readonly GlobalEpisodeFact[],
  options: NotificationOptions = {},
): GlobalNotificationModel {
  const items: GlobalNotification[] = [];
  const ordered = [...rows].sort(newestFirst);

  for (const { instrument, episodeId, dataIssue } of ordered) {
    // A currently open holding can still carry incomplete transaction or fee
    // evidence. Keep it visible until the data issue is actually resolved.
    if (dataIssue) {
      items.push({
        id: `data:${episodeId}`,
        kind: "data",
        label: `${instrument.name || instrument.symbol}（${instrument.symbol}）`,
        description: dataIssue,
        instrumentId: instrument.id,
        episodeId,
        action: "open-data-check",
      });
    }
  }

  const seen = new Set<string>();
  for (const { instrument } of rows) {
    if (seen.has(instrument.id)) continue;
    seen.add(instrument.id);
    const status = options.marketDataStatuses?.[instrument.id] ?? "not-requested";
    if (HEALTHY_MARKET_DATA.has(status)) continue;
    items.push({
      id: `market:${instrument.id}`,
      kind: "market",
      label: `${instrument.name || instrument.symbol}（${instrument.symbol}）`,
      description: options.marketDataLabels?.[instrument.id] ?? marketIssueDescription(status),
      instrumentId: instrument.id,
      action: "open-market-data",
    });
  }

  for (const { instrument, episodeId, endedAt, pending, status } of ordered) {
    if (status !== "closed" || !pending) continue;
    items.push({
      id: `pending-review:${episodeId}`,
      kind: "pending-review",
      label: `${instrument.name || instrument.symbol}（${instrument.symbol}）`,
      description: `已平仓 · ${endedAt?.slice(0, 10) ?? "日期待核对"}`,
      instrumentId: instrument.id,
      episodeId,
      action: "open-review",
    });
  }
  return { state: "ready", items };
}

export function globalEntryScopeKey(scope: GlobalEntryScope): string {
  return [scope.nature, scope.simulationRunId ?? "", [...scope.accountIds].sort().join(",")].join("|");
}
