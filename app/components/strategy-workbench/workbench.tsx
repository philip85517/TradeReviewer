'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createMockRepository, tradingDays } from '../../lib/strategy-workbench/repository';
import { Chart } from './chart';
import { scheduleRange } from './range-timers';
import { StrategyNavigation } from './strategy-navigation';
import './workbench.css';
import { MetricCard, metricExplanations, compactMetricAmount } from './metric-card';

type Repo = ReturnType<typeof createMockRepository>;
type Projection = Awaited<ReturnType<Repo['get']>>;
export function StrategyWorkbench({ onCatalog }: { onCatalog?: () => void }) {
  const repo = useRef<Repo | null>(null);
  const current = useRef<Projection | null>(null);
  const advancing = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const revealToken = useRef(0);
  const [ranges, setRanges] = useState<Record<string, { from: number; to: number }>>({});
  const rangeTimer = useRef<Partial<Record<'value' | 'candle', number>>>({});
  const [data, setData] = useState<Projection | null>(null);
  const [playing, setPlaying] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [mode, setMode] = useState<'value' | 'candle'>('value');
  const [tab, setTab] = useState('概览');
  const [overlay, setOverlay] = useState<'config' | 'package' | null>(null);
  const [list, setList] = useState(false);
  const [error, setError] = useState('');
  const [target, setTarget] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState('');
  const focus = useRef<HTMLElement | null>(null);
  const overlayBack = useRef<HTMLButtonElement | null>(null);
  const packageTrigger = useRef<HTMLButtonElement | null>(null);
  const wasPackage = useRef(false);
  const apply = useCallback((p: Projection) => { current.current = p; setData(p); }, []);
  useEffect(() => { repo.current = createMockRepository(window.localStorage); Promise.all([repo.current.get(), repo.current.getViewports(), repo.current.getSelection()]).then(([p, saved, selection]) => { setRanges(saved); setMode(selection.mode); setTab(selection.tab); apply(p); }).catch(() => setError('读取样本失败')); }, [apply]);
  const pause = useCallback(() => { revealToken.current++; abort.current?.abort(); setPlaying(false); setRevealing(false); }, []);
  useEffect(() => { const onBlur = () => pause(); const onInput = (e: Event) => { if ((e.target as HTMLElement)?.matches('input,select,textarea,[contenteditable=true]')) pause(); }; window.addEventListener('blur', onBlur); document.addEventListener('focusin', onInput); document.addEventListener('compositionstart', onInput); return () => { window.removeEventListener('blur', onBlur); document.removeEventListener('focusin', onInput); document.removeEventListener('compositionstart', onInput); }; }, [pause]);
  const advance = useCallback(async (action: 'advance' | 'reveal' = 'advance') => { if (!repo.current || !current.current || advancing.current) return false; advancing.current = true; abort.current = new AbortController(); setBusy(true); try { const p = await repo.current.advance(current.current.state.revision, abort.current.signal, action); apply(p); setError(''); return true; } catch (e) { pause(); if (!(e instanceof Error && e.message === '已暂停')) setError(e instanceof Error ? e.message : '执行失败'); return false; } finally { advancing.current = false; setBusy(false); } }, [apply, pause]);
  useEffect(() => { if (!playing || revealing || busy || !data) return; const timer = window.setTimeout(() => { if (data.state.market >= tradingDays.length - 1) pause(); else void advance(); }, data.state.market >= tradingDays.length - 1 ? 0 : 1000 / speed); return () => window.clearTimeout(timer); }, [playing, revealing, busy, data, speed, advance, pause]);
  useEffect(() => { if (overlay) { if (overlay === 'config' && wasPackage.current) packageTrigger.current?.focus(); else overlayBack.current?.focus(); wasPackage.current = overlay === 'package'; } }, [overlay]);
  useEffect(() => { if (!overlay && !confirm) return; const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (confirm) setConfirm(false); else if (overlay === 'package') setOverlay('config'); else { setOverlay(null); focus.current?.focus(); } } }; window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler); }, [overlay, confirm]);
  const view = async (day: number) => { pause(); if (!repo.current || !current.current) return; try { apply(await repo.current.lookback(day, current.current.state.revision)); setError(''); } catch (e) { setError(e instanceof Error ? e.message : '回看失败'); } };
  const openConfig = (e: React.MouseEvent<HTMLButtonElement>) => { pause(); focus.current = e.currentTarget; setOverlay('config'); };
  const reveal = async () => { setConfirm(false); const desired = tradingDays.indexOf(target); const token = ++revealToken.current; setRevealing(true); while (current.current && current.current.state.market < desired && token === revealToken.current) { if (!await advance('reveal')) break; await new Promise(resolve => window.setTimeout(resolve, 150)); } if (token === revealToken.current) setRevealing(false); };
  if (!data) return <div className="sw-loading">{error || '正在读取样本…'}</div>;
  const { state } = data; const seenThrough = Math.max(0, ...state.seenSources.map(source => source.through)); const after = state.view > 0;
  const asset = after ? 88650 + data.bars[data.bars.length - 1].value * 100 : 100000;
  let peak = 100000; let drawdown = 0;
  for (const [i, bar] of data.bars.entries()) { const value = i ? 88650 + bar.value * 100 : 100000; peak = Math.max(peak, value); drawdown = Math.min(drawdown, (value / peak - 1) * 100); }
  const profit = (asset / 100000 - 1) * 100;
  const exposure = after ? data.bars[data.bars.length - 1].value * 100 / asset * 100 : 0;
  const nav = <StrategyNavigation/>;
  if (list) return <div className="sw-root">{nav}<main className="sw-shell"><header className="sw-top">策略台 / 我的实验</header><div className="sw-content"><h1>我的实验</h1><p>以下为示例数据，非真实交易数据。</p><div className="sw-panel sw-list"><div><strong>EMA20 · 样本实验</strong><p>EMA20 v1.4 · 已展开至 {tradingDays[state.market]} · 暂停</p></div><button onClick={async () => { try { apply(await repo.current!.get()); setList(false); } catch { setError('读取失败'); } }}>打开观察</button></div>{error && <p role="alert">{error}</p>}</div></main></div>;
  return <div className="sw-root">
    {nav}
    <main className="sw-shell"><header className="sw-top"><span>策略台　/　我的实验　/　EMA20 · 样本实验</span><span>帮助　　林</span></header>
      <div className="sw-content">
        <div className="sw-heading"><div><h1>回测工作台</h1><p>示例数据 · EMA20 v1.4 · 独立本金 ¥10.00万</p></div><div className="sw-actions"><button onClick={async () => { pause(); try { apply(await repo.current!.save(current.current!.state.revision)); setNotice('已保存暂停状态'); setError(''); } catch (e) { setError(e instanceof Error ? e.message : '保存失败'); } }}>保存</button><button onClick={() => { pause(); if (onCatalog) onCatalog(); else setList(true); }}>实验列表 / 策略库</button><button onClick={openConfig}>锁定配置</button></div></div>
        <div className="sw-combos"><button className="sw-selected">EMA20 v1.4 <small>独立本金 ¥10.00万</small></button><span>样本组合</span></div>
        <div className="sw-cards">{[['净资产(CNY)', `${(asset / 10000).toFixed(2)}万`], ['累计收益', `${profit >= 0 ? '+' : ''}${profit.toFixed(2)}%`], ['最大回撤', `${drawdown.toFixed(2)}%`], ['仓位', `${exposure.toFixed(1)}%`]].map(([label,value]) => <MetricCard key={label} label={label} value={label === '净资产(CNY)' ? String(asset) : value} compactValue={label === '净资产(CNY)' ? compactMetricAmount(asset) : value} identity={String(state.view)} context={`截至 ${data.day}${label === '净资产(CNY)' ? ' · CNY' : ''}`} explanation={metricExplanations[label]} />)}</div>
        <div className="sw-status"><div><strong>{playing || revealing ? '正在播放' : state.market === 0 ? '未开始' : '运行已暂停'}</strong><label>正在查看　<select value={state.view} onChange={e => void view(Number(e.target.value))}>{tradingDays.slice(0, Math.min(state.market, state.execution) + 1).map((day, i) => <option key={day} value={i}>{day}</option>)}</select> · 收盘后</label><span>行情已展开至　{tradingDays[state.market]}</span>{state.view < seenThrough && <span className="sw-warning">已看后续至 {tradingDays[seenThrough]}（来源保留）<details><summary>查看来源</summary>{state.seenSources.map(source => <div key={source.action}>{source.action === 'reveal' ? '指定揭示' : '逐日推进'} · {source.experimentId} · 至 {tradingDays[source.through]}</div>)}</details></span>}</div><button onClick={() => void view(Math.min(state.market, state.execution))} disabled={state.view === Math.min(state.market, state.execution)}>返回最新日期</button></div>
        <div className="sw-stage"><section className="sw-panel sw-main"><div className="sw-panel-head"><div><strong>EMA20 v1.4</strong><span>　组合观察</span></div><div className="sw-segment"><button className={mode === 'value' ? 'active' : ''} onClick={() => { setMode('value'); void repo.current?.saveSelection({ mode: 'value', tab }).catch(() => setError('选择保存失败')); }}>组合净值</button><button className={mode === 'candle' ? 'active' : ''} onClick={() => { setMode('candle'); void repo.current?.saveSelection({ mode: 'candle', tab }).catch(() => setError('选择保存失败')); }}>标的 K 线</button></div></div><Chart bars={data.bars} fills={data.fills.map(f => ({day:f.day,side:'buy' as const,quantity:f.quantity}))} mode={mode} initialRanges={ranges} onRange={(chartMode, range) => { scheduleRange(rangeTimer, chartMode, () => { void repo.current?.saveViewport(chartMode, range).catch(() => setError('视野保存失败')); }); }}/><p className="sw-chart-caption">{mode === 'value' ? '净值基线 1.0000' : '示例证券 · 日线'}　·　当前查看日 {data.day}　·　示例数据</p>
        </section><aside className="sw-panel sw-inspect"><div className="sw-panel-head"><div><strong>当前组合</strong><p>EMA20 v1.4</p></div></div><h2>持仓概览</h2><p className="sw-muted">随策略 · 每周 · 每组独立本金</p><div className="sw-tabs">{['概览','调仓记录','统计指标'].map(t => <button key={t} onClick={() => { setTab(t); void repo.current?.saveSelection({ mode, tab: t }).catch(() => setError('选择保存失败')); }} className={tab === t ? 'active' : ''}>{t}</button>)}</div>{tab === '概览' && <><div className="sw-row"><span>实际持仓</span><b>{after ? '示例证券 · 100 股' : '0 项'}</b></div><div className="sw-row"><span>现金</span><b>{`${(100 - exposure).toFixed(1)}%`}</b></div><h3>{state.view === 1 ? '当日成交' : after ? '当日执行' : '候选计划'}</h3><p>{state.view === 1 ? '买入 示例证券 100 股，成交价 ¥113.50。' : after ? '当日无新成交；持仓延续上一交易日。' : '示例证券为候选，目标权重 10%；尚未成交。'}</p><h3>规则原因</h3><p>市值 ¥2,140 亿（大于 ¥200 亿）；日成交额 ¥4,280 万（大于 ¥2,000 万）；前周 EMA20 ¥111.80，本周 ¥112.40；收盘 ¥113.10，较 EMA20 高 0.62%，处于 ±2% 范围。数据截止 T0。</p></>}{tab === '调仓记录' && <p>{after ? '2024-06-17 · 买入示例证券 100 股，成交价 ¥113.50。计划按下一交易日执行。' : '尚无成交；候选计划不代表实际持仓。'}</p>}{tab === '统计指标' && <><div className="sw-row"><span>组合净值</span><b>{(asset / 100000).toFixed(4)}</b></div><div className="sw-row"><span>估值截止</span><b>{data.day}</b></div></>}</aside></div>
        <section className="sw-panel sw-replay-panel">
          <div className="sw-replay"><div><strong>回放</strong><span>当前 {data.day}</span></div><div className="sw-actions"><button onClick={() => void view(Math.max(0,state.view-1))} disabled={state.view === 0 || busy}>回看上一日</button><button onClick={() => { if (playing || revealing) pause(); else setPlaying(true); }} disabled={!playing && !revealing && (state.market >= tradingDays.length - 1 || busy)}>{playing || revealing ? '暂停' : '播放'}</button><button className="sw-primary" onClick={() => { pause(); void advance(); }} disabled={state.market >= tradingDays.length - 1 || busy}>下一交易日</button><label>速度 <select value={speed} onChange={e => setSpeed(Number(e.target.value))}>{[0.5,1,2,4].map(v => <option key={v} value={v}>{v}×</option>)}</select></label></div></div>
          <div className="sw-target"><label>指定展开至 <select value={target} onChange={e => setTarget(e.target.value)}><option value="">选择日期</option>{tradingDays.slice(1).map(day => <option key={day} value={day}>{day}</option>)}</select></label><button disabled={!target || tradingDays.indexOf(target) <= state.market || busy} title={target && tradingDays.indexOf(target) <= state.market ? "该日期已展开" : undefined} onClick={() => { pause(); setConfirm(true); }}>展开</button></div>
          {state.market >= tradingDays.length - 1 && <p className="sw-muted">已到样本末尾，无法继续推进。</p>}{error && <div role="alert" className="sw-error">{error} {error.includes('版本冲突') ? <button onClick={async () => { try { apply(await repo.current!.get()); setError(''); } catch { setError('重新读取失败'); } }}>重新读取</button> : error.includes('执行失败') ? <button onClick={() => void advance()}>重试推进</button> : null}</div>}{notice && <p role="status" className="sw-muted">{notice}</p>}
        </section>
      </div></main>
    {confirm && <div className="sw-backdrop"><div className="sw-dialog" role="dialog" aria-modal="true" aria-label="确认展开"><h2>展开至 {target}</h2><p>将逐日揭示行情和执行结果。已看后续记录不可撤销。</p><div className="sw-actions"><button onClick={() => setConfirm(false)}>取消</button><button className="sw-primary" onClick={() => void reveal()}>确认展开</button></div></div></div>}
    {overlay && <div className="sw-backdrop"><div className="sw-overlay" role="dialog" aria-modal="true" aria-label={overlay === 'config' ? '锁定配置' : '包详情'}><header><button ref={overlayBack} onClick={() => { if (overlay === 'package') setOverlay('config'); else { setOverlay(null); focus.current?.focus(); } }}>← 返回</button><h2>{overlay === 'config' ? '锁定配置' : '包详情'}</h2></header><div className="sw-overlay-body">{overlay === 'config' ? <><p>本次实验使用锁定快照，以下配置只读。</p><h3>EMA20 v1.4</h3><p>数据版本 mock-1 · 本金 ¥100,000 · CNY</p><p>信号截至收盘，最早下一交易日执行。示例数据不代表真实行情。</p><button ref={packageTrigger} onClick={() => setOverlay('package')}>查看规则包详情</button></> : <><h3>EMA20 规则包 v1.4</h3><p>锁定版本 · 示例规则</p><p>市值 ¥2,140 亿（大于 ¥200 亿）；日成交额 ¥4,280 万（大于 ¥2,000 万）；前周 EMA20 ¥111.80，本周 ¥112.40；收盘 ¥113.10，较 EMA20 高 0.62%，处于 ±2% 范围。</p></>}</div></div></div>}
  </div>;
}
