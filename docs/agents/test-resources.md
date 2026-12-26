# 隔离测试资源与磁盘预算

本规范来自用户 2026-11-29 的要求：测试不得反复留下全库副本占满磁盘。业务数据库约定继续以[数据库版本政策](../../conf/DATABASE-POLICY.md)为准。实现范围与实测证据见资源生命周期验收。

每次可能创建 SQLite 副本、构建副本或启动测试服务的任务，先声明预算和退出责任。持久测试版本 `.data/tradereview-test.sqlite`、`.data/debug-backups`、部署版本、原始凭证、源代码与验收报告不属于临时清理对象。活跃预览必须有独立生命周期负责人，不得当作测试结束后的垃圾删除。

## 每轮磁盘检查与回收

自 2026-12-23 起，协调者在项目根目录执行下表。并行子任务共享一轮，协调者负责收尾。这里的 GC 指本机磁盘临时资源回收。无需运行 Git 垃圾回收、数据库 VACUUM 或全局 Docker 清理。

空间盘点、手动清理、磁盘异常初扫后的排查及回收效果复核使用[工程内清理技能](../../.agents/skills/tradereview-cleanup/SKILL.md)。[工作树清理规程](project-cleanup.md)给出只读入口、候选归属、授权、无损处理和验收记录模板。以下轮次命令和阈值仍为统一入口，技能不扩大自动回收范围。

| 时机 | 命令 | 必需处理 |
| --- | --- | --- |
| 每轮开始，派发或大写入前 | `npm run disk:round -- begin` | 记录当前卷可用字节与基线，确认计划用量加空闲储备足够。低于 100 GB 自动扫描并预警。 |
| 迭代中意外空间不足 | `./scripts/native-node.sh scripts/disk-round.mjs scan` | 发现者立即暂停新增大写入，自动执行只读扫描并通知协调者。已有同次诊断可复用，无需等轮末、达到 50 GB 或等用户提醒。 |
| 每轮结束，包括失败和取消 | `npm run disk:round -- end` | 所有 Agent 退出自有临时任务后运行。单轮或累计占用增长 **严格超过 50 GB** 时，命令自动扫描、执行受限 GC 并复测。恰好 50 GB 只记录，低于 100 GB 仍会扫描。 |

### 计量和基线

- 使用工作树所在卷的实际可用字节（`statfs.bavail × bsize`），1 GB 为 1,000,000,000 字节。同卷其他进程也会影响结果。APFS 克隆、稀疏和压缩文件不能按逻辑大小相加推算释放量。
- 首次采样建立基线。单轮增长 `roundGrowth` 为轮首可用量减去轮末回收前可用量，缺轮首时采用上次读数。累计增长 `growth` 为基线减去当前可用量。可用量创出更高值时上调基线，日常轮次不清零。超过 50,000,000,000 字节才触发轮末 GC。实际删除受管资源、净释放为正且恢复到至少 100 GB 后，以复测值更新基线。空跑、失败或仍低于目标时保留原基线，继续跟踪。
- 同一仓库同卷的工作树共用 `$(git rev-parse --git-common-dir)/tradereview-disk-<dev>.json`，按工作树分别记轮首，独占锁串行更新。每棵工作树同时限一个协调者记账。遇锁冲突先等持有者完成再重试，异常中断须核实锁归属和基线，禁止强行覆盖。更换卷或缺少记录时注明首次采样，不能据此推算历史增量。
- 在本轮记录中保存时间、卷、基线、单轮和累计增长、GC 原因、候选及拒绝项、回收前后可用量。整轮同卷净增为 `end.after - begin.before`，轮末自动 GC 净增为 `end.released`（`end.after - end.before`）。轮中手动清理另外记录该步骤前后差值。负值照实记录。无记录或写入失败须补测并说明，不能宣称已释放。

### 异常和清理边界

1. `ENOSPC`、`EDQUOT`、`SQLITE_FULL`、磁盘已满、预计用量加储备不足等均触发诊断。`npm run test:isolated` 对识别到的空间失败附带诊断，保留失败状态。其他入口由执行 Agent 直接调用上表扫描命令。若 npm 或 Node 都无法启动，直接用 `df -k .` 和 `df -k <失败写入的最近现存父目录>`，另查 `df -i`。临时目录、容器卷或外置盘与工作树分卷时单独核查故障卷。
2. 扫描只读，查看可用量、受管候选和拒绝原因，目录统计有上限，截断项仅作线索。100 GB 是可用空间目标，低于目标只触发诊断，不能单独授权删除。GC 复用 `cleanupExpiredSessions` 的资格检查，仅对当前工作树同卷 `.data/isolated-tests` 下已到期、身份有效、所有者已退出且没有打开句柄的临时会话应用清理。权限、句柄或身份不明时保留并报告。停止预览、压缩或删除历史库均须另有明确授权。
3. 若 GC 不足、仍低于目标或发生异常，协调者用 `git worktree list --porcelain` 枚举现存同卷工作树，按需用 `du -sk` 只读定位主要增长目录和本轮临时输出。优先关闭并回收已确认归属本轮、可重建且无占用的临时资源。保护部署库、持久测试库、历史库及其 WAL/SHM、回退副本、未提交内容、验收证据、运行服务。不得按目录名、大小或访问时间批删，不得擅自清空缓存、历史工作树或用户文件。
4. 清理后复测故障卷，满足剩余预算加安全储备且确认操作可重试后再恢复。保留原失败与重试结果。仍不足时报告缺口和需另行确认的候选，暂停受影响的写入。轮次入口由 Agent 执行，未安装常驻系统监控。

## 已接入的入口

- `npm run test:isolated -- [options] -- command args...`：分配 `.data/isolated-tests/<UUID>`，运行自有子进程组；成功、失败、超时、SIGINT/SIGTERM 后停止进程、关闭日志、检查句柄，再删除自己的目录。
- `npm run test:runtime:isolation`：既有运行时隔离验收使用同一 session；复制阶段异步分块、检查预算和取消，最终关闭数据库及子进程后清理。
- `npm run test:resources`：只运行资源模块、分块复制、子进程退出、轮次回收与空间诊断的小型夹具，不复制业务全库。
- `npm run test:resources:cleanup`：只列出固定受管目录下的候选和拒绝原因。实际删除须显式 `npm run test:resources:cleanup -- --apply`，仅处理 manifest 有效、已到期、owner PID 不活跃、没有打开句柄的资源。未知目录不收养、不删除。

包装器给命令提供 `TRADEREVIEW_TEST_RESOURCE_ROOT`、`TRADEREVIEW_DB_PATH=<root>/test.sqlite`、`TRADEREVIEW_DB_ROLE=test`、`WRANGLER_LOG_PATH=<root>/logs/wrangler.log`。命令须使用这些地址，将构建、运行副本和其他临时日志也放入该 root，并自行关闭数据库连接；包装器不是限制任意文件写入的操作系统沙箱。命令若仍向固定路径写库，不能声称已被包装器回收。所有权由本次 session 的 manifest、owner PID 和目录身份共同约束；不能将其他任务目录传给删除工具。

可选参数均为整数：`--estimated-bytes`（默认 512 MiB）、`--max-bytes`（默认 2 GiB）、`--min-free-bytes`（默认 5 GiB）、`--timeout-ms`（默认不限时，最大 2147483647）、`--retain-failure`。例如，小测试可声明预计 64 MiB、上限 256 MiB，并设置 60 秒超时：

```sh
npm run test:isolated -- --estimated-bytes 67108864 --max-bytes 268435456 --timeout-ms 60000 -- ./scripts/native-node.sh path/to/owned-test.mjs
```

启动前要求可用空间不少于“预计用量 + 空闲储备”，不满足则拒绝分配；运行每秒检查空间和自有目录用量。现有运行时验收复制单文件最多按 1 MiB 分块，块间额外检查。日志上限约 8 MiB，默认结束即删除；失败摘要最多留末尾 4 KiB 输出。结构化结果保存在 `.scratch/test-resource-results/<UUID>.json`，单份小于 64 KiB；摘要仍应避免包含原始业务数据。

容量扫描允许已枚举的递归子项在检查中正常消失（仅忽略该子项的 `ENOENT`），避免 Chrome 清理临时目录时误停测试；受管根、manifest、权限与其他 I/O 错误仍严格拒绝，符号链接不展开，容量及空闲门槛不变。实际竞态的先失败后修复证据见扫描竞态验收，对应小夹具已纳入 `test:resources`。

默认失败也清理；显式 `--retain-failure` 才可保留失败资源，单次最多 128 MiB、期限 24 小时，超限清理。既有运行时验收通过 `TRADEREVIEW_RETAIN_FAILED_TEST=1` 显式保留。保留项到期后由满足阈值的轮末 GC 或显式受限 cleanup 命令回收；没有自动定时回收服务。摘要写入失败（包括磁盘已满）不能阻止清理已经确认关闭的自有资源；释放空间后重试摘要，仍失败则报告资源是否已删除。

## 模块接入与历史脚本

独立启动 detached 子进程的诊断入口，在spawn后立即用 `trackTestProcess`（`scripts/test-resource-process.mjs`）登记exit/close。完成的build应当在确认close及进程组ESRCH后立即退休；不要将其旧PGID保留到长时间预览结束才发信号。runtime关闭调用stop，只有close及ESRCH证明退出才允许删除；暂时EPERM会有界重试，持续EPERM/未知状态仍拒删。关闭期限参数必须为有限整数，默认TERM/KILL各2秒；事件循环拥塞会延迟实际完成，不能当硬实时保证。无PID的spawn失败需有error及close记录。无论退出检查或finish是否抛错，都写出有界结果并保留失败身份，不能跳过finally或强制cleanupSafe。

实际MI运行时曾自动回收失败，后经严格身份、进程和句柄复核才恢复删除；诊断及新CLI验收。这不证明全部历史入口已接线，也不把macOS的EPERM自动视为无进程。

不经包装器的工具可使用 `createTestSession({cwd, estimatedBytes, minFreeBytes, maxBytes, retainFailure})`。将所有临时资源放入 `session.root`，在复制/运行阶段调用 `session.checkBudget()`；在 finally 中停止并等待自有进程、关闭连接，再 `await session.finish({status:'PASS'或'FAIL', summary, cleanupSafe})`。资源未关闭时传 `cleanupSafe:false`，不得绕过拒删；同一 session 的 finish 支持重试。原错误和清理错误应分别报告，不能把失败改写为成功。

原有散落在 `.scratch` 的历史诊断脚本未自动接入。后续复用之前，必须迁入上述合同，或明确记录等效的预算、try/finally 与关闭/清理流程。默认以最小可核对样本确定正确性；性能失败先诊断单次完整操作。确需全量副本时，先证明小样本门槛通过，计算源库加 WAL、构建和日志的空间开销，显式声明预算，串行使用一份自有副本。已有只读完整库能满足诊断时，不再复制。

## 能力边界

SIGKILL、断电和系统崩溃无法执行 finally，后续通过受限 cleanup 回收。活跃 PID、未知身份、打开句柄或 lsof 检查失败均拒删。源符号链接按链接文本复制、不展开；工具仅用于可信项目源码。普通文件系统没有本工具保证的硬磁盘配额，周期监测无法阻止两次采样间的突发写入，单次异步 I/O 也不能硬中断。工具不保证防御外部并发替换文件的竞态，或故意脱离自有进程组的子进程；不得据此放宽所有权与句柄检查。该工具没有全局累计资源配额，也没有覆盖全部历史测试入口。
