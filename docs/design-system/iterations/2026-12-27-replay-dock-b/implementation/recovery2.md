# F06/F07 真实孤立恢复复验（隔离副本）

## 环境

- 服务：`127.0.0.1:39190`，数据库：`.data/b-impl/recovery/check.sqlite`，独立副本，已关闭。
- 仍使用浏览器 `page.route('**/api/storage/recall*')` + `route.fetch()` / `route.fulfill()`，响应改动只存在于浏览器内存；没有修改部署库或其他服务。
- 为满足“先揭示全回合”，临时把回放文档 working 状态设为 `post-review`、成交游标置于最后一笔卖出，并保留第一决策的快照/阶段图文但清空其 executionIds，制造真实 orphan。

## F06/F07 结果

证据：

- [inject-f06-f07-revealed.json](../../../../../.data/b-impl/recovery/evidence/inject-f06-f07-revealed.json)
- [inject-f06-f07-dialog.json](../../../../../.data/b-impl/recovery/evidence/inject-f06-f07-dialog.json)
- [inject-f07-partial-reassign.json](../../../../../.data/b-impl/recovery/evidence/inject-f07-partial-reassign.json)
- [inject-f06-f07.png](../../../../../.data/b-impl/recovery/evidence/inject-f06-f07.png)

### F06：先揭示全回合再核对

页面进入“事后复盘已揭示完整历史”，事实行显示成交至 `2015-05-13 12:18`，随后打开“成交变更待核对”。弹窗从“请返回回放并揭示”切换为可处理态：

`请核对新增与移除的成交，处理失去关联的快照和草稿后再确认。`

这证明前置边界会随完整揭示解除，未揭示时不能提前核对。

### F07：孤立快照与阶段图文保留

弹窗实际列出 3 个孤立快照和 2 个阶段草稿：

- `快照 … 原决策已无成交`，提供 `选择新决策` 与 `删除快照`；
- `买入前判断草稿原决策已无成交 · 保留 6 个图文`；
- `持仓过程草稿原决策已无成交 · 保留 0 个图文`；
- `确认已处理行情变更` 初始 disabled。

这通过了“修复前不丢内容”和“未解决不可完成”的实际页面证据。

## 重关联、未解决与保存重试边界

已尝试选择第一个快照的新归属“决策 2”。选择后页面仍保留其余孤立快照/阶段草稿，确认按钮仍 disabled；页面同时出现 `保存中…`，说明归属选择会进入草稿保存链路，不能绕过剩余 orphan 直接确认。见 `inject-f07-partial-reassign.json`。

本轮未能安全完成“全部重关联 → 注入 503 → 点击重试 → 返回并刷新回读”：页面在自动保存中的短窗口触发了浏览器上下文关闭，未产生可把握的重试证据。因此该部分保持 `NOT VERIFIED`，不以 fixture 或静态 DOM 推断通过。原隔离服务已关闭，未留下持久化写入。

## 结论

| 范围 | 状态 | 证据 |
| --- | --- | --- |
| F06 完整揭示前阻断 / 完整揭示后进入核对 | PASS（响应注入的真实页面） | `inject-f06-f07-dialog.json` |
| F07 orphan 内容保留、逐项重关联入口、未解决禁用确认 | PASS（页面态） | `inject-f06-f07-revealed.json` |
| F07 全量重关联后的持久化、失败重试、返回刷新回读 | NOT VERIFIED | 自动保存窗口导致本轮中止 |
