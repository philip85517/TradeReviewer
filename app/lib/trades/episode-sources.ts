import type { TradeEpisode, TradeExecution } from "./types";

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A source row may be copied into more than one progressively split episode. */
export function executionIdentity(execution: TradeExecution, id = execution.id): string {
  return JSON.stringify([clean(execution.accountId), clean(execution.instrument.id), clean(id)]);
}

/** Return the source-map key selected by the exact-first/reverse fallback match. */
export function sourceKeyForEpisodeExecution(
  execution: TradeExecution,
  sourceByIdentity: ReadonlyMap<string, TradeExecution>,
): string | undefined {
  const exactKey = executionIdentity(execution);
  if (sourceByIdentity.has(exactKey)) return exactKey;
  const cleanedId = clean(execution.id);
  const originalId = cleanedId.replace(/:(?:close|reverse)$/, "");
  if (originalId === cleanedId) return undefined;
  const fallbackKey = executionIdentity(execution, originalId);
  return sourceByIdentity.has(fallbackKey) ? fallbackKey : undefined;
}

export function sourceForEpisodeExecution(execution: TradeExecution, sourceByIdentity: ReadonlyMap<string, TradeExecution>) {
  const key = sourceKeyForEpisodeExecution(execution, sourceByIdentity);
  return key === undefined ? undefined : sourceByIdentity.get(key);
}

/** Keep source order and whole fills. Only episode quantities/fees are prorated. */
export function sourceExecutionsForEpisodes(
  executions: readonly TradeExecution[],
  episodes: readonly Pick<TradeEpisode, "executions">[],
): TradeExecution[] {
  const sources = new Map<string, TradeExecution>();
  for (const execution of executions) {
    const key = executionIdentity(execution);
    if (!sources.has(key)) sources.set(key, execution);
  }
  const matched = new Set<TradeExecution>();
  for (const episode of episodes) {
    for (const part of episode.executions) {
      const source = sourceForEpisodeExecution(part, sources);
      if (source) matched.add(source);
    }
  }
  return [...sources.values()].filter(source => matched.has(source));
}
