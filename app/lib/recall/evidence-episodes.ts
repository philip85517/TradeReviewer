import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from '../import/statement-evidence';
import { buildInstrumentTradeSummaries } from '../trades/instruments';
import { buildTradeEpisodes } from '../trades/episodes';
import type { SqliteStore } from '../storage/sqlite-store';

export function buildRecallEvidenceEpisodes(facts: ReturnType<SqliteStore['getRecallEvidenceFacts']>['facts']) {
  const effectiveExecutions = applyMonthlyHistoryEvidence(
    facts.executions,
    selectMonthlyEvidenceHistory(facts.importHistory),
  );
  return {
    effectiveExecutions,
    episodes: buildInstrumentTradeSummaries(effectiveExecutions).flatMap(s => buildTradeEpisodes(s.executions)),
  };
}

/** Prepare global evidence once; candidate lookup retains the original summary order. */
export function prepareRecallEvidenceGroups(facts: ReturnType<SqliteStore['getRecallEvidenceFacts']>['facts']) {
  const effectiveExecutions = applyMonthlyHistoryEvidence(facts.executions, selectMonthlyEvidenceHistory(facts.importHistory));
  const summaries = buildInstrumentTradeSummaries(effectiveExecutions);
  const candidates = new Map<string, number[]>();
  summaries.forEach((summary, index) => {
    for (const id of new Set(summary.executions.map(execution => execution.instrument.id))) {
      const indices = candidates.get(id) ?? [];
      indices.push(index);
      candidates.set(id, indices);
    }
  });
  return { summaries, candidates };
}
