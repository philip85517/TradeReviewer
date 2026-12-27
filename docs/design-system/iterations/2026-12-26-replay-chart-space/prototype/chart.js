const L=LightweightCharts
const teal='#1dbc9e', red='#f26370'
// Use real OHLC and the chart's own time/price projection. Round only in
// bitmap space. Leave at least one CSS pixel even where bar centers round down.
function spacedCandles(){
 let view
 const renderer={
  draw(target,toY){
   if(!view?.visibleRange)return
   target.useBitmapCoordinateSpace(({context:ctx,horizontalPixelRatio:dx,verticalPixelRatio:dy})=>{
    const {from,to}=view.visibleRange
    const wick=Math.max(1,Math.floor(dx))
    let width=Math.max(wick,Math.min(Math.floor(view.barSpacing*dx)-Math.ceil(dx),Math.round(view.barSpacing*.8*dx)))
    if((width-wick)%2)width--
    const coord=p=>Math.round(toY(p)*dy)
    for(const {x,originalData:b} of view.bars.slice(from,to)){
     const center=Math.round(x*dx)
     const top=coord(b.high),bottom=coord(b.low),open=coord(b.open),close=coord(b.close)
     ctx.fillStyle=b.close>=b.open?teal:red
     ctx.fillRect(center-Math.floor(wick/2),top,wick,bottom-top+1)
     ctx.fillRect(center-Math.floor(width/2),Math.min(open,close),width,Math.abs(close-open)+1)
    }
   })
  }
 }
 return {
  defaultOptions:()=>({...L.customSeriesDefaultOptions,color:teal}),
  renderer:()=>renderer,update:v=>{view=v},
  isWhitespace:b=>b.close===undefined,priceValueBuilder:b=>[b.high,b.low,b.close]
 }
}
export function makeChart(host,bars,events) {
 let tickEdge=0, tickGap=0
 const indices=new Map(bars.map((b,j)=>[b.time,j]))
 const tick=(d,t)=> Math.abs(indices.get(d)-tickEdge)<tickGap ? ' ' : t===0?d.slice(0,4)+'年':t===1?Number(d.slice(5,7))+'月':d.slice(5).replace('-','/')
 const chart=L.createChart(host,{
  layout:{background:{type:'solid',color:'#0c1421'},textColor:'#93a3ba',fontSize:12,fontFamily:'Inter, -apple-system, Arial, sans-serif',attributionLogo:true},
  grid:{vertLines:{color:'#172335'},horzLines:{color:'#1b2739'}},
  crosshair:{mode:0,vertLine:{color:'#8091ac',style:2,labelBackgroundColor:'#344963'},horzLine:{color:'#8091ac',style:2,labelBackgroundColor:'#344963'}},
  localization:{locale:'zh-CN',timeFormatter:d=>String(d),
   tickmarksPriceFormatter:values=>values.map(v=>bars[i]&&Math.abs(v-bars[i].close)*ratio*pitch<19?' ':v.toFixed(2))},
  rightPriceScale:{minimumWidth:84,scaleMargins:{top:0,bottom:0},borderColor:'#233147',autoScale:true},
  timeScale:{minimumHeight:28,rightOffset:4,borderColor:'#233147',shiftVisibleRangeOnNewBar:false,minBarSpacing:2,fixLeftEdge:true,tickMarkFormatter:tick},
  handleScale:false,handleScroll:{mouseWheel:false,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},kineticScroll:{mouse:false,touch:false}
 })
 let low=0,high=100,ratio,pitch,visible,i=-1,vol=false,ma=true,price=null,frame=0,primaryWidth=0,baseHeight=0
 const axis=chart.timeScale()
 const candles=chart.addCustomSeries(spacedCandles(),{priceLineStyle:2,priceLineWidth:1,autoscaleInfoProvider:()=>({priceRange:{minValue:low,maxValue:high}})})
 const avgs=[5,20,60].map((days,k)=>({days,color:['#f2b75b','#669fff','#b48aef'][k],data:bars.map((b,j)=>j+1<days?{time:b.time}:{time:b.time,value:bars.slice(j-days+1,j+1).reduce((s,x)=>s+x.close,0)/days})}))
 for(const a of avgs)a.line=chart.addSeries(L.LineSeries,{priceLineVisible:false,lastValueVisible:false,color:a.color,lineWidth:1,crosshairMarkerVisible:false,autoscaleInfoProvider:()=>null})
 const volume=chart.addSeries(L.HistogramSeries,{priceScaleId:'vol',priceFormat:{type:'volume'},priceLineVisible:false,lastValueVisible:false})
 volume.priceScale().applyOptions({scaleMargins:{top:.855,bottom:0}})
 const size=()=>axis.width()
 const h=()=>chart.panes()[0].getHeight()
 function range(left,right){
  const sel=bars.slice(Math.max(0,left),right+1)
  return [Math.min(...sel.map(b=>b.low)),Math.max(...sel.map(b=>b.high))]
 }
 function update(state){
  const {cursor,amount,showMA,showVolume,position,baseW,baseH}=state
  const changed=i!==cursor
  i=cursor;vol=showVolume;ma=showMA
  chart.resize(host.clientWidth,host.clientHeight,true)
  const view=bars.slice(0,i+1)
  if(changed){
   candles.setData(view)
   volume.setData(view.map(b=>({time:b.time,value:b.volume,color:b.close>=b.open?'#165548':'#60313e'})))
  }
  volume.applyOptions({visible:vol})
  for(const a of avgs){if(changed)a.line.setData(a.data.slice(0,i+1));a.line.applyOptions({visible:ma})}
  const w=size(),height=h()
  primaryWidth=baseW-(host.clientWidth-w);baseHeight=baseH-(host.clientHeight-height)
  if(!ratio||state.reset)ratio=Math.min(4.17,(baseHeight-106)/(primaryWidth/204*24.9))
  pitch=primaryWidth/(amount+4)
  // Keep the chart's price-to-bar ratio identical while a record panel opens.
  const free=height-(vol?height*.15:0)-96
  const [min,max]=range(i-amount+1,i)
  pitch=Math.min(pitch,free/(ratio*(max-min)))
  visible=Math.min(amount,Math.floor(w/pitch-4+0.0001))
  if(visible===amount&&w/pitch>amount+4.001)visible=Math.floor(w/pitch-4)
  const px=ratio*pitch
  const gap=height/px
  const lo=max-(height-65)/px,hi=min-(vol?height*.15+30:30)/px
  if(!Number.isFinite(low)||low===0||Math.abs(gap-(high-low))>1e-7||low<lo||low>hi)low=(lo+hi)/2
  high=low+gap
  const end=i-position
  const right=end+4
  tickEdge=right-w/pitch+1
  tickGap=22/pitch
  chart.applyOptions({localization:{locale:'zh-CN'}})
  axis.setVisibleLogicalRange({from:tickEdge,to:right})
  candles.applyOptions({color:bars[i].close>=bars[i].open?teal:red,priceLineColor:bars[i].close>=bars[i].open?teal:red})
  if(price) {candles.removePriceLine(price);price=null}
  if(state.fill?.side==="buy"&&Math.abs(bars[i].close-state.fill.price)*px>3)price=candles.createPriceLine({price:state.fill.price,title:'',color:'#dda951',lineWidth:1,lineStyle:2,axisLabelVisible:false})
  schedule()
 }
 function measure(){
  const r=axis.getVisibleLogicalRange()
  if(!r)return {}
  return {w:size(),h:h(),pitch:size()/(r.to-r.from+1),y:Math.abs(candles.priceToCoordinate(80)-candles.priceToCoordinate(81)),last:axis.logicalToCoordinate(i),from:r.from,to:r.to,visible:Math.min(i,Math.floor(r.to+.001))-Math.max(0,Math.ceil(r.from-.001))+1}
 }
 function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>events.paint?.(measure()))}
 axis.subscribeVisibleLogicalRangeChange(schedule)
 chart.subscribeCrosshairMove(e=>events.hover?.(e.logical!=null&&e.logical<=i&&e.logical>=0?e.logical:i))
 let down
 host.addEventListener('pointerdown',e=>{down=[e.clientX,e.clientY]},true)
 host.addEventListener('click',e=>{
  if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>4)return
  const rect=host.getBoundingClientRect(), x=e.clientX-rect.left, y=e.clientY-rect.top
  const j=axis.coordinateToLogical(x)
  if(x<size()&&y<h()&&j!=null&&j>=0&&j<=i)events.click?.(j,candles.coordinateToPrice(y))
 },true)
 return {chart,update,measure,avgs,xy:(j,p)=>[axis.logicalToCoordinate(j),candles.priceToCoordinate(p)],schedule}
}
