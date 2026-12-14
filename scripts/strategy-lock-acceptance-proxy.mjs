import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const PAGE = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>隔离验收锁</title></head><body>
<h1>隔离验收锁</h1><p>仅供隔离验收：<span id="origin"></span></p><p>tradereview.strategy-workbench.v12.runs</p>
<button id="acquire">获取锁</button><button id="release">释放锁 / 取消等待</button><p role="status" id="status">idle</p><button id="query">刷新锁状态</button><pre id="snapshot" aria-live="polite">尚未查询</pre>
<label for="experiment">隔离实验</label><select id="experiment"><option value="68e92723-7872-4584-95ce-9b61eda7028e">68e92723-7872-4584-95ce-9b61eda7028e</option><option value="1cdb6fca-7c21-4aaf-b52b-f592fd55be43">1cdb6fca-7c21-4aaf-b52b-f592fd55be43</option><option value="38af4733-0ba6-4232-9ac6-883188de029b">38af4733-0ba6-4232-9ac6-883188de029b</option></select><button id="read-saved">读取已保存状态</button><pre id="saved-state" aria-live="polite">尚未读取</pre>
<script>
const name = 'tradereview.strategy-workbench.v12.runs';
const status = document.querySelector('#status'); document.querySelector('#origin').textContent = location.origin;
let current = null; let queryIntent = 0; let active = true;
const snapshot = document.querySelector('#snapshot');
document.querySelector('#query').addEventListener('click', async () => {
 const intent = ++queryIntent; const at = new Date().toISOString();
 try {
  if (!navigator.locks || !navigator.locks.query) throw new Error('Web Locks query unavailable');
  const result = await navigator.locks.query();
  if (!active || intent !== queryIntent) return;
  const filter = items => (items || []).filter(item => item.name === name).map(({name, mode, clientId}) => ({name, mode, clientId}));
  snapshot.textContent = JSON.stringify({queriedAt: at, held: filter(result.held), pending: filter(result.pending)}, null, 2);
 } catch (error) { if (active && intent === queryIntent) snapshot.textContent = at + ' error: ' + error.message; }
});
const allowedExperiments = ['68e92723-7872-4584-95ce-9b61eda7028e', '1cdb6fca-7c21-4aaf-b52b-f592fd55be43', '38af4733-0ba6-4232-9ac6-883188de029b'];
document.querySelector('#read-saved').addEventListener('click', () => {
 if (!active) return;
 const experimentId = document.querySelector('#experiment').value;
 if (!allowedExperiments.includes(experimentId)) return;
 const readAt = new Date().toISOString();
 const read = (kind, fields) => {
  try {
   const raw = localStorage.getItem('tradereview.strategy-workbench.v12.' + kind + '.' + experimentId);
   if (raw === null) return {status:'missing', data:null};
   const value = JSON.parse(raw);
   if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('保存内容不是对象');
   return {status:'saved', data:Object.fromEntries(fields.map(field => [field, value[field] ?? null]))};
  } catch (error) { return {status:'error', error:'读取或解析失败: ' + String(error.message || error)}; }
 };
 const run = read('run', ['revision','viewRevision','market','view','result','resultRevision','paused','combinations','seenSources']);
 const view = read('view', ['combinationId','assetId','mode','period','tab','ranges','resultUi']);
 if (active) document.querySelector('#saved-state').textContent = JSON.stringify({experimentId,readAt,run,view}, null, 2);
});
function finish(reason) { const item = current; if (!item || item.reason) return; item.reason = reason; if (item.release) item.release(); else item.controller.abort(); }
document.querySelector('#acquire').addEventListener('click', () => {
 if (current) return;
 if (!navigator.locks) { status.textContent = 'error: Web Locks unavailable'; return; }
 const item = { controller: new AbortController(), reason: null, release: null }; current = item; status.textContent = 'queued';
 const timer = setTimeout(() => finish('timeout'), 60000);
 navigator.locks.request(name, { signal: item.controller.signal }, async () => {
   status.textContent = 'held'; await new Promise(resolve => { item.release = resolve; });
 }).then(() => { status.textContent = item.reason || 'released'; }, error => { status.textContent = item.reason || ('error: ' + error.message); }).finally(() => { clearTimeout(timer); if (current === item) current = null; });
});
document.querySelector('#release').addEventListener('click', () => finish('released'));
window.addEventListener('pagehide', () => { active = false; queryIntent++; finish('closed'); });
window.addEventListener('pageshow', () => { active = true; });
</script></body></html>`;

export async function startLockAcceptanceProxy({port, upstreamPort} = {}) {
 if (!Number.isInteger(port) || port < 0 || port > 65535 || !Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535 || port === upstreamPort) throw new Error('Explicit valid ports required; upstream must differ');
 const sockets = new Set();
 const server = http.createServer((req,res) => {
   if (req.headers.host !== `127.0.0.1:${server.address().port}`) { res.writeHead(403); return res.end(); }
   if (req.url === '/__acceptance/web-lock') {
     if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405, {allow:'GET, HEAD'}); return res.end(); }
     res.writeHead(200, {'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'none'; base-uri 'none'; frame-ancestors 'none'",'x-content-type-options':'nosniff'}); return res.end(req.method === 'HEAD' ? undefined : PAGE);
   }
   const upstream = http.request({hostname:'127.0.0.1',port:upstreamPort,method:req.method,path:req.url,headers:req.headers}, response => {
     res.writeHead(response.statusCode, response.headers); response.pipe(res); response.on('error',()=>res.destroy());
   });
   upstream.on('error',()=>{ if (!res.headersSent) {res.writeHead(502);res.end();} else res.destroy(); });
   req.on('aborted',()=>upstream.destroy()); res.on('close',()=>{if(!res.writableFinished)upstream.destroy();}); req.pipe(upstream);
 });
 server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 server.on('upgrade',(req,client,head)=>{
   if (req.headers.host !== `127.0.0.1:${server.address().port}` || req.url === '/__acceptance/web-lock') { client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
   const upstream=net.connect(upstreamPort,'127.0.0.1'); sockets.add(upstream); upstream.on('close',()=>sockets.delete(upstream));
   upstream.on('connect',()=>{let first=`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;for(let i=0;i<req.rawHeaders.length;i+=2)first+=`${req.rawHeaders[i]}: ${req.rawHeaders[i+1]}\r\n`;upstream.write(first+'\r\n');if(head.length)upstream.write(head);client.pipe(upstream).pipe(client);});
   upstream.on('error',()=>client.destroy()); client.on('error',()=>upstream.destroy()); client.on('end',()=>upstream.destroy()); upstream.on('end',()=>client.destroy()); client.on('close',()=>upstream.destroy());upstream.on('close',()=>client.destroy());
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve();});});
 // A dynamically assigned listener must not resolve to its upstream.
 if(server.address().port === upstreamPort) { await new Promise(r=>server.close(r)); throw new Error('Upstream must differ'); }
 server.stop = () => new Promise(resolve => { server.close(resolve); for (const socket of sockets) socket.destroy(); });
 return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 const args=process.argv.slice(2);
 if(args.length!==4 || args[0]!=='--port' || args[2]!=='--upstream-port' || !/^\d+$/.test(args[1]) || !/^\d+$/.test(args[3]) || +args[1]===0) { console.error('Usage: --port PORT --upstream-port PORT'); process.exitCode=1; }
 else startLockAcceptanceProxy({port:Number(args[1]),upstreamPort:Number(args[3])}).then(server=>console.log(`http://127.0.0.1:${server.address().port}`)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
