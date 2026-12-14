import { forwardRef } from 'react';

type Section = 'experiments' | 'library';

/** Geometry only: saved filters and list contents are unknown until the catalog is read. */
function DirectorySkeleton({ section, hidden = false }: { section: Section; hidden?: boolean }) {
  const library = section === 'library';
  return <main className="catalog-directory-skeleton" aria-hidden={hidden || undefined}>
    <div className="catalog-library-heading"><h1>{library ? '策略库' : '我的实验'}</h1><p>{library ? '管理完整策略与可复用的策略包' : '继续研究，或从一个新的历史起点开始'}</p></div>
    <div className="catalog-library-actions"><span className="catalog-skeleton-block catalog-skeleton-action" aria-hidden="true"/></div>
    {library && <div className="catalog-tabs catalog-skeleton-tabs"><span>完整策略</span><span>标的筛选</span><span>买入信号</span><span>止盈止损</span></div>}
    {library ? <>
      <div className="catalog-library-search catalog-tools catalog-skeleton-library-tools">
        <div className="catalog-skeleton-library-search"><div className="catalog-skeleton-label">搜索策略、说明、标签或标识</div><span className="catalog-skeleton-block catalog-skeleton-search"/></div>
        <span className="catalog-skeleton-block catalog-skeleton-lifecycle"/><span className="catalog-skeleton-block catalog-skeleton-source"/><span className="catalog-skeleton-block catalog-skeleton-tag"/><span className="catalog-skeleton-block catalog-skeleton-publish"/><span className="catalog-skeleton-block catalog-skeleton-version"/>
      </div>
      <div className="catalog-library-columns"><section className="catalog-strategy-list"><div className="catalog-section-title"><span className="catalog-skeleton-block catalog-skeleton-heading"/></div><div className="catalog-strategy-head"/></section></div>
    </> : <div className="catalog-experiments-list">
      <div className="catalog-skeleton-label">搜索实验</div>
      <div className="catalog-skeleton-toolbar"><span className="catalog-skeleton-block catalog-skeleton-search"/><span className="catalog-skeleton-block catalog-skeleton-filter"/><span className="catalog-skeleton-block catalog-skeleton-sort"/></div>
      <div className="catalog-section-title"><h2>实验列表</h2></div><div className="experiment-row experiment-head"><span>名称</span><span>状态</span><span>起点与期限</span><span>策略版本</span><span>下一步</span></div>
    </div>}
    <p className="catalog-skeleton-message" aria-hidden="true">正在读取…</p>
  </main>;
}

function RunSkeleton({ result }: { result: boolean }) {
  const bars = <div className="sw-loading-bars"><i/><i/><i/></div>;
  const cards = <div className={result ? 'sw-result-cards' : 'sw-cards'}>{Array.from({ length: 4 }, (_, i) => <div className="sw-loading-card" key={i}>{bars}</div>)}</div>;
  return <div className={`sw-content sw-run-loading${result ? ' sw-results' : ''}`} aria-hidden="true">
    {result ? <><header className="sw-result-identity"><div><h1>阶段结果</h1><div className="sw-result-mode-reserve"><p><span className="sw-loading-name-bar"/></p></div></div><div className="sw-loading-result-date">{bars}</div></header><div className="sw-experiment-identity sw-loading-identity">{bars}</div>{cards}<div className="sw-result-status sw-loading-status"><span>正在读取实验…</span></div><div className="sw-result-columns"><div className="sw-result-panel sw-loading-main">{bars}<div className="sw-loading-plot"/></div><aside className="sw-result-panel sw-loading-aside">{bars}</aside></div></> : <><div className="sw-heading sw-observe-heading"><div><h1>回测工作台</h1><p><span className="sw-loading-name-bar"/></p></div><div className="sw-observe-heading-measure"><h1>阶段结果</h1><div className="sw-result-mode-reserve"><p><span className="sw-loading-name-bar"/></p></div></div></div><div className="sw-combos sw-loading-combos"><div className="sw-combo-controls"><div className="sw-loading-combo">{bars}</div><div className="sw-loading-combo sw-loading-combo-small">{bars}</div></div></div>{cards}<div className="sw-status sw-loading-status sw-loading-observe-status"><span className="sw-loading-status-copy">正在读取实验…</span><div className="sw-loading-status-measure"><strong>运行已暂停</strong><label>正在查看<select disabled defaultValue="0000-00-00"><option>0000-00-00</option></select></label><span>行情已展开至 0000-00-00 · 组合执行至 0000-00-00</span></div><button className="sw-loading-status-measure" disabled tabIndex={-1}>返回最新日期</button></div><div className="sw-stage"><section className="sw-panel sw-main sw-loading-main">{bars}<div className="sw-loading-plot"/></section><aside className="sw-panel sw-inspect sw-loading-aside">{bars}</aside></div></>}
  </div>;
}

export const CatalogLoading = forwardRef<HTMLElement, { section?: Section; initial?: boolean }>(function CatalogLoading({ section, initial }, ref) {
  return <div aria-busy="true">
    <div className="catalog catalog-loading-wrap">
      {initial ? <><div className="catalog-initial-experiments"><DirectorySkeleton section="experiments" hidden/></div><div className="catalog-initial-library"><DirectorySkeleton section="library" hidden/></div></> : <div ref={ref as React.Ref<HTMLDivElement>}><DirectorySkeleton section={section ?? 'experiments'}/></div>}
    </div>
    {initial && <div className="catalog-initial-run"><div className="catalog-initial-observe"><RunSkeleton result={false}/></div><div className="catalog-initial-result"><RunSkeleton result/></div></div>}
    <span className="catalog-loading-status" role="status">{initial ? '正在读取…' : section === 'library' ? '正在读取策略库…' : '正在读取实验…'}</span>
  </div>;
});
