// Prototype only. All prices and trades are synthetic, in CNY. No network or storage.
const round = n => Math.round(n * 100) / 100
const format = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const sign = n => n > 0 ? '+' : n < 0 ? '−' : ''
export const money = (n, signed = true) => (signed ? sign(n) : n < 0 ? '−' : '') + '¥' + format.format(Math.abs(n))
export const pct = n => sign(n) + Math.abs(n).toFixed(2) + '%'
export const tone = n => n > 0 ? 'up' : n < 0 ? 'down' : ''

// Generate one coherent price history per security, including the lead-in for review.
const sessions = []
for (let t = Date.UTC(2026, 1, 2); t <= Date.UTC(2026, 11, 29); t += 86400000) {
  const d = new Date(t)
  const iso = d.toISOString().slice(0, 10)
  if (d.getUTCDay() % 6 && !/-(02-1[6-9]|02-2[03]|04-06|05-0[145]|06-19|09-25|10-0[1-7])$/.test(iso)) sessions.push(iso)
}
const universe = [
  ['600036','招商银行',39], ['300750','宁德时代',262], ['600519','贵州茅台',1460],
  ['601318','中国平安',50], ['300059','东方财富',24], ['600900','长江电力',27],
  ['002594','比亚迪',105], ['600030','中信证券',29], ['002475','立讯精密',48],
  ['000333','美的集团',75], ['600276','恒瑞医药',49], ['002230','科大讯飞',52],
  ['000858','五粮液',126], ['601899','紫金矿业',29], ['000725','京东方Ａ',4.6],
]
let seed = 355
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}
const histories = new Map()
for (const [code, , start] of universe) {
  let price = start
  histories.set(code, sessions.map(time => {
    const open = round(price * (0.995 + random() * 0.01))
    price = round(open * (0.976 + random() * 0.05))
    return {
      time, open, close: price,
      high: round(Math.max(open, price) * (1 + random() * 0.014)),
      low: round(Math.min(open, price) * (1 - random() * 0.014)),
      volume: Math.floor(18000000 * (0.4 + random() + Math.abs(price / open - 1) * 55)),
    }
  }))
}
const setups = ['趋势突破', '均线回踩', '区间反转', '动量延续']
const first = sessions.findIndex(day => day >= '2026-07-01')
export const trades = sessions.slice(first).map((exit, i) => {
  const end = first + i
  const [code, name] = universe[(i + 1) % universe.length]
  const series = histories.get(code)
  const begin = end - 4 - Math.floor(random() * 9)
  const entry = sessions[begin]
  const buy = series[begin].close
  const sell = series[end].close
  const qty = Math.max(1, Math.round((22000 + random() * 34000) / (buy * 100))) * 100
  const fees = round((buy + sell) * qty * 0.0003 + sell * qty * 0.0005)
  const pnl = round((sell - buy) * qty - fees)
  return { id: 'T' + (1001 + i), code, name, entry, exit, buy, sell, qty, fees, pnl,
    ret: 100 * pnl / (buy * qty), days: (Date.parse(exit) - Date.parse(entry)) / 86400000,
    strategy: setups[Math.floor(random() * setups.length)] }
})
export function candles(trade) {
  const end = sessions.indexOf(trade.exit) + 1
  return histories.get(trade.code).slice(end - 72, end)
}
export const holdings = [
  ['600031', '三一重工', 2400, 18.42, 19.86],
  ['000651', '格力电器', 900, 43.18, 42.26],
  ['601088', '中国神华', 600, 39.45, 40.73],
].map(([code, name, qty, cost, price]) =>
  ({code, name, qty, cost, price, value: round(qty * price), pnl: round(qty * (price - cost))}))
