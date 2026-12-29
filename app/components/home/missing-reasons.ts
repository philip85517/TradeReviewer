/** Translate missing inputs without treating every gap as a quote failure. */
export function missingReasonLabels(reasons:readonly string[]):string[]{
 const labels=new Set<string>();
 for(const reason of reasons){
  if(reason.startsWith("拆股推算："))continue;
  if(/汇率|fx|currency-conversion/i.test(reason))labels.add('汇率');
  else if(/拆股|拆分|按 1 拆/.test(reason))labels.add('拆股后的持仓数量与成本');
  else if(/行情|quote|price|valuation.*missing/i.test(reason))labels.add('收盘报价');
  else if(/pairing|closing-executions|business-round|close-business-day/.test(reason))labels.add('平仓确认');
  else if(/allocat|direction-conflict/.test(reason))labels.add('贡献分类');
  else if(/source|inventory|cost|opening|期初|成本|数量|估值|gross|settlement|precision|fee|time/i.test(reason))labels.add('持仓或成交依据');
  else if(reason)labels.add('数据依据');
 }
 return [...labels];
}
export function missingReasonText(reasons:readonly string[]):string{return missingReasonLabels(reasons).join('、');}

type MissingEntry = { reasons?: readonly string[] };

/** The server caps missing examples. Only count holdings with an explicit quote gap. */
export function missingDetailText(
 entries: readonly MissingEntry[],
 coverageGap: number,
 additionalReasons: readonly string[] = [],
): string {
 const reasons = [...entries.flatMap(entry => entry.reasons ?? []), ...additionalReasons];
 const labels = missingReasonLabels(reasons);
 const quoteCount = entries.filter(entry => missingReasonLabels(entry.reasons ?? []).includes('收盘报价')).length;
 const parts: string[] = [];
 if (coverageGap > entries.length) {
  parts.push(`${coverageGap} 项待核${quoteCount ? `，已知 ${quoteCount} 项缺收盘报价` : ''}`);
 } else if (quoteCount) {
  parts.push(`仍缺收盘报价 ${quoteCount} 项`);
 }
 const checks: string[] = [];
 if (reasons.some(value => /历史|起点|history|完整性证明/i.test(value))) checks.push('历史');
 if (reasons.some(value => /成交(?:回合|记录|依据)|开仓|平仓|execution|fill|pairing/i.test(value))) checks.push('成交');
 if (checks.length) parts.push(checks.join('、') + '依据需核对');
 const other = labels.filter(label => {
  if (label === '收盘报价') return !quoteCount;
  if (label === '持仓或成交依据') return !checks.includes('成交');
  return label !== '数据依据';
 });
 if (other.length) parts.push(other.join('、') + '待核对');
 return parts.join('。');
}
