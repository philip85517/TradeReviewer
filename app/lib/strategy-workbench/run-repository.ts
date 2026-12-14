import { commonResultDates } from './result-export';
import { calculateLedger, validateLedger } from './mock-ledger';
import { validateRevealedLedger, type ProgressiveLedgerSource, type RevealedLedger, type RevealRequest } from './revealed-ledger';
import { acceptedPartial } from './catalog';
import { tradingDays } from './repository';
import type { ExperimentSnapshot, ResultProjection, SeenSource, NoCommonRange } from './domain';
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
type Serial = <T>(fn: () => Promise<T>) => Promise<T>;
export type Run = {
  revision: number;
  // Explicit view choices must stamp the resulting local revision, even for the same date.
  viewRevision?: number;
  progressive?: { recordVersion: 1; snapshot: RevealedLedger; pending?: { request: RevealRequest; baseView: string; baseRevision: number } };
  inputSnapshot?: string;
  view: string;
  market: string;
  result: string | null;
  resultRevision?: number;
  paused: true;
  combinations: {
    id: string;
    executionThrough: string;
    valuationThrough: string;
    valid: boolean;
    invalidReason?: string;
    missingDays?: string[];
  }[];
  seenSources: SeenSource[];
};
const serialDefault: Serial = async (fn) => {
  if (typeof navigator !== 'undefined' && navigator.locks)
    return navigator.locks.request('tradereview.strategy-workbench.v12.runs', fn);
  throw new Error('浏览器不支持跨窗口安全写入');
};
function validateSeenSources(r: Run, experiment: ExperimentSnapshot): void {
    const days = tradingDays.filter(d => d >= experiment.t0 && d <= experiment.actualEnd);
    const bad = () => { throw new Error('实验数据无效'); };
    if (!Array.isArray(r.seenSources) || r.seenSources.some(s => !s || typeof s !== 'object' || Object.keys(s).some(k => !['action','experimentId','sourceId','through','comparisonRange','origin'].includes(k)) || !['advance','reveal','result','compare'].includes(s.action) || typeof s.experimentId !== 'string' || !s.experimentId || typeof s.sourceId !== 'string' || !s.sourceId || !tradingDays.includes(s.through) || (s.experimentId === experiment.id && (!days.includes(s.through) || s.through > r.market)) || (s.origin !== undefined && (!s.origin || typeof s.origin.name !== 'string' || !Array.isArray(s.origin.combinations) || s.origin.combinations.some(c => !c || typeof c.id !== 'string' || typeof c.name !== 'string' || typeof c.version !== 'string'))) || (s.comparisonRange !== undefined && (!s.comparisonRange || s.action !== 'compare' || s.comparisonRange.kind !== 'no-common' || s.comparisonRange.commonResult !== null || !tradingDays.includes(s.comparisonRange.inspectionThrough) || (s.experimentId === experiment.id && (!days.includes(s.comparisonRange.inspectionThrough) || s.comparisonRange.inspectionThrough > r.market)) || !Array.isArray(s.comparisonRange.selectedIds) || s.comparisonRange.selectedIds.some(id => typeof id !== 'string' || !id) || !Array.isArray(s.comparisonRange.ranges) || s.comparisonRange.ranges.some(range => !range || typeof range.id !== 'string' || !Array.isArray(range.days) || range.days.some(day => !tradingDays.includes(day) || (s.experimentId === experiment.id && (!days.includes(day) || day > r.market)))))))) return bad();
    if (new Set(r.seenSources.map(s => JSON.stringify([s.action,s.experimentId,s.sourceId]))).size !== r.seenSources.length) return bad();
}
function validateExternalRun(r: Run, experiment: ExperimentSnapshot): void {
    const days = tradingDays.filter(d => d >= experiment.t0 && d <= experiment.actualEnd);
    const bad = () => { throw new Error('实验数据无效'); };
    if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some(k => !['revision','viewRevision','progressive','view','market','result','resultRevision','paused','combinations','seenSources'].includes(k)) || !Number.isSafeInteger(r.revision) || r.revision < 0 || r.paused !== true || !r.progressive || r.progressive.recordVersion !== 1 || Object.keys(r.progressive).some(k => !['recordVersion','snapshot','pending'].includes(k))) return bad();
    const snapshot = validateRevealedLedger(r.progressive.snapshot, experiment);
    if (r.viewRevision !== undefined && (!Number.isSafeInteger(r.viewRevision) || r.viewRevision < 0 || r.viewRevision > r.revision)) return bad();
    if (Object.hasOwn(r.progressive, 'pending')) {
      const p = r.progressive.pending;
      if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).sort().join(',') !== 'baseRevision,baseView,request' || !p.request || typeof p.request !== 'object' || Array.isArray(p.request) || Object.keys(p.request).sort().join(',') !== 'action,expectedRevealRevision,operationId' || p.request.expectedRevealRevision !== snapshot.revealRevision || !['advance','reveal'].includes(p.request.action) || typeof p.request.operationId !== 'string' || !p.request.operationId || p.request.operationId.length > 256 || !days.includes(p.baseView) || p.baseView > r.market || !Number.isSafeInteger(p.baseRevision) || p.baseRevision < 0 || p.baseRevision >= r.revision || snapshot.revealRevision >= days.length - 1) return bad();
    }
    if (r.market !== snapshot.marketThrough || !days.includes(r.view) || r.view > r.market || (r.result !== null && (!days.includes(r.result) || r.result > r.market)) || (r.resultRevision !== undefined && (!Number.isSafeInteger(r.resultRevision) || r.resultRevision < 0 || r.resultRevision > r.revision))) return bad();
    if (!Array.isArray(r.combinations) || r.combinations.length !== experiment.combinations.length || r.combinations.some((c, i) => !c || Object.keys(c).some(k => !['id','executionThrough','valuationThrough','valid'].includes(k)) || c.id !== experiment.combinations[i].id || c.executionThrough !== r.market || c.valuationThrough !== r.market || c.valid !== true)) return bad();
    validateSeenSources(r, experiment);
    for (const event of snapshot.reveals) if (!r.seenSources.some(s => s.action === event.action && s.experimentId === experiment.id && s.sourceId === experiment.id && s.through >= event.day)) return bad();
}
function validateExperimentPreview(experiment: ExperimentSnapshot): void {
 const blocked = experiment.combinations.find(c => c.strategy.previewStatus === 'failed' || (c.strategy.previewStatus === 'missing-data' && (!c.coverageBias || JSON.stringify(c.coverageBias) !== JSON.stringify(acceptedPartial(c.strategy, experiment.t0, experiment.actualEnd, c.coverageBias.remaining))))); if (blocked) throw new Error(`策略 ${blocked.strategy.name} 不可运行：${blocked.strategy.previewReason || '预览数据缺失或失败'}`);
}
export function readSavedRunStatus(storage: Storage, experiment: ExperimentSnapshot, options?: { external?: boolean }): '未开始' | '暂停' | '完成' | '失败' | '未知' {
  try {
    validateExperimentPreview(experiment);
    const raw = storage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`);
    const input = storage.getItem(`tradereview.strategy-workbench.v12.input.${experiment.id}`);
    if (options?.external && input !== null) return '未知';
    if (raw === null) { if (input !== null) validateLedger(input, experiment); return '未开始'; }
    const r: Run = JSON.parse(raw);
    if (options?.external) validateExternalRun(r, experiment);
    else {
      if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some(k => !['revision','viewRevision','inputSnapshot','view','market','result','resultRevision','paused','combinations','seenSources'].includes(k)) || (r.viewRevision !== undefined && (!Number.isSafeInteger(r.viewRevision) || r.viewRevision < 0 || r.viewRevision > r.revision)) || r.progressive !== undefined || !Number.isSafeInteger(r.revision) || r.revision < 0 || r.paused !== true || !Array.isArray(r.combinations) || r.combinations.length !== experiment.combinations.length || !Array.isArray(r.seenSources) || !tradingDays.includes(r.market) || r.market < experiment.t0 || r.market > experiment.actualEnd || !tradingDays.includes(r.view) || r.view < experiment.t0 || r.view > r.market || (r.result !== null && (!tradingDays.includes(r.result) || r.result < experiment.t0 || r.result > r.market)) || (r.resultRevision !== undefined && (!Number.isSafeInteger(r.resultRevision) || r.resultRevision < 0 || r.resultRevision > r.revision)) || (r.inputSnapshot !== undefined && r.inputSnapshot !== input)) return '未知';
      if (input !== null) validateLedger(input, experiment);
      validateSeenSources(r, experiment);
      if (r.combinations.some((c, i) => !c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some(k => !['id','executionThrough','valuationThrough','valid','invalidReason','missingDays'].includes(k)) || (c.invalidReason !== undefined && typeof c.invalidReason !== 'string') || (c.missingDays !== undefined && (!Array.isArray(c.missingDays) || c.missingDays.some(day => !tradingDays.includes(day) || day < experiment.t0 || day > r.market))) || c.id !== experiment.combinations[i].id || typeof c.valid !== 'boolean' || !tradingDays.includes(c.executionThrough) || !tradingDays.includes(c.valuationThrough) || c.executionThrough < experiment.t0 || c.valuationThrough < experiment.t0 || c.executionThrough > r.market || c.valuationThrough > r.market)) return '未知';
    }
    return r.combinations.some(c => !c.valid) ? '失败' : r.market >= experiment.actualEnd && r.combinations.length > 0 && r.combinations.every(c => c.executionThrough >= experiment.actualEnd && c.valuationThrough >= experiment.actualEnd) ? '完成' : r.market === experiment.t0 ? '未开始' : '暂停';
  } catch { return '未知'; }
}
export function createRunRepository(storage: Storage, experiment: ExperimentSnapshot, serial: Serial = serialDefault, options?: { ledgerSource?: ProgressiveLedgerSource }) {
  const key = `tradereview.strategy-workbench.v12.run.${experiment.id}`;
  const markActivity = () => { try { storage.setItem(`tradereview.strategy-workbench.v12.activity.${experiment.id}`, new Date().toISOString()); } catch { /* The run is already saved. */ } };
  let failCombinationId: string | null = null;
  const inputKey = `tradereview.strategy-workbench.v12.input.${experiment.id}`;
  const input = () => { const raw = storage.getItem(inputKey); return raw === null ? null : validateLedger(raw, experiment); };
  const initial = (): Run => ({ revision: 0, view: experiment.t0, market: experiment.t0, result: null, paused: true, combinations: experiment.combinations.map(c => ({ id: c.id, executionThrough: experiment.t0, valuationThrough: experiment.t0, valid: true })), seenSources: structuredClone(experiment.seenSources) });
  const validate = () => validateExperimentPreview(experiment);
  const read = (): Run => { validate(); input(); const raw = storage.getItem(key); const run = raw ? JSON.parse(raw) as Run : initial(); if (run.progressive !== undefined) throw new Error('实验数据模式不匹配'); const source = storage.getItem(inputKey); if (run.inputSnapshot !== undefined && run.inputSnapshot !== source) throw new Error('实验数据已变更，请恢复原始数据后重新读取。'); return run; };
  const commit = (revision: number, update: (r: Run) => void) => serial(async () => {
    if (options?.ledgerSource) throw new Error('操作暂不可用');
    const r = read();
    if (r.revision !== revision)
      throw new Error('版本冲突，请重新读取');
    update(r);
    const source = storage.getItem(inputKey); if (source !== null && r.inputSnapshot === undefined) r.inputSnapshot = source;
    r.revision++;
    r.paused = true;
    storage.setItem(key, JSON.stringify(r)); markActivity();
    return structuredClone(r);
  });
  const commitLatest = (update: (r: Run) => void) => serial(async () => { if (options?.ledgerSource) throw new Error('操作暂不可用'); const r = read(); update(r); const source = storage.getItem(inputKey); if (source !== null && r.inputSnapshot === undefined) r.inputSnapshot = source; r.revision++; r.paused = true; storage.setItem(key, JSON.stringify(r)); markActivity(); return structuredClone(r); });
  const days = tradingDays.filter(d => d >= experiment.t0 && d <= experiment.actualEnd);
  const seen = (r: Run, action: SeenSource['action'], sourceId: string, through: string) => {
    const prior = r.seenSources.find(s => s.action === action && s.experimentId === experiment.id && s.sourceId === sourceId);
    if (prior) {
      if (through > prior.through)
        prior.through = through;
    }
    else
      r.seenSources.push({ action, experimentId: experiment.id, sourceId, through });
  };
  // A stored external run is accepted only if all locally persisted cutoffs agree
  // with the validated remote prefix. Pending recovery belongs to a later slice.
  const externalRead = (): Run | null => {
    validate();
    if (storage.getItem(inputKey) !== null) throw new Error('实验数据模式不匹配');
    const raw = storage.getItem(key);
    if (raw === null) return null;
    let r: Run;
    try { r = JSON.parse(raw); } catch { throw new Error('实验数据无效'); }
    validateExternalRun(r, experiment);
    return r;
  };
  const publicCommit = (revision: number | null, update: (r: Run) => void, pendingView = false) => serial(async () => {
    const r = externalRead();
    if (!r) throw new Error('请先读取实验');
    if (revision !== null && r.revision !== revision && !(pendingView && r.progressive!.pending?.baseRevision === revision && (r.viewRevision ?? 0) <= revision)) throw new Error('版本冲突，请重新读取');
    update(r); r.revision++; r.paused = true;
    validateExternalRun(r, experiment);
    storage.setItem(key, JSON.stringify(r)); markActivity();
    return structuredClone(r);
  });
  const canonical = (value: unknown): string => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
  const externalGet = async (source: ProgressiveLedgerSource): Promise<Run> => {
    const captured = await serial(async () => externalRead());
    if (captured?.progressive?.pending) {
      const pending = captured.progressive.pending;
      const prior = captured.progressive.snapshot;
      let receipt: RevealedLedger | undefined;
      try {
        const candidate = validateRevealedLedger(await source.revealNext(experiment, pending.request), experiment, prior);
        const event = candidate.reveals[pending.request.expectedRevealRevision];
        if (event?.operationId === pending.request.operationId && event.action === pending.request.action) receipt = candidate;
      } catch { /* Fresh history, not the POST outcome, decides uncertainty. */ }
      const fetched = validateRevealedLedger(await source.read(experiment), experiment, prior);
      if (receipt) validateRevealedLedger(fetched, experiment, receipt);
      const event = fetched.reveals[pending.request.expectedRevealRevision];
      if (!event || (event.operationId === pending.request.operationId && event.action !== pending.request.action)) throw new Error('推进结果尚未确定');
      return serial(async () => {
        const r = externalRead();
        if (!r) throw new Error('推进状态已变更，请重新读取');
        if (!r.progressive!.pending) {
          validateRevealedLedger(r.progressive!.snapshot, experiment, fetched);
          const resolved = r.progressive!.snapshot.reveals[pending.request.expectedRevealRevision];
          if (!resolved || canonical(resolved) !== canonical(event)) throw new Error('推进状态已变更，请重新读取');
          return structuredClone(r);
        }
        if (canonical(r.progressive!.pending) !== canonical(pending)) throw new Error('推进状态已变更，请重新读取');
        validateRevealedLedger(fetched, experiment, r.progressive!.snapshot);
        r.progressive = { recordVersion: 1, snapshot: fetched };
        r.market = fetched.marketThrough;
        if ((r.viewRevision ?? 0) <= pending.baseRevision && r.view === pending.baseView) r.view = r.market;
        r.combinations.forEach(c => { c.executionThrough = r.market; c.valuationThrough = r.market; });
        fetched.reveals.forEach(e => seen(r, e.action, experiment.id, e.day));
        r.revision++;
        validateExternalRun(r, experiment);
        storage.setItem(key, JSON.stringify(r));
        return structuredClone(r);
      });
    }
    const fetched = validateRevealedLedger(await source.read(experiment), experiment);
    return serial(async () => {
      const current = externalRead();
      if (current?.progressive?.pending) throw new Error('未完成的推进需要恢复');
      if (current) validateRevealedLedger(fetched, experiment, current.progressive!.snapshot);
      const r = current ?? initial();
      if (current && canonical(current.progressive!.snapshot) === canonical(fetched)) return structuredClone(current);
      r.progressive = { recordVersion: 1, snapshot: fetched };
      r.market = fetched.marketThrough;
      if (!current) { r.view = r.market; r.viewRevision = 0; }
      r.combinations.forEach(c => { c.executionThrough = r.market; c.valuationThrough = r.market; });
      fetched.reveals.forEach(event => seen(r, event.action, experiment.id, event.day));
      if (current) r.revision++;
      validateExternalRun(r, experiment);
      storage.setItem(key, JSON.stringify(r));
      return structuredClone(r);
    });
  };
  const externalAdvance = async (source: ProgressiveLedgerSource, revision: number, action: 'advance' | 'reveal', signal?: AbortSignal): Promise<Run> => {
    const intent = await serial(async () => {
      const r = externalRead();
      if (!r) throw new Error('请先读取实验');
      if (r.revision !== revision) throw new Error('版本冲突，请重新读取');
      if (r.progressive!.pending) throw new Error('未完成的推进需要恢复');
      if (!['advance','reveal'].includes(action)) throw new Error('无效操作');
      if (signal?.aborted) throw new Error('已暂停');
      if (r.market === days[days.length - 1]) throw new Error('已到实际终点');
      const pending = { request: { expectedRevealRevision: r.progressive!.snapshot.revealRevision, operationId: crypto.randomUUID(), action }, baseView: r.view, baseRevision: r.revision };
      r.progressive!.pending = pending;
      r.revision++;
      validateExternalRun(r, experiment);
      storage.setItem(key, JSON.stringify(r));
      return { pending: structuredClone(pending), snapshot: structuredClone(r.progressive!.snapshot) };
    });
    const receipt = validateRevealedLedger(await source.revealNext(experiment, intent.pending.request, signal), experiment, intent.snapshot);
    const event = receipt.reveals[intent.pending.request.expectedRevealRevision];
    if (!event || event.operationId !== intent.pending.request.operationId || event.action !== intent.pending.request.action) throw new Error('推进回执不匹配');
    return serial(async () => {
      const r = externalRead();
      if (!r || !r.progressive!.pending || canonical(r.progressive!.pending) !== canonical(intent.pending)) throw new Error('推进状态已变更，请重新读取');
      validateRevealedLedger(receipt, experiment, r.progressive!.snapshot);
      r.progressive = { recordVersion: 1, snapshot: receipt };
      r.market = receipt.marketThrough;
      if ((r.viewRevision ?? 0) <= intent.pending.baseRevision && r.view === intent.pending.baseView) r.view = r.market;
      r.combinations.forEach(c => { c.executionThrough = r.market; c.valuationThrough = r.market; });
      receipt.reveals.forEach(event => seen(r, event.action, experiment.id, event.day));
      r.revision++;
      validateExternalRun(r, experiment);
      storage.setItem(key, JSON.stringify(r)); markActivity();
      return structuredClone(r);
    });
  };
  function project(run: Run, cutoff = run.view): ResultProjection {
    let ledger;
    if (options?.ledgerSource) {
      validate();
      validateExternalRun(run, experiment);
      ledger = run.progressive!.snapshot.ledger;
    } else {
      if (run.progressive !== undefined || (storage.getItem(key) && JSON.parse(storage.getItem(key)!).progressive !== undefined)) throw new Error('操作暂不可用');
      validate();
      ledger = input();
    }
    const eligible = run.combinations.filter(c => c.valid);
      const through = cutoff <= run.market ? cutoff : run.market;
    const commonDays = days.filter(day => day <= through && eligible.length > 0 && eligible.every(c => day <= c.executionThrough && day <= c.valuationThrough && !c.missingDays?.includes(day)));
    return {
      resultThrough: through,
      intersection: commonDays.length ? { start: commonDays[0], end: commonDays[commonDays.length - 1] } : null,
      seenSources: structuredClone(run.seenSources),
      combinations: experiment.combinations.map(configuration => {
        const status = run.combinations.find(c => c.id === configuration.id)!;
        const book = ledger?.books.find(b => b.combinationId === configuration.id);
        if (options?.ledgerSource && !book) throw new Error('实验数据无效');
        if (book) {
          const limit = [through, status.executionThrough, status.valuationThrough].sort()[0];
          const knownIds = new Set([
            ...book.quotes.filter(quote => quote.day <= limit).map(quote => quote.assetId),
            ...book.trades.filter(trade => trade.day <= limit).map(trade => trade.assetId),
          ]);
          const visibleBook = {
            ...book,
            assets: book.assets.filter(asset => knownIds.has(asset.id)),
            quotes: book.quotes.filter(quote => quote.day <= limit),
            trades: book.trades.filter(trade => trade.day <= limit),
            plans: book.plans?.filter(plan => plan.day <= limit).map(plan => ({
              ...plan, updates: plan.updates.filter(update => update.day <= limit),
            })),
          };
          const visible = days.filter(day => day <= limit);
          const rows = visible.map(day => ({ day, ledger: status.missingDays?.includes(day) ? null : calculateLedger(visibleBook, configuration.capital, day, status.executionThrough) }));
          let peak = configuration.capital;
          let incompleteHistory = false;
          const history = rows.map(({day, ledger: row}) => { const value = row?.value ?? null; if (value === null) incompleteHistory = true; else peak = Math.max(peak,value); return {day,value,drawdown:incompleteHistory || value === null ? null : (value / peak - 1) * 100, exposure:value === null || row?.holdingsValue == null || value === 0 ? null : row.holdingsValue/value*100}; });
          const latest = limit === through ? rows.at(-1)?.ledger : undefined;
          const end = limit === through ? history.at(-1) : undefined;
          return { id:configuration.id, executionThrough:status.executionThrough, valuationThrough:status.valuationThrough, valid:status.valid, invalidReason:status.invalidReason,
            bars:history.map(p=>({day:p.day,value:p.value})), drawdownHistory:history.map(p=>({day:p.day,value:p.drawdown})), exposureHistory:history.map(p=>({day:p.day,value:p.exposure})),
            assetSeries:visibleBook.assets.map(a=>({id:a.id,name:a.name,bars:visible.map(day=>{const q=visibleBook.quotes.find(q=>q.assetId===a.id&&q.day===day); return status.missingDays?.includes(day) ? {day,value:null} : {day,value:q?.close ?? null,...(q?.open!==undefined ? {open:q.open,high:q.high,low:q.low} : {})};})})),
            holdings:latest?.holdings ?? [], contributions:latest?.contributions ?? [], plans:latest?.plans ?? [],
            events:(latest?.events ?? []).map(t=>({id:t.id,combinationId:configuration.id,day:t.day,assetId:t.assetId,type:t.side === 'buy' ? '买入' : '卖出', side:t.side,quantity:t.quantity,tradeDisplay:{assetName:book.assets.find(a=>a.id===t.assetId)?.name ?? t.assetId,price:t.price,fee:t.fee},description:`${book.assets.find(a=>a.id===t.assetId)?.name} ${t.side === 'buy' ? '买入' : '卖出'} ${t.quantity} 股，价格 ${t.price}，费用 ${t.fee}。`})),
            metrics:{netAsset:latest?.value ?? null,returnPercent:latest?.value == null ? null : (latest.value/configuration.capital-1)*100,drawdownPercent:end?.drawdown == null ? null : Math.min(...history.map(p=>p.drawdown).filter((x):x is number=>x!==null)),exposurePercent:end?.exposure ?? null,cash:latest?.cash ?? null,holdingsValue:latest?.holdingsValue ?? null,realized:latest?.realized ?? null,unrealized:latest?.unrealized ?? null,fee:latest?.fee ?? null,closedTrades:latest?.closedTrades ?? null,benchmark:null,quality:'示例数据',unknownReason:latest?.value == null ? status.invalidReason || '当前查看日估值未知' : incompleteHistory ? '历史估值缺失，最大回撤未知' : null} };
        }
        const limit = [through, status.executionThrough, status.valuationThrough].sort()[0];
        const visible = days.filter(day => day <= limit);
        // This is an explicitly synthetic fixture, not an order matching engine.
        const price = (i: number) => 113.5 + i * .18 + Math.sin(i / 2) * .46;
        const fillPrice = price(1) * (1 + configuration.slippagePercent / 100);
        const rawQuantity = configuration.capital * .5 / (fillPrice * (1 + configuration.feePercent / 100));
        const quantity = configuration.strategy.previewStatus === 'empty' ? 0 : configuration.shareRule === 'whole' ? Math.floor(rawQuantity) : rawQuantity;
        const fee = quantity * fillPrice * configuration.feePercent / 100;
        const investedCash = configuration.capital - quantity * fillPrice - fee;
        let peak = configuration.capital;
        let incompleteHistory = false;
        const points = visible.map((day, i) => {
          if (status.missingDays?.includes(day)) { incompleteHistory = true; return {day, value:null, cash:null, exposure:null, drawdown:null}; }
          const cash = i ? investedCash : configuration.capital;
          const value = cash + (i ? quantity * price(i) : 0);
          peak = Math.max(peak, value);
          return { day, value, cash, exposure: (value - cash) / value * 100, drawdown: incompleteHistory ? null : (value / peak - 1) * 100 };
        });
        const latest = limit === through ? points.at(-1) : undefined;
        const value = latest?.value ?? null;
        const cash = latest?.cash ?? null;
        const bought = visible.length > 1 && quantity > 0;
        return {
          id: configuration.id,
          executionThrough: status.executionThrough,
          valuationThrough: status.valuationThrough,
          valid: status.valid,
          invalidReason: status.invalidReason,
          bars: points.map(point => ({ day: point.day, value: point.value })),
          drawdownHistory: points.map(point => ({ day: point.day, value: point.drawdown })),
          exposureHistory: points.map(point => ({ day: point.day, value: point.exposure })),
          holdings: bought && value !== null && cash !== null ? [{ name: configuration.coverageBias ? configuration.coverageBias.remaining[0] : '合成样本证券', value: value - cash }] : [],
          events: bought ? [{ id: `${configuration.id}-fill`, combinationId: configuration.id, day: days[1], type: '模拟成交', side: 'buy' as const, quantity, description: `合成示例买入 ${quantity.toFixed(2)} 股，价格 ${fillPrice.toFixed(2)}，费用 ${fee.toFixed(2)}；不代表真实撮合。` }] : [],
          contributions: [],
          plans: configuration.strategy.previewStatus === 'empty' ? [] : [{ id: `${configuration.id}-plan`, day: experiment.t0, status: bought ? '已模拟执行' : '待执行', description: '合成候选，目标权重 50%' }],
          metrics: {
            netAsset: value, returnPercent: value === null ? null : (value / configuration.capital - 1) * 100,
            drawdownPercent: latest && latest.drawdown !== null ? Math.min(...points.map(point => point.drawdown).filter((value): value is number => value !== null)) : null,
            exposurePercent: latest?.exposure ?? null, cash, holdingsValue: value === null || cash === null ? null : value - cash,
            realized: null, unrealized: null, fee: latest ? (bought ? fee : 0) : null, closedTrades: null,
            benchmark: null, quality: 'mock 合成样本',
            unknownReason: value === null ? (status.invalidReason || (status.missingDays?.includes(through) ? `${through}估值缺失` : `仅完成至 ${limit}，${through} 尚无完整估值`)) : incompleteHistory ? '历史估值缺失，最大回撤未知' : '示例不计算真实策略、平仓损益与基准'
          }
        };
      })
    };
  }
  return {
    async get() { return options?.ledgerSource ? externalGet(options.ledgerSource) : structuredClone(read()); },
    failNextCombination(id: string) { const raw = storage.getItem(key); if (options?.ledgerSource || (raw !== null && JSON.parse(raw).progressive !== undefined)) throw new Error('操作暂不可用'); failCombinationId = id; },
    project, async advance(revision: number, action: 'advance' | 'reveal' = 'advance', signal?: AbortSignal) {
      if (options?.ledgerSource) return externalAdvance(options.ledgerSource, revision, action, signal);
      return commit(revision, r => {
        if (signal?.aborted)
          throw new Error('已暂停');
        const next = days[days.indexOf(r.market) + 1];
        if (!next)
          throw new Error('已到实际终点');
        r.market = next;
        r.view = next;
        r.combinations.forEach(c => {
          if (c.id === failCombinationId) { c.valid = false; c.invalidReason = `模拟执行失败：${next}，保留上一完整日`; failCombinationId = null; }
          else if (c.valid) {
            c.executionThrough = next;
            c.valuationThrough = next;
          }
        });
        seen(r, action, experiment.id, next);
      });
    }, async retryCombination(id: string, revision: number, signal?: AbortSignal) {
      let currentRevision = revision;
      for (;;) {
        const nextRun = await commit(currentRevision, r => {
          if (signal?.aborted) throw new Error('已暂停');
          const c = r.combinations.find(item => item.id === id);
          if (!c) throw new Error('组合不存在');
          if (c.valid) return;
          const next = days[days.indexOf(c.executionThrough) + 1];
          if (!next || next > r.market) throw new Error('无法恢复组合截止');
          c.executionThrough = next;
          c.valuationThrough = next;
          if (next === r.market) { c.valid = true; delete c.invalidReason; }
        });
        if (nextRun.combinations.find(c => c.id === id)?.valid) return nextRun;
        currentRevision = nextRun.revision;
      }
    }, async lookback(day: string, revision: number, combinationId?: string, signal?: AbortSignal) {
      return (options?.ledgerSource ? (update: (r: Run) => void) => publicCommit(revision, update, true) : (update: (r: Run) => void) => commit(revision, update))(r => {
        if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
        if (!days.includes(day) || day > r.market || (combinationId !== undefined && day > ([r.combinations.find(c => c.id === combinationId)?.executionThrough ?? '', r.combinations.find(c => c.id === combinationId)?.valuationThrough ?? ''].sort()[0])))
          throw new Error('日期超出已完成范围');
        r.view = day;
        if (options?.ledgerSource) r.viewRevision = r.revision + 1;
      });
    }, async markNoCommon(range: NoCommonRange) {
      return (options?.ledgerSource ? (update: (r: Run) => void) => publicCommit(null, update) : commitLatest)(r => { const projected=project(r,r.market); const ranges=projected.combinations.map(c=>({id:c.id,days:c.bars.filter(b=>b.value!==null && b.day<=c.executionThrough && b.day<=c.valuationThrough && !r.combinations.find(x=>x.id===c.id)?.missingDays?.includes(b.day)).map(b=>b.day)})); if (commonResultDates(projected, range.selectedIds).length || range.inspectionThrough !== r.market || range.commonResult !== null || !range.selectedIds.length || new Set(range.selectedIds).size !== range.selectedIds.length || range.selectedIds.some(id => !r.combinations.some(c => c.id === id && c.valid)) || JSON.stringify(range.ranges)!==JSON.stringify(ranges)) throw new Error('比较范围已变更，请重新读取'); const sourceId = `no-common:${range.inspectionThrough}:${range.selectedIds.join(',')}`; if (!r.seenSources.some(s => s.sourceId === sourceId && s.action === 'compare')) r.seenSources.push({action:'compare',experimentId:experiment.id,sourceId,through:range.inspectionThrough,comparisonRange:structuredClone(range)}); });
    }, async markSeen(action: 'compare', sourceId: string, day: string, revision: number) {
      // Seen-source updates merge under the lock; unlike result selection, they do not replace state.
      void revision;
      return (options?.ledgerSource ? (update: (r: Run) => void) => publicCommit(null, update) : commitLatest)(r => {
        if (action !== 'compare' || !sourceId || !days.includes(day) || day > r.market)
          throw new Error('来源超出行情截止'); seen(r, action, sourceId, day);
      });
    }, async selectResult(day: string, revision: number, selectedIds?: string[]) {
      return (options?.ledgerSource ? (update: (r: Run) => void) => publicCommit(null, update) : commitLatest)(r => {
        if ((r.resultRevision ?? 0) > revision) throw new Error('版本冲突，请重新读取');
        const ids = selectedIds ?? r.combinations.filter(c => c.valid).map(c => c.id);
        if (new Set(ids).size !== ids.length || !commonResultDates(project(r, r.market), ids).includes(day))
          throw new Error('结果日期超出共同截止');
        r.result = day;
        r.resultRevision = r.revision + 1;
        seen(r, 'result', experiment.id, day);
      });
    }
  };
}
