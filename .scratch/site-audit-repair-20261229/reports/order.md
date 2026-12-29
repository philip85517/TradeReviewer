# 交易库排序与指标切片记录

## 范围与依据

- 触发：`issues/02-order.md`，覆盖 `DESIGN-COVERAGE.md` 的 UX-P0-2 L72、VIS-P1-3 L62。
- 基线：`.data/site-audit-private/stocks.png`、`resort.png`、`y-stats-during.png`；书面依据 `site-audit-wayfinder-20261229/UX-REPAIR.md` 的“分清两种排序”和“主次顺序 and signs inconsistent”。
- 仅涉及交易库组件的排序、统计展示、趋势样式及针对性测试；未改账户/共享状态层、数据库、依赖或服务。

## 实现结果

- 股票列表的净盈亏排序按钮置于收益率之前，并为两个数值排序提供独立的升降态、明确的无障碍名称；收益率保留正负号，胜率改为无符号百分比，零与不可用仍分别显示 `0.00%` 与 `不可用`。
- 股票与回合排序继续共用原有 URL-backed sort，未引入第二层局部股票排序状态；逐笔成交日期排序仍是唯一独立队列，保留默认升序与 `fillOrder=desc` URL 契约。
- 开始复盘提示明确显示“复盘队列 · 最近成交在前/最早成交在前”等顺序口径。
- 逐笔成交日期按钮保留“成交日期 ↑/↓”原按钮名，同时通过 `title` 与隐藏描述表达当前方向及点击后的方向。
- 统计趋势保留零基线；刻度按显示值去重并保留零，减少极小/极端范围重叠；图例明确“已知净额”和“待确认数量（净额未知）”。

## 目标控件登记（供协调者浏览器验收）

| 控件/路径 | 要核对的操作 |
|---|---|
| 开始复盘提示 | 默认最近成交在前；切换升降后文案、起始回合和队列顺序一致 |
| 股票表头“最近成交” | 升/降切换，翻页后保持，返回/刷新后核对默认或 URL 状态；不引入局部状态 |
| 股票表头“净盈亏”“收益率” | 分别排序；负数、零、未知的顺序与文案；两者不互相覆盖 |
| 逐笔成交日期表头 | 当前/点击后方向读屏提示；改序回到第 1 页、清除展开明细、保留日期条件；键盘焦点、返回、刷新 |
| 复盘队列表头 | 股票/回合 URL 排序保持全局同步；逐笔改序不改变复盘队列顺序 |
| 统计指标卡 | 胜率无 `+`/`-`，零和不可用状态；净盈亏/收益率符号仍正确 |
| 趋势图 | 零虚线、已知/待确认图例、未知断线；极小/极端值刻度不重叠；1440×900 与 390×844 |
| 股票分页 | 初始页、一次翻页、回退后焦点与数据范围 |

## 独立检查

命令：

```text
npm run test:unit -- app/components/library/library-performance-summary.test.tsx app/components/library/statistics-panel.test.tsx app/components/library/library-stock-rounds.test.tsx app/components/library/review-queue.coverage.test.tsx --run
```

结果：4 个文件、55 个测试通过。新增/调整了胜率符号断言与趋势图例断言；未运行全仓测试、压测或真实浏览器验收。

补充定向检查：

```text
npm run test:unit -- app/components/library/live-fill-table.test.tsx --run
npm run test:unit -- app/components/library/trade-library.test.tsx --run -t "starts the first episode in the selected sorted queue order|restores the complete browse snapshot|does not steal focus when returning from detail"
```

结果：逐笔表 11 个测试通过；交易库相关路径 2 个测试通过（其余 67 个按筛选跳过）。`live-fill-table.test.tsx` 新增当前/下一排序方向可访问提示断言。另一次合并文件定向运行中，交易库既有“同名账户”用例因工作区外部账户展示改动失败，逐笔表此前因测试补丁未标记 async 的解析失败已修复；该既有失败不归因于本切片。

## 验收边界

实现者未标记接受。真实路径、鼠标/键盘/触摸证据、返回与刷新、URL 状态持久性、独立视觉对比及最终 FAIL/NOT VERIFIED 记录由协调者完成。
