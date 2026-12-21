import Decimal from "decimal.js";

import type { StatisticsSample } from "../library-statistics";
import type { RoomTargetCurrency } from "./trading-room-scope";
import {
  fxConversion,
  prepareLibraryAssessment,
  type LibraryFxSnapshot,
  type LibraryAssessmentRecord,
} from "./library-performance";
import type { ReviewQueueItem } from "./review-queue";
import { marketTradingDate } from "../market/trading-date";
import { pendingFinalCloseDate } from "./trading-room-pending";
import type { LiveDirectoryModel } from "../trades/live-directory-client";

export type LiveStatisticsInput = {
  directory?: LiveDirectoryModel;
  rows: ReviewQueueItem[];
  fx?: LibraryFxSnapshot;
  currency: RoomTargetCurrency | "original";
};

function decimal(value: unknown): Decimal | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  try {
    const result = new Decimal(value);
    return result.isFinite() ? result : null;
  } catch {
    return null;
  }
}

type SampleSource = {
  episodeId: string;
  instrument: ReviewQueueItem["entry"]["instrument"];
  account?: string;
  status: "open" | "closed";
  date: string;
  assessment: LibraryAssessmentRecord;
  /** Directory publications carry the same metrics as browse rows. */
  metrics?: ReviewQueueItem["item"]["metrics"];
};

function sourceRows(input: LiveStatisticsInput): SampleSource[] {
  const byEpisode = new Map(input.rows.map(row => [row.item.episode.id, row]));
  if (!input.directory) {
    return input.rows.map(row => ({
      episodeId: row.item.episode.id,
      instrument: row.entry.instrument,
      account: row.item.episode.accountLabel || row.item.episode.accountId,
      status: row.item.episode.status,
      date: pendingFinalCloseDate(row.item.episode),
      assessment: prepareLibraryAssessment(row),
      metrics: row.item.metrics,
    }));
  }

  const globals = new Map(input.directory.global.map(row => [row.episodeId, row]));
  return input.directory.ordered.map(ordered => {
    const row = byEpisode.get(ordered.episodeId);
    const global = globals.get(ordered.episodeId);
    const closeDate = "closeDate" in ordered && typeof ordered.closeDate === "string" ? ordered.closeDate : undefined;
    const directoryMetrics = "metrics" in ordered ? ordered.metrics : undefined;
    // The directory is already the complete, ordered publication.  A browse
    // row is used only for trusted metrics/fee evidence when available; it is
    // never used to shrink the directory's population.
    return {
      episodeId: ordered.episodeId,
      instrument: ordered.instrument,
      account: row?.item.episode.accountLabel || row?.item.episode.accountId || ordered.accountId,
      status: ordered.assessment.status,
      // Prefer the closing fill's explicit trading day. A directory timestamp
      // must be converted to the exchange calendar, never the opening date.
      date: closeDate ?? (global?.endedAt ? marketTradingDate(global.endedAt, ordered.instrument.market) : ""),
      assessment: row ? prepareLibraryAssessment(row) : ordered.assessment,
      metrics: row?.item.metrics ?? directoryMetrics,
    };
  });
}

function converted(value: string | null, sourceCurrency: string, target: RoomTargetCurrency | "original", fx?: LibraryFxSnapshot): string | null {
  if (value === null) return null;
  if (target === "original") return value;
  const rate = fxConversion(sourceCurrency, target, fx).rate;
  return rate ? new Decimal(value).times(rate).toString() : null;
}

function sampleFor(source: SampleSource, input: LiveStatisticsInput): StatisticsSample | null {
  if (source.status === "open") return null;

  const assessment = source.assessment;
  const sourceCurrency = assessment.currency || source.instrument.currency || "UNKNOWN";
  const net = !source.date || assessment.closedPnlReason || assessment.pnl === null
    ? null
    : converted(assessment.pnl, sourceCurrency, input.currency, input.fx);
  const metrics = source.metrics;
  const fee = net === null || !metrics
    ? null
    : converted(decimal(metrics.fees)?.toString() ?? null, sourceCurrency, input.currency, input.fx);
  const exposure = assessment.exposure;
  const convertedExposure = exposure === null
    ? null
    : converted(exposure, sourceCurrency, input.currency, input.fx);
  const rate = net !== null && convertedExposure !== null && decimal(convertedExposure)?.gt(0)
    ? new Decimal(net).div(convertedExposure).times(100).toString()
    : null;

  return {
    id: source.episodeId,
    name: source.instrument.name || source.instrument.symbol,
    symbol: source.instrument.symbol,
    date: source.date,
    net,
    fee,
    rate,
    currency: input.currency === "original" ? sourceCurrency : input.currency,
    instrumentId: source.instrument.id,
    ...(source.account ? { account: source.account } : {}),
  };
}

/**
 * Build statistics members from the already projected live directory or the
 * already filtered browse rows.  This function never reads source files or
 * asks the directory to load additional episodes.
 */
export function liveStatisticsInput(input: LiveStatisticsInput): { samples: StatisticsSample[]; open: number } {
  const sources = sourceRows(input);
  const samples: StatisticsSample[] = [];
  let open = 0;
  for (const source of sources) {
    if (source.status === "open") {
      open += 1;
      continue;
    }
    const sample = sampleFor(source, input);
    if (sample) samples.push(sample);
  }
  return { samples, open };
}
