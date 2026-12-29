import Decimal from "decimal.js";
import { entryEpisodeNature } from "./shared-scope";
import { buildRoomMoneyView, type RoomDisplayCurrency, type RoomFxSnapshot } from "./trading-room-scope";

import { marketTradingDate } from "../market/trading-date";
import type {
  TradeLibraryEntry,
  TradeLibraryEpisode,
} from "../trades/library";
import { sourceExecutionsForEpisodes } from "../trades/episode-sources";
import { tradingViewEpisodeBusinessScope } from "../trades/tradingview-account-identity";
import type { RuleCheck } from "./types";
import { stableAccountDisplayLabels } from "./review-queue";

export type ReviewScope = {
  accountId: string;
  accountLabel: string;
  market: string;
  tradeNature: "live" | "simulation" | "unknown";
  simulationRunId: string | null;
  currency: string;
};

export type ReviewScopeOption = {
  id: string;
  label: string;
  scope: ReviewScope;
};

export type ReviewAccountOption = Readonly<{ id: string; label: string }>;

export type ReviewSummaryRange = {
  id: string;
  label: string;
  startDate: string | null;
  endDate: string | null;
};

export type TrackedRuleCandidate = {
  sourceEpisodeId: string;
  sourceUpdatedAt: string;
  ruleText: string;
  sourceInstrumentId: string;
  sourceLabel: string;
};

export type ReviewSummaryNote = {
  version: 1;
  scopeId: string;
  rangeId: string;
  updatedAt: string;
  revision?: string;
  authoredCurrency?: RoomDisplayCurrency;
  keep: string;
  change: string;
  next: string;
  evidenceEpisodeIds: string[];
  /** Optional compact summary fields; legacy fields remain compatible. */
  tag?: string;
  sentence?: string;
  /** Lightweight research bookkeeping; descriptive only, never a validation result. */
  observationVersion?: string;
  followUpStartDate?: string | null;
  followUpEndDate?: string | null;
};

export type TrackedRuleSummary = TrackedRuleCandidate & {
  checks: Array<RuleCheck & { episodeId: string }>;
};

export type ReviewPhaseSummary = {
  scopeId: string;
  scopeLabel: string;
  range: ReviewSummaryRange;
  episodeCount: number;
  reviewedCount: number;
  trustedClosedCount: number;
  netPnl: string | null;
  fees: string | null;
  originalNet: Record<string, string>;
  originalFees: Record<string, string>;
  convertedCount: number;
  missingCurrencies: string[];
  excluded: Array<{ episodeId: string; instrumentId: string; label: string; reason: string }>;
  wins: number;
  losses: number;
  planAdherence: {
    followed: number;
    deviated: number;
    noPlan: number;
    unassessed: number;
  };
  episodeIds: string[];
  trackedRules: TrackedRuleSummary[];
};

type EpisodeContext = {
  entry: TradeLibraryEntry;
  item: TradeLibraryEpisode;
  scope: ReviewScope;
  scopeId: string;
  rangeDate: string;
};

function natureLabel(value: ReviewScope["tradeNature"]) {
  if (value === "live") return "实盘";
  if (value === "simulation") return "模拟盘";
  return "来源未知";
}

function episodeScope(
  entry: TradeLibraryEntry,
  item: TradeLibraryEpisode,
  accountLabels?: ReadonlyMap<string, string>,
): ReviewScope {
  const episode = item.episode;
  const businessScope = tradingViewEpisodeBusinessScope(episode);
  const accountId = businessScope?.accountId ?? episode.accountId;
  const tradeNature = entryEpisodeNature(entry, episode);
  return {
    accountId,
    accountLabel: accountLabels?.get(accountId) ?? episode.accountLabel,
    market: episode.instrument.market,
    tradeNature,
    simulationRunId: tradeNature === "simulation" && !businessScope
      ? episode.simulationRunId ?? entry.simulationRunId ?? null
      : null,
    currency: episode.instrument.currency,
  };
}

function accountLabelLookup(accountOptions?: readonly ReviewAccountOption[]) {
  if (!accountOptions) return undefined;
  return new Map(stableAccountDisplayLabels(accountOptions));
}

export function reviewScopeId(scope: ReviewScope) {
  return `review-scope:v1:${[
    scope.accountId,
    scope.market,
    scope.tradeNature,
    scope.simulationRunId ?? "",
    scope.currency,
  ]
    .map(encodeURIComponent)
    .join(":")}`;
}

/** Aggregate identities cannot collide with five-part legacy market keys. */
export function reviewAggregateId(nature: ReviewScope["tradeNature"], run: string | null, account: string | null) {
  return "review-scope:v1:aggregate:" + encodeURIComponent(JSON.stringify([nature, run, account]));
}

function matchesScope(scope: ReviewScope, id: string) {
  const { tradeNature, simulationRunId, accountId } = scope;
  return id === reviewScopeId(scope)
    || id === reviewAggregateId(tradeNature, simulationRunId, null)
    || id === reviewAggregateId(tradeNature, simulationRunId, accountId);
}

function aggregateLabel(scope: ReviewScope, id: string) {
  if (id === reviewScopeId(scope)) return scopeLabel(scope);
  const all = id === reviewAggregateId(scope.tradeNature, scope.simulationRunId, null);
  return [natureLabel(scope.tradeNature), scope.simulationRunId, all ? "全部账户" : scope.accountLabel, "全部市场"].filter(Boolean).join(" · ");
}

function scopeLabel(scope: ReviewScope) {
  const run =
    scope.tradeNature === "simulation" && scope.simulationRunId
      ? ` · ${scope.simulationRunId}`
      : "";
  return `${scope.accountLabel} · ${scope.market} · ${natureLabel(scope.tradeNature)}${run} · ${scope.currency}`;
}

function contexts(
  entries: TradeLibraryEntry[],
  accountLabels?: ReadonlyMap<string, string>,
): EpisodeContext[] {
  return entries.flatMap((entry) =>
    entry.episodes.map((item) => {
      const scope = episodeScope(entry, item, accountLabels);
      const scopeId = reviewScopeId(scope);
      const rangeTimestamp = item.episode.endedAt ?? item.episode.startedAt;
      return {
        entry,
        item,
        scope,
        scopeId,
        rangeDate: marketTradingDate(
          rangeTimestamp,
          item.episode.instrument.market,
        ),
      };
    }),
  );
}

export function reviewScopeOptions(
  entries: TradeLibraryEntry[],
  accountOptions?: readonly ReviewAccountOption[],
): ReviewScopeOption[] {
  const accountLabels = accountLabelLookup(accountOptions);
  const unique = new Map<string, ReviewScope>();
  for (const context of contexts(entries, accountLabels)) {
    if (!unique.has(context.scopeId)) {
      unique.set(context.scopeId, context.scope);
    }
  }
  return [...unique.entries()]
    .map(([id, scope]) => ({ id, scope, label: scopeLabel(scope) }))
    .sort(
      (a, b) =>
        a.label.localeCompare(b.label, "zh-CN") || a.id.localeCompare(b.id),
    );
}

export function filterTradeLibraryEntriesByScope(
  entries: TradeLibraryEntry[],
  scopeId: string,
  range?: ReviewSummaryRange,
): TradeLibraryEntry[] {
  const seen = new Set<string>();
  return entries.flatMap((entry) => {
    const episodes = entry.episodes.filter(
      (item) => {
        if (seen.has(item.episode.id) || !matchesScope(episodeScope(entry, item), scopeId)) return false;
        const date = marketTradingDate(item.episode.endedAt ?? item.episode.startedAt, item.episode.instrument.market);
        if (range && ((range.startDate && date < range.startDate) || (range.endDate && date > range.endDate))) return false;
        seen.add(item.episode.id);
        return true;
      },
    );
    if (episodes.length === 0) return [];
    const executions = sourceExecutionsForEpisodes(
      entry.executions,
      episodes.map(({ episode }) => episode),
    );
    return [
      {
        ...entry,
        episodes,
        executions,
        episodeCount: episodes.length,
        tradeCount: executions.length,
      },
    ];
  });
}

function sameRuleScope(a: EpisodeContext, b: EpisodeContext) {
  return a.scopeId === b.scopeId;
}

function candidateFromContext(context: EpisodeContext): TrackedRuleCandidate | null {
  const review = context.item.review;
  const ruleText = review?.review.reusableRule.trim() ?? "";
  if (!review?.review.ruleTracking || ruleText.length === 0) return null;
  return {
    sourceEpisodeId: context.item.episode.id,
    sourceUpdatedAt: review.updatedAt,
    ruleText,
    sourceInstrumentId: context.entry.instrument.id,
    sourceLabel: `${context.entry.instrument.name} · ${marketTradingDate(
      context.item.episode.startedAt,
      context.entry.instrument.market,
    )}`,
  };
}

export function trackedRuleCandidates(
  entries: TradeLibraryEntry[],
  currentEpisodeId: string,
  accountOptions?: readonly ReviewAccountOption[],
): TrackedRuleCandidate[] {
  const all = contexts(entries, accountLabelLookup(accountOptions));
  const current = all.find(
    ({ item }) => item.episode.id === currentEpisodeId,
  );
  if (!current) return [];
  return all
    .filter(
      (context) =>
        context.item.episode.id !== currentEpisodeId &&
        context.item.episode.startedAt < current.item.episode.startedAt &&
        sameRuleScope(context, current),
    )
    .map(candidateFromContext)
    .filter((candidate): candidate is TrackedRuleCandidate => Boolean(candidate))
    .sort(
      (a, b) =>
        b.sourceUpdatedAt.localeCompare(a.sourceUpdatedAt) ||
        a.sourceEpisodeId.localeCompare(b.sourceEpisodeId),
    );
}

export function updateRuleCheck(
  checks: RuleCheck[],
  candidate: TrackedRuleCandidate,
  result: RuleCheck["result"],
): RuleCheck[] {
  const existing = checks.find(
    ({ sourceEpisodeId }) => sourceEpisodeId === candidate.sourceEpisodeId,
  );
  const next: RuleCheck = existing
    ? { ...existing, result }
    : {
        sourceEpisodeId: candidate.sourceEpisodeId,
        sourceUpdatedAt: candidate.sourceUpdatedAt,
        ruleText: candidate.ruleText,
        result,
      };
  return [
    ...checks.filter(
      ({ sourceEpisodeId }) => sourceEpisodeId !== candidate.sourceEpisodeId,
    ),
    next,
  ];
}

function withinRange(context: EpisodeContext, range: ReviewSummaryRange) {
  return (
    (range.startDate === null || context.rangeDate >= range.startDate) &&
    (range.endDate === null || context.rangeDate <= range.endDate)
  );
}

function trackedRulesForContexts(selected: EpisodeContext[], all: EpisodeContext[]) {
  const sources = new Map(all.map(context => [context.item.episode.id, context]));
  const rules = new Map<string, TrackedRuleSummary>();
  for (const context of selected) {
    const candidate = candidateFromContext(context);
    if (candidate) rules.set(candidate.sourceEpisodeId, { ...candidate, checks: [] });
  }
  for (const { item, scopeId } of selected) {
    for (const check of item.review?.review.ruleChecks ?? []) {
      const source = sources.get(check.sourceEpisodeId);
      if (check.sourceEpisodeId === item.episode.id || (source && (source.scopeId !== scopeId || source.item.episode.startedAt >= item.episode.startedAt))) continue;
      let rule = rules.get(check.sourceEpisodeId);
      if (!rule) {
        // A saved check remains evidence even after tracking is disabled or the source text is cleared.
        rule = {
          sourceEpisodeId: check.sourceEpisodeId,
          sourceUpdatedAt: check.sourceUpdatedAt,
          ruleText: check.ruleText,
          sourceInstrumentId: source?.entry.instrument.id ?? "",
          sourceLabel: source ? `${source.entry.instrument.name} · ${marketTradingDate(source.item.episode.startedAt, source.entry.instrument.market)}` : "已保存的来源回合",
          checks: [],
        };
        rules.set(check.sourceEpisodeId, rule);
      }
      rule.checks.push({ ...check, episodeId: item.episode.id });
    }
  }
  return [...rules.values()];
}

export function buildReviewPhaseSummary(
  entries: TradeLibraryEntry[],
  scopeId: string,
  range: ReviewSummaryRange,
  accountOptions?: readonly ReviewAccountOption[],
  currency: RoomDisplayCurrency = "original",
  snapshot?: RoomFxSnapshot,
): ReviewPhaseSummary {
  const all = contexts(entries, accountLabelLookup(accountOptions));
  const scoped = all.filter(({ scope }) => matchesScope(scope, scopeId));
  const seen = new Set<string>();
  const selected = scoped.filter(context => {
    const id = context.item.episode.id;
    if (!withinRange(context, range) || seen.has(id)) return false;
    seen.add(id);
    return true;
  })
    .sort(
      (a, b) =>
        b.rangeDate.localeCompare(a.rangeDate) ||
        b.item.episode.id.localeCompare(a.item.episode.id),
    );
  const trusted = selected.filter(
    ({ item }) =>
      item.episode.status === "closed" &&
      item.metrics.pnlAvailable !== false &&
      item.metrics.netPnl !== null,
  );
  const included = new Set(trusted.map(({ item }) => item.episode.id));
  const excluded = selected.filter(({ item }) => !included.has(item.episode.id)).map(({ item, entry, scope, rangeDate }) => ({
    episodeId: item.episode.id,
    instrumentId: entry.instrument.id,
    label: [scope.accountLabel, entry.instrument.name, rangeDate].join(" · "),
    reason: item.episode.status !== "closed" ? "未平仓" : "净盈亏不可核实",
  }));
  const missing = new Set<string>();
  let convertedCount = 0;
  function total(field: "netPnl" | "fees") {
    const original = new Map<string, Decimal>();
    let sum = new Decimal(0);
    let complete = trusted.length > 0;
    for (const { item, scope } of trusted) {
      const amount = item.metrics[field]!;
      const source = scope.currency;
      original.set(source, (original.get(source) ?? new Decimal(0)).plus(amount));
      if (currency === "original") continue;
      const converted = buildRoomMoneyView([{ currency: source, amount }], snapshot, currency).converted;
      if (converted == null) {
        complete = false;
        missing.add(source);
      } else {
        if (field === "netPnl") convertedCount++;
        // Reconcile the report to the same rounded episodes at every drill level.
        sum = sum.plus(new Decimal(converted).toDecimalPlaces(2));
      }
    }
    const amounts = Object.fromEntries([...original].map(([key, value]) => [key, value.toString()]));
    const value = currency === "original"
      ? original.size === 1 ? Object.values(amounts)[0] : null
      : complete ? sum.toString() : null;
    return { value, amounts };
  }
  const net = total("netPnl");
  const fees = total("fees");
  const planAdherence = {
    followed: 0,
    deviated: 0,
    noPlan: 0,
    unassessed: 0,
  };
  for (const { item } of selected) {
    const value = item.review?.review.planAdherence ?? "unassessed";
    if (value === "followed") planAdherence.followed += 1;
    else if (value === "deviated") planAdherence.deviated += 1;
    else if (value === "no-plan") planAdherence.noPlan += 1;
    else planAdherence.unassessed += 1;
  }
  return {
    scopeId,
    scopeLabel: scoped.length ? aggregateLabel(scoped[0].scope, scopeId) : "当前范围",
    range,
    episodeCount: selected.length,
    reviewedCount: selected.filter(
      ({ item }) => item.review?.review.completed,
    ).length,
    trustedClosedCount: trusted.length,
    netPnl: net.value,
    fees: fees.value,
    originalNet: net.amounts,
    originalFees: fees.amounts,
    convertedCount,
    missingCurrencies: [...missing],
    excluded,
    wins: trusted.filter(
      ({ item }) => new Decimal(item.metrics.netPnl as string).greaterThan(0),
    ).length,
    losses: trusted.filter(
      ({ item }) => new Decimal(item.metrics.netPnl as string).lessThan(0),
    ).length,
    planAdherence,
    episodeIds: selected.map(({ item }) => item.episode.id),
    trackedRules: trackedRulesForContexts(selected, all),
  };
}

export function isReviewSummaryNote(value: unknown): value is ReviewSummaryNote {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const note = value as Record<string, unknown>;
  return (
    note.version === 1 &&
    typeof note.scopeId === "string" &&
    note.scopeId.startsWith("review-scope:v1:") &&
    typeof note.rangeId === "string" &&
    note.rangeId.length > 0 &&
    typeof note.updatedAt === "string" &&
    Number.isFinite(Date.parse(note.updatedAt)) &&
    (note.revision === undefined || isReviewSummaryRevision(note.revision)) &&
    (note.authoredCurrency === undefined || note.authoredCurrency === "CNY" || note.authoredCurrency === "HKD" || note.authoredCurrency === "original") &&
    typeof note.keep === "string" &&
    typeof note.change === "string" &&
    typeof note.next === "string" &&
    Array.isArray(note.evidenceEpisodeIds) &&
    note.evidenceEpisodeIds.every(
      (episodeId) => typeof episodeId === "string" && episodeId.length > 0,
    ) &&
    (note.tag === undefined || typeof note.tag === "string") &&
    (note.sentence === undefined || typeof note.sentence === "string")
    && (note.observationVersion === undefined || typeof note.observationVersion === "string")
    && (note.followUpStartDate === undefined || note.followUpStartDate === null || (typeof note.followUpStartDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(note.followUpStartDate)))
    && (note.followUpEndDate === undefined || note.followUpEndDate === null || (typeof note.followUpEndDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(note.followUpEndDate)))
  );
}

export function isReviewSummaryRevision(value: unknown): value is string {
  return typeof value === "string" && /^rev:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export function reviewSummaryBase(note: ReviewSummaryNote | undefined): string {
  return note?.revision ?? note?.updatedAt ?? "";
}

export function reviewSummarySettingKey(scopeId: string, rangeId: string) {
  return `review-summary:v1:${encodeURIComponent(scopeId)}:${encodeURIComponent(rangeId)}`;
}
