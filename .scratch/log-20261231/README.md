# 87 运行验证

[任务与验收](DESIGN-COVERAGE.md)。当前 open。R1/R2 与 F2 由 gpt-5.6-luna high 分别处理。R3/F1/W1 和最终验收由协调者负责。独立测试会话各 500 MB，集成副本上限 3.5 GB，保留 10 GB，退出由各自 test:isolated 回收。部署保留回滚副本。磁盘 begin 可用 102046003200 B，累计 25684910080 B，未回收。
