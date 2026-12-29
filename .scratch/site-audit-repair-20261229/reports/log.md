# 01-log · 发布日志与进程消息

状态：实现完成，未验收；等待协调者复查实际发布路径。

## 覆盖与变更

- 设计覆盖：PERF-P0-2 L73，范围仅限 `scripts/home-worker.mjs` 与专用测试。
- 子进程在 `process.send` 前将完整构建结果压缩为固定摘要：UUID 形式的 retry chain、lease、发布 version、阶段、attempt/retryCount、计数、分类计数、固定阶段耗时和诊断总数。
- 诊断行中的账户、标的、成交 ID、指纹、金额、原始交易和完整错误正文不再进入 IPC 或发布日志；错误只发送脱敏类别。
- 只允许源码/构建中已登记的固定 timing key；诊断只保留每类数组的总数，不保留可变 status/reason 文本。
- 摘要及失败 envelope 按“前缀 + JSON + 换行”的完整 UTF-8 字节数限制为严格小于 4 KiB；超限时保留固定计数和 timing。
- `refresh.finish` / `refresh.fail` 的成功失败分支、owner 关联和重试调度保持原调用顺序；失败仍回写失败状态，但只使用错误类别。

## 最小样本矩阵

|样本|路径|结果|证据|
|---|---|---|---|
|长诊断成功结果|真实 `fork` 的首页 worker 子进程，隔离 release-shaped `dist/workers/home-worker.mjs`|通过；日志行 `<4096` 字节，counts/timing/diagnostic count 保留|`node --test scripts/home-worker.test.mjs`|
|失败构建|真实首页 worker 子进程抛出含私有正文的异常|通过；父进程仅收到/记录 `error` 类别，私有正文未出现在 stdout/stderr|同上|
|多字节摘要|成功样本包含中文发布日志前缀，按 UTF-8 字节检查|通过；字节预算使用 `Buffer.byteLength`|同上|
|结算分支|成功样本调用 fake `refresh.finish`；失败样本调用 fake `refresh.fail`|通过；父进程均完成并以 0 退出|同上|
|重试链|连续失败两次、每次新 lease UUID|通过；chainId 相同，leaseId 不同，attempt 为 1/2，retryCount 为 1/2|同上|

## 差异与未验项

- 未做压测、24 小时增量、轮转策略核对或外部服务检查；轮转按原任务单独核对。
- 未执行全仓测试、数据库操作或发布；协调者需独立复查部署件实际路径，并决定是否补做轮转与保留周期证据。
- 本报告不将实现者测试视为最终接受，不修改 issue 的验收状态。
