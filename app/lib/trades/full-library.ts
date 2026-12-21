import {normalizeTradeLibraryBrowseState} from './library-browse-state';
import {tradeExecutionTradingDate,type TradeLibraryEntry} from './library';
/** Keep whole review episodes that have actual activity in the inclusive source trading-date range. */
export function fullLibraryActivityEntries(entries:readonly TradeLibraryEntry[],range:{from:string|null;to:string|null}|null):TradeLibraryEntry[]{
 if(!range||(!range.from&&!range.to))return [...entries];
 return entries.flatMap(entry=>{const episodes=entry.episodes.filter(({episode})=>episode.executions.some(execution=>{const day=tradeExecutionTradingDate(execution);return (!range.from||day>=range.from)&&(!range.to||day<=range.to);}));return episodes.length?[{...entry,episodes}]:[];});
}
/**
 * A date range handed off from the live homepage belongs to that live
 * activity view. It must not remain an implicit filter after the shared
 * nature is changed to simulation; simulation rows have their own explicit
 * run scope and may legitimately live outside the live activity dates.
 */
export function fullLibraryActivityEntriesForNature(
 entries:readonly TradeLibraryEntry[],
 range:{from:string|null;to:string|null}|null,
 nature:"live"|"simulation"|"unknown",
):TradeLibraryEntry[]{
 return nature === "simulation" ? [...entries] : fullLibraryActivityEntries(entries,range);
}
export function fullLibraryEntry(params:Record<string,string|string[]|undefined>){
 const has=(key:string)=>Object.prototype.hasOwnProperty.call(params,key);const get=(key:string)=>typeof params[key]==='string'?params[key]:undefined;const notices:string[]=[];
 let accounts:string[]=[];const rawAccounts=get('accounts');
 // A missing account key is the ordinary direct-entry default (all live accounts).
 // Only an explicitly supplied malformed/empty value is an invalid handoff.
 if(has('accounts')){try{if(rawAccounts===undefined)throw new Error();const raw=JSON.parse(rawAccounts);if(!Array.isArray(raw)||!raw.length||raw.some(v=>typeof v!=='string'||!v||v==='all'))throw new Error();accounts=[...new Set(raw)];}catch{notices.push('账户参数无效，已恢复全部实盘账户');}}
 const rawMarket=get('market')??'all',market=['all','CN','HK','US'].includes(rawMarket)?rawMarket:'all';if(market!==rawMarket)notices.push('市场参数无效，已恢复全部市场');
 const day=(key:string)=>{const s=get(key);return s&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s?s:null;};
 const rangeMode=get('rangeMode');
 let from=rangeMode==='all'?null:day('from'),to=rangeMode==='all'?null:day('to');
 // No range keys means the direct-entry default (all dates); an explicit mode
 // or date key must still satisfy the homepage handoff contract.
 const hasRangeInput=has('rangeMode')||has('from')||has('to');
 if(hasRangeInput&&rangeMode!=='all'&&(!from||!to||from>to)){from=null;to=null;notices.push('成交期间参数无效，已恢复全部期间');}
 const holdingReview=has('holdingId')||has('holdingVersion')
  ? {holdingId:get('holdingId')??'',version:get('holdingVersion')??''} : undefined;
 return {holdingReview,accounts,market,from,to,instrumentId:get('instrument'),returnTo:get('returnTo')==='/home'?'/home':undefined,notice:notices.join('；')};
}

export function fullLibraryBrowse(entry:{accounts:string[];market:string;instrumentId?:string}){
 return normalizeTradeLibraryBrowseState({mode:'stocks',selectedInstrumentId:null,market:entry.market==='CN'?'a-share':entry.market,accounts:entry.accounts,tradeNature:'live',closeDateFrom:null,closeDateTo:null,roomFilters:{assetCategory:'all',assetType:'all',query:'',instrumentIds:entry.instrumentId?[entry.instrumentId]:[],markets:[],currencies:[],reviewStatuses:[]}},'stocks');
}
