import "server-only";

import type { DatabaseSync } from "node:sqlite";
import {
  buildStrategyAttribution,
  type StrategyAttributionRecord,
  type StrategyAttributionExclusion,
  type StrategyAttributionResponse,
} from "../insights/strategy-attribution";
import { validateRecallDocument } from "../recall/document";
import { getRecallExitDecisions } from "../recall/exit-evaluations";
import { captureRecallExecutionEvidence } from "../recall/retained-bundles";
import { getSqliteStore } from "../storage/sqlite-store";
import { resolvedEpisodeTradeNatureOf } from "../trades/nature-resolution";
import type { TradeEpisode } from "../trades/types";

export type StrategyAttributionFilters = {
  strategy: string | null;
  version: string | null;
  currency: string | undefined;
};

/** Read and assemble strategy attribution from one consistent, read-only snapshot. */
export function readStrategyAttribution(
  database: DatabaseSync,
  filters: StrategyAttributionFilters,
): StrategyAttributionResponse {
  // One read snapshot for the formal review, its fills and current evidence.
  database.exec("BEGIN");
  try {
    const store = getSqliteStore(database);
    const scopes = new Map<string, Map<string, TradeEpisode>>();
    const records: StrategyAttributionRecord[] = [];
    const exclusions: StrategyAttributionExclusion[] = [];
    const lookup = database.prepare("select account, instrument_id from executions where id=?");
    const finalized = database.prepare(`
      select episode_id, finalized_json from recall_documents
      where finalized_json is not null order by episode_id
    `);
    for (const row of finalized.iterate()) {
      const episodeId = String(row.episode_id);
      let document: unknown;
      try {
        document = JSON.parse(String(row.finalized_json));
        validateRecallDocument(document);
      } catch {
        exclusions.push({ episodeId, reason: "malformed-formal" });
        continue;
      }
      const binding = document.strategyBinding;
      if ((filters.strategy && binding?.strategyId !== filters.strategy) || (filters.version && binding?.strategyVersionId !== filters.version)) continue;
      const fillId = document.decisions.find(decision => decision.executionIds.length)?.executionIds[0];
      const scope = fillId ? lookup.get(fillId) : undefined;
      if (!scope || typeof scope.account !== "string" || typeof scope.instrument_id !== "string") {
        exclusions.push({ episodeId, reason: "missing-execution" });
        continue;
      }
      const key = JSON.stringify([scope.account, scope.instrument_id]);
      let episodes = scopes.get(key);
      if (!episodes) {
        const data = store.getLibraryScope({ accountId: scope.account, instrumentId: scope.instrument_id });
        episodes = new Map(data.evidenceEpisodes.map(episode => [episode.id, episode]));
        scopes.set(key, episodes);
      }
      const episode = episodes.get(episodeId);
      if (!episode || episode.status !== "closed" || document.episodeId !== episodeId) {
        exclusions.push({ episodeId, reason: "stale" });
        continue;
      }
      if (resolvedEpisodeTradeNatureOf(episode) !== "live") {
        exclusions.push({ episodeId, reason: "simulated" });
        continue;
      }
      if (filters.currency && episode.instrument.currency.toUpperCase() !== filters.currency) continue;
      // Only the final global capture covers every exit. Earlier decision
      // captures can contain partial or superseded allocations.
      const snapshot = document.snapshots.findLast(item => item.decisionId === "global");
      const bundle = document.retainedBundles?.find(item => item.id === snapshot?.retainedBundleId);
      if ((binding && !bundle) || (bundle && bundle.executionEvidence.digest !== captureRecallExecutionEvidence(episode).digest)) {
        exclusions.push({ episodeId, reason: "stale" });
        continue;
      }
      records.push({
        episodeId, document: { ...document, retainedBundles: bundle ? [bundle] : [] },
        accountId: episode.accountId, instrument: episode.instrument,
        startedAt: episode.startedAt, endedAt: episode.endedAt,
        authoritativeExecutionIds: episode.executions.map(fill => fill.id),
        authoritativeExitChecks: getRecallExitDecisions(document, episode),
        executions: episode.executions.map(fill => ({ id: fill.id, simulated: false })),
      });
    }
    const report = buildStrategyAttribution(records);
    return { ...report, exclusions: [...report.exclusions, ...exclusions] };
  } finally {
    database.exec("ROLLBACK");
  }
}
