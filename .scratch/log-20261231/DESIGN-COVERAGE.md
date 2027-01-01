# 87 日志轮转、重试与连续观测

用户 2026-12-31 要求优先修复自动轮转、排查后台计算重试原因，再补测完整的 24 小时窗口。依据 [UX-REPAIR 第 73 行](../site-audit-wayfinder-20261229/UX-REPAIR.md#L73)、[87](../site-audit-repair-20261229/issues/87-verification.md) 和 .data/deploy-20261230-d5ece3/ACCEPTANCE.md 末节。纯服务脚本与运行验收，无前端控件、图稿、浏览器操作。集成与验收负责人为协调者，基于实际部署 64c63c3517。

|ID|状态与路径|owner 与交付|独立验收与证据|状态|
|---|---|---|---|---|
|R1 轮转|持续写入、北京时间跨日、8 MiB、外部改名|sink，scripts/service-log.mjs|同一服务进程旧档封存、新档完整、分行与文件身份，sink.md|隔离及本机跨日通过|
|R2 安全|打开失败、路径冲突、重试恢复、退出|sink 与协调者，保留旧档，无授权删除|拒绝软链接与非常规路径，保留可用句柄，隔离故障与恢复，sink.md|隔离通过|
|R3 进程交接|原生启动器及 Web 与两个 Worker 的输出|协调者，start-local 与 deploy-native-runtime|真实发布启动路径、进程组与日志输出，ACCEPTANCE.md|隔离与本机交接通过|
|F1 重试|历史复核与隔离复现|协调者，重试链、租约、系统休眠时序|独立数据和反例，ACCEPTANCE.md|隔离通过|
|F2 诊断|子进程失败、父进程结算、同链恢复|retry，home-worker、home-build-entry 与定向测试|限定错误类别、阶段、时长、无异常原文，retry.md|隔离通过|
|W1 24h|上线后单一版本、持续采样与定时复核|协调者|文件身份、哈希、增量、连续性、休眠及换版反例，ACCEPTANCE.md|午夜轮转通过，连续 24h 未完成，用户取消|
