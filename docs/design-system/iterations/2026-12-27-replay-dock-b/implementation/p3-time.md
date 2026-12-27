# P3-time：C08 / R04 时间定位真实浏览器取证

## 冻结条件

- 触发：复盘页 B 第三期 C08「成交符号与定位」、R04「下一笔/上一笔决策」逐项验收。
- 服务：专属 `127.0.0.1:39195`，启动命令为 `bash .data/b-impl/p3/time/run`；隔离样本库 `.data/b-impl/p3/time/sample.sqlite`。
- 浏览器：Chrome + Playwright 原生鼠标/键盘，`1440×900`，浏览器时区 `Asia/Shanghai`；页面显示交易市场时区 `America/New_York`。
- 证据脚本：`.data/b-impl/p3/time/evidence.mjs`、`.data/b-impl/p3/time/record.mjs`；浏览器原生事件日志记录 `isTrusted=true`，未调用 DOM handler、合成事件或 API 代替交互。
- 输入性质：FB 是隔离样本库中的受控导入交易/行情样本，不是线上真实账户；页面 API 只读/保存复盘草稿请求，未改产品源代码。

## 操作与读回

| 项目 | 实际动作与读回 | 证据 | 结果 |
|---|---|---|---|
| C08 日期/市场截止 | 选第 9 回合，回到「入场前判断」；页面显示 `回放至 04-09 16:00 美东`，图上日期 `2018-04-09`，OHLC 为开 157.82/高 160.53/低 156.04/收 157.93。 | [r9-before.png](../../../../../.data/b-impl/p3/time/evidence/r9-before.png)、[r9-before.json](../../../../../.data/b-impl/p3/time/evidence/r9-before.json) | PASS（日期与市场回放截止一致） |
| C08 首笔/交易截止 | 打开交易列表，鼠标点击「前进到第一笔」；页面读回 `成交至 04-10 09:51`、`买入 80 股 × 158.9`、`本周期尚未收盘`，成交明细读回 `2018-04-10 09:51:12`。 | [r9-first-fill.png](../../../../../.data/b-impl/p3/time/evidence/r9-first-fill.png)、[r9-first-fill.json](../../../../../.data/b-impl/p3/time/evidence/r9-first-fill.json) | PASS（交易截止与市场截止分开显示；未把未收盘周期当完整行情） |
| C08 实际图面/不错误吸附 | 首笔动作后的图面仍显示 `2018-04-09` 及对应 OHLC，页内明确显示交易时间 `04-10 09:51`，未观察到交易被吸附到 04-09 的成交符号或相邻日期。 | 同上；事件日志含 `[click, 前进到第一笔, true]` | PASS（在本样本已实际观察到的边界） |
| R04 同决策多笔 | 第 9 回合数据可见该回合包含 `2018-04-10 09:51:12` 买入及后续 10:05/12:15 卖出；本轮在第一笔状态停留并保留成交明细。后续同决策第二笔定位脚本因页面重载状态已持久化而未完成。 | [r9-list-open.png](../../../../../.data/b-impl/p3/time/evidence/r9-list-open.png)、[r9-first-fill.json](../../../../../.data/b-impl/p3/time/evidence/r9-first-fill.json) | NOT VERIFIED（未声称通过） |
| R04 下一笔/上一笔 | 页面在第 9 回合入场前状态可见 `下一笔决策`；本轮没有形成 J/K 或按钮前后状态的完整截图链，未代签。 | [r9-before.png](../../../../../.data/b-impl/p3/time/evidence/r9-before.png) | NOT VERIFIED |
| R04 首/末决策 | 第 17 回合基线显示 `已到最后一笔决策`；第 9 回合显示 `决策 1` 和 `下一笔决策`，但未完成首末逐一点击及回读。 | [r17-baseline.png](../../../../../.data/b-impl/p3/time/run1/initial.png)、[r9-before.png](../../../../../.data/b-impl/p3/time/evidence/r9-before.png) | NOT VERIFIED（仅保留页面观察） |
| C08 节假日/缺柱 | 本轮未完成节假日日期与明确缺柱样本的独立定位证据；没有用相邻柱推断通过。 | — | NOT VERIFIED |

## API/事件/视觉保留

- `r9-before.json`、`r9-list-open.json`、`r9-first-fill.json` 保留页面 body、控件几何、AX 快照、API 状态和事件；页面关键 API 返回 200，事件中的真实 click 均为 `isTrusted=true`。
- `r9-list-open.png` 记录交易列表展开后 `目前未显示成交 / 前进到第一笔 / 已显示 0 笔`；`r9-first-fill.png` 记录实际点击后 `成交至 04-10 09:51`、`买入 80 股 × 158.9`、`2018-04-10 09:51:12`。
- 已发现启动脚本 `run1` 的 stdin 读取进程未自行结束，未把它作为验收证据；报告只引用已落盘且可读的 `evidence` 文件。专属服务已停。

## 结论

C08 在“日期/市场回放截止、交易截止、未收盘周期、首笔真实定位且未观察到错误吸附”范围有独立真实浏览器 PASS。C08 的节假日/缺柱分支仍 NOT VERIFIED。R04 的同决策多笔、J/K、上一/下一笔以及首末边界仍 NOT VERIFIED；本报告不代签全量 92 项。
