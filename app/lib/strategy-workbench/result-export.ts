import { biasLabels, sampleLabel, eventLabel } from './presentation';
import type { CoverageBias, ExperimentSnapshot, ResultProjection, NoCommonRange } from './domain';
const cell = (value: unknown) => {
  let text = String(value ?? '—');
  // Spreadsheet programs may evaluate quoted CSV text as a formula. Prefix only
  // strings, including whitespace-obscured formulas and leading control characters.
  if (typeof value === 'string' && (/^[\t\r\n]/.test(text) || /^[\s\uFEFF]*[=+@-]/.test(text))) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};
export function commonResultDates(projection: ResultProjection, ids: string[]): string[] {
  const selected = projection.combinations.filter(item => ids.includes(item.id));
  if (!selected.length || selected.length !== ids.length || selected.some(item => !item.valid)) return [];
  const dates = selected.map(item => new Set(item.bars.filter(bar => bar.value != null && bar.day <= projection.resultThrough && bar.day <= item.executionThrough && bar.day <= item.valuationThrough).map(bar => bar.day)));
  return [...dates[0]].filter(day => dates.every(set => set.has(day))).sort();
}
export function comparableReturn(result: ResultProjection['combinations'][number], dates: string[]): number | null {
  if (!result.valid || !dates.length) return null;
  const base = result.bars.find(b => b.day === dates[0])?.value;
  const end = result.bars.find(b => b.day === dates.at(-1))?.value;
  return base == null || base === 0 || end == null ? null : (end / base - 1) * 100;
}
export function resultCsv(experiment: ExperimentSnapshot, projection: ResultProjection, combinationIds: string[], filter: string, rangeStart = experiment.t0, rangeEnd = projection.resultThrough, mode: 'result' | 'compare' = 'result'): string {
  const dates = commonResultDates(projection, combinationIds);
  const interval = dates.length ? `${dates[0]} ~ ${dates.at(-1)}` : '无共同有效日期';
  const rows: unknown[][] = [['实验', experiment.name, experiment.id], ['数据版本', experiment.dataVersion], ['结果截止', projection.resultThrough], ['共同区间', mode === 'compare' ? interval : (projection.intersection ? `${projection.intersection.start} ~ ${projection.intersection.end}` : '无')], ['事件筛选', filter || '全部'], ['事件区间', rangeStart, rangeEnd], ['精度', '显示值四舍五入至两位；CSV 数值保留原始精度'], ['收益口径', mode === 'compare' ? `共同区间起点净值为分母；其余金额指标截至 ${projection.resultThrough}` : '初始本金为分母'], ['组合', '策略版本', '本金', '币种', '费用%', '滑点%', '执行截止', '估值截止', '有效', '原因', '净资产', '收益率%', '现金', '市值', '已实现', '未实现', '费用', '平仓数', '基准', '数据质量']];
  for (const result of projection.combinations.filter(item => combinationIds.includes(item.id))) {
    const config = experiment.combinations.find(item => item.id === result.id);
    const m = result.metrics;
    rows.push([config?.strategy.name, config?.strategy.version, config?.capital, config?.currency, config?.feePercent, config?.slippagePercent, result.executionThrough, result.valuationThrough, result.valid ? '是' : '否', result.invalidReason, m.netAsset, mode === 'compare' ? comparableReturn(result, dates) : m.returnPercent, m.cash, m.holdingsValue, m.realized, m.unrealized, m.fee, m.closedTrades, m.benchmark, m.quality == null ? m.quality : sampleLabel(m.quality)]);
    rows.push(['贡献', '金额', '未知原因']);
    result.contributions.forEach(item => rows.push([item.name, item.value, item.reason]));
    rows.push(['计划日期', '状态', '说明', '原因']);
    result.plans.filter(item => item.day <= projection.resultThrough).forEach(item => rows.push([item.day, item.status, sampleLabel(item.description), item.reason]));
    rows.push(['事件日期', '类型', '说明']);
    result.events.filter(event => event.day >= rangeStart && event.day <= rangeEnd && event.day <= projection.resultThrough && (!filter || event.type === filter)).forEach(event => rows.push([event.day, event.type, eventLabel(event.description)]));
  }
  const appendBias = (scope: string, raw: CoverageBias) => {
    const bias = biasLabels(raw);
    rows.push(['覆盖偏差', scope, '剩余集合', bias.remaining.join('、'), '缺失集合', bias.missing.join('、'), '包', bias.packageName, '能力', bias.capability, '缺口起点', bias.start, '缺口终点', bias.end, '历史可知数据', bias.historical, '证券池', bias.universe, '交易模型', bias.trading]);
  };
  experiment.combinations.filter(item => combinationIds.includes(item.id)).forEach(item => {
    if (item.coverageBias) appendBias(`组合 ${item.id} / ${item.strategy.name} v${item.strategy.version}`, item.coverageBias);
  });
  experiment.sourceCoverageBias?.forEach(bias => appendBias('派生来源', bias));
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}
export function noCommonCsv(experiment:ExperimentSnapshot, range:NoCommonRange):string {
  const rows:unknown[][]=[['实验',experiment.name,experiment.id],['数据版本',experiment.dataVersion],['检查上限',range.inspectionThrough],['共同区间','无共同区间'],['共同收益','无法计算'],['组合','策略版本','是否选中','可用日期']];
  for(const item of range.ranges) {const c=experiment.combinations.find(x=>x.id===item.id);rows.push([c?.strategy.name,c?.strategy.version,range.selectedIds.includes(item.id)?'是':'否',item.days.join('、') || '无']);}
  return '\ufeff'+rows.map(row=>row.map(cell).join(',')).join('\r\n');
}
export function downloadResultCsv(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], {
    type: 'text/csv;charset=utf-8'
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
