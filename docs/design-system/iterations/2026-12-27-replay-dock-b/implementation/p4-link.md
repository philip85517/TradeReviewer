# P4 / 票21 / P08・E07・R01 真实浏览器与读库验收（link4）

## 冻结条件与范围

- **版本**：P4 冻结清单 `.data/b-impl/p4/start`（manifest 起始 hash `35a2c484...`，按本轮 coordinator 冻结版本执行）。
- **服务**：`bash .data/b-impl/p4/link/run`，`http://127.0.0.1:39203`；服务使用专属测试库 `.data/b-impl/p4/link/sample.sqlite`，来源为 WAL-aware 备份（见 `backup.log`）。
- **浏览器**：真实 Chrome / Playwright，1440×900、DPR 1、Asia/Shanghai；通过真实鼠标/键盘/`select` 控件进入交易库、选择回合与复盘阶段，没有调用产品 handler/API 代替 UI 验收。
- **样本**：富途 FB，2018-02-12 买入 60 股 @ 173.11（交易库筛选 `FB` 后点击真实“进入复盘 →”）。
- **已知边界**：外部 `GET /api/instruments/resolve?market=US&symbol=FB` 在本地隔离网络固定返回 502；本地行情、复盘、保存链路均返回 200，故不把外部名称解析 502 计入 P08/E07/R01。
- **排除**：未改产品代码、未写公共库；本轮仅写 `.data/b-impl/p4/link/` 证据和本报告。

## 证据索引

浏览器截图/事件/API 日志均在 `.data/b-impl/p4/link/p4/link/live2/`，每个 `.png` 有同名 `.json`。

- 初始/打开复盘：`p4-round2-initial.png`、`p4-round2-write-review.png`
- P08 计划详情及版本历史：`p08-plan-source-open.png`、`p08-plan-revisions.png`
- E07 事后复盘与版本/目标选择：`e07-post-review-confirmed.png`、`e07-change-plan-adjustment.png`、`e07-invalid-target-cleared.png`、`e07-restored-saved.png`、`e07-reopen-after-reload.png`
- R01 三阶段往返：`r01-pre-entry-return.png`、`r01-holding-return.png`、`r01-post-review-return.png`、`r01-post-review-cancel.png`、`r01-final-post-review.png`
- 失联重连：`reconnect-offline-reload.png`（真实 `ERR_CONNECTION_REFUSED`）、`reconnect-after-restart.png`、`reconnect-recovered-review.png`

## 分项结果

### P08 — 计划版本链、查看原版与修订、重新关联

**结果：PARTIAL（版本链/查看历史 PASS；显式重新关联 NOT VERIFIED）**

1. 点击“写复盘”→“计划修订与来源详情”→“查看原版与修订记录”，真实页面显示 3 条不可变历史：原计划、持仓调整、输入纠错；每条带时间、入场/止损/数量、修订理由、观察截至时间（见 `p08-plan-revisions`）。
2. 页面显示“计划版本链 / 决策 1 · 计划 1”和“原计划已冻结；后续调整需另建修订”，没有把更正值覆盖原计划。右栏恢复后仍能读取这 3 条历史。
3. 读库确认 round2 的 `recall_plan_versions` 为 initial → adjustment → correction 链，`parent_version_id` 正确连接；`recall_plan_associations` 中 formal/draft 均为 `linked`，没有串到其他 episode。完成本轮 UI 操作后的库值仍为该链，未改公共库。
4. **缺口**：当前真实页面未发现“重新关联/切换到另一已有 plan entity”的显式控件或确认反馈；只能看到当前关联为 `决策 1 · 计划 1`、以及“计划版本链”选择。故“重新关联”动作本轮不能以真实 UI 证据判 PASS，不能推断为已覆盖。建议下一轮在有明确关联入口/异常样本后补验：切换、确认、回读、重进及旧值不串链。

### E07 — 比较计划与目标，异常关联处理

**结果：PARTIAL（正常选择/持久化 PASS；异常说明提示 FAIL）**

1. 进入事后复盘确认后，展开“比较计划与目标”，真实控件为 `比较计划版本` 与 `比较目标`；计划选项实际显示“初始计划”“计划调整”“录入纠错”，目标显示“目标 1 · 160”（见 `e07-post-review-confirmed`）。
2. 从初始计划+目标 1 切换到“计划调整”时，旧目标自动清空（`target-1` → 空），符合“换版本清掉失效目标”，没有保留失效 target-id。`e07-change-plan-adjustment` / `e07-invalid-target-cleared` 事件日志记录了真实 `change`。
3. 恢复初始计划+目标 1，等待页面状态“已保存”，重新离开复盘并通过交易库重新进入；展开比较区域后仍读到同一 plan version 与 `target-1`（`e07-restored-saved`、`e07-reopen-after-reload`）。读库 `recall_exit_evaluations` draft 值为同一 `compared_plan_version_id` + `compared_target_id='target-1'`。
4. **缺口/发现**：切换版本导致目标清空后，页面只显示“未选择／未记录”“未选择”，没有“旧关联已失效/已清除，请重新选择”的可理解提示；本轮未观测到异常 toast/inline warning。因此“旧关联异常有提示”判 FAIL（功能清除是 PASS，解释性反馈是 FAIL）。这会让用户难以区分“用户主动未选”与“系统清掉失效关联”。

### R01 — 入场前、持仓过程、事后复盘阶段上下文恢复

**结果：PASS（阶段链、取消安全、重进恢复、失联后重连均通过）**

1. 从真实 round2 复盘先进入 `post-review`，切到 `pre-entry`：顶部显示“入场前判断”、回放点回到 `02-09 16:00 美东`、页面显示“目前未显示成交”，右栏记录切换为“正在写 · 入场前判断”（`r01-pre-entry-return`）。
2. 切到 `holding`：显示“持仓过程”、成交至 `02-12 11:36`、右栏切到“持仓记录”，计划/浮盈亏信息恢复（`r01-holding-return`）。
3. 切到 `post-review` 时先出现确认层“进入事后复盘？将显示这个回合的全部行情和成交”，真实点击“进入事后复盘”后才进入全历史，并显示退出评价/比较计划与目标（`r01-post-review-return`）。
4. 在 holding 状态再次触发事后复盘并点击“取消”，阶段保持 `holding`，没有误揭示后续（`r01-post-review-cancel`）。随后恢复 `post-review` 作为本轮收尾状态。
5. 读库确认 `recall_documents` revision 86、`working.phase='post-review'`、`hasSeenFuture=true`，`phaseContexts` 同时包含 `pre-entry`、`holding`、`post-review`，说明三阶段上下文在真实保存链中存在；计划比较值仍为初始 plan + target-1。
6. 受控失联：停止专属 39203 服务后用真实 `page.reload()`，浏览器显示 `ERR_CONNECTION_REFUSED`（`reconnect-offline-reload`）；恢复服务后再次 reload，交易库正常读取，再通过真实“进入复盘 →”进入，阶段恢复 `post-review`、行情 200 根与历史成交仍在（`reconnect-after-restart`、`reconnect-recovered-review`）。这证明“重进/重连后读库”路径可达；浏览器本身没有自动重试提示，恢复操作依赖用户 reload。

## 量化/视觉检查

- 页面 1440×900 下 chart bounding box 初始 `[44,68,1396,788]`，右侧复盘面板展开时 `[44,68,1076,788]`；高度不变，主图未发生纵向挤压或 K 线变形。
- round2 默认 200 根、约 6.43 px/根；进入事后复盘后仍 200 根。P08 版本历史在右侧展开，不覆盖主图数据区。
- 阶段切换后主图与回放位置随阶段上下文恢复，未出现阶段标签与成交/计划数据错配。
- 所有上述 UI 证据为真实浏览器截图；`shot` JSON 记录操作事件、API 返回（本地复盘读写 200）与 console/page errors。外部名称解析固定 502 已单列，不影响本地读库判断。

## 验收结论与交接

- **R01：PASS**；包括阶段上下文、取消安全、重新进入和一次真实服务失联/重连。
- **P08：PARTIAL**；版本链与原版/修订显示已验，显式重新关联入口和动作未发现，需下一轮补样本/补交互验收。
- **E07：PARTIAL**；正常计划+目标选择、失效目标自动清空、保存/重进持久化已验；缺少“旧关联已清除/请重新选择”的解释性异常提示，建议作为阻断性 UX 修复项记录。
- 收尾状态为 round2 `post-review`，专属库保留原始备份与本轮证据；服务由 coordinator 在轮次结束时统一关闭。
