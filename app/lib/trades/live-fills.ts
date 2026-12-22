import type { ReviewQueueItem } from "../reviews/review-queue";
import { executionIdentity, sourceKeyForEpisodeExecution } from "./episode-sources";
import { tradeExecutionTradingDate } from "./library";
import { executionFeeCurrency, type TradeExecution } from "./types";

export type LiveFill = {
  id: string;
  instrumentId: string;
  accountId: string;
  tradingDate: string;
  side: "buy" | "sell";
  quantity: string;
  price: string;
  fee: string | null;
  currency: string;
  feeCurrency: string;
  episodeIds: string[];
};

export const LIVE_FILL_PAGE_SIZE = 50;
export type LiveFillPage = { page: number; total: number; rows: LiveFill[]; episodeIds?: string[] };

/** The selected episodes determine membership. Amounts always come from whole source fills. */
export function buildLiveFills(rows: readonly ReviewQueueItem[]): LiveFill[] {
  const sourcesByEntry = new Map<ReviewQueueItem["entry"], Map<string, TradeExecution>>();
  const matched = new Map<string, {
    fill: LiveFill;
    time: number;
    order: number;
    episodes?: Set<string>;
  }>();
  for (const { entry, item: { episode } } of rows) {
    let sources = sourcesByEntry.get(entry);
    if (!sources) {
      sources = new Map();
      for (const source of entry.executions) {
        const id = executionIdentity(source);
        if (!sources.has(id)) sources.set(id, source);
      }
      sourcesByEntry.set(entry, sources);
    }
    for (const part of episode.executions) {
      const id = sourceKeyForEpisodeExecution(part, sources);
      if (id === undefined) continue;
      const source = sources.get(id);
      if (!source) continue;
      let match = matched.get(id);
      if (!match) {
        match = {
          fill: {
            id, instrumentId: entry.instrument.id, accountId: source.accountId,
            tradingDate: tradeExecutionTradingDate(source), side: source.side,
            quantity: source.quantity, price: source.price,
            fee: source.source.feeStatus === "unknown" ? null : source.fee,
            currency: source.instrument.currency, feeCurrency: executionFeeCurrency(source),
            episodeIds: [episode.id],
          },
          time: Date.parse(source.executedAt),
          order: source.source.sourceOrder ?? source.source.row,
        };
        matched.set(id, match);
      } else if (episode.id !== match.fill.episodeIds[0]) {
        // Only a split fill needs a set. The first episode is already in the output.
        match.episodes ??= new Set(match.fill.episodeIds);
        match.episodes.add(episode.id);
      }
    }
  }
  return [...matched.values()]
    .sort((a, b) => a.fill.tradingDate.localeCompare(b.fill.tradingDate) ||
      a.time - b.time || a.order - b.order || a.fill.id.localeCompare(b.fill.id))
    .map(({ fill, episodes }) => {
      if (episodes) fill.episodeIds = [...episodes].sort();
      return fill;
    });
}

/** Page the ascending, date-filtered list. Reverse only the requested slice. */
export function liveFillPage(fills: readonly LiveFill[], page: number, descending = false): LiveFillPage {
  const total = fills.length;
  const last = Math.max(1, Math.ceil(total / LIVE_FILL_PAGE_SIZE));
  const current = Number.isFinite(page) ? Math.max(1, Math.min(last, Math.trunc(page))) : 1;
  const offset = (current - 1) * LIVE_FILL_PAGE_SIZE;
  const rows = descending
    ? fills.slice(Math.max(0, total - offset - LIVE_FILL_PAGE_SIZE), total - offset).reverse()
    : fills.slice(offset, offset + LIVE_FILL_PAGE_SIZE);
  return { page: current, total, rows };
}
