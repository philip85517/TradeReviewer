'use client';
import { previewReturn } from '../../lib/navigation/library-preview-bridge';
import {useEffect,useLayoutEffect,useRef,useState,useCallback,useMemo,useSyncExternalStore} from 'react';
import {useRoomShell, type Room} from '../shell/app-shell';
import {missingDetailText,missingReasonText} from './missing-reasons';
import {LinkedRoomRail} from '../room-navigation';
import type {Period} from './display-contract';
import {catalogIdentity} from './display-contract';
import type {FullDetail,FullCatalogItem} from '../../lib/home/full-contracts';
import {fullRead,searchFull,detailFull,fullPositionTarget,fullLibraryParameters,type FullLibrarySource} from './full-client';
import {useFullHome,fullHomeRequest,FULL_CONTEXT_KEY} from './full-state';
import {MetricCards} from './metric-cards';
import {PerformanceChart,type PerformanceChartHandle} from './performance-chart';
import {FullCalendarPanel} from './full-calendar';
import {useFullCalendar} from './use-full-calendar';
import {PeriodSelector,shanghaiCivilDate} from './period-selector';
import {Holdings} from './holdings';
import {HeaderControls,FilterChips,type SavedSearch} from './sections/header-controls';
import {FullHistoryPanel} from './full-history';
import {FullContributionPanel} from './full-contribution';
import {FullDetailPanel} from './full-detail';
import './homepage-preview.css';
import './sections/full-mock.css';
import './business-pairing-confirmation.css';
function homeTriggerFocus(trigger:HTMLElement) {
 const holdingsTable=trigger.closest<HTMLElement>('.hp-holdings-table');
 return {
  id: trigger.dataset.homeReview ?? trigger.dataset.homeObject,
  review: !!trigger.dataset.homeReview,
  label: trigger.getAttribute('aria-label') ?? trigger.textContent,
  source: trigger.closest('.hp-contribution') ? 'contribution-heading' :
   trigger.closest('.hp-holdings') ? 'holdings-heading' : 'performance-heading',
  segment: trigger.dataset.contributionSegment,
  holdingsScrollLeft: holdingsTable?.scrollLeft,
 };
}
function restoreHomeFocus(focus:ReturnType<typeof homeTriggerFocus> | string | undefined) {
 const anchor:Partial<ReturnType<typeof homeTriggerFocus>> | undefined=typeof focus==='string' ? {label:focus} : focus;
 const contribution=anchor?.source==='contribution-heading';
 const controls=Array.from(document.querySelectorAll<HTMLElement>(contribution ? '.hp-contribution button' : 'button,a'));
 const match=controls.find(control=>anchor?.id
  ? anchor.review ? control.dataset.homeReview===anchor.id : control.dataset.homeObject===anchor.id && (!contribution || control.dataset.contributionSegment===anchor.segment)
  : (control.getAttribute('aria-label') ?? control.textContent)===anchor?.label);
 const target=contribution && anchor?.id && anchor.segment && !match?.getClientRects().length
  ? controls.find(control=>control.dataset.homeObject===anchor.id && !control.dataset.contributionSegment)
  : match;
 const left=anchor?.holdingsScrollLeft;
 if(anchor?.source==='holdings-heading' && typeof left==='number' && Number.isFinite(left)){
  const table=target?.closest<HTMLElement>('.hp-holdings-table');
  if(table)table.scrollLeft=left;
 }
 (target ?? document.getElementById(anchor?.source ?? 'performance-heading'))?.focus({preventScroll:true});
}

function accountDisplayLabels(source:{id:string;name:string}[]){
 return source.map(account=>{
  const same=source.filter(other=>other.name===account.name);
  if(same.length<2)return {...account,fullLabel:account.name};
  const identifier=(id:string)=>id.slice(id.indexOf(':')+1),value=identifier(account.id);
  let compact=value;
  if(value.length>8){
   const peers=same.filter(other=>other.id!==account.id).map(other=>identifier(other.id));
   const prefix=Math.max(0,...peers.map(peer=>{let n=0;while(n<value.length&&n<peer.length&&value[n]===peer[n])n++;return n;}));
   const start=Math.max(0,prefix-1);let end=Math.min(value.length,prefix+1);
   while(end<value.length&&peers.some(peer=>peer.slice(start,end)===value.slice(start,end)))end++;
   compact=peers.some(peer=>peer.slice(start,end)===value.slice(start,end))?value.slice(-6):value.slice(start,end)+(end<value.length?'…':'');
  }
  const broker=account.name.replace(/[（(].*$/,'').trim();
  return {...account,name:`${broker} · ${compact}`,fullLabel:`${account.name} · ${compact}`};
 }).map((account,_,labels)=>{
  // A short broker label can collide across different account groups.
  const matches=labels.filter(other=>other.name===account.name);
  if(matches.length===1)return account;
  const number=matches.map(other=>other.id).sort().indexOf(account.id)+1;
  return {...account,name:`${account.name} #${number}`,fullLabel:`${account.fullLabel} #${number}`};
 });
}
function readSavedSearch():SavedSearch|undefined {
 try {
  if(typeof window==='undefined')return;
  const entry=window.history.state?.tradeHomePosition;
  // A deep link has its own scope. Only the library's plain return URL needs the session fallback.
  const saved=entry?.href===window.location.href ? entry.search
   : new URLSearchParams(window.location.search).has('state') ? undefined
   : JSON.parse(sessionStorage.getItem(FULL_CONTEXT_KEY)??'null')?.search;
  if(typeof saved?.query==='string'&&typeof saved.open==='boolean')return saved;
 }catch{/* Storage may be unavailable. */}
}
const subscribeOnce=()=>()=>{};
function useSavedSearch(){
 // Freeze the return context before the first successful read consumes it.
 const [saved]=useState(readSavedSearch);
 return useSyncExternalStore(subscribeOnce,()=>saved,()=>undefined);
}
function useDisplayRequest(request:Parameters<typeof fullHomeRequest>[0]){
 return useMemo(()=>fullHomeRequest(request),[request]);
}
function useAccountLabels(accounts:Parameters<typeof accountDisplayLabels>[0]|undefined){
 return useMemo(()=>accountDisplayLabels(accounts??[{id:'all',name:'全部实盘账户'}]),[accounts]);
}
export function FullHomepage() {
 const state=useFullHome(),{result,pending,error,change}=state,view=result?.core??null,request=useDisplayRequest(state.request);
 const calendar=useFullCalendar(result);
 const unavailableReason=!view&&!pending?'首页尚未就绪，暂无可用的已发布结果':undefined;
 const accounts=useAccountLabels(view?.accounts);
 const marketAccounts=accounts.filter(a=>a.id==='all'||!result||result.request.selection.market==='all'||result.accountIdsByMarket[result.request.selection.market].includes(a.id));
 const marketPending=state.marketPending;
 const repairButton=useRef<HTMLButtonElement>(null);
 // The temporary read action can disappear on cancel or when the read finishes.
 const restoreRepairOnRemoval=useCallback((button:HTMLButtonElement|null)=>{
  if(!button)return;
  return ()=>{
   if(button.ownerDocument.activeElement===button)repairButton.current?.focus({preventScroll:true});
  };
 },[]);
 const [slowPending,setSlowPending]=useState(false);
 if(!pending&&slowPending)setSlowPending(false);
 useLayoutEffect(()=>{if(!pending)return;const timer=setTimeout(()=>setSlowPending(true),500);return()=>clearTimeout(timer);},[pending]);
 const searchContext=useRef({query:'',open:false}),restoredSearch=useSavedSearch();
 const rememberSearch=useCallback((value:{query:string;open:boolean})=>{
  const previous=searchContext.current;
  searchContext.current=value;
  // A dismissed or edited search must not reappear on reload of this entry.
  if(!previous.open||(value.open&&previous.query===value.query))return;
  const entry={...window.history.state};
  if(entry.tradeHomePosition?.href!==window.location.href||!entry.tradeHomePosition.search?.open)return;
  delete entry.tradeHomePosition;
  window.history.replaceState(entry,'');
 },[]);
 const [searchOpen,setSearchOpen]=useState(false),[periodOpen,setPeriodOpen]=useState(false),[draft,setDraft]=useState({from:request.period.from,to:request.period.to});
 const [query,setQuery]=useState(request.query),composing=useRef(false),typed=useRef(false),[compositionEnd,setCompositionEnd]=useState(0);
 const [appliedQuery,setAppliedQuery]=useState(request.query);
 if(appliedQuery!==request.query){setAppliedQuery(request.query);setQuery(request.query);}
 const [detail,setDetail]=useState<FullDetail|null>(null),[detailPending,setDetailPending]=useState(false),[detailError,setDetailError]=useState<string|null>(null),detailControl=useRef<AbortController|null>(null),origin=useRef<{trigger:HTMLElement;focus:ReturnType<typeof homeTriggerFocus>;scroll:number;librarySource:FullLibrarySource}|null>(null);
 const reviewControl=useRef<AbortController|null>(null);
 const [reviewPending,setReviewPending]=useState(false);
 const chartRef=useRef<PerformanceChartHandle|null>(null);
 const shell=useRoomShell({
  current:'home',
  inert:!!detail||searchOpen,
  hrefForRoom(room){
   if(room!=='library'||typeof window==='undefined')return;
   return previewReturn(window.location.search)??undefined;
  },
  onSelect(room:Room,trigger:HTMLAnchorElement){
   reviewControl.current?.abort();
   if(room==='home'){
    const heading=document.getElementById('performance-heading');
    heading?.scrollIntoView({block:'start'});
    heading?.focus({preventScroll:true});
    return;
   }
   if(room==='library'){
    const target=previewReturn(window.location.search);
    if(target)shell.push(target);
    else openLibrary(trigger);
    return;
   }
   shell.push(room === 'strategy' ? '/strategy' : `/trades?view=${room}`);
  },
 });
 useEffect(()=>{if(!typed.current||composing.current||detail||detailPending||searchOpen||query===request.query)return;const timer=setTimeout(()=>{typed.current=false;change({query});},300);return()=>clearTimeout(timer);},[query,request.query,change,compositionEnd,detail,detailPending,searchOpen]);
 const searchItems=useRef(new Map<string,FullCatalogItem>());
 useEffect(()=>{searchItems.current.clear();},[result?.releaseId]);
 const releaseId=result?.releaseId;
 const search=useCallback(async(query:string,signal:AbortSignal)=>{if(!releaseId)throw new Error("首页尚未就绪");const value=await searchFull(releaseId,query,signal);if(signal.aborted)return [];for(const item of value.items)searchItems.current.set(item.id,item);return value.items.map(item=>({...item,identity:catalogIdentity(item),assetType:item.assetType==='stock'?'股票':item.assetType==='etf'?'ETF':item.assetType??'未知'}));},[releaseId]);
 const openDetail=async(id:string,trigger:HTMLElement,librarySource:FullLibrarySource='current')=>{if(!result)return;reviewControl.current?.abort();detailControl.current?.abort();const c=new AbortController();detailControl.current=c;trigger.dataset.homeObject=id;origin.current={trigger,focus:homeTriggerFocus(trigger),scroll:window.scrollY,librarySource};setDetailPending(true);setDetailError(null);try{const item=searchItems.current.get(id)??result.core.holdings.rows.find(item=>item.id===id)??result.contribution.rows.find(item=>item.id===id);if(!item)throw new Error('当前版本没有该对象，请重新读取首页');const d=await detailFull(result.releaseId,fullPositionTarget(item,result.request),c.signal);if(!c.signal.aborted)setDetail(d);}catch(e){if(!c.signal.aborted)setDetailError(e instanceof Error?e.message:'详情读取失败');}finally{if(!c.signal.aborted)setDetailPending(false);}};
 const closeDetail=()=>{detailControl.current?.abort();setDetail(null);setDetailPending(false);const saved=origin.current;requestAnimationFrame(()=>{if(saved){window.scrollTo(0,saved.scroll);const search=document.querySelector('.hpm-search-dialog');const target=search?Array.from(search.querySelectorAll<HTMLElement>('[data-home-object]')).find(e=>e.dataset.homeObject===saved.focus.id)??search.querySelector<HTMLElement>('input'):saved.trigger.isConnected?saved.trigger:document.querySelector<HTMLElement>(saved.focus.source==='contribution-heading'?'#contribution-heading':'#holdings-heading');target?.focus({preventScroll:true});}});};
 const openLibrary=(trigger:HTMLElement,id?:string,date?:string,gap=false,reviewItem?:FullCatalogItem)=>{
  if(!result){shell.push('/trades');return;}
  const item=reviewItem??detail?.items.find(i=>i.id===id);
  const accounts=item?[item.accountId]:result.request.selection.accountId==='all'?marketAccounts.filter(a=>a.id!=='all').map(a=>a.id):[result.request.selection.accountId];
  const scroll=origin.current&&detail?origin.current.scroll:window.scrollY;
  const baseFocus=detail&&origin.current?origin.current.focus:homeTriggerFocus(trigger);
  const focus=date?{...baseFocus,chart:{date,gap}}:baseFocus;
  // The single-use session context handles explicit returns. Back/Forward can revisit this entry many times.
  const list=searchContext.current.open?origin.current?.trigger.closest('.hpm-search-results'):null;
  const search={...searchContext.current,selectedId:searchContext.current.open?id:undefined,scrollTop:list?.scrollTop};
  const tradeHomePosition={href:window.location.href,scroll,focus,search};
  window.history.replaceState({...window.history.state,tradeHomePosition},'');
  const params=fullLibraryParameters(result.request,accounts,item,date,detail?origin.current?.librarySource:undefined);
  if(reviewItem&&id){
   // The open position can predate the entire performance window.
   params.set('rangeMode','all');
   params.delete('from');params.delete('to');
   params.set('holdingId',id);
   params.set('holdingVersion',result.releaseId);
  }
  const libraryHref=`/trades?${params}`;
  sessionStorage.setItem(FULL_CONTEXT_KEY,JSON.stringify({libraryHref,calendar:calendar.active,request:result.request,memories:state.memories.current,scroll,search,focus}));
  shell.push(libraryHref);
 };
 useLayoutEffect(()=>()=>reviewControl.current?.abort(),[result,pending]);
 const openReview=async(id:string,trigger:HTMLButtonElement)=>{
  const row=result?.core.holdings.rows.find(item=>item.id===id);
  if(!result||!row||pending)return;
  reviewControl.current?.abort();
  const controller=new AbortController();
  reviewControl.current=controller;
  detailControl.current?.abort();setDetailPending(false);setReviewPending(true);
  setDetailError(null);
  try{
   const data=await detailFull(result.releaseId,fullPositionTarget(row,result.request),controller.signal);
   if(controller.signal.aborted||!trigger.isConnected||trigger.dataset.homeReview!==id)return;
   const [item]=data.items;
   if(data.releaseId!==result.releaseId||data.holding?.id!==id||data.items.length!==1||!item.open||item.accountId!==row.accountId||item.market!==row.market)throw new Error('持仓已变化，请刷新首页后重新选择');
   openLibrary(trigger,id,undefined,false,item);
  }catch(error){
   if(!controller.signal.aborted)setDetailError(error instanceof Error?error.message:'持仓读取失败，请重试');
  }finally{
   if(reviewControl.current===controller)setReviewPending(false);
  }
 };
 const exported=async()=>{if(!result)return;try{const csv=await fullRead<string>('full-export',{request:result.request,version:result.releaseId});const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='holdings.csv';a.click();URL.revokeObjectURL(url);}catch(e){setDetailError(e instanceof Error?e.message:'导出失败');}};
 const restoredOnMount=useRef(false);
 useEffect(()=>{
  if(!result||restoredOnMount.current)return;
  restoredOnMount.current=true;
  const href=window.location.href;
  const entry=window.history.state?.tradeHomePosition;
  let position=entry?.href===href?entry:undefined;
  try{
   const saved=JSON.parse(sessionStorage.getItem(FULL_CONTEXT_KEY)??'null');
   if(saved?.scroll!==undefined){
    sessionStorage.removeItem(FULL_CONTEXT_KEY);
    if(!saved.request||JSON.stringify(saved.request)===JSON.stringify(result.request))position??=saved;
   }
  }catch{/* History restoration also works without session storage. */}
  if(!Number.isFinite(position?.scroll))return;
  requestAnimationFrame(()=>{
   if(window.location.href!==href)return;
   window.scrollTo(0,position.scroll);
   if(position.search?.open)return;
   const chart=position.focus?.chart;
   if(chart){
    if(!chartRef.current?.focusDate(chart))document.getElementById('performance-heading')?.focus({preventScroll:true});
   }else restoreHomeFocus(position.focus);
  });
 },[result]);
 const missingReasons=result?[...result.core.reasons,...result.history.coverage.reasons,...result.contribution.coverage.reasons]:[];
 const missingText=missingReasonText(missingReasons);
 const missingPartial = result?.core.metrics.currentMarketValue.partial;
 const missingDetail = missingPartial
  ? missingDetailText(
    missingPartial.missing,
    Math.max(0, missingPartial.coverage.total - missingPartial.coverage.available),
    missingReasons,
   )
  : '';
 const failureText = error
  ? (/503|服务暂不可用|unavailable|temporar/i.test(error) ? '服务暂不可用' : /超时|timeout/i.test(error) ? '读取超时' : '读取失败')
  : '';
 const readStatusText = error
  ? `${view?'新选择未应用，仍显示原范围。':''}${failureText}，请稍后重试。`
  : [state.repairMessage, missingText ? `${missingDetail || '仍缺' + missingText}。未知值不计作零。` : ''].filter(Boolean).join('。');
 const canLocateRepair=!!view&&!!missingText&&!pending&&!state.repairing;
 const locateRepair=useCallback(()=>{
  requestAnimationFrame(()=>{
   const button=repairButton.current;
   if(!button||button.getAttribute('aria-disabled')==='true')return;
   button.scrollIntoView({block:'center',inline:'nearest'});
   button.focus({preventScroll:true});
  });
 },[]);
 // A publication's business date is the effective data watermark, not the
 // user's Shanghai civil date. Keep those contracts separate so shortcuts,
 // calendar navigation and future-day feedback do not move back a day.
 const today=result ? shanghaiCivilDate() : request.period.to;
 const effectiveCutoff=result
  ? (result.manifest.businessDate < today ? result.manifest.businessDate : today)
  : null;
 const historyToday=result?.manifest.businessDate??today;
 const range=state.request.historyRange;
 const applyPeriod=(period:Period)=>{setPeriodOpen(false);change({period});};
  return <div className="hp-preview hpm-complete" data-home-source="real" data-home-ready={!!view} data-home-version={result?.releaseId} data-home-pending={pending}>
    <div className="hp-canvas" inert={!!detail||searchOpen}>
      {!shell.shared&&<LinkedRoomRail current="home" onLibrary={e=>{
        const target=previewReturn(window.location.search);
        if(target) shell.push(target);
        else openLibrary(e.currentTarget);
      }}/>}
      <div className="hp-workspace"><header className="hp-page-header"><h1>我的交易室</h1><div className="hp-scope" aria-label="市场范围">{([['all','全部'],['CN','A股'],['HK','港股'],['US','美股']] as const).map(([market,label])=><button type="button" key={market} aria-pressed={request.market===market} onClick={()=>{if(pending||request.market!==market)state.change({market});}}>{label}</button>)}</div><HeaderControls showNativeCurrency request={request} accounts={accounts} accountOptions={marketAccounts} instruments={[]} onSearch={releaseId?search:undefined} retryInitialRead={releaseId?undefined:state.reload} detailOpen={!!detail} initialSearch={restoredSearch} onSearchContextChange={rememberSearch} capabilities={result?{...result.capabilities,assetTypeValues:['股票','ETF']}:undefined} pending={pending} error={error}  onChange={state.change} onOpenInstrument={openDetail} onSearchOpenChange={setSearchOpen}/><time className="hpm-updated" dateTime={result?.manifest.asOf}>{result?new Date(result.manifest.asOf).toLocaleTimeString("zh-CN",{timeZone:"Asia/Shanghai",hour:"2-digit",minute:"2-digit"})+" 更新":""}</time></header>
      <main className="hp-main"><FilterChips request={request} pending={pending} onChange={state.change}/><section className="hp-performance" aria-labelledby="performance-heading"><div className="hp-section-toolbar"><h2 id="performance-heading" tabIndex={-1}>当前表现</h2><PeriodSelector applied={request.period} draft={draft} open={periodOpen} pending={pending} error={null} showLastThreeMonths today={today} effectiveCutoff={effectiveCutoff} allRange={view?.dataRange??null} onDraftChange={setDraft} onOpenChange={open=>{if(open)setDraft({from:request.period.from,to:request.period.to});setPeriodOpen(open);}} onApply={applyPeriod}/></div>
        {view?<MetricCards view={view} status={{kind:'ready'}} onLocateRepair={canLocateRepair?locateRepair:undefined}/>:<MetricCards view={null} placeholderCurrency="CNY" status={pending?{kind:'pending',reason:'读取中'}:{kind:'error',reason:unavailableReason!}}/>}
        <FullCalendarPanel {...calendar} active={!!result&&calendar.active} pending={pending||calendar.pending}
          period={request.period} today={today} allRange={view?.dataRange??null} onPeriod={applyPeriod}>
          <PerformanceChart chartRef={chartRef} interactionKey={JSON.stringify([request.market,request.accountId,request.period,request.filters])} series={view?.series??null} reportCurrency="CNY" summaryIncomplete={view?.metrics.net.value === null} onOpenDateTrades={(date,trigger,gap)=>openLibrary(trigger,undefined,date,gap)} unavailableReason={!view?(pending?'图表加载中…':'首页尚未就绪，图表暂不可用'):undefined}/>
        </FullCalendarPanel>
      </section>
      <div className="hp-read-status" aria-live="polite" aria-busy={pending||state.repairing}>
        {pending&&(!view||slowPending)&&!state.repairing&&<div role="status" className={marketPending?'hp-performance-chart__sr-only':undefined}>
          <span>{view?'更新中，仍显示上次完整结果':'正在读取首页完整结果…'}</span>
          <button onClick={state.cancel}>取消读取</button>
        </div>}
        {(!pending||marketPending||state.repairing)&&(error||!!missingText||state.repairMessage)&&
          <div className={error?'hp-read-error':state.repairing?'':'hp-read-warning'}>
            <span>{readStatusText}</span>
            {state.repairing&&pending&&slowPending&&<button ref={restoreRepairOnRemoval} onClick={state.cancel}>取消读取</button>}
            {view&&missingText?<button ref={repairButton} type="button" className="hp-repair"
              onKeyDown={event=>{if(event.key==='Enter'&&event.repeat)event.preventDefault();}}
              aria-disabled={pending||state.repairing}
              onClick={()=>{if(!pending&&!state.repairing)void state.repair();}}>
              <span>{state.repairing?'后台处理中':'一键修复'}</span>
            </button>:<button onClick={state.reload}>重新读取</button>}
          </div>}
      </div>
      <Holdings view={view} query={query} onQuery={value=>{typed.current=true;setQuery(value);}} onComposition={value=>{composing.current=value;if(!value)setCompositionEnd(n=>n+1);}} onChange={state.change} onDetail={openDetail} onReview={openReview} accountLabels={accounts} onExport={exported} pending={pending||reviewPending||detailPending} unavailableReason={unavailableReason}/>
      {result&&<><FullHistoryPanel request={request} range={range} history={result.history} today={historyToday} firstYear={result.historyBounds.fromYear} onRangeChange={historyRange=>state.load({...result.request,historyRange})}/><FullContributionPanel accountOptions={accounts} request={request} historyRange={range}
        reading={!!state.contributionRequest && pending && slowPending}
        retrySelection={error ? state.contributionRequest : null} currentNet={view?.metrics.net??null} data={result.contribution} selection={result.request.contribution} onSelection={state.contribution} onMarketChange={market=>state.change({market})} onOpenInstrument={(id,trigger)=>openDetail(id,trigger,result.request.contribution.mode==='historical'?'historical-contribution':'current')}/></>}
      {!result&&<><section className="hp-history" aria-busy={pending} aria-label={pending?"历史统计加载中":"历史统计暂不可用"}><div className="hp-history-heading"><h2>历史已平仓</h2></div><div className="hp-history-metrics">{['已平仓净盈亏','已平仓回合','范围胜率','费用（已扣除）'].map(label=><div key={label} className="hp-history-card"><span>{label}</span><strong>—</strong></div>)}</div><div className="hp-history-chart">{!pending&&<p className="hp-history-empty">尚未就绪，历史统计暂不可用</p>}</div></section><section className="hp-contribution" aria-busy={pending} aria-label={pending?"贡献加载中":"贡献暂不可用"} style={{minHeight:620}}><div className="hp-contrib-heading"><h2>当前期间贡献</h2></div>{!pending&&<div className="hp-contrib-feedback">尚未就绪，贡献暂不可用</div>}</section></>}
      </main></div>
    </div>
    {(detailPending||reviewPending||detailError)&&<div className="hp-read-status" role="status">{reviewPending?'正在读取持仓…':detailPending?'正在读取详情…':detailError}<button onClick={()=>{reviewControl.current?.abort();detailControl.current?.abort();setDetailPending(false);setDetailError(null);}}>关闭</button></div>}
    {detail&&<FullDetailPanel detail={detail} accountName={(()=>{const a=accounts.find(a=>a.id===detail.items[0]?.accountId);return a?.fullLabel??a?.name;})()} onClose={closeDetail} onPairingSaved={()=>void state.followPublication()} onLibrary={trigger=>openLibrary(trigger,detail.items[0]?.id)}/>}
  </div>;
}
