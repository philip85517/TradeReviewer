# 分析图表切片记录

## 范围与依据

- 触发：`issues/06-chart.md`，对应 `DESIGN-COVERAGE.md` 的 VIS-P0-1 L76。
- 基线：`.data/site-repair-private/pattern.png`；补充依据 `site-audit-wayfinder-20261229/research/surface.md`（总体赔率图过大、点图密集）与 `UX-REPAIR.md` 的有效样本/胜率口径。
- 仅修改 `app/components/insights/outcome-structure.tsx`、其配套样式、现有 `pattern-insights.test.tsx` 断言；未改数据库、依赖、服务或其他路径。

## 实现结果

- 逐回合收益点图保留全部绝对定位点与原有按钮热区，外层改为有限高度的内部滚动容器；点获得键盘焦点时使用 `scrollIntoView({ block: "nearest" })`，保证焦点点可见，鼠标/键盘打开回合路径保留。
- 赔率 SVG 限制为最多 640px、保留正方形比例和边距；网格、盈亏平衡线、聚合点使用 `vector-effect: non-scaling-stroke`，避免大图放大笔触，并保留可读替代表格与聚合点键盘/Enter/空格入口。
- 总胜率指标改名为“有效样本胜率（含持平）”，值继续使用报告的有效样本分母；非持平胜率单列不变。

## 目标控件登记（供协调者浏览器验收）

| 控件/路径 | 要核对的操作 |
|---|---|
| 总体收益点图 | 约 700 笔时内部滚动而非撑高整页；鼠标悬停、Tab/Shift+Tab、Enter/空格逐点可达，焦点点保持可见 |
| 收益率/净盈亏贡献切换 | 切换后标题与内容一致；返回和刷新保留既有路径/清理行为 |
| 胜率—赔率图 | 总体和分组图在桌面/390px 窄屏均有留边；端点/极值不裁切；线宽不随尺寸膨胀 |
| 赔率表格 | 图表数字一致，表格入口可发现、可读、键盘可达 |
| 收益结构分组/区间入口 | 展开、回合按钮、返回焦点与已有鼠标/键盘行为无回归 |

## 独立检查

命令：

```text
npm run test:unit -- app/components/insights/pattern-insights.test.tsx app/components/insights/market-breakdown.test.tsx app/components/insights/strip-lanes.test.ts --run
```

结果：3 个文件、32 个测试通过。未运行全仓测试、压测或真实浏览器/视觉验收。

## 验收边界

实现者未标记接受。协调者仍需在真实约 700 笔数据及总体/分组、极值、窄屏状态下复查滚动高度、逐点焦点、鼠标/键盘、返回刷新和图表与表格一致性，并记录 FAIL/NOT VERIFIED。

## 第三批 C-GROUP 口径标签

- 设计覆盖：第三批 `DESIGN-COVERAGE.md` 末行（06、VIS-P0-1、UX-REPAIR L32），分组图与表格的极值/单边无赔率状态。
- `market-breakdown.tsx` 与 `ipo-breakdown.tsx` 的指标名称已统一为“有效样本胜率（含持平）”；两处仍复用各自报告中的 `totalWinRate`，未改变有效样本分母、持平规则或图表计算。
- 总体收益结构原有“有效样本胜率（含持平）”作为口径对照；非持平胜率仍单列。既有测试继续覆盖无收益率时不绘制赔率图、可访问表格/点入口、赔率 9 的定位边界及极值相关路径。

本次仅修改上述两处产品文案并复用指定测试；真实三页视觉、单边极值与窄屏状态由协调者独立浏览器验收，当前保持 `NOT VERIFIED`。

定向隔离命令：

```text
npm run test:isolated -- --estimated-bytes 524288000 --max-bytes 524288000 -- \
  npm run test:unit -- app/components/insights/market-breakdown.test.tsx \
  app/components/insights/ipo-breakdown.test.tsx \
  app/components/insights/pattern-insights.test.tsx --run
status: PASS; exit: 0; cleanupSafe: true; resources removed: true
```
