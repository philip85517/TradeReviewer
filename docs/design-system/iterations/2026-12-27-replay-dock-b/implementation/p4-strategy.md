# 第四期策略票 P11 / P12 / E10 独立浏览器验收

## 结论

本轮为**部分通过**：P11 的真实关联/取消关联/重新关联及刷新持久化、P12 的入场/风控条目部分停用及刷新持久化、E10 的双退出逐条选择与刷新读取均通过；策略版本升级、归档/不可用版本和加载失败恢复仍未验证，因此不能把 P11/P12/E10 标记为全量完成。

## 冻结条件与范围

- 版本：worktree `TradeReview`，HEAD `85a10fd69a`（工作树已有父任务实现改动；本轮未修改产品源码）。
- 服务：`bash .data/b-impl/p4/strategy/run`，`http://127.0.0.1:39202/trades`，浏览器实时会话 `functions.exec` 86975；隔离库 `TRADEREVIEW_DB_PATH=.data/b-impl/p4/strategy/sample.sqlite`。
- 数据：隔离库由 check.sqlite WAL-aware backup 生成，`backup.log` 记录 `quickCheck ok`。测试对象为真实 FB 回合：第 2 回合入场 `60 @ 173.11`，第 9 回合入场 `80 @ 158.9`，后续两次卖出 `40 @ 160`、`40 @ 159.4`。
- 页面：桌面 CSS 视口 1440×900，默认复盘布局；第 2 回合 `入场前判断`、第 9 回合 `事后复盘`；浏览器缩放 100%。
- 证据边界：真实鼠标等价 Playwright locator 操作、真实 DOM/AX 结果、真实保存后 reload；未用 mock state、直接 API 成功或合成事件替代 UI 写入。网络中唯一已观察外部补全失败为 `/api/instruments/resolve?market=US&symbol=FB` 502，行情及复盘存储 API 仍返回 200，未阻断原交易身份和本票验收。

## 验收记录

### P11 — 关联／不关联策略，版本选择

1. 第 2 回合打开 `写复盘`，初始显示 `B 隔离规则 · v1`、冻结说明 `已固定 B 隔离规则 v1`。
2. 下拉真实选择 `不关联策略`，等待 UI `已保存`；刷新、重新进入第 2 回合和入场前记录后仍显示未关联。
3. 再真实选择 `B 隔离规则 · v1`，等待保存；UI 显示 `v1`、`已固定 B 隔离规则 v1`，并展示入场前检查和风险前置检查。

结果：**PASS（关联、取消、再关联、reload）**。策略定义读库仍为 1 条，`current_version=1`；策略版本仅有 v1，因此**NOT VERIFIED（版本升级、旧版本切换、归档/不可用状态、加载失败保留绑定）**，不是用单版本数据冒充通过。

### P12 — 入场、风控前置规则

关联 v1 后真实读取到两个可操作勾选项：`信号成立`、`风险检查`。真实取消/保留为部分状态（信号成立 `true`、风险检查 `false`），等待保存，刷新并重新进入后两项仍为 `true/false`；随后将风险检查恢复为 `true` 并保存，避免残留测试态。

结果：**PASS（按绑定版本逐项显示、部分停用、reload 保留）**；**NOT VERIFIED（切换到第二规则版本）**，原因是隔离库没有第二版本且当前页面没有创建版本的入口，不能越权改数据库伪造该状态。

### E10 — 策略退出纪律评价

在第 9 回合事后复盘中真实打开退出评价区：页面列出 `退出 1 · 减仓 · 卖出 40 · 均价 160` 与 `退出 2 · 清仓 · 卖出 40 · 均价 159.4`，并显示 `已评价 2/2 次`。逐次切换退出下拉并读取真实单选状态：

- 退出 1：提前退出 `是`，执行符合度 `偏离`；
- 退出 2：提前退出 `否`，执行符合度 `按计划`。

退出 1、退出 2 的选择在退出评价下拉切换后都正确呈现，刷新并重新进入事后复盘后仍分别读取相同状态；读库 `recall_exit_evaluations` 对同一 FB episode 有两行，`captured_decision_id` 分别为 `futu:724990657057dcb3:2:52` 和 `futu:724990657057dcb3:2:52-split-3`，`recall_evaluation_associations` 两行均为 `linked`。

结果：**PASS（多次退出、逐条评价、刷新读取、实际盈亏不自动替代人工判断）**。第 9 回合显示 `原计划未记录`，因此不能在该回合声称策略冻结依据；冻结策略依据已在第 2 回合 P11/P12 证据中独立通过。

## 证据

目录：`.data/b-impl/p4/strategy/baseline/`

- `strategy-record-open.png`：第 2 回合初始已关联 v1、冻结依据与规则条目。
- `strategy-unlinked.png`、`strategy-unlinked-reload.png`：取消关联后保存、刷新读取仍未关联。
- `strategy-relinked.png`：重新关联 v1，显示冻结依据与规则条目。
- `strategy-partial.png`、`strategy-partial-reload.png`：信号成立开、风险检查关，刷新后仍保持部分停用。
- `strategy-restored.png`：恢复两个规则均启用。
- `exit-round9-before.png`：事后复盘展开两次退出及 `已评价 2/2 次`。
- `exit1-detail.png`、`exit2-detail.png`：分别切换两次退出，读取各自单选状态。
- `exit-round9-reload.png`：重新进入后退出 1/2 仍读取原评价。
- `strategy-*.json`：对应 body、AX、control rect、layout、network/errors；1440×900 下主图 `chart-stage` 高度 788，复盘默认 `200 根 · 6.43 px/根`，没有发现本票引起的 K 线变形或主图收缩。

## 审计覆盖与未决项

本票登记项 3（P11/P12/E10），三项均有真实输入和结果证据；结果通过 3/3（已执行项），但 P11/P12 内含的版本升级/异常版本子状态保持 `NOT VERIFIED`。本轮未覆盖触屏、窄屏断点、第二策略版本创建、归档/不可用加载失败与接口异常重试；这些不计入 PASS，也不删除原 `DESIGN-COVERAGE.md` 的缺口。

## 复核步骤

```bash
bash .data/b-impl/p4/strategy/run
TRADEREVIEW_DB_PATH=.data/b-impl/p4/strategy/sample.sqlite ./scripts/native-node.sh .data/b-impl/p4/strategy/live.mjs baseline 1440 900
```

浏览器中打开交易库任一 FB 回合，选择第 2 回合→入场前判断→写复盘验证 P11/P12；再选第 9 回合→事后复盘→写复盘，切换 `退出决策` 两个选项验证 E10。结束后应关闭端口 39202 进程；隔离库和证据暂保留供协调者复核。
