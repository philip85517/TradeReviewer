import { describe, expect, it } from "vitest";

import type { ReviewQueueItem } from "./review-queue";
import { liveStatisticsInput } from "./live-statistics";
import type { TradeLibraryEntry, TradeLibraryEpisode } from "../trades/library";
import type { Instrument, TradeExecution } from "../trades/types";

const instrument = (id: string, currency = "CNY"): Instrument => ({
  id, symbol: id.split(":").at(-1)!, name: id, market: "CN-SH", currency,
});

function execution(id: string, side: "buy" | "sell", date: string, item: Instrument, fee = "1"): TradeExecution {
  return {
    id, accountId: "account", accountLabel: "账户", instrument: item,
    side, executedAt: `${date}T01:00:00.000Z`, quantity: "1", price: side === "buy" ? "10" : "15", fee,
    source: { platform: "fixture", row: 1, tradeNature: "live", feeStatus: "reported", tradingDate: date },
  };
}

function row(id: string, options: { status?: "open" | "closed"; pnl?: string | null; fees?: string; currency?: string; exposure?: string } = {}): ReviewQueueItem {
  const itemInstrument = instrument(`CN-SH:${id}`, options.currency ?? "CNY");
  const status = options.status ?? "closed";
  const episode = {
    id, accountId: "account", accountLabel: "账户", instrument: itemInstrument,
    direction: "long", status, startedAt: "2026-01-01T01:00:00.000Z", endedAt: status === "closed" ? "2026-01-03T01:00:00.000Z" : undefined,
    openingQuantity: "1", remainingQuantity: status === "open" ? "1" : "0",
    executions: status === "open" ? [execution(`${id}-buy`, "buy", "2026-01-01", itemInstrument, options.fees ?? "1")] : [
      execution(`${id}-buy`, "buy", "2026-01-01", itemInstrument, options.fees ?? "1"),
      execution(`${id}-sell`, "sell", "2026-01-03", itemInstrument, "2"),
    ],
  } as TradeLibraryEpisode["episode"];
  const item = {
    episode, metrics: {
      buyCount: 1, sellCount: status === "closed" ? 1 : 0, boughtQuantity: "1", soldQuantity: status === "closed" ? "1" : "0",
      grossExposure: options.exposure ?? "10", fees: options.fees ?? "3", realizedPnl: options.pnl ?? "0", unrealizedPnl: null,
      netPnl: options.pnl ?? "0", returnPercent: "0", holdingMilliseconds: null,
    }, reviewStatus: "pending", confirmedTagIds: [], tagDictionaryVersion: 1, rMultiple: null,
  } as TradeLibraryEpisode;
  const entry = { instrument: itemInstrument, executions: episode.executions, episodes: [item], accountCount: 1, tradeCount: episode.executions.length,
    episodeCount: 1, firstTradeAt: episode.startedAt, lastTradeAt: episode.endedAt ?? episode.startedAt, status, netPnl: options.pnl ?? "0", returnPercent: "0", reviewedEpisodeCount: 0,
    confirmedTagIds: [], cumulativeR: null,
  } as TradeLibraryEntry;
  return { entry, item };
}

describe("liveStatisticsInput", () => {
  it("uses filtered browse rows, counts open episodes, and keeps net after fees", () => {
    const closed = row("closed", { pnl: "7", fees: "3", exposure: "100" });
    const open = row("open", { status: "open", pnl: null, fees: "2" });
    const result = liveStatisticsInput({ rows: [closed, open], currency: "original" });
    expect(result.open).toBe(1);
    expect(result.samples).toEqual([expect.objectContaining({ id: "closed", net: "7", fee: "3", rate: "7", instrumentId: "CN-SH:closed", currency: "CNY" })]);
  });

  it("follows directory order and converts currencies without mixing source values", () => {
    const cny = row("cny", { pnl: "10", fees: "2", exposure: "100" });
    const hkd = row("hkd", { pnl: "5", fees: "1", exposure: "50", currency: "HKD" });
    const open = row("open", { status: "open", pnl: null, currency: "HKD" });
    const directory = {
      ordered: [
        { episodeId: "hkd", instrument: hkd.entry.instrument, accountId: "account", state: "pending", assessment: { status: "closed", currency: "HKD", scope: { key: "live", tradeNature: "live", simulationRunId: null }, pnl: "5", exposure: "50", unrealizedPnl: null } },
        { episodeId: "cny", instrument: cny.entry.instrument, accountId: "account", state: "completed", assessment: { status: "closed", currency: "CNY", scope: { key: "live", tradeNature: "live", simulationRunId: null }, pnl: "10", exposure: "100", unrealizedPnl: null } },
        { episodeId: "open", instrument: open.entry.instrument, accountId: "account", state: "pending", assessment: { status: "open", currency: "HKD", scope: { key: "live", tradeNature: "live", simulationRunId: null }, pnl: null, exposure: "10", closedPnlReason: "open", unrealizedPnl: null } },
      ],
      global: [
        { episodeId: "hkd", instrument: hkd.entry.instrument, status: "closed", startedAt: "2026-01-01", endedAt: "2026-01-03", dataIssue: null, pending: true },
        { episodeId: "cny", instrument: cny.entry.instrument, status: "closed", startedAt: "2026-01-01", endedAt: "2026-01-04", dataIssue: null, pending: false },
        { episodeId: "open", instrument: open.entry.instrument, status: "open", startedAt: "2026-01-01", dataIssue: null, pending: true },
      ],
    } as never;
    const result = liveStatisticsInput({ rows: [cny, hkd, open], directory, currency: "CNY", fx: { id: "fx", baseCurrency: "CNY", asOf: "2026-01-05", source: "fixture", status: "complete", rates: { HKD: "0.9" } } });
    expect(result.open).toBe(1);
    expect(result.samples.map(sample => sample.id)).toEqual(["hkd", "cny"]);
    expect(result.samples[0]).toEqual(expect.objectContaining({ date: "2026-01-03", net: "4.5", fee: "0.9", rate: "10", currency: "CNY" }));
  });

  it("uses the exchange close day for UTC instants and never substitutes an opening day", () => {
    const instrument = { ...row("us").entry.instrument, market: "US" };
    const ordered = ["overnight", "missing"].map(episodeId => ({episodeId, instrument,
      assessment: {status:"closed", currency:"USD", pnl:"9", exposure:"100"}}));
    const directory = {ordered, global: ordered.map(({episodeId}) => ({episodeId, startedAt: "2025-12-25",
      endedAt: episodeId === "overnight" ? "2026-01-04T01:45:00.000Z" : undefined}))} as never;
    const result = liveStatisticsInput({ rows: [], directory, currency: "original" });
    expect(result.samples.map(({date, net}) => [date,net])).toEqual([["2026-01-03","9"],["",null]]);
  });

  it("uses close date and fees from the complete directory when browse rows are absent", () => {
    const source = row("directory-only", { pnl: "12", fees: "4", exposure: "100" });
    const directory = {
      ordered: [{ episodeId: "directory-only", instrument: source.entry.instrument, accountId: "account", state: "completed",
        closeDate: "2026-01-07", metrics: source.item.metrics,
        assessment: { status: "closed", currency: "CNY", scope: { key: "live", tradeNature: "live", simulationRunId: null }, pnl: "12", exposure: "100", unrealizedPnl: null } }],
      global: [{ episodeId: "directory-only", instrument: source.entry.instrument, status: "closed", startedAt: "2026-01-01", endedAt: "2026-01-08T00:00:00.000Z", dataIssue: null, pending: false }],
    } as never;
    const result = liveStatisticsInput({ rows: [], directory, currency: "original" });
    expect(result.samples).toEqual([expect.objectContaining({ id: "directory-only", date: "2026-01-07", net: "12", fee: "4" })]);
  });

  it("keeps untrusted closed rows visible but excludes their values", () => {
    const bad = row("bad", { pnl: null });
    bad.item.episode.accuracy = { pnl: "unavailable", reasons: ["fixture"] };
    bad.item.metrics.pnlAvailable = false;
    const result = liveStatisticsInput({ rows: [bad], currency: "original" });
    expect(result.samples).toEqual([expect.objectContaining({ id: "bad", net: null, fee: null, rate: null })]);
  });
});
