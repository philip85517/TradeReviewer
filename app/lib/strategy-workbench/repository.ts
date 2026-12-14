/** Isolated, deterministic demonstration data; not a financial execution engine. */
const KEY = 'tradereview.strategy-workbench.v12.demo';
export const tradingDays = ['2024-06-14','2024-06-17','2024-06-18','2024-06-19','2024-06-20','2024-06-21','2024-06-24','2024-06-25','2024-06-26','2024-06-27','2024-06-28','2024-07-01','2024-07-02','2024-07-03','2024-07-04','2024-07-05','2024-07-08','2024-07-09','2024-07-10','2024-07-11'];
export type State = { view: number; market: number; execution: number; result: number | null; seenSources: { action: 'advance' | 'reveal'; experimentId: string; through: number }[]; revision: number; paused: true; lockedConfig: { strategy: string; version: string; dataVersion: string } };
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
type Serial = <T>(fn: () => Promise<T>) => Promise<T>;
let queue: Promise<void> = Promise.resolve();
const defaultSerial: Serial = async fn => {
  if (typeof navigator !== 'undefined' && navigator.locks) return await navigator.locks.request(KEY, fn);
  if (typeof window !== 'undefined') throw new Error('浏览器不支持跨窗口安全写入，请使用支持 Web Locks 的浏览器');
  const result = queue.then(fn); queue = result.then(() => {}, () => {}); return await result;
};
const initial = (): State => ({ view: 0, market: 0, execution: 0, result: null, seenSources: [], revision: 0, paused: true, lockedConfig: { strategy: 'EMA20', version: '1.4', dataVersion: 'mock-1' } });
export function createMockRepository(storage: Storage, serial: Serial = defaultSerial) {
  let failAdvance = false;
  const read = (): State => { const saved = storage.getItem(KEY); if (!saved) return initial(); const state = JSON.parse(saved) as State & { seen?: number }; return { ...state, seenSources: state.seenSources ?? (state.seen ? [{ action: 'advance', experimentId: 'demo-ema20', through: state.seen }] : []) }; };
  const project = (state: State) => ({ state, day: tradingDays[state.view], bars: tradingDays.slice(0, state.view + 1).map((day, i) => ({ day, value: +(113.10 + i * 0.18 + Math.sin(i / 2) * 0.46).toFixed(2) })), holdings: state.view > 0 ? [{ name: '示例证券', quantity: 100 }] : [], fills: state.view > 0 ? [{ day: tradingDays[1], name: '示例证券', quantity: 100, price: 113.50 }] : [] });
  const commit = (expected: number, update: (state: State) => State) => serial(async () => { const state = read(); if (state.revision !== expected) throw new Error('版本冲突，请重新读取'); const next = { ...update(state), revision: state.revision + 1, paused: true as const }; storage.setItem(KEY, JSON.stringify(next)); return project(next); });
  return {
    failNextAdvance() { failAdvance = true; },
    async get() { return project(read()); },
    async getSelection(): Promise<{ mode: 'value' | 'candle'; tab: string }> { return JSON.parse(storage.getItem(KEY + '.selection') ?? '{"mode":"value","tab":"概览"}'); },
    async saveSelection(selection: { mode: 'value' | 'candle'; tab: string }) { return serial(async () => { storage.setItem(KEY + '.selection', JSON.stringify(selection)); }); },
    async getNavExpanded() { return storage.getItem(KEY + '.nav') === 'expanded'; },
    async setNavExpanded(expanded: boolean) { storage.setItem(KEY + '.nav', expanded ? 'expanded' : 'collapsed'); },
    async getViewports(): Promise<Record<string, { from: number; to: number }>> { return JSON.parse(storage.getItem(KEY + '.viewports') ?? '{}'); },
    async saveViewport(mode: string, range: { from: number; to: number }) { return serial(async () => { const ranges = JSON.parse(storage.getItem(KEY + '.viewports') ?? '{}'); ranges[mode] = range; storage.setItem(KEY + '.viewports', JSON.stringify(ranges)); }); },
    async save(revision: number) { return commit(revision, state => state); },
    async advance(revision: number, signal?: AbortSignal, action: 'advance' | 'reveal' = 'advance') { if (failAdvance) { failAdvance = false; throw new Error('模拟执行失败，请重试'); } return commit(revision, state => { if (signal?.aborted) throw new Error('已暂停'); if (state.market >= tradingDays.length - 1) throw new Error('已到样本末尾'); const next = state.market + 1; return { ...state, view: next, market: next, execution: next, seenSources: [...state.seenSources.filter(source => source.action !== action || source.experimentId !== 'demo-ema20'), { action, experimentId: 'demo-ema20', through: next }] }; }); },
    async lookback(view: number, revision: number) { return commit(revision, state => { if (!Number.isInteger(view) || view < 0 || view > Math.min(state.market, state.execution)) throw new Error('日期超出已完成范围'); return { ...state, view }; }); },
  };
}
