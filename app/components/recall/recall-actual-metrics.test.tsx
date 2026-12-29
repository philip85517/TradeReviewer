import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildTradeEpisodes } from "../../lib/trades/episodes";
import type { TradeExecution } from "../../lib/trades/types";
import { createRecallDocument } from "../../lib/recall/document";
import { calculateRecallActualMetrics } from "../../lib/recall/actual-metrics";
import { formatRecallActualMetricValue, RecallActualMetricsPanel } from "./recall-actual-metrics";

afterEach(cleanup);
function sample(fee: string) {
  const instrument = { id: "US:TEST", symbol: "TEST", name: "合成验收", market: "US", currency: "USD" };
  const fills: TradeExecution[] = [
    { id: "entry", accountId: "a", accountLabel: "合成", instrument, side: "buy", quantity: "10", price: "10", fee, executedAt: "2026-01-01T00:00:00Z", source: { platform: "test", row: 1 } },
    { id: "exit", accountId: "a", accountLabel: "合成", instrument, side: "sell", quantity: "10", price: "12", fee: "0", executedAt: "2026-01-02T00:00:00Z", source: { platform: "test", row: 2 } },
  ];
  const episode = buildTradeEpisodes(fills)[0];
  return calculateRecallActualMetrics({ episode, decisions: createRecallDocument(episode).decisions, planVersions: [], riskBaselines: [], context: { phase: "post-review", cursor: "2026-01-03", executionCursor: "exit" }, source: { documentRevision: 2, computedAt: "2026-01-03", evidenceDigest: "fixture" } });
}
it("keeps unknown fees separate from confirmed zero and hides actual results before entry", () => {
  const metrics = sample("");
  const { rerender } = render(<RecallActualMetricsPanel phase="pre-entry" metrics={metrics} />);
  expect(screen.queryByRole("region", { name: "实际结果" })).toBeNull();
  rerender(<RecallActualMetricsPanel phase="post-review" metrics={metrics} />);
  expect(screen.getAllByText("费用待补齐").length).toBeGreaterThan(0);
  expect(screen.getByText("回合净盈亏").parentElement).toHaveTextContent("费用待补齐");
  rerender(<RecallActualMetricsPanel phase="post-review" metrics={sample("0")} />);
  expect(screen.getByText("回合净盈亏").parentElement).toHaveTextContent("+20.00 USD");
  expect(screen.getByText("本次净盈亏").parentElement).toHaveTextContent("+20.00 USD");
  expect(screen.getAllByText("0.00 USD").length).toBeGreaterThan(0);
});
it("does not fill an old capture with current metrics", () => {
  render(<RecallActualMetricsPanel phase="post-review" metrics={null} retained />);
  expect(screen.getByText(/该快照未留存统计口径/)).toBeInTheDocument();
  expect(screen.queryByText(/20\.00 USD/)).toBeNull();
});

it("keeps realized and floating metrics visible after a partial exit while final totals stay open", () => {
  const instrument = { id: "US:TEST", symbol: "TEST", name: "合成验收", market: "US", currency: "USD" };
  const fills: TradeExecution[] = [
    { id: "entry", accountId: "a", accountLabel: "合成", instrument, side: "buy", quantity: "10", price: "10", fee: "0", executedAt: "2026-01-01T00:00:00Z", source: { platform: "test", row: 1 } },
    { id: "exit", accountId: "a", accountLabel: "合成", instrument, side: "sell", quantity: "3", price: "12", fee: "0", executedAt: "2026-01-02T00:00:00Z", source: { platform: "test", row: 2 } },
  ];
  const episode = buildTradeEpisodes(fills)[0];
  const metrics = calculateRecallActualMetrics({
    episode, decisions: createRecallDocument(episode).decisions, planVersions: [], riskBaselines: [],
    context: { phase: "post-review", cursor: "2026-01-03", executionCursor: "exit" },
    mark: { price: "11", time: "2026-01-02T00:00:00Z", priceBasis: "raw" },
    source: { documentRevision: 2, computedAt: "2026-01-03", evidenceDigest: "fixture" },
  });
  expect(metrics.metrics.realizedNet.value).toBe("6");
  expect(metrics.metrics.unrealizedGross.value).toBe("7");
  expect(metrics.metrics.netPnl).toMatchObject({ value: null, reason: "episode-open" });
  expect(metrics.metrics.actualR).toMatchObject({ value: null, reason: "episode-open" });
  expect(formatRecallActualMetricValue(metrics.metrics.realizedNet)).toBe("6.00 USD");
  expect(formatRecallActualMetricValue(metrics.metrics.unrealizedGross)).toBe("7.00 USD");
  expect(formatRecallActualMetricValue(metrics.metrics.netPnl)).toBe("尚未平仓");
  expect(formatRecallActualMetricValue(metrics.metrics.actualR)).toBe("尚未平仓");
  render(<RecallActualMetricsPanel phase="post-review" metrics={metrics} />);
  expect(screen.getByText("已实现净盈亏").parentElement).toHaveTextContent("+6.00 USD");
  expect(screen.getByText("持仓浮盈亏（未扣费）").parentElement).toHaveTextContent("+7.00 USD");
  expect(screen.getByText("回合净盈亏").parentElement).toHaveTextContent("尚未平仓");
  expect(screen.getByText("实际 R").parentElement).toHaveTextContent("尚未平仓");
});

it("dates live floating P&L by the completed candle and leaves unavailable or retained results undated", () => {
  const metrics = sample("0");
  metrics.metrics.remainingQuantity.value = "100";
  metrics.metrics.unrealizedGross.value = "11";
  const panel = (markTime?: string, retained = false) =>
    <RecallActualMetricsPanel phase="holding" compact metrics={metrics} markTime={markTime} retained={retained} />;
  const { rerender } = render(panel("2026-11-04 16:10"));
  expect(screen.getByText(/浮盈亏估值 2026-11-04 16:10/)).toBeInTheDocument();
  metrics.metrics.unrealizedGross.value = "35";
  rerender(panel("2026-10-30 16:10"));
  expect(screen.getByText(/浮盈亏估值 2026-10-30 16:10/)).toBeInTheDocument();
  expect(screen.queryByText(/11-04/)).toBeNull();
  rerender(panel("2026-10-30 16:10", true));
  expect(screen.getByText("留存版本 · 原币口径")).toBeInTheDocument();
  rerender(panel());
  expect(screen.queryByText(/浮盈亏估值/)).toBeNull();
  metrics.metrics.unrealizedGross.value = null;
  rerender(panel("2026-10-30 16:10"));
  expect(screen.queryByText(/浮盈亏估值/)).toBeNull();
});

it("offers a compact trusted summary while keeping the complete panel in details", () => {
  const metrics = sample("0");
  render(<RecallActualMetricsPanel phase="post-review" metrics={metrics} compact />);
  const region = screen.getByRole("region", { name: "实际结果" });
  expect(region).toHaveClass("recall-actual-metrics--compact");
  expect(region.querySelector(":scope > dl")?.children).toHaveLength(2);
  expect(screen.getByText("回合净盈亏").parentElement).toHaveTextContent("+20.00 USD");
  expect(screen.getByText("实际 R").parentElement).toHaveTextContent("初始风险未记录");
  expect(region.querySelector("details")).toBeInTheDocument();
});

it("formats only monetary readouts to two decimals while retaining raw precision", () => {
  const metrics = sample("0");
  metrics.metrics.netPnl.value = "885.505142353";
  metrics.metrics.realizedGross.value = "-31912.515";
  expect(formatRecallActualMetricValue(metrics.metrics.netPnl)).toBe("885.51 USD");
  expect(formatRecallActualMetricValue(metrics.metrics.realizedGross)).toBe("-31,912.52 USD");
  expect(formatRecallActualMetricValue({ ...metrics.metrics.netPnl, value: "10.123456", unit: "price" })).toBe("10.123456 USD");
  expect(formatRecallActualMetricValue({ ...metrics.metrics.remainingQuantity, value: "15500" })).toBe("15500");
  expect(formatRecallActualMetricValue({ ...metrics.metrics.actualR, value: "1.234567" })).toBe("1.234567R");
  expect(formatRecallActualMetricValue({ ...metrics.metrics.quantityDeviation, value: "0.123456" })).toBe("12.3456%");
  render(<RecallActualMetricsPanel phase="post-review" metrics={metrics} />);
  const precise = screen.getByRole("button", { name: "查看完整精度：+885.51 USD" });
  expect(precise).toHaveAttribute("title", "点击查看完整精度");
  fireEvent.click(precise);
  expect(precise).toHaveTextContent("885.505142353 USD");
  expect(screen.getByText("-31,912.52 USD").closest("[data-pnl]")).toHaveAttribute("data-pnl", "negative");
  expect(metrics.metrics.netPnl.value).toBe("885.505142353");
});

it("uses the displayed cents for P&L signs while keeping fees and rounded zero neutral", () => {
  const metrics = sample("2");
  metrics.metrics.realizedNet.value = "-0.004";
  metrics.metrics.unrealizedGross.value = "0.004";
  metrics.exitAllocations[0].netPnl.value = "-0.005";
  render(<RecallActualMetricsPanel phase="holding" metrics={metrics} compact />);
  for (const [index, raw] of ["-0.004", "0.004"].entries()) {
    const zero = screen.getAllByRole("button", { name: /查看完整精度：0\.00 USD/ })[index];
    expect(zero).toHaveTextContent(/^0\.00 USD$/);
    expect(zero.closest("[data-pnl]")).toHaveAttribute("data-pnl", "zero");
    fireEvent.click(zero);
    expect(zero).toHaveTextContent(raw + " USD");
    fireEvent.keyDown(zero, { key: "Escape" });
    expect(zero).toHaveTextContent("0.00 USD");
  }
  expect(screen.getByText("-0.01 USD").closest("[data-pnl]")).toHaveAttribute("data-pnl", "negative");
  expect(screen.getByText("+20.00 USD").closest("[data-pnl]")).toHaveAttribute("data-pnl", "positive");
  for (const fee of screen.getAllByText("2.00 USD")) expect(fee).not.toHaveAttribute("data-pnl");
});

it("gives long signed amounts the full grid row in a retained holding", () => {
  const metrics = sample("0");
  Object.assign(metrics.metrics.realizedNet, { value: "12345678.90", currency: "CNY" });
  Object.assign(metrics.metrics.unrealizedGross, { value: "-1234567890", currency: "CNY" });
  render(<RecallActualMetricsPanel phase="holding" metrics={metrics} retained />);
  for (const amount of ["+12,345,678.90 CNY", "-1,234,567,890.00 CNY"]) {
    expect(screen.getByText(amount).closest("div")).toHaveClass("recall-actual-wide");
  }
});
