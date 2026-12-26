# TradeReview 全站六维度架构与前端界面交互深度评审报告（`3625` 工作树基线）

- **评审日期**：2026-12-22
- **被审工作树路径**：`.`
- **Git 基线状态**：`HEAD` @ `618410242`（等于 `origin/master`，已合入 `codex/review-master-20261218` @ `c90913c1c` 的 PR #47；当前本地分支 `codex/post-pr47-steady-state-20261221` 含已验收的 `v39`–`v40` 未提交演进；本次审计严格只读，未改动任何源码或 Git 状态）
- **代码规模实测**：前端生产 `.tsx` **35,735 行**、CSS **19,650 行**；后端与领域库 `.ts` **97,077 行**、API 路由 **39 个**、SQLite 迁移 **v1–v40**。
- **关联 `8.5+` 提升总索引**：[`INDEX.md`](INDEX.md)
- **关联本地可执行 Ticket 目录**：[`.scratch/all-dimensions-85-elevation-20261222/README.md`](../../../.scratch/all-dimensions-85-elevation-20261222/README.md)

---

## 一、总览评分与 `8.5+` 提升路径映射

| 评估维度 | 当前得分 | 目标得分 | 核心短板（阻碍上探 `8.5+` 的客观瓶颈） | 对应提升 Ticket |
|---|---:|---:|---|---|
| **1. 交互体验（UX）** | **7.6 / 10** | **8.8 / 10** | `AppShell` 主导航使用 `<button disabled={!hydrated}>` 阻断多标签页打开与路由预取；`<1040px` 跨页导航分裂为两套外壳；模拟库锁死 `pageSize = 6` 与实盘库筛选心智割裂。 | [`02`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/02-semantic-link-navigation-narrow-shell-and-library-density.md) |
| **2. 视觉设计（Visual）** | **7.0 / 10** | **8.8 / 10** | 全仓仅 6 处接入 `--market-up/down`，多处统计/图例仍硬编码 `#53d7a0/#ff8592` 且日历默认色反置；客户端异步拉设置致首屏红绿闪烁（FOUC）；残留裸 `sans-serif`、55 处裸 `z-index` 与零收益 `@import "tailwindcss"`。 | [`01`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/01-unified-market-color-semantics-and-token-closure.md) + [`03`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/03-library-lazy-chart-preview-zero-fouc-layout-and-effect-slimming.md) |
| **3. 功能布局（IA）** | **7.4 / 10** | **8.8 / 10** | `/trades?view=...` 单一路由承载 5 套异构模块，打开“设置/数据”仍初始化重型交易库；`replay-chart.tsx`（2,381 行）与 `trade-library.tsx`（2,204 行）形成新单体；生产组件目录混居 Mock/原型（~5,000 行）。 | [`06`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/06-orthogonal-routes-monolith-splitting-and-prototype-isolation.md) |
| **4. 前端性能（FE Perf）** | **7.2 / 10** | **8.8 / 10** | `TradeLibrary` 顶层静态导入 `ReplayChart` 致 `/trades` 首包仍重达 609 KB；根 `layout.tsx` `await headers()` 迫使全站动态 SSR；`trade-library` / `replay-chart` 共 23 个同步 `useLayoutEffect` 测量且洞察散点列表无界渲染。 | [`03`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/03-library-lazy-chart-preview-zero-fouc-layout-and-effect-slimming.md) |
| **5. 后端代码架构（BE Arch）** | **7.7 / 10** | **8.9 / 10** | 仍有 9/39 路由未接入 `app/lib/http`、双 FX 接口边界未统一、`library-preview` 契约命名遗留；派生投影规则变更强耦合进 `SQLITE_MIGRATIONS`（膨胀至 40 版）；5,000+ 行单次迁移模块常驻 Web 运行时。 | [`05`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/05-api-http-closure-projection-rule-decoupling-and-migration-cli.md) |
| **6. 后端与数据性能（BE Perf）** | **7.3 / 10** | **8.9 / 10** | `getLiveDirectory` 跳过 `verifiedDirectory` 缓存且水位绑定全局 `pragma_data_version`；实盘成交筛选翻页在单列大 NDJSON 上循环 `JSON.parse` 全量历史；现金冷启动重算全表加载并解析重型 `evidence_json`。 | [`04`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/04-directory-cache-watermark-relational-fills-and-thin-cash-query.md) |
| **综合均分** | **7.4 / 10** | **8.8+ / 10** | 核心业务正确性与基础解耦已就位，执行上述 6 项收敛即可全维度跨越 `8.5` 门槛。 | `01`–`06`（两波次并行） |

---

## 二、分维度客观证据、行业对标与前 3 项改造建议

### 1. 交互体验（UX）— 当前 `7.6 / 10` → 目标 `8.8 / 10`
- **优点**：
  - [`recall-workspace.tsx`](../../../app/components/recall/recall-workspace.tsx) + [`use-recall-shortcuts.ts`](../../../app/components/recall/use-recall-shortcuts.ts) 实现了防剧透三阶段双游标、`hasSeenFuture` 溯源、对称快捷键（`Space / ← / → / J / K / T / ⌘Z / ⇧⌘Z`）与 `?` 速查浮层；[`use-recall-split.ts`](../../../app/components/recall/use-recall-split.ts) 与 [`use-recall-confirmation.tsx`](../../../app/components/recall/use-recall-confirmation.tsx) 消除了裸 ID 输入与 `window.confirm`（对标 **Edgewonk / TradeZella**，交互专业度领先）。
  - 全局 [`toast-provider.tsx`](../../../app/components/ui/toast-provider.tsx) 做到 0 CLS 非阻塞反馈，跨页返回可精确恢复持仓表横向 `holdingsScrollLeft` 与触发焦点（[`full-homepage.tsx:25-53`](../../../app/components/home/full-homepage.tsx#L25-L53)）。
- **缺点**：
  1. **主导航违反 Web 超链接语义**：[`app-shell.tsx:105-146`](../../../app/components/shell/app-shell.tsx#L105-L146) 使用 `<button type="button" disabled={!hydrated}>` 渲染一级路由，阻断了交易员高频使用的 `⌘/Ctrl+点击` 多标签页对照、Next.js 路由预取、右键复制地址以及水合前原生跳转。
  2. **窄视口（`<1040px`）导航范式分裂**：`AppShell` 在 `<1040px` 时隐藏共享侧栏，`/home` 与模拟库回退为常驻 72px 宽的旧 [`LinkedRoomRail`](../../../app/components/room-navigation.tsx#L28-L50) 硬跳转，而 `/trades` 变为抽屉侧栏（[`workspace-navigation.tsx:21`](../../../app/components/workspace/workspace-navigation.tsx#L21)），半屏盯盘切页时导航突变。
  3. **实盘与模拟列表密度不对称**：模拟库硬编码锁死 `pageSize = 6`（实盘库支持 100 行分页与筛选抽屉），桌面大屏仅显示 6 行浪费纵向空间且迫使频繁翻页。
- **Top 3 推荐**：① `AppShell` 导航改为语义化 `<Link>`（仅在有未保存草稿时拦截普通左键）；② 由 `AppShell` 统一接管 `<1040px` 紧凑导航并下线 `LinkedRoomRail`；③ 模拟库开放 `10 / 20 / 50` 分页密度选择并与实盘库对齐筛选重置体验。

### 2. 视觉设计（Visual）— 当前 `7.0 / 10` → 目标 `8.8 / 10`
- **优点**：[`app/tokens.css`](../../../app/tokens.css) 建立了深色表面变量、字体栈与全局表格 `tabular-nums`，[`app/globals.css`](../../../app/globals.css) 已拆分为 6 个 ~1,130 行模块化分卷。
- **缺点**：
  1. **涨跌色跨模块分裂与首屏闪烁（FOUC）**：全仓仅 6 处引用 `var(--market-up/down)`；[`review-summary.module.css:1-2`](../../../app/components/insights/review-summary.module.css#L1-L2)、[`library-performance-summary.module.css:444-445`](../../../app/components/library/library-performance-summary.module.css#L444-L445)、[`library-stock-rounds.module.css:75`](../../../app/components/library/library-stock-rounds.module.css#L75)、[`contribution.css:29-30`](../../../app/components/home/sections/contribution.css#L29-L30) 仍写死 `#53d7a0/#ff8592`，且 [`full-calendar.css:40-42`](../../../app/components/home/full-calendar.css#L40-L42) 回退默认值与 [`metric-cards.css:23-24`](../../../app/components/home/metric-cards.css#L23-L24) 方向相反；[`chart-settings-bootstrap.tsx:10-32`](../../../app/components/chart/chart-settings-bootstrap.tsx#L10-L32) 在 `useEffect` 异步请求后才写入 `dataset.colorScheme` 导致首屏红绿跳变。
  2. **局部裸字体、死调试样式与 55 处裸 `z-index`**：[`simulation-library/preview.css:19`](../../../app/components/simulation-library/preview.css#L19) 仍写死 `sans-serif`；[`homepage-preview.css:12-18`](../../../app/components/home/homepage-preview.css#L12-L18) 残留 `.hp-preview-tools`；全仓残留 55 处未接入 `--z-*` 的裸数字层级。
  3. **零收益的 Tailwind v4 引入**：`globals.css:2` `@import "tailwindcss"` 在全站几乎零 utility class 使用的情况下徒增构建与 Preflight 耦合。
- **Top 3 推荐**：① 全站盈亏色 100% 接入 `--market-up/down` 并通过 `<head>` 同步脚本读取 `localStorage` 镜像实现 0-FOUC；② 清理裸 `sans-serif`、`.hp-preview-tools` 及 55 处裸 `z-index`；③ 移除未使用的 `@import "tailwindcss"`。

### 3. 功能布局（IA）— 当前 `7.4 / 10` → 目标 `8.8 / 10`
- **优点**：桌面持久 `<AppShell>` 已就位，`trade-review-workspace.tsx`（999 行）与 `recall-workspace.tsx`（988 行）完成首轮解耦，旧 `dashboard/` 已退役，“设置”已独立成页。
- **缺点**：
  1. **`/trades` 查询参数过载**：[`app/trades/page.tsx:9-37`](../../../app/trades/page.tsx#L9-L37) 用 `?view=simulation|insights|data|settings` 承载全部房间，直接打开“设置”仍挂载整套 `TradeReviewWorkspace`；单回合复盘缺少独立 `/review/[episodeId]` 路由；模拟库仍套着二层 `PreviewShell` 页头。
  2. **新的两千行级组件单体**：[`replay-chart.tsx`](../../../app/components/chart/replay-chart.tsx)（**2,381 行**）与 [`trade-library.tsx`](../../../app/components/library/trade-library.tsx)（**2,204 行**）复杂度重新堆积。
  3. **生产组件目录混居原型/Mock**：`app/components/home/{archive,sections/full-mock*,mock-*}` 与 `app/components/strategy-prototype/`（~4,900 行）仍留在正式生产组件树内。
- **Top 3 推荐**：① 拆分为独立 App Router 路由（保留旧 `/trades?view=...` 兼容跳转）并将模拟库接入 `UnifiedPageHeader`；② 将 `replay-chart.tsx` 与 `trade-library.tsx` 拆解至单文件 `<= 900` 行；③ 将 Mock 与原型目录物理迁出 `app/components/`。

### 4. 前端性能（FE Perf）— 当前 `7.2 / 10` → 目标 `8.8 / 10`
- **优点**：主包已降至 609 KB，13 处 `React.lazy` 隔离了复盘与导入弹窗，`CrosshairHud` / `DrawingCanvas` / `StockRow` 已 `memo` 化，只读请求具备在途去重。
- **缺点**：
  1. **列表页静态捆绑图表引擎**：[`trade-library.tsx:48-49`](../../../app/components/library/trade-library.tsx#L48-L49) 顶层静态导入 `ReplayChart` 与 `EpisodeReviewEditor`，拖累纯列表首包达 609 KB。
  2. **根布局阻断静态优化 + 额外配置请求**：[`app/layout.tsx:10-11`](../../../app/layout.tsx#L10-L11) 根 `generateMetadata` 调用 `await headers()` 强制全站动态 SSR；`ChartSettingsBootstrap` 在 `/home` 首屏多发一次 `/api/storage/settings`。
  3. **23 个同步 `useLayoutEffect` 与洞察散点无界 DOM**：`trade-library`（13 个）与 `replay-chart`（10 个）高频同步读写布局；[`outcome-structure.tsx:253`](../../../app/components/insights/outcome-structure.tsx#L253) 对全量回合点直接全量渲染 DOM。
- **Top 3 推荐**：① `TradeLibrary` 内联预览改为 `React.lazy`（目标首包 `<= 360 KB`）；② 移除根 `layout.tsx` 的 `await headers()` 并复用 `localStorage` 配色镜像省去额外请求；③ 收敛非必要 `useLayoutEffect` 并为 `outcome-structure` 增加有界渲染上限。

### 5. 后端代码架构（BE Arch）— 当前 `7.7 / 10` → 目标 `8.9 / 10`
- **优点**：`SqliteStore` 已拆分为 `app/lib/storage/sqlite/` 下 11 个子模块，流式限额 JSON 与双重同源校验 `app/lib/http/` 设计扎实，已清除零引用 Drizzle 代码。
- **缺点**：
  1. **API 中间件尚缺最后 23%（9/39 路由）且双 FX 门面分散**：`cash`、`trading-library/[operation]`、`storage/{bootstrap,library-scope,live-directory,status}` 等 9 个路由未接入 `app/lib/http`；`app/lib/library-preview/contracts.ts` 残留旧命名。
  2. **派生算法规则升级耦合进 DDL 迁移表**：[`db/sqlite-schema.ts`](../../../db/sqlite-schema.ts) 膨胀至 40 版，大量迁移仅执行 `UPDATE ... SET dirty=1`，导致纯代码规则调整也触发生产库 Schema 同步阻塞。
  3. **5,000+ 行一次性迁移模块常驻 Web 运行时**：`tradingview-account-migration-*` 仍随在线服务长期加载。
- **Top 3 推荐**：① 剩余 9 个路由 100% 接入 `app/lib/http` 并正名契约路径；② 建立 Worker 启动期 `RULE_VERSION` 自动比对失效机制，解耦算法版本与 `SQLITE_MIGRATIONS`；③ 将单次账户迁移剥离为独立离线维护 CLI。

### 6. 后端与数据性能（BE Perf）— 当前 `7.3 / 10` → 目标 `8.9 / 10`
- **优点**：全连接统一 `busy_timeout = 5000`，`v36–v39` 复合索引、`import_batch_scopes` 与行情触发器短路守卫已落地。
- **缺点**：
  1. **`getLiveDirectory` 漏用缓存且水位颗粒度过粗**：[`workspace-query-service.ts:143-147`](../../../app/lib/storage/sqlite/workspace-query-service.ts#L143-L147) 未走 `verifiedDirectory` 缓存，且 `directoryStamp`（`L71-L77`）绑定全局 `pragma_data_version`，后台任何日线写入均击穿目录缓存。
  2. **实盘成交筛选翻页在单列大 NDJSON 上 $O(N)$ 全量 `JSON.parse`**：[`live-index-store.ts:103-122`](../../../app/lib/storage/live-index-store.ts#L103-L122) 在指定 `from/to` 或 `descending` 时每次翻页都循环解析所有历史页并在 JS 内存过滤切片。
  3. **现金冷启动全表解析 `evidence_json`**：[`cash/route.ts:82`](../../../app/api/trading-room/cash/route.ts#L82) 调用 `store.getExecutions()` 读取并解析大体积 `evidence_json`，而现金汇总仅需薄标量列。
- **Top 3 推荐**：① `getLiveDirectory` 复用缓存并改为四表专用修订水位触发器；② 将实盘成交分页正规化为带 `(revision, trading_date, fill_ordinal)` 索引的 `live_index_fills` 关系投影表；③ 为现金汇总提供免解析 `evidence_json` 的薄列 SQL 查询。
