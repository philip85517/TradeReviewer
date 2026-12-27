# F05–F07 恢复路径复验记录

## 范围与隔离

- 仅复验 F05（交易摘要与事实不符）、F06（导入变更核对）、F07（无归属快照和阶段图文）。
- 源数据库：`.data/replay-ux6/check.sqlite`，以 Python `sqlite3` 的 `mode=ro` + `Connection.backup()` 复制到 `.data/b-impl/recovery/check.sqlite`。
- 复制结果：`PRAGMA integrity_check = ok`，107 张表；未改源库。独立服务使用 127.0.0.1:39190，已在本记录完成后关闭；未触碰其他端口服务。
- 证据目录：`.data/b-impl/recovery/evidence/`。产品源码、workspace、document.ts、存储链路均未修改。

## 真实产品路径（已复验）

以真实 FB 回合进入交易库 → 展开回合 → `进入复盘 →`，在 1440×900 浏览器中读取 B 方案入口。

证据：

- [real-ui-f05-f07-clean.json](../../../../../.data/b-impl/recovery/evidence/real-ui-f05-f07-clean.json)
- [real-ui-recovery-entrypoints.json](../../../../../.data/b-impl/recovery/evidence/real-ui-recovery-entrypoints.json)

实际看到：`交易摘要已就绪`、入场前/持仓过程/事后复盘、回放至时间、未显示成交、实际 K 线根数、交易列表、写复盘，以及“更多操作”中的 `查看完整历史`、`选择总结用图`、`完成本次复盘…`、`全部记录与快照`。

结论：干净真实回合的读取与入口通过；它没有 `reconciliation.stale`，也没有无归属快照，因此不会自动出现 F06/F07 处理弹窗。不能把干净态当作 F05–F07 缺陷验收。

## API response 注入后的真实页面复验

按要求使用 `page.route('**/api/storage/recall*', ...)`，先 `route.fetch()` 获取真实响应，再 `route.fulfill()` 返回仅在内存中修改的 JSON；没有写入 SQLite。

新增证据：

- [inject-f05-menu.json](../../../../../.data/b-impl/recovery/evidence/inject-f05-menu.json)
- [inject-f06-f07.json](../../../../../.data/b-impl/recovery/evidence/inject-f06-f07.json)
- [inject-f06-f07-dialog.json](../../../../../.data/b-impl/recovery/evidence/inject-f06-f07-dialog.json)
- [inject-f06-f07-revealed.json](../../../../../.data/b-impl/recovery/evidence/inject-f06-f07-revealed.json)
- [inject-f06-f07.png](../../../../../.data/b-impl/recovery/evidence/inject-f06-f07.png)

真实页面结果：

- F05：将真实 `recall-evidence` 响应的 `status=ready`、`executionCount=2` 改为 `executionCount=1`。页面显示“交易摘要与当前成交不一致，请重新读取”；打开“更多”后完成动作显示“请在状态行打开「成交变更待核对」，处理后再完成”，没有把数量差异当作已核对。PASS（响应注入边界）。
- F06：将真实 recall 文档内存改为 `reconciliation.stale=true`。页面显示“成交变更待核对”；点击后在未揭示全部成交时明确阻断：“请返回回放并揭示本回合全部成交后核对变更。核对前无法完成复盘。” PASS（未提前公开未来数量，部分解决不可完成）。
- F07：同一响应把第一决策的 `executionIds` 临时置空，并保留其快照和阶段图文。页面状态行出现“原决策已无成交，图文仍保留，请在「成交变更待核对」中重新关联”，证明内容没有静默丢弃；由于当前回放未达到“全部成交已揭示”前置条件，重关联表单本次未进入。PARTIAL / NOT VERIFIED（保留提示通过，实际重关联保存未验）。

## 缺陷 fixture（明确不等同真实产品验收）

[defect-fixtures.json](../../../../../.data/b-impl/recovery/evidence/defect-fixtures.json) 仅记录可复现的缺陷输入边界：

- F05：摘要状态为 ready，但摘要成交数与当前回合成交数不一致。应显示“交易摘要与当前成交不一致，请重新读取”和“重新读取交易事实”，不得用普通重试掩盖数量差异。
- F06：`document.reconciliation.stale=true` 且存在新增成交，但回放尚未揭示全部成交。应先提示“成交变更待核对”，要求揭示全部成交后处理；揭示前不得泄露未来数量，也不得完成复盘。
- F07：快照和阶段图文仍在，但其 `decisionId` 指向已移除决策。应列出重新关联、保留图文/观察边界，重关联前确认按钮保持禁用；不得静默删除内容。

这些 fixture 是验收输入定义，不是通过浏览器注入后的 PASS 证据；仅下方真实响应注入覆盖的行为可单独判断。

## 问题与根因判断

1. 当前真实回合只能证明“正常读取和恢复入口存在”，不能证明事实数量不符时的阻断、导入变更隐藏未来信息、以及 orphan 内容重关联后的保留语义。
2. F06/F07 的 UI 分支由 `document.reconciliation.stale` 与 orphan decision 驱动；缺陷数据不进入这些分支时，肉眼只能看到正常的更多菜单。
3. F05 的事实差异由摘要 evidence count 与当前 executions 的比较驱动；摘要 ready 并不等于事实已核对，必须用数量不一致 fixture 单独复验。

## 验收状态

| 条目 | 真实产品路径 | 缺陷 fixture | 结论 |
| --- | --- | --- | --- |
| F05 | 正常摘要可见 | response 注入后真实页面阻断与重读文案通过 | PASS（注入边界） |
| F06 | 正常回放/完成入口可见 | response 注入后真实页面待核对与未揭示阻断通过 | PASS（注入边界） |
| F07 | 正常快照列表可见 | response 注入后真实页面保留 orphan 提示；重关联表单/保存未进入 | PARTIAL / NOT VERIFIED |

### 关闭状态

39190 独立服务已关闭。注入脚本只改浏览器内存响应，未启动持久化写入、未修改真实数据库记录、未运行全量测试。
