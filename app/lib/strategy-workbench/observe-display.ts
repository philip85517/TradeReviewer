export const packageKey = (combinationId: string, id: string, version: string) => JSON.stringify([combinationId, id, version]);
export const isRunComplete = (market: string, end: string, combinations: {valid: boolean; executionThrough: string; valuationThrough: string}[]) => market >= end && combinations.every(c => c.valid && c.executionThrough >= end && c.valuationThrough >= end);
export const compactAmount = (value: number) => {
  const divisor = Math.abs(value) >= 100000000 ? 100000000 : Math.abs(value) >= 10000 ? 10000 : 1;
  return `${(value / divisor).toLocaleString('zh-CN', {maximumFractionDigits: 2})}${divisor === 100000000 ? '亿' : divisor === 10000 ? '万' : ''}`;
};
