import { holdings, money, pct, tone, trades } from './data.js';

const PERIOD = '2026-12';
const PERIOD_LABEL = '2026 年 12 月';

const esc = (value) => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

const n = (value) => Number(value) || 0;
const sum = (items, key) => items.reduce((total, item) => total + n(item[key]), 0);
const monthTrades = () => trades.filter((trade) => String(trade.exit).startsWith(PERIOD));
const signedMoney = (value) => money(value, true);
const toneClass = (value) => {
  const valueTone = tone(value);
  return valueTone === 'up' || valueTone === 'down' ? valueTone : '';
};
const formatDate = (value) => String(value || '').replaceAll('-', '.');
const formatDateShort = (value) => formatDate(value).slice(5);

function sparkline(values, color = 'var(--purple)', fill = true) {
  const points = values.map(n);
  if (points.length < 2) return '';
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const coords = points.map((value, index) => {
    const x = (index / (points.length - 1)) * 100;
    const y = 27 - ((value - min) / range) * 21;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return `<svg class="browse-spark" viewBox="0 0 100 32" role="img" aria-label="趋势图">
    ${fill ? `<polygon points="0,30 ${coords} 100,30" fill="${color}" opacity=".11"></polygon>` : ''}
    <polyline points="${coords}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></polyline>
  </svg>`;
}

function miniBars(values) {
  const max = Math.max(...values.map((value) => Math.abs(value)), 1);
  return `<div class="browse-bars" aria-hidden="true">${values.map((value) => {
    const height = Math.max(8, Math.round((Math.abs(value) / max) * 34));
    return `<i class="${value >= 0 ? 'up' : 'down'}" style="height:${height}px"></i>`;
  }).join('')}</div>`;
}

function monthCalendar(items, ctx) {
  const byDate = new Map();
  items.forEach((trade) => {
    const key = trade.exit;
    const current = byDate.get(key) || { pnl: 0, count: 0, wins: 0 };
    current.pnl += n(trade.pnl);
    current.count += 1;
    current.wins += n(trade.pnl) > 0 ? 1 : 0;
    byDate.set(key, current);
  });
  const firstDay = new Date(`${PERIOD}-01T00:00:00`).getDay();
  const offset = firstDay === 0 ? 6 : firstDay - 1;
  const days = new Date(2026, 12, 0).getDate();
  const cells = [];
  for (let index = 0; index < offset; index += 1) cells.push('<div class="browse-calendar-cell is-empty" aria-hidden="true"></div>');
  for (let day = 1; day <= days; day += 1) {
    const key = `${PERIOD}-${String(day).padStart(2, '0')}`;
    const data = byDate.get(key);
    const cls = data ? (data.pnl >= 0 ? 'is-up' : 'is-down') : 'is-quiet';
    cells.push(`<div class="browse-calendar-cell ${cls}" aria-label="${key}${data ? `，${data.count} 笔，${signedMoney(data.pnl)}` : '，无平仓'}">
      <span>${day}</span>${data ? `<strong>${data.pnl >= 0 ? '+' : '−'}${Math.abs(data.pnl).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}</strong>` : '<small>—</small>'}
    </div>`);
  }
  return `<div class="browse-calendar-head"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
    <div class="browse-calendar-grid">${cells.join('')}</div>
    <div class="browse-calendar-foot"><span><i class="browse-dot is-up"></i>盈利日</span><span><i class="browse-dot is-down"></i>亏损日</span><span class="muted">颜色按当日已实现盈亏</span></div>`;
}

function holdingRow(holding, totalValue) {
  const change = n(holding.pnl);
  return `<div class="browse-holding-row">
    <div class="browse-symbol"><span class="browse-symbol-mark">${esc(String(holding.code || '').slice(-2))}</span><div><strong>${esc(holding.name)}</strong><small>${esc(holding.code)}</small></div></div>
    <div class="browse-holding-meta"><span>${n(holding.qty).toLocaleString('zh-CN')} 股</span><strong>${money(n(holding.value), false)}</strong><b class="${toneClass(change)}">${signedMoney(change)}</b><span class="browse-holding-share"><i style="width:${totalValue ? (n(holding.value) / totalValue * 100).toFixed(2) : 0}%"></i></span></div>
  </div>`;
}

function homeKpi({ icon, label, value, hint, visual, className = '' }) {
  return `<article class="browse-kpi panel ${className}"><div class="browse-kpi-label">${icon}<span>${label}</span></div><strong class="browse-kpi-value">${value}</strong><div class="browse-kpi-hint">${hint}</div>${visual}</article>`;
}

function home(root, ctx) {
  const closed = monthTrades();
  const monthPnl = sum(closed, 'pnl');
  const wins = closed.filter((trade) => n(trade.pnl) > 0).length;
  const floating = sum(holdings, 'pnl');
  const netPnl = monthPnl + floating;
  const marketValue = sum(holdings, 'value');
  const daily = Array.from(new Map(closed.map((trade) => [trade.exit, 0])).keys()).map((date) => closed.filter((trade) => trade.exit === date).reduce((total, trade) => total + n(trade.pnl), 0));
  const cumulative = daily.reduce((values, value) => values.concat((values.at(-1) || 0) + value), []);
  const recent = [...closed].reverse().slice(0, 4);

  root.innerHTML = `<div class="browse-page browse-home">
    <section class="browse-kpis" aria-label="12 月关键指标">
      ${homeKpi({ icon: ctx.icon('trending-up', 17), label: '期间净盈亏', value: `<span class="${toneClass(netPnl)}">${signedMoney(netPnl)}</span>`, hint: '12 月 · 已实现及浮盈变动', visual: `<div class="browse-net-mix" aria-label="期间净盈亏构成"><i style="width:${Math.max(0, Math.min(100, monthPnl / netPnl * 100))}%"></i><i style="width:${Math.max(0, Math.min(100, floating / netPnl * 100))}%"></i></div>` })}
      ${homeKpi({ icon: ctx.icon('chart-column', 17), label: '期间已实现', value: `<span class="${toneClass(monthPnl)}">${signedMoney(monthPnl)}</span>`, hint: `${closed.length} 笔已平仓 · 已扣除费用`, visual: miniBars(daily.length ? daily.slice(-12) : [0, 0, 0]) })}
      ${homeKpi({ icon: ctx.icon('rows-2', 17), label: '期间浮盈变动', value: `<span class="${toneClass(floating)}">${signedMoney(floating)}</span>`, hint: `${holdings.length} 只持仓 · 最新报价`, visual: miniBars(holdings.map((holding) => n(holding.pnl))) })}
      ${homeKpi({ icon: ctx.icon('chart-candlestick', 17), label: '当前持仓市值', value: money(marketValue, false), hint: `${holdings.length} 只持仓 · 不计入已实现`, visual: `<div class="browse-value-mix" aria-label="持仓市值构成">${holdings.map((holding) => `<i style="width:${(n(holding.value) / marketValue * 100).toFixed(2)}%"></i>`).join('')}</div>` })}
    </section>
    <section class="browse-home-grid">
      <article class="browse-card panel browse-calendar-card"><div class="browse-card-head"><div><h3>盈亏日历</h3><p>平仓日 · ${PERIOD_LABEL}</p></div><span class="browse-card-total ${toneClass(monthPnl)}">${signedMoney(monthPnl)}</span></div>${monthCalendar(closed, ctx)}</article>
      <article class="browse-card panel browse-holdings-card"><div class="browse-card-head"><div><h3>当前持仓</h3><p>浮动盈亏不计入已实现收益</p></div><button class="browse-icon-button" data-action="open-library" aria-label="打开交易库">${ctx.icon('arrow-right', 17)}</button></div><div class="browse-holdings">${holdings.length ? holdings.map((holding) => holdingRow(holding, marketValue)).join('') : '<div class="browse-empty">暂无当前持仓</div>'}</div><div class="browse-holdings-foot"><span>持仓市值</span><strong>${money(sum(holdings, 'value'), false)}</strong></div></article>
    </section>
    <section class="browse-home-grid browse-home-grid-bottom">
      <article class="browse-card panel browse-recent-card"><div class="browse-card-head"><div><h3>最近完成</h3><p>按平仓日倒序 · 共 ${closed.length} 笔</p></div><button class="browse-text-link" data-action="open-library">进入交易库 ${ctx.icon('arrow-right', 14)}</button></div><div class="browse-recent-list">${recent.length ? recent.map((trade) => `<button class="browse-recent-row" data-review="${esc(trade.id)}"><span class="browse-symbol-mark">${esc(String(trade.code || '').slice(-2))}</span><span class="browse-recent-name"><strong>${esc(trade.name)}</strong><small>${esc(trade.code)} · ${formatDateShort(trade.exit)}</small></span><span class="browse-recent-pnl ${toneClass(trade.pnl)}">${signedMoney(trade.pnl)}<small>${pct(n(trade.ret))}</small></span>${ctx.icon('chevron-right', 16)}</button>`).join('') : '<div class="browse-empty">本月还没有完成的交易</div>'}</div></article>
      <article class="browse-card panel browse-trend-card"><div class="browse-card-head"><div><h3>累计已实现</h3><p>每日平仓盈亏累积</p></div><span class="browse-card-note">${daily.length} 个交易日</span></div><div class="browse-trend-figure">${sparkline(cumulative.length ? cumulative : [0, 0], 'var(--purple)')}<div class="browse-trend-axis"><span>月初</span><span>累计 ${signedMoney(monthPnl)}</span><span>月末</span></div></div><div class="browse-trend-note"><span class="browse-dot is-up"></span>盈利 ${daily.filter((value) => value > 0).length} 日 <span class="browse-dot is-down"></span>亏损 ${daily.filter((value) => value < 0).length} 日</div></article>
    </section>
  </div>`;

  root.querySelectorAll('[data-action="open-library"]').forEach((button) => button.addEventListener('click', () => ctx.go('library')));
  root.querySelectorAll('[data-review]').forEach((button) => button.addEventListener('click', () => ctx.go('review', button.dataset.review)));
}

function queryState() {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') || '',
    status: ['all', 'win', 'loss'].includes(params.get('status')) ? params.get('status') : 'all',
    scope: params.get('scope') === 'all' ? 'all' : 'recent',
  };
}

function syncQuery(state) {
  const url = new URL(window.location.href);
  url.searchParams.set('page', 'library');
  ['q', 'status', 'scope'].forEach((key) => {
    const value = state[key];
    if (!value || (key === 'status' && value === 'all') || (key === 'scope' && value === 'recent')) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  });
  window.history.replaceState({}, '', url);
}

function libraryRows(items, ctx) {
  if (!items.length) return `<div class="browse-library-empty"><div class="browse-empty-icon">${ctx.icon('scan-line', 21)}</div><h3>没有找到匹配的交易</h3><p>尝试更换股票代码、名称或筛选条件。</p><button class="browse-secondary" data-action="clear-library">清除筛选</button></div>`;
  return `<div class="browse-table-scroll"><table class="browse-table"><thead><tr><th>标的</th><th>平仓日期</th><th>持有</th><th>买入价</th><th>卖出价</th><th>净盈亏</th><th>收益率</th><th></th></tr></thead><tbody>${items.map((trade) => `<tr><td><div class="browse-symbol"><span class="browse-symbol-mark">${esc(String(trade.code || '').slice(-2))}</span><div><strong>${esc(trade.name)}</strong><small>${esc(trade.code)} · ${esc(trade.strategy)}</small></div></div></td><td>${formatDate(trade.exit)}</td><td>${n(trade.days)} 天</td><td>${n(trade.buy).toFixed(2)}</td><td>${n(trade.sell).toFixed(2)}</td><td class="${toneClass(trade.pnl)}"><strong>${signedMoney(trade.pnl)}</strong><small>${n(trade.fees) ? `含费用 ${money(n(trade.fees), false)}` : '已扣费用'}</small></td><td class="${toneClass(trade.ret)}"><strong>${pct(n(trade.ret))}</strong></td><td><button class="browse-row-action" data-review="${esc(trade.id)}">查看复盘 ${ctx.icon('arrow-right', 14)}</button></td></tr>`).join('')}</tbody></table></div>`;
}

function library(root, ctx) {
  const state = queryState();
  const renderRows = () => {
    const needle = state.q.trim().toLowerCase();
    let items = [...trades].reverse();
    if (state.scope === 'recent') items = items.slice(0, 24);
    if (needle) items = items.filter((trade) => [trade.name, trade.code, trade.strategy].some((value) => String(value || '').toLowerCase().includes(needle)));
    if (state.status === 'win') items = items.filter((trade) => n(trade.pnl) > 0);
    if (state.status === 'loss') items = items.filter((trade) => n(trade.pnl) < 0);
    return items;
  };
  const drawRows = () => {
    const rows = renderRows();
    root.querySelectorAll('[data-scope]').forEach(tab => {
      const active = tab.dataset.scope === state.scope;
      tab.classList.toggle('is-active',active);
      tab.setAttribute('aria-pressed',String(active));
    });
    const table = root.querySelector('[data-library-results]');
    const count = root.querySelector('[data-library-count]');
    if (table) table.innerHTML = libraryRows(rows, ctx);
    if (count) count.textContent = `${rows.length} 笔交易`;
    root.querySelectorAll('[data-review]').forEach((button) => button.addEventListener('click', () => ctx.go('review', button.dataset.review)));
    const clearButton = root.querySelector('[data-action="clear-library"]');
    if (clearButton) clearButton.addEventListener('click', () => {
      state.q = '';
      state.status = 'all';
      state.scope = 'recent';
      syncQuery(state);
      root.querySelector('[data-library-search]').value = '';
      root.querySelector('[data-library-status]').value = 'all';
      drawRows();
    });
  };

  root.innerHTML = `<div class="browse-page browse-library"><section class="browse-card panel browse-library-card"><div class="browse-library-toolbar"><div class="browse-scope-tabs"><button class="browse-scope-tab ${state.scope === 'recent' ? 'is-active' : ''}" data-scope="recent">最近 24 笔</button><button class="browse-scope-tab ${state.scope === 'all' ? 'is-active' : ''}" data-scope="all">全部已平仓</button></div><div class="browse-library-tools"><label class="browse-search">${ctx.icon('target', 16)}<input data-library-search type="search" autocomplete="off" placeholder="搜索名称、代码或策略" aria-label="搜索交易" /></label><select class="browse-filter" data-library-status aria-label="按盈亏筛选"><option value="all">全部结果</option><option value="win">盈利</option><option value="loss">亏损</option></select></div></div><div class="browse-library-summary"><span data-library-count></span><span><span class="scroll-hint">横向滚动到右侧，</span>点击“查看复盘”</span></div><div data-library-results></div></section></div>`;
  root.querySelector('[data-library-search]').value = state.q;
  root.querySelector('[data-library-status]').value = state.status;
  drawRows();
  root.querySelector('[data-library-search]').addEventListener('input', (event) => { state.q = event.target.value; syncQuery(state); drawRows(); });
  root.querySelector('[data-library-status]').addEventListener('change', (event) => { state.status = event.target.value; syncQuery(state); drawRows(); });
  root.querySelectorAll('[data-scope]').forEach((tab) => tab.addEventListener('click', () => { state.scope = tab.dataset.scope; syncQuery(state); drawRows(); }));
}

export { home, library };
