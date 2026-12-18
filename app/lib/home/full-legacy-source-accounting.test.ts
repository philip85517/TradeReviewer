import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect,it} from 'vitest';
import {initializeSqlite} from '../../../db/sqlite';
import {SqliteStore} from '../storage/sqlite-store';
import {BusinessPairingStore} from './business-pairing-store';
import {readSourceSnapshot} from './source';
import {buildOnce} from '../../../scripts/home-build-entry';
import {FullHomeStore} from './full-store';
import {defaultFullRequest} from './full-contracts';
import {replaceFxSnapshot} from '../fx/storage';
import {validateFull} from './full-persistence';
import {buildTradeEpisodes} from '../trades/episodes';
import {summarizeTradeEpisode} from '../trades/episode-metrics';
import type {TradeExecution} from '../trades/types';
import {tradeNatureOf} from '../trades/types';
import {resolvedTradeNatureOf} from '../trades/nature-resolution';

it('publishes confirmed QZVX source-rule live fills after reopening without declaring their missing raw nature live',()=>{
 const directory=mkdtempSync(join(tmpdir(),'demo-source-accounting-')),path=join(directory,'private.sqlite'),previous=process.env.TRADEREVIEW_DB_PATH;
 process.env.TRADEREVIEW_DB_PATH=path;let db=new DatabaseSync(path);
 try{
  initializeSqlite(db);
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('US:QZVX','QZVX','QZVX','US','USD')");
  // Synthetic monthly source values: no declared trade nature; the established
  // tiger/pdf/monthly-v1 provenance rule establishes live business nature.
  const buy='tiger:sample-scope:7:30',sell='tiger:sample-scope:7:31';
  for(const [id,side,at,price,row,gross] of [[buy,'buy','2026-01-06T16:00:00.000Z','21.20',30,'318'],[sell,'sell','2026-01-09T16:15:00.000Z','22.015',31,'-330.22']] as const){
   const source={platform:'tiger',formatRuleId:'tiger/pdf/monthly-v1',fileName:'sample-monthly.pdf',fileFingerprint:'sample-scope',page:7,row,timePrecision:'second',sourceTimeKind:'execution',timeEvidence:'row',sourceTimezone:'US/Eastern',templateId:'tiger-nz',statementMonth:'2026-01',marketCalendarDate:at.slice(0,10),grossAmount:gross,feeStatus:'reported',...(side==='sell'?{positionEffect:'close-long'}:{})};
   db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,'US:QZVX','tiger:demo-scope',side,at,'15',price,'1.30',null,JSON.stringify({source,accountLabel:'隔离示例账户'}));
  }
  const source=readSourceSnapshot(db,'2026-01-23T03:00:00Z');
  expect(source.executions.map(tradeNatureOf)).toEqual(['unknown','unknown']);expect(source.executions.map(resolvedTradeNatureOf)).toEqual(['live','live']);
  expect(resolvedTradeNatureOf({...source.executions[0],source:{...source.executions[0].source,tradeNature:'unknown'}})).toBe('unknown');
  const pairing=new BusinessPairingStore(db),scope={accountId:'tiger:demo-scope',instrumentId:'US:QZVX'},observed=pairing.inspectScope(scope);
  pairing.save({scope,expectedRevision:observed.revision,expectedFingerprint:observed.fingerprint,confirmedBy:'isolated-user',basis:'verified two synthetic source rows',rounds:[{id:'demo-close',closingExecutionIds:[sell],pairings:[{openingExecutionId:buy,closingExecutionId:sell,quantity:'15'}]}]});
  db.close();db=new DatabaseSync(path);
  const financial=new BusinessPairingStore(db).readAll(readSourceSnapshot(db,'2026-01-23T03:00:00Z'))[0];
  expect(financial).toMatchObject({status:'current',accountingPnl:{reasons:[],rounds:[{gross:{value:'12.225'},net:{value:'9.625'},fees:[{value:'2.6'}]}]}});
  const built=buildOnce(path,'2026-01-23T03:00:00Z'),published=validateFull(db,built.release)!;
  expect(published.modules.closeRounds).toHaveLength(1);
  expect(published.modules.closeRounds[0]).toMatchObject({gross:{value:'12.23',reasons:[]},net:{value:'9.63',reasons:[]},fees:[{value:'2.60'}]});
  expect(readSourceSnapshot(db).executions.map(tradeNatureOf)).toEqual(['unknown','unknown']);
 }finally{db.close();rmSync(directory,{recursive:true,force:true});if(previous===undefined)delete process.env.TRADEREVIEW_DB_PATH;else process.env.TRADEREVIEW_DB_PATH=previous;}
});

type Fill = [NonNullable<TradeExecution['source']['positionEffect']>, string, string, string, string?, number?];
function publishLegacy(fills: Fill[], settlement?:TradeExecution['source']['settlement']) {
 const directory=mkdtempSync(join(tmpdir(),'legacy-cents-')), path=join(directory,'private.sqlite'), asOf='2026-02-08T03:00:00Z';
 const rows:TradeExecution[]=fills.map(([positionEffect,quantity,price,fee,time,sourceOrder],i)=>{
  const executedAt=time??`2026-01-0${i+2}T15:00:00Z`;
  return {id:'fill-'+i,accountId:'fixture:cash',accountLabel:'Fixture',instrument:{id:'US:TEST',symbol:'TEST',name:'Test',market:'US',currency:'USD'},
   side:positionEffect==='open-long'||positionEffect==='close-short'?'buy':'sell',executedAt,quantity,price,fee,
   source:{platform:'tiger',formatRuleId:'tiger/pdf/monthly-v1',fileName:'fixture.pdf',fileFingerprint:'fixture',page:1,row:i+1,
    timePrecision:'second',...(sourceOrder===undefined?{}:{sourceOrder}),marketCalendarDate:executedAt.slice(0,10),feeStatus:'reported',positionEffect}};
 });
 try{
  if(settlement) rows[0].source.settlement=settlement;
  const db=new DatabaseSync(path);
  try{
   initializeSqlite(db);
   expect(new SqliteStore(db).mergeExecutions(rows).inserted).toBe(rows.length);
   replaceFxSnapshot(db,{version:1,baseCurrency:'CNY',rates:{CNY:1,HKD:1,USD:1.0025},
    source:{id:'frankfurter-ecb',label:'Fixture',url:'https://example.com',attributionUrl:'https://example.com'},
    rateDate:'2026-02-07',fetchedAt:asOf,lastAttemptedAt:asOf,cacheStatus:'fresh'});
  }finally{db.close();}
  const built=buildOnce(path,asOf),reopened=new DatabaseSync(path);
  try{
   const source=readSourceSnapshot(reopened,asOf), published=validateFull(reopened,built.release);
   expect(source.executions.map(e=>[e.id,e.price,e.fee,e.source.tradeNature])).toEqual(rows.map(e=>[e.id,e.price,e.fee,undefined]));
   const rounds=published!.modules.closeRounds.slice().sort((a,b)=>a.closeBusinessDay!.localeCompare(b.closeBusinessDay!));
   const library=buildTradeEpisodes(source.executions).map(episode=>summarizeTradeEpisode(episode).netPnl);
   const request=defaultFullRequest('2026-02-08');
   request.historyRange={fromYear:2026,toYear:2026};
   const {history}=new FullHomeStore(reopened).read(request,built.release);
   return {rounds,library,history};
  }finally{reopened.close();}
 }finally{rmSync(directory,{recursive:true,force:true});}
}

it('rounds a negative half-cent after deducting the original reported fees',()=>{
 const {rounds,library}=publishLegacy([['open-long','1','50','1'],['close-long','1','50.945','1']]);
 expect(library).toEqual(['-1.055']);
 expect(rounds.map(r=>[r.gross.value,r.fees.map(f=>f.value),r.net.value])).toEqual([['0.94',['2.00'],'-1.06']]);
});

it('settles repeating average cost at flat without changing partial closes or fee allocation',()=>{
 const {rounds,library}=publishLegacy([['open-short','1','101','0.12'],['open-short','2','100','0.12'],
  ['close-short','1','99','0.12'],['close-short','2','98.9995','0.12'],['open-long','1','50','0.12'],['close-long','1','50.004','0.12']]);
 expect(library).toEqual(['3.521','-0.236']);
 // Gross 4.005 less 0.72 gives 3.285. The published closes must sum to 3.29.
 expect(rounds.map(r=>[r.gross.value,r.fees.map(f=>f.value),r.net.value])).toEqual([
  ['1.33',['0.20'],'1.13'],['2.67',['0.28'],'2.39'],['0.01',['0.24'],'-0.23']]);
});

it('does not infer a profit from conflicting same-document timestamps after a verified close',()=>{
 const {rounds,library,history}=publishLegacy([['open-long','100','10','1'],['close-long','100','12','1'],
  ['open-long','50','11','0.50','2026-02-03T15:00:00Z',2],['open-long','50','11','0.50','2026-02-03T15:01:00Z',1],
  ['close-long','100','14','1','2026-02-04T15:00:00Z'],
  ['open-long','100','10','1','2026-02-05T15:00:00Z'],['close-long','100','12','1','2026-02-06T15:00:00Z']]);
 expect(library).toEqual(['198',null,'198']);
 expect(history.net.value).toBeNull();
 expect(history.coverage).toMatchObject({knownNetCount:2,unknownNetCount:1});
 // Two 198 USD closes at 1.0025 CNY/USD round once for the instrument, not once per sale.
 expect(history.confirmedNet.value).toBe('396.99');
 expect(history.confirmedFees.value).toBe('4.01');
 expect(rounds.map(r=>[r.gross.value,r.net.value,r.net.reasons])).toEqual([['200.00','198.00',[]],[null,null,['ambiguous-execution-order']],['200.00','198.00',[]]]);
});

it('keeps a mismatched settlement quantity out of both published amounts',()=>{
 const {rounds,library,history}=publishLegacy([['open-long','1','50','1'],['close-long','1','51','1']],
  {currency:'USD',quantity:'2',grossAmount:'100',netAmount:'-101',fees:{commission:'1'}});
 expect(library).toEqual([null]);
 expect(history.confirmedNet.value).toBeNull();
 expect(rounds.map(r=>[r.gross.value,r.net.value,r.net.reasons])).toEqual([[null,null,['settlement-invalid']]]);
});
