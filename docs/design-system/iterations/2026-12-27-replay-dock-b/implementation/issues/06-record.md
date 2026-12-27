# P3 笔记、计划、评价
State: open
Status: implemented-awaiting-main-review
Assignee: record_b
集成负责人 main
Blocked by: 01-core

## Scope / What to build

阶段记录侧栏、文档笔记模型及对应测试，持久化由 main 接线。限定复盘 B，禁止改其他任务文件、使用真实库、远推或派生子代理。共用组件保留其他调用路径。

## Refs

[版本及逐行要求](../DESIGN-COVERAGE.md) · [设计](../../README.md) · [状态](../../STATE.md) · [门槛](../../ACCEPTANCE.md)。原图相对正式设计 reference/。逐项 P01 P02 P03 P04 P05 P06 P07 P08 P09 P10 P11 P12 E01 E02 E03 E04 E05 E06 E07 E08 E09 E10 E11。按矩阵逐行读取图和对应源码。沿用原流程，授权差异仅设计中明确的产品适配。

## 验收标准与反例

- [ ] 实现最小范围后走真入口，按矩阵检查动作、预期及失败边界。不得跳转或提前揭示。
- [ ] 比对同状态图与尺寸，写入经隔离库重进重载，先小样本后扩大。无写入说明理由。
- [ ] 留功能、数据、视觉三组证据及未验项，main 独立验收，visual 复核。未覆盖不标通过。

## 验收证据

已接入并分项检查，未覆盖的子场景继续开放，详见[本版取证](../DESIGN-COVERAGE.md)。整页证据由 main 汇总至 [最终验收](../ACCEPTANCE.md)。

## 当前源码证据（record agent）

- 已实现 `RecallStageNote` 独立模型与 `stage-notes.ts`：记录阶段、全局/决策归属、原始观察边界、`original/supplement` 来源和 `hasSeenFuture`；选择器按阶段/归属/当前边界过滤，不把不透明 execution ID 当作排序依据，支持由主线传入 `isExecutionVisible`。
- `RecallWorkingState.notes` 是唯一工作笔记库；`RecallSnapshot.notes` 是留存时的只读冻结副本。未在 `RecallWorkingContext` 增加第二份笔记库，避免上下文与 working 双源。
- `RecallStageNoteEditor` 已接入 `RecallStagePanels` → `RecallPlanSidebar`，位于结构化计划字段之前；阶段问题为“准备在什么条件下入场？/接下来怎么管理仓位？/这次交易有按计划执行吗？”。图上文字仍走原有 `onAddText`，不复用普通笔记输入框。
- 侧栏支持 `onOpenLedger` + `revealedCount`：多笔已揭示成交时保留最近一笔摘要，并提供“查看全部已显示成交（n）”，不会替换当前记录输入；普通笔记只在历史/快照编辑或没有 `onChangeStageNote` 时只读，原计划冻结不影响普通笔记。
- 依据 `.data/b-impl/dock/notesOpen.png` 与 `reference/notes1440.png` 的差异，第一屏顺序调整为：紧凑标题/对象 → 三阶段页签 → 当前阶段问题与输入框（168px）→ 成交摘要 → 图上文字入口/入场判断摘要 → 结构化计划；移除重复“持仓记录”块和“复盘补记 · 已看后续补记”长话术，保留来源/只读语义。
- 局部证据：`vitest run app/lib/recall/stage-notes.test.ts app/components/recall/recall-stage-note-editor.test.tsx app/components/recall/recall-record.test.tsx app/components/recall/recall-record-ledger.test.tsx`，4 files / 11 tests passed；`tsc --noEmit --pretty false` passed。

## 主线接线契约与未验项

- workspace 需要从 `document.working.notes` 按 `phase + scope + decisionId + knowledgeCutoff` 取当前可见笔记，传给 `RecallStagePanels` 的 `stageNote`；`onChangeStageNote(text)` 需在首次写入时创建新记录，补记不得覆盖旧记录，并更新 `working.notes` 后沿用现有草稿保存链路。
- workspace 可将 `onOpenLedger` 接到既有交易列表开关；`revealedCount` 只应传当前回放边界已揭示的成交数，不能使用完整 episode 总数。
- 快照捕获/恢复需把当时可见的 notes 深拷贝到 `snapshot.notes`，历史/快照编辑只读；`document.ts` 不需要新增字段校验，当前 JSON 安全校验允许这些可选 JSON 字段，但该持久化格式语义仍需主线在交付和远端前执行数据库版本提醒/同步门禁。
- main 负责传 `isExecutionVisible`（opaque execution ID 的真实顺序）给选择器，并保证切换阶段/决策后仍选同一 owner 的最新可见内容。不得用普通笔记存在与否推断计划完整度。
- 未验证：workspace 真入口接线、隔离库写入/重进/重载、快照恢复、浏览器视觉与全量 92 项。按任务要求本票未启动服务、未触浏览器或真实库。

## 独立真实入口验收报告（P01–P12、E01–E11）

验收时间：2026-12-27 01:10–01:32 CST。此报告是非实现者在真实浏览器中的独立小样本验收，不替代 main 的整页集成验收。

### 运行边界与证据

- 真实入口：Chrome，`http://localhost:39188/trades`，CSS 视口约 1440×900，截图为 DPR2 的 2880×1800；样本为 `Meta Platforms, Inc. (historical FB)` / `FB` / 买入 / 第 1 次交易 / 富途来源。
- 隔离环境：以 `./scripts/native-node.sh` 的 `node:sqlite` `backup()` 只读复制 `.data/b-impl/check.sqlite` 到 `.data/b-impl/forms/check.sqlite`，复制后 `PRAGMA integrity_check = ok`，sqlite_master 计数 344；仅启动复制后的 39188 服务，未触碰已有 39187 服务或部署库。
- 真实路径：交易库 → FB 买入行 → “打开 FB 第 1 次交易” → 工作区；在入场前判断、持仓过程、事后复盘三状态之间切换，并在事后状态展开各项记录。
- 证据：[p00-workspace.png](../../../../../../.data/b-impl/forms/p00-workspace.png)、[p01-entry-stage.png](../../../../../../.data/b-impl/forms/p01-entry-stage.png)、[p02-post-stage.png](../../../../../../.data/b-impl/forms/p02-post-stage.png)、[p02-post-details.png](../../../../../../.data/b-impl/forms/p02-post-details.png)、[p03-sidebar-closed.png](../../../../../../.data/b-impl/forms/p03-sidebar-closed.png)、[p03-sidebar-reopened.png](../../../../../../.data/b-impl/forms/p03-sidebar-reopened.png)。
- 持久化证据：[persistence-check.mjs](../../../../../../.data/b-impl/forms/persistence-check.mjs)、[persistence-readback.json](../../../../../../.data/b-impl/forms/persistence-readback.json)。浏览器写入阶段笔记 `B·`，状态显示“已保存”；硬刷新回交易库后重新打开同一回合，页面读回 `B·`，只读数据库检查得到 `phase=pre-entry`、`revision=223`。
- 未覆盖：触摸/移动设备、无障碍读屏完整旅程、1174/1380 三档窄宽、非法输入/500 字边界、快照恢复与导出、策略有版本/归档的样本、多笔/多次退出、性能帧时间、全量 92 项、真实部署库迁移。没有把“控件可见”计作这些边界的通过。

### P 组：计划字段逐项记录

| ID | 状态 | 实际动作与结果 | 边界/未验证 | 证据 |
|---|---|---|---|---|
| P01 | NOT VERIFIED | 在入场前记录侧栏看到计划入场、止损、止盈三项均为“未记录”，并看到“原计划已留存，只读”。 | 未能在该样本中编辑合法/空/零/非法值，也未验证字段级错误定位。 | p01-entry-stage.png |
| P02 | NOT VERIFIED | 看到“计划规模 / 风险”摘要为“未提供 · 待补充 · 待补充”。 | 数量/名义金额/比例三种主输入均未实际往返。 | p01-entry-stage.png |
| P03 | NOT VERIFIED | 看到“方向未记录”和 `USD / 原始价格`，单位未被页面擅自推成多头。 | 未验证做空风险方向、方向切换及合法保存。 | p01-entry-stage.png |
| P04 | NOT VERIFIED | 入口明确显示 USD、原始价格口径；未见跨口径硬算。 | 未验证报价币种冲突、复权口径和计划线隐藏。 | p01-entry-stage.png |
| P05 | NOT VERIFIED | 看到资金/步长字段的待补充状态。 | 未验证异币种、缺时点、非整步长、超预算反馈。 | p01-entry-stage.png |
| P06 | NOT VERIFIED | 事后详情显示真实入场均价 82.68 USD、加权退出均价 78、净盈亏 -86.24 USD，实际 R 明确为“初始风险未记录”。 | 未手算完整派生指标、精度展开及窄栏不裁切边界。 | p02-post-details.png |
| P07 | NOT VERIFIED | 看到“原计划已留存，只读”和“原计划已冻结；后续调整需另建修订”。 | 未重开旧快照对照后来修订，不能证明快照值不变。 | p02-post-stage.png |
| P08 | NOT VERIFIED | 事后完整详情显示计划版本链“决策 1 · 计划 1”，并有“查看原版与修订记录”。 | 未切换版本、重关联或验证未关联不能修订。 | p02-post-details.png |
| P09 | NOT VERIFIED | 看到修订理由输入框，以及“调整持仓计划”“显式更正初始输入”均为禁用；冻结提示可见。 | 未验证空理由阻断、追加修订及失败草稿保留。 | p02-post-details.png |
| P10 | NOT VERIFIED | 初始风险区明确提示“缺少原始止损或有来源的风险预算”，没有凑分母。 | 未验证固定预算金额/币种/作用范围/生效截止。 | p02-post-details.png |
| P11 | NOT VERIFIED | 打开策略关联菜单，真实菜单仅有“不关联策略”；选项可读且不误绑策略。 | 没有可用策略样本，未验证版本选择、归档/不可用和加载失败保持绑定。 | p01-entry-stage.png |
| P12 | NOT VERIFIED | 未关联策略时未显示虚构的入场/风控规则。 | 无规则/部分停用/版本切换逐项验证未做。 | p01-entry-stage.png |

### E 组：复盘结果与记录逐项记录

| ID | 状态 | 实际动作与结果 | 边界/未验证 | 证据 |
|---|---|---|---|---|
| E01 | PASS（本样本） | 真实点击“复盘工具 → 统计”，打开“当前统计”，看到收盘价 132.89、已揭示成交 2/2、持仓 0、净盈亏 -86.24 USD、累计费用 16.04 USD；点击“关闭统计”后返回原工作区。 | 未验证推进/回退/切标的后的实时刷新。 | p02-post-details.png |
| E02 | PASS（当前/完整摘要） | 持仓阶段显示买入 15 股 × 82.68、剩余数量 15、浮动 +0.38 USD；事后阶段显示已揭示卖出 15 @ 78、持仓 0、净盈亏 -86.24 USD，未在入场状态提前显示成交。 | 仅一笔买入+一笔卖出样本，未验证多空、加减仓和未揭示未来成交边界。 | p01-entry-stage.png、p02-post-stage.png |
| E03 | PASS（本样本） | 展开“费用、计划偏差与退出明细”，读到毛盈亏 -70.20、已揭示费用 16.04、退出 1 数量 15、入场费 8.00、退出费 8.04、净额 -86.24；缺计划时明确显示“原计划缺失或口径不同”。 | 未验证无费用、部分退出及多笔退出。 | p02-post-details.png |
| E04 | NOT VERIFIED | 事后阶段可见“回合人工标签”，标签项为仓位/入场/判断，且文案说明不从盈亏自动归因。 | 未实际保存标签、修改后重读或验证成交变更后的重新确认。 | p02-post-details.png |
| E05 | PASS（控件与当前退出） | 打开退出评价，真实退出决策下拉仅显示 `退出1 · 2015-05-13 · 清仓 · 卖出数量15 · 均价78`；页面显示数量、笔数、加权均价和“提前退出/执行符合度”单选组。 | 只有一条退出，未验证多次退出切换、未保存处理和标签覆盖。 | p02-post-details.png |
| E06 | PASS（控件与其他原因入口） | 打开退出原因，看到未填写、计划内分批、结构失效、风险收缩、情绪影响、资金需求、其他；选择“其他”后出现“其他原因说明”输入区和必填提示，再恢复为“未填写”，保存状态回到“已保存”。 | 未验证其他说明的 500 字边界、空值阻断和重开读回。 | p02-post-details.png |
| E07 | PASS（空态） | 展开“比较计划与目标”，看到计划版本为“未选择／未记录”、目标为“未选择”，没有伪造比较结果。 | 未验证有效计划/目标版本切换及失效关联提示。 | p02-post-details.png |
| E08 | PASS（入口） | 展开“关联图上证据”，看到快照 1–6 与两条 Text r1 证据复选项，引用保持可读。 | 未验证勾选、修订/删除后的失效提示及再次保存。 | p02-post-details.png |
| E09 | NOT VERIFIED | 展开完整实际结果/计划/修订，看到计划版本链“决策1 · 计划1”和“查看原版与修订记录”。 | 未执行历史评价重连、当前采用版本切换或重开验证。 | p02-post-details.png |
| E10 | NOT VERIFIED | 真实点击执行符合度“按计划”，页面保存中后显示“已保存”；随后点回“未评价”，最终仍为未评价，未让盈亏自动替代人工评价。 | 未验证有冻结策略版本的纪律校验；本样本无关联策略。 | p02-post-details.png |
| E11 | PASS（隔离库写入/重进/重载） | 入场阶段输入 ASCII 采样 `B·`，状态经历“保存中…”→“已保存”；硬刷新回交易库后重新进入同一 FB 回合，入场阶段读回 `B·`。随后切到持仓/事后，侧栏关闭再由“写复盘”重开，仍为事后阶段且内容、退出选择和冻结提示保持。独立 DB 只读脚本再次读到同一 `pre-entry` 笔记。 | CUA 原生输入未覆盖中文输入法；未验证快照恢复和三阶段各自新增多条笔记的排序/边界。 | persistence-readback.json、p01-entry-stage.png、p03-sidebar-closed.png、p03-sidebar-reopened.png |

### 独立结论

本次真实入口证据确认：E01、E02、E03、E05、E06、E07、E08 的当前样本功能路径可用；E11 已通过隔离库写入、硬刷新、重新进入和数据库回读。P01–P12 以及 E04、E09、E10 仍按边界保守标记 NOT VERIFIED，不能据此宣称全量通过。未发现本次动作造成数据丢失或未来成交在入场阶段泄露；“硬刷新回交易库”是当前真实入口行为，重新打开同一回合后状态可恢复。

本票未修改产品代码、测试代码或共享数据库；新增仅限 `.data/b-impl/forms/` 下的隔离服务副本、验收脚本、JSON 回读和截图证据。报告完成后已发送 Ctrl-C 关闭独占 39188 服务，并用 `lsof` 确认 39188 已停止；既有 39187 仍由 PID 16102 监听，未触碰。

P09 追加主审。独立复验发现回退后修订预算报英文内部字段。限定 UI 层解释预算依据比当前进度晚，并给出可执行恢复动作，保留时序阻断及草稿。不改变计划规则。

### 第四期主控复验

[逐行样本及原图](../DESIGN-COVERAGE.md) · [实施及剩余条件](../ACCEPTANCE.md#第四期最终复查)。整页仍待人测与实机验收。
