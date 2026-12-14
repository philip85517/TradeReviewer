import type { StrategySnapshot, ResultCombination, PackageSnapshot, CoverageBias, ResultEvent } from './domain';

/** Display labels for the known sample values; stored values and user text are untouched. */
const sampleValues: Record<string, string> = {
  '示例不计算真实策略、平仓损益与基准': '平仓损益与基准未提供',
  '合成候选，目标权重 50%': '候选目标权重 50%',
  '合成样本证券': '示例证券',
  'mock-1': '示例数据',
  '仅日线；盘中顺序未知，数据缺口须阻断': '仅提供日线数据，无法判断盘中价格顺序；数据缺失时无法运行。',
  '合成预热样本，不代表真实行情': '预热使用示例数据',
  'mock 样本': '示例数据',
  'mock 日线': '示例日线',
  'mock 收盘信号、下一可交易开盘': '收盘信号、下一可交易开盘（示例）',
  '合成示例，仅用于演示规则说明与版本引用。': '未提供',
  'mock 合成样本': '示例数据',
  'Mock 示例标的 A': '示例标的 A',
  'Mock 示例标的 B': '示例标的 B',
  'mock 历史日线': '示例历史日线',
  'Mock 示例标的 B 日线不可知，A 可评估': '示例标的 B 日线不可知，A 可评估',
  'Mock 原始集合 A、B；B 不可评估': '示例集合 A、B；B 不可评估',
  'Mock 收盘信号、下一可交易开盘；真实覆盖未知': '收盘信号、下一可交易开盘；真实覆盖未知',
};
export const sampleLabel = (value: string) => sampleValues[value] ?? value;
export const packageLabel = (p: PackageSnapshot, value: string) => p.source === 'mock 样本' ? sampleLabel(value) : value;
/** Prefer authored descriptions. Sample packages store their useful rule in parameters. */
export function packagePurpose(p: PackageSnapshot & { description?: string }) {
  const text = p.description && packageLabel(p, p.description);
  if (text?.trim() && text !== '未提供') return text;
  return (p.presetParameters ?? p.parameters)?.trim() || '未提供';
}

/** Read the locked configuration, never the latest package in the library. */
export function strategyPurpose(strategy: StrategySnapshot) {
  return (['screen', 'entry', 'exit'] as const).map(kind => {
    const p = strategy.packages.find(part => part.kind === kind);
    return p && (kind === 'screen' ? p.name : p.parameters?.trim() || p.name);
  }).filter(Boolean).join(' · ');
}

export function planSummary(plan?: ResultCombination['plans'][number]) {
  if (!plan) return '截至查看日，暂无计划。';
  if (plan.description && plan.description !== '候选计划') return sampleLabel(plan.description);
  return `${plan.day} 生成，${plan.status}。`;
}

export function biasLabels(b: CoverageBias) {
  return { ...b, remaining: b.remaining.map(sampleLabel), missing: b.missing.map(sampleLabel), capability: sampleLabel(b.capability), historical: sampleLabel(b.historical), universe: sampleLabel(b.universe), trading: sampleLabel(b.trading) };
}

export function eventLabel(value: string) {
  const match = /^合成示例买入 (\d+\.\d{2}) 股，价格 (\d+\.\d{2})，费用 (\d+\.\d{2})；不代表真实撮合。$/.exec(value);
  return match ? `买入 ${match[1]} 股，价格 ${match[2]}，费用 ${match[3]}。` : value;
}

const interfaceLabels: Record<string, string> = { universe: '证券范围', candidates: '候选标的', intent: '买入意向', orders: '交易指令' };
export const interfaceLabel = (value: string | null | undefined) => value ? interfaceLabels[value] ?? `未知类型（${value}）` : '未提供';

/** Shared display fields for structured ledger trades. */
export function tradeDisplayFields(event: ResultEvent, currency?: string) {
  const trade = event.tradeDisplay;
  if (!trade || !event.side || event.quantity == null) return undefined;
  const amount = (value: number) => `${value.toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2})} ${currency || '币种未知'}`;
  return { assetName: trade.assetName, side: event.side === 'buy' ? '买入' : '卖出', quantity: `${event.quantity} 股`, price: `价格 ${amount(trade.price)}`, fee: `费用 ${amount(trade.fee)}` };
}

/** Format only structured ledger trades; arbitrary descriptions remain untouched. */
export function displayEvent(event: ResultEvent, currency?: string) {
  const trade = tradeDisplayFields(event, currency);
  return trade ? `${trade.assetName} ${trade.side} ${trade.quantity}，${trade.price}，${trade.fee}。` : eventLabel(event.description);
}
