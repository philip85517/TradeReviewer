# P4 / issue 19d、20c 最终独立视觉复核（view4）

## 结论

这是未参与实现者的最终静态视觉复核，不是全站评分，也不代签功能、持久化、数据正确性或读屏验收。与旧报告 `.scratch/b-impl/p4-visual.md` 分开保留；本报告只记录最终指定证据。

市场组的 P2-01（缺行情说明遮挡主图）和 P3-01（窄屏价格超界提示压在图内）在最终截图中已修复，视觉结论为 **PASS（限定于截图可见性）**。策略组相对 `str503.png` 的错误/重试、旧版本区分、多退出、空态、部分规则和归档层级也为 **PASS（限定于渲染层级）**。F08 的焦点有截图与 `focus.jsonl` 辅助证据，但本报告不把 AX 或焦点日志当作屏幕阅读器签收。

## 冻结条件、范围与排除

- 规格依据：`.scratch/b-impl/DESIGN-COVERAGE.md` 的 19d、20c，以及 `docs/agents/frontend-control-audit.md`、`docs/agents/ui-task-templates.md` 和 `docs/design-system/iterations/2026-12-27-replay-dock-b/` 正式规范/参考图。
- 直接查看 `.data/b-impl/p4/market/a/`：`w5Pre`、`w5Sell`、`w5Cover`、`w5Open`、`w5Retry`、`w5Back`、`w5Again`、`w5Blur`、`w5Closed`；对应 `v5` 同序，加 `v5Fit`、`v5Menu`、`v5MenuFit`；以及 `s503`、`sRetryFail`、`sReady`、`sExits`、`sEmpty`、`sPartial`、`sNewRead`、`sArchive1`、`sArchive2`，共 30 个 PNG 与同名 JSON。焦点补查 `focus.jsonl`（w5/v5），AX 仅作标签/层级辅助。指纹文件 `.data/b-impl/p4/market/corner` SHA-256：`ef4363c2c7a6db07c1c8fb5b77aa3de047a2e9e3c6b93e05482284a01a9a2`。
- 市场视口为 1440×900（w5）与 1080×800（v5），暗色、DPR 1；策略组为 1440×900。参考对照为 replay-dock-b 的 `freshBuy.png`、`freshBack.png`、`selected.png`、`dock1080.png`、`shared-tools.png`、`shared-layers.png`，策略错误旧版为 `.data/b-impl/p4/market/a/str503.png`。
- 旧报告中的 `narrowFinal.png` 本轮不重新解释；按 19d，它实际仍是遮图浮层，不能重复当作“底部提示带”证据。v5/w5 组按委托说明视为最终 D07 键盘修正前的同视觉版本，策略组为本轮最终渲染。
- 不覆盖：真实点击/重读/退进/保存回读、屏幕阅读器、物理触控、全站控件普查、部署与整站评分。

## 独立分项结果

| 分项 | 直接观察 | 结论 | 证据 |
| --- | --- | --- | --- |
| C08 / P2-01 缺行情说明 | `w5Open`、`v5Open` 和重试态将“1D·部分成交缺少对应行情”、来源/原因、处理路径与“重新读取行情”放在主标题下的顶部工具行（y=44–68），不再以卡片遮住 K 线；`w5Retry`、`v5Retry` 保持同一层级；`w5Closed`、`v5Closed` 关闭后回到常规状态行。 | **PASS（视觉）** | `w5Open.png`、`w5Retry.png`、`v5Open.png`、`v5Retry.png`、`w5Closed.png`、`v5Closed.png` |
| R04 / 主图与事实层 | w5 的 `chart-stage` 均为 x=284、y=68、1156×788；v5 均为 x=284、y=68、796×688，底栏分别 y=856/756、高 44。成交列表、成本线、均线、开/平仓标记、顶部 OHLC 和左栏事实在开合、重读、退回、再次前进间没有被提示遮挡或发生明显回流。 | **PASS（视觉）** | w5/v5 全序列及同名 JSON |
| C05 / P3-01 价格超界 | v5 正常序列的“适应全部”已落在时间轴与价格轴交点的提示位置，并带双向图标；不再作为图内底部浮层覆盖低位 K 线/日期轴。`v5Fit` 适应后图表重算为 278 根、无额外遮挡；菜单态和关闭菜单态保持图高。 | **PASS（视觉）** | `v5Pre.png`、`v5Sell.png`、`v5Cover.png`、`v5Open.png`、`v5Back.png`、`v5Fit.png`、`v5Menu.png`、`v5MenuFit.png` |
| D07 / F08 焦点边界 | `w5Retry`、`v5Retry` 可见“重新读取行情”焦点环；`w5Blur`、`v5Blur` 可见图层入口焦点环。`focus.jsonl` 的 `w5open/w5tab/w5retry/w5esc/w5close` 与 `v5open/v5tab/v5retry/v5esc/v5close` 均记录了缺行情入口、重读按钮与 Esc 后回到入口的序列，且同名 AX 有关闭按钮/重读按钮名称。 | **PASS（截图/日志的焦点可见性）；读屏 NOT VERIFIED** | `w5Retry.png`、`v5Retry.png`、`w5Blur.png`、`v5Blur.png`、`focus.jsonl`、w5/v5 AX |
| E02 / E03 策略错误与恢复入口 | `s503` 右栏保留“复盘记录/入场前的策略规则/关联策略”层级，清楚显示“策略列表加载失败（503）”、已保留本回合规则，并提供直接“重新加载策略”；`sRetryFail` 保持相同层级且重试按钮有焦点环。相较 `str503.png`，错误不再把旧规则说明与图表快照混成一个层级。 | **PASS（渲染层级）** | `s503.png`、`sRetryFail.png`、`str503.png` |
| P11/P12 / 版本、停用与空态 | `sReady`、`sPartial`、`sNewRead` 明确显示 `B 隔离规则 · v1/v2`、固定检查截止时间及勾选/停用的入场与风险检查；`sEmpty` 显示无规则样本和不可选检查，空态与错误态可区分。 | **PASS（渲染层级）** | `sReady.png`、`sPartial.png`、`sNewRead.png`、`sEmpty.png` |
| E10 / 多退出与归档 | `sExits` 在右栏分成“退出 1/退出 2”卡片，各自展示日期、减仓/清仓、数量、纪律判断和比较计划版本，图表同时保留相应标记；`sArchive1`/`sArchive2` 的 v1/v2、固定时间和旧规则说明可见，版本切换不覆盖图表。 | **PASS（渲染层级）** | `sExits.png`、`sArchive1.png`、`sArchive2.png` |
| 右栏与功能入口 | 策略态侧栏固定 x=1120–1440、宽 320、y=68–856；标题、阶段、规则版本、错误/重试、检查卡片按从上到下分组。w5/v5 的“复盘工具”菜单在 `v5Menu` 可见“交易摘要已就绪、适应全部、标准布局、统计、导出、数据/股票、检查/修复数据”，没有盖住左侧交易事实；`v5MenuFit` 收回后仍保留完整主图。 | **PASS（当前滚动位置/静态层级）** | `s503`、`sRetryFail`、`sExits`、`sPartial`、`sArchive1/2`、`v5Menu.png`、`v5MenuFit.png` |

## 影响边界与未证事项

- **C08/R04/E02/E03/D07：** 本轮最终截图中的遮挡、图高、入口层级和错误/重试视觉边界已复查通过；这是分项视觉证据，不替代主控的功能验收。
- **F08：** 可见焦点环、焦点日志和 AX 名称支持“焦点落点/入口存在”的静态判断；仍明确标为“屏幕阅读器 NOT VERIFIED”，不代签读屏、键盘实际连续操作或回焦后的 J/K 功能链。
- 右栏证据覆盖当前截图滚动位置；没有把截图外的滚动顶/中/底、持久化回读或实际版本 API 结果改写成 PASS。
- 本报告不是全站评分，也不重新判定旧报告中的其它历史项；首轮报告及其 FAIL/NOT VERIFIED 记录保持不变。

## 最终门槛记录

| 门槛 | 结论 |
| --- | --- |
| 独立视觉对照（本报告范围） | **PASS**：P2-01、P3-01 的最终截图可见性修复成立；策略最终渲染层级无新的主要遮挡 |
| 功能正确性、端到端状态链 | **NOT VERIFIED**：本报告不重新执行操作或数据库回读 |
| 焦点/键盘 | **部分证据**：截图与日志支持焦点可见性；读屏与完整键盘链 **NOT VERIFIED** |
| 数据保护/部署 | **NOT APPLICABLE**：本报告只读视觉证据，不写库、不部署 |
