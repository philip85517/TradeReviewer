import {expect,it} from 'vitest';
import {defaultFullRequest,type FullRound} from './full-contracts';
import type {FullBuild} from './full-projection';
import {buildFullCalendar} from './full-calendar';

const money=(value:string|null,reasons:string[]=[])=>({value,currency:'USD',reasons});
const round=(id:string,day:string,value:string|null,reasons:string[]=[]):FullRound=>({
 id,roundId:id,accountId:'A',instrumentId:'US:ABC',market:'US',name:'ABC',code:'ABC',category:'long',closeBusinessDay:day,
 closingExecutionIds:[],pairings:[],revision:1,fingerprint:'fixture',sourceRefs:[],gross:money(value,reasons),net:money(value,reasons),fees:[],
});
const build=(rounds:FullRound[],businessDate='2026-03-04'):FullBuild=>({
 manifest:{schema:'full-home-v1',releaseId:'release-1',sourceSequence:1,asOf:`${businessDate}T00:00:00Z`,businessDate,timezone:'Asia/Shanghai',fx:{USD:{rate:'7',source:'fixture',asOf:businessDate}},fxVersion:'fixture',capabilities:[],moduleComplete:true,modules:{}},
 modules:{closeRounds:rounds,catalog:[],allocations:[],effectiveReview:[],coverage:[{accountId:'A',instrumentId:'US:ABC',market:'US',reasons:['source-negative-inventory'],sourceRefs:[],universeComplete:false,category:'long'}]},
});
const selection={ids:new Set([JSON.stringify(['A','US:ABC'])]),selectionUnknown:false};

it('groups native rounds before conversion and preserves empty, zero, unknown and future states',()=>{
 const request=defaultFullRequest('2026-03-05');request.currentPeriod={preset:'custom',from:'2026-03-01',to:'2026-03-05'};
 const result=buildFullCalendar(build([
  round('zero','2026-03-01','0'),round('a','2026-03-01','0.005'),round('b','2026-03-01','0.005'),
  round('unknown','2026-03-02',null,['round-financial-unavailable']),round('known-zero','2026-03-04','0'),
 ]),request,'day',selection,{fromYear:2026,toYear:2026});
 expect(result.reasons).toContain('source-negative-inventory');
 expect(result.buckets.map(bucket=>[bucket.key,bucket.state,bucket.net.value,bucket.count])).toEqual([
  ['2026-03-01','value','0.07',3],['2026-03-02','unknown',null,1],['2026-03-03','empty',null,0],['2026-03-04','value','0.00',1],['2026-03-05','future',null,0],
 ]);
 expect(result.buckets[1].net.reasons).toContain('round-financial-unavailable');
 expect(result.buckets[2].net.value).toBeNull();
 expect(result.buckets[0].rounds?.[1].net).toMatchObject({value:'0.04',reasons:[]});
});

it('returns only ytd twelve-month buckets and clips custom years at both edges',()=>{
 const ytd=defaultFullRequest('2026-03-19');
 const ytdResult=buildFullCalendar(build([], '2026-03-19'),ytd,'month',selection,{fromYear:2026,toYear:2026});
 expect(ytdResult.buckets).toHaveLength(12);
 expect(ytdResult.buckets.at(-1)).toMatchObject({key:'2026-12',from:'2026-12-01',to:'2026-12-31',state:'future'});
 const custom=structuredClone(ytd);custom.currentPeriod={preset:'last-3-months',from:'2025-12-15',to:'2026-02-03'};
 const clipped=buildFullCalendar(build([], '2026-03-19'),custom,'year',selection,{fromYear:2025,toYear:2026});
 expect(clipped.buckets.map(bucket=>[bucket.key,bucket.from,bucket.to])).toEqual([
  ['2025','2025-12-15','2025-12-31'],['2026','2026-01-01','2026-02-03'],
 ]);
});

it('leaves future dates disabled and keeps the trailing three months separate from YTD',()=>{
 const request=defaultFullRequest('2026-03-04');
 const full=build([round('future','2026-03-05','10')]);
 const bounds={fromYear:2026,toYear:2026};
 request.currentPeriod={preset:'month',from:'2026-03-01',to:'2026-03-04'};
 const days=buildFullCalendar(full,request,'day',selection,bounds).buckets;
 expect(days).toHaveLength(31);
 expect(days.slice(4).every(d=>d.state==='future'&&d.count===0)).toBe(true);
 request.currentPeriod={preset:'last-3-months',from:'2026-01-01',to:'2026-03-04'};
 const months=buildFullCalendar(full,request,'month',selection,bounds).buckets;
 expect(months.map(m=>[m.key,m.state])).toEqual([['2026-01','empty'],['2026-02','empty'],['2026-03','empty']]);
});
