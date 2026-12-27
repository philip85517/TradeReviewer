# P1b/P5 居中底栏和锚定菜单
State: open
Status: implemented-awaiting-main-review
Assignee: rail
集成负责人 main
Blocked by: 01-core

## Scope / What to build

仅 app/components/recall/recall-replay-footer.tsx 和新增 recall-b-footer.css，维持原 props，左侧开关由 main 接线，保留原所有结果和恢复。限定复盘 B，禁止改其他任务文件、使用真实库、远推或派生子代理。共用组件保留其他调用路径。

## Refs

[版本及逐行要求](../DESIGN-COVERAGE.md) · [设计](../../README.md) · [状态](../../STATE.md) · [门槛](../../ACCEPTANCE.md)。原图相对正式设计 reference/。逐项 R02 R03 R04 R05 R06 R07 R08 R10 G05 S01 S03 S04 S05 S06 S07 S08 S09 F08。按矩阵逐行读取图和对应源码。沿用原流程，授权差异仅设计中明确的产品适配。

## 验收标准与反例

- [x] 实现最小范围后完成静态结构核对；真入口与隔离库验收由 main 负责，不在本票内重复开浏览器。
- [ ] 比对同状态图与尺寸，写入经隔离库重进重载，先小样本后扩大。无写入说明理由。
- [ ] 留功能、数据、视觉三组证据及未验项，main 独立验收，visual 复核。未覆盖不标通过。

## 实现记录（rail）

- `recall-replay-footer.tsx` 已重做为 B 版真实结构：去掉「逐步 · …」「计划待记录」「复盘记录」等 A 版底栏文案；交易列表按钮固定 `class="recall-trades"`、`aria-controls="recall-ledger"`，键盘语义使用 `event.detail === 0`，`toggleNavigation` 接受可选 `keyboard` 参数，展开/收起名称与箭头同步。
- 左侧提供「回到入场前」与「已暂停 / 播放中 / 回放结束」状态；中间上一根、播放、下一根、倍速、下一笔决策五个固定槽位居中，末尾事后复盘仍占同一槽位；右侧四项为保存快照、已存 n、写复盘、更多。保存快照和写复盘是真实可访问文案，`.recall-plan-toggle` 保留计划入口 ref。
- 新增 `records.visibleSnapshots: RecallSnapshot[]` 作为所有底栏记录计数、历史、已存浮层和快照列表的唯一可见输入，禁止用完整 `document.snapshots` 泄露未来。已存 n 一击打开锚定浮层，列出阶段、归属、周期、行情时间和序号，可进入原编辑流程；已存与更多互斥，Esc 关闭并还焦触发器。Storyboard 透传 `visibleSnapshots`。
- 新增 `recall-b-footer.css`，底栏固定为 44px 单行；中间五键按固定宽度以视口中心定位，右侧菜单/已存浮层锚在底栏上方，窄档收起辅助文字仍保留可访问名称；无伪元素、隐藏旧文案或测试兼容副本，保留 reduced-motion 降级。

## 本票检查

- `npm run build`：本轮按主协作者要求未运行，避免影响共享服务。
- `git diff --check`：PASS。
- `npx eslint app/components/recall/recall-replay-footer.tsx`：PASS（0 error，既有 `img` 优化 warning）。
- `npm run typecheck`：本轮未运行；工作树已有 workspace/绘图接线变更，待 main 集成后统一核对。
- `npm run test:unit -- app/components/recall/recall-workspace.test.tsx`：NOT VERIFIED；运行时反复报告 `RecallLedger` 组件错误，原因位于 main 正在接入的 panel-state/ledger 变更，进程已停止，未将其归因于本票。
- 真浏览器、隔离库写入、同状态截图和 92 项矩阵复核：NOT VERIFIED，由 main 集成后独立验收。

## 验收证据

### N01–N10 导航验收（rail，2026-12-26）

执行脚本：[`.data/b-impl/nav/n01-10.mjs`](../../../../../../.data/b-impl/nav/n01-10.mjs)，命令 `node .data/b-impl/nav/n01-10.mjs nav 1440 900`。使用已运行的 `http://127.0.0.1:39187/trades` 隔离服务，单个 Playwright 浏览器；N02 另在 1280×800、1080×800 运行。未点击导入、修复、行情更新或其他写入动作，也未改变进度或交易资料。结果汇总：[`.data/b-impl/nav/results.json`](../../../../../../.data/b-impl/nav/results.json)，截图与 DOM/可访问树快照在[证据目录](../../../../../../.data/b-impl/nav/evidence)。

| ID | 实际结果 | 证据 | 未核实/边界 |
|---|---|---|---|
| N01 | PASS：返回交易库，再回到 `/trades`，交易回合上下文恢复 | `N01-source-return.json`, `N01-return-reopen.json` | 未做刷新后持久化写入链路；本票只核导航 |
| N02 | PASS（1440/1280/1080）：悬停、聚焦、点击搜索、键入 FB、Esc 还焦均走通；Esc 后仍为 FB 当前标的 | 各宽度 `N02-*-{hover,focus,open,type,esc}.json/.png` | 精确 250–400 ms 视觉提示、同码异市场排序、进度不变的数值断言未做；需 visual/主验收复核截图 |
| N03 | PASS：复盘工具菜单打开，股票列表抽屉打开，Esc 关闭且焦点回工具入口 | `N03-tools.json`, `N03-stock-list-open.json`, `N03-stock-list-close-esc.json` | 未测滚动重开、窄档与 10 次开合 |
| N04 | PASS（操作路径）：股票抽屉内输入 FB、清除、仅待复盘、上一页/下一页控件均可操作 | `N04-stock-list-search-filter-page.json` | 搜索结果精确集合、分页边缘 disabled 的独立断言未做 |
| N05 | PASS（可达路径）：股票抽屉内展开“行情维护”，看到更新条目后收起并 Esc；未触发更新 | `N05-market-maintenance.json`, `N05-maintenance-cancel.json` | 当前实现是“复盘工具 → 股票 → 行情维护” disclosure，不是顶层直接菜单；单股更新、批量进度、失败重试未执行 |
| N06 | PASS：从工具菜单打开数据管理并 Esc 返回；未导入、未修复 | `N06-data-management.json`, `N06-data-cancel.json` | 交易记录/TradingView CSV/截图恢复/导入历史/异常行直达检查未执行，按本票禁止写入 |
| N07 | PASS（键盘路径）：交易回合 select 可聚焦、ArrowDown/Enter、Home/Enter 返回 | `N07-round-keyboard.json` | 选中值前后差异未以独立断言记录，需主验收补真切换状态 |
| N08 | PASS：标准布局点击后重新打开“复盘工具”，出现“专注图表”，再次点击返回；交易列表开合后入口坐标偏差 ≤2 CSS px | `N08-standard-focus.json`, `N08-trades-open-close.json` | 仅 1440×900 单次；1174/1380/三档、L/Enter/空格/Esc、10 次开合、逐帧动画与播放中反向未验 |
| N09 | PASS（控件路径）：进入全屏后通过退出控件或 Esc 返回 | `N09-fullscreen-enter-exit.json` | 未断言 `document.fullscreenElement`/系统全屏拒绝边界 |
| N10 | PASS：行情数据详情打开可见来源/覆盖信息，Esc 关闭 | `N10-source-info.json`, `N10-source-info-close.json` | 未测刷新行情请求或来源失败重试 |

本轮按“导航/控件路径”统计为 N01–N10 全部完成路径；这不等同于 92 项整页验收。仍为 NOT VERIFIED 的独立门槛包括：真实写入→返回→刷新持久化、三档视觉对照、K 线不变形/180–220 根密度、五键首尾与播放状态固定位置、交易列表动效逐帧、绘图工具/编辑浮层、触摸输入、同码异市场搜索、真人理解率及性能采样。页面加载日志中的 `api/instruments/resolve?market=US&symbol=FB` 502 和开发模块 `ERR_ABORTED` 是该隔离服务/网络禁用环境噪声；脚本未将其当作交互失败，且未停止服务。

初次错误证据仍保留在 [`evidence/initial/`](../../../../../../.data/b-impl/nav/evidence/initial)；修正了脚本的抽屉前置状态和 N08 菜单二次打开路径后重跑，未覆盖失败原件。未修改产品代码；整页独立验收仍由 main/visual 负责并汇总至[最终验收](../ACCEPTANCE.md)。

### 第四期主控复验

[逐行样本及原图](../DESIGN-COVERAGE.md) · [实施及剩余条件](../ACCEPTANCE.md#第四期最终复查)。整页仍待人测与实机验收。
