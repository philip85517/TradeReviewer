import { trades, candles, money, pct, tone } from "./data.js";

const esc = v => String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const dateCN = v => String(v || "").replaceAll("-", ".");
const range = t => `${dateCN(t.entry)} – ${dateCN(t.exit)}`;
const icon = (ctx, name, size = 16) => ctx.icon ? ctx.icon(name, size) : "";
const rgba = (value, alpha) => {
  const match = value.match(/^#([\da-f]{6})$/i);
  if (!match) return value;
  const hex = match[1];
  return `rgba(${parseInt(hex.slice(0, 2), 16)},${parseInt(hex.slice(2, 4), 16)},${parseInt(hex.slice(4, 6), 16)},${alpha})`;
};

function makeChart(host, trade) {
  const L = window.LightweightCharts;
  if (!L || !host) throw new Error("未能加载复盘图表");
  const bars = candles(trade) || [];
  const css = getComputedStyle(document.documentElement);
  const color = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const line = color("--line", "#e4e8f1");
  const sub = color("--sub", "#7b879c");
  const up = color("--up", "#08a77c");
  const down = color("--down", "#e34d67");
  const chart = L.createChart(host, {
    autoSize: true,
    layout: { background: { type: "solid", color: "transparent" }, textColor: sub, fontFamily: "-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif", fontSize: 11, attributionLogo: true },
    grid: { vertLines: { color: line }, horzLines: { color: line } },
    rightPriceScale: { entireTextOnly: true, borderColor: line, minimumWidth: 60, scaleMargins: { top: .16, bottom: .22 } },
    timeScale: { borderColor: line, rightOffset: 4, barSpacing: Math.max(6, Math.min(14, 380 / Math.max(40, bars.length))), fixLeftEdge: false, timeVisible: false, secondsVisible: false },
    crosshair: { mode: L.CrosshairMode?.Normal ?? 0 }, handleScroll: false, handleScale: false,
    localization: { locale: "zh-CN", priceFormatter: v => `¥${Number(v).toFixed(2)}` },
  });
  const series = chart.addSeries(L.CandlestickSeries, { upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down, priceLineVisible: false, lastValueVisible: true });
  series.setData(bars);
  const ma = chart.addSeries(L.LineSeries, { color: color("--purple", "#7660ee"), lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
  ma.setData(bars.map((bar, i) => i < 9 ? { time: bar.time } : { time: bar.time, value: bars.slice(i - 9, i + 1).reduce((sum, item) => sum + item.close, 0) / 10 }));
  const volume = chart.addSeries(L.HistogramSeries, { priceScaleId: "volume", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false });
  volume.priceScale().applyOptions({ scaleMargins: { top: .8, bottom: 0 } });
  volume.setData(bars.map(bar => ({ time: bar.time, value: Number(bar.volume || 0), color: bar.close >= bar.open ? rgba(up, .58) : rgba(down, .58) })));
  const markers = [{ time: trade.entry, position: "belowBar", color: up, shape: "arrowUp", text: "买入" }, { time: trade.exit, position: "aboveBar", color: down, shape: "arrowDown", text: "卖出" }];
  if (typeof L.createSeriesMarkers === "function") L.createSeriesMarkers(series, markers);
  else if (typeof series.setMarkers === "function") series.setMarkers(markers);
  chart.timeScale().fitContent();
  // Fit after the chart has resized its canvases, including when the rail collapses.
  let frame;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => chart.timeScale().fitContent());
  });
  observer.observe(host);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    chart.remove();
  };
}

export function review(root, ctx) {
  const requested = new URLSearchParams(location.search).get("id");
  const trade = requested ? trades.find(item => item.id === requested) : trades.at(-1);
  if (!trade) {
    root.innerHTML = `<section class="review-unavailable panel"><div class="review-unavailable-icon">${icon(ctx, "info", 20)}</div><h2>找不到这个回合</h2><p>回合 ${esc(requested)} 不存在或已从只读样本中移除。</p><button class="review-back" type="button" data-review-back>${icon(ctx, "chevron-left", 16)}返回交易库</button></section>`;
    root.querySelector("[data-review-back]")?.addEventListener("click", () => ctx.go?.("library"));
    return () => {};
  }
  const signTone = tone(trade.pnl);
  const resultText = trade.pnl >= 0 ? "盈利平仓" : "亏损平仓";
  const avgCost = trade.buy * trade.qty, totalExit = trade.sell * trade.qty;
  const bars = candles(trade) || [];
  const reflection = {
    "趋势突破": `趋势突破在 ${dateCN(trade.exit)} 完成平仓，复核入场后高低点是否支持继续持有。`,
    "均线回踩": `均线回踩在 ${dateCN(trade.exit)} 完成平仓，复核成交前后的量价与均线位置是否一致。`,
    "区间反转": `区间反转在 ${dateCN(trade.exit)} 完成平仓，复核入场是否靠近区间边界并控制暴露。`,
    "动量延续": `动量延续在 ${dateCN(trade.exit)} 完成平仓，复核离场时的趋势强度是否仍有延续信号。`,
  }[trade.strategy] || `这笔交易在 ${dateCN(trade.exit)} 完成平仓，复核成交价格、费用与 ${esc(pct(trade.ret))} 收益。`;
  root.innerHTML = `
    <section class="review-summary panel" aria-label="回合概要">
      <div class="review-summary-main"><div class="review-symbol-mark">${esc(trade.code.slice(-2))}</div><div class="review-symbol-copy"><div class="review-eyebrow">${icon(ctx, "circle-check", 15)} 已结束回合 · 事后复盘</div><div class="review-title-line"><h2>${esc(trade.name)}</h2><span class="review-code">${esc(trade.code)}</span><span class="review-readonly">只读快照</span></div><p>${esc(range(trade))} <span class="review-dot">·</span> ${esc(trade.strategy || "标准回踩")}</p></div></div>
      <div class="review-summary-kpi"><div class="review-kpi-label">本回合净盈亏</div><strong class="${signTone}">${esc(money(trade.pnl))}</strong><span class="${signTone}">${esc(pct(trade.ret))} · 持有 ${esc(trade.days)} 天</span></div>
      <button class="review-back" type="button" data-review-back>${icon(ctx, "chevron-left", 16)}返回交易库</button>
    </section>
    <div class="review-layout">
      <section class="review-chart panel" aria-label="K线复盘快照"><div class="review-card-head"><div><div class="review-section-kicker">${icon(ctx, "chart-candlestick", 16)} 价格行动</div><h2>K线与成交标记</h2></div><div class="review-chart-meta"><span class="review-live-dot"></span>截至平仓日 ${esc(dateCN(trade.exit))}</div></div>
        <div class="review-legend"><span><i class="review-legend-candle"></i>价格</span><span><i class="review-legend-ma"></i>MA10</span><span><i class="review-legend-buy"></i>买入</span><span><i class="review-legend-sell"></i>卖出</span><span class="review-lock">${icon(ctx, "lock-keyhole", 13)}固定结果，不含未来行情</span></div><div class="review-chart-host" data-review-chart></div><div class="review-chart-foot"><span>${dateCN(bars[0]?.time || trade.entry)} – ${dateCN(trade.exit)}</span><span>成交量</span><span>${esc(trade.code)} · 日线</span></div>
      </section>
      <aside class="review-side" aria-label="回合详情">
        <section class="review-detail panel"><div class="review-card-head compact"><div><div class="review-section-kicker">${icon(ctx, "list-ordered", 16)} 交易计划</div><h2>计划与结果</h2></div><span class="review-result-pill ${signTone}">${resultText}</span></div><div class="review-plan-grid"><div><span>策略</span><b>${esc(trade.strategy || "未标注")}</b></div><div><span>持仓周期</span><b>${esc(trade.days)} 天</b></div><div><span>买入价</span><b>¥${Number(trade.buy).toFixed(2)}</b></div><div><span>卖出价</span><b>¥${Number(trade.sell).toFixed(2)}</b></div></div><div class="review-plan-note"><span class="review-note-mark">✓</span><p>${esc(dateCN(trade.exit))} 以 ¥${Number(trade.sell).toFixed(2)} 卖出 ${Number(trade.qty).toLocaleString("zh-CN")} 股，费用 ¥${Number(trade.fees || 0).toFixed(2)}。</p></div></section>
        <section class="review-detail panel"><div class="review-card-head compact"><div><div class="review-section-kicker">${icon(ctx, "notebook-pen", 16)} 复盘笔记</div><h2>复盘提示</h2></div></div><p class="review-journal">${esc(reflection)}</p><div class="review-tags"><span>${esc(trade.strategy || "未标注")}</span><span>${esc(dateCN(trade.entry))} 入场</span><span>${esc(pct(trade.ret))}</span></div></section>
        <section class="review-detail panel review-execution"><div class="review-card-head compact"><div><div class="review-section-kicker">${icon(ctx, "clock-3", 16)} 执行信息</div><h2>成交明细</h2></div></div><div class="review-execution-row"><span><em class="review-buy-dot"></em>买入 · ${dateCN(trade.entry)}</span><b>¥${Number(trade.buy).toFixed(2)}</b></div><div class="review-execution-row"><span><em class="review-sell-dot"></em>卖出 · ${dateCN(trade.exit)}</span><b>¥${Number(trade.sell).toFixed(2)}</b></div><div class="review-execution-row"><span>成交数量</span><b>${Number(trade.qty).toLocaleString("zh-CN")} 股</b></div><div class="review-execution-row"><span>交易费用</span><b>¥${Number(trade.fees || 0).toFixed(2)}</b></div><div class="review-execution-total"><span>净盈亏</span><strong class="${signTone}">${esc(money(trade.pnl))}</strong></div><div class="review-capital-hint">投入 ¥${Number(avgCost).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span>→</span> 收回 ¥${Number(totalExit).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div></section>
      </aside>
    </div>`;
  const dispose = makeChart(root.querySelector("[data-review-chart]"), trade);
  root.querySelectorAll("[data-review-back]").forEach(button => button.addEventListener("click", () => ctx.go?.("library")));
  return dispose;
}
