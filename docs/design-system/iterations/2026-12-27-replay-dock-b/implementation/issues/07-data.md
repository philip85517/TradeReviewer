# P0–5 版本、保存、恢复、导出
State: open
Status: implemented-awaiting-main-review
Assignee: main
集成负责人 main
Blocked by: 无

## Scope / What to build

数据模型、保存、完成、捕获、导出与异常处理。限定复盘 B，禁止改其他任务文件、使用真实库、远推或派生子代理。共用组件保留其他调用路径。

## Refs

[版本及逐行要求](../DESIGN-COVERAGE.md) · [设计](../../README.md) · [状态](../../STATE.md) · [门槛](../../ACCEPTANCE.md)。原图相对正式设计 reference/。逐项 S01 S02 S03 S04 S05 S06 S07 S08 S09 X01 X02 X03 X04 X05 F01 F02 F03 F04 F05 F06 F07 F08。按矩阵逐行读取图和对应源码。沿用原流程，授权差异仅设计中明确的产品适配。

## 验收标准与反例

- [ ] 实现最小范围后走真入口，按矩阵检查动作、预期及失败边界。不得跳转或提前揭示。
- [ ] 比对同状态图与尺寸，写入经隔离库重进重载，先小样本后扩大。无写入说明理由。
- [ ] 留功能、数据、视觉三组证据及未验项，main 独立验收，visual 复核。未覆盖不标通过。

## 验收证据

已接入并分项检查，未覆盖的子场景继续开放，详见[本版取证](../DESIGN-COVERAGE.md)。整页证据由 main 汇总至 [最终验收](../ACCEPTANCE.md)。

## X01–X05 导出专项验收（2026-12-26）

执行范围：只使用隔离副本 `.data/b-impl/exports/check.sqlite`（由 `./scripts/native-node.sh` 的 `node:sqlite backup` 从 `.data/b-impl/check.sqlite` 只读复制，`PRAGMA quick_check=ok`），独立服务 `http://127.0.0.1:39189`，单一 Playwright 浏览器，1440×900。未改产品代码、未导入/更新真实交易资料；仅新增 `.data/b-impl/exports/` 脚本/证据并追加本报告。

| ID | 结果 | 实际检查与证据 | 未验证/边界 |
| --- | --- | --- | --- |
| X01 | PASS | 从“复盘工具 → 导出”打开风险确认；记录并点击“取消”后没有“导出复盘”对话框、URL 与回放位置不变；再次打开并“继续导出”进入正式导出对话框，确认范围/风险文案。`exports/x01-05/evidence/X01-risk-confirmation.json`、`X01-open.json`、`X01-open-cancel.json` | 未做专门的浏览器刷新后“已看后续”持久化断言；首次脚本因未处理风险确认的错误已保留在 `evidence/initial/`，修正后重跑通过。 |
| X02 | PASS | 当前草稿与“上次完成版本”均可见并可切换；快照导出范围/缺失提示随源版本显示。`evidence/X02-draft.json`、`X02-completed.json`、`X02-source-versions.json` | 该 fixture 有已完成版，未完成/无完成版的禁用态未单独构造。 |
| X03 | PASS | “查看快照明细”展开了快照 ID、行情截止、成交截止等字段；6 个快照真实拖拽排序，首项内容发生变化，保存请求返回 200。`evidence/X03-preview-details-sort.json` | 未在本轮重新加载页面后确认排序在数据库读回后的顺序；隔离库已有真实排序写入。 |
| X04 | PASS | 实际下载 ZIP 并解包：7 项（1 份 UTF-8 复盘 Markdown + 6 张 PNG），Markdown 可读且含 FB/复盘/决策内容，图片集合与 ZIP 清单一致；目录按钮在该环境启用。`evidence/X04-directory-capability.json`、`artifacts/artifact-compare.json`、`artifacts/zip-unpacked/` | 未点击系统目录选择器，因此“目录取消/部分成功”未验证（原生 picker 边界）；不把 ZIP 下载开始视为目录通过。`unzip -Z1` 对 UTF-8 Markdown 名称显示问号，使用 bsdtar 解包并按实际 UTF-8 文件读取，已记录在 artifact-compare。 |
| X05 | PASS | 实际下载并解包 PPTX：66 项、7 页、4 个 media、7 个 slide relationship，含 `[Content_Types].xml`；页 XML 含 Meta/FB/复盘/决策/总结等文本。`evidence/X05-pptx.json`、`artifacts/artifact-compare.json`、`artifacts/pptx-unpacked/` | 本 fixture 只有一个总结表版本，故总结表版本选择器不存在；未注入下载失败以验证重试错误态。 |

### 证据索引与环境噪声

- 自动验收脚本：`.data/b-impl/exports/x01-05.mjs`；ZIP/PPTX 内容对照脚本：`.data/b-impl/exports/artifact-compare.mjs`；汇总：`.data/b-impl/exports/x01-05/results.json`。
- 归档文件：`.data/b-impl/exports/x01-05/artifacts/` 下的 ZIP、PPTX、两个解包目录及 `artifact-compare.json`。
- 浏览器日志中有一次 `GET /api/instruments/resolve?market=US&symbol=FB` 的 502（网络禁用导致，非导出产物路径）；导出 API 与保存排序请求均成功。
- 本专项未执行产品构建、未操作其他服务/数据库。独立 39189 服务已在报告前结束。

### S01 重新打开
main，版本 87b8bac。服务回包至回执第一次 393 ms，第三次独立采样 420.5 ms，第二次仍有上一条提示，负数样本无效。见 fresh/receipt1.json、fresh/move.cpuprofile。目标 300 ms。限定 Worker 对私有副本以原规范和标准浏览器 SHA-256 预计算，比较完整内容后复用，不更改数据格式或持久层逻辑。旧提示在下一次开始时清除。回归既有校验、真实截图和失败路径。

### S01 第二期复验
main 已按[第二期保存证据](../ACCEPTANCE.md)复测 8 次、拒绝失真和旧修订、重试并刷新。样本通过。完整数据票包含其他未验边界，保持打开。

### 第四期主控复验

[逐行样本及原图](../DESIGN-COVERAGE.md) · [实施及剩余条件](../ACCEPTANCE.md#第四期最终复查)。整页仍待人测与实机验收。

### 第五期主控复验

[导出与恢复](../ACCEPTANCE.md#第五期导出复验)已核浏览器目录、独立持久层、ZIP 与两版 PPTX。X04 系统目录授权仍待验证。
