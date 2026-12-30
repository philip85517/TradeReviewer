import { renderAnalysis } from './analysis.js'
import { icon } from './icons.js'
import { trades, holdings } from './data.js'
import { home } from './home.js'
import { library } from './browse.js'
import { review } from './review.js'

const root = document.querySelector('#content')
const menu = document.querySelector('.menu')
const rooms = document.querySelector('#rooms')
const titles = { home: '我的交易室', library: '交易库', review: '交易复盘', analysis: '统计分析' }
const pages = { home, library, review, analysis: renderAnalysis }
const params = () => new URLSearchParams(location.search)
let dispose

// Match TradeReview's room order and glyphs. Only the four sample views are available.
const rail = [
  ['home', '首页', 'M3 10L12 3l9 7M5 9v12h5v-7h4v7h5V9'],
  ['library', '交易库', 'M5 3h14v18H5zM8 7h8M8 11h8M8 15h5'],
  ['analysis', '分析', 'M3 3v18h18M6 16l5-6 4 3 6-8'],
  [null, '策略', 'M6 3v18M6 7h8a4 4 0 0 1 4 4v6M15 14l3 3 3-3'],
  [null, '数据', 'M3 6c0-4 18-4 18 0v12c0 4-18 4-18 0zM3 6c0 4 18 4 18 0M3 12c0 4 18 4 18 0'],
  [null, '设置', 'M3 7h3m4 0h11M3 17h11m4 0h3M6 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
]
rooms.innerHTML = rail.map(([page, label, path]) =>
  `<button class="nav-item" ${page ? 'data-page="' + page + '"' : 'disabled title="四页样稿暂未开放"'}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>${label}</button>`
).join('')

function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open))
}
menu.onclick = () => setMenu(menu.getAttribute('aria-expanded') !== 'true')
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    setMenu(false)
    menu.focus()
  }
})
matchMedia('(min-width: 1040px)').addEventListener('change', () => setMenu(false))

// Read the live query so navigation also retains the library's active filters.
function change(values, navigate = false) {
  const query = params()
  for (const [key, value] of Object.entries(values)) {
    if (value) query.set(key, value)
    else query.delete(key)
  }
  const url = '?' + query
  if (navigate && url !== location.search) history.pushState(null, '', url)
  else history.replaceState(null, '', url)
  render()
  if (navigate) window.scrollTo(0, 0)
}

function go(page, id) {
  change({ page, id }, true)
}

function render() {
  dispose?.()
  setMenu(false)
  const query = params()
  const page = Object.hasOwn(pages, query.get('page')) ? query.get('page') : 'analysis'
  const theme = query.get('variant') === 'dark' ? 'dark' : 'light'
  const scheme = [...document.querySelectorAll('button[data-scheme]')].some(b => b.dataset.scheme === query.get('scheme')) ? query.get('scheme') : 'teal-red'
  const period = ['1m', '3m'].includes(query.get('period')) ? query.get('period') : 'all'
  Object.assign(document.documentElement.dataset, { theme, scheme })
  document.documentElement.dataset.page = page
  document.title = titles[page] + ' · TradeReview'
  document.querySelector('#page-title').textContent = titles[page]
  query.set('page', 'home')
  query.delete('id')
  document.querySelector('.brand').href = '?' + query
  for (const button of document.querySelectorAll('.nav-item')) {
    const active = button.dataset.page === (page === 'review' ? 'library' : page)
    button.classList.toggle('active', active)
    if (active) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  dispose = pages[page](root, { page, icon, go, scheme, theme, period }, { trades, holdings })
  if (page === 'analysis') {
    const toolbar = document.createElement('div')
    toolbar.className = 'outcome-heading'
    toolbar.innerHTML = '<h2>收益结构</h2>'
    toolbar.append(root.querySelector('.periods'))
    root.prepend(toolbar)
    const sample = root.querySelector('.distribution-panel .muted')
    toolbar.insertBefore(sample, toolbar.lastElementChild)
    root.querySelector('.chart-panel .panel-heading').append(root.querySelector('.legend'))
  }
  for (const button of document.querySelectorAll('button[data-theme],button[data-scheme],button[data-period]')) {
    const active = button.dataset.theme === theme || button.dataset.scheme === scheme || button.dataset.period === period
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  }
}

for (const node of document.querySelectorAll('[data-icon]')) {
  node.innerHTML = icon(node.dataset.icon, node.classList.contains('nav-icon') ? 17 : 15)
}
document.querySelector('.brand').addEventListener('click', event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  go('home')
})
rooms.querySelectorAll('[data-page]').forEach(button => button.onclick = () => go(button.dataset.page))
document.querySelectorAll('button[data-theme]').forEach(button => button.onclick = () => change({ variant: button.dataset.theme }))
document.querySelectorAll('button[data-scheme]').forEach(button => button.onclick = () => change({ scheme: button.dataset.scheme }))
root.addEventListener('click', event => {
  const button = event.target.closest('button[data-period]')
  if (!button) return
  const {period} = button.dataset
  change({ period })
  root.querySelector('[data-period="' + period + '"]').focus({ preventScroll: true })
})
addEventListener('popstate', render)
render()
