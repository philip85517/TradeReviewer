// Local, read-only preview. Never expose the working tree or open the application database.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'

const here = import.meta.dirname
const files = new Map([
  ['/', 'index.html'],
  ['/icons.js', '../../2026-12-26-replay-chart-space/prototype/icons.js'],
  ['/lw.js', '../../../baselines/2026-10-22-review-workspace-v1.0/prototypes/workspace-v0.1/vendor/lightweight-charts.standalone.production.js'],
  ['/fonts.css', '../../../../../app/fonts.css'],
])
for (const file of ['app.js','base.css','data.js','browse.js','browse.css','review.js','review.css','analysis.js','analysis.css']) {
  files.set('/' + file, file)
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }
const compact = process.argv.includes('--compact')
const port = compact ? 4187 : 4186
const host = '127.0.0.1:' + port
if (compact) {
  files.set('/', 'compact/index.html')
  for (const file of ['app.js', 'shell.css', 'detail.css', 'home.js', 'home.css']) {
    files.set('/' + file, 'compact/' + file)
  }
}
createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
  if (req.headers.host !== host || req.method !== 'GET') return res.writeHead(403).end()
  const url = req.url.split('?')[0]
  if (url === '/favicon.ico') return res.writeHead(204).end()
  const file = /^\/fonts\/geist-(mono-)?[a-f\d]+\.woff2$/.test(url)
    ? '../../../../../public' + url : files.get(url)
  if (!file) return res.writeHead(404).end()
  try {
    const data = await readFile(resolve(here, file))
    res.writeHead(200, { 'Content-Type': types[extname(file)] }).end(data)
  } catch {
    res.writeHead(404).end()
  }
}).listen(port, '127.0.0.1', () => console.log('TradeReview prototype http://' + host + '/?page=analysis&variant=light'))
