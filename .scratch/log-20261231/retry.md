# F2 后台计算重试诊断

## 范围

本轮只处理 `.scratch/log-20261231/DESIGN-COVERAGE.md` 的 F2：子进程失败、父进程结算失败、同一重试链恢复时，补充可关联但受控的诊断信息。不改数据库 schema、持久化结果格式、重试次数或 lease/head 的安全语义，也不写入真实数据库和线上日志。

## 设计决定

- `error` 继续使用既有有限类别；仅在诊断中增加 SQLite 数字错误码识别。
- 新增白名单 `reason`：`lease-expired`、`heartbeat-rejected`、`head-changed`、`release-not-validated`、`required-full-missing`、`older-release`、`database-busy`、`child-exit`、`child-signal`、`settle`、`error`。
- 新增白名单 `step`：初始化、读取、诊断、构建、full、复用、暂存、发布，以及 child exit/signal 和 settle。未知阶段降级为 `unknown`。
- 每次失败记录 `startedAt`、`failedAt`、受控 `elapsedMs`、本次尝试的 `wallMs`，以及本次开始前距离上一次失败的 `retryWaitMs`。时间只作为诊断数据，不能改变退避或重试策略。
- `home-build-entry.ts` 仅给异常附加不可枚举的阶段和耗时；原因只在 worker 侧分类。IPC 只发送白名单字段，不发送异常 message、stack、数据库路径、业务 ID 或对象内容。SQLite `ERR_SQLITE_ERROR` 的数字 `errcode=5/6` 只映射为受控 `reason=database-busy`，不改变既有 `errorCategory`。
- 失败仍按现有类别调用 `refresh.fail`，成功仍调用 `refresh.finish`；因此 persisted error semantics、发布 fence、lease 续约与重试链不变。lease/head 冲突可以在日志中区分，但不会绕过保护条件。

## 实现文件

- `scripts/home-build-entry.ts`：记录 build phase 和耗时。
- `scripts/home-worker.mjs`：限制 IPC/日志字段，补充失败阶段、原因、时间、wall time 和重试等待间隔；分别标识 child exit、signal 与 settle 失败，并统一父进程失败记录路径。
- `scripts/home-worker.test.mjs`：真实 fork 路径覆盖发布 head changed、SQLite busy、重试链，以及敏感原文不外泄。

## 验证

执行：

```text
npm run test:isolated -- --estimated-bytes 50000000 --max-bytes 500000000 --min-free-bytes 10000000000 -- ./scripts/native-node.sh --test scripts/home-worker.test.mjs
```

结果：`PASS`，isolated resource `aaf035b3-949f-4505-891e-3198bc30c516` 已安全清理（`cleanupSafe=true`, `retained=false`, `removed=true`）。覆盖项包括：

- 成功结果仍受 4 KiB IPC/日志预算限制，业务诊断细节不外泄；
- 发布 `head-changed` 映射为 `reason=head-changed, step=publish`，并包含 ISO 时间与耗时；
- SQLite `ERR_SQLITE_ERROR/errcode=5` 映射为既有 `error=error`、新增 `reason=database-busy`、`step=stage`，原始错误文本不外泄；
- 同一 `chainId`、变化的 `leaseId`、递增的 `attempt/retryCount` 保持不变。

## 集成补验

协调者补查真实子进程收到续约拒绝后被信号终止的路径。持久化仍使用 child-exit，日志用 heartbeat-rejected 区分。直接抛出 publication lease expired 时记录 lease-expired。结算故障单列为 settle。三项均使用隔离样本，未在部署库强制制造冲突。
