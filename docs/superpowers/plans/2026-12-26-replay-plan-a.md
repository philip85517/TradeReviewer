# 复盘页 A 方案 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有复盘入口落实 A 的主图空间、逐根回放和按需记录，保留现役功能及原有数据链。

**Architecture:** 保留宿主、回放引擎、真实图表、工作图和持久化入口。将用户界面开合与行情推进分离，由同一可见集合供图表、列表、统计和记录使用。先验收真实图的最小闭环，再迁移布局和复杂业务。

**Tech Stack:** React、TypeScript、现有图表与绘图组件、原 SQLite 持久层、Vitest 和浏览器验收。

**Spec:** [详细设计](../../design-system/iterations/2026-12-26-replay-chart-space/plan-a/README.md) · [DESIGN-COVERAGE](../../design-system/iterations/2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md) · [状态转换](../../design-system/iterations/2026-12-26-replay-chart-space/plan-a/STATE.md) · [原型](../../design-system/iterations/2026-12-26-replay-chart-space/prototype/README.md)

## Global Constraints

**当前只交付文档。以下为未来实施清单，均未执行。** 基线为 master `85a10fd69a`。实施时重核目标版本差异及现行项目工作流，有新增控件先补对照表。按 [开发流程](../../agents/development-workflow.md)、[拆分标准](../../agents/task-decomposition.md)、[控件审计](../../agents/frontend-control-audit.md)及 [UI 模板](../../agents/ui-task-templates.md)执行。

- 主代理负责整页、共享装配文件和独立复核。数据负责人全程负责会话、工作图、存储、重读与导出一致性。按项目默认模型拆出不重叠任务，每张票绑定 ID、基线、截图、所有者、写入范围和退回条件。相同文件按阶段串行接手。
- 每轮先 `npm run disk:round -- begin`，结束含失败或取消执行 `npm run disk:round -- end`。写入验收显式指定隔离 `TRADEREVIEW_DB_PATH`，使用 `scripts/start-local.mjs` 和空闲端口。遵守[数据库策略](../../../conf/DATABASE-POLICY.md)，禁止对原始交易或部署库写入。
- 复用既有服务及已持久化格式。不新增三个笔记字段，不持久化样品的布局、速度和密度，不把样品内存数据、硬编码时区、样品切换器或 PNG 下载移入正式链路。若需要新格式、回填、语义变化或迁移，先提醒部署版本同步、切换和一致性验收要求，独立立项。
- 默认桌面净图 1312 × 760，记录右栏 320，1120–1220 为 290，低于 1120 用下方记录。成交不改布局。基准密度 200，另有 180 含量和 220。保留现有左右单步、J／K、T、空格与绘图快捷键。
- 文件简称 `R/`、`C/`、`W/` 分别为 `app/components/recall/`、`app/components/chart/`、`app/components/workspace/`。以下命令均从仓库根目录执行。每阶段先用既有用例或最小新增反例验证现状，确认缺陷或记录已通过的保护用例，做最小改动，再复跑同一命令。每阶段保留可独立回退的差异及证据，未经请求不推送、合并或发布。

## Review Focus

|最容易漏掉的输入|应有结果|责任阶段|
|---|---|---|
|同柱三次成交、同秒不同 ID、尚无完整日线|按成交边界定位，日线未收盘不能见其高低收|P1|
|成交恰逢窄屏切换、手动缩放或价格轴变宽|不强开栏，柱体留缝，中心与时间吻合|P2|
|切到另一回合后旧请求才返回，或在中文输入中按空格|旧数据不覆盖，输入不触发播放|P3、P6|
|部分退出仍有余仓，或合并后已有多条评价|完成资格按原业务验证，评价明确选用，旧证据保留|P0、P4、P5|
|提交成功但客户端超时，用户随后又修改草稿|先核对原请求，重试原版本不吞后续编辑|P5、P6|

## P0　冻结基线与业务契约

**范围** F01–F08 的输入与恢复契约，全量 ID 登记。数据负责人牵头，主代理签收。只读 `W/workspace-recall-host.tsx`、`R/recall-workspace.tsx`、`R/use-recall-completion.ts`、`app/lib/replay/recall-replay.ts`、`app/lib/recall/repository.ts`。建立本轮本机跟踪单、截图清单和核对表。

- [ ] 记录代码版本、浏览器、DPR、窗口、角色、数据库来源与隔离路径。冻结 A 参考图及当前产品基线，单列已知失败 C03.1、C04.1、首笔挤图和未验证分支。
- [ ] 人工列出各样本的预期 M、E、成交 ID、阶段、归属、可见柱与持仓。至少覆盖无成交、正常开平、同柱多笔、部分退出、空头、仅日期和缺行情。只在隔离副本生成必要边界样本。
- [ ] 对部分减仓样本逐层核对交易库回合、`episode.status`、前端按钮与服务端完成资格。记录差异，未厘清前停止涉及资格的改动。
- [ ] 运行 `npm run test:unit -- app/lib/replay/recall-replay.test.ts app/lib/recall/repository.test.ts`。记录既有结果和隔离副本中原草稿、快照、代表图、正式版摘要，供后续前后比对。

**交付门槛** 每行 ID 能追到当前来源、预期结果及负责人，样本有独立答案。若覆盖版本变化，更新清单后才派发。

## P1　先让一根真实 K 线正确走完

**范围** R01–R09、C08–C10。回放负责人修改 `R/use-recall-playback.ts`、`R/use-recall-phase.ts`、`R/use-recall-working-graph.ts`、`R/recall-replay-footer.tsx`，图表命中限 `C/replay-execution-markers.ts`、`C/replay-marker-primitive.ts`。主代理接 `R/recall-workspace.tsx`。复用回放引擎，先不拆布局。

- [ ] 在 `R/recall-workspace.test.tsx` 和 `C/replay-chart-reveal.test.ts` 固定「关栏遇成交仍关、开栏走普通柱仍开、首笔停播、下一根保留对象、下一笔切换对象」。在下列命令中先确认原自动开关行为确实被捕获。
- [ ] 移除 nextBar 和 nextDecision 隐含的开计划、关更多、退出专注及无成交关计划副作用，保留主动按键和编辑触发入口。保持推进、存阶段、更新工作图、停播的原业务顺序。
- [ ] 使用原成交边界建立统一可见集合。按交易时段映射柱和成交命中点，未形成完整柱只显示成交信息，不能挪到错误柱。验证同秒 ID、日期精度及无下一笔。
- [ ] 复跑 `npm run test:unit -- app/components/recall/recall-workspace.test.tsx app/components/chart/replay-chart-reveal.test.ts app/components/trade-review-workspace.future-marker-regression.test.tsx`。
- [ ] **第一道硬门槛**。主代理在真实产品图从入场前开始，用按钮及自动播放各走「普通柱 → 首笔停播 → 回退 → 再进 → 选成交 → 下一笔」。逐步对照截图、实际新增柱、成交落点、两个截止、对象、面板宽高、已知金额与无障碍树。开栏和关栏各一次。任一步只有状态变化而没有相应图面结果，停在 P1 修正。

## P2　实现 A 空间与等比视图

**范围** C01–C07、C11，C12 和 R10 按下方增强项处理。图表负责人负责 `C/replay-chart.tsx`、`C/replay-chart-lifecycle.ts`、`C/replay-chart-reveal.ts`、`C/chart-toolbar.tsx`、`C/chart-settings-popover.tsx`、`R/use-recall-viewport.ts`。主代理统一修改 `R/recall.css`、`R/recall-header.tsx`、`R/recall-replay-footer.tsx` 和工作区装配。若现有视口层无法独立测算，再提取 `R/recall-chart-geometry.ts` 纯函数。

- [ ] 固定 1440 样本，先记录原右栏挤压引起的柱距变化。建立断言，200 档关栏目标约 6.43 px，开栏后同一根的柱距不随宽度缩小。
- [ ] 先形成 44 顶、24 状态、44 工具、28 时间轴、44 底的布局，保留现有渲染和控件语义。用实际容器减轴宽计算净宽，避免把全局导航、滚动条或留白算入。
- [ ] 按设计计算柱距、纵向价格比例及锚点，图表库完成更新后恢复可视区。覆盖周期切换、用户平移、切量区、打开记录和关闭还原。加入回到当前，保留适应全部。
- [ ] 复跑 `npm run test:unit -- app/components/chart/replay-chart.test.tsx app/components/chart/replay-chart-reveal.test.ts app/components/chart/chart-toolbar.test.tsx app/components/chart/chart-settings-sync.test.ts`。
- [ ] 三档各测净尺寸、可见柱数、柱距、每价格单位像素、影线、最窄实体间距及开合往返。比较两段跨多柱走势，q/p 偏差 ≤2%，标记横差 ≤1 CSS px，实体间隙 ≥1 设备像素。若旧图表能力不足，先提交偏差证据，禁止通过拉伸或画假柱通过。

## P3　导航、交易列表与键盘

**范围** N01–N10、G01–G06，复核 R08、R09。宿主负责人接 `W/workspace-recall-host.tsx`、`W/workspace-episode-sidebar.tsx`、`R/recall-decision-sidebar.tsx`、`R/recall-panel-state.ts`、`R/use-recall-split.ts`、`R/use-recall-shortcuts.ts`。

- [ ] 在 `R/recall-panel-state.test.ts`、`R/use-recall-shortcuts.test.tsx` 固定侧栏互斥、模态遮挡和输入法反例，补交易列表入场前不出现首笔方向与时间的检查。
- [ ] 恢复双回合入口、来源返回、股票列表、维护及导入菜单。合并布局入口时保留专注、标准、原生全屏三种不同状态。验证同标的回合切换、全局图和拆合取消。
- [ ] 运行 `npm run test:unit -- app/components/recall/recall-panel-state.test.ts app/components/recall/use-recall-shortcuts.test.tsx app/components/trade-review-workspace.recall-bridge.test.tsx app/components/review/episode-sidebar.test.tsx`。
- [ ] 鼠标和键盘分别执行筛选、清除、切股票、切回合、全屏打开抽屉、返回来源。模拟中文组合输入、Tab 正反向、Esc、空格。确认恢复原筛选位置且未串对象。

## P4　把现役记录能力接进右栏

**范围** D01–D09、P01–P12、E01–E11。可分三张互斥票。绘图票负责 `C/drawing-toolbar.tsx`、`C/drawing-canvas.tsx`、`C/drawing-layers-panel.tsx`、`R/use-recall-drawings.ts`。计划票负责 `R/recall-plan-sidebar.tsx`、`R/recall-plan-revisions.tsx`、`R/recall-strategy-binding.tsx`。评价票负责 `R/recall-actual-metrics.tsx`、`R/recall-manual-evaluations.tsx`、`R/recall-exit-evaluations.tsx`。主代理独占 `R/recall-stage-panels.tsx`、工作区和共用样式，数据负责人核对工作图与原写入路径。

- [ ] 先固定同回合多 Text、开合不丢编辑、当前记录对象不同于最近成交、阶段折叠不改变揭示范围、修订不改原计划和多评价关联反例。
- [ ] 接入三段连续正文与对象头部。已有字段只保留一个编辑源，不复制一套演示表单。处理 290 宽、超长数字、校验错误定位和只读证据。
- [ ] 绘图票逐种检验工具、文字、计划线、图层、撤销及跨阶段恢复。运行 `npm run test:unit -- app/components/chart/drawing-canvas.test.tsx app/components/chart/drawing-layers-panel.test.tsx app/components/chart/drawing-toolbar.test.tsx`。
- [ ] 计划票逐项复核三价、三种主输入、空头、步长、预算、修订与策略冻结。运行 `npm run test:unit -- app/components/recall/recall-plan-sidebar.test.tsx app/components/recall/recall-plan-revisions.test.tsx app/lib/recall/strategy-binding.test.ts`。
- [ ] 评价票核对费用、剩余仓位、人工标签、执行符合度、目标、关联证据与多版本。运行 `npm run test:unit -- app/components/recall/recall-actual-metrics.test.tsx app/components/recall/recall-manual-evaluations.test.tsx app/components/recall/recall-exit-evaluations.test.tsx`。
- [ ] 集成走一遍原计划 → 首笔 → 调整 → 多次退出 → 明确进入事后 → 标注证据 → 切回合重进。比对每个字段及原始存储对象。禁止把卖出自动当成完成。

## P5　留存、正式完成与导出

**范围** S01–S09、X01–X05。留存负责人接 `R/recall-replay-footer.tsx`、`R/use-recall-snapshot-capture.ts`、`R/use-recall-snapshot-edit.ts`、`R/use-recall-snapshot-list.ts`、`R/recall-storyboard.tsx`、`R/use-recall-completion.ts` 及 `app/components/recall-export/recall-export-dialog.tsx`。沿用原捕获、存储和文件生成器。

- [ ] 固定截图期间修改、失效代表图、未知提交结果、旧正式版与新草稿混用反例。
- [ ] 恢复更多菜单、编辑态替换键、删除撤销、阶段选择、缺项定位、核对及原版本重试。导出先明确揭示，再选择来源和顺序。
- [ ] 运行 `npm run test:unit -- app/components/recall/recall-storyboard.test.tsx app/components/recall/recall-completion-reconcile.test.ts app/components/recall-export/recall-export-dialog.test.tsx app/lib/recall/retained-bundles.test.ts app/components/chart/canonical-chart-capture.test.ts`。
- [ ] 在隔离库完成全局和逐决策留存，更新、取消、删除及撤销各一次。制造完成响应丢失，核对唯一正式结果，再新建草稿。分别打开 ZIP、目录文件、PPTX，逐项核实图文、版本与顺序。

## P6　失败保护与重读验收

**范围** F01–F08，数据负责人从 P0 持续把关。复核 `R/use-recall-session.ts`、`R/use-recall-persistence.ts`、`R/use-recall-restore.ts`、`R/use-recall-confirmation.tsx`、`R/use-evidence-summary.ts`、`R/recall-notices.tsx`。仅在原行为与新入口断开时修改对应部分。

- [ ] 草稿写入、状态写入分别注入 503。再构造版本冲突、事实变化、迟到回包、无归属图文和变更未确认。先取得服务端旧值和预期恢复路径。
- [ ] 让状态行接回现有重试、重新载入、重新关联和确认操作。分别验取消、重试、切回合、离开返回和刷新，不新增第二条保存队列。
- [ ] 运行 `npm run test:unit -- app/components/recall/recall-integration.recall-review.test.tsx app/components/recall/use-evidence-summary.test.tsx app/lib/recall/repository.test.ts`。
- [ ] 以隔离库重读、浏览器刷新及从交易库选回三方对照原计划、修订、图形、快照、评价和正式状态。任一失败先保留现场，按对应 ID 退回，不以成功提示作为验收。

## P7　整页独立验收与回退

**范围** 全部 ID。主代理、数据负责人和未参与实现的视觉复核者分别签收。

- [ ] 复验 main、playing、fill、panel、sell1440、volume、dense 与 open1080／1280／1920，同一行情、窗口、DPR、阶段和工具状态对照原型与现网。视觉复核者直接看图，记录差异及授权偏离。
- [ ] 默认 1440 × 900，另测 1280 × 800、1080 × 800、1920 × 1080。宽度 1120、1174、1220、1380 各取前一像素、临界、后一像素，复核四主题、DPR 1／2、高缩放、390 宽、软键盘和横屏。鼠标、键盘、模拟触摸、实体触摸分列。
- [ ] 按对照表逐行留存版本、样本、操作前、命中、操作后、边界、回退、截图、读库或文件结果。每个选项分别记录。未测项写 NOT VERIFIED，已知问题保留 FAIL。功能、视觉、状态安全各自签字。若正式评分，按项目当前双盲评审规则另行冻结证据与分母。
- [ ] 若某阶段退回，隔离该阶段改动，恢复上一已验证的控件装配和样式，继续使用原数据契约。不得回滚用户已保存内容、替换数据库或撤掉可见性保护。重跑受影响链路，保留前一版失败证据并同步更新任务 README 和验收记录。
- [ ] 产品交付时附经真实浏览器新鲜核验且仍运行的预览地址、启动方法和未验证项。本轮文档不产生产品预览。

### 原型增强的去向

R10 的倍速和 R 键可在 P1–P3 稳定后补入，验证 0.5×、1×、2× 下首次成交精确停播及输入保护。C12 的均线使用独立于成本线的指标设置，先明确算法与预热口径。样品上下键、左右切布局、浏览器临时文字和独立 PNG 下载不作为原有产品功能。增强项未决时逐项列为待定，不得用已演示冒充已上线。
