# R1/R2 service log sink

## 已实现

- `scripts/service-log.mjs` 导出 `createServiceLog(path, { now, maxBytes })`，由单一服务 owner 同步写入并提供 `write()`、`check()`、`close()`。
- 当前文件默认以 `0600` 创建；初始路径和重连目标必须是单链接普通文件，父目录必须是普通目录。软链接、目录、特殊文件、硬链接目标均 fail closed。
- 每次 `check()`/写入前按北京时间日期检查；非空文件跨日即封存。已达上限时在检查时封存。写入前检查大小，超过 `maxBytes` 时先封存再写入。
- 封存文件与活动文件同目录，命名为 `service-3022.YYYY-MM-DD.<UUID>.log`（保留活动文件的原扩展名），不删除历史证据。通过独占 `link` + 原子 `rename` 避免覆盖冲突和活动路径空窗。
- 通过活动 fd 的 inode 与路径 `lstat` 对照识别外部改名/替换。新路径可安全打开时切换；路径无效或重连受阻时继续使用旧的有效 fd，并在后续 tick 重试，不向非法路径写入。

## 聚焦验收

命令：

```text
npm run test:isolated -- --estimated-bytes 50000000 --max-bytes 500000000 --min-free-bytes 10000000000 -- ./scripts/native-node.sh --test scripts/service-log.test.mjs
```

结果：PASS（隔离资源已清理）。覆盖跨北京时间日期、启动时 mtime、写前尺寸、外部改名重连、软链接阻塞后的旧 fd 保持与恢复、权限及软链接/硬链接/目录拒绝。

## 边界与集成限制

- 本切片不接管 `start-local` 的 stdout/stderr pipe、定时器或关闭流程；协调者负责将单一 sink 接入真实启动路径。
- 本切片没有修改实际部署日志、数据库、发布配置或进程；尚未证明真实服务的 24 小时连续观测。
- sink 为同步 API，要求调用方保持单 owner；并发外部替换仍按 fail-closed 处理，旧 fd 的持续写入由调用方在恢复前负责生命周期管理。
