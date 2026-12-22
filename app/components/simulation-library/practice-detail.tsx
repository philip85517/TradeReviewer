'use client';
import { formatMarketLabel } from './identity-labels';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Decimal from 'decimal.js';
import type { Fact, Money, PairPage, PracticeDetail } from '../../lib/simulation-library/contracts';
import { formatMoney } from '../../lib/simulation-library/format';
import { InfoPopover } from './info-popover';
import { MetricValue } from './metric-value';
import { PracticeCapitalEditor } from './practice-capital-editor';
import { PracticeDateEditor } from './practice-date-editor';
import './practice-detail.css';

type Props = { onReplay?: (pair: PairPage['rows'][number], number: number) => void; fromStatistics?: boolean; detail: PracticeDetail | null; pairs: PairPage | null; status: 'loading' | 'ready' | 'error'; error: string; onBack: () => void; onPairPage: (pageIndex: number) => void; onRetry: () => void; pairPending?: boolean; pairError?: string; onPairRetry?: () => void; retryable?: boolean };
function NeutralMoney({ value, inlineReason = true }: { value: Money; inlineReason?: boolean }) {
  const formatted = formatMoney(value);
  return <span className="practice-detail__value"><span className="practice-detail__value-text">{formatted.display.replace(/^\+/, '')}</span><InfoPopover label={value.state === 'unknown' ? '查看未知原因' : '查看完整数值'}>{formatted.fullValue.replace(/^\+/, '')}</InfoPopover>{inlineReason && value.state === 'unknown' && <span className="practice-detail__reason">{value.reason}</span>}</span>;
}
function KnownValue({ value, pairQuantity = false }: { value: string; pairQuantity?: boolean }) {
  const long = value.length > 10;
  if (pairQuantity && !long) return value;
  return <span className="practice-detail__value">
    <span className="practice-detail__value-text" title={value}>{value}</span>
    {long && <InfoPopover label={pairQuantity ? '查看完整配对数量' : '查看完整数值'}>{value}</InfoPopover>}
  </span>;
}
function FactValue({ value, inlineReason = true }: { value: Fact<string>; inlineReason?: boolean }) {
  return value.state === 'known' ? <KnownValue value={value.value} /> : <span>—<InfoPopover label="查看未知原因">{value.reason}</InfoPopover>{inlineReason && <span className="practice-detail__reason">{value.reason}</span>}</span>;
}
function EndValuationValue({ value }: { value: PracticeDetail['endValuation'] }) {
  if (value.state === 'known') return <span className="practice-detail__end-valuation"><span>期末价格 {value.value.price} {value.value.currency}</span><span className="practice-detail__reason">估值日期 {value.value.barEnd}</span></span>;
  if (value.reasonCode !== 'missing-end-price') return <span className="practice-detail__reason">{value.reason}</span>;
  return <span className="practice-detail__valuation-missing"><strong>待期末行情</strong><InfoPopover label="查看期末行情缺失原因">{value.reason}</InfoPopover><span className="practice-detail__reason">{value.reason}</span></span>;
}
function DisabledAction({ label, reason }: { label: string; reason: string }) {
  const id = useId();
  return <><button type="button" aria-disabled="true" aria-describedby={id}>{label}</button><span id={id} className="practice-detail__reason">{reason}</span></>;
}
function DisplayTime({ value, timezone, dateOnly }: { value: string; timezone: string; dateOnly?: true }) {
  let display = value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(value);
    try {
      display = new Intl.DateTimeFormat('sv-SE', {
        timeZone: timezone, dateStyle: 'short', timeStyle: dateOnly ? undefined : 'short',
      }).format(parsed);
    } catch {
      if (dateOnly) return <span>—</span>;
      // Preserve an unformatted timestamp if its value or timezone is invalid.
    }
  }
  const dateTime = dateOnly ? display : value;
  return <time dateTime={dateTime} title={`${dateTime} · ${timezone}`}>{display}</time>;
}
const sameKey = (a: PairPage['key'], b: PairPage['key']) => a.practiceId === b.practiceId && a.revisionId === b.revisionId && a.practiceVersion === b.practiceVersion;
export function PracticeDetailView({ onReplay, fromStatistics, detail, pairs, status, error, onBack, onPairPage, onRetry, pairPending = false, pairError = '', onPairRetry, retryable = true }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const restoreEdit = useRef<{ field: string; practice: string; top: number } | null>(null);
  const [saved, setSaved] = useState('');
  const onSaved = (field: string) => {
    if (!detail) return;
    restoreEdit.current = { field, practice: detail.practice.key.practiceId,
      top: root.current?.closest('.library-preview')?.scrollTop ?? 0 };
    onRetry();
  };
  useLayoutEffect(() => {
    const target = restoreEdit.current;
    if (!target || status !== 'ready' || !detail) return;
    restoreEdit.current = null;
    if (target.practice !== detail.practice.key.practiceId) return;
    const container = root.current?.closest('.library-preview');
    if (container) container.scrollTop = target.top;
    root.current?.querySelector<HTMLButtonElement>('#edit-practice-' + target.field)?.focus();
    setSaved(target.field === 'date' ? '练习日期已保存' : '练习本金已保存');
  }, [detail, status]);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(''), 3500);
    return () => clearTimeout(timer);
  }, [saved]);
  const visible = status === 'ready' ? detail : null;
  const page = visible && pairs && sameKey(visible.practice.key, pairs.key) && visible.snapshotVersion === pairs.snapshotVersion ? pairs : null;
  const [retryIdentity, setRetryIdentity] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const pairStatusRef = useRef<HTMLDivElement>(null);
  const operation = useRef<{ identity: string; trigger: HTMLButtonElement; owned: boolean; pending: boolean; retry: boolean; pairs: PairPage | null; error: string } | null>(null);
  const identity = page ? JSON.stringify([page.key.practiceId, page.key.revisionId, page.key.practiceVersion, page.snapshotVersion]) : null;
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const current = operation.current;
      if (current && event.target !== current.trigger) current.owned = false;
    };
    const onPointer = (event: PointerEvent) => {
      const current = operation.current;
      if (current && event.target !== current.trigger) current.owned = false;
    };
    const onWindowBlur = () => { if (operation.current) operation.current.owned = false; };
    const onVisibility = () => { if (document.visibilityState !== 'visible') onWindowBlur(); };
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onPointer);
    return () => { window.removeEventListener('blur', onWindowBlur); document.removeEventListener('visibilitychange', onVisibility); document.removeEventListener('focusin', onFocus); document.removeEventListener('pointerdown', onPointer); };
  }, []);
  useLayoutEffect(() => {
    const current = operation.current;
    if (!current) return;
    if (!identity || identity !== current.identity) { operation.current = null; if (current.retry) setRetryIdentity(null); return; }
    if (pairPending) { current.pending = true; return; }
    if (!current.pending && pairs === current.pairs && pairError === current.error) return;
    operation.current = null;
    if (current.retry) setRetryIdentity(null);
    if (!current.owned) return;
    if (pairError) {
      if (current.retry) pairStatusRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
      return;
    }
    const trigger = current.trigger;
    const target = !current.retry && trigger.isConnected && !trigger.disabled ? trigger : navRef.current?.querySelector<HTMLButtonElement>('button[aria-current="page"]');
    target?.focus({ preventScroll: true });
  }, [identity, pairPending, pairs, pairError]);
  const begin = (trigger: HTMLButtonElement, retry: boolean, action: () => void) => {
    if (pairPending || operation.current || !identity) return;
    operation.current = { identity, trigger, owned: document.activeElement === trigger, pending: false, retry, pairs, error: pairError };
    flushSync(() => { if (retry) setRetryIdentity(identity); action(); });
    if (operation.current && !operation.current.pending) { operation.current = null; if (retry) setRetryIdentity(null); }
  };
  const pageNumbers = page && page.pageCount > 7
    ? [1, ...Array.from({ length: 3 }, (_, i) => Math.max(2, Math.min(page.pageIndex - 1, page.pageCount - 3)) + i), page.pageCount]
    : Array.from({ length: page?.pageCount ?? 0 }, (_, i) => i + 1);
  const date = (value: string, timezone: string) => { const d = new Date(value); return Number.isNaN(d.valueOf()) ? value : new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(d); };
  return <div ref={root} className="practice-detail">
    {saved && <div role="status" className="practice-import-feedback">{saved}</div>}
    <div className="practice-detail__header"><button type="button" onClick={onBack}>{fromStatistics ? '返回模拟统计' : '返回模拟练习列表'}</button>{visible && <div><h1>{visible.practice.instrument.name} · {visible.practice.practiceDate} #{String(visible.practice.sequence).padStart(2, '0')}</h1><div className="practice-detail__identity" key={JSON.stringify([visible.practice.key.practiceId, visible.practice.key.revisionId, visible.practice.key.practiceVersion, visible.snapshotVersion])}><span>{formatMarketLabel(visible.practice.instrument.market) ?? '未知市场'} · {visible.practice.instrument.symbol}</span><InfoPopover label="查看练习身份与版本"><div className="practice-detail__identity-values"><div>练习ID：{visible.practice.key.practiceId}</div><div>修订ID：{visible.practice.key.revisionId}</div><div>练习版本：{visible.practice.key.practiceVersion}</div><div>读取快照：{visible.snapshotVersion}</div><div>市场编码：{visible.practice.instrument.market}</div><div>标的编码：{visible.practice.instrument.id}</div><div>账户编码：{visible.practice.account.id}</div></div></InfoPopover></div></div>}</div>
    <div role="status" aria-live="polite">{status === 'loading' ? '正在读取练习详情…' : status === 'error' ? <>{error || '读取详情失败'} {retryable && <button type="button" onClick={onRetry}>重试</button>}</> : ''}</div>
    {visible && <>
      <div className="practice-detail__panel"><div className="practice-detail__heading"><h2>内部配对</h2><span>{page ? page.completeness.state === 'unknown' ? <>— <InfoPopover label="查看配对数未知原因">{page.completeness.reason}</InfoPopover></> : `${page.totalCount} 个内部配对` : '—'}</span></div>
        <div ref={pairStatusRef} className="practice-detail__pair-status" data-testid="pair-status" role="status" aria-live="polite"><span>{pairPending ? '正在读取内部配对…' : pairError}</span>{((pairError && onPairRetry && !pairPending) || (pairPending && retryIdentity === identity && identity)) && <button type="button" aria-disabled={pairPending || undefined} onClick={event => { if (onPairRetry) begin(event.currentTarget, true, onPairRetry); }}>重试配对</button>}</div>
        <div className="practice-detail__table-wrap"><table aria-label="内部配对"><thead><tr><th>内部配对</th><th>开仓 → 平仓</th><th>配对数量</th><th>净盈亏</th><th>操作</th></tr></thead><tbody>{page?.rows.length ? page.rows.slice(0, 6).filter(row => sameKey(row.key, page.key)).map((row, index) => <tr key={row.pairId}><td>内部配对 {(page.pageIndex - 1) * 6 + index + 1}</td><td><DisplayTime value={row.openedAt} dateOnly={row.openedAtDateOnly} timezone={visible.practice.displayTimezone} /> → <DisplayTime value={row.closedAt} dateOnly={row.closedAtDateOnly} timezone={visible.practice.displayTimezone} /></td><td><KnownValue value={row.quantity} pairQuantity /></td><td><span className="practice-detail__net"><MetricValue value={row.net} />{row.net.state === 'known' && <span className="practice-detail__currency">{row.net.value.currency}</span>}</span></td><td>{onReplay && page.completeness.state === 'known' && ['complete', 'partial'].includes(page.completeness.value)
          ? <button type="button" data-replay-pair={row.pairId} disabled={pairPending || !!pairError}
              onClick={() => onReplay(row, (page.pageIndex - 1) * 6 + index + 1)}>进入回放</button>
          : <DisabledAction label="进入回放" reason={onReplay ? '配对不完整' : '回放暂未接入'} />}</td></tr>) : <tr><td colSpan={5}>{page?.completeness.state === 'unknown' ? page.completeness.reason : page ? '无内部配对' : '配对数据不可用'}</td></tr>}</tbody></table></div>
        {page && page.pageCount > 1 && <nav ref={navRef} aria-label="内部配对分页"><button type="button" disabled={page.pageIndex <= 1} aria-disabled={pairPending || undefined} onClick={event => begin(event.currentTarget, false, () => onPairPage(page.pageIndex - 1))}>上一页</button>{pageNumbers.map((number, i) => <span key={number}>{i > 0 && number - pageNumbers[i - 1] > 1 && <span aria-hidden="true">…</span>}<button type="button" aria-current={page.pageIndex === number ? 'page' : undefined} aria-disabled={pairPending || undefined} onClick={event => begin(event.currentTarget, false, () => onPairPage(number))}>{number}</button></span>)}<button type="button" disabled={page.pageIndex >= page.pageCount} aria-disabled={pairPending || undefined} onClick={event => begin(event.currentTarget, false, () => onPairPage(page.pageIndex + 1))}>下一页</button></nav>}
      </div>
      <div className="practice-detail__metrics"><div><span>闭合净盈亏</span><strong><MetricValue value={visible.financial.closedNet} /></strong></div><div><span>已平仓费用<InfoPopover belowMetric label="已平仓费用说明">已计入净盈亏，不再重复扣除。</InfoPopover></span><strong><NeutralMoney value={visible.financial.closedFees} inlineReason={false} /></strong></div><div><span>未平仓数量</span><strong><FactValue value={visible.practice.openQuantity} inlineReason={false} /></strong></div><div><span>留存开仓费用<InfoPopover belowMetric label="留存开仓费用说明">残余持仓保留的开仓费用。</InfoPopover></span><strong><NeutralMoney value={visible.financial.retainedOpenFees} inlineReason={false} /></strong></div></div>
      <div className="practice-detail__panel"><h2>整份练习财务</h2><dl className="practice-detail__grid">{([['已实现毛额', visible.financial.realizedGross], ['未实现毛额', visible.financial.unrealizedGross], ['总费用', visible.financial.totalFees], ['整份净盈亏', visible.financial.practiceNet], ['资本', visible.capital.value]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{label === '整份净盈亏' || label === '未实现毛额' ? <><MetricValue value={value} />{value.state === 'unknown' && <span className="practice-detail__reason">{value.reason}</span>}</> : <NeutralMoney value={value} />}</dd></div>)}<div><dt>收益率</dt><dd><FactValue value={visible.financial.returnRate.state === 'known' ? { state: 'known', value: `${new Decimal(visible.financial.returnRate.value).times(100).toDecimalPlaces(4).toString()}%` } : visible.financial.returnRate} /></dd></div><div><dt>资本来源 / 版本</dt><dd>{visible.capital.origin === 'custom' ? '本次单设' : '币种默认'} / {visible.capital.version}</dd></div><div><dt>结束估值</dt><dd><EndValuationValue value={visible.endValuation} /></dd></div></dl></div>
      <div className="practice-detail__panel"><h2>日期与来源</h2><dl className="practice-detail__grid"><div><dt>练习日期</dt><dd>{visible.practice.practiceDate} · {visible.practice.practiceDateSource}</dd></div><div><dt>成交历史日期</dt><dd><DisplayTime value={visible.practice.historicalFrom} dateOnly={visible.practice.historicalFromDateOnly} timezone={visible.practice.displayTimezone} /> 至 <DisplayTime value={visible.practice.historicalTo} dateOnly={visible.practice.historicalToDateOnly} timezone={visible.practice.displayTimezone} /></dd></div><div><dt>导入时间</dt><dd>{date(visible.practice.importedAt, visible.practice.displayTimezone)} · {visible.practice.displayTimezone}</dd></div><div><dt>来源文件</dt><dd>{visible.source.name}</dd></div><div><dt>格式</dt><dd>{visible.source.format}</dd></div><div><dt>标的 / 账户 / 序号</dt><dd>{formatMarketLabel(visible.practice.instrument.market) ?? '未知市场'} · {visible.practice.instrument.symbol} · {visible.practice.account.label} · #{String(visible.practice.sequence).padStart(2, '0')}</dd></div></dl><div className="practice-detail__actions">{visible.actions.map(action => action.id === 'edit-date' && action.available
        ? <PracticeDateEditor key={visible.snapshotVersion + visible.practice.key.practiceId + '-date'} detail={visible} onSaved={() => onSaved('date')} />
        : action.id === 'save-capital' && action.available
          ? <PracticeCapitalEditor key={visible.snapshotVersion + visible.practice.key.practiceId} detail={visible} onSaved={() => onSaved('capital')} />
          : <DisabledAction key={action.id} label={action.label} reason={action.reason || '当前阶段暂不可用'} />)}</div></div>
    </>}
  </div>;
}
