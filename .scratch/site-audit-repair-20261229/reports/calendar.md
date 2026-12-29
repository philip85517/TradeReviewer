# C-CALENDAR 日历边界降级报告

## 范围与设计依据

- 设计覆盖：第二批 `DESIGN-COVERAGE.md` 的 `C-CALENDAR`（04、81；UX-REPAIR L69–72），元素为时间周期、分析/模式依赖提示。
- 允许修改：`app/components/workspace/episode-timeline.ts`、其对应测试，以及本报告；没有启动服务、写库、提交或派发任务。
- 版本指纹：`5cf4baf80f065500808fecf97bf38e930212079b`（共享工作树另有其他在制修改，未触碰）。

## 最小反例与根因

输入事实：系统时钟 `2025-11-04T04:00:00.000Z`，市场 `CN-SZ`，回合开始时间相同，回合为未平仓且没有行情。该时刻对应的中国市场收盘边界尚未被当前日历资料核实。

修复前调用 `resolveEpisodeTimeframeAvailability(emptyMarketState(), episode)` 时，`episodeWindow` → `requiredMarketDataRange` → `latestCompletedSession` 抛出：

> `CN-SZ 2025 年半日交易时段尚未核实，无法确认 2025-11-04 是否已收盘`

该已知日历异常未被隔离，直接冒泡到工作区渲染路径；最小反例测试在修复前失败（期望“不抛出”，实际抛出上述异常）。

## 实现结果

`resolveEpisodeTimeframeAvailability` 现在只捕获 `CalendarOutOfRangeError`。对日历范围不足或收盘边界未核实的已知日历异常：

- 返回全部五个周期（`15m`、`1h`、`4h`、`1D`、`1W`）的 `enabled: false`；
- 每个周期给出 `交易日历无法确认该回合的可用周期：…` 的可读原因，并保留具体日历错误信息；
- 不猜测收盘时间、不扩张窗口、不把未知行情当作可用数据；
- 非 `CalendarOutOfRangeError` 继续抛出，不掩盖其他错误。

## 定向验证

先运行最小反例，修复前结果为 **FAIL**（1 个测试失败，确认可复现）；修复后通过：

```text
npm run test:unit -- app/components/workspace/market-read.listing.test.ts --run
Test Files 1 passed; Tests 3 passed
```

本轮隔离入口复跑对应小样本：

```text
npm run test:isolated -- --estimated-bytes 314572800 --max-bytes 314572800 -- \
  npm run test:unit -- app/components/workspace/market-read.listing.test.ts \
  app/lib/market/availability.test.ts --run
status: PASS; exit: 0; cleanupSafe: true; resources removed: true
```

额外 `git diff --check` 通过。

## 控件/状态审计边界

受影响的状态入口是复盘工作区的周期选择及其可用性提示；本实现只改变异常日历边界下的可用性返回，不改变正常日历、行情读取、周期聚合或其他异常的状态链。单元测试覆盖了异常时间、市场、回合和五周期禁用结果；真实浏览器中的工作区白屏消失、提示实际可达性、正常日历回归和视觉对照由协调者独立验收，当前保持 `NOT VERIFIED`，本报告不宣称整页通过。

# R-CALENDAR 复盘行情提示修正

## 证据与边界

- 设计覆盖：第二批 `DESIGN-COVERAGE.md` 的 `R-CALENDAR`（行情遮罩、底栏与周期）；证据为 `.data/site-repair-private/v8calreview.png`（1440×900，日历异常状态）及 `.data/site-repair-private/q7review.png`（正常行情对照）。
- `v8calreview.png` 的修复前状态把日历信息不足显示为“行情读取失败”，并给出“检查/修复数据”和“重新读取行情”；底栏也显示“读取失败”。这会把无法判定收盘边界的问题错误导向无效的行情重试流程。
- 本次仅修改 `recall-workspace-types.ts`、`recall-notices.tsx`、`recall-replay-footer.tsx` 与既有复盘集成测试；不改变播放、权限、持久化或正常行情路径。

## 实现结果

- 复盘工作区的 `marketReadIssues`、行情遮罩和底栏统一使用 `MarketReadIssue`，保留 `calendar`、`failed`、`denied` 的区分。
- `calendar` 状态显示“交易日历信息不足，暂不能确认该周期行情”，并说明图表与回放保持受限；不显示“重新读取行情”按钮，也不提供“检查/修复数据”指引。
- 底栏显示“日历待核实”，其控制提示说明回放暂不可用；`failed` 与 `denied` 仍保留原有失败/权限文案和行为。

## 定向验证

新增复盘集成回归覆盖日历状态：底栏标签、日历原因、无重试按钮及无失败修复指引，并继续覆盖失败、无权限、空行情和正常行情回归。

```text
npm run test:isolated -- --estimated-bytes 314572800 --max-bytes 314572800 -- \
  npm run test:unit -- app/components/recall/recall-integration.recall-review.test.tsx --run
first run: FAIL (52 passed, 1 selector assertion; duplicate matching text)
second run: PASS; exit: 0; cleanupSafe: true; resources removed: true
```

## 控件/状态审计边界

本轮证据审阅覆盖行情遮罩、底栏状态和周期选择的日历异常分支；正常行情、权限和一般失败分支保留原行为。隔离测试不替代真实浏览器对 v8 状态的视觉复核；由协调者在构建和真实浏览器中独立验收，本报告保持 `NOT VERIFIED`，不宣称接受。
