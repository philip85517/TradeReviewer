import { isIsoDate } from '../fx/contracts';
import { LibraryReadError, type LibraryReadPort, type ReadContext } from '../simulation-library/contracts';
import type { StatisticsSelection } from '../library-statistics';

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const strings = (v: Obj, names: string[]) => names.every(n => str(v[n]));
const integer = (v: unknown, min = 0): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min;
const key = (v: unknown): v is Obj => obj(v) && ['practiceId', 'revisionId', 'practiceVersion'].every(n => str(v[n]) && !!v[n]);
const sameKey = (a: Obj, b: Obj) => ['practiceId', 'revisionId', 'practiceVersion'].every(n => a[n] === b[n]);
const fact = (v: unknown, value: (x: unknown) => boolean) => obj(v) && (v.state === 'known' ? value(v.value) : v.state === 'unknown' && str(v.reasonCode) && str(v.reason));
const money = (v: unknown) => fact(v, x => obj(x) && strings(x, ['amount', 'currency']));
const scope = (v: unknown): v is Obj => obj(v) && strings(v, ['from', 'to', 'market', 'accountId', 'search']);
const query = (v: unknown): v is Obj => scope(v) && (v.sort === 'date-asc' || v.sort === 'date-desc') && integer(v.pageIndex, 1) && v.pageSize === 6;
const version = (v: unknown): v is Obj => obj(v) && str(v.snapshotVersion) && !!v.snapshotVersion;
const optionalFlag = (v: unknown) => v === undefined || v === true;
const row = (v: unknown): v is Obj => obj(v) && key(v.key) && obj(v.instrument) && strings(v.instrument, ['id', 'symbol', 'name', 'market']) && obj(v.account) && strings(v.account, ['id', 'label']) && integer(v.sequence) && strings(v, ['practiceDate', 'practiceDateSource', 'historicalFrom', 'historicalTo', 'importedAt', 'displayTimezone']) && optionalFlag(v.historicalFromDateOnly) && optionalFlag(v.historicalToDateOnly) && integer(v.executionCount) && fact(v.pairCount, x => integer(x)) && fact(v.openQuantity, str) && money(v.net) && fact(v.returnRate, str);
const pagination = (v: Obj) => integer(v.pageIndex, 1) && integer(v.pageCount, 1) && integer(v.totalCount) && v.pageIndex <= v.pageCount && Array.isArray(v.rows) && v.rows.length <= 6 && v.rows.length <= v.totalCount && v.pageCount === Math.max(1, Math.ceil(v.totalCount / 6)) && v.rows.length === Math.min(6, Math.max(0, v.totalCount - (v.pageIndex - 1) * 6));
const pair = (v: unknown): v is Obj => version(v) && key(v.key) && pagination(v) && Array.isArray(v.rows) && v.rows.every(r => obj(r) && key(r.key) && sameKey(r.key, v.key as Obj) && strings(r, ['pairId', 'openedAt', 'closedAt', 'quantity']) && optionalFlag(r.openedAtDateOnly) && optionalFlag(r.closedAtDateOnly) && money(r.net)) && fact(v.completeness, x => x === 'complete' || x === 'partial');
const scopeFx = (v: unknown) => v === undefined || (obj(v) && isIsoDate(v.rateDate) && (v.cacheStatus === 'fresh' || v.cacheStatus === 'cached'));
const page = (v: unknown) => version(v) && query(v.query) && pagination({ ...v, pageIndex: v.query.pageIndex }) && Array.isArray(v.rows) && v.rows.every(row) && integer(v.calculableCount) && integer(v.unknownCount) && v.calculableCount + v.unknownCount === v.totalCount && money(v.scopeNet) && scopeFx(v.scopeFx) && fact(v.scopeWinRate, str);
const detail = (v: unknown): v is Obj => version(v) && row(v.practice) && obj(v.source) && strings(v.source, ['name', 'format']) && obj(v.financial) && ['realizedGross', 'unrealizedGross', 'totalFees', 'practiceNet', 'closedNet', 'closedFees', 'retainedOpenFees'].every(n => money((v.financial as Obj)[n])) && fact(v.financial.returnRate, str) && obj(v.capital) && money(v.capital.value) && (v.capital.origin === 'default' || v.capital.origin === 'custom') && str(v.capital.version) && fact(v.endValuation, x => obj(x) && strings(x, ['price', 'currency', 'barEnd'])) && pair(v.pairs) && v.pairs.snapshotVersion === v.snapshotVersion && sameKey(v.pairs.key as Obj, v.practice.key as Obj) && Array.isArray(v.actions) && v.actions.every(a => obj(a) && strings(a, ['id', 'label', 'reasonCode', 'reason']) && typeof a.available === 'boolean');
const option = (v: unknown) => version(v) && scope(v.defaultScope) &&
  (v.excluded === undefined || (obj(v.excluded) && integer(v.excluded.account) && integer(v.excluded.date))) && ['markets', 'accounts'].every(n => Array.isArray(v[n]) && (v[n] as unknown[]).every(x => obj(x) && strings(x, ['id', 'label'])));
const nullableString = (v: unknown): v is string | null => v === null || str(v);
const statisticsMember = (v: unknown): v is Obj => obj(v) && strings(v, ['id', 'name', 'symbol', 'date', 'currency']) && str(v.net) && nullableString(v.rate) && key(v.practiceKey) && v.practiceKey.practiceId === v.id && (v.instrumentId === undefined || str(v.instrumentId)) && (v.account === undefined || str(v.account));
const statistics = (v: unknown): v is Obj => {
  if (!version(v) || v.mode !== 'simulation' || (v.currency !== null && !str(v.currency)) ||
      !integer(v.total) || !integer(v.open) || !integer(v.computed) || !integer(v.rated) || !integer(v.wins) ||
      !nullableString(v.net) || !nullableString(v.fees) || !nullableString(v.averageWin) || !nullableString(v.averageLoss) || !nullableString(v.drawdown) ||
      !integer(v.riskCount) || (v.grain !== '日' && v.grain !== '月' && v.grain !== '年') || !Array.isArray(v.trend) ||
      !v.trend.every(point => obj(point) && str(point.date) && nullableString(point.value) && integer(point.unknown)) ||
      !obj(v.selection) || !Array.isArray(v.counts) || v.counts.length !== 5 || !v.counts.every(count => integer(count)) || !Array.isArray(v.members) ||
      v.members.length > 6 || !v.members.every(statisticsMember) || !integer(v.pageCount, 1)) return false;
  const selection = v.selection;
  if ((selection.metric !== 'rate' && selection.metric !== 'amount') ||
      (selection.bucket !== null && (!integer(selection.bucket) || selection.bucket > 4)) ||
      !integer(selection.page, 1) || selection.page > v.pageCount) return false;
  const denominator = selection.metric === 'rate' ? v.rated : v.currency ? v.computed : 0;
  const selected = selection.bucket === null ? 0 : v.counts[selection.bucket];
  return v.computed <= v.total && v.wins <= v.computed && v.rated <= v.computed &&
    v.counts.reduce((a, b) => a + b, 0) === denominator &&
    v.pageCount === Math.max(1, Math.ceil(selected / 6)) &&
    v.members.length === Math.min(6, selected - (selection.page - 1) * 6);
};
const statisticsResponse = (v: unknown, requested: StatisticsSelection) => {
  if (!statistics(v)) return false;
  const selection = v.selection as Obj;
  return selection.metric === requested.metric && selection.bucket === requested.bucket &&
    selection.page === Math.min(requested.page, v.pageCount as number);
};
type RecoveryState = { deadline: number; last: LibraryReadError };
const deadlineExpired = Symbol('deadlineExpired');
const isTransient = (e: unknown): e is LibraryReadError => e instanceof LibraryReadError && e.code === 'network' && e.retryable && (e.availability === 'initializing' || e.availability === 'updating');

async function waitForRetry(signal: AbortSignal, ms: number): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); };
    const onAbort = () => { cleanup(); reject(signal.reason); };
    const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

async function boundedAttempt<T>(operation: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, state: RecoveryState): Promise<T> {
  signal.throwIfAborted();
  const remaining = state.deadline - performance.now();
  if (remaining <= 0) throw state.last;
  const child = new AbortController();
  let timeout = false;
  let rejectBoundary!: (reason: unknown) => void;
  const boundary = new Promise<never>((_, reject) => { rejectBoundary = reject; });
  const onAbort = () => { child.abort(signal.reason); rejectBoundary(signal.reason); };
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => { timeout = true; child.abort(); rejectBoundary(deadlineExpired); }, remaining);
  if (signal.aborted) onAbort();
  try {
    const result = await Promise.race([operation(child.signal), boundary]);
    signal.throwIfAborted();
    if (performance.now() >= state.deadline) throw state.last;
    return result;
  } catch (error) {
    signal.throwIfAborted();
    if (timeout) throw deadlineExpired;
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

async function recover<T>(operation: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, recoveryStates: WeakMap<AbortSignal, RecoveryState>): Promise<T> {
  signal.throwIfAborted();
  let state = recoveryStates.get(signal);
  let wait = false;
  if (!state) {
    try {
      const result = await operation(signal);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (!isTransient(error)) throw error;
      state = { deadline: performance.now() + 2000, last: error };
      recoveryStates.set(signal, state);
      wait = true;
    }
  }
  for (;;) {
    signal.throwIfAborted();
    const remaining = state.deadline - performance.now();
    if (remaining <= 0) throw state.last;
    if (wait) await waitForRetry(signal, Math.min(250, remaining));
    try { return await boundedAttempt(operation, signal, state); }
    catch (error) {
      signal.throwIfAborted();
      if (error === deadlineExpired || performance.now() >= state.deadline) throw state.last;
      if (!isTransient(error)) throw error;
      state.last = error;
      wait = true;
    }
  }
}

export function createHttpLibraryReadPort(basePath = '/api/trading-library'): LibraryReadPort {
  const recoveryStates = new WeakMap<AbortSignal, RecoveryState>();
  async function read<T>(path: string, input: object, context: ReadContext, valid: (v: unknown) => boolean): Promise<T> {
    return recover(signal => readOnce<T>(path, input, { ...context, signal }, valid), context.signal, recoveryStates);
  }
  async function readOnce<T>(path: string, input: object, context: ReadContext, valid: (v: unknown) => boolean): Promise<T> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(input)) if (v !== undefined) params.set(k, String(v));
    if (context.snapshotVersion !== undefined) params.set('snapshotVersion', context.snapshotVersion);
    let response: Response;
    try { response = await fetch(`${basePath}/${path}?${params}`, { signal: context.signal }); }
    catch (e) { if (context.signal.aborted || (obj(e) && e.name === 'AbortError')) throw e; throw new LibraryReadError('network', '无法连接', true); }
    let data: unknown;
    try { data = await response.json(); } catch { throw new LibraryReadError('contract', '响应格式无效', false); }
    if (!response.ok) {
      if (obj(data) && obj(data.error) && 'availability' in data.error) {
        const e = data.error;
        if (e.code === 'network' && e.retryable === true && str(e.message) && (e.availability === 'initializing' || e.availability === 'updating' || e.availability === 'failed')) throw new LibraryReadError('network', e.message, true, e.availability);
        throw new LibraryReadError('contract', '错误响应格式无效', false);
      }
      if (obj(data) && obj(data.error) && str(data.error.code) && ['network', 'forbidden', 'contract', 'not-found', 'version-expired'].includes(data.error.code) && str(data.error.message) && typeof data.error.retryable === 'boolean') throw new LibraryReadError(data.error.code as LibraryReadError['code'], data.error.message, data.error.retryable);
      throw new LibraryReadError('contract', '错误响应格式无效', false);
    }
    if (!valid(data) || !version(data) || (context.snapshotVersion !== undefined && data.snapshotVersion !== context.snapshotVersion)) throw new LibraryReadError('contract', '响应格式或快照无效', false);
    return data as T;
  }
  return {
    readOptions: (input, context) => read('options', input, context, option),
    readPracticePage: (input, context) => read('practices', input, context, v => page(v) && version(v) && query(v.query) && ['from', 'to', 'market', 'accountId', 'sort', 'pageSize'].every(n => (v.query as Obj)[n] === input[n as keyof typeof input]) && v.query.search === input.search.trim() && v.query.pageIndex === Math.min(input.pageIndex, v.pageCount as number)),
    readPracticeDetail: (input, context) => {
      if ((input.revisionId === undefined) !== (input.practiceVersion === undefined)) return Promise.reject(new LibraryReadError('contract', '版本标识不完整', false));
      return read('detail', input, context, v => detail(v) && obj(v.practice) && key(v.practice.key) && v.practice.key.practiceId === input.practiceId && (input.revisionId === undefined || sameKey(v.practice.key, input)));
    },
    readPairPage: (input, p, context) => read('pairs', { ...input, ...p }, context, v => pair(v) && key(v.key) && sameKey(v.key, input) && v.pageIndex === Math.min(p.pageIndex, v.pageCount as number)),
    readStatistics: (input, selection: StatisticsSelection, context) => read('statistics', { ...input, metric: selection.metric, bucket: selection.bucket === null ? 'null' : selection.bucket, page: selection.page }, context, v => statisticsResponse(v, selection)),
  };
}
