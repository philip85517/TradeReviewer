# F01–F08 / S06–S09 失败路径验收

日期：2026-12-26。仅使用隔离副本 `.data/b-impl/exports/check.sqlite` 与独立服务 `http://127.0.0.1:39189`，未改产品代码、未触碰主 39187 服务或真实交易资料。脚本：`.data/b-impl/exports/failure.mjs`；证据目录：`.data/b-impl/exports/failure10/evidence/`（前置冲突证据亦保留在 `failure8/`、`failure9/`）。所有 503/409 均由 Playwright 网络拦截注入，未改后端。

| ID | 结果 | 实测证据 | 边界/未核 |
| --- | --- | --- | --- |
| F01 | PASS | 读取 `/api/storage/recall?episodeId=…` 注入 503；原回合显示“模拟读取失败（503）/重试读取复盘草稿”，点击原入口重试后恢复同一 `/trades` 回合。`failure10/evidence/F01-load-failure-retry.json` | 空数据 404/快速切换旧值未另造 fixture。 |
| F02 | PASS | 编辑真实阶段笔记，草稿 PUT 注入 503；顶部显示“复盘草稿保存失败”，点击“重试保存复盘草稿”后错误消失。`failure10/evidence/F02-draft-save-retry.json` | 未做离开页面后再刷新读回的独立持久化断言。 |
| F03 | PASS | 下一次草稿 PUT 注入 409；显示“版本冲突 · 当前编辑已保留”，点击“重新载入”打开确认，取消后本地 textarea 内容仍保留。`failure10/evidence/F03-conflict-reload-cancel.json` | 未做双窗口真实并发；使用等价的服务端 409 回包。 |
| F04 | NOT VERIFIED | 冲突状态下未静默清除本地编辑的证据已保留。 | 原生 `beforeunload` 对话框未在自动化浏览器中实际触发，不能据此判定离开保护通过。 |
| F05 | NOT VERIFIED | — | 未构造交易摘要与成交事实数量不符/过期事实 fixture。 |
| F06 | NOT VERIFIED | — | 未构造导入变更的部分解决与隐藏未来数量 fixture。 |
| F07 | NOT VERIFIED | — | 未构造无归属快照/阶段图文并执行修复失败重试。 |
| F08 | PASS（边界态） | 冲突确认弹层的取消不会清除冲突；关闭面板不会被当作解决，阻断状态仍可定位。`failure8/evidence/F08-notice-close-boundary.json` | 未单独验证读屏焦点与底图快捷键隔离；键盘层面仅覆盖确认取消路径。 |
| S06 | PASS（阻断态） | 打开“更多 → 选择总结用图”，入口仍可见；冲突阻断时未伪装为完成。`failure10/evidence/S06-summary-image-failure-boundary.json` | 未构造未完成/旧版/缺图/失效手选的多版本代表图数据。 |
| S07 | PASS（阻断态） | 完成预览显示“完成本次复盘”及版本冲突阻断原因，未提前生成完成版本。`failure10/evidence/S07-completion-preview-blocked.json` | 未解除阻断后再逐项定位缺项并完成。 |
| S08 | NOT VERIFIED | 曾注入完成 PUT 503，但冲突解除后的当前 fixture 未能稳定取得可用“完成本次复盘”按钮；不得将中间“核对中/保存中”状态当作完成失败验收。`failure10/evidence/S08-completion-save-failure-error.json` | 需要独立的可完成、无冲突 fixture，再注入 finalize PUT 503，核对保留本地内容、失败文案及重试/核对入口。 |
| S09 | PASS（冲突边界） | 409 后不显示无条件的盲目“重试保存复盘草稿”，而是提供重新载入确认；取消保留编辑。`failure8/evidence/S09-retry-boundary.json` | 未分别注入“服务端已完成/未完成”的迟到回包并核对原版本重发。 |

环境噪声：`/api/instruments/resolve?market=US&symbol=FB` 的 502 来自禁网，不影响本次保存失败注入；所有注入请求与页面反馈均写入对应 JSON。F05–F07、S08 仍为未核，不能进入最终通过统计。
