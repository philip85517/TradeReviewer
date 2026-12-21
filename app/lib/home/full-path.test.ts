import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,copyFileSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect,it} from 'vitest';
import {initializeSqlite} from '../../../db/sqlite';
import {BusinessPairingStore} from './business-pairing-store';
import {buildOnce} from '../../../scripts/home-build-entry';
import {FullHomeStore} from './full-store';
import {defaultFullRequest,initialFullRequest,FULL_MODULES,type FullResultV1} from './full-contracts';
import {validateFull} from './full-persistence';
import {HomeStore} from './store';
import {HomeRefresh} from './refresh';
import {readSourceSnapshot} from './source';
import {buildRelease} from './builder';
import {buildFullRelease,fullHash} from './full-projection';
import {homeHttp} from './http';
import {fullHttp,parseFullRequest} from './full-http';
import {replaceFxSnapshot} from '../fx/storage';
function setup(){const dir=mkdtempSync(join(tmpdir(),'full-home-')),path=join(dir,'sample.sqlite'),db=new DatabaseSync(path);initializeSqlite(db);return {dir,path,db};}
it('real isolated confirmation/build/stage/publication/read paths preserve partial close, closed search/details, unknowns and old releases',async()=>{
 const {dir,path,db}=setup();try{
 db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('US:X','X','Partial','US','USD'),('US:Y','Y','Closed','US','USD'),('US:Z','Z','Unconfirmed','US','USD')");
 db.prepare("UPDATE instruments SET metadata_json=? WHERE id='US:Y'").run(JSON.stringify({exchange:{code:'NYSE',source:'fixture',resolvedAt:'2026-01-01T00:00:00Z'}}));
 const add=(id:string,i:string,side:string,q:string,p:string,day:string)=>db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,i,'A',side,day+'T15:00:00Z',q,p,'0','live',JSON.stringify({source:{platform:'fixture'},accountLabel:'A'}));
 add('xb','US:X','buy','10','10','2026-01-02');add('xs','US:X','sell','4','15','2026-01-05');
 add('yb','US:Y','buy','2','20','2026-01-02');add('ys','US:Y','sell','2','25','2026-01-05');
 add('zb','US:Z','buy','2','20','2026-01-02');add('zs','US:Z','sell','2','25','2026-01-05');
 for(const [i,b,s,q] of [['US:X','xb','xs','4'],['US:Y','yb','ys','2']]){const pairing=new BusinessPairingStore(db),scope={accountId:'A',instrumentId:i},v=pairing.inspectScope(scope);pairing.save({scope,expectedRevision:v.revision,expectedFingerprint:v.fingerprint,confirmedBy:'fixture',basis:'explicit close',rounds:[{id:'round',closingExecutionIds:[s],pairings:[{openingExecutionId:b,closingExecutionId:s,quantity:q}]}]});}
 db.exec("INSERT INTO daily_candles(instrument_id,date,adjustment_mode,open,high,low,close,currency,provider)VALUES('US:X','2026-01-06','raw','12','12','12','12','USD','yahoo')");
 const first=buildOnce(path,'2026-01-07T23:00:00Z');const store=new FullHomeStore(db),r=defaultFullRequest('2026-01-08');r.currentPeriod={preset:'custom',from:'2026-01-02',to:'2026-01-08'};r.historyRange={fromYear:2026,toYear:2026};
 const view=store.read(r,first.release);expect(view.accountIdsByMarket).toEqual({CN:[],HK:[],US:['A']});expect(store.read(r,first.release).accountIdsByMarket).toEqual(view.accountIdsByMarket);expect(view.manifest.moduleComplete).toBe(true);expect(view.history.coverage.closedCount).toBe(3);expect(view.history.coverage.confirmedClosedCount).toBe(3);expect(view.history.coverage.unknownNetCount).toBe(0);expect(view.history.winRate).toBe('100.00');expect(view.history.buckets).toHaveLength(12);expect(store.evidence(view.releaseId,view.history.coverage.sourceRefsKey).sourceRefs).toHaveLength(6);expect(JSON.stringify(view)).not.toContain('affectedSourceRefs');
 // Published financial partitions share the original algorithms and evidence,
 // survive query eviction, and are independent of holding-table controls.
 const published=store.publishFinancialPartitions(first.release,[r]);expect(published.count).toBe(1);
 const partitionRequest=structuredClone(r);partitionRequest.holdings.sort='marketValue';partitionRequest.holdings.direction='desc';partitionRequest.holdings.page=2;
 db.exec('DELETE FROM home_full_query');expect(store.read(r,first.release)).toEqual(view);const partitionView=store.read(partitionRequest,first.release);
 expect(partitionView.history).toEqual(view.history);expect(partitionView.contribution).toEqual(view.contribution);
 expect(store.evidence(first.release,partitionView.history.coverage.sourceRefsKey).count).toBe(6);
 // A changed current period must reuse identical history without reusing its contribution.
 const baseRequest={...r,currentPeriod:initialFullRequest(view.manifest.businessDate).currentPeriod,contribution:initialFullRequest(view.manifest.businessDate).contribution};
 const changed=structuredClone(baseRequest);changed.currentPeriod={preset:'custom',from:'2026-01-06',to:'2026-01-07'};
 db.exec('DELETE FROM home_full_query');const expectedChanged=store.read(changed,first.release);
 const baseline=store.read(baseRequest,first.release);const extra=store.publishFinancialPartitions(first.release,[baseRequest]);
 db.exec('DELETE FROM home_full_query');const changedPublished=store.read(changed,first.release);
 expect(changedPublished).toEqual(expectedChanged);expect(changedPublished.history).toEqual(baseline.history);
 expect(changedPublished.contribution).not.toEqual(baseline.contribution);
 db.prepare('DELETE FROM home_full_financial WHERE release_id=? AND partition_key=?').run(first.release,extra.keys[0]);
 const publishedRow=db.prepare('SELECT * FROM home_full_financial WHERE release_id=?').get(first.release)!;
 db.prepare('UPDATE home_full_financial SET payload_json=payload_json||? WHERE release_id=?').run(' ',first.release);db.exec('DELETE FROM home_full_query');
 expect(()=>store.read(partitionRequest,first.release)).toThrow('invalid financial partition payload hash');
 db.prepare('UPDATE home_full_financial SET payload_json=?,algorithm=? WHERE release_id=?').run(String(publishedRow.payload_json),'obsolete',first.release);
 expect(store.read(partitionRequest,first.release).history).toEqual(view.history);
 db.prepare('DELETE FROM home_full_financial WHERE release_id=?').run(first.release);db.exec('DELETE FROM home_full_query');
 const inline=store.inline(view);expect(inline.sourceRefsByKey![view.history.coverage.sourceRefsKey]).toEqual(store.evidence(first.release,view.history.coverage.sourceRefsKey).sourceRefs);expect(view.sourceRefsByKey).toBeUndefined();expect(view.evidenceTransport).toBe('release-key-v2');
 const unfold=(value:unknown):unknown=>{if(Array.isArray(value))return value.map(unfold);if(!value||typeof value!=='object')return value;return Object.fromEntries(Object.entries(value).filter(([key])=>!['evidenceTransport','sourceRefsByKey'].includes(key)).map(([key,child])=>key==='sourceRefsKey'?['affectedSourceRefs',inline.sourceRefsByKey![String(child)]]:[key,unfold(child)]));};expect(unfold(inline)).toEqual(unfold(view));
 db.prepare('DELETE FROM home_full_query WHERE release_id=?').run(first.release);expect(new FullHomeStore(db).evidence(first.release,view.history.coverage.sourceRefsKey).count).toBe(6);
 const evidenceResponse=await homeHttp(db,'evidence',new Request('http://localhost/api/home/evidence?version='+encodeURIComponent(JSON.stringify(first.release))+'&key='+encodeURIComponent(JSON.stringify(view.history.coverage.sourceRefsKey))));expect(evidenceResponse.status).toBe(200);expect(await evidenceResponse.json()).toMatchObject({releaseId:first.release});
 expect((await homeHttp(db,'evidence',new Request('http://localhost/api/home/evidence?version='+encodeURIComponent(JSON.stringify(first.release))+'&key='+encodeURIComponent(JSON.stringify('unknown'))))).status).toBe(404);
 expect((await homeHttp(db,'evidence',new Request('http://localhost/api/home/evidence?version='+encodeURIComponent(JSON.stringify('expired'))+'&key='+encodeURIComponent(JSON.stringify(view.history.coverage.sourceRefsKey))))).status).toBe(410);
 expect(store.search(first.release,'nyse').items).toMatchObject([{instrumentId:'US:Y',exchange:'US',listingExchange:'NYSE'}]);
 expect(store.search(first.release,'Partial').items[0]).not.toHaveProperty('listingExchange');
 const found=store.search(first.release,'Closed');expect(found.items).toHaveLength(1);expect(found.items[0].open).toBe(false);expect(store.detail(first.release,{kind:'position',id:found.items[0].id,accountScope:['A'],sourceContext:'search'}).trades).toHaveLength(2);
 const open=structuredClone(r);open.selection.globalOpenOnly=true;const openView=store.read(open,first.release);expect(openView.accountIdsByMarket).toEqual(view.accountIdsByMarket);expect(openView.history.coverage.confirmedClosedCount).toBe(1);expect(openView.core.holdings.total).toBe(1);
 const holdingTarget={kind:'position' as const,id:openView.core.holdings.rows[0].id,accountScope:['A'],sourceContext:'holdings'};
 expect(store.detail(first.release,holdingTarget).trades.map(t=>t.id)).toEqual(['xb','xs']);
 expect(()=>store.detail(first.release,{...holdingTarget,accountScope:['B']})).toThrow('该版本目录中没有这个对象');
 db.prepare('DELETE FROM home_full_evidence WHERE release_id=? AND source_key=?').run(first.release,openView.history.coverage.sourceRefsKey);expect(store.read(open,first.release)).toEqual(openView);expect(store.evidence(first.release,openView.history.coverage.sourceRefsKey).count).toBe(2);
 const historical=structuredClone(r);historical.contribution.mode='historical';expect(store.read(historical,first.release).contribution.rows).toHaveLength(3);
 // Financial closes include Z despite absent manual business-round confirmation.
 expect(store.read(historical,first.release).contribution.rows.find(row=>row.code==='Z')?.roundCount).toBe(1);
 // Direction and current-period finance do not require a confirmed business close.
 expect(view.contribution.rows.find(row=>row.code==='Z')?.realized).toMatchObject({value:null,reasons:expect.arrayContaining([expect.stringMatching(/汇率/)])});
 expect(view.contribution.coverage).toMatchObject({classifiedCount:3,eligibleCount:3,universeComplete:true});
 expect(view.history.coverage.universeComplete).toBe(true);
 // Validation memo identity includes every persisted trade's complete raw JSON,
 // regardless of the index/order used to retrieve those immutable members.
 const trade=db.prepare('SELECT trade_set_id,ordinal,trade_json FROM home_holding_trade ORDER BY trade_set_id,ordinal LIMIT 1').get()!;
 // Key insertion order changes raw bytes, but preserves strict ref identity.
 const reordered=JSON.parse(String(trade.trade_json)),beforeReorder=validateFull(db,first.release)!;reordered.sourceRef=Object.fromEntries(Object.entries(reordered.sourceRef).reverse());
 db.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(JSON.stringify(reordered),String(trade.trade_set_id),Number(trade.ordinal));expect(validateFull(db,first.release)).not.toBe(beforeReorder);expect(store.read(r,first.release)).toEqual(view);
 db.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(String(trade.trade_json),String(trade.trade_set_id),Number(trade.ordinal));
 for(const crossConnection of [false,true]){const writer=crossConnection?new DatabaseSync(path):db;try{
  const validated=validateFull(db,first.release),original=String(trade.trade_json);
  writer.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(original+' ',String(trade.trade_set_id),Number(trade.ordinal));expect(validateFull(db,first.release)).not.toBe(validated);
  const corrupt=JSON.parse(original);corrupt.sourceRef.rawVersion='corrupt';writer.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(JSON.stringify(corrupt),String(trade.trade_set_id),Number(trade.ordinal));expect(()=>store.read(r,first.release)).toThrow('invalid full allocation part');
  writer.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(original,String(trade.trade_set_id),Number(trade.ordinal));expect(store.read(r,first.release)).toEqual(view);
 }finally{if(crossConnection)writer.close();}}
 // A validation inside a savepoint may observe bytes that never commit.
 const committed=validateFull(db,first.release);
 db.exec('SAVEPOINT verify_snapshot');
 let speculative;
 try{
  db.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(String(trade.trade_json)+' ',String(trade.trade_set_id),Number(trade.ordinal));
  speculative=validateFull(db,first.release);
  expect(speculative).not.toBe(committed);
 }finally{db.exec('ROLLBACK TO verify_snapshot; RELEASE verify_snapshot');}
 const restored=validateFull(db,first.release);
 expect(restored).not.toBe(speculative);
 expect(restored).toEqual(committed);
 expect(store.export(r,first.release)).toContain(first.release);
 const response=await homeHttp(db,'full',new Request('http://localhost/api/home/full?request='+encodeURIComponent(JSON.stringify(r))+'&version='+encodeURIComponent(JSON.stringify(first.release))));expect(response.status).toBe(200);
 // Exercise both actual persisted formats with the same release identities,
 // not a decoder-only fixture. The v1 logical result must equal v2 exactly.
 const compactManifest=String(db.prepare('SELECT manifest_json FROM home_full_release WHERE release_id=?').get(first.release)!.manifest_json),compactRows=db.prepare('SELECT kind,payload_json FROM home_full_module WHERE release_id=?').all(first.release),logical=validateFull(db,first.release)!,legacyManifest=JSON.parse(compactManifest);
 // A missing legacy directory has a fallback. A malformed published one must
 // never replace it or enter a new query, even on a warm connection.
 const writeDirectory=(accountIdsByMarket:unknown)=>db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?')
  .run(JSON.stringify({...legacyManifest,accountIdsByMarket}),first.release);
 try{
  writeDirectory(undefined);
  expect(store.read(r,first.release).accountIdsByMarket).toEqual(view.accountIdsByMarket);
  for(const invalid of [null,{US:['A']},{CN:[],HK:[],US:'A'},{CN:[],HK:[],US:[1]},{...view.accountIdsByMarket,extra:['A']}]){
   writeDirectory(invalid);
   expect(()=>store.read(r,first.release)).toThrow('invalid full account directory');
   expect(()=>store.read({...r,holdings:{...r.holdings,query:'directory-probe'}},first.release)).toThrow('invalid full account directory');
  }
 }finally{db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?').run(compactManifest,first.release);}
 // Recompute raw storage proof to reach dictionary identity/completeness checks.
 const dictionaryRow=compactRows.find(row=>row.kind==='sourceEvidence')!,dictionary=JSON.parse(String(dictionaryRow.payload_json));
 const dictionaryCase=(extra:unknown[],error:string)=>{const refs=[...dictionary,...extra],payload=JSON.stringify(refs),manifest=JSON.parse(compactManifest);manifest.modules.sourceEvidence.count=refs.length;manifest.modules.sourceEvidence.hash=createHash('sha256').update(payload).digest('hex');try{
  db.prepare("UPDATE home_full_module SET payload_json=? WHERE release_id=? AND kind='sourceEvidence'").run(payload,first.release);db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?').run(JSON.stringify(manifest),first.release);expect(()=>validateFull(db,first.release)).toThrow(error);
 }finally{db.prepare("UPDATE home_full_module SET payload_json=? WHERE release_id=? AND kind='sourceEvidence'").run(String(dictionaryRow.payload_json),first.release);db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?').run(compactManifest,first.release);}};
 dictionaryCase([Object.fromEntries(Object.entries(dictionary[0]).reverse())],'invalid full source evidence identities');
 const escaped='雪\u0000"\\[],|';dictionaryCase([{schemaVersion:1,executionId:'a|b',rawVersion:'c',effectiveVersion:escaped},{effectiveVersion:escaped,rawVersion:'b|c',executionId:'a',schemaVersion:1}],'unused full source evidence identity');
 delete legacyManifest.modules.sourceEvidence;delete legacyManifest.versions.sourceEvidence;delete legacyManifest.versions.storageHash;
 for(const key of FULL_MODULES){legacyManifest.modules[key]={...legacyManifest.modules[key],version:'1',hash:fullHash(logical.modules[key])};db.prepare('UPDATE home_full_module SET payload_json=? WHERE release_id=? AND kind=?').run(JSON.stringify(logical.modules[key]),first.release,key);}
 db.prepare("DELETE FROM home_full_module WHERE release_id=? AND kind='sourceEvidence'").run(first.release);db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?').run(JSON.stringify(legacyManifest),first.release);db.prepare('DELETE FROM home_full_query WHERE release_id=?').run(first.release);
 const legacy=store.read(r,first.release);expect({...legacy,manifest:undefined}).toEqual({...view,manifest:undefined});
 // Legacy/generic refs retain complete canonical identity, including extra keys.
 const legacyRaw=String(db.prepare('SELECT manifest_json FROM home_full_release WHERE release_id=?').get(first.release)!.manifest_json),legacyTrades=db.prepare('SELECT trade_set_id,ordinal,trade_json FROM home_holding_trade').all(),generic=JSON.parse(JSON.stringify(logical.modules),(key,value)=>value&&typeof value==='object'&&'executionId' in value&&'rawVersion' in value?{...value,legacyTag:'kept'}:value),genericManifest=JSON.parse(legacyRaw);
 try{
  for(const key of FULL_MODULES){genericManifest.modules[key].hash=fullHash(generic[key]);db.prepare('UPDATE home_full_module SET payload_json=? WHERE release_id=? AND kind=?').run(JSON.stringify(generic[key]),first.release,key);}
  db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?').run(JSON.stringify(genericManifest),first.release);
  for(const row of legacyTrades){const payload=JSON.parse(String(row.trade_json));payload.sourceRef.legacyTag='kept';db.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(JSON.stringify(payload),String(row.trade_set_id),Number(row.ordinal));}
  expect(validateFull(db,first.release)!.modules).toEqual(generic);
  const unequal=JSON.parse(String(trade.trade_json));unequal.sourceRef.legacyTag='changed';db.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(JSON.stringify(unequal),String(trade.trade_set_id),Number(trade.ordinal));expect(()=>validateFull(db,first.release)).toThrow('invalid full allocation part');
 }finally{
  for(const key of FULL_MODULES)db.prepare('UPDATE home_full_module SET payload_json=? WHERE release_id=? AND kind=?').run(JSON.stringify(logical.modules[key]),first.release,key);
  for(const row of legacyTrades)db.prepare('UPDATE home_holding_trade SET trade_json=? WHERE trade_set_id=? AND ordinal=?').run(String(row.trade_json),String(row.trade_set_id),Number(row.ordinal));db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?').run(legacyRaw,first.release);
 }
 expect(validateFull(db,first.release)!.modules).toEqual(logical.modules);
 for(const row of compactRows)db.prepare('INSERT OR REPLACE INTO home_full_module VALUES(?,?,?)').run(first.release,row.kind,row.payload_json);db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?').run(compactManifest,first.release);db.prepare('DELETE FROM home_full_query WHERE release_id=?').run(first.release);
 db.exec("UPDATE executions SET price='11' WHERE id='xb'");const second=buildOnce(path,'2026-01-07T23:00:00Z');expect(second.release).not.toBe(first.release);expect(()=>store.evidence(second.release,view.history.coverage.sourceRefsKey)).toThrow('证据键不存在');expect(store.read(r,first.release).history.coverage.confirmedClosedCount).toBe(3);expect(store.read(r,second.release).history.coverage.confirmedClosedCount).toBe(3);const detailTarget={kind:'position' as const,id:store.search(first.release,'Partial').items[0].id,accountScope:['A'],sourceContext:'search' as const};const firstRound=store.detail(first.release,detailTarget).rounds.find(round=>round.closingExecutionIds.includes('xs')),secondRound=store.detail(second.release,detailTarget).rounds.find(round=>round.closingExecutionIds.includes('xs'));expect(secondRound?.net.value).not.toBe(firstRound?.net.value);
 process.stdout.write('FULL_REAL_SAMPLE '+JSON.stringify({first:first.release,second:second.release,confirmed:view.history.coverage.confirmedClosedCount,universeComplete:view.history.coverage.universeComplete,closedSearch:found.items[0].id,openConfirmed:openView.history.coverage.confirmedClosedCount,historyRows:store.read(historical,first.release).contribution.total,buildMs:first.totalMs})+'\n');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
},60000);
it('anchors validation to the home publication waterline, not unrelated writes, and never caches without it',()=>{
 const {dir,path,db}=setup();try{
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('US:CACHE','CACHE','Cache','US','USD')");
  db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run('cache-open','US:CACHE','A','buy','2026-01-02T15:00:00Z','1','10','0','live',JSON.stringify({source:{platform:'fixture'},accountLabel:'A'}));
  const built=buildOnce(path,'2026-01-03T03:00:00Z');
  const first=validateFull(db,built.release)!;
  db.prepare("INSERT INTO reviews(episode_id,instrument_id,updated_at)VALUES('unrelated-review','US:CACHE','fixture')").run();
  expect(validateFull(db,built.release)).toBe(first);

  // The migration trigger advances the committed waterline across the
  // connection boundary; the payload is then re-read and rejected by its
  // existing hash.
  const writer=new DatabaseSync(path);try{
   initializeSqlite(writer);
   writer.prepare("UPDATE home_full_module SET payload_json=payload_json||' ' WHERE release_id=? AND kind='catalog'").run(built.release);
   expect(()=>validateFull(db,built.release)).toThrow('invalid full module catalog');
  }finally{writer.close();}
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

it('filters a mixed-currency account-market at the published full read boundary without leaking cache results',async()=>{
 const {dir,path,db}=setup();try{
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES"+
   "('CN-SH:USD-CLOSE','USD-CLOSE','USD closed','CN-SH','USD'),"+
   "('CN-SH:USD-ZERO','USD-ZERO','USD zero','CN-SH','USD'),"+
   "('CN-SH:USD-HOLD','USD-HOLD','USD holding','CN-SH','USD'),"+
   "('CN-SH:CNY-CLOSE','CNY-CLOSE','CNY closed','CN-SH','CNY'),"+
   "('CN-SH:HKD-HOLD','HKD-HOLD','HKD holding','CN-SH','HKD'),"+
   "('CN-SH:UNKNOWN','UNKNOWN','Unknown currency','CN-SH','UNKNOWN'),"+
   "('US:CNY-ONLY','CNY-ONLY','US CNY only','US','CNY')");
  const add=(id:string,instrument:string,side:string,quantity:string,price:string,day:string)=>db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run(id,instrument,'A',side,day+'T06:00:00Z',quantity,price,'0','live',JSON.stringify({source:{platform:'fixture'},accountLabel:'A'}));
  add('usd-close-buy','CN-SH:USD-CLOSE','buy','1','10','2026-01-02');add('usd-close-sell','CN-SH:USD-CLOSE','sell','1','15','2026-01-05');
  add('usd-zero-buy','CN-SH:USD-ZERO','buy','1','10','2026-01-02');add('usd-zero-sell','CN-SH:USD-ZERO','sell','1','10','2026-01-05');
  add('usd-hold-buy','CN-SH:USD-HOLD','buy','2','10','2026-01-02');
  add('cny-close-buy','CN-SH:CNY-CLOSE','buy','1','10','2026-01-02');add('cny-close-sell','CN-SH:CNY-CLOSE','sell','1','14','2026-01-05');
  add('hkd-hold-buy','CN-SH:HKD-HOLD','buy','2','10','2026-01-02');
  add('unknown-buy','CN-SH:UNKNOWN','buy','1','10','2026-01-02');add('unknown-sell','CN-SH:UNKNOWN','sell','1','12','2026-01-05');
  add('us-cny-buy','US:CNY-ONLY','buy','1','20','2026-01-02');
  const pairing=new BusinessPairingStore(db);
  const confirm=(instrumentId:string,openingExecutionId:string,closingExecutionId:string)=>{
   const scope={accountId:'A',instrumentId},inspection=pairing.inspectScope(scope);
   pairing.save({scope,expectedRevision:inspection.revision,expectedFingerprint:inspection.fingerprint,confirmedBy:'fixture',basis:'mixed native currency',rounds:[{id:`round-${instrumentId}`,closingExecutionIds:[closingExecutionId],pairings:[{openingExecutionId,closingExecutionId,quantity:'1'}]}]});
  };
  confirm('CN-SH:USD-CLOSE','usd-close-buy','usd-close-sell');confirm('CN-SH:USD-ZERO','usd-zero-buy','usd-zero-sell');
  confirm('CN-SH:CNY-CLOSE','cny-close-buy','cny-close-sell');confirm('CN-SH:UNKNOWN','unknown-buy','unknown-sell');
  const quote=db.prepare("INSERT INTO daily_candles(instrument_id,date,adjustment_mode,open,high,low,close,currency,provider)VALUES(?,?,'raw',?,?,?,?,?,'fixture')");
  quote.run('CN-SH:USD-HOLD','2026-01-16','12','12','12','12','USD');quote.run('CN-SH:HKD-HOLD','2026-01-14','12','12','12','12','HKD');quote.run('CN-SH:UNKNOWN','2026-01-16','12','12','12','12','UNKNOWN');quote.run('US:CNY-ONLY','2026-01-16','20','20','20','20','CNY');
  const missing=buildOnce(path,'2026-01-15T03:00:00Z'),hkd=defaultFullRequest('2026-01-15');
  hkd.selection.nativeCurrency='HKD';
  const unpriced=new FullHomeStore(db).read(hkd,missing.release);
  expect(unpriced.core.holdings.rows.map(row=>row.code)).toEqual(['HKD-HOLD']);
  expect(unpriced.core.holdings.rows[0].marketValue).toMatchObject({value:null,originals:{HKD:'24'},reasons:['HKD/CNY 边界汇率缺失']});
  quote.run('CN-SH:HKD-HOLD','2026-01-16','12','12','12','12','HKD');
  replaceFxSnapshot(db,{version:1,baseCurrency:'CNY',rates:{CNY:1,USD:7,HKD:1},source:{id:'frankfurter-ecb',label:'fixture',url:'https://example.com',attributionUrl:'https://example.com'},rateDate:'2026-01-15',fetchedAt:'2026-01-16T00:00:00Z',lastAttemptedAt:'2026-01-16T00:00:00Z',cacheStatus:'fresh'});
  const built=buildOnce(path,'2026-01-17T03:00:00Z'),store=new FullHomeStore(db),base=defaultFullRequest('2026-01-17');
  base.selection.market='CN';base.selection.accountId='A';base.currentPeriod={preset:'custom',from:'2026-01-01',to:'2026-01-17'};base.historyRange={fromYear:2026,toYear:2026};base.contribution.category='all';
  const read=async(input:typeof base)=>{const response=fullHttp(db,'full',new URLSearchParams({request:JSON.stringify(input),version:JSON.stringify(built.release)}));expect(response.status).toBe(200);return response.json() as Promise<FullResultV1>;};
  const all=await read(base);
  expect(all.request.selection.nativeCurrency).toBeUndefined();
  expect(all.core.holdings.rows.map(row=>row.code).sort()).toEqual(['HKD-HOLD','USD-HOLD']);
  expect(all.core.holdings.rows.find(row=>row.code==='HKD-HOLD')?.marketValue.value).toBe('24');
  expect(store.search(built.release,'UNKNOWN').items.map(item=>item.currency)).toEqual(['UNKNOWN']);
  const yuan=structuredClone(base);yuan.selection.nativeCurrency='CNY';
  expect((await read(yuan)).contribution.rows.map(row=>row.code)).toEqual(['CNY-CLOSE']);

  const usd=structuredClone(base);usd.selection.nativeCurrency='USD';const usdView=await read(usd);
  expect(usdView.selectionKey).not.toBe(all.selectionKey);
  expect(usdView.request.selection.nativeCurrency).toBe('USD');
  expect(usdView.core.metrics.net).toMatchObject({value:'63',currency:'CNY'});
  expect(usdView.core.series.points.at(-1)?.periodNet).toMatchObject({value:'63',currency:'CNY'});
  expect(usdView.history.net).toMatchObject({value:'35.00',currency:'CNY'});
  expect(usdView.history.coverage).toMatchObject({confirmedClosedCount:2,unknownNetCount:0});
  expect(usdView.contribution.net).toMatchObject({value:'63.00',currency:'CNY'});
  expect(usdView.contribution.rows.map(row=>row.code).sort()).toEqual(['USD-CLOSE','USD-HOLD','USD-ZERO']);
  expect(usdView.contribution.rows.find(row=>row.code==='USD-ZERO')?.net).toMatchObject({value:'0.00',currency:'CNY'});
  expect(usdView.core.holdings.rows.map(row=>row.code)).toEqual(['USD-HOLD']);
  const queried=structuredClone(usd);queried.holdings.query='USD-HOLD';const queriedView=await read(queried);expect(queriedView.core.holdings.rows.map(row=>row.code)).toEqual(['USD-HOLD']);
  const exported=store.export(usd,built.release);expect(exported).toContain('USD-HOLD');expect(exported).not.toContain('CNY-CLOSE');expect(exported).not.toContain('HKD-HOLD');
  const exportResponse=fullHttp(db,'full-export',new URLSearchParams({request:JSON.stringify(usd),version:JSON.stringify(built.release)}));expect(exportResponse.status).toBe(200);expect(await exportResponse.text()).toContain('USD-HOLD');
  const target=usdView.core.holdings.rows[0];const detailResponse=fullHttp(db,'detail',new URLSearchParams({target:JSON.stringify({kind:'position',id:target.id,accountScope:['A'],sourceContext:'currency-test'}),version:JSON.stringify(built.release)}));expect(detailResponse.status).toBe(200);expect(await detailResponse.json()).toMatchObject({items:[{currency:'USD'}]});

  const empty=structuredClone(base);empty.selection.market='US';empty.selection.nativeCurrency='USD';const emptyView=await read(empty);expect(emptyView.core.holdings.total).toBe(0);expect(emptyView.core.holdings.rows).toEqual([]);expect(emptyView.contribution.rows).toEqual([]);expect(emptyView.history.coverage.confirmedClosedCount).toBe(0);
  const backToAll=await read(base);expect(backToAll.core.metrics).toEqual(all.core.metrics);expect(backToAll.history).toEqual(all.history);expect(backToAll.contribution).toEqual(all.contribution);expect(backToAll.queryArtifactId).toBe(all.queryArtifactId);
  const usdAgain=await read(usd);expect(usdAgain.core.metrics).toEqual(usdView.core.metrics);expect(usdAgain.queryArtifactId).toBe(usdView.queryArtifactId);expect(Number(db.prepare('SELECT count(*) n FROM home_full_query WHERE release_id=?').get(built.release)!.n)).toBeGreaterThanOrEqual(3);
  for(const invalid of ['EUR',[],['USD'],null]){const candidate=structuredClone(base) as unknown as {selection:{nativeCurrency?:unknown}};candidate.selection.nativeCurrency=invalid;expect(()=>parseFullRequest(candidate)).toThrow('完整首页请求参数无效');}
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
},60000);
it('publishes one verifiable short close per transaction-table record without a pairing confirmation',()=>{
 const {dir,path,db}=setup();try{
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('US:S','S','Short','US','USD')");
  const add=db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)');
  add.run('ss-open','US:S','A','sell','2026-01-02T15:00:00Z','50','103.51','2.30','live',JSON.stringify({source:{platform:'fixture',positionEffect:'open-short'},accountLabel:'A'}));
  add.run('ss-close','US:S','A','buy','2026-01-03T15:00:00Z','50','102.43','2.19','live',JSON.stringify({source:{platform:'fixture',positionEffect:'close-short'},accountLabel:'A'}));
  const built=buildOnce(path,'2026-01-04T03:00:00Z'),full=validateFull(db,built.release)!;
  expect(full.modules.closeRounds).toHaveLength(1);expect(full.modules.closeRounds[0]).toMatchObject({closingExecutionIds:['ss-close'],gross:{currency:'USD',value:'54.00'},net:{currency:'USD',value:'49.51'},category:'short'});
  const view=new FullHomeStore(db).read(defaultFullRequest('2026-01-04'),built.release);expect(view.history.coverage.confirmedClosedCount).toBe(1);expect(view.history.coverage.unknownNetCount).toBe(0);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
it('keeps an explicit close with no opening pair as a readable unknown-money round',()=>{
 const {dir,path,db}=setup();try{
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('US:U','U','Unpaired','US','USD')");
  db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run('unpaired-close','US:U','A','sell','2026-01-03T15:00:00Z','5','10','0','live',JSON.stringify({source:{platform:'fixture',positionEffect:'close-long'},accountLabel:'A'}));
  const built=buildOnce(path,'2026-01-04T03:00:00Z'),full=validateFull(db,built.release)!;
  expect(full.modules.closeRounds).toHaveLength(1);expect(full.modules.closeRounds[0]).toMatchObject({closingExecutionIds:['unpaired-close'],pairings:[],net:{value:null}});
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
it('rejects a missing full module and requires publication fence',()=>{
 const {dir,db}=setup();try{
 const source=readSourceSnapshot(db,'2026-01-08T03:00:00Z'),pairing=new BusinessPairingStore(db);const core=buildRelease(source,'full-fence');core.full=buildFullRelease(source,core,{inspections:pairing.readFullInspections(source),financial:pairing.readAll(source)});const store=new HomeStore(db);store.stage(core);
 expect(()=>store.publish(core.id,null)).toThrow('requires fence');const refresh=new HomeRefresh(db);expect(refresh.claim('test',Date.now(),60000,true)).toBe(true);db.prepare("DELETE FROM home_full_module WHERE release_id=? AND kind='catalog'").run(core.id);expect(()=>store.publish(core.id,null,{owner:'test',now:Date.now()})).toThrow('missing full module');expect(store.head()).toBeNull();
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
it.runIf(!!process.env.FULL_HOME_SNAPSHOT)('builds and reads an immutable full release from an explicit private copy of the real snapshot',()=>{
 const {dir,path,db}=setup();db.close();try{
 copyFileSync(process.env.FULL_HOME_SNAPSHOT!,path);chmodSync(path,0o600);const built=buildOnce(path);const read=new DatabaseSync(path);try{initializeSqlite(read);const store=new FullHomeStore(read),r=defaultFullRequest(new Date(Date.now()+8*3600000).toISOString().slice(0,10));const start=performance.now(),view=store.read(r,built.release);expect(view.schema).toBe('full-home-v1');expect(view.catalogCount).toBeGreaterThan(0);process.stdout.write('FULL_SNAPSHOT '+JSON.stringify({release:built.release,executions:built.executions,catalog:view.catalogCount,sourceSequence:view.manifest.sourceSequence,readMs:performance.now()-start,buildMs:built.totalMs,coverage:{...view.history.coverage,affectedSourceRefs:store.evidence(view.releaseId,view.history.coverage.sourceRefsKey).sourceRefs.length}})+'\n');}finally{read.close();}
 }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
it('includes opening floating profit in current contribution and fixes financial order to the release FX',()=>{
 const {dir,path,db}=setup();try{
 db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('CN-SH:X','X','Current','CN-SH','CNY'),('CN-SH:Y','Y','Seventy','CN-SH','CNY'),('US:U','U','TenUSD','US','USD')");
 const add=(id:string,i:string,side:string,q:string,p:string,at:string)=>db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,i,'A',side,at,q,p,'0','live',JSON.stringify({source:{platform:'fixture'},accountLabel:'A'}));
 add('xb','CN-SH:X','buy','10','10','2026-01-12T06:00:00Z');add('xs','CN-SH:X','sell','10','25','2026-01-14T06:00:00Z');add('yb','CN-SH:Y','buy','1','70','2026-01-12T06:00:00Z');add('ub','US:U','buy','1','10','2026-01-12T15:00:00Z');
 const quote=(i:string,d:string,p:string,c:string)=>db.prepare("INSERT INTO daily_candles(instrument_id,date,adjustment_mode,open,high,low,close,currency,provider)VALUES(?,?,'raw',?,?,?,?,?,'yahoo')").run(i,d,p,p,p,p,c);
 quote('CN-SH:X','2026-01-12','20','CNY');quote('CN-SH:X','2026-01-13','20','CNY');quote('CN-SH:X','2026-01-14','25','CNY');quote('CN-SH:Y','2026-01-13','70','CNY');quote('US:U','2026-01-12','10','USD');quote('CN-SH:Y','2026-01-15','70','CNY');quote('US:U','2026-01-15','10','USD');quote('CN-SH:Y','2026-01-16','70','CNY');quote('US:U','2026-01-16','10','USD');
 const pairing=new BusinessPairingStore(db),scope={accountId:'A',instrumentId:'CN-SH:X'},v=pairing.inspectScope(scope);pairing.save({scope,expectedRevision:v.revision,expectedFingerprint:v.fingerprint,confirmedBy:'fixture',basis:'close',rounds:[{id:'round',closingExecutionIds:['xs'],pairings:[{openingExecutionId:'xb',closingExecutionId:'xs',quantity:'10'}]}]});
 const fx=(rate:number)=>replaceFxSnapshot(db,{version:1,baseCurrency:'CNY',rates:{CNY:1,HKD:1,USD:rate},source:{id:'frankfurter-ecb',label:'fixture',url:'https://example.com',attributionUrl:'https://example.com'},rateDate:'2026-01-15',fetchedAt:'2026-01-16T00:00:00Z',lastAttemptedAt:'2026-01-16T00:00:00Z',cacheStatus:'fresh'});
 fx(8);const first=buildOnce(path,'2026-01-17T03:00:00Z'),r=defaultFullRequest('2026-01-17');r.currentPeriod={preset:'custom',from:'2026-01-14',to:'2026-01-17'};r.holdings.sort='marketValue';r.holdings.direction='desc';
 const store=new FullHomeStore(db),old=store.read(r,first.release),x=old.contribution.rows.find(v=>v.code==='X')!;expect(x.realized.value).toBe('150.00');expect(x.unrealizedChange.value).toBe('-100.00');expect(x.net.value).toBe('50.00');expect(old.core.holdings.rows[0].code).toBe('U');
 r.contribution.localOpenOnly=true;const openOnly=store.read(r,first.release).contribution;
 expect(openOnly.rows.map(v=>v.code).sort()).toEqual(['U','Y']);expect(openOnly.net.value).toBe('0.00');expect(openOnly.markets.find(v=>v.market==='all')!.net.value).toBe('0.00');
 expect(openOnly.categories.find(v=>v.category==='long')).toMatchObject({net:{value:'0.00'},realized:{value:'0.00'},unrealizedChange:{value:'0.00'},count:2});
 expect(openOnly.coverage).toEqual(old.contribution.coverage);
 r.contribution.localOpenOnly=false;expect(store.read(r,first.release).contribution.categories.find(v=>v.category==='long')!.net.value).toBe('50.00');
 r.contribution.drillMarket='US';const drilled=store.read(r,first.release).contribution;expect(drilled.net.value).toBe('0.00');expect(drilled.categories.find(v=>v.category==='long')!.net.value).toBe('50.00');r.contribution.drillMarket='all';
 fx(6);const second=buildOnce(path,'2026-01-17T03:00:00Z');expect(store.read(r,second.release).core.holdings.rows[0].code).toBe('Y');expect(store.read(r,first.release).core.holdings.rows[0].code).toBe('U');expect(store.export(r,first.release).split('\n')[1]).toContain('TenUSD');expect(store.export(r,second.release).split('\n')[1]).toContain('Seventy');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
},60000);

it('conserves round cents, reads real asset metadata, scopes review absence and rejects malformed full candidates',()=>{
 const {dir,path,db}=setup();try{
 const metadata=JSON.stringify({market:'CN-SH',symbol:'X',name:'Cents',assetType:'stock',source:'statement',confidence:'statement',resolvedAt:'2026-01-01T00:00:00Z'});
 db.prepare("INSERT INTO instruments(id,symbol,name,market,currency,metadata_json)VALUES('CN-SH:X','X','Cents','CN-SH','CNY',?)").run(metadata);
 const add=(id:string,side:string,q:string,p:string,fee:string,day:string)=>db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,'CN-SH:X','A',side,day+'T06:00:00Z',q,p,fee,'live',JSON.stringify({source:{platform:'fixture'},accountLabel:'A'}));
 add('buy','buy','2','1','0.01','2026-01-12');add('sell1','sell','1','2.004','0','2026-01-13');add('sell2','sell','1','2.004','0','2026-01-14');
 const pairing=new BusinessPairingStore(db),scope={accountId:'A',instrumentId:'CN-SH:X'},v=pairing.inspectScope(scope);pairing.save({scope,expectedRevision:v.revision,expectedFingerprint:v.fingerprint,confirmedBy:'fixture',basis:'two explicit closes',rounds:['sell1','sell2'].map(id=>({id,closingExecutionIds:[id],pairings:[{openingExecutionId:'buy',closingExecutionId:id,quantity:'1'}]}))});
 db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('US:OTHER','OTHER','Other','US','USD')");
 db.prepare('INSERT INTO reviews(episode_id,instrument_id,review_json,updated_at)VALUES(?,?,?,?)').run('unrelated','US:OTHER',JSON.stringify({episodeId:'unrelated',instrumentId:'US:OTHER',review:{completed:true}}),'2026-01-15T00:00:00Z');
 const built=buildOnce(path,'2026-01-17T03:00:00Z'),store=new FullHomeStore(db),r=defaultFullRequest('2026-01-17');r.selection.assetTypes=['stock'];r.selection.review='pending';r.historyRange={fromYear:2026,toYear:2026};
 const view=store.read(r,built.release);expect(view.history.coverage.confirmedClosedCount).toBe(2);expect(view.history.fees.value).toBe('0.01');expect(view.capabilities.assetTypes).toBe(true);
 const detail=store.detail(built.release,{kind:'instrument',id:'CN-SH:X',accountScope:['A'],sourceContext:'test'});expect(detail.rounds.map(r=>r.fees[0].value)).toEqual(['0.01','0.00']);expect(detail.rounds[0].net.value).toBe('0.99');expect(detail.rounds[1].gross.value).toBe('1.01');
 const original=JSON.parse(String(db.prepare("SELECT payload_json FROM home_full_module WHERE release_id=? AND kind='closeRounds'").get(built.release)!.payload_json)),duplicate=[...original,original[0]],manifest=JSON.parse(String(db.prepare('SELECT manifest_json FROM home_full_release WHERE release_id=?').get(built.release)!.manifest_json));manifest.modules.closeRounds.count=duplicate.length;manifest.modules.closeRounds.hash=manifest.versions?.storageHash==='sha256-json-utf8-v1'?createHash('sha256').update(JSON.stringify(duplicate)).digest('hex'):fullHash(duplicate);db.prepare("UPDATE home_full_module SET payload_json=? WHERE release_id=? AND kind='closeRounds'").run(JSON.stringify(duplicate),built.release);db.prepare('UPDATE home_full_release SET manifest_json=? WHERE release_id=?').run(JSON.stringify(manifest),built.release);expect(()=>store.read(r,built.release)).toThrow('invalid close round identity');
 db.prepare('DELETE FROM home_full_release WHERE release_id=?').run(built.release);expect(()=>new HomeStore(db).publish(built.release,built.release)).toThrow('required full manifest missing');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
},60000);

it('publishes financial closes independently of business round confirmation and allocates only closed fees',()=>{
 const {dir,path,db}=setup();try{
 db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('CN-SH:F','F','Financial','CN-SH','CNY')");
 const add=(id:string,side:string,q:string,p:string,fee:string,day:string)=>db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,'CN-SH:F','A',side,day+'T06:00:00Z',q,p,fee,'live',JSON.stringify({source:{platform:'fixture'},accountLabel:'A'}));
 add('open','buy','100','10','2','2025-12-29');add('partial','sell','40','12','1','2026-01-05');
 const built=buildOnce(path,'2026-02-17T03:00:00Z'),store=new FullHomeStore(db),r=defaultFullRequest('2026-02-17');r.historyRange={fromYear:2026,toYear:2026};
 const v=store.read(r,built.release);expect(v.history.coverage.confirmedClosedCount).toBe(1);expect(v.history.coverage.closedCount).toBe(1);expect(v.history.winRate).toBe('100.00');expect(v.core.holdings.rows.find(row=>row.code==='F')?.quantity).toBe('60');
 // 40*(12-10) - 2*(40/100) - 1 = 78.2; entry fee for 60 open shares is excluded.
 const queriesBefore=Number(db.prepare('SELECT count(*) n FROM home_full_query').get()!.n);expect(store.publishFinancialPartitions(built.release,[r]).count).toBe(1);expect(Number(db.prepare('SELECT count(*) n FROM home_full_query').get()!.n)).toBe(queriesBefore);
 db.exec('DELETE FROM home_full_query');expect(store.read(r,built.release).history).toEqual(v.history);
 expect(v.history.net.value).toBe('78.20');expect(v.history.fees.value).toBe('1.80');expect(v.history.buckets[0]).toMatchObject({net:{value:'78.20'},fees:{value:'1.80'},cumulativeNet:{value:'78.20'}});
 expect(v.history.buckets[1].net).toMatchObject({value:null,reasons:['no-closed-transactions']});expect(v.history.buckets[1].cumulativeNet.value).toBe('78.20');
 r.contribution.mode='historical';expect(store.read(r,built.release).contribution.rows[0]).toMatchObject({net:{value:'78.20'},fees:{value:'1.80'},roundCount:1});
 r.historyRange={fromYear:2025,toYear:2026};expect(store.read(r,built.release).history.years[1].net.value).toBe('78.20');
 const full=validateFull(db,built.release)!;
 const legacy=store['objects'](full,new Set(full.modules.catalog.map(c=>c.positionKey)));
 for(const object of legacy)for(const day of [object.current,...object.boundaries])for(const b of Object.values(day.buckets)){delete b.closedFees;delete b.closedFeesMissing;delete b.closedTransactions;}
 expect(store['historicalFinancial'](full,legacy,'2026-01-01','2026-01-31',false)).toMatchObject({net:{value:'78.20'},fees:{value:null,reasons:['closed-fees-not-published']}});
 expect(store['historicalFinancial'](full,legacy,'2026-02-01','2026-02-17',false).net).toMatchObject({value:null,reasons:['closed-transactions-not-published']});

 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
},60000);
it('converts a cross-currency close from native ledger facts and preserves unknown when FX disappears',()=>{
 const {dir,path,db}=setup();try{
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('HK:FX','FX','Cross currency','HK','HKD')");
  const add=(id:string,side:string,q:string,p:string,fee:string,day:string,evidence:object={})=>db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,'HK:FX','A',side,day+'T06:00:00Z',q,p,fee,'live',JSON.stringify({source:{platform:'fixture',...evidence},accountLabel:'A'}));
  add('fx-open','buy','100','10','0','2026-01-02');add('fx-close','sell','100','59.6','361.06','2026-01-05',{settlement:{currency:'CNY',quantity:'100',grossAmount:'4225.23',netAmount:'3864.17',fees:{commission:'361.06'}}});
  const snapshot=(rates:Record<string,number>)=>replaceFxSnapshot(db,{version:1,baseCurrency:'CNY',rates:{CNY:1,...rates} as Parameters<typeof replaceFxSnapshot>[1]['rates'],source:{id:'frankfurter-ecb',label:'fixture',url:'https://example.com',attributionUrl:'https://example.com'},rateDate:'2026-01-15',fetchedAt:'2026-01-16T00:00:00Z',lastAttemptedAt:'2026-01-16T00:00:00Z',cacheStatus:'fresh'});
  snapshot({HKD:0.8518608870967743,USD:7});
  const first=buildOnce(path,'2026-01-17T03:00:00Z'),store=new FullHomeStore(db),r=defaultFullRequest('2026-01-17');r.historyRange={fromYear:2026,toYear:2026};
  const known=store.read(r,first.release),knownRound=JSON.parse(String(db.prepare("SELECT payload_json FROM home_full_module WHERE release_id=? AND kind='closeRounds'").get(first.release)!.payload_json)).find((round:{closingExecutionIds:string[]})=>round.closingExecutionIds.includes('fx-close'));expect(known.history.net.value).toBe('3864.17');expect(knownRound.net).toMatchObject({currency:'CNY',value:'3864.17'});expect(knownRound.fees).toEqual(expect.arrayContaining([expect.objectContaining({currency:'CNY',value:'361.06'})]));
  snapshot({HKD:0.8518608870967743,USD:7});const missingSource=readSourceSnapshot(db,'2026-01-17T03:00:00Z');delete (missingSource.currentFx as Record<string,unknown>).HKD;const missingCore=buildRelease(missingSource,'cross-missing-fx'),missingFull=buildFullRelease(missingSource,missingCore,{inspections:new BusinessPairingStore(db).readFullInspections(missingSource),financial:new BusinessPairingStore(db).readAll(missingSource)}),missingRound=missingFull.modules.closeRounds.find(round=>round.closingExecutionIds.includes('fx-close'))!;
  expect(missingRound.net.value).toBeNull();expect(missingRound.net.reasons).toEqual(expect.arrayContaining(['HKD/CNY 边界汇率缺失']));
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
},60000);
it('adds published security cents consistently in history totals, years and cumulative amounts',()=>{
 const {dir,path,db}=setup();try{
 for(const code of ['A','B']){
 db.prepare('INSERT INTO instruments(id,symbol,name,market,currency)VALUES(?,?,?,?,?)').run('CN-SH:'+code,code,code,'CN-SH','CNY');
 for(const [suffix,side,price,day] of [['b','buy','1','2026-01-02'],['s','sell','1.004',code==='A'?'2026-01-05':'2026-02-05']])db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run(code+suffix,'CN-SH:'+code,'A',side,day+'T06:00:00Z','1',price,'0','live',JSON.stringify({source:{platform:'fixture'},accountLabel:'A'}));
 }
 const built=buildOnce(path,'2026-03-17T03:00:00Z'),r=defaultFullRequest('2026-03-17');r.historyRange={fromYear:2026,toYear:2026};const h=new FullHomeStore(db).read(r,built.release).history;
 expect(h.net.value).toBe('0.00');expect(h.buckets[0].net.value).toBe('0.00');expect(h.buckets[1].net.value).toBe('0.00');expect(h.buckets[1].cumulativeNet.value).toBe('0.00');expect(h.years[0].net.value).toBe('0.00');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
},60000);
it('publishes fee-only market membership for daily, ranged and unknown-amount evidence without inferring unassigned markets',()=>{
 const {dir,db}=setup();try{
  const source=readSourceSnapshot(db,'2026-02-08T03:00:00Z');
  source.monthly.push({documentId:'fee-proof',templateIds:[],positions:[],reviewRequired:false,events:[
   {id:'day',accountId:'daily',market:'HK',date:'2026-01-02',kind:'fee',amount:'-2',currency:'HKD',description:'fee',source:[]},
   {id:'month',accountId:'monthly',market:'US',date:'2026-01',kind:'fee',amount:'-3',currency:'USD',description:'fee',source:[]},
   {id:'unknown-value',accountId:'unknown-value',market:'CN-SH',date:'2026-01-02',kind:'fee',description:'fee',source:[]},
   {id:'unknown-market',accountId:'unassigned',date:'2026-01-02',kind:'fee',amount:'-1',currency:'USD',description:'fee',source:[]},
  ]});
  const core=buildRelease(source,'fee-directory'),pairing=new BusinessPairingStore(db);
  const full=buildFullRelease(source,core,{inspections:pairing.readFullInspections(source),financial:pairing.readAll(source)});
  expect(full.manifest.accountIdsByMarket).toEqual({CN:['unknown-value'],HK:['daily'],US:['monthly']});
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
it('reads last-3-months through the formal full path and keeps its financial view equal to the same custom window',async()=>{
 const {dir,path,db}=setup();try{
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency)VALUES('CN-SH:WIN','WIN','Winner','CN-SH','CNY'),('CN-SH:OPEN','OPEN','Open holding','CN-SH','CNY')");
  const add=(id:string,instrument:string,side:string,quantity:string,price:string,day:string)=>db.prepare('INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,instrument,'A',side,day+'T06:00:00Z',quantity,price,'0','live',JSON.stringify({source:{platform:'fixture'},accountLabel:'A'}));
  add('win-buy','CN-SH:WIN','buy','10','10','2026-07-02');add('win-sell','CN-SH:WIN','sell','10','15','2026-07-03');add('open-buy','CN-SH:OPEN','buy','3','20','2026-06-30');
  const pairing=new BusinessPairingStore(db),scope={accountId:'A',instrumentId:'CN-SH:WIN'},inspection=pairing.inspectScope(scope);
  pairing.save({scope,expectedRevision:inspection.revision,expectedFingerprint:inspection.fingerprint,confirmedBy:'fixture',basis:'last-3-months full-path',rounds:[{id:'win-round',closingExecutionIds:['win-sell'],pairings:[{openingExecutionId:'win-buy',closingExecutionId:'win-sell',quantity:'10'}]}]});
  // The Shanghai business date is Saturday. The latest completed session is Friday.
  const quote=db.prepare("INSERT INTO daily_candles(instrument_id,date,adjustment_mode,open,high,low,close,currency,provider)VALUES(?,?,'raw',?,?,?,?,?,'fixture')");
  quote.run('CN-SH:OPEN','2026-06-30','20','20','20','20','CNY');quote.run('CN-SH:OPEN','2026-09-18','20','20','20','20','CNY');
  const built=buildOnce(path,'2026-09-18T16:01:00Z'),day='2026-09-19',from='2026-07-01';
  const request=defaultFullRequest(day);request.currentPeriod={preset:'last-3-months',from,to:day};request.historyRange={fromYear:2026,toYear:2026};
  const read=async(input:typeof request)=>{const response=fullHttp(db,'full',new URLSearchParams({request:JSON.stringify(input),version:JSON.stringify(built.release)}));expect(response.status).toBe(200);return response.json() as Promise<FullResultV1>;};
  const last3=await read(request);
  expect(last3.manifest.businessDate).toBe(day);
  expect(last3.request.currentPeriod).toEqual({preset:'last-3-months',from,to:day});
  expect(last3.core.metrics.net).toMatchObject({value:'50',currency:'CNY'});
  expect(last3.history.net).toMatchObject({value:'50.00',currency:'CNY'});
  expect(last3.history.buckets.find((bucket:{key:string})=>bucket.key==='2026-07')).toMatchObject({net:{value:'50.00'},cumulativeNet:{value:'50.00'},count:1,knownWins:1});
  expect(last3.core.series.points.find((point:{businessDate:string})=>point.businessDate===day)?.periodNet).toMatchObject({value:'50',currency:'CNY'});
  expect(last3.contribution.net).toMatchObject({value:'50.00',currency:'CNY'});
  expect(last3.contribution.rows.find((row:{code:string})=>row.code==='WIN')?.net).toMatchObject({value:'50.00',currency:'CNY'});
  expect(last3.core.holdings.rows).toEqual(expect.arrayContaining([expect.objectContaining({code:'OPEN',quantity:'3'})]));

  const custom=structuredClone(request);custom.currentPeriod.preset='custom';
  const sameWindow=await read(custom);
  expect(sameWindow.core.metrics).toEqual(last3.core.metrics);expect(sameWindow.core.series.points).toEqual(last3.core.series.points);expect(sameWindow.core.holdings).toEqual(last3.core.holdings);expect(sameWindow.history).toEqual(last3.history);expect(sameWindow.contribution).toEqual(last3.contribution);

  const wrongPresetWindow=structuredClone(request);Object.assign(wrongPresetWindow.currentPeriod,{from:'2026-06-30',to:day});
  const invalidValue=structuredClone(request);Object.assign(invalidValue.currentPeriod,{from:'not-a-day'});
  const invalidPreset=structuredClone(request);Object.assign(invalidPreset.currentPeriod,{preset:'rolling-90'});
  for(const invalid of [wrongPresetWindow,invalidValue,invalidPreset])expect(()=>parseFullRequest(invalid)).toThrow(/完整首页请求参数无效|近3个自然月/);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
