import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory, type MonthlyEvidenceHistoryEntry } from '../import/statement-evidence';
import { buildInstrumentTradeSummaries, type InstrumentTradeSummary } from '../trades/instruments';
import { buildCachedInstrumentSummaries, type InstrumentSummaryCache } from '../reviews/instrument-derived-cache';
import { preparedPairs } from '../trades/live-pair-binding';
import { buildTradeEpisodes } from '../trades/episodes';
import type { TradeEpisode, TradeExecution } from '../trades/types';
import type { RecallEvidenceToken } from './evidence-contracts';

export interface RecallDisplaySnapshot {
 effectiveExecutions: TradeExecution[];
 summaries: InstrumentTradeSummary[];
 episodesForInstrument(canonicalId: string): TradeEpisode[];
}
export interface RecallEvidencePublication {
 displaySnapshot: RecallDisplaySnapshot;
 generation: object;
 effectiveExecutions: TradeExecution[];
 summaries: InstrumentTradeSummary[];
 episodesForInstrument(canonicalId: string): TradeEpisode[];
 tokenFor(episode: TradeEpisode): RecallEvidenceToken | undefined;
 revoke(): void;
}
type RecallPublicationPhase = 'beforeSummary'|'beforeAssembly';
type RecallPublicationCheckpoint = (phase: RecallPublicationPhase) => Promise<void>;
function freeze(value: unknown, seen: WeakSet<object>): void {
 if (!value || typeof value !== 'object' || seen.has(value)) return;
 seen.add(value);
 for (const child of Object.values(value)) freeze(child, seen);
 Object.freeze(value);
}
function publication(executions: TradeExecution[], tokens: RecallEvidenceToken[], scoped?: TradeEpisode[], seen = new WeakSet<object>(), previousSummaryCache?: InstrumentSummaryCache, preparedSummaries?: InstrumentTradeSummary[]): RecallEvidencePublication {
 const summaries=preparedSummaries ?? (previousSummaryCache ? buildCachedInstrumentSummaries(previousSummaryCache,executions).summaries : buildInstrumentTradeSummaries(executions));
 const cache=new Map<string,TradeEpisode[]>();
 const members=new WeakSet<TradeEpisode>();
 let revoked=false;
 freeze(executions,seen); freeze(tokens,seen); freeze(summaries,seen);
 if (scoped) {
  freeze(scoped,seen);
  const owned = new Set(executions.map(e => JSON.stringify([e.accountId,e.instrument.id])));
  for (const e of scoped) if (owned.has(JSON.stringify([e.accountId,e.instrument.id]))) members.add(e);
 }
 const empty: TradeEpisode[]=[]; freeze(empty,seen);
 const displaySnapshot: RecallDisplaySnapshot = Object.freeze({effectiveExecutions:executions,summaries,
  episodesForInstrument(id: string) {
   const cached=cache.get(id); if (cached) return cached;
   const summary=summaries.find(s=>s.instrument.id===id);
   if (!summary) return empty;
   const rawIds=new Set(summary.executions.map(e=>e.instrument.id));
   const accounts=new Set(summary.executions.map(e=>`${JSON.stringify([e.accountId,e.instrument.id])}`));
   // A later publication can reuse the same immutable fills. Only its own episode
   // objects can authorize a review, even if the prepared facts are identical.
   const episodes=scoped
    ? scoped.filter(e=>rawIds.has(e.instrument.id) && accounts.has(JSON.stringify([e.accountId,e.instrument.id])))
    : (preparedPairs(summary.executions)?.map(episode=>({...episode})) ?? buildTradeEpisodes(summary.executions))
        .sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
   for(const e of episodes) members.add(e);
   freeze(episodes,seen); cache.set(id,episodes); return episodes;
  }
 });
 return {generation:Object.freeze({}),effectiveExecutions:executions,summaries,displaySnapshot,
  episodesForInstrument(id) { return revoked ? empty : displaySnapshot.episodesForInstrument(id); },
  tokenFor(e) { if (revoked || !members.has(e)) return undefined; return tokens.find(t=>t.account===e.accountId && t.instrument===e.instrument.id); },
  revoke() { revoked=true; }
 };
}
export function createFullRecallEvidencePublication(input:{executions:TradeExecution[];importHistory:readonly MonthlyEvidenceHistoryEntry[];tokens:RecallEvidenceToken[];previousSummaryCache?:InstrumentSummaryCache}):RecallEvidencePublication {
 const effective=applyMonthlyHistoryEvidence(input.executions.filter(e=>e.source.platform!=='demo'),selectMonthlyEvidenceHistory(input.importHistory));
 const seen=new WeakSet<object>(); freeze(input.executions,seen); freeze(input.importHistory,seen);
 return publication(effective,input.tokens,undefined,seen,input.previousSummaryCache);
}
export function createScopedRecallEvidencePublication(input:{effectiveExecutions:TradeExecution[];evidenceEpisodes:TradeEpisode[];tokens:RecallEvidenceToken[]}):RecallEvidencePublication {
 return publication(input.effectiveExecutions,input.tokens,input.evidenceEpisodes);
}

export const yieldPublicationStage: RecallPublicationCheckpoint = () => new Promise(resolve => setTimeout(resolve, 0));

// Workspace-only: ordinary, privately owned decoded bootstrap; not the generic sync contract.
const displaySummaryCaches = new WeakMap<RecallDisplaySnapshot, InstrumentSummaryCache>();
export function preparedDisplaySummaryCache(display: RecallDisplaySnapshot): InstrumentSummaryCache | undefined { return displaySummaryCaches.get(display); }

export async function prepareFullRecallEvidencePublication(input:{executions:TradeExecution[];importHistory:readonly MonthlyEvidenceHistoryEntry[];tokens:RecallEvidenceToken[];previousSummaryCache?:InstrumentSummaryCache}, checkpoint:RecallPublicationCheckpoint):Promise<RecallEvidencePublication> {
 const effective=applyMonthlyHistoryEvidence(input.executions.filter(e=>e.source.platform!=='demo'),selectMonthlyEvidenceHistory(input.importHistory));
 const seen=new WeakSet<object>(); freeze(input.executions,seen); freeze(input.importHistory,seen);
 await checkpoint('beforeSummary');
 const {summaries,cache}=buildCachedInstrumentSummaries(input.previousSummaryCache,effective);
 await checkpoint('beforeAssembly');
 const result=publication(effective,input.tokens,undefined,seen,undefined,summaries);
 displaySummaryCaches.set(result.displaySnapshot,cache);
 return result;
}

// Owned entry only: input must be privately owned ordinary decoded JSON DTOs and
// pure-derived DTOs, with no proxies, accessors, exotic prototypes or cycles.
// The caller permits recursive freezing and transfers the graph to read-only use.
const ownedCaches = new WeakSet<object>();
function ownedMatch(value: unknown, prior: unknown, active = new Set<object>(), memo = new WeakMap<object, WeakSet<object>>()): boolean {
 if (value === null || typeof value !== 'object') return Object.is(value, prior);
 if (prior === null || typeof prior !== 'object' || active.has(value)) return false;
 const proto=Object.getPrototypeOf(value);
 if (Array.isArray(value) ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return false;
 if (Array.isArray(value) !== Array.isArray(prior) || proto !== Object.getPrototypeOf(prior)) return false;
 if (Reflect.ownKeys(value).some(k => typeof k === 'symbol')) return false;
 if (Array.isArray(value) && Array.isArray(prior) && value.length !== prior.length) return false;
 const eligible=Object.isFrozen(value) && Object.isFrozen(prior);
 if (eligible && memo.get(value)?.has(prior)) return true;
 const keys=Object.keys(value); if(keys.length!==Object.keys(prior).length)return false;
 active.add(value);
 for(const key of keys) {
  const current=Object.getOwnPropertyDescriptor(value,key), old=Object.getOwnPropertyDescriptor(prior,key);
  if(!current || !('value' in current) || !old || !('value' in old) || !ownedMatch(current.value,old.value,active,memo)) { active.delete(value); return false; }
 }
 active.delete(value);
 if(eligible) { let pairs=memo.get(value); if(!pairs){pairs=new WeakSet();memo.set(value,pairs);} pairs.add(prior); }
 return true;
}
export async function prepareOwnedFullRecallEvidencePublication(input:{executions:TradeExecution[];importHistory:readonly MonthlyEvidenceHistoryEntry[];tokens:RecallEvidenceToken[];previousSummaryCache?:InstrumentSummaryCache}, checkpoint:RecallPublicationCheckpoint):Promise<RecallEvidencePublication> {
 const effective=applyMonthlyHistoryEvidence(input.executions.filter(e=>e.source.platform!=='demo'),selectMonthlyEvidenceHistory(input.importHistory));
 return finishOwnedPublication(input,effective,checkpoint);
}

export async function prepareEffectivePublication(input:{effectiveExecutions:TradeExecution[];importHistory:readonly MonthlyEvidenceHistoryEntry[];tokens:RecallEvidenceToken[]}, checkpoint:RecallPublicationCheckpoint) {
 return finishOwnedPublication({...input,executions:input.effectiveExecutions},input.effectiveExecutions,checkpoint);
}

async function finishOwnedPublication(input:{executions:TradeExecution[];importHistory:readonly MonthlyEvidenceHistoryEntry[];tokens:RecallEvidenceToken[];previousSummaryCache?:InstrumentSummaryCache}, effective:TradeExecution[], checkpoint:RecallPublicationCheckpoint) {
 const seen=new WeakSet<object>(); freeze(input.executions,seen); freeze(input.importHistory,seen);
 await checkpoint('beforeSummary');
 freeze(effective,seen);
 let summaries: InstrumentTradeSummary[];
 if (!input.previousSummaryCache || input.previousSummaryCache.size === 0) {
  summaries=buildInstrumentTradeSummaries(effective);
 } else if(ownedCaches.has(input.previousSummaryCache)) {
  summaries=buildInstrumentTradeSummaries(effective).map(summary=>{const old=input.previousSummaryCache!.get(summary.instrument.id);try{return old && ownedMatch(summary,old.summary) ? old.summary : summary;}catch{return summary;}});
 } else {
  summaries=buildCachedInstrumentSummaries(input.previousSummaryCache,effective).summaries;
 }
 await checkpoint('beforeAssembly');
 const result=publication(effective,input.tokens,undefined,seen,undefined,summaries);
 const cache: InstrumentSummaryCache = new Map(result.summaries.map(summary=>[summary.instrument.id,{summary,snapshot:{ok:true as const,value:summary as never}}]));
 ownedCaches.add(cache); displaySummaryCaches.set(result.displaySnapshot,cache);
 return result;
}
