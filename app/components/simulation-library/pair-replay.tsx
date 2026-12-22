'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PairReplayAction, PairReplayFrame, PairReplaySelection } from '../../lib/library-read-model/pair-replay';
import { formatMoney } from '../../lib/simulation-library/format';
import { formatPrice } from '../../lib/market/format-price';
import type { ChartSettings } from '../../lib/storage/chart-settings';
import { ReplayChart, type ChartHandle, type ChartViewport } from '../chart/replay-chart';
import styles from './pair-replay.module.css';

type Props = PairReplaySelection & { onClose: () => void };
type Observation = { step: number; viewport?: ChartViewport };
type Command = Observation & { action: PairReplayAction };
function rootColorScheme(): ChartSettings['colorScheme'] {
  if (typeof document === 'undefined') return 'teal-red';
  const value = document.documentElement.dataset.colorScheme;
  return value === 'teal-red' || value === 'green-red' || value === 'blue-orange' || value === 'red-green'
    ? value
    : 'teal-red';
}

function subscribeRootColorScheme(onChange: () => void) {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
  const observer = new MutationObserver(records => {
    if (records.some(record => record.type === 'attributes' && record.attributeName === 'data-color-scheme')) onChange();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] });
  return () => observer.disconnect();
}

function getRootColorSchemeSnapshot() {
  return rootColorScheme();
}

function chartSettings(colorScheme: ChartSettings['colorScheme']): ChartSettings {
  return {
    version: 1,
    showGrid: true,
    showVolume: true,
    showExecutions: true,
    showAverageCost: false,
    colorScheme,
  };
}
const noop = () => {};

function readViewport(chart: ChartHandle | null) {
  try {
    const viewport = chart?.getViewport();
    return viewport?.logicalRange ? viewport : undefined;
  } catch {
    // The chart can be between layouts. Keep step navigation available.
    return undefined;
  }
}

function matches(frame: PairReplayFrame, query: string, instrumentId: string, command: Command) {
  const { executions, net, step } = frame;
  const first = executions[0];
  return [...new URLSearchParams(query)].every(([key, value]) => frame.target[key as keyof typeof frame.target] === value)
    && Number.isSafeInteger(step) && step >= 0
    && (command.action === 'start' || command.action === 'restore' ? step === command.step : step > command.step)
    && Number.isSafeInteger(frame.missingSessions) && frame.missingSessions >= 0
    && Array.isArray(frame.candles)
    && frame.candles.every(c => Number.isFinite(Date.parse(c.knowledgeAt ?? c.time)) && [c.open, c.close, c.high, c.low].every(Number.isFinite))
    && Array.isArray(executions) && executions.length <= 2
    && (frame.candles.length > 0 || (frame.canBar && step === executions.length && frame.missingSessions === 0))
    && (step !== 0 || executions.length === 0)
    && executions.every((fill, i) => fill.source.sourceTradeId === frame.target.pairId
      && fill.source.simulationRole === (i ? 'exit' : 'entry') && Number.isFinite(Date.parse(fill.executedAt))
      && fill.instrument.id === instrumentId && fill.accountId === first.accountId
      && fill.instrument.currency && fill.instrument.currency === first.instrument.currency)
    && (!net || (executions.length === 2 && (net.state !== 'known' || net.value.currency === first.instrument.currency)));
}

export default function PairReplay(props: Props) {
  const query = new URLSearchParams(props.target).toString();
  return <Player key={query} {...props} query={query} />;
}

function Player({ query, instrument, practiceLabel, pairNumber, displayTimezone, target, onClose }: Props & { query: string }) {
  const colorScheme = useSyncExternalStore(
    subscribeRootColorScheme,
    getRootColorSchemeSnapshot,
    () => 'teal-red' as ChartSettings['colorScheme'],
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const chart = useRef<ChartHandle | null>(null);
  const onReady = useCallback((handle: ChartHandle | null) => { chart.current = handle; }, []);
  const [frame, setFrame] = useState<PairReplayFrame>();
  const [chartSession, setChartSession] = useState(0);
  const [history, setHistory] = useState<Observation[]>([]);
  const [command, setCommand] = useState<Command>({ action: 'start', step: 0 });
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');

  useLayoutEffect(() => {
    const modal = dialog.current!;
    if (!modal.open) modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const { action, step, viewport } = command;
    async function load() {
      try {
        const response = await fetch(`/api/trading-library/replay?${query}&action=${action}&step=${step}`, { signal, cache: 'no-store' });
        if (!response.ok) {
          if (signal.aborted) return;
          setMessage(response.status === 409 ? '练习版本已更新，请返回并重新打开练习。'
            : response.status === 404 ? '缺少完整配对或开平仓当日日线，暂时无法回放。'
              : response.status === 403 ? '当前没有读取此配对的权限。' : '');
          setStatus('error');
          return;
        }
        const next: PairReplayFrame = await response.json();
        if (signal.aborted) return;
        if (!matches(next, query, instrument.id, command)) {
          setMessage('回放数据与所选配对或当前步数不一致，请返回练习详情重新打开。');
          setStatus('error');
          return;
        }
        // A trade jump can skip several bars. Undo the action, not a single bar.
        setHistory(prior => action === 'restore' ? prior.slice(0, -1) : action === 'start' ? [] : [...prior, { step, viewport }]);
        // A successful start gets the same default scales as opening the pair.
        // Undo and ordinary steps keep the current chart and its observed viewport.
        if (action === 'start') setChartSession(id => id + 1);
        setFrame(next);
        setStatus('ready');
      } catch {
        if (!signal.aborted) setStatus('error');
      }
    }
    void load();
    return () => controller.abort();
  }, [command, instrument.id, query]);

  function request(next: Command) {
    if (status === 'loading') return;
    setMessage('');
    setStatus('loading');
    // A retry keeps the original observation, as does a restore from history.
    setCommand(status === 'ready' && (next.action === 'bar' || next.action === 'trade')
      ? { ...next, viewport: readViewport(chart.current) }
      : next);
  }

  const last = frame?.candles.at(-1);
  const fills = frame?.executions ?? [];
  const fill = fills.at(-1);
  const cursor = new Date(Math.max(Date.parse(last?.knowledgeAt ?? last?.time ?? '1970-01-01'),
    Date.parse(fill?.executedAt ?? '1970-01-01'))).toISOString();
  const net = frame?.net;
  const previous = history.at(-1);
  const blocked = status !== 'ready';
  const restoredViewport = !blocked && command.action === 'restore' && command.step === frame?.step
    ? command.viewport : undefined;

  return (
    <dialog ref={dialog} className={styles.player} aria-label="模拟配对回放"
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <header>
        <button type="button" onClick={onClose}>返回练习详情</button>
        <h2>{instrument.name} · {instrument.symbol}</h2>
        <span>模拟配对回放 · {practiceLabel} · 内部配对 {pairNumber}</span>
        <strong>{fills.length === 0 ? '入场前' : fills.length === 1 ? '持仓中' : '已平仓'}</strong>
      </header>
      <div className={styles.daily}>
        <b>日线</b>
        {last ? <>
          <span>最新已知 · {last.tradingDates?.[0] ?? last.time.slice(0, 10)}</span>
          <span>开 {formatPrice(last.open)}</span><span>高 {formatPrice(last.high)}</span>
          <span>低 {formatPrice(last.low)}</span><span>收 {formatPrice(last.close)}</span>
        </> : frame && '暂无已知日线'}
      </div>
      <div className={styles.plot}>
        {frame && !last && <p className={styles.empty}>暂无已知日线，点击“下一根 K 线”查看首根行情。</p>}
        {frame && last && <ReplayChart
          key={chartSession}
          avoidMarkerCandleOverlap
          candles={frame.candles} executions={frame.executions} cursor={cursor}
          averageCost={0} drawings={[]} activeTool="cursor" settings={chartSettings(colorScheme)}
          episodeId={target.pairId} timeframe="1D" onReady={onReady}
          revealRequest={{ id: frame.step, time: cursor, timeframeViewport: restoredViewport }}
          selectedDrawingId={null} plannedRiskAmount={undefined} currency={fill?.instrument.currency ?? ''}
          onSelectDrawing={noop} onCommand={noop}
        />}
      </div>
      <div className={styles.ledger} aria-live="polite">
        <b>已揭示成交</b>
        {!fills.length && <span>暂无成交</span>}
        {fills.map(item => <span key={item.id}>
          {item.source.timePrecision === 'date-only' ? item.source.marketCalendarDate :
            new Date(item.executedAt).toLocaleString('sv-SE', { timeZone: displayTimezone })}
          {' · '}<b className={item.side === 'buy' ? styles.buy : styles.sell}>{item.side === 'buy' ? '买入' : '卖出'}</b>
          {' '}{item.quantity} × {item.price} {item.instrument.currency}
        </span>)}
        {fills.length === 2 && <strong>配对净盈亏 {net ? formatMoney(net).fullValue : '—'}</strong>}
      </div>
      <footer>
        {status === 'error' ? <>
          <span role="alert">{message || '配对回放读取失败，请重试或返回练习详情。'}</span>
          <button type="button" onClick={() => request({ ...command })}>重试</button>
        </> : <span role="status">{blocked ? '正在读取回放…' : !frame?.canTrade && !frame?.canBar ? '回放结束' : `第 ${history.length} 步`}</span>}
        {status === 'ready' && frame && frame.missingSessions > 0 &&
          <span>已跳过 {frame.missingSessions} 个缺少日线的交易日</span>}
        <div className={styles.actions}>
          <button type="button" disabled={blocked || !frame?.step} aria-disabled={blocked || !frame?.step}
            onClick={() => request({ action: 'start', step: 0 })}>重置</button>
          <button type="button" disabled={previous === undefined} aria-disabled={blocked || previous === undefined}
            onClick={() => !blocked && previous !== undefined && request({ action: 'restore', ...previous })}>上一步</button>
          <button type="button" disabled={!frame?.canBar} aria-disabled={blocked || !frame?.canBar}
            onClick={() => !blocked && frame?.canBar && request({ action: 'bar', step: frame.step })}>下一根 K 线</button>
          <button type="button" disabled={!frame?.canTrade} aria-disabled={blocked || !frame?.canTrade}
            onClick={() => !blocked && frame?.canTrade && request({ action: 'trade', step: frame.step })}>下一笔成交</button>
        </div>
      </footer>
    </dialog>
  );
}
