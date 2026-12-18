import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { SqliteStore } from '../storage/sqlite-store';
import { RecallEvidenceIndex } from './evidence-index';
import type { RecallEvidenceScope } from './evidence-contracts';
import { prepareRecallEvidenceGroups } from './evidence-episodes';
import { buildTradeEpisodes } from '../trades/episodes';
import { canonicalRecallJson, recallExecutionEvidenceMaterial } from './retained-bundles';

export function createRecallEvidenceProducer(db: DatabaseSync) {
  const store = new SqliteStore(db), index = new RecallEvidenceIndex(db);
  let cache: { instance: string; rule: string; version: number; prepared: ReturnType<typeof prepareRecallEvidenceGroups>; groups: Map<number, ReturnType<typeof buildTradeEpisodes>> } | undefined;
  let cursor: RecallEvidenceScope | undefined;
  return {
    runOnce() {
      const start = performance.now();
      const phases = { captureMs: 0, computeMs: 0, digestMs: 0, publishMs: 0, bookkeepingMs: 0, cacheHit: false };
      const timed = <T>(phase: Exclude<keyof typeof phases, 'cacheHit'>, fn: () => T): T => {
        const begin = performance.now();
        try { return fn(); } finally { phases[phase] += performance.now() - begin; }
      };
      const finish = (result: 'idle' | 'published' | 'stale' | 'failed' | 'infrastructure-error', pendingCount: number | null, error?: string) =>
        ({ result, pendingCount, ...phases, durationMs: performance.now() - start, ...(error === undefined ? {} : { error }) });
      const message = (error: unknown) => error instanceof Error ? error.message : String(error);
      const finishWithPending = (result: 'published' | 'stale' | 'failed', error?: string) => {
        try { const count = timed('bookkeepingMs', () => index.pendingCount()); if (count === 0) cache = undefined; return finish(result, count, error); }
        catch (pendingError) { return finish('infrastructure-error', null, message(pendingError)); }
      };
      let token;
      try { token = timed('bookkeepingMs', () => index.nextPending(cursor)); }
      catch (error) { return finish('infrastructure-error', null, message(error)); }
      if (!token) { cache = undefined; return finish('idle', 0); }
      cursor = { account: token.account, instrument: token.instrument };
      let result: 'published' | 'stale';
      try {
        phases.cacheHit = !!cache && cache.instance === token.instance && cache.rule === token.rule && cache.version === token.version;
        if (!phases.cacheHit) {
          cache = undefined;
          const captured = timed('captureMs', () => store.getRecallEvidenceFacts());
          if (captured.head.instance !== token.instance || captured.head.rule !== token.rule || captured.head.version !== token.version) {
            cache = undefined;
            return finishWithPending('stale');
          }
          const prepared = timed('computeMs', () => prepareRecallEvidenceGroups(captured.facts));
          cache = { ...captured.head, prepared, groups: new Map() };
        }
        const episodes = timed('computeMs', () => {
          const selected: ReturnType<typeof buildTradeEpisodes> = [];
          for (const i of cache!.prepared.candidates.get(token.instrument) ?? []) {
            let group = cache!.groups.get(i);
            if (!group) {
              group = buildTradeEpisodes(cache!.prepared.summaries[i].executions);
              cache!.groups.set(i, group);
            }
            for (const episode of group) {
              if (episode.accountId === token.account && episode.instrument.id === token.instrument) selected.push(episode);
            }
          }
          return selected;
        });
        const rows = timed('digestMs', () => episodes.map(episode => {
          const material = recallExecutionEvidenceMaterial(episode);
          return { episodeId: episode.id, digest: createHash('sha256').update(canonicalRecallJson(material)).digest('hex'), executionCount: material.executions.length };
        }));
        const published = timed('publishMs', () => index.publish(token, rows));
        if (!published) cache = undefined;
        result = published ? 'published' : 'stale';
      } catch (error) {
        try {
          const recorded = timed('bookkeepingMs', () => index.fail(token, message(error)));
          if (!recorded) cache = undefined;
          return finishWithPending(recorded ? 'failed' : 'stale', message(error));
        } catch (failureError) { return finish('infrastructure-error', null, message(failureError)); }
      }
      return finishWithPending(result);
    },
    close() { cache = undefined; },
  };
}
