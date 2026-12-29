import { useEffect, useState } from "react";
import type { StrategyDefinition, StrategyRun } from "../../lib/contracts/strategy";
import { RunChart } from "./run-chart";

const fmt = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v: string) => fmt.format(Number(v));
const percent = (v: number) => fmt.format(Math.abs(v) < .00005 ? 0 : v * 100) + "%";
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
  busy: boolean; suspended: boolean;
  advance: () => Promise<boolean>; view: (date: string) => Promise<boolean>;
};

function Inspector({ definition, run }: Pick<Props, "definition" | "run">) {
  const [tab, setTab] = useState<InspectorTab>(() => readInspectorTab(run.id));
  const point = run.checkpoint!;
  const net = +point.netAsset;
  const decision = run.decisions.at(-1);
  const orders = run.decisions.flatMap(d => d.orders);
  const selectTab = (next: InspectorTab) => {
    setTab(next);
    rememberInspectorTab(run.id, next);
  };
  return <aside className="st-card st-inspector">
    <small>当前组合 · {definition.name} v{definition.version}</small>
    <h2>{tab === "概览" ? "持仓概览" : tab}</h2>
    <div className="st-tabs" role="group" aria-label="检查栏">
      {inspectorTabs.map(t =>
        <button key={t} aria-pressed={t === tab} onClick={() => selectTab(t)}>{t}</button>)}
    </div>
    <div className="st-details">
      {tab === "概览" && <>
        <dl>
          {point.holdings.map(h => <div key={h.instrumentId}><dt>{h.instrumentId}<small>{h.quantity} 股 · 成本 {money(h.averagePrice)}</small></dt>
            <dd>¥{money(h.marketValue)}<small>{percent(+h.marketValue / net)}</small></dd></div>)}
          <div><dt>现金</dt><dd>¥{money(point.cash)}<small>{percent(+point.cash / net)}</small></dd></div>
          <div><dt>组合净值</dt><dd>{(net / +run.execution.initialCapital).toFixed(4)}</dd></div>
          <div><dt>总资产</dt><dd>¥{money(point.netAsset)}</dd></div>
        </dl>
        <h3>当日调仓</h3>
        <p>{decision?.reason ?? "初始资金就绪，尚无成交。"}</p>
      </>}
      {tab === "调仓记录" && (run.decisions.length ? run.decisions.slice().reverse().map(d =>
        <section key={d.date}>
          <h3>{d.date}</h3>
          <dl>{d.orders.length ? d.orders.map(o => <div key={o.id}>
            <dt>{o.side === "buy" ? "买入" : "卖出"} {o.instrumentId}
              <small>{o.quantity} 股 × ¥{money(o.price)}</small></dt>
            <dd>¥{fmt.format(+o.quantity * +o.price)}</dd>
          </div>) : <div><dt>无交易</dt><dd>{d.selectedInstrumentId ? "保持持仓" : "保持空仓"}</dd></div>}</dl>
          <p>{d.reason}</p>
        </section>) : <p className="st-empty-state" role="status">截至 {run.viewDate}，尚无调仓记录。</p>)}
      {tab === "统计指标" && <dl>
        <div><dt>初始资金</dt><dd>¥{money(run.execution.initialCapital)}</dd></div>
        <div><dt>累计盈亏</dt><dd>¥{fmt.format(net - +run.execution.initialCapital)}</dd></div>
        <div><dt>持仓市值</dt><dd>¥{money(point.marketValue)}</dd></div>
        <div><dt>已推进交易日</dt><dd>{run.decisions.length}</dd></div>
        <div><dt>调仓交易日</dt><dd>{run.decisions.filter(d => d.orders.length).length}</dd></div>
        <div><dt>成交笔数</dt><dd>{orders.length}</dd></div>
      </dl>}
    </div>
    <small>估值截止 {run.viewDate}</small>
  </aside>;
}

export function RunPanel({ definition, run, busy, suspended, advance, view }: Props) {
  const [symbol, select] = useState("");
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [info, setInfo] = useState("");
  const atEnd = run.status === "complete";
  const historical = run.viewDate !== run.latestDate;
  const advanceDisabled = atEnd || busy || playing;
  const pause = () => setPlaying(false);
  if (playing && (suspended || historical || atEnd)) pause();

  useEffect(() => {
    if (!playing) return;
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
  }, [playing, busy, speed, advance, run.revision]);
  const point = run.checkpoint!;
  const gain = +point.cumulativeReturn;
  const metrics = [
    ["净资产 (CNY)", money(point.netAsset), "现金与持仓市值之和", ""],
    ["累计收益", (gain > 0 ? "+" : "") + percent(gain), "净资产相对初始资金的变化", gain > 0 ? "up" : gain < 0 ? "down" : ""],
    ["最大回撤", percent(-Math.abs(+point.maxDrawdown)), "截至查看日，从高点到低点的最大跌幅", +point.maxDrawdown ? "down" : ""],
    ["仓位", percent(+point.marketValue / +point.netAsset), "持仓市值占净资产的比例", ""],
  ];
  return <>
    <section className="st-metrics" aria-label="组合表现">
      {metrics.map(([label, value, hint, tone]) => <div key={label} className="st-card st-metric">
        <span>{label} <button className="st-info" aria-label={label + "说明"} aria-expanded={info === label}
          onClick={() => setInfo(info === label ? "" : label)} onBlur={() => setInfo("")}
          onKeyDown={e => { if (e.key === "Escape") setInfo(""); }}>ⓘ</button></span>
        {info === label && <div role="status">{hint}</div>}
        <strong className={tone}>{value}</strong>
      </div>)}
    </section>
    <div className="st-grid">
      <div>
        <section className="st-card st-chart">
          <div className="st-actions">
            <div className="st-identity"><small>v{definition.version} · {definition.name}</small>
              <h2>{symbol || "组合净值"}</h2></div>
            <button aria-pressed={!symbol} onClick={() => { pause(); select(""); }}>净值</button>
            <button aria-pressed={!!symbol} onClick={() => { pause(); select(symbol || run.source.universe[0]); }}>标的 K 线</button>
            {symbol && <select aria-label="查看标的" value={symbol} onChange={e => { pause(); select(e.target.value); }}>
              {run.source.universe.map(id => <option key={id}>{id}</option>)}
            </select>}
          </div>
          <RunChart run={run} symbol={symbol} pause={pause} />
          <p>当前查看 {run.viewDate}　{historical ? "已看后续 · 只读回看" : "已展开至当前交易日"}</p>
        </section>
        <div className="st-card st-actions st-toolbar">
          <span>回放</span>
          <select aria-label="查看日期" value={run.viewDate} disabled={busy} onFocus={pause}
            onChange={e => { pause(); void view(e.target.value); }}>
            {run.checkpoints.map(p => <option key={p.date}>{p.date}</option>)}
          </select>
          {historical ? <button onClick={() => void view(run.latestDate)} disabled={busy}>返回最新</button>
            : <>
              <button className="st-primary" disabled={atEnd || (busy && !playing)}
                onClick={() => setPlaying(!playing)}>{playing ? "暂停" : "播放"}</button>
              <button aria-disabled={advanceDisabled} aria-busy={busy}
                onKeyDown={e => {
                  if ((e.key === "Enter" || e.key === " ") && (advanceDisabled || e.repeat)) e.preventDefault();
                }}
                onClick={() => { if (!advanceDisabled) void advance(); }}>下一交易日</button>
              <select aria-label="速度" value={speed} disabled={atEnd} onChange={e => setSpeed(+e.target.value)}>
                {[.5, 1, 2, 4].map(s => <option key={s} value={s}>速度 {s}×</option>)}
              </select>
              {atEnd && <span role="status">已到样本末尾</span>}
            </>}
        </div>
      </div>
      <Inspector definition={definition} run={run} />
    </div>
  </>;
}
