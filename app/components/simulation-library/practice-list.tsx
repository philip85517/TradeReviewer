import { RefreshCw, Search, X } from 'lucide-react';
import Decimal from 'decimal.js';
import { useEffect, useRef, useState } from 'react';
import type { LibraryOptions, PracticeKey, PracticePage, PracticeQuery } from '../../lib/simulation-library/contracts';
import { formatMoney } from '../../lib/simulation-library/format';
import { MetricValue } from './metric-value';
import { InfoPopover } from './info-popover';
import './practice-list.css';

type Props = {
  historyRevision?: number;
  page: PracticePage | null;
  error: string;
  onRefresh: () => void;
  pending?: boolean;
  notice?: string;
  options?: LibraryOptions | null;
  appliedQuery?: PracticeQuery;
  onQueryChange?: (query: PracticeQuery) => void;
  onRetry?: () => void;
  onModeRetry?: () => void;
  modeRetryLabel?: string;
  confirmedImportReadFailure?: boolean;
  onOpen?: (key: PracticeKey, target: HTMLElement) => void;
};
const defaultQuery: PracticeQuery = { from: '', to: '', market: 'all', accountId: 'all', search: '', sort: 'date-asc', pageIndex: 1, pageSize: 6 };
function hasOpenQuantity(value: PracticePage['rows'][number]['openQuantity']) {
  if (value.state !== 'known') return false;
  try { return new Decimal(value.value).gt(0); } catch { return false; }
}
function valuationStatus(row: PracticePage['rows'][number]) {
  if (!hasOpenQuantity(row.openQuantity)) return null;
  if (row.net.state === 'known') return '已估值';
  return row.net.reasonCode === 'missing-end-price' ? '待期末行情' : '估值待补';
}
function scopeCurrency(page: PracticePage | null) {
  if (!page) return '';
  if (page.scopeNet.state === 'known') return page.scopeNet.value.currency;
  return page.scopeNet.reasonCode === 'missing-fx' ? 'CNY' : '';
}

export function PracticeSearch({ query, onQueryChange, onRefresh, pending = false, error = '' }: Pick<Props, 'onQueryChange' | 'onRefresh' | 'pending' | 'error'> & {query: PracticeQuery}) {
  const [draft, setDraft] = useState({ applied: query.search, text: query.search, submitted: query.search as string | null });
  // A response can confirm an earlier Enter while the next word is being typed.
  // Keep this reconciliation out of render so an async response cannot overwrite
  // a newer draft (or make an in-flight request look like an unsubmitted edit).
  useEffect(() => {
    setDraft(current => {
      if (current.applied === query.search) return current;
      const confirmed = current.submitted === query.search;
      return {
        applied: query.search,
        text: confirmed ? current.text : query.search,
        submitted: confirmed ? current.submitted : null,
      };
    });
  }, [query.search]);
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const submit = (search: string) => {
    if (!onQueryChange) return;
    setDraft({ applied: query.search, text: search, submitted: search });
    onQueryChange({ ...query, search, pageIndex: 1 });
  };
  // `null` means the last request did not apply (or the query changed outside
  // this field); the server's applied query is then the only useful baseline.
  const hasUnsubmittedSearch = draft.submitted === null
    ? draft.text !== query.search
    : draft.text !== draft.submitted;
  const awaitingResponse = draft.submitted !== null && draft.text === draft.submitted && draft.submitted !== query.search;
  const submitting = awaitingResponse && pending;
  const failedSubmission = awaitingResponse && !pending && Boolean(error);
  const hasPendingSearch = hasUnsubmittedSearch || failedSubmission;
  const hint = submitting ? '查询中…' : failedSubmission ? '查询失败 · 可重试' : hasPendingSearch ? '待查询 · 回车提交' : '回车查询';
  return (
        <div className="toolbar-actions practice-list-actions">
          <div className="practice-search">
            <Search size={18} aria-hidden="true" />
            <input ref={input} id="practice-control-search" aria-label="搜索" placeholder="搜索练习" title="输入后按 Enter 查询，也可以点击“查询”" value={draft.text} aria-disabled={!onQueryChange || undefined} aria-describedby={!onQueryChange ? 'practice-query-reason' : undefined} readOnly={!onQueryChange} onChange={event => setDraft({ ...draft, text: event.target.value })} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !composing.current) submit(draft.text); }} />
            <button type="button" id="practice-control-clear" aria-label="清除搜索" aria-describedby={!onQueryChange ? 'practice-query-reason' : undefined} aria-disabled={!onQueryChange || undefined} onClick={() => { if (onQueryChange) { input.current?.focus(); submit(''); } }}><X size={16} aria-hidden="true" /></button>
          </div>
          <span className="practice-search-hint" data-pending={hasPendingSearch || submitting || undefined} aria-live="polite">{hint}</span>
          <button type="button" id="practice-control-submit" className="practice-search-submit" aria-label="查询" aria-disabled={!onQueryChange || undefined} onClick={() => submit(draft.text)}>查询</button>
          <button type="button" onClick={onRefresh} id="practice-control-refresh" aria-label="刷新"><RefreshCw size={16} aria-hidden="true" /></button>
        </div>
  );
}

export function PracticeList({ historyRevision, page, error, onRefresh, pending = false, notice = '', options = null, appliedQuery, onQueryChange, onRetry, onModeRetry, modeRetryLabel, confirmedImportReadFailure = false, onOpen }: Props) {
  const query = appliedQuery ?? page?.query ?? defaultQuery;
  const update = (changes: Partial<PracticeQuery>) => onQueryChange?.({ ...query, ...changes });
  const label = (value: string, items: readonly { id: string; label: string }[] | undefined, all: string) => value === 'all' || !value ? all : items?.find(item => item.id === value)?.label ?? value;
  const dates = !query.from && !query.to ? '全部日期' : `${query.from || '—'} 至 ${query.to || '—'}`;
  const pageCount = Math.max(1, page?.pageCount ?? 1);
  const pageIndex = query.pageIndex;
  const firstPage = Math.max(1, Math.min(pageIndex - 1, pageCount - 2));
  const pages = Array.from({ length: Math.min(3, pageCount) }, (_, i) => firstPage + i);
  const confirmedImportError = error.replace(/^新范围未应用：/, '');
  return (
    <div className="card practice-list">
      <div className="practice-list-toolbar" data-import-read-failure={error && confirmedImportReadFailure ? 'true' : undefined}>
        <div className="toolbar">
          <div>
            <h2 id="practice-list-heading" tabIndex={-1}>{page?.totalCount ?? '—'} 次练习</h2>
            <div className="scope-summary">已生效：{dates} · {label(query.market, options?.markets, '全部市场')} · {label(query.accountId, options?.accounts, '全部账户')} · {query.search ? `搜索：${query.search}` : '无搜索条件'}</div>
          </div>
          <PracticeSearch key={historyRevision} query={query} onRefresh={onRefresh} onQueryChange={onQueryChange} pending={pending} error={error} />
        </div>
        <div className="practice-list-total">
          <span>范围总盈亏{scopeCurrency(page) && `（${scopeCurrency(page)}）`}</span>
          {page ? <MetricValue value={page.scopeNet} /> : <span>—</span>}
          <span>当前筛选全部练习，非当前页</span>
          {page?.scopeFx && <span className="practice-list-fx-note">混币折算：CNY · 汇率日期 {page.scopeFx.rateDate} · {page.scopeFx.cacheStatus === 'cached' ? '缓存' : '最新快照'}</span>}
          {page?.scopeNet.state === 'unknown' && page.scopeNet.reasonCode === 'missing-fx' && <span className="practice-list-fx-note practice-list-fx-note--missing">混币折算：汇率待补齐</span>}
        </div>
        <div className="practice-list-feedback">
          {page && (error ? <span>{confirmedImportReadFailure ? '仍显示上次结果' : '上次结果 · 更新未生效'}</span> : pending ? <span>上次结果 · 更新中</span> : null)}
          <div className="practice-list-status" role="status">
            {error ? <>{confirmedImportReadFailure ? `导入已确认，列表读取失败${confirmedImportError ? `：${confirmedImportError}` : ''}` : error} {onRetry && <button type="button" onClick={onRetry}>{confirmedImportReadFailure ? '重试读取' : '重试'}</button>} {onModeRetry && <button type="button" onClick={onModeRetry}>{modeRetryLabel}</button>}</> : pending ? '加载中…' : notice || (!page ? '加载中…' : !page.rows.length ? (query.search ? '没有匹配的练习' : '暂无练习') : '')}
          </div>
        </div>
      </div>
      {!onQueryChange && <span id="practice-query-reason" className="practice-list-reason">当前阶段搜索和分页尚不可用</span>}
      {!onOpen && <span id="practice-open-reason" className="practice-list-reason">当前阶段练习详情尚不可用</span>}
      <div className="table-scroll practice-list-scroll">
        <table>
          <colgroup><col /><col /><col /><col /><col /><col /><col /></colgroup>
          <thead><tr>
            <th><button type="button" id="practice-control-sort" className="practice-sort" aria-disabled={!onQueryChange || undefined} aria-describedby={!onQueryChange ? 'practice-query-reason' : undefined} onClick={() => update({ sort: query.sort === 'date-asc' ? 'date-desc' : 'date-asc', pageIndex: 1 })}>练习日期 {query.sort === 'date-asc' ? '↑' : '↓'}</button></th>
            <th>练习</th><th>标的</th><th>代码</th><th>成交笔数</th>
            <th><InfoPopover label="内部配对说明">内部配对是练习内成交之间的配对，不代表独立练习。</InfoPopover>内部配对</th><th>未平仓数量</th>
          </tr></thead>
          <tbody>{page?.rows.map(row => {
            const status = valuationStatus(row);
            return <tr key={row.key.practiceId}>
            <td>{row.practiceDate}</td>
            <td><div className="practice-identity"><button id={`practice-row-${row.key.practiceId}`} type="button" className="practice-button" aria-describedby={!onOpen ? 'practice-open-reason' : undefined} aria-disabled={!onOpen || undefined} onClick={event => onOpen?.(row.key, event.currentTarget)}>{row.instrument.name} · {row.practiceDate} #{String(row.sequence).padStart(2, '0')}</button><InfoPopover label="查看完整练习身份"><div>{row.instrument.name} · {row.practiceDate} #{String(row.sequence).padStart(2, '0')}</div><div>原币净盈亏：{formatMoney(row.net).fullValue}</div><div>练习收益率：{row.returnRate.state === 'known' ? new Decimal(row.returnRate.value).times(100).toDecimalPlaces(4).toString() + '%' : row.returnRate.reason}</div></InfoPopover></div></td>
            <td><span className="practice-instrument" title={row.instrument.name}>{row.instrument.name}</span></td><td>{row.instrument.symbol}</td><td>{row.executionCount}</td>
            <td>{row.pairCount.state === 'known' ? row.pairCount.value : <>—<InfoPopover label="内部配对数量未知说明">{row.pairCount.reason}</InfoPopover></>}</td>
            <td><span className="practice-open-quantity">{row.openQuantity.state === 'known' ? <span title={row.openQuantity.value}>{row.openQuantity.value}</span> : <>—<InfoPopover label="未平仓数量未知说明">{row.openQuantity.reason}</InfoPopover></>}{status && <span className={`practice-valuation-status practice-valuation-status--${status === '已估值' ? 'valued' : 'pending'}`}>{status}</span>}</span></td>
          </tr>;
          })}</tbody>
        </table>
      </div>
      <footer className="practice-list-footer">
        {page && <><span>共 {page.totalCount} 条</span><nav aria-label="练习分页">
          <button type="button" id="practice-control-prev" disabled={pageIndex <= 1} aria-disabled={!onQueryChange || undefined} aria-describedby={!onQueryChange ? 'practice-query-reason' : undefined} onClick={() => update({ pageIndex: pageIndex - 1 })}>上一页</button>
          {pages.map(number => <button type="button" key={number} id={`practice-control-page-${number}`} aria-current={number === pageIndex ? 'page' : undefined} aria-disabled={!onQueryChange || undefined} aria-describedby={!onQueryChange ? 'practice-query-reason' : undefined} onClick={() => update({ pageIndex: number })}>{number}</button>)}
          <button type="button" id="practice-control-next" disabled={pageIndex >= pageCount} aria-disabled={!onQueryChange || undefined} aria-describedby={!onQueryChange ? 'practice-query-reason' : undefined} onClick={() => update({ pageIndex: pageIndex + 1 })}>下一页</button>
        </nav></>}
      </footer>
    </div>
  );
}
