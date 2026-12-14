import type { CoverageBias, SeenSource, ExperimentSnapshot, PackageKind, PackageSnapshot, StrategySnapshot } from './domain';
import { tradingDays } from './repository';
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
type Serial = <T>(fn: () => Promise<T>) => Promise<T>;
const KEY = 'tradereview.strategy-workbench.v12.catalog';
const serialDefault: Serial = async (fn) => {
  if (typeof navigator !== 'undefined' && navigator.locks)
    return await navigator.locks.request(KEY, fn); throw new Error('浏览器不支持跨窗口安全写入');
};
export type ManagedPackage = PackageSnapshot & {
  description: string;
  tags: string[];
  note: string;
  pinned: boolean;
  archived: boolean;
  order: number;
  publishedAt: string;
  firstDevelopedAt: string;
  importedAt: string | null;
};
export function nextStrategyVersion(strategies: StrategySnapshot[], id: string): string {
  const versions = strategies.filter(s => s.id === id).map(s => /^(\d+)\.(\d+)$/.exec(s.version)).filter((v): v is RegExpExecArray => !!v).map(v => [Number(v[1]), Number(v[2])] as const).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const latest = versions[0]; return latest ? `${latest[0]}.${latest[1] + 1}` : '1.0';
}
export const strategyKey = (strategy: StrategySnapshot) => `${strategy.id}@${strategy.version}`;
export type Funds = {
  capital: string;
  currency: string;
  feePercent: string;
  slippagePercent: string;
  shareRule: 'whole' | 'fractional';
};
export type Draft = {
  updatedAt?: string;
  id: string;
  submissionKey: string;
  name: string;
  step: number;
  date: string;
  time: string;
  timezone: string;
  market: string;
  universe: string;
  duration: string;
  selected: string[];
  funds: Record<string, Funds>;
  partial: boolean;
  acceptedCoverage?: Record<string, string[]>;
  sourceCoverageBias?: CoverageBias[];
  createdExperimentId?: string;
  seenSources?: SeenSource[];
  sourceExperimentId?: string;
  sourceCombinationIds?: string[];
};
export type Catalog = {
  revision: number;
  referenceCoverage?: { strategies: 'complete' | 'unknown'; experiments: 'complete' | 'unknown' };
  manualOrderKinds?: PackageKind[];
  packages: ManagedPackage[];
  strategies: StrategySnapshot[];
  drafts: Draft[];
  experiments: ExperimentSnapshot[];
};
export function packageContractIssue(packages: PackageSnapshot[]): { message: string; slots: Partial<Record<PackageKind, string[]>> } | null {
  const screen = packages.find(p => p.kind === 'screen');
  const entry = packages.find(p => p.kind === 'entry');
  const exit = packages.find(p => p.kind === 'exit');
  if (!screen || !entry || !exit || packages.length !== 3) return { message: '三类职责必须完整', slots: {} };
  const slots: Partial<Record<PackageKind, string[]>> = {};
  const add = (kind: PackageKind, text: string) => { (slots[kind] ??= []).push(text); };
  for (const p of packages) if (!p.interfaceInput || !p.interfaceOutput || !p.dataRequirements?.length || !p.warmup || !p.marketScope || !p.executionSemantics) add(p.kind, '此包的运行信息不完整，请更换包。');
  if (Object.keys(slots).length) return { message: '包能力、数据或执行语义未声明', slots };
  if (screen.interfaceInput !== 'universe') add('screen', '此包不能用于当前标的范围，请更换标的筛选包。');
  if (screen.interfaceOutput !== entry.interfaceInput) add('entry', '标的筛选与买入信号不能配合，请更换其中一个包。');
  if (entry.interfaceOutput !== exit.interfaceInput) add('exit', '买入信号与止盈止损不能配合，请更换其中一个包。');
  if (exit.interfaceOutput !== 'orders') add('exit', '此包不能完成交易处理，请更换止盈止损包。');
  if (Object.keys(slots).length) return { message: '策略包接口不兼容', slots };
  for (const p of packages) if (p.marketScope !== 'A股') add(p.kind, '此包不适用于当前市场，请更换包。');
  if (Object.keys(slots).length) return { message: '策略包市场不兼容', slots };
  return null;
}
export function packageContractError(packages: PackageSnapshot[]): string | null {
  return packageContractIssue(packages)?.message ?? null;
}
export function previewState(strategy: StrategySnapshot): { status: 'ready' | 'empty' | 'missing-data' | 'failed'; reason: string } {
  const error = packageContractError(strategy.packages);
  if (error) return { status: 'missing-data', reason: error };
  const status = strategy.previewStatus ?? 'ready';
  return { status, reason: strategy.previewReason?.trim() || (status === 'empty' ? '无候选，保留现金组合' : status === 'missing-data' ? '必要数据缺失' : status === 'failed' ? '执行预检失败' : 'mock 预检可用') };
}
/** Explicitly synthetic diagnostic; the original universe identity is retained. */
export function partialDiagnostic(strategy: StrategySnapshot, start: string, end: string): CoverageBias | undefined {
  if (strategy.previewStatus !== 'missing-data' || !strategy.partialData || packageContractError(strategy.packages)) return undefined;
  return { remaining: ['Mock 示例标的 A'], missing: ['Mock 示例标的 B'], packageName: strategy.packages[0].name, capability: 'mock 历史日线', start, end, historical: 'Mock 示例标的 B 日线不可知，A 可评估', universe: 'Mock 原始集合 A、B；B 不可评估', trading: 'Mock 收盘信号、下一可交易开盘；真实覆盖未知' };
}
export function acceptedPartial(strategy: StrategySnapshot, start: string, end: string, remaining?: string[]): CoverageBias | undefined {
  const diagnostic = partialDiagnostic(strategy, start, end);
  return diagnostic && remaining?.length === diagnostic.remaining.length && remaining.every((v, i) => v === diagnostic.remaining[i]) ? diagnostic : undefined;
}
/** Known versions are drawn from the catalog and retained snapshots, never overrides. */
export function packageVersions(db: Catalog, item: Pick<PackageSnapshot, 'id' | 'kind'>): ManagedPackage[] {
  const identity = db.packages.find(p => p.id === item.id && p.kind === item.kind);
  if (!identity) return [];
  const versions = new Map<string, ManagedPackage>();
  for (const snapshot of [identity, ...db.strategies.flatMap(s => s.packages).filter(p => p.id === item.id && p.kind === item.kind)]) {
    if (!versions.has(snapshot.version)) {
      const { presetParameters, ...rest } = snapshot;
      versions.set(snapshot.version, { ...identity, ...rest, parameters: presetParameters ?? snapshot.parameters });
    }
  }
  return [...versions.values()].sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
}
/** Resolve only known versions, retaining the caller's own override. */
export function resolvePackage(db: Catalog, locked: PackageSnapshot): ManagedPackage | undefined {
  const version = packageVersions(db, locked).find(p => p.version === locked.version);
  return version && locked.presetParameters !== undefined ? { ...version, parameters: locked.parameters, presetParameters: locked.presetParameters } : version;
}
const pkg = (kind: PackageKind, id: string, name: string, version: string, parameters: string): ManagedPackage => ({ kind, id, name, version, preset: '默认预设', parameters, source: 'mock 样本', execution: '收盘信号，最早下一可交易开盘；无法从日线推断盘中顺序。', interfaceInput: kind === 'screen' ? 'universe' : kind === 'entry' ? 'candidates' : 'intent', interfaceOutput: kind === 'screen' ? 'candidates' : kind === 'entry' ? 'intent' : 'orders', dataRequirements: ['mock 日线'], warmup: 'mock 样本', marketScope: 'A股', executionSemantics: 'mock 收盘信号、下一可交易开盘', description: '合成示例，仅用于演示规则说明与版本引用。', tags: ['样本'], note: '', pinned: false, archived: false, order: 0, publishedAt: '2024-06-01', firstDevelopedAt: '2024-01-01', importedAt: null });
const seedConfiguration = { ranking: '样本按质量降序', allocation: '样本等权', rebalance: '样本月度再平衡', priority: '退出优先', execution: '收盘信号，下一可交易开盘', feeSource: '实验逐组填写' };
const seed = (): Catalog => { const packages = [pkg('screen', 'screen-quality', '质量筛选', '2.0', '市值 > ¥200亿；日成交额 > ¥2000万'), pkg('entry', 'entry-ema', 'EMA20 买入', '1.3', 'EMA20 ±2%'), pkg('exit', 'exit-trailing', '移动止盈止损', '1.1', '止盈 8%；止损 5%'), pkg('screen', 'screen-lowvol', '低波动筛选', '1.8', '波动率 < 20%'), pkg('entry', 'entry-breakout', '突破买入', '1.6', '突破 20 日高点'), pkg('exit', 'exit-fixed', '固定止损', '1.2', '止损 5%')]; return { revision: 0, packages, strategies: [{ id: 'strategy-ema', name: 'EMA20 趋势质量', version: '1.4', packages: packages.slice(0, 3), configuration: { ...seedConfiguration }, executable: true, publishedAt: '2024-06-01' }, { id: 'strategy-lowvol', name: '低波动质量', version: '2.1', packages: packages.slice(3, 6), configuration: { ...seedConfiguration }, executable: true, publishedAt: '2024-05-01' }], drafts: [], experiments: [] }; };
export function endFor(start: string, duration: string) {
  const d = new Date(`${start}T00:00:00Z`); if (Number.isNaN(d.valueOf()))
    throw new Error('请选择有效起点'); if (duration === '1周')
    d.setUTCDate(d.getUTCDate() + 7);
  else {
    const months: Record<string, number> = { '1个月': 1, '3个月': 3, '半年': 6, '1年': 12 };
    if (!months[duration])
      throw new Error('请选择期限');
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months[duration] + 1);
    d.setUTCDate(0);
    d.setUTCDate(Math.min(day, d.getUTCDate()));
  } return d.toISOString().slice(0, 10);
}
export function coverage(start: string, duration: string) { const nominalEnd = endFor(start, duration); const available = tradingDays.filter(day => day >= start && day <= nominalEnd); return { nominalEnd, actualEnd: available.at(-1) ?? '', count: available.length, incomplete: nominalEnd > tradingDays[tradingDays.length - 1] }; }
export function startSupportError(draft: Pick<Draft, 'date' | 'time' | 'timezone' | 'duration' | 'partial'>): string | null {
  if (draft.timezone !== 'Asia/Shanghai' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time) || draft.time < '15:00')
    return '起点须使用上海时区交易日收盘后（15:00 或之后）的有效时间。';
  if (!tradingDays.includes(draft.date)) return '起点须为数据覆盖范围内的完整交易日，请更换日期。';
  try {
    const range = coverage(draft.date, draft.duration);
    if (!range.actualEnd || (range.incomplete && !draft.partial)) return '起点区间数据未完整覆盖，请选择部分区间或等待数据补齐。';
  } catch { return '请选择有效起点和期限。'; }
  return null;
}
export function assertCompleteReferences(db: Catalog) { if (db.referenceCoverage && (db.referenceCoverage.strategies === 'unknown' || db.referenceCoverage.experiments === 'unknown')) throw new Error('部分引用统计暂不可用，重新读取后可保存。'); }
export function createCatalog(storage: Storage, serial: Serial = serialDefault) {
  const read = (): Catalog => {
    const raw = storage.getItem(KEY);
    const db: Catalog = raw ? JSON.parse(raw) as Catalog : seed();
    const coverage = db.referenceCoverage;
    if (coverage !== undefined && (!coverage || typeof coverage !== 'object' || Array.isArray(coverage) || Object.keys(coverage).length !== 2 || !['complete', 'unknown'].includes(coverage.strategies) || !['complete', 'unknown'].includes(coverage.experiments))) throw new Error('数据格式无效');
    const known = seed().packages;
    const upgrade = <T extends PackageSnapshot>(item: T): T => {
      const sample = known.find(p => p.id === item.id && p.kind === item.kind && p.version === item.version && p.name === item.name && p.parameters === item.parameters && p.preset === item.preset && p.source === item.source && p.execution === item.execution);
      return sample ? { ...item, interfaceInput: item.interfaceInput ?? sample.interfaceInput, interfaceOutput: item.interfaceOutput ?? sample.interfaceOutput, dataRequirements: item.dataRequirements ?? sample.dataRequirements, warmup: item.warmup ?? sample.warmup, marketScope: item.marketScope ?? sample.marketScope, executionSemantics: item.executionSemantics ?? sample.executionSemantics } : item;
    };
    db.packages = db.packages.map(upgrade);
    db.strategies = db.strategies.map(s => ({ ...s, packages: s.packages.map(upgrade) }));
    return db;
  };
  const write = (revision: number, f: (db: Catalog) => void) => serial(async () => {
    const db = read(); assertCompleteReferences(db); if (db.revision !== revision)
      throw new Error('版本冲突，请重新读取'); f(db); db.revision++; storage.setItem(KEY, JSON.stringify(db)); return structuredClone(db);
  });
  return {
    async read() { return structuredClone(read()); },
    async saveDraft(draft: Draft, revision: number) {
      return write(revision, db => {
        draft = { ...draft, updatedAt: new Date().toISOString() };
        const i = db.drafts.findIndex(d => d.id === draft.id); if (i < 0)
          db.drafts.push(structuredClone(draft));
        else
          db.drafts[i] = structuredClone(draft);
      });
    },
    async archive(id: string, archived: boolean, revision: number, kind?: PackageKind) {
      return write(revision, db => {
        const matches = db.packages.filter(p => p.id === id && (!kind || p.kind === kind));
        if (matches.length > 1) throw new Error('包身份不明确，请指定类型');
        const item = matches[0]; if (!item)
          throw new Error('包不存在'); item.archived = archived; if (!archived) {
            item.pinned = false;
            item.order = Math.max(0, ...db.packages.filter(p => p.kind === item.kind).map(p => p.order)) + 1;
          }
      });
    },
    async manage(id: string, values: Pick<ManagedPackage, 'pinned' | 'note' | 'tags'>, revision: number, kind?: PackageKind) {
      return write(revision, db => {
        const matches = db.packages.filter(p => p.id === id && (!kind || p.kind === kind));
        if (matches.length > 1) throw new Error('包身份不明确，请指定类型');
        const item = matches[0]; if (!item)
          throw new Error('包不存在'); Object.assign(item, values);
      });
    },
    async reorder(kind: PackageKind, ids: string[], revision: number) {
      return write(revision, db => {
        const group = db.packages.filter(p => p.kind === kind && !p.archived); if (ids.length !== group.length || new Set(ids).size !== ids.length || ids.some(id => !group.some(p => p.id === id)))
          throw new Error('顺序不完整'); let ordinarySeen = false; for (const id of ids) {
            const p = group.find(x => x.id === id)!;
            if (!p.pinned)
              ordinarySeen = true;
            else if (ordinarySeen)
              throw new Error('置顶组不能与普通组跨组排序');
          } ids.forEach((id, i) => { group.find(p => p.id === id)!.order = i; }); db.manualOrderKinds = [...new Set([...(db.manualOrderKinds ?? []), kind])];
      });
    },
    async saveStrategy(strategy: StrategySnapshot, revision: number, allowArchived = false, sourceId = strategy.id) {
      return write(revision, db => {
        if (!!packageContractError(strategy.packages) || strategy.packages.some(p => !p.parameters.trim()) || !strategy.name.trim() || !strategy.configuration || Object.values(strategy.configuration).some(value => !value.trim()) || new Set(strategy.packages.map(p => p.kind)).size !== 3 || strategy.packages.some(p => !p.execution || !resolvePackage(db, p) || (db.packages.find(x => x.id === p.id)?.archived && !(allowArchived && db.strategies.some(s => s.id === sourceId && s.packages.some(old => old.id === p.id && old.version === p.version))))))
          throw new Error('三类包必须完整、可运行且未归档'); const existing = db.strategies.find(s => s.id === strategy.id && s.version === strategy.version); if (existing)
          throw new Error('版本已存在，请另存或重新读取'); db.strategies.push(structuredClone(strategy));
      });
    },
    async confirm(id: string, revision: number) {
      return serial(async () => {
        const db = read(); assertCompleteReferences(db); const draft = db.drafts.find(d => d.id === id); if (!draft)
          throw new Error('草稿不存在'); if (draft.createdExperimentId)
          return structuredClone(db); if (db.revision !== revision)
          throw new Error('版本冲突，请重新读取'); const startError = startSupportError(draft); if (startError) throw new Error(startError); const range = coverage(draft.date, draft.duration); if (!draft.name.trim() || !draft.selected.length)
          throw new Error('填写实验名称并选择策略'); const combinations = draft.selected.map(strategyId => {
            const strategy = db.strategies.find(s => strategyKey(s) === strategyId); const f = draft.funds[strategyId]; if (!strategy || !strategy.executable || (previewState(strategy).status === 'failed' || (previewState(strategy).status === 'missing-data' && !acceptedPartial(strategy, draft.date, range.actualEnd, draft.acceptedCoverage?.[strategyId]))) || !strategy.configuration || Object.values(strategy.configuration).some(value => !value.trim()) || strategy.packages.some(p => !resolvePackage(db, p) || db.packages.find(x => x.id === p.id)?.archived))
              throw new Error('策略或包不可用，请恢复或替换'); if (!f || !f.capital || !Number.isFinite(Number(f.capital)) || Number(f.capital) <= 0 || !f.currency.trim() || f.feePercent === '' || f.slippagePercent === '' || !Number.isFinite(Number(f.feePercent)) || !Number.isFinite(Number(f.slippagePercent)) || Number(f.feePercent) < 0 || Number(f.slippagePercent) < 0 || Number(f.feePercent) > 100 || Number(f.slippagePercent) > 100)
              throw new Error('请填写每组本金、费用和滑点'); return { id: crypto.randomUUID(), strategy: structuredClone(strategy), coverageBias: acceptedPartial(strategy, draft.date, range.actualEnd, draft.acceptedCoverage?.[strategyId]), capital: Number(f.capital), currency: f.currency, feePercent: Number(f.feePercent), slippagePercent: Number(f.slippagePercent), shareRule: f.shareRule };
          }); const experiment: ExperimentSnapshot = { updatedAt: new Date().toISOString(), id: crypto.randomUUID(), submissionKey: draft.submissionKey, name: draft.name, t0: draft.date, time: draft.time, timezone: draft.timezone, market: draft.market, universe: draft.universe, nominalEnd: range.nominalEnd, actualEnd: range.actualEnd, duration: draft.duration, partial: draft.partial, sourceExperimentId: draft.sourceExperimentId, sourceCombinationIds: draft.sourceCombinationIds ? [...draft.sourceCombinationIds] : undefined, dataVersion: 'mock-1', sourceCoverageBias: structuredClone(draft.sourceCoverageBias ?? []), coverage: { warmup: '合成预热样本，不代表真实行情', decisionCutoff: `${draft.date} ${draft.time} ${draft.timezone}`, limitation: '仅日线；盘中顺序未知，数据缺口须阻断' }, combinations, seenSources: structuredClone(draft.seenSources ?? []) }; db.experiments.push(experiment); draft.createdExperimentId = experiment.id; db.revision++; storage.setItem(KEY, JSON.stringify(db)); return structuredClone(db);
      });
    },
  };
}
