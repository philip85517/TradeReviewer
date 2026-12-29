# TradeReview 六维评审与架构优化索引

## 2026-12-29 复评

[R96–100 整体复评](REVIEW-R96-R100.md)已完成。分析页与持仓详情四项修复已复核，产品条件视觉 7.44、交互 7.51、一致性 7.80。全站证据不完整，未签发正式分。

## 2026-12-28 复评

[R76–80 整体复评](REVIEW-R76-R80.md)已完成。九区条件视觉 7.25、交互 7.27、一致性 7.78。交易版本变化后进入复盘会提前展示结果，整站验收未通过。

[R71–75 整体复评](REVIEW-R71-R75.md)已出。重新隔离评分，正式全站分缺证，保留两项交互阻断和一项视觉低项。

## 2026-12-26 基线整合（历史）

已登记至 [R75 单轮验收](accepted/R75.md)。截至本次整合，R71–75 的五轮复评尚未结束，功能盲评锁卷 12/24，产品体验锁卷 0/18。未形成全站分数，未排 R76。最近完整周期报告见 [R66–70](REVIEW-R66-R70.md)。队列重试成功仍提示失败、交易库冷访首行和共享脚本预算仍待处理。

[轮次表](iterations.json)链接各轮验收摘要，保留原件路径和 SHA-256。以下历史记录及各期报告引用的 `.scratch` 和 `.data` 为原评审环境的本地证据，截图、运行日志和交易数据不随此分支上传。可在本目录运行 `python3 -B review.py` 核对连续性及下次复评要求。

## 历史记录

**2026-12-23 R59 局部签收**　[进度与余项](../../../.scratch/architecture-85-perf59-20261223/README.md) · [验收](../../../.scratch/architecture-85-perf59-20261223/FINAL-ACCEPTANCE.md) · [首评与补评](../../../.scratch/architecture-85-perf59-20261223/panel/README.md)。快捷截止日错误 18→0，失败回焦缺失 3→0 档。行情双明细操作越界 2→0 档，恢复启动位移 224→0px。历史翻年仍失焦。保留 R55 正式结论，R60 后先复评。

**2026-12-23 R58 局部签收**　[进度与优先级](../../../.scratch/architecture-85-perf58-20261223/README.md) · [验收](../../../.scratch/architecture-85-perf58-20261223/FINAL-ACCEPTANCE.md) · [双评](../../../.scratch/architecture-85-perf58-20261223/panel/README.md)。通知退出失焦 3→0 档。日期调查完成，首页截止、失败回焦与数据页恢复仍待处理。全站待 R60。

**2026-12-23 R57 局部签收**　[进度与优先级](../../../.scratch/architecture-85-perf57-20261223/README.md) · [验收](../../../.scratch/architecture-85-perf57-20261223/FINAL-ACCEPTANCE.md) · [三状态复核](../../../.scratch/architecture-85-perf57-20261223/panel/README.md)。焦点与金额单位两项各由 2 降至 0。日期差异、资金缺失、恢复和通知优先。全站待 R60。

**2026-12-23 R56 已签收**　[三项 P0 与后续优先级](../../../.scratch/architecture-85-perf56-20261223/README.md) · [验收](../../../.scratch/architecture-85-perf56-20261223/FINAL-ACCEPTANCE.md) · [v1.1 定向复评](../../../.scratch/architecture-85-perf56-20261223/panel/README.md)。全屏选股不可达 3 档降到 0，买前隐藏后续摘要，分页和键盘筛选修复，候选逐 ID 核对。保留 R55 冻结票，#232、#233、#240 的当前状态以 R56 为准。接续 #235、#234、#236，R60 全站复评。

**R56 前置**　[评分质量审计与八类疑点回查](R55-SCORING-AUDIT.md)已完成。原条件均分保留，两维专项仍 FAIL。下一次五轮复评按[桌面 v1.1](../../agents/desktop-review/v1.1/ACCEPTANCE.md)执行。

**2026-12-23 R55 复评时的执行顺序**　[每五轮复评与按实绩调序](ITERATION-REVIEW.md)已执行[第一期](REVIEW-R26-R30.md)、[第二期](REVIEW-R31-R35.md)、[第三期](REVIEW-R36-R40.md)、[第四期](REVIEW-R41-R45.md)、[第五期](REVIEW-R46-R50.md)和[第六期](REVIEW-R51-R55.md)。R55 桌面视觉 8.800 ±0.30。历史视觉点估计达线，桌面盲评两维均未通过。全屏选股三档阻断优先，随后核实买前信息、交易库候选范围与冷访尾延迟。停止继续追压缩比，保持窄屏暂缓。 下次复评 R60。

**2026-12-22 更新**　用户确认架构和代码优先，覆盖桌面交互与性能，暂缓窄屏改版。先在兼容现有行为的前提下拆分并实测。新 URL、默认密度和在线迁移权限分别决策。

- [架构提案、工作树勘误和建议验证次序](ARCHITECTURE-PLAN.md)
- [桌面与数据架构决策地图](../../../.scratch/architecture-85-decisions-20261222/issues/00-map.md) · [查询可领取项](../../../.scratch/architecture-85-decisions-20261222/README.md)
- [原始六维评审](REVIEW-REPORT.md) · [原实施范围与派发说明](../../../.scratch/all-dimensions-85-elevation-20261222/README.md)

当前工作树已登记 v41、v42，API 路由采样为 47 个，模拟库与策略台已有未提交实现。以下保留原评审时点的估分、文件列表和工单建议，旧版波次、版本分配及复制提示已被上方方案替代。未派发新实施，未确认评分达标。

## 原始规划快照


- **沉淀日期**：2026-12-22
- **目标工作树路径**：`.`
- **基线提交**：`HEAD` @ `618410242`（对应 `origin/master`，即 `codex/review-master-20261218` PR #47 合入基线 + 当前工作树 `v39/v40` 已验收演进）
- **本总索引位置**：`docs/reports/2026-12-22-all-dimensions-85-elevation-plan/INDEX.md`
- **当前状态**：只读审计与全套拆票规划已完成沉淀（**未修改任何业务代码或数据库**）；下属 **6 张独立可执行 Ticket（`01`–`06`）** 全部处于 `State: open` / `Status: ready-for-agent` 待派发状态。

---

## 一、从 `7.0–7.7` 到全维度 `8.8+`（稳超 `8.5`）的量化提升蓝图

| 评估维度 | 当前分 | 目标分 | 关键扣分根因（精准代码锚点） | 闭环解决 Ticket | 核心可量化达标指标 |
|---|---:|---:|---|---|---|
| **1. 交互体验（UX）** | **7.6** | **8.8** | `AppShell` 用 `<button disabled={!hydrated}>` 禁锢多标签页与预取；`<1040px` 跨页导航分裂为两套壳；模拟库锁死 `pageSize=6` | [`ELEVATE-85-02`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/02-semantic-link-navigation-narrow-shell-and-library-density.md) | 主导航 100% `<a>` 支持 `⌘+Click` 新开标签页且保留同页未保存拦截；全视口单一响应式导航壳；模拟库支持 `6/20/50` 密度 |
| **2. 视觉设计（Visual）** | **7.0** | **8.8** | 全仓仅 6 处用 `--market-up/down`，多模块写死 `#53d7a0/#ff8592` 且日历默认反置；首屏异步拉设置红绿闪烁（FOUC）；55 处裸 `z-index` 与无效 `@import "tailwindcss"` | [`ELEVATE-85-01`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/01-unified-market-color-semantics-and-token-closure.md) + [`03`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/03-library-lazy-chart-preview-zero-fouc-layout-and-effect-slimming.md) | 全站盈亏色 100% 跟随 4 套配色且系统报错色固定警示红；硬刷新 **0-FOUC**；生产 CSS 裸 `z-index` 与无效 Tailwind 清零 |
| **3. 功能布局（IA）** | **7.4** | **8.8** | `/trades?view=...` 过载 5 大模块；`replay-chart.tsx`（2,381 行）与 `trade-library.tsx`（2,204 行）重现大单体；`app/components/` 混居 ~5,000 行原型/Mock | [`ELEVATE-85-06`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/06-orthogonal-routes-monolith-splitting-and-prototype-isolation.md) | 正交一等路由 `/simulation` `/insights` `/data` `/settings` `/review/[episodeId]`（100% 兼容旧 URL）；全站生产 `.tsx <= 1,000` 行；`app/components/` 零原型混居 |
| **4. 前端性能（FE Perf）** | **7.2** | **8.8** | `TradeLibrary` 顶层静态导入 `ReplayChart` 致首包 609 KB；根 `layout.tsx` `await headers()` 禁用静态优化；23 个同步 `useLayoutEffect` 与洞察无界列表 | [`ELEVATE-85-03`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/03-library-lazy-chart-preview-zero-fouc-layout-and-effect-slimming.md) | `live-workspace-*.js` 首包降至 **`<= 390 KB`**（列表首屏 0 图表 chunk 下载）；移除根 `await headers()`；大样本列表有界展开 |
| **5. 后端代码架构（BE Arch）** | **7.7** | **8.9** | 9/39 路由未接入 `app/lib/http`；派生投影规则变更耦合进 `SQLITE_MIGRATIONS`（膨胀至 40 版）；5,000+ 行单次迁移模块常驻在线 Web 服务 | [`ELEVATE-85-05`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/05-api-http-closure-projection-rule-decoupling-and-migration-cli.md) | **39/39（100%）** 路由统一 `app/lib/http`；投影 Worker 按代码 `RULE_VERSION` 自动脏桶重算无需伪 DDL 迁移；单次迁移收拢至离线维护 CLI |
| **6. 后端与数据性能（BE Perf）** | **7.3** | **8.9** | `getLiveDirectory` 跳过缓存且水位绑定全局 `pragma_data_version`；实盘成交筛选翻页在单列大 NDJSON 上 $O(N)$ 全量 `JSON.parse`；现金重算全表解析 `evidence_json` | [`ELEVATE-85-04`](../../../.scratch/all-dimensions-85-elevation-20261222/issues/04-directory-cache-watermark-relational-fills-and-thin-cash-query.md) | 目录缓存免疫日线后台写入；`live_index_fills` 关系索引表使任意日期/倒序翻页达 **$O(\text{pageSize})$**；现金冷重算免解析大字段提速 75%+ |

---

## 二、全量沉淀文档与目录地图（Storage Map）

所有文件均已直接写入 **`.`** 对应目录下：

```text
./
├── docs/reports/2026-12-22-all-dimensions-85-elevation-plan/
│   ├── INDEX.md                                                                 # 【本文件】统一总索引、提升蓝图与下一个 Agent 启动宪章
│   └── REVIEW-REPORT.md                                                         # 【评审主报告】3625 工作树六维度深度审查报告（含行级证据与对标）
│
└── .scratch/all-dimensions-85-elevation-20261222/
    ├── README.md                                                                # 【派发总控】Wave 1 → Wave 2 并行拓扑图、零冲突文件矩阵与分支协同规则
    ├── DESIGN-COVERAGE.md                                                       # 【覆盖矩阵】15 组核心需求/控件 ID、反例、操作步骤与验收证据槽
    ├── visual-contract.md                                                       # 【视觉契约】01/02/03/06 视觉标准、0px 空间预算、断点矩阵与独立审图提示词
    └── issues/
        ├── 01-unified-market-color-semantics-and-token-closure.md               # [Wave 1 / P0] 视觉 7.0→8.8：涨跌语义色 100% 贯通、z-index 收敛与去 Tailwind
        ├── 02-semantic-link-navigation-narrow-shell-and-library-density.md      # [Wave 1 / P0] 交互 7.6→8.8：主导航 <Link> 化、窄屏单壳统一与模拟库 6/20/50 密度
        ├── 03-library-lazy-chart-preview-zero-fouc-layout-and-effect-slimming.md # [Wave 1 / P0] 前端性能 7.2→8.8：列表图表懒加载(≤390KB)、0-FOUC 与 LayoutEffect 精简
        ├── 04-directory-cache-watermark-relational-fills-and-thin-cash-query.md # [Wave 1 / P0] 后端性能 7.3→8.9：目录专用水位、成交关系投影表与现金薄列查询
        ├── 05-api-http-closure-projection-rule-decoupling-and-migration-cli.md  # [Wave 2 / P1] 后端架构 7.7→8.9：39/39 API 收口、规则解耦 DDL 与迁移离线化
        └── 06-orthogonal-routes-monolith-splitting-and-prototype-isolation.md   # [Wave 2 / P1] 功能布局 7.4→8.8：正交路由、2300行组件拆解(≤900行)与原型物理隔离
```

---

## 三、全量文档与 Ticket 快速直达索引表

### 3.1 报告与总控契约文档
| 文档角色 | 标题与链接 | 仓库相对路径 |
|---|---|---|
| **统一总索引（主入口）** | [全维度稳定提升至 `8.5+` 总体任务规划与统一执行总索引](INDEX.md) | `docs/reports/2026-12-22-all-dimensions-85-elevation-plan/INDEX.md` |
| **六维度评审主报告** | [TradeReview 全站六维度深度评审报告（`3625` 基线）](REVIEW-REPORT.md) | `docs/reports/2026-12-22-all-dimensions-85-elevation-plan/REVIEW-REPORT.md` |
| **分波次并行派发总控** | [两波次并行派发总控与文件隔离表](../../../.scratch/all-dimensions-85-elevation-20261222/README.md) | `.scratch/all-dimensions-85-elevation-20261222/README.md` |
| **需求与控件覆盖矩阵** | [DESIGN-COVERAGE.md](../../../.scratch/all-dimensions-85-elevation-20261222/DESIGN-COVERAGE.md) | `.scratch/all-dimensions-85-elevation-20261222/DESIGN-COVERAGE.md` |
| **UI 视觉与空间契约** | [visual-contract.md](../../../.scratch/all-dimensions-85-elevation-20261222/visual-contract.md) | `.scratch/all-dimensions-85-elevation-20261222/visual-contract.md` |

### 3.2 六张可执行 Ticket 清单（`ELEVATE-85-20261222-01` ~ `06`）
| 波次 | Ticket ID | 工单链接 | 仓库相对路径 | 阻塞依赖 | 数据库影响 |
|---|---|---|---|---|---|
| **Wave 1** *(4 路可并行)* | `ELEVATE-85-20261222-01` | [01 — 全站涨跌语义色贯通、z-index 收敛与去 Tailwind](../../../.scratch/all-dimensions-85-elevation-20261222/issues/01-unified-market-color-semantics-and-token-closure.md) | `.scratch/all-dimensions-85-elevation-20261222/issues/01-unified-market-color-semantics-and-token-closure.md` | `None` | 无 |
| **Wave 1** *(4 路可并行)* | `ELEVATE-85-20261222-02` | [02 — 主导航超链接语义化、窄屏单壳统一与模拟库分页密度](../../../.scratch/all-dimensions-85-elevation-20261222/issues/02-semantic-link-navigation-narrow-shell-and-library-density.md) | `.scratch/all-dimensions-85-elevation-20261222/issues/02-semantic-link-navigation-narrow-shell-and-library-density.md` | `None` | 无 |
| **Wave 1** *(4 路可并行)* | `ELEVATE-85-20261222-03` | [03 — 交易库内联图表懒加载、首屏 0-FOUC 与 LayoutEffect 收敛](../../../.scratch/all-dimensions-85-elevation-20261222/issues/03-library-lazy-chart-preview-zero-fouc-layout-and-effect-slimming.md) | `.scratch/all-dimensions-85-elevation-20261222/issues/03-library-lazy-chart-preview-zero-fouc-layout-and-effect-slimming.md` | `None` | 无 |
| **Wave 1** *(4 路可并行)* | `ELEVATE-85-20261222-04` | [04 — 目录表级水位、实盘成交关系投影表与现金薄列查询](../../../.scratch/all-dimensions-85-elevation-20261222/issues/04-directory-cache-watermark-relational-fills-and-thin-cash-query.md) | `.scratch/all-dimensions-85-elevation-20261222/issues/04-directory-cache-watermark-relational-fills-and-thin-cash-query.md` | `None` | **新增派生投影表迁移** |
| **Wave 2** *(2 路可并行)* | `ELEVATE-85-20261222-05` | [05 — 39 个 API HTTP 100% 收口、投影规则解耦 DDL 与迁移离线化](../../../.scratch/all-dimensions-85-elevation-20261222/issues/05-api-http-closure-projection-rule-decoupling-and-migration-cli.md) | `.scratch/all-dimensions-85-elevation-20261222/issues/05-api-http-closure-projection-rule-decoupling-and-migration-cli.md` | `02, 04` | 无新增 DDL |
| **Wave 2** *(2 路可并行)* | `ELEVATE-85-20261222-06` | [06 — 正交路由、拆解 2300 行组件单体与物理隔离原型资产](../../../.scratch/all-dimensions-85-elevation-20261222/issues/06-orthogonal-routes-monolith-splitting-and-prototype-isolation.md) | `.scratch/all-dimensions-85-elevation-20261222/issues/06-orthogonal-routes-monolith-splitting-and-prototype-isolation.md` | `01, 02, 03` | 无 |

---

## 四、历史派发提示（已停用）

<details>
<summary>仅供追溯，当前范围见页首</summary>

你可以直接将以下提示词发送给接手 `.` 的下一个 Agent：

```text
请在工作区 `.` 担任 Coordinator，完整读取并执行全维度 8.5+ 提升计划：
1. 先读取 `AGENTS.md`、`docs/reports/2026-12-22-all-dimensions-85-elevation-plan/INDEX.md`、`.scratch/all-dimensions-85-elevation-20261222/README.md`、`DESIGN-COVERAGE.md` 与 `visual-contract.md`，并检查当前 `git status`（保护已有的 v39/v40 未提交成果及 `.scratch/post-pr47-*` 记录，严禁 `git reset`）。
2. 按 `docs/agents/development-workflow.md` 规范，第一波并行派发互不重叠文件范围的 Wave 1 四张工单（`01`、`02`、`03`、`04`，每张工单底部均附有可直接复制的子代理提示词）；在自建临时隔离 SQLite 库（显式 `TRADEREVIEW_DB_PATH` + 空闲端口）上完成正确性、性能基准、真实浏览器控件检查与未参与实现者的独立视觉审图签署，将 `01–04` 验收关闭。
3. 随后并行派发 Wave 2 的后端收口票 `05` 与前端架构票 `06`，完成全链路集成验证、保持预览服务运行并按项目批次验收摘要格式向我汇报最终预览 URL、六维度达标证据及部署版本数据库同步提醒（未经我明确要求，不要执行 `git push` 或修改公共部署库）。
```

</details>
