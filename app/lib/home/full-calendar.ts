import type {FullBuild} from './full-projection';
import type {FullRequestV1,FullMoney,FullRound} from './full-contracts';
import type {CalendarBucket,CalendarLevel,CalendarRound,FullCalendar} from './full-calendar-contract';
import {convertNative,decimal,nextDay,validDay} from './period';

type CalendarSelection={ids:Set<string>;selectionUnknown:boolean};
type Range={from:string;to:string};
type NativeGroup={values:Record<string,string|null>;reasons:string[]};
type GroupedRounds=Map<string,Map<string,{group:NativeGroup;rounds:FullRound[]}>>;

const idOf=(accountId:string,instrumentId:string)=>JSON.stringify([accountId,instrumentId]);
const monthStart=(year:number,month:number)=>`${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}-01`;
const monthEnd=(year:number,month:number)=>nextDay(month===12?monthStart(year+1,1):monthStart(year,month+1),-1);
const yearStart=(year:number)=>`${String(year).padStart(4,'0')}-01-01`;
const yearEnd=(year:number)=>`${String(year).padStart(4,'0')}-12-31`;
const maxDay=(a:string,b:string)=>a>b?a:b;
const minDay=(a:string,b:string)=>a<b?a:b;
const sameMonth=(a:string,b:string)=>a.slice(0,7)===b.slice(0,7);
const emptyMoney=():FullMoney=>({value:null,currency:'CNY',reasons:[]});
const futureMoney=():FullMoney=>({value:null,currency:'CNY',reasons:['未来日期']});
const reasonsOf=(...parts:string[][])=>[...new Set(parts.flat())];

function convertedMoney(value:string|null,reasons:string[],currency:string,fx:FullBuild['manifest']['fx']):FullMoney {
 if(value===null)return {value:null,currency:'CNY',reasons:reasonsOf(reasons.length?reasons:['round-net-unknown'])};
 const converted=convertNative({[currency]:value},'CNY',fx,reasons);
 return {value:converted.value===null?null:decimal(converted.value).toFixed(2),currency:'CNY',reasons:[...new Set(converted.reasons)]};
}

function addNative(group:NativeGroup,round:FullRound) {
 const currency=round.net.currency,value=round.net.value;
 group.reasons.push(...round.net.reasons);
 const prior=group.values[currency];
 group.values[currency]=prior===null||value===null?null:decimal(prior??'0').plus(value).toString();
}

function bucketKey(level:CalendarLevel,date:string) {
 return level==='day'?date:level==='month'?date.slice(0,7):date.slice(0,4);
}

function groupRounds(rounds:FullRound[],level:CalendarLevel):GroupedRounds {
 const grouped:GroupedRounds=new Map();
 for(const round of rounds){
  if(!round.closeBusinessDay||!validDay(round.closeBusinessDay))continue;
  const key=bucketKey(level,round.closeBusinessDay),scope=idOf(round.accountId,round.instrumentId);
  let byScope=grouped.get(key);if(!byScope){byScope=new Map();grouped.set(key,byScope);}
  let item=byScope.get(scope);
  if(!item){item={group:{values:{},reasons:[]},rounds:[]};byScope.set(scope,item);}
  addNative(item.group,round);item.rounds.push(round);
 }
 return grouped;
}

function groupMoney(full:FullBuild,group:NativeGroup):FullMoney {
 const converted=convertNative(group.values,'CNY',full.manifest.fx,[]);
 return {value:converted.value===null?null:decimal(converted.value).toFixed(2),currency:'CNY',reasons:reasonsOf(group.reasons,converted.reasons)};
}

function addRangeRounds(full:FullBuild,range:Range,level:CalendarLevel,coverageReasons:string[],grouped:GroupedRounds):CalendarBucket {
 const key=bucketKey(level,range.from),groups=Array.from(grouped.get(key)?.values()??[]);
 const included=groups.flatMap(item=>item.rounds);
 const values=groups.map(item=>groupMoney(full,item.group));
 const reasons=reasonsOf(coverageReasons,...values.map(value=>value.reasons));
 const net=included.length===0
  ?{...emptyMoney(),reasons:coverageReasons}
  :values.some(value=>value.value===null)
   ?{value:null,currency:'CNY',reasons:reasons.length?reasons:['round-net-unknown']}
   :{value:values.reduce((total,value)=>total.plus(value.value!),decimal('0')).toFixed(2),currency:'CNY',reasons};
 const calendarRounds:CalendarRound[]|undefined=level==='day'?included.map(round=>({
  id:round.id,accountId:round.accountId,code:round.code,name:round.name,
  net:convertedMoney(round.net.value,round.net.reasons,round.net.currency,full.manifest.fx),
 })):undefined;
 return {key,from:range.from,to:range.to,state:included.length===0?'empty':net.value===null?'unknown':'value',net,count:included.length,...(level==='day'?{rounds:calendarRounds}: {})};
}

function buildBuckets(full:FullBuild,rounds:FullRound[],level:CalendarLevel,ranges:Range[],businessDate:string,coverageReasons:string[]):CalendarBucket[] {
 const first=ranges[0]?.from,last=ranges.at(-1)?.to;
 const clipped=first&&last?rounds.filter(round=>round.closeBusinessDay!==null&&validDay(round.closeBusinessDay)&&round.closeBusinessDay>=first&&round.closeBusinessDay<=minDay(last,businessDate)):[];
 const grouped=groupRounds(clipped,level);
 return ranges.map(range=>{
  const key=level==='day'?range.from:level==='month'?range.from.slice(0,7):range.from.slice(0,4);
  if(range.from>businessDate)return {key,from:range.from,to:range.to,state:'future',net:futureMoney(),count:0,...(level==='day'?{rounds:[]}: {})};
  return addRangeRounds(full,range,level,coverageReasons,grouped);
 });
}

function monthRanges(period:Range,request:FullRequestV1):Range[] {
 const ytd=request.currentPeriod.preset==='ytd';
 const year=Number(period.to.slice(0,4));
 if(ytd)return Array.from({length:12},(_,index)=>{
  const from=monthStart(year,index+1),end=monthEnd(year,index+1);
  return {from,to:index+1===Number(period.to.slice(5,7))?minDay(end,period.to):end};
 });
 const result:Range[]=[];let cursor=monthStart(Number(period.from.slice(0,4)),Number(period.from.slice(5,7)));
 while(cursor<=period.to){
  const yearNumber=Number(cursor.slice(0,4)),month=Number(cursor.slice(5,7));
  result.push({from:maxDay(period.from,cursor),to:minDay(period.to,monthEnd(yearNumber,month))});
  const next=nextDay(monthEnd(yearNumber,month));
  if(next<=cursor)throw new Error('invalid month range');
  cursor=next;
 }
 return result;
}

function dayRanges(period:Range):Range[]{
 if(!validDay(period.from)||!validDay(period.to)||period.from>period.to)throw new Error('invalid day range');
 const result:Range[]=[];for(let day=period.from;day<=period.to;){result.push({from:day,to:day});const next=nextDay(day);if(next<=day)throw new Error('invalid day range');day=next;}
 return result;
}

function yearRanges(period:Range,historyBounds:{fromYear:number;toYear:number}):Range[]{
 const first=Math.max(historyBounds.fromYear,Number(period.from.slice(0,4))),last=Math.min(historyBounds.toYear,Number(period.to.slice(0,4)));
 if(first>last)return [];
 return Array.from({length:last-first+1},(_,index)=>{const year=first+index;return {from:maxDay(period.from,yearStart(year)),to:minDay(period.to,yearEnd(year))};});
}

export function buildFullCalendar(full:FullBuild,request:FullRequestV1,level:CalendarLevel,selection:CalendarSelection,historyBounds:{fromYear:number;toYear:number}):FullCalendar {
 const period={from:request.currentPeriod.from,to:request.currentPeriod.to};
 if(!validDay(period.from)||!validDay(period.to)||period.from>period.to)throw new Error('invalid calendar period');
 if(level==='day'&&!sameMonth(period.from,period.to))throw new Error('day calendar requires one month');
 const selectedRounds=full.modules.closeRounds.filter(round=>selection.ids.has(idOf(round.accountId,round.instrumentId)));
 const unknownDate=selectedRounds.some(round=>round.closeBusinessDay===null);
 const coverageReasons=reasonsOf(...full.modules.coverage.filter(scope=>selection.ids.has(idOf(scope.accountId,scope.instrumentId))).map(scope=>scope.reasons));
 const reasons=reasonsOf(selection.selectionUnknown?['selection-membership-unknown']:[],coverageReasons,unknownDate?['close-business-day-unknown']:[]);
 const showRemainder=period.from.endsWith('-01')&&period.to===full.manifest.businessDate;
 const days=level==='day'&&showRemainder
  ?{from:period.from,to:monthEnd(Number(period.to.slice(0,4)),Number(period.to.slice(5,7)))}
  :period;
 const ranges=level==='day'?dayRanges(days):level==='month'?monthRanges(period,request):yearRanges(period,historyBounds);
 const buckets=buildBuckets(full,selectedRounds,level,ranges,full.manifest.businessDate,coverageReasons);
 return {releaseId:full.manifest.releaseId,level,buckets,reasons};
}
