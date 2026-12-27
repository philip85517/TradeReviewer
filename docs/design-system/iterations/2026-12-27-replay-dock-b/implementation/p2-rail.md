# 第二阶段边界复验 · rail（N07 / S02 / S04）

## 测试边界

- 时间：2026-12-26 18:36（本轮结果文件生成时间）；浏览器单实例，Playwright 实际点击/选择，1440×900。
- 服务：独立 `http://127.0.0.1:39189`，使用 `.data/b-impl/p2/rail/check.sqlite`，该库由 `.data/b-impl/preview.sqlite` 通过 SQLite backup 只读复制生成；未触碰主库、部署库或外网。
- 控制变量：同一标的 FB、同一复盘页；N07 对旧回合 `GET /api/storage/recall` 人为延迟 900 ms；S04 对一次 `PUT /api/storage/recall` 返回 503。该夹具只模拟时序/服务故障，不替代真实授权或人员理解率。
- 证据目录：[p2/rail evidence](../../../../../.data/b-impl/p2/rail/evidence)，逐项同时保留 JSON 状态和 PNG 截图；汇总见 [results.json](../../../../../.data/b-impl/p2/rail/results.json)。

## 逐项结果

| ID | 结果 | 实际动作与前后状态 | 证据 / 问题 |
|---|---|---|---|
| N07 | PASS | 在同标的交易回合中实际选择“第 16 次”后立即选择“第 17 次”；延迟旧回包返回后，顶栏 `交易回合` 与左侧 `切换所属回合` 均仍为第 17 次，标题和回合值一致。 | [N07 JSON](../../../../../.data/b-impl/p2/rail/evidence/N07-round-switch-stale-response.json)，[N07 PNG](../../../../../.data/b-impl/p2/rail/evidence/N07-round-switch-stale-response.png)。日志另见旧回包 404；本项验证的是迟到回包不覆盖新选择。未覆盖跨标的切换、刷新后再读。 |
| S02 | PASS（部分边界未核） | 实际点击“保存快照”：计数 `2 → 3`，随后打开“已存 3”，弹层内实际存在 3 张图片；同页实际检查 `15m`，按钮 disabled，原因是“原生 1 小时行情无法生成 15 分钟数据”。 | [S02 JSON](../../../../../.data/b-impl/p2/rail/evidence/S02-capture-positive-and-missing-boundary.json)，[S02 PNG](../../../../../.data/b-impl/p2/rail/evidence/S02-capture-positive-and-missing-boundary.png)。`cropWarningDialog:false`：本次真实数据未触发“截图文字可能被裁切”确认，因此“裁切警告→取消不新增→修正后再留存”仍 **NOT VERIFIED**；也未做刷新后重读元数据。 |
| S04 | FAIL | 实际进入“已存”→“查看第 1 张快照并编辑”，确认编辑态有“更新此快照/返回工作图”。对一次 `PUT /api/storage/recall` 注入 503 后，编辑态丢失，页面显示“复盘草稿保存失败 · 服务暂不可用（503）”，且底部显示“保存失败/请先重试保存”。 | [S04 failure JSON](../../../../../.data/b-impl/p2/rail/evidence/S04-edit-update-failure-recovery-error.json)，[S04 failure PNG](../../../../../.data/b-impl/p2/rail/evidence/S04-edit-update-failure-recovery-error.png)。这是当前明确缺陷：更新失败没有保留编辑上下文，故不能判定恢复成功；主控优化保存回包后需复验。 |
| S04-return | PASS | 从快照编辑实际点击“返回工作图”，快照数保持 `3 → 3`，编辑态关闭，工作图的“保存快照”重新可见；未误增快照。 | [return JSON](../../../../../.data/b-impl/p2/rail/evidence/S04-return-work-image.json)，[return PNG](../../../../../.data/b-impl/p2/rail/evidence/S04-return-work-image.png)。 |

## 未核与后续

- S02 的裁切确认/取消/修正后重留存、刷新后图片与元数据再读未核；本次缺行情周期的禁用原因已核。
- S04 的更新成功回包、失败后保留编辑并点击重试成功、原周期与回放进度恢复未核（失败路径已阻断后续成功重试）；需主控修复保存错误与编辑态耦合后重跑。
- N07 的跨标的、跨市场同码、刷新后再读未核；本次只核同标的多回合的旧回包覆盖边界。
- 本轮没有做独立视觉盲评，也没有把 DOM 存在性当作视觉或功能通过依据。
