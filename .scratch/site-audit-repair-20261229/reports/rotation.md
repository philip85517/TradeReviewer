# 87-LOG · 日志接收、轮转与增长复核

状态：轮转未验证（仓库内没有可调用的轮转实现）；日志脱敏与接收链最小样本通过。此报告不改变 issue 验收状态，也不替代协调者的集成验收。

## 范围与证据

- 按第四批 `DESIGN-COVERAGE.md`、`issues/87-verification.md`、Wayfinder `issues/13-log.md` 和 `UX-REPAIR.md` L73 复核。没有改产品配置、部署配置或既有日志；只新增了授权目录下的探针 `.data/site-repair-private/log16/home-worker-log-probe.mjs`。
- 已用指定隔离预算运行：`npm run test:isolated -- --estimated-bytes 100000000 --max-bytes 350000000 --min-free-bytes 10000000000 -- /bin/bash -c './scripts/native-node.sh --test scripts/home-worker.test.mjs'`，结果 `PASS`，isolated resource `86a583db-252f-4218-9373-7b03a909b4c8` 已安全清理。
- 探针使用真实 `scripts/home-worker.mjs`、真实 `fork`/IPC、release-shaped 临时目录和合成构建模块；成功与失败各观察一次后立即终止，合计实际观察窗口 1,031 ms（成功 491 ms、失败 497 ms，启动/退出开销包含在内）。这不是整日观测，也不把合成启动速度当业务吞吐。

## 接收责任链

1. `scripts/home-worker.mjs:85-90` 的 `--child` 在 IPC 前调用固定字段摘要；只传 `schemaVersion/stage/chainId/leaseId/attempt/version`、白名单计数/耗时、诊断数组数量和静态错误类别。
2. `scripts/home-worker.mjs:121-128` 的父进程接收 `message`，成功写 `首页结果已发布:`，失败写 `首页后台计算失败:`；失败仍执行 `refresh.fail`，成功仍执行 `refresh.finish`。同一 retry chain 的 `chainId` 跨尝试保持，lease UUID 变化且 attempt/retryCount 递增。
3. `scripts/start-local.mjs:242,248-249` 以继承的 stdout/stderr 启动 web、home-worker 和 library-worker；`scripts/deploy-native-runtime.mjs:226-233` 由部署启动层以 append 模式打开 `logs/service-${port}.log` 并将服务 stdout/stderr 接到同一文件。因此部署服务层是接收日志的实际文件责任边界，home-worker 本身不打开服务日志文件。
4. 构建命令由 `deploy-native-runtime.mjs:204-216` 追加到 `logs/build-${release}.log`；`WRANGLER_LOG_PATH` 仅在 `makeEnvironment` 设置为 `logs/wrangler.log`（同文件 37-46），本轮未找到应用内写入/轮转调用。

## 脱敏与字节样本

探针合成 240 条含账户、标的、成交 ID、原因和未知 timing 的私有诊断，并合成带私有正文的失败异常；输出只记录安全指标，不保存或显示合成正文：

| 情形 | 前缀+JSON+换行 UTF-8 字节 | 私有正文是否出现 |
|---|---:|---|
| 大诊断成功 | 886 | 否 |
| 私有正文失败 | 202 | 否 |

上述数字来自真实父进程 stdout/stderr 行。现有 genuine-fork 测试还校验三条路径：成功保留 counts/timing/diagnostic count，失败只保留静态 `error`，重试保持 chainId 但更换 leaseId（attempt 1/2），每行严格小于 4,096 UTF-8 字节。实现中的预算包含中文前缀和换行（`home-worker.mjs:32-36`）；轮转不存在不能由该字节断言替代。

## 轮转结论

**NOT VERIFIED / 仓库内未实现。** 对部署和调试路径检索后，未找到 size/time threshold、rename/truncate、保留数量/天数、reopen 或并发锁。`deploy-native-runtime.mjs` 只 `ensureLogFile`、`openSync(..., "a")`、`appendFile`；没有在阈值前切换文件。`run-isolated-test.mjs` 的 8 MiB `command.log` 截断和隔离会话删除是测试资源预算，不是部署/调试日志轮转，不能作为轮转证据。外部 systemd/container/logrotate 策略不在仓库内，未宣称存在。

因此本轮没有“轮转成功/失败写入新文件”的真实函数可测样本，也没有伪造 rotation write、retention 或 24 小时清理结果。部署/启动层应明确拥有该边界：在写入前按字节阈值原子改名并 reopen 当前文件，规定保留文件数/时间、并发锁及失败时的可观测静态类别；debug 也应有独立的上限与清理责任，不复用生产数据库或日志。

## 24 小时增长估计（非观测）

可用历史 `research/release.md` 仅说明旧 `service-3022.log` 有 149 行、约 83 MB，其中 35 行旧发布行约 2.37 MB/行；该资料没有可用于推导 24 小时频率的完整观察区间，故不将其外推为当前增长率。当前 worker 调度计时器是 2 秒（`home-worker.mjs:130`），所以只能给出明确边界估计：若极端地每 2 秒都产生一条、没有构建耗时或退避，24 小时最多 43,200 条。

- 以探针成功行 886 B：`43,200 × 886 = 38,275,200 B`，约 38.28 MB（36.50 MiB）/24h。
- 以探针失败行 202 B：`43,200 × 202 = 8,726,400 B`，约 8.73 MB（8.32 MiB）/24h。
- 用实现硬上限 4,095 B/行作保守文件增长上界：`176,904,000 B`，约 176.90 MB（168.71 MiB）/24h。

这些是调度上界/单行样本乘积，不是整日实测；真实增长还受 claim、构建耗时、失败退避和外部服务日志影响。轮转阈值与保留周期应在确认部署责任方后，用实际服务日志频率另行测量。
