import { renderAnalysis } from './analysis.js'
import { icon } from './icons.js'
import { trades, holdings } from './data.js'
import { home, library } from './browse.js'
import { review } from './review.js'

const root = document.querySelector('#content')
const titles = { home: '首页', library: '交易库', review: '复盘', analysis: '统计分析' }
const pages = { home, library, review, analysis: renderAnalysis }
const schemes = ['teal-red', 'red-green', 'green-red', 'blue-orange']
const params = () => new URLSearchParams(location.search)
let dispose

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
  const query = params()
  const page = Object.hasOwn(pages, query.get('page')) ? query.get('page') : 'analysis'
  const theme = query.get('variant') === 'dark' ? 'dark' : 'light'
  const scheme = schemes.includes(query.get('scheme')) ? query.get('scheme') : 'teal-red'
  const period = ['1m', '3m'].includes(query.get('period')) ? query.get('period') : 'all'
  Object.assign(document.documentElement.dataset, { theme, scheme })
  document.title = titles[page] + ' · TradeReview'
  document.querySelector('#page-title').textContent = titles[page]
  query.set('page', 'home')
  query.delete('id')
  document.querySelector('.brand').href = '?' + query
  for (const button of document.querySelectorAll('.nav-item')) {
    const active = button.dataset.page === page
    button.classList.toggle('active', active)
    if (active) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  dispose = pages[page](root, { page, icon, go, scheme, theme, period }, { trades, holdings })
  for (const button of document.querySelectorAll('button[data-theme],button[data-scheme],button[data-period]')) {
    const active = button.dataset.theme === theme || button.dataset.scheme === scheme || button.dataset.period === period
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  }
}

for (const node of document.querySelectorAll('[data-icon]')) {
  node.innerHTML = icon(node.dataset.icon, node.classList.contains('nav-icon') ? 17 : 15)
}
const strategies = new Map()
for (const {strategy} of trades) strategies.set(strategy, (strategies.get(strategy) || 0) + 1)
for (const [name, count] of [...strategies].sort((a,b) => b[1] - a[1])) {
  const row = document.createElement('div')
  row.className = 'setup-row'
  row.innerHTML = '<i></i><span></span><small></small>'
  row.querySelector('span').textContent = name
  row.querySelector('small').textContent = count
  document.querySelector('#strategies').append(row)
}
document.querySelector('.brand').addEventListener('click', event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  go('home')
})
document.querySelectorAll('.nav-item').forEach(button => button.onclick = () => go(button.dataset.page))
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
