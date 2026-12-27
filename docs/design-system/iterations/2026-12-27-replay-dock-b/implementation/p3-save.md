# P3 代表图与证据浏览器验收（save3）

日期：2026-12-27。按 `DESIGN-COVERAGE.md` 第三期追加、S05/S06/E08 规格，在专属 `39194` 服务与 `.data/b-impl/p3/save/sample.sqlite` 隔离库中，以真实 Chrome 1440×900、FB 首行样本验证。未修改产品代码、部署库或其他数据库；专属服务和测试浏览器已关闭。

## 证据索引

证据均在 `.data/b-impl/p3/save/run1/`，每个动作同时保留 PNG 与 JSON（DOM、控件、布局、API、错误）：

| 覆盖项 | 操作与结果 | 证据 | 状态 |
|---|---|---|---|
| S05 删除 | 已存 6 张中删除全局总结，计数变 5、全局行消失，显示“快照已删除/撤销” | `s05-deleted.png/json` | PASS |
| S05 撤销与读回 | 点击撤销恢复 6 张及全局行；等待保存完成后 reload、重新进入，仍为 6 张、全局行存在 | `s05-undo.png/json`, `s05-undo-settled.png/json`, `s05-reload-readback.png/json` | PASS |
| S06 自动推荐/手选 | “选择总结用图”显示三阶段；入场前、持仓过程有“自动推荐（仅已知阶段）”及可选已存快照，事后复盘明确缺少已存原图；手选入场前第1张、持仓全局第6张并保存 | `s06-more.png/json`, `s06-storyboard-expanded.png/json`, `s06-manual-selected.png/json`, `s06-manual-settled.png/json` | PASS（草稿） |
| S06 失效选择 | 删除当前手选的入场前代表快照后，界面明确显示“原选择已失效”“所选快照已删除或被替换，请重新选择”“缺少已留存原图”；随后撤销并等待保存恢复 | `s06-invalid-after-delete.png/json`, `s06-after-undo.png/json`, `s06-restored-settled.png/json` | PASS |
| E08 阶段/引用边界 | 写复盘可切换买入前、持仓、事后；事后复盘确认弹窗后进入完整历史，保留“原计划已留存，只读”“关联图上证据”“原计划已冻结；后续调整需另建修订”，并显示退出成交与人工评价字段 | `e08-review-open.png/json`, `e08-post-review.png/json`, `e08-post-review-entered.png/json`, `e08-post-review-settled.png/json` | PARTIAL |

## 结论与待验

- S05 的删除、撤销、恢复归属/引用以及 reload 读回已通过实际 API/UI 链路；删除代表图后 S06 能即时暴露失效引用，撤销后恢复。
- S06 已验证自动推荐入口、手工选择、草稿状态、无事后图时的缺图提示、删除后的失效选择提示；本轮未确认“正式版本”画板的独立导出/替换流程，也未完成复盘生成正式版本。
- E08 已验证阶段切换、事后历史揭示、原计划只读/冻结及“关联图上证据”字段存在。样本没有可编辑的证据条目/引用变更值，因此“新增证据引用、修订后回读、正式版本撤回”本轮 NOT VERIFIED，不应据此宣称完整通过。
- 所有保存动作最终显示“已保存”。运行中仅有受控的 `/api/instruments/resolve?market=US&symbol=FB` 502（外部行情被阻断），不影响本轮快照/复盘持久化断言。

复现：`bash .data/b-impl/p3/save/run`（专属 39194）后执行 `./scripts/native-node.sh .data/b-impl/p3/save/live.mjs run1`；本轮已停止服务。
