# 第四期 N01 / N10 独立真实浏览器验收（source4，修订）

## 验收范围与审计触发

- 触发：第四期票 22 的 N01、N10；父控明确要求撤销此前把练习播放器当作 B 复盘工作台的 N10 PASS。
- 目标：从真实 TradingView 模拟 CSV 入口导入隔离数据，查明是否能进入 `#recall-room` B 工作台；同时复核实盘交易库返回、来源/队列/焦点边界。
- 对照：`.scratch/b-impl/DESIGN-COVERAGE.md` 第四期表（N01 第 17 行、N10 第 26 行）、`app/components/recall/recall-header.tsx`、`app/components/recall/recall-workspace.tsx` 与 `docs/agents/frontend-control-audit.md`。
- 仅使用真实 Chromium 与隔离 `sample.sqlite`；不写产品代码、不写部署库、不把旧练习页等同 B 工作台。

## 重要更正

前版报告将 `simulation-replay*.png/json` 判为 N10 PASS，这是错误的。该页面实际由 `app/components/simulation-library/host.tsx` 挂载 `SimulationLibrary` 和 `PairReplay`，详情按钮由 `app/components/simulation-library/practice-detail.tsx:139-142` 提供，页面身份是“模拟配对回放”，不是带 `id="recall-room"` 的 B `RecallWorkspace`。本版撤销该 N10 PASS；旧截图保留为“练习播放器事实证据”，不再作为 B 复盘验收证据。

## 环境与可复核性

- 代码版本：`85a10fd69a6f4c172df1ad832b02eac7c1e60c50`（工作树含父任务已有未提交实现）。
- 服务：`http://127.0.0.1:39204`，`bash .data/b-impl/p4/source/run`；隔离节点 PID 以服务启动时 `lsof -nP -iTCP:39204 -sTCP:LISTEN` 为准（本次末次为 `48331`）。
- 数据：`.data/b-impl/p4/source/sample.sqlite`，由 `.data/b-impl/check.sqlite` WAL-aware backup 得到；`.data/b-impl/p4/source/backup.log` 记录 quickCheck `ok`。未使用部署版本数据库。
- 浏览器：真实 Chromium Playwright 会话 `live3`；主要窄屏视口 `1080×800`、DPR 1。证据目录：`.data/b-impl/p4/source/live3/`；此前实盘 B 证据在 `live2/`。
- 输入文件：`.data/b-impl/p4/source/回放交易_SSE_600330_2026-09-03.csv`，TradingView CSV，2 笔成交（2021-02-19 入场、2021-03-31 出场、净盈亏 -8000 CNY、收益率 -8.38%、28 天），仅导入隔离库。

## N10：TradingView 模拟盘进入 B `#recall-room` — NOT VERIFIED（撤销前版 PASS）

### 已实际验证的模拟 CSV 入口

1. 在真实 `/trades?view=data` 点击“导入交易记录”→“导入 TradingView 模拟交易”，先用非法文件名验证入口拒绝规则，提示“文件名必须包含且只包含一个有效练习日期”。
2. 选择上述有效 CSV，预览弹层显示“已自动识别为 TradingView · 模拟盘”、2021-02-19—2021-03-31、2 笔成交、1 个标的、`模拟盘 · TradingView`，确认后隔离交易库记录数由 224 增至 225。同步行情的外部请求返回 502，但导入结果和本地页面保持可读。
3. 真实点击顶栏“交易库”→“模拟盘”后进入 `/trades?...&view=simulation`。页面显示 5 次练习，新增 `天通股份 · 2026-09-03 #02`；详情显示原日期、`TradingView CSV`、`沪市 · 600330 · TradingView · 模拟盘 · #02`、净盈亏 `-8000.00 CNY`、收益率 `-8%`，并有“进入回放”。截图：`live3/invalid-scope-simulation-practice.png/json`；此前同类详情/回放事实证据：`live2/simulation-home*`、`simulation-trade-open*`、`simulation-replay*`。

### 真实 B 入口检查与源码边界

- 按要求再次回到正式 `/trades`，检查“按标的浏览”与实盘交易库。模拟盘筛选在 `TradeLibrary` 的共享性质控件里不是切换同一 B 列表，而是执行 `onOpenSimulation()`；`app/components/library/trade-library.tsx:823-830` 明确对 `patch.nature === "simulation"` 调用它并立即返回。
- 宿主 `app/components/trade-review-workspace.tsx:900` 将该回调绑定为 `leaveWorkspace(libraryModeHref("simulation"))`；`app/lib/navigation/library-mode.ts:1-2,23-25` 的模拟模式目标固定为 `/trades?view=simulation`。
- `app/trades/trades-url.ts:39-48` 把 `view=simulation` 路由为独立 `kind: "simulation"`，不是正式 workspace 的 `library/review` 路由。
- `app/components/simulation-library/host.tsx:10-18` 仅加载 `SimulationLibrary` 与 `PairReplay`；其依赖边界测试 `app/components/simulation-library/dependency-boundary.test.ts:35-45` 明确禁止到 `workspace`、`recall` 等正式复盘依赖。详情的唯一动作是 `进入回放`，源码见 `practice-detail.tsx:139-142`。
- 因此本次从真实 TradingView CSV 入口能够证明“模拟 CSV→模拟练习详情→练习回放”的链路，却找不到“模拟 CSV→B `#recall-room`”的真实产品入口。不能凭 `recall-header.tsx` 中存在 `tradeNature === "simulation"` 的文案，推断当前模拟路由已经接入 B。

### N10 判定

**NOT VERIFIED（前版 N10 PASS 已撤销）**。模拟 CSV 导入、运行编号/原日期/原盈亏在独立练习详情页可见；但必需的 B `#recall-room` 工作台、窄屏 B 状态、B 内原始来源报告与运行标识、B 返回来源链路没有真实入口证据。旧 `simulation-replay*.png` 不得计入 N10。

## N01：来源返回、队列与焦点 — NOT VERIFIED（仅部分样本）

### 已验证样本（实盘 FB，不能外推多来源/模拟）

此前在真实 `/trades` 实盘列表完成：首行 `Meta Platforms, Inc. (historical FB) · FB` → 展开交易回合 → `进入复盘 →` → B `#recall-room`；点击“返回交易库”后保留 FB 展开回合，焦点恢复到 `打开Meta Platforms, Inc. (historical FB)第1次交易 富途`，再次进入仍为同一 FB 回合；“行情数据详情”显示 1H 百度部分可用、1D 腾讯本地完整。证据保留在：

- `.data/b-impl/p4/source/live2/live-fb-open-1080.*`
- `.data/b-impl/p4/source/live2/live-fb-replay-ready-1080.*`
- `.data/b-impl/p4/source/live2/live-fb-return-library-1080.*`
- `.data/b-impl/p4/source/live2/live-fb-reopen-1080.*`
- `.data/b-impl/p4/source/live2/live-fb-source-detail-1080.*`

### 未覆盖边界

- 未完成第二个独立来源/标的的 B 进入→返回→焦点闭环；本次打开模拟性质后进入的是独立练习路由，不是第二个 B 样本。
- 未覆盖多来源混合队列的排队、翻页、选中项保持、滚动位置保持；未覆盖队列中途取消/离开保护。
- 未覆盖模拟来源回到原始来源后的 B 焦点恢复，因此不能把单一 FB 样本升级为 N01 全量 PASS。

### N01 判定

**NOT VERIFIED（部分样本通过）**。FB 单来源的返回、重进、焦点与原始行情详情已通过；N01 规格要求的队列与多来源闭环仍缺独立证据，按审计规则不得记 PASS。

## 独立结论、风险与复核步骤

- **N10：NOT VERIFIED**；撤销此前 PASS。根因是当前 TradingView 模拟路由被设计为独立 `SimulationLibrary/PairReplay`，其源码依赖边界排除了正式 Recall workspace，故没有可供真实浏览器点击的 B 入口。
- **N01：NOT VERIFIED（partial evidence）**；仅实盘 FB 单来源闭环通过，队列、多来源、模拟来源返回和取消保护未验。
- 外部行情请求 502 仅记录为环境/来源能力限制；没有将其当作播放成功或 B 接入证据。
- 复核步骤：启动 `bash .data/b-impl/p4/source/run`；运行 `./scripts/native-node.sh .data/b-impl/p4/source/live.mjs live3 1080 800`；按“数据→导入 TradingView 模拟交易→确认→交易库→模拟盘”重现，并核对 `live3/invalid-scope-simulation-practice.*` 与 `live2/` 的 FB B 证据。若要使 N10 可验收，产品需先提供模拟 CSV 记录进入正式 `RecallWorkspace` 的真实入口，再重新执行窄屏、原始报告/运行标识和返回焦点验收。
