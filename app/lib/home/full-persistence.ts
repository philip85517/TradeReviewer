import {metricObjectVersion} from './metric-objects';
import {createHash} from 'node:crypto';
import {encodeSourceEvidence,isStrictExecutionRef,sourceEvidenceDecoder} from './full-source-evidence';
import type {ExecutionContentRef} from './execution-content-ref';
import {decimal} from './period';
import type {DatabaseSync} from 'node:sqlite';
import {FULL_MODULES,FULL_SCHEMA,type FullManifestV1} from './full-contracts';
import {fullCanonical,fullHash,type FullBuild,type FullModules} from './full-projection';
import {HOME_CATALOG_VERSION,HOME_POLICY} from './contracts';
const persistedJsonHash=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
export function stageFull(db:DatabaseSync,full:FullBuild){
 const {manifest,modules}=full;
 manifest.scopeRefs=db.prepare('SELECT scope_id,scope_version FROM home_release_scope WHERE release_id=? ORDER BY scope_id').all(manifest.releaseId).map(r=>({id:String(r.scope_id),version:String(r.scope_version)}));
 manifest.versions={native:HOME_POLICY,closeRound:'visible-close-round-v3-flat-net-order',allocation:'source-partition-metrics-v6',effectiveReview:'effective-completion-v1',catalog:HOME_CATALOG_VERSION,query:'full-home-query-v1'};
 manifest.marketCutoffs=Object.assign({},...db.prepare('SELECT metadata_json FROM home_scope_result s JOIN home_release_scope r USING(scope_version) WHERE r.release_id=?').all(manifest.releaseId).map(r=>JSON.parse(String(r.metadata_json)).marketCutoffs??{}));
 if(manifest.schema!==FULL_SCHEMA||!manifest.moduleComplete)throw new Error('invalid full manifest');
 for(const key of FULL_MODULES){const ref=manifest.modules[key],rows=modules[key];if(!ref?.complete||!Array.isArray(rows)||rows.length!==ref.count||fullHash(rows)!==ref.hash)throw new Error('incomplete full module '+key);}
 const stored=encodeSourceEvidence(modules),evidenceJson=JSON.stringify(stored.refs),payloads=Object.fromEntries(FULL_MODULES.map(key=>[key,JSON.stringify(stored.modules[key])]));
 manifest.modules.sourceEvidence={hash:persistedJsonHash(evidenceJson),count:stored.refs.length,version:'1',complete:true};
 manifest.versions.sourceEvidence='source-ref-dictionary-v1';manifest.versions.storageHash='sha256-json-utf8-v1';
 for(const key of FULL_MODULES)manifest.modules[key]={...manifest.modules[key],version:'2',hash:persistedJsonHash(payloads[key])};
 db.exec('BEGIN IMMEDIATE');try{
 db.prepare('INSERT INTO home_full_release VALUES(?,?,?)').run(manifest.releaseId,JSON.stringify(manifest),Date.now());
 const insert=db.prepare('INSERT INTO home_full_module VALUES(?,?,?)');for(const key of FULL_MODULES)insert.run(manifest.releaseId,key,payloads[key]);insert.run(manifest.releaseId,'sourceEvidence',evidenceJson);
 db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
}
type ValidationInputs={manifest:string;modules:[string,string][];release:string;scopes:string;trades:Record<string,unknown>[]};
type ValidatedRelease={inputs:ValidationInputs;full:FullBuild;revision:string|null};
/**
 * Only the home publication tables own this cache waterline.  Database-wide
 * `total_changes()` is deliberately not used here: an unrelated review or
 * setting write on this connection must not force every large home module to
 * be parsed again.  The migration-owned row is advanced by triggers on the
 * release and its immutable source tables, so writes from another connection
 * are observed on the next read as well.
 *
 * A transaction may roll back its validated bytes, so it never supplies a
 * reusable revision.  Missing/invalid waterline state is also non-cacheable;
 * in particular, it must never turn a missing guard into a cache hit.
 */
function validationRevision(db:DatabaseSync):string|null{
 if(db.isTransaction)return null;
 try{
  const waterline=db.prepare('SELECT revision FROM home_validation_revision WHERE id=1').get() as {revision?:unknown}|undefined;
  if(!waterline||!Number.isSafeInteger(Number(waterline.revision)))return null;
  const schema=db.prepare('SELECT schema_version AS value FROM pragma_schema_version').get() as {value?:unknown}|undefined;
  if(!schema||!Number.isSafeInteger(Number(schema.value)))return null;
  return `${String(waterline.revision)}/${String(schema.value)}`;
 }catch{
  // Older or partially initialized databases have no waterline.  They may
  // still be fully validated, but every call must take the complete path.
  return null;
 }
}
const validatedByConnection=new WeakMap<DatabaseSync,Map<string,ValidatedRelease>>();
// The WITHOUT ROWID primary key groups complete trade payloads by ordinal.
// execution_id ordering instead walks the secondary unique index and fetches
// every payload separately; validation's identity maps do not need that order.
function persistedTrades(db:DatabaseSync,tradeSets:string[]){return db.prepare('SELECT s.trade_set_id,s.position_key,s.trade_count,t.execution_id,t.trade_json FROM home_trade_set s LEFT JOIN home_holding_trade t USING(trade_set_id) WHERE s.trade_set_id IN(SELECT value FROM json_each(?)) ORDER BY s.trade_set_id,t.ordinal').all(JSON.stringify(tradeSets));}
function sameTrades(a:Record<string,unknown>[],b:Record<string,unknown>[]){return a.length===b.length&&a.every((row,i)=>['trade_set_id','position_key','trade_count','execution_id','trade_json'].every(key=>row[key]===b[i][key]));}
function freezeValidated(value:unknown,seen=new WeakSet<object>()):void{if(!value||typeof value!=='object'||seen.has(value))return;seen.add(value);for(const child of Object.values(value))freezeValidated(child,seen);Object.freeze(value);}
/** Called under publication's writer transaction, again at read to reject corrupt/incomplete candidates. */
export function validateFull(db:DatabaseSync,id:string):FullBuild|null{
 const revision=validationRevision(db),cached=validatedByConnection.get(db)?.get(id);
 if(revision!==null&&cached?.revision===revision)return cached.full;
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='home_full_release'").get())return null;
 const row=db.prepare('SELECT manifest_json FROM home_full_release WHERE release_id=?').get(id);if(!row)return null;
 const manifestText=String(row.manifest_json),moduleRows=db.prepare('SELECT kind,payload_json FROM home_full_module WHERE release_id=? ORDER BY kind').all(id),moduleTexts=moduleRows.map(r=>[String(r.kind),String(r.payload_json)] as [string,string]);
 const release=db.prepare('SELECT source_sequence,computed_at,business_date FROM home_release WHERE release_id=?').get(id);
 const scopes=db.prepare('SELECT scope_id,scope_version FROM home_release_scope WHERE release_id=? ORDER BY scope_id').all(id).map(r=>({id:String(r.scope_id),version:String(r.scope_version)}));
 const releaseText=JSON.stringify(release),scopeText=JSON.stringify(scopes);
 let persisted:ReturnType<typeof persistedTrades>|undefined;
 // Trust only exact persisted inputs previously fully checked, never the id or
 // query-cache state. Every connection observes payload/member corruption here.
 if(cached&&cached.inputs.manifest===manifestText&&cached.inputs.release===releaseText&&cached.inputs.scopes===scopeText&&cached.inputs.modules.length===moduleTexts.length&&moduleTexts.every((entry,i)=>entry[0]===cached.inputs.modules[i][0]&&entry[1]===cached.inputs.modules[i][1])){
  persisted=persistedTrades(db,cached.full.modules.catalog.map(c=>c.tradeSetId));
  if(sameTrades(persisted,cached.inputs.trades)){
   cached.revision=revision!==null&&revision===validationRevision(db)?revision:null;
   return cached.full;
  }
 }
 const manifest=JSON.parse(manifestText) as FullManifestV1;
 // Legacy releases omit the directory. Validate published directories before
 // either a cached or a newly computed query can expose them.
 const directory=manifest.accountIdsByMarket;
 if(directory!==undefined){
  const markets=['CN','HK','US'] as const;
  if(!directory||typeof directory!=='object'||Object.keys(directory).length!==markets.length||
     !markets.every(market=>Array.isArray(directory[market])&&directory[market].every(id=>typeof id==='string'))){
   throw new Error('invalid full account directory');
  }
 }
 if(manifest.schema!==FULL_SCHEMA||manifest.releaseId!==id||!manifest.moduleComplete||['core-v1',FULL_SCHEMA,'catalog-search-v1','fixed-release-detail-v1','global-open-membership-v1','effective-review-unknown-v1'].some(c=>!manifest.capabilities.includes(c))||manifest.fxVersion!==fullHash(manifest.fx))throw new Error('invalid full manifest');
 const byteHash=manifest.versions?.storageHash==='sha256-json-utf8-v1';if(manifest.versions?.storageHash!==undefined&&!byteHash)throw new Error('unsupported full storage hash');
 const modules={} as FullModules;
 let decoder:ReturnType<typeof sourceEvidenceDecoder>|undefined;
 if(manifest.modules.sourceEvidence){
  const ref=manifest.modules.sourceEvidence,evidenceRow=moduleRows.find(row=>row.kind==='sourceEvidence');if(!evidenceRow)throw new Error('missing full module sourceEvidence');
  const refs=JSON.parse(String(evidenceRow.payload_json)) as ExecutionContentRef[];
  if(!ref.complete||ref.version!=='1'||manifest.versions?.sourceEvidence!=='source-ref-dictionary-v1'||!Array.isArray(refs)||refs.length!==ref.count||(byteHash?persistedJsonHash(String(evidenceRow.payload_json)):fullHash(refs))!==ref.hash)throw new Error('invalid full module sourceEvidence');decoder=sourceEvidenceDecoder(refs);
 }
 for(const key of FULL_MODULES){const row=moduleRows.find(row=>row.kind===key);if(!row)throw new Error('missing full module '+key);const rows=JSON.parse(String(row.payload_json));const ref=manifest.modules[key];if(!ref?.complete||!['1','2'].includes(ref.version)||ref.version==='2'&&!decoder||!Array.isArray(rows)||rows.length!==ref.count||(byteHash&&ref.version==='2'?persistedJsonHash(String(row.payload_json)):fullHash(rows))!==ref.hash)throw new Error('invalid full module '+key);(modules[key] as unknown)=ref.version==='2'?decoder!.decode(rows):rows;}
 decoder?.assertComplete();
 if(!release||release.source_sequence!==manifest.sourceSequence||release.computed_at!==manifest.asOf||release.business_date!==manifest.businessDate)throw new Error('full core watermark mismatch');
 if(!manifest.scopeRefs||fullHash(scopes)!==fullHash(manifest.scopeRefs)||manifest.versions?.query!=='full-home-query-v1')throw new Error('invalid full scope refs or versions');
 const coveredScopes=new Set(modules.coverage.map(c=>JSON.stringify([c.accountId,c.instrumentId])));
 const identities=new Set<string>(),catalogByScope=new Map(modules.catalog.map(c=>[JSON.stringify([c.accountId,c.instrumentId]),c]));
 const tradesBySet=new Map<string,{positionKey:string;expected:number;trades:Map<string,{quantity:string;side:string;sourceRef:unknown;executedAt?:string}>}>();
 persisted=persistedTrades(db,modules.catalog.map(c=>c.tradeSetId));
 for(const row of persisted){const key=String(row.trade_set_id);let set=tradesBySet.get(key);if(!set){set={positionKey:String(row.position_key),expected:Number(row.trade_count),trades:new Map()};tradesBySet.set(key,set);}if(row.trade_json)set.trades.set(String(row.execution_id),JSON.parse(String(row.trade_json)));}
 // Four primitive fields preserve exact canonical identity without allocation;
 // generic/legacy refs retain the complete canonical comparison and memo.
 const referenceIdentities=new WeakMap<object,string>();
 const referenceIdentity=(value:unknown):string=>{if(!value||typeof value!=='object')return fullCanonical(value);let identity=referenceIdentities.get(value);if(identity===undefined){identity=fullCanonical(value);referenceIdentities.set(value,identity);}return identity;};
 const sameReference=(a:unknown,b:unknown):boolean=>isStrictExecutionRef(a)&&isStrictExecutionRef(b)?a.schemaVersion===b.schemaVersion&&a.executionId===b.executionId&&a.rawVersion===b.rawVersion&&a.effectiveVersion===b.effectiveVersion:referenceIdentity(a)===referenceIdentity(b);
 const allocationsByScope=new Map<string,FullModules['allocations'][number]>();
 for(const allocation of modules.allocations){
  if(identities.has(allocation.positionKey))throw new Error('duplicate allocation identity');identities.add(allocation.positionKey);
  const scope=JSON.stringify([allocation.accountId,allocation.instrumentId]),item=catalogByScope.get(scope),trades=item?tradesBySet.get(item.tradeSetId)?.trades:undefined;
  if(!item||item.positionKey!==allocation.positionKey||allocationsByScope.has(scope))throw new Error('allocation scope mismatch');allocationsByScope.set(scope,allocation);
  const refs=new Map(allocation.sourceRefs.map(r=>[r.executionId,r]));if(refs.size!==allocation.sourceRefs.length)throw new Error('duplicate allocation source reference');const seen=new Set<string>();
  for(const part of allocation.parts??[]){
   const trade=trades?.get(part.sourceRef?.executionId);
   if(!part.sourceRef||!refs.has(part.sourceRef.executionId)||seen.has(part.sourceRef.executionId)||!sameReference(refs.get(part.sourceRef.executionId),part.sourceRef)||!trade||!sameReference(trade.sourceRef,part.sourceRef)||!decimal(part.quantity).gt(0)||!decimal(part.quantity).eq(trade.quantity)||part.fee!==null&&decimal(part.fee).lt(0))throw new Error('invalid full allocation part');
   seen.add(part.sourceRef.executionId);if((allocation.category==='long'&&part.role!==(trade.side==='买入'?'open-long':'close-long'))||(allocation.category==='short'&&part.role!==(trade.side==='卖出'?'open-short':'close-short')))throw new Error('missing direction allocation proof');
  }
  if(allocation.category&&seen.size!==trades?.size)throw new Error('incomplete direction allocation');
  if(allocation.categoryMetrics){
   const allocationVersion=manifest.versions?.allocation;
   const v6=allocationVersion==='source-partition-metrics-v6'&&allocation.canonicalFifo===true;
   if(!['source-partition-metrics-v4','source-partition-metrics-v5','source-partition-metrics-v6'].includes(allocationVersion??'')||allocation.category!==null||(allocationVersion==='source-partition-metrics-v4'?allocation.categoryMetrics.length<2:allocation.categoryMetrics.length<1)||new Set(allocation.categoryMetrics.map(m=>m.category)).size!==allocation.categoryMetrics.length)throw new Error('invalid category metrics');
   const members=new Set<string>();
   for(const {category,executionIds,metric} of allocation.categoryMetrics){
    if(!['long','short','ipo'].includes(category)||metric.positionKey!==allocation.positionKey||!metric.boundaries.length||metric.firstDay!==metric.boundaries[0].date||metric.lastDay!==metric.current.date)throw new Error('invalid category metric identity');
    const {version,...content}=metric;if(metricObjectVersion(content)!==version)throw new Error('invalid category metric hash');
    for(const id of executionIds){if(!seen.has(id)||(!v6&&members.has(id)))throw new Error('invalid category metric membership');members.add(id);}
   }
   if(!v6&&(members.size!==seen.size||seen.size!==trades?.size))throw new Error('incomplete category metric membership');
   if(v6){
    const quantities=allocation.sourceQuantities??[],consumptions=allocation.consumptions??[],lots=allocation.sourceLots??[];
    if((!quantities.length&&lots.some(l=>l.executionId!==undefined))||new Set(quantities.map(q=>JSON.stringify([q.executionId,q.sourceKey,q.category,q.role]))).size!==quantities.length)throw new Error('missing v6 source quantities');
    const refsById=new Map(allocation.sourceRefs.map(r=>[r.executionId,r]));
    const asOfMs=Date.parse(manifest.asOf),knownAt=(value:string)=>{const ms=Date.parse(value);return Number.isFinite(ms)&&Number.isFinite(asOfMs)&&ms<=asOfMs;};
    for(const q of quantities){const ref=q.executionId===undefined?undefined:refsById.get(q.executionId),trade=q.executionId===undefined?undefined:trades?.get(q.executionId);if((q.executionId!==undefined&&(!seen.has(q.executionId)||!ref))||(!q.executionId&&!q.sourceKey)||!decimal(q.quantity).gt(0)||!['long','ipo','short'].includes(q.category)||!['open-long','close-long','open-short','close-short'].includes(q.role)||(!q.executionId&&q.role.startsWith('close-'))||(q.executionId!==undefined&&(!q.sourceRef||!sameReference(ref,q.sourceRef)||!trade||!sameReference(trade.sourceRef,q.sourceRef)||trade.executedAt!==undefined&&!knownAt(trade.executedAt))))throw new Error('invalid v6 source quantity');}
    for(const id of seen){const total=quantities.filter(q=>q.executionId===id).reduce((v,q)=>v.plus(q.quantity),decimal('0'));const trade=trades?.get(id);if(!trade||!total.eq(trade.quantity))throw new Error('v6 source quantity not conserved');}
    if(!lots.length)throw new Error('missing v6 immutable source lots');
    const lotsByKey=new Map<string,typeof lots[number]>();
    for(const lot of lots){
      if(lotsByKey.has(lot.sourceKey)||!decimal(lot.quantity).gt(0)||!decimal(lot.cashCost).gte(0)||!lot.at||!knownAt(lot.at)||!Array.isArray(lot.dependencyHashes)||!lot.dependencyHashes.length||lot.dependencyHashes.some(h=>!/^[a-f0-9]{64}$/.test(h)))throw new Error('invalid v6 immutable source lot');
      const {proofHash,...payload}=lot;if(fullHash(payload)!==proofHash)throw new Error('invalid v6 source lot hash');
      if(lot.executionId!==undefined&&!refsById.has(lot.executionId))throw new Error('dangling v6 source lot ref');
      if(lot.executionId!==undefined&&(!seen.has(lot.executionId)||!trades?.get(lot.executionId)||trades.get(lot.executionId)!.executedAt!==undefined&&!knownAt(trades.get(lot.executionId)!.executedAt!)))throw new Error('future v6 source lot');
      if(lot.executionId!==undefined&&!lot.dependencyHashes.includes(refsById.get(lot.executionId)!.effectiveVersion))throw new Error('unbound v6 source lot ref');
      lotsByKey.set(lot.sourceKey,lot);
    }
    const orderedLots=[...lots].sort((a,b)=>a.at.localeCompare(b.at)||a.sourceKey.localeCompare(b.sourceKey));
    const usedLots=new Map<string,ReturnType<typeof decimal>>();
    for(const c of consumptions){
      const lot=lotsByKey.get(c.openingSourceKey);
      const closeTrade=trades?.get(c.closingExecutionId),closeAt=closeTrade?.executedAt;
      if(!refsById.has(c.closingExecutionId)||!seen.has(c.closingExecutionId)||!closeTrade||closeAt!==undefined&&!knownAt(closeAt)||!lot||lot.category!==c.category||!decimal(c.quantity).gt(0)||!decimal(c.cashCost).gte(0)||!['long','ipo','short'].includes(c.category)||closeAt!==undefined&&Date.parse(lot.at)>Date.parse(closeAt))throw new Error('invalid v6 consumption');
      const expected=decimal(lot.cashCost).mul(c.quantity).div(lot.quantity);if(!expected.eq(c.cashCost))throw new Error('v6 FIFO cash cost mismatch');
      const index=orderedLots.findIndex(l=>l.sourceKey===c.openingSourceKey);
      for(const earlier of orderedLots.slice(0,index)){
       const used=usedLots.get(earlier.sourceKey)??decimal('0');
       // Only cross-category unfinished lots are a canonical mixed-phase
       // ordering claim. Same-category ordinary MA remains native and is not
       // re-FIFOed by this persistence validator.
       if(earlier.category!==lot.category&&used.lt(earlier.quantity))throw new Error('v6 FIFO order mismatch');
      }
      usedLots.set(c.openingSourceKey,(usedLots.get(c.openingSourceKey)??decimal('0')).plus(c.quantity));
    }
    for(const [key,used] of new Map([...lotsByKey].map(([key])=>[key,consumptions.filter(c=>c.openingSourceKey===key).reduce((n,c)=>n.plus(c.quantity),decimal('0'))] as const)))if(used.gt(lotsByKey.get(key)!.quantity))throw new Error('v6 FIFO lot overconsumed');
    const closeByExecution=new Map<string,typeof quantities>();
    for(const q of quantities)if(q.executionId&&q.role.startsWith('close-'))closeByExecution.set(q.executionId,[...(closeByExecution.get(q.executionId)??[]),q]);
    for(const [id,rows] of closeByExecution){for(const category of ['ipo','long','short'] as const){const expected=rows.filter(q=>q.category===category).reduce((n,q)=>n.plus(q.quantity),decimal('0'));const actual=consumptions.filter(c=>c.closingExecutionId===id&&c.category===category).reduce((n,c)=>n.plus(c.quantity),decimal('0'));if(!expected.eq(actual))throw new Error('v6 closing category quantity mismatch');}}
   }
  }

 }
 if(new Set(modules.catalog.map(c=>c.id)).size!==modules.catalog.length||catalogByScope.size!==modules.catalog.length)throw new Error('duplicate full catalog identity');
 for(const item of modules.catalog){const position=JSON.parse(item.positionKey);if(!Array.isArray(position)||position[0]!==item.accountId||position[1]!==item.instrumentId||position[2]!=='live')throw new Error('catalog scope identity mismatch');const set=tradesBySet.get(item.tradeSetId);if(item.id!==item.positionKey||!identities.has(item.positionKey)||!coveredScopes.has(JSON.stringify([item.accountId,item.instrumentId])))throw new Error('incomplete catalog coverage');if(!set||set.positionKey!==item.positionKey||set.expected!==set.trades.size)throw new Error('full catalog reference missing');}
 const roundIds=new Set<string>(),closingIds=new Set<string>(),pairedOpen=new Map<string,ReturnType<typeof decimal>>();
 for(const round of modules.closeRounds){
  const scope=JSON.stringify([round.accountId,round.instrumentId]),allocation=allocationsByScope.get(scope),item=catalogByScope.get(scope);
  if(roundIds.has(round.id)||!item||!allocation||round.id!==JSON.stringify([round.accountId,round.instrumentId,round.revision,round.roundId])||allocation.category!==null&&round.category!==allocation.category)throw new Error('invalid close round identity');roundIds.add(round.id);
  const parts=new Map((allocation.parts??[]).map(p=>[p.sourceRef.executionId,p]));const refs=new Map(round.sourceRefs.map(r=>[r.executionId,r]));
  if(refs.size!==round.sourceRefs.length||!round.closingExecutionIds.length||new Set(round.closingExecutionIds).size!==round.closingExecutionIds.length)throw new Error('invalid round source references');
  for(const ref of refs.values())if(!parts.has(ref.executionId)||!sameReference(parts.get(ref.executionId)!.sourceRef,ref))throw new Error('dangling round source reference');
  const short=round.category==='short',closeRole=short?'close-short':'close-long',openRole=short?'open-short':'open-long';
  for(const id of round.closingExecutionIds){const part=parts.get(id),key=JSON.stringify([scope,id]);if(closingIds.has(key)||!part||part.role!==closeRole||!refs.has(id))throw new Error('duplicate or invalid round close');closingIds.add(key);const pairings=round.pairings.filter(p=>p.closingExecutionId===id);const sum=pairings.reduce((v,p)=>v.plus(p.quantity),decimal('0'));if(pairings.length&&!sum.eq(part.quantity))throw new Error('round closing quantity not conserved');}
  for(const pair of round.pairings){const open=parts.get(pair.openingExecutionId);if(!open||open.role!==openRole||!round.closingExecutionIds.includes(pair.closingExecutionId)||!refs.has(pair.openingExecutionId)||!decimal(pair.quantity).gt(0))throw new Error('invalid round pairing');const key=JSON.stringify([scope,pair.openingExecutionId]),used=(pairedOpen.get(key)??decimal('0')).plus(pair.quantity);if(used.gt(open.quantity))throw new Error('round opening quantity overallocated');pairedOpen.set(key,used);}
  if(round.gross.value!==null&&round.net.value!==null&&round.fees.every(f=>f.value!==null&&f.currency===round.net.currency)&&!round.fees.reduce((v,f)=>v.minus(f.value!),decimal(round.gross.value)).eq(round.net.value))throw new Error('round money not conserved');
 }
 if(modules.effectiveReview.length!==modules.catalog.length||new Set(modules.effectiveReview.map(r=>r.positionKey)).size!==modules.catalog.length||modules.effectiveReview.some(r=>!identities.has(r.positionKey)))throw new Error('invalid effective review identities');
 const full={manifest,modules};freezeValidated(full);
 let releases=validatedByConnection.get(db);if(!releases){releases=new Map();validatedByConnection.set(db,releases);}if(releases.size>=2&&!releases.has(id))releases.delete(releases.keys().next().value!);
 releases.set(id,{inputs:{manifest:manifestText,modules:moduleTexts,release:releaseText,scopes:scopeText,trades:persisted},full,revision:revision!==null&&revision===validationRevision(db)?revision:null});
 return full;
}
