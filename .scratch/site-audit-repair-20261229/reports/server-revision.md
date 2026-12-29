# 阶段总结服务端 revision 记录

## 范围

按 `issues/81-write-consistency.md`、第二批 `DESIGN-COVERAGE.md` 与 `ARCHITECTURE.md` A 节，仅修改阶段总结的服务端类型/校验、SQLite 设置存储、SQLite Store 转发、专用 HTTP route 及对应两个测试文件。没有改前端客户端、脚本、依赖、数据库 schema、原始数据或启动服务。

## 协议

- `ReviewSummaryNote.revision` 为可选字段；合法值由 `isReviewSummaryRevision` 检查为 `rev:` 加 UUID v4。
- `reviewSummaryBase(note)` 优先返回 revision，兼容无 revision 历史稿时返回原 `updatedAt`，无 note 返回空字符串。
- `x-summary-base` 接受 `rev:UUID`、旧稿的 `updatedAt` 原文或 `absent`。缺少 header 与 `absent` 仅能创建不存在的空键；已有记录必须精确匹配当前基准。
- 比较与写入在同一 `BEGIN IMMEDIATE` 事务内完成。成功写入忽略客户端的时间/版本指定，由服务端生成 `updatedAt` 和 `rev:${randomUUID()}`，并返回事务中真正写入的完整对象。
- 无 revision 的历史设置仍可读取；用其旧 `updatedAt` 作为基准首次写入后升级为 revision。升级后的记录不接受旧客户端时间基准。

## 针对性验证

```text
npm run test:unit -- app/api/storage/review-summaries/route.test.ts app/lib/storage/review-summary-storage.test.ts app/lib/reviews/review-summary.test.ts --run
```

结果：3 个测试文件、20 个测试全部通过；覆盖专用 route 的读取/返回值、revision 与旧时间基准 header、非法 revision、空键创建、历史稿升级、旧客户端覆盖新稿、同/更晚旧时间基准拒绝、合法 revision 基准不依赖客户端时钟，以及普通设置读取与历史迁移可读性。

`git diff --check` 通过。未运行构建、全仓检查、服务、浏览器或数据库部署版本操作。真实 HTTP/双标签页验收、完整发布校验与任务状态由协调者负责；本报告不标记 issue 81 accepted。
