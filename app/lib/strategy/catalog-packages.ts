import type { Method, PackageKind, RulePackage } from "../contracts/strategy-catalog";

const SAMPLE_DATE = "2026-12-26";
const SAMPLE_SOURCE = "内置样本";
const SAMPLE_COMPATIBILITY = "sample-v1";

type PackageDefinition = Omit<
  RulePackage,
  "source" | "publishedAt" | "firstDevelopedAt" | "importedAt" | "compatibility"
>;

const samplePackage = (definition: PackageDefinition): RulePackage => ({
  ...definition,
  source: SAMPLE_SOURCE,
  publishedAt: SAMPLE_DATE,
  firstDevelopedAt: SAMPLE_DATE,
  importedAt: null,
  compatibility: SAMPLE_COMPATIBILITY,
});

const priceMin = samplePackage({
  kind: "screen",
  id: "price-min",
  version: "1.0",
  name: "收盘价下限",
  description: "过滤收盘价低于下限的标的，避免把低价样本误当成可交易候选。",
  input: "当日完整日线收盘价 close（元）",
  output: "通过或排除的标的筛选意图",
  market: "CN-SH",
  warmup: "需要当日一根完整日线；缺少收盘价时不可计算",
  semantics: "收盘后判断 close >= threshold；下限包含等于，缺少或非正收盘价不得当作0。",
  parameter: "收盘价下限",
  unit: "元",
  min: 0,
  max: 100000,
  presets: { 默认: 5, "较高门槛": 10 },
});

const priceMax = samplePackage({
  kind: "screen",
  id: "price-max",
  version: "1.0",
  name: "收盘价上限",
  description: "过滤收盘价高于上限的标的，保留指定价位范围内的候选。",
  input: "当日完整日线收盘价 close（元）",
  output: "通过或排除的标的筛选意图",
  market: "CN-SH",
  warmup: "需要当日一根完整日线；缺少收盘价时不可计算",
  semantics: "收盘后判断 close <= threshold；上限包含等于，缺少或非正收盘价不得当作0。",
  parameter: "收盘价上限",
  unit: "元",
  min: 0,
  max: 100000,
  presets: { 默认: 200, "更聚焦低价": 100 },
});

const returnMin = samplePackage({
  kind: "screen",
  id: "return-min",
  version: "1.0",
  name: "日收益率下限",
  description: "要求最近完整交易日达到最低日涨幅，作为动量筛选。",
  input: "当日与前一交易日完整收盘价 close、prevClose",
  output: "通过或排除的标的筛选意图",
  market: "CN-SH",
  warmup: "需要连续两根完整日线；首根日线不可计算",
  semantics: "dailyReturn = (close / prevClose - 1) × 100%；收盘后判断 dailyReturn >= threshold，阈值含下界。",
  parameter: "日收益率下限",
  unit: "%",
  min: 0,
  max: 100,
  presets: { 默认: 0, "动量确认": 3 },
});

const returnMax = samplePackage({
  kind: "screen",
  id: "return-max",
  version: "1.0",
  name: "日收益率上限",
  description: "排除单日涨幅过热的标的，避免把异常冲高直接纳入候选。",
  input: "当日与前一交易日完整收盘价 close、prevClose",
  output: "通过或排除的标的筛选意图",
  market: "CN-SH",
  warmup: "需要连续两根完整日线；首根日线不可计算",
  semantics: "dailyReturn = (close / prevClose - 1) × 100%；收盘后判断 dailyReturn <= threshold，上限含等于。",
  parameter: "日收益率上限",
  unit: "%",
  min: -100,
  max: 100,
  presets: { 默认: 8, "更严格控热": 5 },
});

const drawdownMax = samplePackage({
  kind: "screen",
  id: "drawdown-max",
  version: "1.0",
  name: "前收跌幅上限",
  description: "限制标的相对前一收盘价的单日最大回撤，排除急跌样本。",
  input: "当日与前一交易日完整收盘价 close、prevClose",
  output: "通过或排除的标的筛选意图",
  market: "CN-SH",
  warmup: "需要连续两根完整日线；首根日线不可计算",
  semantics: "dropPercent = (1 - close / prevClose) × 100%；收盘后判断 dropPercent <= threshold，上限含等于，反弹时跌幅可为负。",
  parameter: "相对前收跌幅上限",
  unit: "%",
  min: 0,
  max: 100,
  presets: { 默认: 10, "严格控回撤": 5 },
});

const reboundMin = samplePackage({
  kind: "screen",
  id: "rebound-min",
  version: "1.0",
  name: "日内低点反弹下限",
  description: "要求收盘价相对当日最低价有足够反弹，保留收盘强于日内低点的候选。",
  input: "当日完整日线收盘价 close 与最低价 low",
  output: "通过或排除的标的筛选意图",
  market: "CN-SH",
  warmup: "需要当日一根完整日线；low 必须为正且不晚于 close",
  semantics: "reboundPercent = (close / low - 1) × 100%；收盘后判断 reboundPercent >= threshold，阈值含下界。",
  parameter: "收盘相对日低反弹下限",
  unit: "%",
  min: 0,
  max: 1000,
  presets: { 默认: 2, "强势反弹": 5 },
});

const strictReturn = samplePackage({
  kind: "entry",
  id: "strict-return",
  version: "1.0",
  name: "严格日涨幅买入",
  description: "只在完成日线的日涨幅严格超过阈值时发出买入意图。",
  input: "当日与前一交易日完整收盘价 close、prevClose",
  output: "买入意图；由宿主安排下一可交易日开盘执行",
  market: "CN-SH",
  warmup: "需要连续两根完整日线；threshold 必须不小于0%",
  semantics: "dailyReturn = (close / prevClose - 1) × 100%；完成收盘后仅当 dailyReturn > threshold（严格超过，threshold >= 0%）才买入，信号最早于下一可交易日开盘执行。",
  parameter: "日涨幅严格阈值",
  unit: "%",
  min: 0,
  max: 100,
  presets: { 默认: 0, "强势确认": 3 },
});

const inclusiveReturn = samplePackage({
  kind: "entry",
  id: "inclusive-return",
  version: "1.0",
  name: "含边界日涨幅买入",
  description: "在日涨幅达到阈值（含恰好相等）时发出买入意图。",
  input: "当日与前一交易日完整收盘价 close、prevClose",
  output: "买入意图；由宿主安排下一可交易日开盘执行",
  market: "CN-SH",
  warmup: "需要连续两根完整日线；threshold 必须不小于0%",
  semantics: "dailyReturn = (close / prevClose - 1) × 100%；完成收盘后当 dailyReturn >= threshold（含边界，threshold >= 0%）才买入，信号最早于下一可交易日开盘执行。",
  parameter: "日涨幅含边界阈值",
  unit: "%",
  min: 0,
  max: 100,
  presets: { 默认: 0, "趋势确认": 3 },
});

const stopLoss = samplePackage({
  kind: "exit",
  id: "stop-loss",
  version: "1.0",
  name: "收盘止损",
  description: "以持仓成本为基准，在完整收盘确认达到亏损阈值后退出。",
  input: "持仓平均成本 holdingCost 与当日完整收盘价 close",
  output: "退出意图；由宿主安排下一可交易日开盘执行",
  market: "CN-SH",
  warmup: "必须已有持仓和一根完整收盘；holdingCost 必须为正",
  semantics: "lossPercent = (holdingCost - close) / holdingCost × 100%；仅在已完成 CLOSE 判断 lossPercent >= threshold 时触发，不看盘中 low、不承诺按止损价成交，下一可交易日开盘退出。退出日收盘后的评估优先于再平衡（包括 hold），再入场最早在退出日评估完成后的后续交易日。",
  parameter: "相对持仓成本亏损阈值",
  unit: "%",
  min: 0,
  max: 100,
  presets: { 默认: 8, "宽止损": 12 },
});

const takeProfit = samplePackage({
  kind: "exit",
  id: "take-profit",
  version: "1.0",
  name: "收盘止盈",
  description: "以持仓成本为基准，在完整收盘确认达到盈利阈值后退出。",
  input: "持仓平均成本 holdingCost 与当日完整收盘价 close",
  output: "退出意图；由宿主安排下一可交易日开盘执行",
  market: "CN-SH",
  warmup: "必须已有持仓和一根完整收盘；holdingCost 必须为正",
  semantics: "profitPercent = (close - holdingCost) / holdingCost × 100%；仅在已完成 CLOSE 判断 profitPercent >= threshold 时触发，不看盘中 high、不承诺按止盈价成交，下一可交易日开盘退出。退出日收盘后的评估优先于再平衡（包括 hold），再入场最早在退出日评估完成后的后续交易日。",
  parameter: "相对持仓成本盈利阈值",
  unit: "%",
  min: 0,
  max: 1000,
  presets: { 默认: 10, "趋势目标": 20 },
});

const previousVersion = (current: RulePackage): RulePackage => ({
  ...current,
  version: "0.9",
  description: `${current.description}（sample-v1 历史版本，规则语义保持不变。）`,
});

// Keep each id's newest declaration immediately before its historical declaration.
// The execution engine can therefore select the first matching id without treating
// management history as a new rule definition.
export const rulePackages: RulePackage[] = [
  priceMin,
  previousVersion(priceMin),
  priceMax,
  returnMin,
  returnMax,
  drawdownMax,
  reboundMin,
  strictReturn,
  previousVersion(strictReturn),
  inclusiveReturn,
  stopLoss,
  previousVersion(stopLoss),
  takeProfit,
];

const latestPackage = (kind: PackageKind, id: string): RulePackage => {
  const found = rulePackages.find((pkg) => pkg.kind === kind && pkg.id === id && pkg.version === "1.0");
  if (!found) throw new Error(`Missing sample package ${kind}/${id}@1.0`);
  return found;
};

const makeMethod = ({
  id,
  name,
  description,
  screen,
  entry,
  exit,
  rebalance,
  screenPreset = "默认",
  entryPreset = "默认",
  exitPreset = "默认",
}: {
  id: string;
  name: string;
  description: string;
  screen: string;
  entry: string;
  exit: string;
  rebalance: "daily" | "hold";
  screenPreset?: string;
  entryPreset?: string;
  exitPreset?: string;
}): Method => {
  const packages = {
    screen: latestPackage("screen", screen),
    entry: latestPackage("entry", entry),
    exit: latestPackage("exit", exit),
  } satisfies Record<PackageKind, RulePackage>;

  return {
    id,
    version: 1,
    name,
    description,
    publishedAt: SAMPLE_DATE,
    source: SAMPLE_SOURCE,
    quantity: 100,
    rebalance,
    experiments: null,
    slots: {
      screen: { id: packages.screen.id, version: packages.screen.version, preset: screenPreset, value: packages.screen.presets[screenPreset] },
      entry: { id: packages.entry.id, version: packages.entry.version, preset: entryPreset, value: packages.entry.presets[entryPreset] },
      exit: { id: packages.exit.id, version: packages.exit.version, preset: exitPreset, value: packages.exit.presets[exitPreset] },
    },
    packages,
  };
};

export const builtInMethods: Method[] = [
  makeMethod({
    id: "daily-gain-rotation",
    name: "日涨幅轮动",
    description: "以日收益率下限筛选，严格确认日涨幅后买入，收盘止损并每日只保留一个领先候选。",
    screen: "return-min",
    entry: "strict-return",
    exit: "stop-loss",
    rebalance: "daily",
    screenPreset: "动量确认",
    entryPreset: "强势确认",
  }),
  makeMethod({
    id: "breakout-strength",
    name: "强势突破",
    description: "要求收盘相对日低有反弹，以含边界日涨幅确认买入，并在达到收盘止盈目标时退出。",
    screen: "rebound-min",
    entry: "inclusive-return",
    exit: "take-profit",
    rebalance: "daily",
    screenPreset: "强势反弹",
    entryPreset: "趋势确认",
    exitPreset: "趋势目标",
  }),
  makeMethod({
    id: "initial-screen-and-hold",
    name: "初选持有",
    description: "先用收盘价上限做初选，买入后初始持有；只有收盘止损退出，不因每日再平衡改写持仓。",
    screen: "price-max",
    entry: "strict-return",
    exit: "stop-loss",
    rebalance: "hold",
    screenPreset: "更聚焦低价",
  }),
];
