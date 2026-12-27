import {icon} from './icons.js'
import {makeChart} from './chart.js'
import {renderNotes} from './notes.js'

const $=id=>document.getElementById(id)
const params=new URLSearchParams(location.search)
const scene=params.get('scene')
const {candles:bars,fills}=await (await fetch('/history')).json()
const first=bars.findIndex(b=>b.time===fills[0].date), start=first-4, end=bars.length-1
const variants=['A','B','C']
let variant=variants.includes(params.get('variant'))?params.get('variant'):'A'
let cursor=['fill','notes'].includes(scene)?first:scene==='sell'?end:start
let expanded=scene==='notes', amount=200, showVolume=false, showMA=true
let speed=1, timer, tool='cursor', anchor, hidden=false, selection, notice
const drawings=[],future=[]
const chart=makeChart($('canvas'),bars,{paint,hover:legend,click:draw})
const money=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}).format
const revealed=()=>fills.filter(f=>f.date<=bars[cursor].time)
const nextIndex=()=>bars.findIndex((b,j)=>j>cursor && fills.some(f=>f.date===b.time))
const press=(id,value)=>$(id).setAttribute('aria-pressed',String(value))
const layout=()=>variant==='A'&&innerWidth<1120?'B':variant
function label(b,g,title,text=''){
 b.title=title
 b.setAttribute('aria-label',title)
 b.innerHTML=(g?icon(g):'')+text
}
function button(group,id,g,title,text,click){
 const b=document.createElement('button')
 b.id=id
 label(b,g,title,text)
 if(!text)b.className='icon'
 b.onclick=click
 $(group).append(b)
 return b
}
function divider(group){$(group).append(document.createElement('i'))}
function notify(msg){
 clearTimeout(notice)
 $('hint').hidden=false
 $('hint').textContent=msg
 notice=setTimeout(()=>{ $('hint').hidden=true },2400)
}
function legend(j){
 const b=bars[j]||bars[cursor], delta=b.close-(bars[j-1]?.close||b.open)
 const color=delta>=0?'buy':'sell'
 $('ohlc').innerHTML='<b>'+b.time+'</b>'+['open','high','low','close'].map((k,i)=>'<span>'+'开高低收'[i]+' <span class="'+color+'">'+money(b[k])+'</span></span>').join('')+
 '<span class="'+color+'">'+(delta>=0?'+':'')+money(delta/(b.close-delta)*100)+'%</span><span>量 '+money(b.volume/1e4)+' 万</span>'
 $('averages').innerHTML=showMA?chart.avgs.map(a=>a.data[j]?.value?'<span style="color:'+a.color+'">MA'+a.days+'　'+money(a.data[j].value)+'</span>':'').join(''):''
}
function controls(){
 label($('play'),timer?'pause':'play',timer?'暂停（空格）':'播放（空格）')
 $('play').disabled=$('next').disabled=cursor===end
 $('prev').disabled=$('reset').disabled=cursor===start
 $('nextDeal').disabled=nextIndex()<0
 $('phase').textContent=['买入前判断','持仓过程','事后复盘'][revealed().length]+(timer?' · 回放中':cursor===end?' · 已结束':' · 已暂停')
}
function render(reset=false,keepPan=false){
 const offset=keepPan ? cursor+4-chart.measure().to : 0
 const f=revealed().at(-1), date=bars[cursor].time, v=layout()
 document.body.dataset.layout=variant
 $('work').dataset.panel=v
 $('date').textContent=date+' 16:00'
 $('cut').innerHTML=f?'<span class="'+f.side+'">'+(f.side==='buy'?'买入':'卖出')+' '+f.quantity+' 股 · $'+money(f.price)+'</span>　'+f.date.slice(5)+' '+f.time+' <button id="viewDeal">查看</button>':'成交尚未揭示'
 if(f)$('viewDeal').onclick=()=>toggle(true)
 $('notes').hidden=!expanded
 if(!expanded)$('notes').replaceChildren()
 if(expanded)renderNotes($('notes'),{variant:v,date,fills:revealed()},()=>toggle(false))
 press('record',expanded)
 $('record').setAttribute('aria-expanded',expanded)
 $('variant').innerHTML='<small>原型 '+variant+'</small>'+({A:'右侧',B:'下方',C:'左侧'})[v]+'记录'
 for(const n of [180,200,220])press('n'+n,n===amount)
 press('volume',showVolume);press('ma',showMA)
 controls()
 legend(cursor)
 chart.update({cursor,amount,showVolume,showMA,position:offset,baseW:$('work').clientWidth,baseH:$('work').clientHeight-(v==='B'?204:0),fill:f,reset})
}
function pause(){clearInterval(timer);timer=null;controls()}
function go(j,manual=true){
 if(j<start||j>end)return
 if(manual||j===end||fills.some(f=>f.date===bars[j].time))pause()
 cursor=j;anchor=null;selection=null
 render()
}
function play(){
 if(timer)return pause()
 if(cursor===end)return
 timer=setInterval(()=>go(cursor+1,false),1000/speed)
 controls()
}
function toggle(on){
 pause();expanded=on;render(false,true)
 if(on)$('notes').querySelector('[data-close]').focus({preventScroll:true})
 else $('record').focus({preventScroll:true})
}
function change(step){
 variant=variants[(variants.indexOf(variant)+step+3)%3]
 history.replaceState(null,'','?variant='+variant)
 render(true)
}
function setTool(id){
 tool=id;anchor=null;selection=null
 for(const name of ['cursor','line','level','text','ruler'])press(name,name===id)
 if(id!=='cursor'){
  pause();hidden=false
  notify({ruler:'点击两点测量涨跌和间隔',line:'依次点击起点和终点',level:'点击图表放置水平线',text:'点击图表选择文字位置'}[id]+' · Esc 取消')
 }
 chart.schedule()
}
function commit(item){
 drawings.push({...item,created:cursor})
 future.length=0
 setTool('cursor')
 $('hint').hidden=true
}
function draw(j,p){
 if(tool==='cursor')return
 const a=[j,p]
 if(tool==='text'){
  anchor=a;$('annotation').value='';$('editor').returnValue='';$('editor').showModal();$('annotation').focus()
 }else if(tool==='level')commit({a})
 else if(anchor)commit({a:anchor,b:a,ruler:tool==='ruler'})
 else {anchor=a;notify('点击终点 · Esc 取消');chart.schedule()}
}
$('editor').onclose=()=>{
 const text=$('annotation').value.trim()
 if($('editor').returnValue==='ok'&&text)commit({a:anchor,text})
 else setTool('cursor')
}
function transfer(src,dst){
 const n=src.findLastIndex(d=>d.created<=cursor)
 if(n>=0)dst.push(...src.splice(n,1))
 chart.schedule()
}
function paint(m){
 if(!m.w)return
 $('pane').dataset.geometry=JSON.stringify(m)
 $('metrics').textContent=m.visible+' 根 · '+m.pitch.toFixed(2)+' px/根'
 $('layer').setAttribute('width',m.w);$('layer').setAttribute('height',m.h)
 $('layer').replaceChildren()
 const svg=(tag,attrs)=>{
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [key,val] of Object.entries(attrs))el.setAttribute(key,val)
  $('layer').append(el)
  return el
 }
 const line=(x1,y1,x2,y2,stroke)=>svg('line',{x1,y1,x2,y2,stroke,'stroke-width':1.5})
 const dot=(cx,cy,fill)=>svg('circle',{cx,cy,r:4.5,fill,stroke:'#0c1421','stroke-width':1.5})
 $('undo').disabled=!drawings.some(d=>d.created<=cursor)
 $('redo').disabled=!future.some(d=>d.created<=cursor)
 press('hide',hidden)
 if(!hidden)for(const d of drawings.filter(d=>d.created<=cursor)){
  const [x,y]=chart.xy(...d.a), color='#7ab3ff'
  if(d.text)svg('text',{x:Math.min(x,m.w-d.text.length*13),y:Math.max(y,16),fill:'#ecf5ff','paint-order':'stroke',stroke:'#0c1421','stroke-width':4}).textContent=d.text
  else if(d.b){
   const [x2,y2]=chart.xy(...d.b)
   line(x,y,x2,y2,color)
   if(d.ruler)svg('text',{x:Math.max(4,Math.min(m.w-116,(x+x2)/2-45)),y:Math.max(16,Math.min(y,y2)-8),fill:'#ffcd72','paint-order':'stroke',stroke:'#0c1421','stroke-width':4}).textContent=Math.abs(d.b[0]-d.a[0])+' 根间隔 · '+money((d.b[1]/d.a[1]-1)*100)+'%'
  }
  else line(0,y,m.w,y,color)
 }
 if(anchor)dot(...chart.xy(...anchor),'#82b5ff')
 if(selection)dot(...chart.xy(...selection),'#fff')
 const active=new Set()
 for(const f of revealed()){
  const j=bars.findIndex(b=>b.time===f.date), buy=f.side==='buy'
  const [x,y]=chart.xy(j,f.price),color=buy?'#30d9b5':'#ff7785'
  if(x<0||x>m.w||y<0||y>m.h)continue
  const id='deal-'+f.side
  active.add(id)
  const info=(buy?'买入':'卖出')+' '+f.quantity+' · '+money(f.price)
  const tag=$(id)||button('marks',id,'',info+'，展开复盘记录',info,()=>toggle(true))
  tag.className='fill '+f.side
  const left=Math.max(1,Math.min(m.w-tag.offsetWidth-5,x-tag.offsetWidth/2))
  const extent=bars.slice(Math.max(0,j-Math.ceil((x-left)/m.pitch)-1),Math.min(j+Math.ceil((left+tag.offsetWidth-x)/m.pitch)+2,cursor+1))
  const bound=buy?Math.max(...extent.map(k=>k.high)):Math.min(...extent.map(k=>k.low))
  const edge=chart.xy(j,bound)[1]
  const top=buy?Math.max(2,Math.min(y-55,edge-39)):Math.min(m.h-28,Math.max(y+32,edge+14))
  tag.style.left=left+'px';tag.style.top=top+'px'
  svg('line',{x1:x,y1:y,x2:Math.min(left+tag.offsetWidth-10,x+20),y2:buy?top+24:top,stroke:color,'stroke-dasharray':'3 3','stroke-width':1.4})
  dot(x,y,color)
 }
 for(const b of [...$('marks').children])if(!active.has(b.id))b.remove()
}
button('indicators','ma','chart-spline','显示或隐藏均线','均线',()=>{showMA=!showMA;render()})
button('indicators','volume','chart-column','成交量 · 开启时切至 180 根','成交量',()=>{showVolume=!showVolume;if(showVolume)amount=180;render()})
for(const n of [180,200,220])button('amounts','n'+n,'','显示 '+n+' 根'+(n===180?'，含成交量':''),String(n),()=>{amount=n;showVolume=n===180;render()})
button('headActions','home','focus','回到当前行情位置','回到当前',()=>render())
button('headActions','keys','keyboard','操作说明与快捷键','',()=>{pause();$('guide').showModal()})
button('headActions','full','maximize','进入全屏','',async()=>{
 try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{notify('浏览器未允许全屏')}
})
document.onfullscreenchange=()=>label($('full'),document.fullscreenElement?'minimize':'maximize',document.fullscreenElement?'退出全屏':'进入全屏')
$('guide').innerHTML='<section><h3>回放操作</h3><p>空格　播放 / 暂停<br>↑ / ↓　上一根 / 下一根<br>R　展开或收起记录<br>← / →　对比三种布局<br>Esc　取消绘图或收起记录</p><p>拖动图表查看历史。「回到当前」定位至已揭示的最后一根。选择绘图工具后也可用方向键移动，回车落点。</p><p>FB 历史日线 · 美东时间 · 价格单位为美元。按收盘日推进，遇到实际成交自动暂停。记录和绘图刷新后清空。</p><div><button class="primary">知道了</button></div></section>'
$('guide').querySelector('button').onclick=()=>$('guide').close()
$('lock').innerHTML=icon('lock-keyhole',12)
for(const [id,g,t] of [['cursor','crosshair','十字光标与平移'],['line','trending-up','趋势线'],['level','minus','水平线'],['text','type','图上文字'],['ruler','ruler','测量区间']])button('tools',id,g,t,'',()=>setTool(id))
divider('tools')
button('tools','undo','undo-2','撤销绘图','',()=>transfer(drawings,future))
button('tools','redo','redo-2','重做绘图','',()=>transfer(future,drawings))
divider('tools')
button('tools','hide','eye-off','隐藏或显示绘图','',()=>{hidden=!hidden;chart.schedule()})
button('buttons','reset','rotate-ccw','回到回放起点','',()=>go(start))
divider('buttons')
button('buttons','prev','step-back','上一根（↑）','',()=>go(cursor-1))
button('buttons','play','play','播放（空格）','',play)
button('buttons','next','step-forward','下一根（↓）','下一根',()=>go(cursor+1))
button('buttons','speed','','切换回放速度','1×',()=>{
 speed=speed===1?2:speed===2?.5:1
 $('speed').textContent=speed+'×'
 if(timer){pause();play()}
})
divider('buttons')
button('buttons','nextDeal','skip-forward','跳到下一笔成交','下一笔',()=>go(nextIndex()))
button('records','snapshot','camera','下载当前图表快照（PNG）','快照',async()=>{
 pause()
 const img=chart.chart.takeScreenshot(), ctx=img.getContext('2d')
 const svg=$('layer').cloneNode(true)
 svg.setAttribute('font-size',13)
 const overlay=new Image()
 overlay.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg))
 await overlay.decode()
 ctx.scale(img.width/$('canvas').clientWidth,img.height/$('canvas').clientHeight)
 ctx.drawImage(overlay,0,0)
 ctx.fillStyle='#e2ebfa';ctx.font='13px sans-serif'
 ctx.fillText('FB  /  日线    '+$('date').textContent+' 美东    '+$('cut').textContent.replace('查看',''),15,25)
 for(const tag of $('marks').children){
  ctx.fillStyle=getComputedStyle(tag).backgroundColor;ctx.fillRect(tag.offsetLeft,tag.offsetTop,tag.offsetWidth,24)
  ctx.fillStyle=getComputedStyle(tag).color;ctx.fillText(tag.textContent,tag.offsetLeft+6,tag.offsetTop+16)
 }
 const link=document.createElement('a')
 link.href=img.toDataURL();link.download='FB-'+bars[cursor].time+'.png';link.click()
})
divider('records')
button('records','record','notebook-pen','复盘记录（R）','复盘记录',()=>toggle(!expanded)).setAttribute('aria-controls','notes')
button('switch','back','chevron-left','上一个布局（←）','',()=>change(-1))
$('switch').insertAdjacentHTML('beforeend','<span id="variant"></span>')
button('switch','forward','chevron-right','下一个布局（→）','',()=>change(1))
document.addEventListener('keydown',e=>{
 if(e.target.matches('input,textarea,[contenteditable]')||document.querySelector('dialog[open]')||e.ctrlKey||e.metaKey||e.altKey)return
 const key=e.key
 if(tool!=='cursor'&&(key.startsWith('Arrow')||key==='Enter')){
  e.preventDefault()
  const [j,p]=selection||[cursor-8,bars[cursor-8].close]
  if(key==='Enter')draw(j,p)
  else selection=[Math.max(0,Math.min(cursor,j+Number(key==='ArrowRight')-Number(key==='ArrowLeft'))),p+(Number(key==='ArrowUp')-Number(key==='ArrowDown'))*.2]
  chart.schedule();return
 }
 const action={ArrowLeft:()=>change(-1),ArrowRight:()=>change(1),ArrowUp:()=>go(cursor-1),ArrowDown:()=>go(cursor+1),r:()=>toggle(!expanded),' ':play,Escape:()=>{if(tool!=='cursor')setTool('cursor');else if(expanded)toggle(false)}}[key]
 if(action){e.preventDefault();action()}
})
window.addEventListener('resize',()=>render(!document.fullscreenElement,true))
setTool('cursor')
render(true)
if(scene==='replay')play()
