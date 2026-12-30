import { home as original } from './browse.js';
import { money, tone } from './data.js';

const PERIOD = '2026-12';
const number = (value) => Number(value) || 0;
const signedMoney = (value) => money(number(value), true);
const toneClass = (value) => tone(number(value));

function readHomeView() {
  return new URLSearchParams(window.location.search).get('homeView') === 'calendar'
    ? 'calendar'
    : 'trend';
}

function syncHomeView(view) {
  const url = new URL(window.location.href);
  url.searchParams.set('page', 'home');
  if (view === 'calendar') url.searchParams.set('homeView', view);
  else url.searchParams.delete('homeView');
  window.history.replaceState({}, '', url);
}

function monthTrades(items) {
  return items.filter((trade) => String(trade.exit || '').startsWith(PERIOD));
}

function dailyPerformance(items) {
  const byDate = new Map();
  items.forEach((trade) => {
    const date = String(trade.exit || '');
    byDate.set(date, (byDate.get(date) || 0) + number(trade.pnl));
  });
  let running = 0;
  return [...byDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, pnl]) => ({ date, pnl, cumulative: (running += pnl) }));
}

function trendMarkup(items, width, height) {
  const points = dailyPerformance(items);
  if (!points.length) {
    return '<div class="compact-trend-empty">12 月暂无已平仓交易，累计已实现为 ¥0.00</div>';
  }

  const plot = { left: 51, right: width - 21, top: 14, bottom: height - 30 };
  const values = [0, ...points.map((point) => point.cumulative)];
  const min = Math.floor(Math.min(...values) / 5000) * 5000;
  const max = Math.max(5000, Math.ceil(Math.max(...values) / 5000) * 5000);
  const x = (index) => plot.left + (index / Math.max(points.length - 1, 1)) * (plot.right - plot.left);
  const y = (value) => plot.bottom - ((value - min) / (max - min || 1)) * (plot.bottom - plot.top);
  const coordinates = points.map((point, index) => [x(index), y(point.cumulative)]);
  const line = coordinates.map(([xValue, yValue]) => `${xValue.toFixed(1)},${yValue.toFixed(1)}`).join(' ');
  const area = `${plot.left},${plot.bottom} ${line} ${plot.right},${plot.bottom}`;
  const grid = Array.from({ length: 5 }, (_, index) => {
    const value = max - ((max - min) * index) / 4;
    const yValue = y(value);
    return `<line x1="${plot.left}" y1="${yValue.toFixed(1)}" x2="${plot.right}" y2="${yValue.toFixed(1)}" class="compact-grid-line" />
      <text x="${plot.left - 10}" y="${(yValue + 4).toFixed(1)}" text-anchor="end" class="compact-axis-label">${Math.round(value).toLocaleString('zh-CN')}</text>`;
  }).join('');
  const dateLabels = coordinates.map(([xValue], index) => {
    const stride = width >= 1130 ? 1 : width >= 680 ? 2 : width >= 390 ? 4 : 5;
    if (index % stride && index !== coordinates.length - 1) return '';
    const date = points[index].date.slice(5).replace('-', '.');
    return `<text x="${xValue.toFixed(1)}" y="${plot.bottom + 27}" text-anchor="middle" class="compact-date-label">${date}</text>`;
  }).join('');
  const markers = coordinates.map(([xValue, yValue], index) => {
    const point = points[index];
    const last = index === coordinates.length - 1;
    const label = `${point.date} · ${signedMoney(point.pnl)} · 累计 ${signedMoney(point.cumulative)}`;
    return `<circle cx="${xValue.toFixed(1)}" cy="${yValue.toFixed(1)}" r="${last ? 4.5 : 3.2}" class="compact-trend-dot" aria-label="${label}" />`;
  }).join('');
  const last = points.at(-1);
  return `
    <svg class="compact-trend-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="12 月每日平仓盈亏累计趋势，截至最后平仓日累计 ${signedMoney(last.cumulative)}">
      <title>12 月累计已实现盈亏</title>
      <defs><linearGradient id="compact-trend-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--purple)" stop-opacity=".22"/><stop offset="1" stop-color="var(--purple)" stop-opacity=".015"/></linearGradient></defs>
      ${grid}
      <line x1="${plot.left}" y1="${y(0).toFixed(1)}" x2="${plot.right}" y2="${y(0).toFixed(1)}" class="compact-zero-line" />
      <polygon points="${area}" fill="url(#compact-trend-fill)" />
      <polyline points="${line}" class="compact-trend-line" />
      ${markers}
      ${dateLabels}
    </svg>
`;
}

function setView(performance, view) {
  performance.dataset.view = view;
  performance.querySelector('h3').textContent = view === 'calendar' ? '盈亏日历' : '业绩趋势';
  performance.querySelector('p').textContent = view === 'calendar' ? '每日已实现盈亏' : '累计已实现盈亏';
  performance.querySelectorAll('[data-home-view]').forEach((button) => {
    const active = button.dataset.homeView === view;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

export function home(root, ctx, { trades }) {
  // Let V1 own the card markup and its existing library/review event wiring.
  original(root, ctx);

  const page = root.querySelector('.browse-home');
  if (!page) return;

  page.classList.add('compact-home');
  const kpis = page.querySelector('.browse-kpis');
  const firstGrid = page.querySelector('.browse-home-grid:not(.browse-home-grid-bottom)');
  const bottomGrid = page.querySelector('.browse-home-grid-bottom');
  const performance = page.querySelector('.browse-trend-card');
  const calendar = page.querySelector('.browse-calendar-card');
  const holdingsCard = page.querySelector('.browse-holdings-card');
  const recent = page.querySelector('.browse-recent-card');
  if (!kpis || !firstGrid || !bottomGrid || !performance || !calendar || !holdingsCard || !recent) return;

  const month = monthTrades(trades);
  const monthPnl = month.reduce((sum, trade) => sum + number(trade.pnl), 0);
  const performanceHead = performance.querySelector('.browse-card-head');
  performance.classList.add('compact-home-performance');
  performanceHead.querySelector('.browse-card-note').innerHTML = `<strong class="${toneClass(monthPnl)}">${signedMoney(monthPnl)}</strong>`;
  performanceHead.insertAdjacentHTML('beforeend', `<div class="compact-view-switch" role="group" aria-label="首页主区视图">
    <button type="button" data-home-view="trend" aria-label="查看业绩趋势">趋势</button>
    <button type="button" data-home-view="calendar" aria-label="查看盈亏日历">日历</button>
  </div>`);
  const figure = performance.querySelector('.browse-trend-figure');
  figure.className = 'compact-trend-figure';
  figure.replaceChildren();
  performance.querySelector('.browse-trend-note').remove();
  calendar.classList.add('compact-home-calendar');
  calendar.querySelector('.browse-card-head').remove();
  performance.append(calendar);

  holdingsCard.classList.add('compact-home-holdings');
  holdingsCard.querySelector('.browse-card-head h3').textContent = '当前持仓';
  holdingsCard.querySelector('.browse-card-head p').textContent = '浮动盈亏不计入已实现收益';
  holdingsCard.querySelector('.browse-holdings').insertAdjacentHTML('beforebegin', `<div class="compact-holdings-labels" aria-hidden="true"><span>标的</span><span>数量</span><span>市值</span><span>浮动盈亏</span><span>占比</span></div>`);
  recent.classList.add('compact-home-recent');

  firstGrid.remove();
  bottomGrid.remove();
  page.insertAdjacentHTML('afterbegin', '<div class="outcome-heading"><h2>当前表现</h2><span class="muted">2026 年 12 月</span></div>');
  page.append(kpis, performance, holdingsCard, recent);

  const initialView = readHomeView();
  setView(performance, initialView);
  performance.querySelectorAll('[data-home-view]').forEach((button) => button.addEventListener('click', () => {
    const view = button.dataset.homeView;
    syncHomeView(view);
    setView(performance, view);
  }));

  const observer = new ResizeObserver(() => {
    if (figure.clientWidth > 90) figure.innerHTML = trendMarkup(month, figure.clientWidth, figure.clientHeight);
  });
  observer.observe(figure);
  return () => observer.disconnect();
}
