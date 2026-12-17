import { expect, it, vi } from 'vitest';
import { buildTradeEpisodes } from '../trades/episodes';
import type { TradeExecution } from '../trades/types';
import { createScopedRecallEvidencePublication } from './evidence-publication';

it('owns exact episodes and revokes their tokens', () => {
 const fill: TradeExecution = {id:'x', accountId:'',accountLabel:'',instrument:{id:'raw',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}};
 const episode=buildTradeEpisodes([fill])[0];
 const token={account:'',instrument:'raw',instance:'i',rule:'r',version:1};
 const pub=createScopedRecallEvidencePublication({effectiveExecutions:[fill],evidenceEpisodes:[episode],tokens:[token]});
 expect(pub.episodesForInstrument('US:A')[0]).toBe(episode);
 expect(pub.tokenFor(episode)).toEqual(token);
 expect(pub.tokenFor({...episode})).toBeUndefined();
 expect(Object.isFrozen(fill.source)).toBe(true);
 pub.revoke(); expect(pub.tokenFor(episode)).toBeUndefined();
});

it('full publication follows the global baseline and caches its constructed episodes', async () => {
 const {createFullRecallEvidencePublication}=await import('./evidence-publication');
 const {buildInstrumentTradeSummaries}=await import('../trades/instruments');
 const {applyMonthlyHistoryEvidence,selectMonthlyEvidenceHistory}=await import('../import/statement-evidence');
 const make=(id:string,accountId:string):TradeExecution=>({id,accountId,accountLabel:accountId,instrument:{id:'raw',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}});
 const input=[make('a','a'),make('b','b')];
 const expected=buildInstrumentTradeSummaries(applyMonthlyHistoryEvidence(input,selectMonthlyEvidenceHistory([])));
 const episodes=buildTradeEpisodes(expected[0].executions).sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
 const pub=createFullRecallEvidencePublication({executions:input,importHistory:[],tokens:[]});
 expect(pub.summaries).toEqual(expected);
 expect(pub.episodesForInstrument('US:A')).toEqual(episodes);
 expect(pub.episodesForInstrument('US:A')).toBe(pub.episodesForInstrument('US:A'));
});

it('matches global monthly selection and cross-account IPO construction', async () => {
 const {createFullRecallEvidencePublication}=await import('./evidence-publication');
 const {buildInstrumentTradeSummaries}=await import('../trades/instruments');
 const {applyMonthlyHistoryEvidence,selectMonthlyEvidenceHistory}=await import('../import/statement-evidence');
 const instrument={id:'US:LI',market:'US',symbol:'LI',name:'LI',currency:'USD'};
 const event=(accountId:string,quantity:string)=>({id:'collision',documentId:'ipo-doc',accountId,market:'US',symbol:'LI',date:'2025-01-01',kind:'ipo' as const,quantity,amount:'-10',currency:'USD',description:'IPO allotment',displayTimePolicy:'session-open' as const,source:[]});
 const executions:TradeExecution[]=['a','b'].map((accountId,i)=>({id:accountId,accountId,accountLabel:accountId,instrument,side:'buy',executedAt:'2025-01-10T14:30:00Z',quantity:'100',price:'30',fee:'0',source:{platform:'tiger',row:i+1,positionEvents:i===1?[event('b','2'),event('a','1')]:[]}}));
 const monthly=(accountId:string)=>({documentId:'shared',accountId,templateIds:[],positions:[],reviewRequired:false,events:[{id:`ipo-${accountId}`,accountId,market:'US',symbol:'LI',date:'2025-01-01',kind:'ipo' as const,quantity:'10',amount:'-900',currency:'USD',description:'allocation',source:[]}]});
 const history=[{id:'old-a',importedAt:'2025-02-01T00:00:00Z',monthly:monthly('a')},{id:'new-b',importedAt:'2025-02-02T00:00:00Z',monthly:monthly('b')}];
 const effective=applyMonthlyHistoryEvidence(executions,selectMonthlyEvidenceHistory(history));
 const expected=buildInstrumentTradeSummaries(effective).flatMap(s=>buildTradeEpisodes(s.executions)).sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
 const pub=createFullRecallEvidencePublication({executions,importHistory:history,tokens:[]});
 const {seedInstrumentSummaryCache}=await import('../reviews/instrument-derived-cache');
 const changedHistory=JSON.parse(JSON.stringify(history)); changedHistory[1].monthly.events[0].quantity='11';
 const changedExecutions=JSON.parse(JSON.stringify(executions));
 const changedPub=createFullRecallEvidencePublication({executions:changedExecutions,importHistory:changedHistory,tokens:[],previousSummaryCache:seedInstrumentSummaryCache(pub.summaries)});
 const changedExpected=buildInstrumentTradeSummaries(applyMonthlyHistoryEvidence(changedExecutions,selectMonthlyEvidenceHistory(changedHistory)));
 expect(changedPub.summaries).toEqual(changedExpected); expect(changedPub.summaries[0]).not.toBe(pub.summaries[0]);
 expect(pub.effectiveExecutions).toEqual(effective);
 expect(pub.episodesForInstrument('US:LI')).toEqual(expected);
 expect(expected.filter(e=>e.accountId==='a')).not.toEqual(buildTradeEpisodes(effective.filter(e=>e.accountId==='a')));
 const {prepareFullRecallEvidencePublication}=await import('./evidence-publication');
 const stagedExecutions=structuredClone(executions),stagedHistory=structuredClone(history);
 const token={account:'a',instrument:'US:LI',instance:'i',rule:'r',version:1};
 const staged=await prepareFullRecallEvidencePublication({executions:stagedExecutions,importHistory:stagedHistory,tokens:[token],previousSummaryCache:seedInstrumentSummaryCache(pub.summaries)},async()=>{});
 expect(staged.effectiveExecutions).toEqual(applyMonthlyHistoryEvidence(stagedExecutions,selectMonthlyEvidenceHistory(stagedHistory)));
 expect(staged.summaries).toEqual(buildInstrumentTradeSummaries(staged.effectiveExecutions));expect(staged.summaries[0]).toBe(pub.summaries[0]);
 expect(staged.episodesForInstrument('US:LI')).toEqual(expected);
 const stagedEpisode=staged.episodesForInstrument('US:LI').find(e=>e.accountId==='a')!;expect(staged.tokenFor(stagedEpisode)).toBe(token);
 expect(Object.isFrozen(stagedExecutions[0].source)).toBe(true);expect(Object.isFrozen(stagedHistory[1].monthly.events[0])).toBe(true);
 const revisedHistory=structuredClone(history);revisedHistory[1].monthly.events[0].quantity='11';
 const revised=await prepareFullRecallEvidencePublication({executions:structuredClone(executions),importHistory:revisedHistory,tokens:[],previousSummaryCache:seedInstrumentSummaryCache(pub.summaries)},async()=>{});
 expect(revised.summaries).toEqual(buildInstrumentTradeSummaries(applyMonthlyHistoryEvidence(structuredClone(executions),selectMonthlyEvidenceHistory(revisedHistory))));expect(revised.summaries[0]).not.toBe(pub.summaries[0]);
 staged.revoke();expect(staged.tokenFor(stagedEpisode)).toBeUndefined();
});

it('maps multiple raw ids under one canonical summary to exact scoped objects and tokens', () => {
 const make=(id:string,accountId:string):TradeExecution=>({id,accountId,accountLabel:accountId,instrument:{id,symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}});
 const a=make('raw-a',''), b=make('raw-b','b');
 const ea=buildTradeEpisodes([a])[0],eb=buildTradeEpisodes([b])[0];
 const tokens=[{account:'',instrument:'raw-a',instance:'i',rule:'r',version:1},{account:'b',instrument:'raw-b',instance:'i',rule:'r',version:1}];
 const pub=createScopedRecallEvidencePublication({effectiveExecutions:[a,b],evidenceEpisodes:[ea,eb],tokens});
 const result=pub.episodesForInstrument('US:A');
 expect(result).toEqual([ea,eb]); expect(result[0]).toBe(ea);expect(result[1]).toBe(eb);
 expect(pub.tokenFor(ea)).toBe(tokens[0]);expect(pub.tokenFor(eb)).toBe(tokens[1]);
 expect(Object.isFrozen(tokens[0])).toBe(true); expect(()=>{tokens[0].version=2;}).toThrow();
});

it('keeps a read-only display snapshot after revocation, including unvisited instruments', () => {
 const make=(symbol:string):TradeExecution=>({id:symbol,accountId:'a',accountLabel:'a',instrument:{id:`US:${symbol}`,symbol,market:'US',name:symbol,currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}});
 const a=make('A'), b=make('B'); const ea=buildTradeEpisodes([a])[0],eb=buildTradeEpisodes([b])[0];
 const pub=createScopedRecallEvidencePublication({effectiveExecutions:[a,b],evidenceEpisodes:[ea,eb],tokens:[{account:'a',instrument:'US:A',instance:'i',rule:'r',version:1}]});
 const display=pub.displaySnapshot; expect(pub.episodesForInstrument('US:A')[0]).toBe(ea);
 pub.revoke(); expect(pub.tokenFor(ea)).toBeUndefined(); expect(pub.episodesForInstrument('US:A')).toEqual([]);
 expect(display.episodesForInstrument('US:A')[0]).toBe(ea); expect(display.episodesForInstrument('US:B')[0]).toBe(eb);
 expect(Object.keys(display).sort()).toEqual(['effectiveExecutions','episodesForInstrument','summaries']);
});


it('reuses only equal full results and rejects changed, removed and unsupported facts', async () => {
 const {createFullRecallEvidencePublication}=await import('./evidence-publication');
 const {seedInstrumentSummaryCache}=await import('../reviews/instrument-derived-cache');
 const make=(symbol:string):TradeExecution=>({id:symbol,accountId:'a',accountLabel:'a',instrument:{id:`US:${symbol}`,symbol,market:'US',name:symbol,currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}});
 const original=[make('A'),make('B')]; const first=createFullRecallEvidencePublication({executions:original,importHistory:[],tokens:[]});
 const cache=seedInstrumentSummaryCache(first.summaries);
 const copy=()=>JSON.parse(JSON.stringify(original)) as TradeExecution[];
 const run=(executions:TradeExecution[])=>createFullRecallEvidencePublication({executions,importHistory:[],tokens:[],previousSummaryCache:cache});
 const same=run(copy()); expect(same.summaries[1]).toBe(first.summaries[1]);
 const changed=copy(); changed[0].fee='2'; changed[0].accountId='other'; const next=run(changed);
 expect(next.summaries[0]).not.toBe(first.summaries[0]); expect(next.summaries[0].executions[0].fee).toBe('2'); expect(next.summaries[0].executions[0].accountId).toBe('other'); expect(next.summaries[1]).toBe(first.summaries[1]);
 const {prepareFullRecallEvidencePublication}=await import('./evidence-publication');
 const stagedInput=copy();stagedInput[0].fee='2';const staged=await prepareFullRecallEvidencePublication({executions:stagedInput,importHistory:[],tokens:[],previousSummaryCache:cache},async()=>{});
 const {buildInstrumentTradeSummaries}=await import('../trades/instruments');const {applyMonthlyHistoryEvidence,selectMonthlyEvidenceHistory}=await import('../import/statement-evidence');
 expect(staged.summaries).toEqual(buildInstrumentTradeSummaries(applyMonthlyHistoryEvidence(copy().map((e,i)=>i===0?{...e,fee:'2'}:e),selectMonthlyEvidenceHistory([]))));
 expect(staged.summaries[0]).not.toBe(first.summaries[0]);expect(staged.summaries[1]).toBe(first.summaries[1]);expect(Object.isFrozen(stagedInput[0].source)).toBe(true);
 expect(run(copy().slice(0,1)).summaries).toHaveLength(1);
 const unsupported=copy(); Object.defineProperty(unsupported[1].source,'extra',{value:new Date(),enumerable:true}); expect(run(unsupported).summaries[1]).not.toBe(first.summaries[1]);
});


it('staged full publication matches synchronous output and cancels both checkpoints', async () => {
 const {createFullRecallEvidencePublication,prepareFullRecallEvidencePublication}=await import('./evidence-publication');
 const fill: TradeExecution={id:'x',accountId:'a',accountLabel:'a',instrument:{id:'US:A',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}};
 const make=()=>({executions:[structuredClone(fill)],importHistory:[],tokens:[{account:'a',instrument:'US:A',instance:'i',rule:'r',version:1}]});
 const expected=createFullRecallEvidencePublication(make());const phases:string[]=[];
 const actual=await prepareFullRecallEvidencePublication(make(),async phase=>{phases.push(phase)});
 expect(phases).toEqual(['beforeSummary','beforeAssembly']);expect(actual.effectiveExecutions).toEqual(expected.effectiveExecutions);expect(actual.summaries).toEqual(expected.summaries);
 const episode=actual.episodesForInstrument('US:A')[0];expect(actual.episodesForInstrument('US:A')).toBe(actual.episodesForInstrument('US:A'));expect(actual.tokenFor(episode)).toEqual(expected.tokenFor(expected.episodesForInstrument('US:A')[0]));actual.revoke();expect(actual.tokenFor(episode)).toBeUndefined();
 for(const stop of ['beforeSummary','beforeAssembly']) await expect(prepareFullRecallEvidencePublication(make(),async phase=>{if(phase===stop)throw new DOMException('superseded','AbortError')})).rejects.toMatchObject({name:'AbortError'});
});

it('treats an empty owned cache as a cold publication without generic snapshots', async () => {
 const cacheModule=await import('../reviews/instrument-derived-cache');
 const spy=vi.spyOn(cacheModule,'buildCachedInstrumentSummaries');
 const {prepareOwnedFullRecallEvidencePublication,preparedDisplaySummaryCache}=await import('./evidence-publication');
 const fill:TradeExecution={id:'x',accountId:'a',accountLabel:'a',instrument:{id:'US:A',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}};
 const make=()=>({executions:[structuredClone(fill)],importHistory:[],tokens:[{account:'a',instrument:'US:A',instance:'i',rule:'r',version:1}]});
 try {
  const phases:string[]=[]; const baseline=await prepareOwnedFullRecallEvidencePublication(make(),async()=>{});
  const input=make(); const actual=await prepareOwnedFullRecallEvidencePublication({...input,previousSummaryCache:new Map()},async phase=>{phases.push(phase)});
  expect(spy).not.toHaveBeenCalled();
  expect(phases).toEqual(['beforeSummary','beforeAssembly']); expect(actual.summaries).toEqual(baseline.summaries); expect(actual.effectiveExecutions).toEqual(baseline.effectiveExecutions);
  const episode=actual.episodesForInstrument('US:A')[0]; expect(actual.episodesForInstrument('US:A')).toEqual(baseline.episodesForInstrument('US:A')); expect(actual.tokenFor(episode)).toEqual(baseline.tokenFor(baseline.episodesForInstrument('US:A')[0])); expect(Object.isFrozen(input.executions[0].source)).toBe(true);
  for(const stop of ['beforeSummary','beforeAssembly']) await expect(prepareOwnedFullRecallEvidencePublication({...make(),previousSummaryCache:new Map()},async phase=>{if(phase===stop)throw new DOMException('superseded','AbortError')})).rejects.toMatchObject({name:'AbortError'});
  const cache=preparedDisplaySummaryCache(actual.displaySnapshot)!; const same=await prepareOwnedFullRecallEvidencePublication({...make(),previousSummaryCache:cache},async()=>{}); expect(same.summaries[0]).toBe(actual.summaries[0]);
  const changed=make(); changed.executions[0].fee='2'; const revised=await prepareOwnedFullRecallEvidencePublication({...changed,previousSummaryCache:cache},async()=>{}); expect(revised.summaries[0]).not.toBe(actual.summaries[0]); expect(revised.summaries[0].executions[0].fee).toBe('2');
  actual.revoke(); expect(actual.tokenFor(episode)).toBeUndefined(); expect(actual.episodesForInstrument('US:A')).toEqual([]);
 } finally { spy.mockRestore(); }
});
