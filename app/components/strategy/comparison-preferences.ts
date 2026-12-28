import type { Experiment } from "../../lib/contracts/strategy-experiments";
import type { ResultSnapshot } from "../../lib/contracts/strategy-replay";

export type ComparisonPreferences = {
  readingDate?: string;
  focus: number;
  selected: boolean[];
  start: number;
  end: number;
  filter: string;
  mode: string;
  pair: [number, number] | null;
};

export function comparisonScope({ draft, preview, runs }: Experiment, snapshot: ResultSnapshot) {
  if (!preview?.fingerprint || !preview.snapshot || draft.id !== snapshot.id) return null;
  // Observation changes the cursor and version without changing committed results.
  const locked = [
    draft.id, preview.fingerprint, preview.snapshot,
    draft.groups.map(({ id, version }) => [id, version]),
  ];
  const identity = JSON.stringify([
    ...locked, snapshot.common, snapshot.groups[0].map(day => day.date),
    snapshot.progress.map(({ revision, date, failure }) => [revision, date, failure?.date, failure?.reason]),
  ]);
  return { key: "strategy:comparison:" + draft.id, identity, lock: JSON.stringify([locked, runs?.map(run => run.id)]) };
}

type Scope = ReturnType<typeof comparisonScope>;

export function readComparison(scope: Scope, snapshot: ResultSnapshot): ComparisonPreferences | null {
  if (!scope) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(scope.key) ?? "null");
    if (saved?.identity !== scope.identity) return null;
    const { focus, selected, start, end, filter, mode, pair } = saved;
    const group = (i: number) => Number.isInteger(i) && i >= 0 && i < snapshot.groups.length;
    if (
      !group(focus) || !Array.isArray(selected) || selected.length !== snapshot.groups.length ||
      !selected.every(value => typeof value === "boolean") ||
      !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || end > snapshot.common ||
      typeof filter !== "string" || !["净值", "回撤", "仓位"].includes(mode) ||
      (pair !== null && (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] || !pair.every(group)))
    ) return null;
    return saved;
  } catch {
    return null;
  }
}

export function rememberComparison(scope: Scope, preferences: ComparisonPreferences) {
  if (!scope) return;
  try {
    sessionStorage.setItem(scope.key, JSON.stringify({ identity: scope.identity, ...preferences }));
  } catch {
    // Storage is optional. Keep the live report usable when unavailable or full.
  }
}

// Only the explicit comparison refresh carries this token. Never persist it or
// relax the exact identity check used on ordinary entry.
function checkpoint(scope: Scope, snapshot: ResultSnapshot) {
  const { groups, progress, version, common } = snapshot;
  const dates = groups[0].map(day => day.date);
  if (!scope || progress.length !== groups.length || dates.length !== common + 1 ||
    !Number.isSafeInteger(version) || !progress.some(p => p.revision === common) ||
    progress.some(p => p.failure || !Number.isSafeInteger(p.revision) ||
      (p.revision === common ? p.date !== dates[common] : p.revision < common || p.date <= dates[common])) ||
    dates.some((date, i) => i > 0 && date <= dates[i - 1]) ||
    groups.some(days => days.length !== dates.length || days.some((day, i) => day.date !== dates[i]))
  ) return;
  return { lock: scope.lock, dates, version, progress };
}

export function comparisonUpdate(scope: Scope, snapshot: ResultSnapshot, preferences: ComparisonPreferences) {
  const previous = checkpoint(scope, snapshot);
  if (previous) return { ...previous, preferences };
}

export type ComparisonUpdate = ReturnType<typeof comparisonUpdate>;

export function continueComparison(update: ComparisonUpdate, scope: Scope, snapshot: ResultSnapshot) {
  if (!update) return;
  const next = checkpoint(scope, snapshot);
  if (!next || next.lock !== update.lock || next.version < update.version ||
    next.dates.length <= update.dates.length || update.dates.some((date, i) => date !== next.dates[i]) ||
    next.progress.length !== update.progress.length || next.progress.some(({ revision, date }, i) => {
      const old = update.progress[i];
      return revision === old.revision ? date !== old.date : revision < old.revision || date <= old.date;
    })
  ) return;
  const { preferences } = update;
  const end = preferences.end === update.dates.length - 1 ? snapshot.common : preferences.end;
  return { ...preferences, end };
}
