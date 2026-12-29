# 07-identity · 账户显示名修复报告

## 触发与范围

依据 `.scratch/site-audit-repair-20261229/issues/07-identity.md`、`DESIGN-COVERAGE.md` 的 UX-P0-3 行及 `UX-REPAIR.md` L69，核对首页账户选择器、已选值、持仓/详情标题与共享交易目录的账户显示。未改数据库、持久化键、请求参数或账户身份；未启停服务。

## 实现结果

- 将纯 `stableAccountDisplayLabels` 提取到 `app/lib/reviews/account-display-labels.ts`，`review-queue.ts` 保留原导出，交易库 live directory 继续在完整发布目录上生成标签。
- 同名账户保留用户显式别名，仅在完整目录中追加稳定的短脱敏代号；代号由账户 ID 的简单散列生成，仅作为稳定显示标记，不提供隐私保障；不展示原 ID 片段，也不依赖数组顺序或筛选子集。
- 首页 `full-homepage.tsx` 改用同一纯函数，并同时给选择器、已选值、持仓和详情使用同一显示映射；稳定 `id` 仍作为 React key 和请求值。
- 移除 `app/lib/home/builder.ts` 中按原账户 ID 末六位拼接的预处理，避免发布结果在首页标签函数之前泄露 ID。live directory 已确认调用共享标签函数，未再改动。

## 最小验证矩阵

| 情形 | 结果 | 证据 |
|---|---|---|
| 同名三项 | 每项都有不同脱敏代号 | `review-queue.test.ts` |
| 新增第四项 | 原三项代号不变，新项可区分 | `review-queue.test.ts` |
| 改别名 | 显式别名优先，其他账户代号不变 | `review-queue.test.ts` |
| 筛窄 | 从完整映射取子集，不在子集内重新编号 | `review-queue.test.ts` |
| 重排 | 同一 ID 的标签不变 | `review-queue.test.ts` |
| 身份键 | 映射键仍是原始账户 ID，未按显示名合并 | `review-queue.test.ts` |
| 发布路径 | builder 单测通过，重复标签不再拼接原 ID | `builder.test.ts` |

执行：

```text
npx vitest run app/lib/reviews/review-queue.test.ts
  1 file, 23 tests passed
npx vitest run app/components/home/full-cutover.test.tsx
  1 file, 43 tests passed
npx vitest run app/lib/home/builder.test.ts app/lib/reviews/review-queue.test.ts
  2 files, 54 tests passed
```

测试输出中的 jsdom `Window's scrollTo() method` 是既有测试环境提示，不影响通过结果。

## 未验项与交接

本工作者未启动服务，未执行真实浏览器的 1440×900/390×844 视觉、鼠标/键盘/触摸、筛选返回刷新验收；这些由协调者按 UX-P0-3 独立复查。报告不将 issue 标记为 accepted。

## 第三批 ID-H1/H2 · 选择器紧凑显示（追加）

本轮仅改 `header-controls.tsx`、其针对性用例与 `full-mock.css`。选择器和下拉菜单现在将完整代号/尾号拆成独立的不可收缩后缀（例如 `富途 K7UEA5E`、`招商证券 · 1849`），长前缀才允许省略；账户 `id`、React key、请求值和排序均未改变。完整标签保留在 `aria-label`、`title` 与 `data-account-full-label`，未再用伪元素承载提示，避免提示内容参与页面尺寸。

新增用例覆盖重复名、显式别名、数字尾号、菜单筛窄及重排后的稳定显示。真实 390/1440 渲染、键鼠/触摸和最终视觉由协调者独立验收；本报告不标记 accepted。

协调者集成修订，以上 worker 的 title 版本未接受。保留原有键盘聚焦立即显示、悬停延迟显示的全称提示、ARIA 和 data-account-full-label，去掉原生 title 双提示。v12 在窄屏聚焦时提示盖住下一项，v13 移至右侧，限制宽度并允许换行。详见[第三批](../THIRD-ACCEPTANCE.md)。
