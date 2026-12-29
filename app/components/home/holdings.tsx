'use client';
import { useRef } from 'react';
import Decimal from 'decimal.js';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import type { HomeRequest, HomeView } from './display-contract';
import { numericReadout, useFullValueReadout } from './full-value';
import './holding-review.css';
export function money(value: string | null, compact = true, signed = false) {
  if (value === null) return '—';
  const amount = new Decimal(value), rounded = amount.toDecimalPlaces(2);
  if (compact && !amount.isZero() && rounded.isZero()) return numericReadout(value, 'amount').display;
  const unit = compact && amount.abs().gte(1e8) ? '亿' : compact && amount.abs().gte(1e4) ? '万' : '';
  return `${signed && amount.gt(0) ? '+' : ''}${(unit === '亿' ? amount.div(1e8) : unit === '万' ? amount.div(1e4) : amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${unit ? ` ${unit}` : ''}`;
}
// Preserve the usual two-decimal price column unless rounding would hide a position's price.
export function holdingPrice(value: string) {
  const amount = new Decimal(value);
  return !amount.isZero() && amount.toDecimalPlaces(2).isZero()
    ? numericReadout(value, 'price').display : money(value, false);
}
export function tone(value: string | null) { return value === null || new Decimal(value).isZero() ? '' : new Decimal(value).gt(0) ? 'positive' : 'negative'; }
function profit(value: string | null) {
  return money(value, true, true);
}
export function Holdings({ view, query, onQuery, onComposition, onChange, onDetail, onReview, accountLabels, onExport, pending, unavailableReason }: { view: HomeView | null; query: string; onQuery: (value: string) => void; onComposition: (active: boolean) => void; onChange: (patch: Partial<HomeRequest>) => void; onDetail: (id: string, trigger: HTMLElement) => void; accountLabels?: readonly {id: string; name: string}[]; onReview?: (id: string, trigger: HTMLButtonElement) => void; onExport: () => void; pending: boolean; unavailableReason?: string }) {
  const data = view?.holdings;
  const searchInput = useRef<HTMLInputElement>(null);
  const { bind: fullValue, tooltip } = useFullValueReadout(view);
  const summary = (field: 'marketValue' | 'unrealized', missing: string) => {
    const metric = data?.[field];
    const notes = metric?.valuationNotes?.length ? '；' + metric.valuationNotes.join('；') : '';
    return fullValue(metric?.value == null ? missing + notes : numericReadout(metric.value, 'amount', '', notes), field);
  };
  const sort = (key: HomeRequest['sort']) => onChange({ sort: key, direction: view?.request.sort === key && view.request.direction === 'desc' ? 'asc' : 'desc' });
  const sortIcon = (key: HomeRequest['sort']) => view?.request.sort === key
    ? view.request.direction === 'asc' ? <ArrowUp size={16} aria-hidden="true" /> : <ArrowDown size={16} aria-hidden="true" />
    : <ArrowUpDown size={16} aria-hidden="true" />;
  return <section className="hp-holdings" aria-labelledby="holdings-heading">
    <header className="hp-holdings-title"><h2 id="holdings-heading" tabIndex={-1}>当前持仓（最新）</h2><p>持仓市值({view?.stamp.reportCurrency ?? 'CNY'}) <strong {...summary('marketValue', '持仓市值：未知')}>{money(data?.marketValue.value ?? null)}</strong>{data?.marketValue.value != null && !!data.marketValue.valuationNotes?.length && <span className="hp-estimate-label" title={data.marketValue.valuationNotes.join('；')}>含拆股推算</span>}<span>持仓浮动盈亏 <strong className={tone(data?.unrealized.value ?? null)} {...summary('unrealized', '持仓浮动盈亏：未知')}>{profit(data?.unrealized.value ?? null)}</strong>{data?.unrealized.value != null && !!data.unrealized.valuationNotes?.length && <span className="hp-estimate-label" title={data.unrealized.valuationNotes.join('；')}>含拆股推算</span>}</span></p>
      <label className="hp-search"><Search size={16} /><input ref={searchInput} type="search" aria-label="搜索持仓" placeholder="搜索名称 / 代码" value={query} onCompositionStart={() => onComposition(true)} onCompositionEnd={event => { onComposition(false); onQuery(event.currentTarget.value); }} onChange={event => onQuery(event.target.value)} />{query && <button type="button" aria-label="清除搜索" onClick={() => { onQuery(''); searchInput.current?.focus(); }}><X size={16} /></button>}</label>
      <button type="button" className="hp-export" aria-label="导出 CSV" disabled={!data?.total || pending} title={!view&&unavailableReason?'持仓尚未就绪，暂不可导出':!data?.total ? '无可导出的持仓（0）' : '导出完整筛选结果'} onClick={onExport}>导出</button>
    </header>
    <div className="hp-holdings-data"><div className="hp-holdings-table" role="region" aria-label="持仓明细，可横向滚动" tabIndex={0}><table className={onReview ? "hp-holdings-with-review" : undefined}><colgroup>{(onReview ? [20,8,9,11,11,14,16,11] : [25,8,10,11,11,15,14,6]).map((width, i) => <col key={i} style={{ width: onReview ? `var(--hp-col-${i + 1}, ${width}%)` : `${width}%` }} />)}</colgroup><thead><tr><th>标的</th><th>持仓天数</th><th>数量</th><th>成本价(原币)</th><th>最新价(原币)</th><th aria-sort={view?.request.sort === 'marketValue' ? view.request.direction === 'asc' ? 'ascending' : 'descending' : 'none'}><button type="button" disabled={!data?.sortAvailable} title={!data?.sortAvailable ? '金额依据不足，暂不支持市值排序' : undefined} aria-label="按市值排序" onClick={() => sort('marketValue')}>{sortIcon('marketValue')}持仓市值({view?.stamp.reportCurrency ?? 'CNY'})</button></th><th aria-sort={view?.request.sort === 'unrealized' ? view.request.direction === 'asc' ? 'ascending' : 'descending' : 'none'}><button type="button" disabled={!data?.sortAvailable} title={!data?.sortAvailable ? '金额依据不足，暂不支持浮盈排序' : undefined} aria-label="按浮盈排序" onClick={() => sort('unrealized')}>{sortIcon('unrealized')}持仓浮动盈亏({view?.stamp.reportCurrency ?? 'CNY'})</button></th><th>{onReview ? "操作" : "查看"}</th></tr></thead>
    <tbody>{Array.from({ length: 8 }, (_, index) => {
      const row = data?.rows[index];
      const accountLabel = row ? (accountLabels ?? view?.accounts)?.find(account => account.id === row.accountId)?.name ?? row.accountId : '';
      const suffix = row ? ' · ' + row.currency : '';
      const compact = suffix && accountLabel.endsWith(suffix) ? accountLabel.slice(0, -suffix.length) : accountLabel;
      const shortLabel = compact && !accountLabels?.some(other => other.id !== row?.accountId && other.name === compact) ? compact : accountLabel;
      const identity = row ? [row.name, row.code, row.exchange, onReview && accountLabel, row.assetType, ...(row.valuationNotes ?? [])].filter(Boolean).join(' · ') : '';
      return <tr key={row?.id ?? `blank-${index}`} data-testid="holding-slot" className={!row ? 'hp-blank' : undefined}>{row ? <>
        <td><div className="hp-holding-identity" aria-label={identity} title={identity} {...fullValue(identity, `holding-${row.id}-identity`)}><div className="hp-holding-name-line"><span className="hp-holding-name">{row.name}</span>{!!row.valuationNotes?.length && <span className="hp-estimate-label">含拆股推算</span>}</div><small>{row.exchange}:{row.code}{onReview && <> · <bdi>{shortLabel}</bdi></>}</small></div></td><td>{row.holdingDays === null ? '—' : `${row.holdingDays}天`}</td><td {...fullValue(row.quantity === null ? '数量：未知' : numericReadout(row.quantity, 'quantity', '数量：'), `holding-${row.id}-quantity`)}>{row.quantity??'—'}</td><td {...fullValue(row.cost === null ? '成本价：成本未知' : numericReadout(row.cost, 'price', '成本价：', ' ' + row.currency), `holding-${row.id}-cost`)}>{row.cost === null ? '暂无' : <>{holdingPrice(row.cost)} <span className="hp-price-currency">{row.currency}</span></>}</td><td {...fullValue(row.price === null ? '最新价：行情缺失' : numericReadout(row.price, 'price', '最新价：', ' ' + row.currency), `holding-${row.id}-price`)}>{row.price === null ? '待更新' : <>{holdingPrice(row.price)} <span className="hp-price-currency">{row.currency}</span></>}</td><td {...fullValue(row.marketValue.value === null ? '持仓市值：' + (row.marketValue.reasons.join('；') || '未知') : numericReadout(row.marketValue.value, 'amount', '持仓市值：'), `holding-${row.id}-market-value`)}>{money(row.marketValue.value)}</td><td {...fullValue(row.unrealized.value === null ? '持仓浮动盈亏：' + (row.unrealized.reasons.join('；') || '未知') : numericReadout(row.unrealized.value, 'amount', '持仓浮动盈亏：'), `holding-${row.id}-unrealized`)} className={tone(row.unrealized.value)}>{profit(row.unrealized.value)}</td><td><div className="hp-holding-actions"><button type="button" className="hp-eye" data-home-object={row.id} aria-label={`查看${row.name}详情`} onClick={event => onDetail(row.id, event.currentTarget)}><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v18H5zM8 7h8M8 11h8M8 15h5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></button>{onReview && <button type="button" className="hp-review" data-home-review={row.id} aria-label={`打开持仓回合复盘 ${row.name} ${row.exchange}:${row.code} · ${accountLabel}`} disabled={pending} onClick={event => onReview(row.id, event.currentTarget)}>复盘</button>}</div></td>
      </> : <td colSpan={8}>{!view && index === 3 ? unavailableReason?'持仓暂不可用':'持仓加载中…' : '\u00A0'}</td>}</tr>;
    })}</tbody></table></div>{data?.total === 0 && <div className="hp-holdings-empty" role="status">{query ? <span>没有匹配的持仓，清除搜索可恢复</span> : <><span>暂无持仓</span><small>可切换市场或实盘账户，查看其他范围的持仓。</small></>}</div>}</div>
    <footer><span>{data ? `共 ${data.total} 条持仓` : unavailableReason?'持仓尚未就绪':'读取持仓中'}</span>{!!data?.total && <div><button type="button" aria-label="上一页" disabled={data.page <= 1 || pending} onClick={() => onChange({ page: data.page - 1 })}><ChevronLeft size={16} /></button><span>{data.page} / {data.pages}</span><button type="button" aria-label="下一页" disabled={data.page >= data.pages || pending} onClick={() => onChange({ page: data.page + 1 })}><ChevronRight size={16} /></button></div>}</footer>
    {tooltip}
  </section>;
}
