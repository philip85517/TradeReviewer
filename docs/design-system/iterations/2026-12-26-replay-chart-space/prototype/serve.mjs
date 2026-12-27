// Standalone prototype only. Read a narrow, in-memory sample once. No product imports or writes.
import fs from 'node:fs'
import path from 'node:path'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
const here=import.meta.dirname, root=path.resolve(here,'../../../../..'), port=4178
const db=new DatabaseSync(JSON.parse(fs.readFileSync(path.join(root,'conf/runtime.json'))).databasePath,{readOnly:true})
db.exec('PRAGMA query_only=on; BEGIN')
const candles=db.prepare("SELECT date as time, cast(open as real) as open,cast(high as real) as high,cast(low as real) as low,cast(close as real) as close,cast(volume as real) as volume FROM daily_candles WHERE instrument_id='US:FB' AND adjustment_mode='raw' AND date BETWEEN '2014-03-11' AND '2015-05-13' ORDER BY date").all()
const fills=db.prepare("SELECT substr(executed_at,1,10) as date, time(executed_at,'-4 hours') as time,side,cast(price as real) as price,cast(quantity as real) as quantity FROM executions WHERE instrument_id='US:FB' AND coalesce(trade_nature,'real')='real' AND substr(executed_at,1,10) IN ('2015-04-15','2015-05-13') ORDER BY executed_at").all()
db.close()
if(fills.length!==2 || candles.length<265 || fills.some(f=>!candles.find(c=>c.time===f.date && c.high>=f.price && c.low<=f.price)))throw Error('Expected the original FB daily sample and its two trades')
const routes={'/':'index.html','/prototype':'index.html','/chart.js':'chart.js','/app.js':'app.js','/style.css':'style.css','/icons.js':'icons.js','/notes.css':'notes.css','/notes.js':'notes.js','/lw.js':'../../../baselines/2026-10-22-review-workspace-v1.0/prototypes/workspace-v0.1/vendor/lightweight-charts.standalone.production.js'}
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css'}
createServer((req,res)=>{
 const uri=req.url.split('?')[0]
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
 res.setHeader('X-Content-Type-Options','nosniff')
 if(req.headers.host!=='127.0.0.1:'+port||req.method!=='GET'||req.headers['sec-fetch-site']==='cross-site'&&uri==='/history'){res.writeHead(403);return res.end()}
 if(uri==='/history'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({candles,fills}))}
 if(uri==='/favicon.ico'){res.writeHead(204);return res.end()}
 if(!Object.hasOwn(routes,uri)||!fs.existsSync(path.join(here,routes[uri]))){res.writeHead(404);return res.end()}
 const file=routes[uri]
 res.writeHead(200,{'Content-Type':types[path.extname(file)]+'; charset=utf-8'})
 res.end(fs.readFileSync(path.join(here,file)))
}).listen(port,'127.0.0.1',()=>console.log('Replay prototype http://127.0.0.1:'+port+'/prototype?variant=A',candles.length,'bars'))
