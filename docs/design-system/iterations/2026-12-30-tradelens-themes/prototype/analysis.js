import { money, pct, tone } from './data.js'

const icon = (name, size = 16) => {
  const paths = {
    trend: '<path d="M3 17 9 11l4 4 8-9"/><path d="M16 6h5v5"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    bars: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    loss: '<path d="M3 6l6 6 4-4 8 9"/><path d="M16 17h5v-5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 10v6M12 7h.01"/>',
  };
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths[name] || paths.info}</svg>`;
};
const spark = (values, color, area = false) => {
  const vals = values.length > 1 ? values : [0, 1];
  const lo = Math.min(...vals), hi = Math.max(...vals), range = hi - lo || 1;
  const line = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${40 - ((v - lo) / range) * 32}`).join(" ");
  return `<svg viewBox="0 0 100 44" preserveAspectRatio="none"><polyline points="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${area ? `<polygon points="0,44 ${line} 100,44" fill="${color}" opacity=".12"/>` : ""}</svg>`;
};

// The two panels share trading dates, but the daily bars have their own zero and scale.
function drawChart(host, days) {
  const w = host.clientWidth
  const h = host.clientHeight
  // A resize notification may arrive while the document is being replaced.
  if (w <= 60 || h <= 120) return
  const left = 50, right = w - 10, top = 14, bottom = h - 106, baseline = h - 58
  const x = i => left + (right - left) * i / (days.length - 1)
  const max = Math.max(...days.map(d => d.cumulative))
  const min = Math.min(0, ...days.map(d => d.cumulative))
  const step = [5000, 10000, 20000, 40000].find(n => max / n <= 5) || 50000
  const ceiling = step * Math.ceil(max / step)
  const floor = Math.min(min, -step * 0.25)
  const y = v => top + (ceiling - v) / (ceiling - floor) * (bottom - top)
  const dailyScale = Math.ceil(Math.max(...days.map(d => Math.abs(d.value))) / 1000) * 1000
  const k = n => (n < 0 ? '−' : '') + '¥' + (n === 0 ? '0' : Math.abs(n / 10000) + '万')
  const ticks = Array.from({length:ceiling / step + 1}, (_,i) => step * i)
  const line = days.map((d,i) => x(i) + ',' + y(d.cumulative)).join(' ')
  const bw = Math.min(12, (right - left) / days.length * .66)
  const labels = w < 450 ? 3 : 6
  const axis = (yy, value) => `<text class="chart-axis" x="41" text-anchor="end" y="${yy+4}">${k(value)}</text>`
  host.innerHTML = `<svg width="${w}" height="${h}" role="img" aria-label="累计净盈亏和每日净盈亏，按平仓日排列">
    <defs><linearGradient id="analysis-gradient" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="var(--purple)" stop-opacity=".23"/>
      <stop offset="1" stop-color="var(--purple)" stop-opacity=".02"/>
    </linearGradient></defs>
    ${ticks.map(v => axis(y(v),v) + `<line class="chart-grid-line" x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"/>`).join('')}
    <polygon class="chart-area" points="${left},${bottom} ${line} ${right},${bottom}"/>
    <polyline class="chart-line" points="${line}"/>
    <circle class="chart-dot" cx="${right}" cy="${y(days.at(-1).cumulative)}" r="4"/>
    ${axis(baseline-28,dailyScale)}${axis(baseline,0)}${axis(baseline+28,-dailyScale)}
    <line x1="${left}" x2="${right}" y1="${baseline}" y2="${baseline}" stroke="var(--line)"/>
    ${days.map((d,i) => {
      const v = d.value / dailyScale * 28
      return `<rect class="${v >= 0 ? 'bar-positive' : 'bar-negative'}" x="${x(i)-bw/2}" y="${baseline-Math.max(0,v)}" width="${bw}" height="${Math.abs(v)}" rx=".8"/>`
    }).join('')}
    ${Array.from({length:labels},(_,j) => {
      const i = Math.round(j * (days.length-1)/(labels-1))
      return `<text class="chart-axis" x="${x(i)}" y="${h-3}" text-anchor="${!j?'start':j===labels-1?'end':'middle'}">${days[i].date.slice(5).replace('-','/')}</text>`
    }).join('')}
    <g class="probe" visibility="hidden"><line y1="${top}" y2="${baseline+28}" stroke="var(--dim)" stroke-dasharray="3 3"/><circle r="4" class="chart-dot"/></g>
  </svg><div class="chart-tip" hidden></div>`
  const tip = host.lastElementChild
  const marker = host.querySelector('.probe')
  host.onpointermove = event => {
    const offset = event.clientX - host.getBoundingClientRect().left
    const i = Math.max(0, Math.min(days.length - 1, Math.round((offset - left)/(right-left)*(days.length-1))))
    const d = days[i]
    marker.setAttribute('transform','translate(' + x(i) + ' 0)')
    marker.querySelector('circle').setAttribute('cy',y(d.cumulative))
    marker.setAttribute('visibility','visible')
    tip.innerHTML = `<strong>${d.date}</strong><div>累计净盈亏　${money(d.cumulative)}</div><div>当日净盈亏　<span class="${tone(d.value)}">${money(d.value)}</span></div>`
    tip.hidden = false
    tip.style.left = Math.max(0,Math.min(w-tip.offsetWidth,x(i) + (i < days.length/2 ? 12 : -tip.offsetWidth-12))) + 'px'
  }
  host.onpointerleave = () => {
    tip.hidden = true
    marker.setAttribute('visibility','hidden')
  }
}

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0)
function distribution(rows) {
  const edges = [-Infinity,-6,-4,-2,0,2,4,6,Infinity]
  const counts = edges.slice(1).map((hi,i) => rows.filter(t => t.ret >= edges[i] && t.ret < hi).length)
  const peak = Math.max(...counts)
  return `<div class="distribution">
    ${counts.map((count,i) => `<div class="dist-col"><b>${count}</b><span class="dist-bar ${i < 4 ? 'negative' : ''}" style="height:${count/peak*78}%"></span></div>`).join('')}
    ${edges.slice(1,-1).map((v,i) => `<span class="dist-label" style="left:${(i+1)*12.5}%">${v}%</span>`).join('')}
  </div>`
}

export function renderAnalysis(root, { period }, { trades }) {
  const since = { '1m':'2026-12-01', '3m':'2026-10-01', all:'2026-07-01' }[period]
  const sample = trades.filter(t => t.exit >= since)
  const winners = sample.filter(t => t.ret > 0)
  const losers = sample.filter(t => t.ret < 0)
  const winRate = winners.length / sample.length * 100
  const profitFactor = sum(winners,'ret') / -sum(losers,'ret')
  const avgWin = sum(winners,'ret') / winners.length
  const avgLoss = sum(losers,'ret') / losers.length
  const daily = new Map()
  for (const t of sample) daily.set(t.exit, (daily.get(t.exit) || 0) + t.pnl)
  let total = 0
  const days = Array.from(daily, ([date,value]) => ({ date,value,cumulative: total += value }))
  const groups = [...new Set(sample.map(t => t.strategy))].map(name => {
    const rows = sample.filter(t => t.strategy === name)
    return { name, count:rows.length, pnl:sum(rows,'pnl'), wins:rows.filter(t => t.pnl > 0).length }
  }).sort((a,b) => b.pnl - a.pnl)
  const bars = sample.slice(-12).map((t, i) => {
    const h = Math.min(20, Math.abs(t.ret) * 2.5)
    return `<rect x="${i*8+2}" y="${t.ret>0?22-h:22}" height="${h}" width="5" rx="2" fill="var(--purple)" opacity="${t.ret>0?.84:.35}"/>`
  }).join('')
  const cards = [
    ['trend','平仓净盈亏',money(total),tone(total),'已扣费 ' + money(sum(sample,'fees'),false),spark(days.map(d=>d.cumulative),'var(--'+tone(total)+')',true)],
    ['target','平仓胜率',winRate.toFixed(2)+'%','',`<span class="up">${winners.length} 盈</span> / <span class="down">${losers.length} 亏</span>`,
     `<svg viewBox="0 0 100 54"><path d="M7 47a43 43 0 0 1 86 0" stroke="var(--down-soft)" fill="none" stroke-width="12" stroke-linecap="round"/><path d="M7 47a43 43 0 0 1 86 0" stroke="var(--up)" fill="none" stroke-width="12" stroke-linecap="round" pathLength="100" stroke-dasharray="${winRate} 100"/></svg>`],
    ['bars','利润因子',profitFactor.toFixed(2),'',`已平仓 ${sample.length} 笔`,`<svg viewBox="0 0 100 44">${bars}</svg>`],
    ['loss','平均亏损',pct(avgLoss),'down',losers.length + ' 个亏损回合',spark(losers.slice(-18).map(t=>t.ret),'var(--down)')]
  ]
  root.innerHTML = `
    <div class="metrics-grid">${cards.map(([glyph,title,value,color,hint,art]) => `
      <article class="panel metric-card">
        <h3>${icon(glyph)}${title}</h3><strong class="metric-value ${color}">${value}</strong>
        <div class="metric-sub">${hint}</div><div class="metric-art" aria-hidden="true">${art}</div>
      </article>`).join('')}
    </div>
    <div class="analysis-grid">
      <section class="panel chart-panel">
        <div class="panel-heading"><h2>盈亏走势</h2>
          <div class="periods" role="group" aria-label="分析期间">
            <button data-period="1m">1 个月</button><button data-period="3m">3 个月</button><button data-period="all">全部</button>
          </div>
        </div>
        <div class="legend"><span><i></i>累计净盈亏</span><span><i class="daily"></i>每日净盈亏</span></div>
        <div class="chart-wrap"></div>
      </section>
      <section class="panel distribution-panel">
        <div class="panel-heading"><h2>收益分布</h2><span class="muted">${sample.length} 笔平仓</span></div>
        <div class="distribution-summary"><strong>${pct(sum(sample,'ret') / sample.length)}</strong><span>平均单笔收益率</span></div>
        ${distribution(sample)}
        <div class="dist-stats">
          <div class="dist-stat"><small>平均盈利</small><strong class="up">${pct(avgWin)}</strong></div>
          <div class="dist-stat"><small>平均亏损</small><strong class="down">${pct(avgLoss)}</strong></div>
          <div class="dist-stat"><small>盈亏比</small><strong>${(avgWin / Math.abs(avgLoss)).toFixed(2)}</strong></div>
        </div>
      </section>
    </div>
    <section class="panel table-panel">
      <div class="table-head"><h2>策略分组明细</h2><span class="muted">${since.replaceAll('-','.')} – 2026.12.29</span></div>
      <div class="table-scroll"><table class="group-table">
        <thead><tr><th>策略</th><th>回合数</th><th>胜率</th><th>净盈亏</th><th>净盈亏占比</th></tr></thead>
        <tbody>${groups.map(group => `<tr>
          <td><span class="strategy-name"><i class="strategy-dot" data-setup="${group.name}"></i>${group.name}</span></td>
          <td>${group.count}</td><td>${(group.wins / group.count * 100).toFixed(1)}%</td>
          <td class="${tone(group.pnl)}">${money(group.pnl)}</td><td>${(group.pnl / total * 100).toFixed(1)}%</td>
        </tr>`).join('')}</tbody>
        <tfoot><tr class="table-total"><td>合计</td><td>${sample.length}</td><td>${winRate.toFixed(1)}%</td><td class="${tone(total)}">${money(total)}</td><td>100.0%</td></tr></tfoot>
      </table></div>
      <div class="insight-note">${icon('info',15)}按平仓日统计，净盈亏已扣除费用。利润因子为盈利回合收益率之和除以亏损回合收益率之和的绝对值。</div>
    </section>`
  const plot = root.querySelector('.chart-wrap')
  drawChart(plot, days)
  const observer = new ResizeObserver(() => drawChart(plot, days))
  observer.observe(plot)
  return () => observer.disconnect()
}
