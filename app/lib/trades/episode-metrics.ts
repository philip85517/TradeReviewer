import { collectGiftAcquisitionEvidence, isGiftAcquisitionEvidence } from "./gift-acquisition-evidence";
import Decimal from "decimal.js";

import { isExecutionBackedIpoAllocation, replayExecutionAt, statementEventAt } from "../import/statement-evidence";
import { collectBonusShareEvidence, isBonusShareEvidence } from "./bonus-share-evidence";
import { resolveIpoAcquisitionCost } from "./ipo-cost";
import { hasSettlementCurrencyMismatch, type TradeEpisode } from "./types";

export type TradeEpisodeMetrics = {
  /** False means realizedPnl/grossExposure must not be presented as reliable metrics. */
  pnlAvailable?: false;
  buyCount: number;
  sellCount: number;
  boughtQuantity: string;
  soldQuantity: string;
  grossExposure: string;
  fees: string;
  realizedPnl: string;
  unrealizedPnl: string | null;
  netPnl: string | null;
  returnPercent: string | null;
  holdingMilliseconds: number | null;
};

type EpisodeAmounts<T> = {
  status: TradeEpisode["status"];
  direction: TradeEpisode["direction"];
  unavailable: boolean;
  buyCount: number;
  sellCount: number;
  boughtQuantity: string;
  soldQuantity: string;
  holdingMilliseconds: number | null;
  signedCashFlow: T;
  remainingQuantity: T;
  grossExposure: T;
  fees: T;
  reportedRealizedPnl: T;
};

// Process executions and position evidence once. In particular, neither the
// remaining inventory nor cash flow can be inferred from the net PnL field.
function collectEpisodeAmounts(episode: TradeEpisode): EpisodeAmounts<Decimal> {
  let unavailable = Boolean(episode.accuracy) || episode.executions.some(e =>
    e.source.feeStatus === "unknown" ||
    e.source.historyIncomplete?.length ||
    hasSettlementCurrencyMismatch(e),
  );
  const zero = new Decimal(0);
  let boughtQuantity = zero;
  let soldQuantity = zero;
  let remainingQuantity = zero;
  let averageEntryPrice = zero;
  let grossExposure = zero;
  let fees = zero;
  let realizedPnl = zero;
  let signedCashFlow = zero;
  let buyCount = 0;
  let sellCount = 0;

  type MetricEntry =
    | { at: string; kind: "execution"; execution: TradeEpisode["executions"][number] }
    | { at: string; kind: "acquisition"; acquisition: { allocation: NonNullable<TradeEpisode["positionEvents"]>[number]; cost: NonNullable<ReturnType<typeof resolveIpoAcquisitionCost>> } }
    | { at: string; kind: "bonus"; bonus: NonNullable<TradeEpisode["positionEvents"]>[number] };
  let entries: MetricEntry[];
  if (episode.positionEvents == null && episode.ipoCostEvidence == null) {
    // Even without statement events the replay order may differ from the input order.
    entries = episode.executions.map(execution => ({ at: replayExecutionAt(execution), kind: "execution" as const, execution }));
    entries.sort((a, b) => a.at.localeCompare(b.at));
  } else {
    const evidenceIds = new Set((episode.positionEvents ?? []).map(event => event.id));
    if (episode.ipoCostEvidence?.some(chain => !evidenceIds.has(chain.allocationId)
      || chain.evidenceIds.some(id => !evidenceIds.has(id)))) unavailable = true;
    const gifts = collectGiftAcquisitionEvidence(episode.positionEvents ?? []);
    if (gifts.duplicateKeys.length) unavailable = true;
    const bonusEvidence = collectBonusShareEvidence(episode.positionEvents ?? []);
    if (bonusEvidence.duplicateKeys.length > 0) unavailable = true;
    if ((episode.positionEvents ?? []).some(event => event.kind === "corporate-action" && !isBonusShareEvidence(event))) unavailable = true;
    const ipoAllocations = [...new Map((episode.positionEvents ?? [])
      .filter(event => event.kind === "ipo" && event.quantity !== undefined)
      .map(event => [event.id, event])).values()];
    entries = [
      ...episode.executions.map(execution => ({ at: replayExecutionAt(execution), kind: "execution" as const, execution })),
      ...(episode.direction === "long" ? ipoAllocations.flatMap(allocation => {
        if (new Decimal(allocation.quantity!).isZero() || isExecutionBackedIpoAllocation(allocation, episode.executions)) return [];
        const cost = resolveIpoAcquisitionCost(allocation, episode.positionEvents ?? [], episode.executions, episode.instrument.currency);
        if (!cost) unavailable = true;
        return cost ? [{ at: statementEventAt(allocation), kind: "acquisition" as const, acquisition: { allocation, cost } }] : [];
      }) : []),
      ...(episode.direction === "long" ? [...bonusEvidence.events, ...gifts.events].flatMap(bonus => {
        const sameSession = episode.executions.some(execution => {
          const executionDate = execution.source.tradingDate ?? execution.source.marketCalendarDate ?? execution.executedAt.slice(0, 10);
          return bonus.date.length === 7 ? executionDate.startsWith(bonus.date) : executionDate === bonus.date;
        });
        if (sameSession) unavailable = true;
        if (bonus.currency?.trim().toUpperCase() !== episode.instrument.currency.trim().toUpperCase()) unavailable = true;
        return [{ at: statementEventAt(bonus), kind: "bonus" as const, bonus }];
      }) : bonusEvidence.events.length ? (unavailable = true, []) : []),
    ];
    entries.sort((left, right) => {
      const at = left.at.localeCompare(right.at);
      if (at !== 0) return at;
      const rank = (entry: MetricEntry) => entry.kind === "acquisition" ? 0 : entry.kind === "bonus" ? 1 : 2;
      return rank(left) - rank(right);
    });
  }

  for (const entry of entries) {
    if (entry.kind === "bonus") {
      const quantity = new Decimal(entry.bonus.quantity!);
      if (remainingQuantity.isZero() && !isGiftAcquisitionEvidence(entry.bonus)) unavailable = true;
      const existingExposure = remainingQuantity.times(averageEntryPrice);
      remainingQuantity = remainingQuantity.plus(quantity);
      averageEntryPrice = remainingQuantity.isZero()
        ? new Decimal(0)
        : existingExposure.div(remainingQuantity);
      continue;
    }
    if (entry.kind === "acquisition") {
      const quantity = new Decimal(entry.acquisition.allocation.quantity!);
      const cashCost = new Decimal(entry.acquisition.cost.cashCost);
      const existingExposure = remainingQuantity.times(averageEntryPrice);
      remainingQuantity = remainingQuantity.plus(quantity);
      averageEntryPrice = existingExposure.plus(cashCost).div(remainingQuantity);
      grossExposure = grossExposure.plus(cashCost);
      signedCashFlow = signedCashFlow.minus(cashCost);
      fees = fees.plus(entry.acquisition.cost.feeCost);
      boughtQuantity = boughtQuantity.plus(quantity);
      buyCount += 1;
      continue;
    }
    const execution = entry.execution;
    const quantity = new Decimal(execution.quantity).abs();
    const settlement = execution.source.settlement;
    const price = settlement && settlement.currency === execution.instrument.currency
      ? new Decimal(settlement.grossAmount).div(settlement.quantity)
      : new Decimal(execution.price);
    fees = fees.plus(execution.fee || 0);
    const executionValue = quantity.times(price);
    signedCashFlow = signedCashFlow.plus(
      execution.side === "sell"
        ? executionValue
        : executionValue.negated(),
    );
    if (execution.side === "buy") {
      buyCount += 1;
      boughtQuantity = boughtQuantity.plus(quantity);
    } else {
      sellCount += 1;
      soldQuantity = soldQuantity.plus(quantity);
    }

    const opensExposure =
      (episode.direction === "long" && execution.side === "buy") ||
      (episode.direction === "short" && execution.side === "sell");
    if (opensExposure) {
      const existingExposure =
        remainingQuantity.times(averageEntryPrice);
      remainingQuantity = remainingQuantity.plus(quantity);
      averageEntryPrice = existingExposure
        .plus(executionValue)
        .div(remainingQuantity);
      grossExposure = grossExposure.plus(executionValue);
      continue;
    }

    const closingQuantity = Decimal.min(
      quantity,
      remainingQuantity,
    );
    const priceDifference =
      episode.direction === "long"
        ? price.minus(averageEntryPrice)
        : averageEntryPrice.minus(price);
    realizedPnl = realizedPnl.plus(
      priceDifference.times(closingQuantity),
    );
    remainingQuantity = remainingQuantity.minus(closingQuantity);
    if (remainingQuantity.isZero()) averageEntryPrice = zero;
  }

  const reportedRealizedPnl =
    episode.status === "closed"
      ? signedCashFlow
      : realizedPnl.toDecimalPlaces(8);
  return {
    status: episode.status, direction: episode.direction, unavailable,
    buyCount, sellCount,
    boughtQuantity: boughtQuantity.toString(),
    soldQuantity: soldQuantity.toString(),
    holdingMilliseconds: episode.endedAt && !unavailable
      ? new Date(episode.endedAt).getTime() - new Date(episode.startedAt).getTime()
      : null,
    signedCashFlow, remainingQuantity, grossExposure, fees, reportedRealizedPnl,
  };
}

function markEpisodeAmounts(amounts: EpisodeAmounts<Decimal>, markPrice?: string): TradeEpisodeMetrics {
  const {
    status, direction, unavailable, buyCount, sellCount, boughtQuantity, soldQuantity,
    holdingMilliseconds, signedCashFlow, remainingQuantity, grossExposure, fees, reportedRealizedPnl,
  } = amounts;
  const netPnl =
    status === "closed"
      ? signedCashFlow.minus(fees)
      : markPrice === undefined || remainingQuantity.isZero()
        ? null
        : signedCashFlow
            .plus(
              remainingQuantity
                .times(markPrice)
                .times(direction === "long" ? 1 : -1),
            )
            .minus(fees);
  const unrealizedPnl =
    status === "closed"
      ? new Decimal(0)
      : netPnl === null
        ? null
        : netPnl.plus(fees).minus(reportedRealizedPnl);
  const returnPercent =
    netPnl === null || grossExposure.isZero()
      ? null
      : netPnl.div(grossExposure).times(100);

  return {
    ...(unavailable ? { pnlAvailable: false as const } : {}),
    buyCount,
    sellCount,
    boughtQuantity,
    soldQuantity,
    grossExposure: grossExposure.toString(),
    fees: fees.toString(),
    realizedPnl: unavailable ? "0" : reportedRealizedPnl.toString(),
    unrealizedPnl: unavailable ? null : unrealizedPnl?.toString() ?? null,
    netPnl: unavailable ? null : netPnl?.toString() ?? null,
    returnPercent: unavailable ? null : returnPercent?.toString() ?? null,
    holdingMilliseconds,
  };
}

export function summarizeTradeEpisode(
  episode: TradeEpisode,
  markPrice?: string,
): TradeEpisodeMetrics {
  return markEpisodeAmounts(collectEpisodeAmounts(episode), markPrice);
}

export type IndexedEpisodeAmounts = EpisodeAmounts<string>;

function mapAmounts<T, U>(amounts: EpisodeAmounts<T>, convert: (value: T) => U): EpisodeAmounts<U> {
  return {
    ...amounts,
    signedCashFlow: convert(amounts.signedCashFlow),
    remainingQuantity: convert(amounts.remainingQuantity),
    grossExposure: convert(amounts.grossExposure),
    fees: convert(amounts.fees),
    reportedRealizedPnl: convert(amounts.reportedRealizedPnl),
  };
}

export function indexEpisodeAmounts(episode: TradeEpisode): IndexedEpisodeAmounts {
  return mapAmounts(collectEpisodeAmounts(episode), value => value.valueOf());
}

export function markIndexedAmounts(amounts: IndexedEpisodeAmounts, markPrice?: string): TradeEpisodeMetrics {
  return markEpisodeAmounts(mapAmounts(amounts, value => new Decimal(value)), markPrice);
}
