# P4 21b · P08 / E07 / R01 真实浏览器复核

日期：2026-12-27；服务：`127.0.0.1:39203`；浏览器脚本：`.data/b-impl/p4/link/live.mjs p4/link/live21b`。

## 素材与隔离边界

- 基础库：`.data/b-impl/p4/link/sample.sqlite`，用 `VACUUM INTO` 生成专用副本 `.data/b-impl/p4/link/sample-21b-clean.sqlite`；未写原库。
- 夹具脚本：`.data/b-impl/p4/link/prepare-21b.ts`。调用 `reconcileRecallDocument`，保留 episode ID 与真实 FB 成交库不变，把两个原 owner 的 execution 边界替换为同一账单内真实成交 `futu:02b8933f36385ff6:3:32`，形成可回放的 needs-confirmation 样本；脚本输出 revision 86→87、removed `3:16/3:18`、plan/evaluation 均 `needs-confirmation`。
- 参考：`.scratch/b-impl/DESIGN-COVERAGE.md` 第四期 21b、`app/lib/recall/plans.test.ts:212`、`app/lib/recall/exit-evaluations.test.ts:91`、`app/components/recall/recall-plan-revisions.tsx:69`。

## 实际浏览器路径

1. 交易库搜索 `FB` → 2018-02-12 买入 60 → 进入复盘；选择第 2 回合（episode 保持原 ID）。首屏显示 `草稿 · 待重新确认`、`成交变更待核对`。
2. `写复盘` → `完整实际结果、计划与修订`。截图 [21b-both-pending.png](../../../../../.data/b-impl/p4/link/p4/link/live21b/21b-both-pending.png) 显示：
   - 计划：`待重新关联 · 计划 1`、控件 `重新关联现有决策`；
   - 退出评价：`评价 1 待重新关联`、控件 `重新关联退出评价 1`；
   - 计划编辑 `调整持仓计划` 为 disabled，点击被 Playwright 拒绝（disabled），因此未关联计划不可修订成立。
3. 退出评价选择唯一实际退出（2018-02-12 清仓卖出 60 @ 173.21），截图 [21b-exit-relinked.png](../../../../../.data/b-impl/p4/link/p4/link/live21b/21b-exit-relinked.png)：待重新关联提示消失，覆盖率 0/1→1/1。
4. 计划选择 `决策 1`，截图 [21b-both-relinked.png](../../../../../.data/b-impl/p4/link/p4/link/live21b/21b-both-relinked.png)：`决策 1 · 计划 1`，计划待重新关联提示消失。
5. 实际写库核验：`sample-21b-clean.sqlite` 中两个关联均为 `status=linked`，plan decision=`futu:...:3:16`，exit decision=`futu:...:3:18`；文档暂为 `in-progress`。
6. 返回交易库再进入同一回合，截图 [21b-reentry-persisted.png](../../../../../.data/b-impl/p4/link/p4/link/live21b/21b-reentry-persisted.png)：页面重新出现 `草稿 · 待重新确认` 与 `成交变更待核对`。数据库再次核验显示 `reconciliation.stale=true`，且 `addedExecutionIds` 包含 `3:32/3:16/3:18`，`removedExecutionIds` 包含同三项。说明显式重关联已持久化，但重进时恢复链仍把旧成交集合变化提升为待确认；不能把本轮标为完整 PASS。

## 结论

| ID | 结果 | 证据与边界 |
|---|---|---|
| P08 | **PASS（控件与禁修订）/ PARTIAL（重进）** | 两个待重关联控件均可达、选择后可保存；未关联计划编辑按钮 disabled。重进后整体仍显示待确认，见 `21b-reentry-persisted`，需修复/确认 stale reconciliation 后再验收。 |
| E07 | **PASS（异常提示、两个重关联）** | 页面明确显示 `成交变更待核对`、`评价 1 待重新关联`、`计划待重新关联`；退出评价与计划均可绑定现有对象并保存。 |
| R01 | **PARTIAL / NOT ACCEPTED** | 恢复了真实缺失成交边界并可继续编辑；但文案只显示 `成交变更待核对`，没有解释“哪个原成交/对象不存在、当前阶段为何保留、下一步如何完成恢复”。重进时 stale reconciliation 再次出现，恢复解释和闭环未达标。 |

本轮没有修改产品代码或其他目录；仅新增专属夹具脚本、专用副本与截图/JSON。关闭服务前保留上述证据。
