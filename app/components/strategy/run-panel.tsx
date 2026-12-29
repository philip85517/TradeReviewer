import { moveSegmentFocus } from "./segment-keys";
import { useEffect, useState } from "react";
import type { StrategyDefinition, StrategyRun } from "../../lib/contracts/strategy";
import type { StrategyDemoPreview } from "../../lib/strategy/strategy-demo-preview";
import { RunChart } from "./run-chart";
import { MetricCard } from "./metric-card";

const fmt = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
type Numeric = string | number | null | undefined;
const finite = (value: Numeric) => {
  if (value == null || (typeof value === "string" && value.trim() === "")) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};
const money = (value: Numeric) => {
  const parsed = finite(value);
  return parsed === undefined ? "—" : fmt.format(parsed);
};
const amount = (value: Numeric) => {
  const formatted = money(value);
  return formatted === "—" ? formatted : `¥${formatted}`;
};
const ratio = (numerator: Numeric, denominator: Numeric) => {
  const top = finite(numerator);
  const bottom = finite(denominator);
  return top === undefined || bottom === undefined || bottom === 0 ? undefined : top / bottom;
};
const percent = (value: Numeric) => {
  const parsed = finite(value);
  return parsed === undefined ? "—" : `${fmt.format(Math.abs(parsed) < .00005 ? 0 : parsed * 100)}%`;
};

const inspectorTabs = ["概览", "调仓记录", "统计指标"] as const;
type InspectorTab = typeof inspectorTabs[number];
const inspectorTabStorageKey = (runId: string) => `strategy:run:${runId}:inspector-tab`;

function readInspectorTab(runId: string): InspectorTab {
  try {
    const value = sessionStorage.getItem(inspectorTabStorageKey(runId));
    return inspectorTabs.includes(value as InspectorTab) ? value as InspectorTab : "概览";
  } catch {
    return "概览";
  }
}

function rememberInspectorTab(runId: string, tab: InspectorTab) {
  try { sessionStorage.setItem(inspectorTabStorageKey(runId), tab); } catch { /* safe fallback: keep in-memory state */ }
}

type Props = {
  definition: StrategyDefinition; run: StrategyRun;
  preview: StrategyDemoPreview;
  busy: boolean; suspended: boolean;
  advance: () => Promise<boolean>; view: (date: string) => Promise<boolean>;
};

function Inspector({ definition, run, preview, locate }: Pick<Props, "definition" | "run" | "preview"> & {
  locate: (date: string, instrumentId?: string) => void;
}) {
  const [tab, setTab] = useState<InspectorTab>(() => readInspectorTab(run.id));
  const point = run.checkpoint!;
  const net = finite(point.netAsset);
  const initial = finite(run.execution.initialCapital);
  const netAssetRatio = ratio(point.netAsset, run.execution.initialCapital);
  const profit = net === undefined || initial === undefined ? undefined : net - initial;
  const decision = run.decisions.at(-1);
  const orders = run.decisions.flatMap(d => d.orders);
  const selectTab = (next: InspectorTab) => {
    setTab(next);
    rememberInspectorTab(run.id, next);
  };
  return <aside className="st-card st-inspector">
    <small>当前组合 · {definition.name} v{definition.version}</small>
    <h2>{tab === "概览" ? "持仓概览" : tab}</h2>
    <div className="st-tabs" onKeyDown={moveSegmentFocus} role="group" aria-label="检查栏">
      {inspectorTabs.map(t =>
        <button key={t} aria-pressed={t === tab} onClick={() => selectTab(t)}>{t}</button>)}
    </div>
    <div className="st-details">
      {tab === "概览" && <>
        <dl>
          {!point.holdings.length && <div><dt>持仓</dt><dd>无持仓</dd></div>}
          {point.holdings.map(h => <div key={h.instrumentId}><dt>{h.instrumentId}<small>{h.quantity} 股 · 成本 {money(h.averagePrice)}</small></dt>
            <dd>{amount(h.marketValue)}<small>{percent(ratio(h.marketValue, point.netAsset))}</small></dd></div>)}
          <div><dt>现金</dt><dd>{amount(point.cash)}<small>{percent(ratio(point.cash, point.netAsset))}</small></dd></div>
          <div><dt>组合净值</dt><dd>{netAssetRatio === undefined ? "—" : netAssetRatio.toFixed(4)}</dd></div>
          <div><dt>总资产</dt><dd>{amount(point.netAsset)}</dd></div>
        </dl>
        <h3>当日调仓</h3>
        {decision ? <>
          <p>{decision.reason}</p>
          <button className="st-event-link" type="button" onClick={() => locate(decision.date, decision.selectedInstrumentId)}>
            查看 {decision.date} 事件（只读）
          </button>
        </> : <div className="st-t0-plan">
          <p>当前现金 100%，尚无成交。</p>
          {preview.orders[0] && <p>计划在 {preview.orders[0].timing} 买入 {preview.orders[0].instrumentId} {preview.orders[0].quantity} 股。</p>}
        </div>}
      </>}
      {tab === "调仓记录" && (run.decisions.length ? run.decisions.slice().reverse().map(d =>
        <section key={d.date}>
          <h3><button className="st-event-link" type="button" onClick={() => locate(d.date, d.selectedInstrumentId)}>
            {d.date} 事件（只读）
          </button></h3>
          <dl>{d.orders.length ? d.orders.map(o => <div key={o.id}>
            <dt><button className="st-event-link" type="button" onClick={() => locate(d.date, o.instrumentId)}
              aria-label={`查看${d.date} ${o.instrumentId} K线`}>
              {o.side === "buy" ? "买入" : "卖出"} {o.instrumentId}
            </button>
              <small>{o.quantity} 股 × {amount(o.price)}</small></dt>
            <dd>{amount(finite(o.quantity) === undefined || finite(o.price) === undefined ? undefined : +o.quantity * +o.price)}</dd>
          </div>) : <div><dt>无交易</dt><dd>{d.selectedInstrumentId ? "保持持仓" : "保持空仓"}</dd></div>}</dl>
          <p>{d.reason}</p>
        </section>) : <p className="st-empty-state" role="status">截至 {run.viewDate}，尚无调仓记录。</p>)}
      {tab === "统计指标" && <dl>
        <div><dt>初始资金</dt><dd>{amount(run.execution.initialCapital)}</dd></div>
        <div><dt>累计盈亏</dt><dd>{amount(profit)}</dd></div>
        <div><dt>持仓市值</dt><dd>{amount(point.marketValue)}</dd></div>
        <div><dt>已推进交易日</dt><dd>{run.decisions.length}</dd></div>
        <div><dt>调仓交易日</dt><dd>{run.decisions.filter(d => d.orders.length).length}</dd></div>
        <div><dt>成交笔数</dt><dd>{orders.length}</dd></div>
      </dl>}
    </div>
        <small>{run.viewDate !== run.latestDate ? `历史查看日 ${run.viewDate} · 展开截止 ${run.latestDate}` : `查看日 ${run.viewDate} · 展开截止 ${run.latestDate}`}</small>
  </aside>;
}

export function RunPanel({ definition, run, preview, busy, suspended, advance, view }: Props) {
  // The parent keys this panel by run.id. Restore once before mounting the chart.
  const viewModeKey = `strategy:view:${run.id}`;
  const [symbol, select] = useState((): string => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(viewModeKey) ?? "null");
      if (typeof saved?.symbol === "string" && run.source.universe.includes(saved.symbol)) return saved.symbol;
    } catch { /* unavailable storage or invalid saved state */ }
    return "";
  });
  const [speed, setSpeed] = useState(1);
  const [locationRequest, setLocationRequest] = useState(0);
  const [playing, setPlaying] = useState(false);
  const atEnd = run.status === "complete";
  const historical = run.viewDate !== run.latestDate;
  const advanceDisabled = atEnd || busy || playing || suspended;
  const pause = () => setPlaying(false);

  // Clear playback intent so returning to the latest day never resumes automatically.
  if (playing && (suspended || historical || atEnd)) setPlaying(false);

  useEffect(() => {
    try { sessionStorage.setItem(viewModeKey, JSON.stringify({ symbol })); } catch { /* private mode */ }
  }, [symbol, viewModeKey]);

  useEffect(() => {
    if (!playing || historical || suspended || atEnd) return;
    function stop() { setPlaying(false); }
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    const timer = busy ? undefined : window.setTimeout(() => {
      if (document.hidden) stop();
      else void advance().then(ok => { if (!ok) stop(); });
    }, 1000 / speed);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [playing, busy, speed, advance, run.revision, historical, suspended, atEnd]);
  const point = run.checkpoint!;
  const gain = finite(point.cumulativeReturn);
  const drawdown = finite(point.maxDrawdown);
  const metrics = [
    ["净资产 (CNY)", money(point.netAsset), "现金与持仓市值之和", ""],
    ["累计收益", gain === undefined ? "—" : (gain > 0 ? "+" : "") + percent(gain), "净资产相对初始资金的变化", gain !== undefined && gain > 0 ? "up" : gain !== undefined && gain < 0 ? "down" : ""],
    ["最大回撤", drawdown === undefined ? "—" : percent(-Math.abs(drawdown)), "截至查看日，从高点到低点的最大跌幅", drawdown !== undefined && drawdown !== 0 ? "down" : ""],
    ["仓位", percent(ratio(point.marketValue, point.netAsset)), "持仓市值占净资产的比例", ""],
  ];
  const locate = (date: string, instrumentId?: string) => {
    pause();
    if (busy || suspended) return;
    void view(date).then(ok => {
      if (!ok) return;
      if (instrumentId && run.source.universe.includes(instrumentId)) select(instrumentId);
      setLocationRequest(value => value + 1);
    });
  };
  return <>
    <section className="st-metrics" aria-label="组合表现">
      {metrics.map(([label, value, hint, tone]) => <MetricCard key={label} label={label} value={value} hint={hint} tone={tone} />)}
    </section>
    <div className="st-grid">
      <div>
        <section className="st-card st-chart">
          <div className="st-actions" onKeyDown={moveSegmentFocus}>
            <div className="st-identity"><small>v{definition.version} · {definition.name}</small>
              <h2>{symbol || "组合净值"}</h2></div>
            <button aria-pressed={!symbol} onClick={() => { pause(); select(""); }}>净值</button>
            <button aria-pressed={!!symbol} onClick={() => { pause(); select(symbol || run.source.universe[0]); }}>标的 K 线</button>
            {symbol && <select aria-label="查看标的" value={symbol} onChange={e => { pause(); select(e.target.value); }}>
              {run.source.universe.map(id => <option key={id}>{id}</option>)}
            </select>}
          </div>
          <RunChart run={run} symbol={symbol} pause={pause} locationRequest={locationRequest} />
          <p>{historical ? `正在查看 ${run.viewDate} · 行情已展开至 ${run.latestDate} · 已看后续，只读回看` : `正在查看 ${run.viewDate} · 行情已展开至 ${run.latestDate}`}</p>
        </section>
        <div className="st-card st-actions st-toolbar">
          <span>回放</span>
          <select aria-label="查看日期" value={run.viewDate} disabled={busy || suspended} onFocus={pause}
            onChange={e => { pause(); void view(e.target.value); }}>
            {run.checkpoints.map(p => <option key={p.date}>{p.date}</option>)}
          </select>
          {historical ? <button onClick={() => void view(run.latestDate)} disabled={busy}>返回最新</button>
            : <>
              <button className="st-primary" disabled={atEnd || suspended || (busy && !playing)}
                onClick={() => setPlaying(!playing)}>{playing ? "暂停" : "播放"}</button>
              <button aria-disabled={advanceDisabled} aria-busy={busy}
                onKeyDown={e => {
                  if ((e.key === "Enter" || e.key === " ") && (advanceDisabled || e.repeat)) e.preventDefault();
                }}
                onClick={() => { if (!advanceDisabled) void advance(); }}>下一交易日</button>
              <select aria-label="速度" value={speed} disabled={atEnd} onFocus={pause}
                onChange={e => { pause(); setSpeed(+e.target.value); }}>
                {[.5, 1, 2, 4].map(s => <option key={s} value={s}>速度 {s}×</option>)}
              </select>
              {atEnd && <span role="status">已到样本末尾</span>}
            </>}
        </div>
      </div>
      <Inspector definition={definition} run={run} preview={preview} locate={locate} />
    </div>
  </>;
}
