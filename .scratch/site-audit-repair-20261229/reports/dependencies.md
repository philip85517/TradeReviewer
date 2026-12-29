# 依赖拆分记录

## 范围与依据

本次按 `issues/85-dependencies.md` 和 `ARCHITECTURE.md` D 节核对五组依赖。只处理三组低风险纯函数边界：复盘文档校验/克隆、首页发布序列化、首页计价日历/Decimal。没有改仓储、数据库、发布指针或计算口径；`builder.ts` 与 `contribution-allocation.ts` 的既有在制逻辑保持不动，仅调整 `builder.ts` 对共享哈希函数的 import。

## 五组静态边前后

| 分组 | 原边界 | 本次边界 | 结果与不变量 |
| --- | --- | --- | --- |
| 复盘文档 | `document → exit-evaluations/manual-evaluations/plans/retained-bundles/storyboard`；上述模块回引 `document` 的错误类或 clone | 共同叶模块 `validation-primitives` 提供 `RecallValidationError`、`cloneRecallValue`、`cloneRecallDocument`；原模块仍从 `document` re-export 错误类和文档 clone | 去掉回引；错误对象仍为同一导出类，旧文档校验、深克隆及省略 `undefined` 行为保留 |
| 首页发布 | `builder → full-projection → contribution-allocation → builder`，共享序列化逻辑在 `full-projection` | `full-projection → contribution-allocation → builder`；`full-projection` 和 `builder` 共同依赖 `full-serialization` | 去掉 `builder → full-projection` 的反向边；`fullCanonical` 的 key 排序、执行内容引用顺序和 SHA-256 发布哈希保持不变，发布标识/版本/金额逻辑未改 |
| 首页计价 | `period → fees → finance → split-valuation-safety → period` | `period → fees`，四个业务模块共同依赖 `valuation-primitives` 中的 `decimal`、`validDay`、`nextDay` | 去掉回到 `period` 的边；Decimal precision 仍为 48，费用窗口、分拆日、精度和缺值处理由原业务函数保留 |
| 复盘和查询 | `sqlite-store → workspace-query-service → server-repository → sqlite-store` | 保留原边界 | 这是读写/快照边界，不是本次纯函数切入点；未改仓储或持久化 |
| 首页读写 | `store → FullHomeStore` 发布；`full-store → HomeStore` 读取 | 保留原边界 | 涉及事务失败、当前指针和完整投影的编排，需独立发布校验；本次未改 |

扫描结果中未发现这三组的运行时动态 import；少量 `import('./types')` 仅为 TypeScript 类型查询，单列为非运行时边，不作为消除循环的依据。

## 修改文件

- 新增 `app/lib/recall/validation-primitives.ts`，并将复盘文档相关模块改为叶模块 import；`document.ts` 保留原错误类和 `cloneRecallDocument` 导出。
- 新增 `app/lib/home/full-serialization.ts`，`full-projection.ts` 保留 `fullCanonical`/`fullHash` 兼容导出，`builder.ts` 只改为直接引用叶模块。
- 新增 `app/lib/home/valuation-primitives.ts`，`period.ts` 保留三个原有兼容导出，费用、财务和分拆安全模块改为直接引用叶模块。

## 限定验证

命令：

```text
npm run test:unit -- app/lib/recall/document.test.ts app/lib/recall/exit-evaluations.test.ts app/lib/recall/manual-evaluations.test.ts app/lib/recall/plans.test.ts app/lib/recall/retained-bundles.test.ts app/lib/recall/storyboard.test.ts app/lib/home/builder.test.ts app/lib/home/builder-split.test.ts app/lib/home/contribution-allocation.test.ts app/lib/home/fees.test.ts app/lib/home/finance.test.ts app/lib/home/period.test.ts app/lib/home/split-valuation-safety.test.ts --run
```

结果：13 个测试文件、177 个测试全部通过。`git diff --check` 通过。未运行构建、服务、数据库写入或全仓检查；完整发布校验和真实环境复扫留给协调者。

## 验收边界

本报告只证明上述纯函数抽出及限定样本通过，不标记 issue 85 或任一发布/视觉验收为 accepted。协调者仍需核对共享工作树中的完整依赖图、发布包可达性和集成行为。
