import { LinkedRoomRail } from '../room-navigation';
import { useRoomShell, type Room } from '../shell/app-shell';
import type { ReactNode } from 'react';
import type { LibraryOptions, PracticeQuery } from '../../lib/simulation-library/contracts';
import { decodePreviewLocation } from '../../lib/simulation-library/preview-url';
import { libraryModeHref } from '../../lib/navigation/library-mode';
import { PracticeDateFilter } from './practice-date-filter';
import { formatMarketLabel } from './identity-labels';

const items = [
  ['首页', <path key="home" d="M3 10 12 3l9 7M5 9v11h14V9M10 20v-6h4v6" />],
  ['交易库', <><rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h6M9 11h6M9 15h6"/></>],
  ['分析', <path key="chart" d="M4 3v17h17M7 16l4-5 3 2 6-7" />],
  ['数据', <><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></>],
  ['策略', <path key="flag" d="M5 21V3m0 2h10l3 4-3 4H5" />],
] as const;
type Props = { children: ReactNode; statistics?: boolean; onView?: (statistics: boolean) => void; search?: ReactNode; importAction?: ReactNode; query?: PracticeQuery; options?: LibraryOptions | null; onQueryChange?: (query: PracticeQuery) => void; isDetail?: boolean; homeHref?: string; onHome?: () => void; onLive?: () => void; dateNow?: () => Date; liveHref?: string };
type DetailIdentity = { market: string; account: { id: string; label: string } };
type PropsWithIdentity = Props & { detailIdentity?: DetailIdentity; detailState?: 'loading' | 'ready' | 'error' };
export function SimulationShell({ children, statistics, onView, search, importAction, query = decodePreviewLocation('').query, options, onQueryChange, isDetail = false, detailIdentity, detailState = 'ready', homeHref = "/home", onHome, onLive, dateNow, liveHref }: PropsWithIdentity) {
  const defaults = options?.defaultScope ?? decodePreviewLocation('').query;
  const editable = !isDetail && Boolean(onQueryChange);
  const update = (changes: Partial<PracticeQuery>) => { if (editable) onQueryChange?.({ ...query, ...changes, pageIndex: 1 }); };
  const loading = isDetail && detailState === 'loading';
  const detailAccount = detailIdentity?.account.id === query.accountId ? detailIdentity.account.label : null;
  const missingMarket = query.market !== 'all' && !options?.markets.some(item => item.id === query.market);
  const missingAccount = query.accountId !== 'all' && !options?.accounts.some(item => item.id === query.accountId);
  const shell = useRoomShell({
    current: 'library',
    hrefForRoom: room => room === 'home' ? homeHref : undefined,
    onSelect: selectRoom,
  });
  function selectRoom(room: Room) {
    if (room === 'library') return;
    if (room === 'home') {
      onHome?.();
      shell.push(homeHref);
      return;
    }
    if (room === 'strategy') {
      shell.push('/strategy');
      return;
    }
    shell.push(`/trades?view=${room}`);
  }
  const selectLive = () => {
    onLive?.();
    shell.push(libraryModeHref('live'));
  };
  return <div className="library-preview">
    <span id="preview-stage-reason" className="sr-only">此功能将在下一阶段接入</span>
    <span id="preview-account-reason" className="sr-only">模拟练习身份，不显示实盘账户；此功能将在下一阶段接入</span>
    {!shell.shared && liveHref ? <LinkedRoomRail current="simulation" homeHref={homeHref} onHome={onHome} /> : !shell.shared ? (
    <aside><strong>TR</strong>{items.map(([label, icon]) => label === "首页" ? <a key={label} href={homeHref} onClick={onHome}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">{icon}</svg><span>{label}</span></a> : <button key={label} type="button" aria-disabled={label === '交易库' ? undefined : true} aria-current={label === '交易库' ? 'page' : undefined} aria-describedby={label === '交易库' ? undefined : 'preview-stage-reason'} onClick={label === '交易库' ? () => selectRoom('library') : undefined}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">{icon}</svg><span>{label}</span></button>)}</aside>
    ) : null}
    <main><header className="preview-shell-header">交易库</header><nav className="preview-shell-nav" aria-label="交易库视图"><div className="mode-group">{liveHref ? <button type="button" onClick={selectLive}>实盘</button> : <button type="button" aria-disabled="true" aria-describedby="preview-stage-reason">实盘</button>}<button type="button" className="active" aria-current="true" onClick={() => selectRoom('library')}>模拟盘</button></div>
        <button type="button" className={!statistics ? "selected" : undefined} aria-current={!statistics ? "page" : undefined} onClick={() => onView?.(false)}>列表</button>
        <button type="button" className={statistics ? "selected" : undefined} aria-current={statistics ? "page" : undefined} aria-disabled={!onView || undefined} aria-describedby={!onView ? "preview-stage-reason" : undefined} onClick={() => onView?.(true)}>统计</button>
      </nav>
      <section className="preview-shell-content"><div className="filters">
        {editable ? <PracticeDateFilter now={dateNow} value={{ from: query.from, to: query.to }} onChange={range => update(range)} /> : <label className="preview-filter-date">练习日期<button type="button" aria-disabled="true" aria-describedby={isDetail ? "preview-detail-filter-reason" : "preview-stage-reason"}>{!query.from && !query.to ? '全部日期' : `${query.from || '—'} 至 ${query.to || '—'}`}</button></label>}
        <label className="preview-filter-market">市场<select id="practice-control-market" value={query.market} disabled={!editable} onChange={event => update({ market: event.target.value })}><option value="all">全部市场</option>{missingMarket && <option value={query.market}>{loading ? '正在读取详情…' : formatMarketLabel(query.market) ?? '未知市场（未提供中文名称）'}</option>}{options?.markets.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <label className="preview-filter-account">账户 / 身份<select id="practice-control-account" value={query.accountId} disabled={!editable} aria-describedby="preview-account-description" onChange={event => update({ accountId: event.target.value })}><option value="all">全部模拟账户</option>{missingAccount && <option value={query.accountId}>{loading ? '正在读取详情…' : detailAccount || '未知账户（未提供中文名称）'}</option>}{options?.accounts.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        {isDetail && <span id="preview-detail-filter-reason" className="sr-only">{statistics ? "返回统计后修改筛选" : "返回列表后修改筛选"}</span>}
        <span id="preview-account-description" className="sr-only">模拟练习身份，不显示实盘账户</span>
        <button id="practice-control-filters" className="preview-filter-clear" type="button" disabled={!editable} onClick={() => update({ from: defaults.from, to: defaults.to, market: defaults.market, accountId: defaults.accountId })}>清除筛选</button>
        {importAction}
        {search}
      </div>
        {!isDetail && options?.excluded && <p className="preview-exclusions" role="status">
          以下历史练习未纳入列表和统计　{[
            options.excluded.account ? `缺少账户 ${options.excluded.account} 条` : '',
            options.excluded.date ? `文件名缺少唯一有效日期 ${options.excluded.date} 条` : '',
          ].filter(Boolean).join('，')}
        </p>}
        {children}</section>
    </main>
  </div>;
}
