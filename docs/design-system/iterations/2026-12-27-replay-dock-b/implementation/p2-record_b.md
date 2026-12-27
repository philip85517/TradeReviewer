# P2 F07/F08 隔离复验

## 控制变量

- 源库 `.data/b-impl/preview.sqlite` 以 Python `sqlite3` `mode=ro` WAL backup 到 `.data/b-impl/p2/record_b/check.sqlite`，`integrity_check=ok`。
- 服务固定 `127.0.0.1:39190`，显式使用该副本；`NODE_OPTIONS` 保持外网阻断，运行环境设置 `VITE_HMR=0`。服务已关闭。
- 页面使用真实交易库/复盘入口；只通过 `page.route('**/api/storage/recall*')` 的内存 response 构造“全回合已揭示 + 第一决策孤立”状态，没有修改产品代码或部署库。

## F07 证据

- [f07-selectors-initial.json](../../../../../.data/b-impl/p2/record_b/evidence/f07-selectors-initial.json)：实际弹层选择器和文本快照。初始存在 4 个未归属项（3 个快照、1 个买入前判断草稿），焦点落在“关闭行情变更处理”。
- [f07-reassociate-sequence.json](../../../../../.data/b-impl/p2/record_b/evidence/f07-reassociate-sequence.json)：修正后的真实 UI 循环每轮重新查询 `dialog.locator('select').first()`，按可用 option 的 `value` 选择，并使用正确的 `selectOption({ value }, { timeout: 2500 })`。未吞掉异常；每次等待保存完成后确认计数减少：`4 → 3 → 2 → 1 → 0`。4 次保存等待分别为 3635ms、1916ms、1974ms、1832ms，最终确认可用，未处理项为 0。
- [f07-f08-retry.png](../../../../../.data/b-impl/p2/record_b/evidence/f07-f08-retry.png)：真实页面截图。

页面实际出现：`买入前判断草稿原决策已无成交 · 保留 6 个图文`、`选择新决策`、`选择草稿新归属`、`全局总结 / 决策 2 / 决策 3`。前三个快照和最后一个草稿均重新归属到 `futu:f018b8710b8fc34c:1:18`（决策 2）；未解决项清零后才允许确认。路由仅对首次 GET 注入孤立状态，后续 GET 未重复覆盖实际保存结果。

## F08 失败、重试与焦点边界

- [f07-save-retry.json](../../../../../.data/b-impl/p2/record_b/evidence/f07-save-retry.json)：全部重关联后确认按钮已启用；仅对下一次 PUT 注入一次 503，真实页面显示 `复盘草稿保存失败 · 服务暂不可用（503）` 和 `重试`，同时保留 `阶段图文已保留到决策 2，原图文内容与观察边界保持不变。`，没有假报成功。
- [f08-focus-retry.json](../../../../../.data/b-impl/p2/record_b/evidence/f08-focus-retry.json)：失败后重试按钮可见，但活动元素为 `BODY`，未自动聚焦到重试按钮。这是当前 F08 的真实缺陷/未达标点，不能记为完整 PASS。
- [f08-retry-refresh.json](../../../../../.data/b-impl/p2/record_b/evidence/f08-retry-refresh.json)：点击“重试”后真实保存成功，错误提示消失，页面显示 `草稿 · 待重新确认 · 已保存` 与 `全局总结 · 已留存 1 份快照 · 已保存`；刷新后再次进入 FB 复盘页仍显示已保存且无失败提示。
- [f08-persisted-readback.json](../../../../../.data/b-impl/p2/record_b/evidence/f08-persisted-readback.json)：独立重新进入真实复盘入口的回读证据；`failureStillVisible=false`、`saved=true`，保存状态和全局总结快照均存在。

## 结论

| 验收项 | 状态 |
| --- | --- |
| 全回合揭示后进入 F07 处理弹层 | PASS |
| 快照/阶段图文保留、逐项重关联入口 | PASS |
| 部分未解决时确认保持禁用 | PASS（由 4→3→2→1→0 过程覆盖） |
| 逐项重关联不跳项、每次保存完成且确认数减少 | PASS |
| 全部重关联后 503、失败提示、重试入口和内容保留 | PASS |
| 多弹层初始焦点落在关闭按钮 | PASS |
| 保存失败后焦点自动落到“重试” | FAIL：活动元素为 BODY |
| 点击重试后返回/刷新并回读持久化结果 | PASS：重试成功，刷新/重新进入复盘后仍显示已保存，无失败提示 |
| HMR 屏蔽 | NOT VERIFIED：已设置 `VITE_HMR=0`，但服务日志仍出现 Vite HMR/page reload，需由协调者处理运行器层配置 |

本轮使用真实页面、隔离副本和外网阻断；没有修改产品或部署库。服务 39190 已关闭。证据时间点为本轮运行（约 02:31–02:33）；之前的失败证据仍保留，本报告只追加本轮更强证据。
