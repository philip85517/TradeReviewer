# P4 / issue 19 独立视觉复核（view4）

## 结论先行

本报告是未参与本轮 UI 实现者的静态截图复核，不是全站评分，也不代签市场数据、策略、持久化或部署验收。受测截图能证明桌面/窄屏的主布局、回放底栏、交易列表、K 线标记与缺行情提示在对应状态可见；未能仅凭截图证明键盘焦点实际落点、重读后的状态链及完整历史不泄露。视觉结论：**FAIL（有一项 P2 级可读性/层级风险，另有 F08 焦点证据不足）**。

主要观察：

- `lPre → lSell → lCover → lOpen → lBack` 的 1440×900 主图框稳定在 y=68–856，左交易列表稳定为 240 px，交易标记、成本线、状态栏和底栏在五步间保持同一层级；没有发现缺柱状态使主图整体跳高/跳低。
- `vPre → vSell → vCover → vOpen → vBack` 的 1080×800 也保持同一框架（主图列 x=284、y=68、宽 796、高 688；底栏 y=756），但窄视野中“部分价格超出视野 · 适应全部”提示持续压在图内底部，信息密度明显高于桌面。
- `narrowFinal.png` 的缺柱说明落在底部提示带，含原说明与“重新读取行情”入口，主图仍完整可见；该状态比 `vOpen.png`/`lOpen.png` 的浮层更易读，但窄屏可用垂直空间更紧。
- `gapBlurOk.png` 显示图层入口有明确蓝色焦点环；`gapLayersOpen.png`/`gapLayersEsc.png` 的图层浮层边界、关闭按钮和空态可读。`gapBlurFail.png` 仍显示浮层，但截图没有焦点环，无法从视觉证据证明 Esc 后已回焦，故 F08 视觉/焦点门槛 NOT VERIFIED。
- `feeAdd.png`、`feeFlat.png` 的 1440 右栏固定为 x=1120–1440、宽 320，字段层次和费用/执行明细没有裁切；内容很密，尤其 `feeFlat.png` 底部接近视口边界，需依赖右栏内部滚动，截图不能证明滚动后的全文可读。

## 冻结条件与范围

- 版本：worktree `TradeReview`，基准 commit `85a10fd69a`；本轮截图源码清单为 `.data/b-impl/p4/market/manifest`，其 SHA-256 为 `3f7573cb215d7dfad804a392cda09599817ac8ab54cb26a8a7ed20ecbb30d5b29`。
- 证据生成：`.data/b-impl/p4/market/a/`，实际浏览器截图及同名 JSON；暗色、DPR 1、浏览器缩放 100%。截图像素同时作为 CSS 视口：桌面 1440×900，窄屏 1080×800；JSON 几何记录用于确认图框，不把像素尺寸外推为全局断点。
- 数据/状态：隔离 P4 market 数据集，ABXZ；主测 200 根档，左侧交易列表打开；桌面和窄屏按指定 `l`/`v` 序列，另测 `narrowFinal`、`gapBlur*`、`gapLayers*`、`xGap`、`xClosedBar`、`feeAdd`、`feeFlat`。
- 参考：`docs/design-system/iterations/2026-12-27-replay-dock-b/reference/freshBuy.png`、`freshBack.png`、`selected.png`、`notes1440.png`、`dock1080.png`、`shared-tools.png`、`shared-layers.png`。本次没有把参考图中的 FB 示例数据当作 ABXZ 数据的像素相等要求，只比较布局、密度、层级、图表/栏位和状态表达。
- 排除：策略、数据维护实际修复、写入/回读、部署、整站控件全集与站点评分；v/x 组按委托说明视为最终 D07 键盘修正之前的同视觉版本，l 与 `narrowFinal` 视为最终视觉版本。

## 证据与逐项结果

| 范围/状态 | 直接观察 | 视觉状态 | 证据 |
| --- | --- | --- | --- |
| 桌面回放序列 | 交易列表 x=43–284；主图 x=284–1440、y=68–856；五步中 K 线、均线、成本线、成交标记和底栏均连续，`lCover` 的“成交缺少行情”仅出现在状态行，`lOpen` 展开说明卡，`lBack` 回退后回到常规提示 | PASS（布局）；`lOpen` 的说明卡覆盖图面，见问题 P2-01 | `lPre.png`, `lSell.png`, `lCover.png`, `lOpen.png`, `lBack.png` 及同名 JSON |
| 窄屏回放序列 | 1080×800 下主图框不变形，左栏仍 240 px；成交列表、日期轴、成本标签和底部操作仍可见。`v*` 的“部分价格超出视野”提示处于图内下方，`vOpen` 说明卡覆盖图面 | PASS（框架）；可读性风险见 P2-01/P3-01 | `vPre.png`, `vSell.png`, `vCover.png`, `vOpen.png`, `vBack.png` |
| 最终窄屏缺柱 | 底部提示带显示“1D · 部分成交缺少对应行情”、原因和“重新读取行情”；不遮左交易列表、关键成交标记或底栏按钮，主图仍保留 688 px 高度 | PASS（静态可见性） | `narrowFinal.png`, `narrowFinal.json` |
| 缺柱关闭/回焦 | `gapBlurOk` 的图层按钮有蓝色焦点环；`gapLayersOpen`/`gapLayersEsc` 的浮层关闭按钮和空态清楚。`gapBlurFail` 浮层仍在且无可见焦点环 | PASS（可见层级）/ NOT VERIFIED（F08 焦点） | `gapBlurOk.png`, `gapLayersOpen.png`, `gapLayersEsc.png`, `gapBlurFail.png`, `gapBlurNarrow.png` |
| xGap / ClosedBar | `xGap`、`xClosedBar` 均保留“成交缺少行情”状态，主图/左栏/底栏不跳变；截图未出现未来 K 线或错误日期吸附。二者没有显示重读后的焦点信息 | PASS（静态布局）；功能/焦点 NOT VERIFIED | `xGap.png`, `xClosedBar.png` |
| 费用两档 | 右栏均为 320 px，费用、已实现/浮盈亏、剩余数量、退出明细的对齐稳定；`feeFlat` 的长内容在视口底部结束于“已保存”，未见截断半字 | PASS（当前滚动位置） | `feeAdd.png`, `feeFlat.png` |

## 问题表

| 问题 ID | 严重度 | 预期 vs 实际 | 证据/影响 | 处理建议 | 状态 |
| --- | --- | --- | --- | --- | --- |
| P2-01 | P2 | 19a 的缺柱说明应与已揭示成交事实同层、可读且不妨碍主图观察；实际 `lOpen.png`、`vOpen.png` 在图面上方打开约 290×200 px 说明浮层，覆盖图表网格/潜在 K 线区域；`narrowFinal` 改为底部提示带后更清楚 | `lOpen.png`, `vOpen.png`; 核心图表阅读被遮挡，窄屏尤其明显。参考图没有该错误态原稿，因此浮层的精确位置无可比稿，不能把它误报成已批准偏离 | 若需保留展开态，将说明移入稳定的事实/状态槽或右栏，至少保证图表关键区域不被卡片覆盖，并与 `narrowFinal` 的底部提示表达统一 | FAIL（需主控决定是否为授权状态） |
| P3-01 | P3 | 1080 版 `vPre`–`vBack` 持续显示“部分价格超出视野 · 适应全部”图内提示；主图仍可读，但提示与低位图形/日期轴距离很近，信息密度高于参考 `dock1080.png` | `vPre.png`, `vSell.png`, `vCover.png`, `vOpen.png`, `vBack.png`; 不遮底栏或成交列表，但可能干扰低位 K 线观察 | 保留提示语义，优先放入稳定状态槽或缩短占位，不改变主图高度；需在最终 D07 版本复测 | FAIL（低风险视觉退化） |
| F08-V | P2 | 规范要求缺柱关闭/重读后焦点仍在有效入口；`gapBlurOk` 可见图层按钮焦点环，但 `gapBlurFail`、`gapLayersEsc` 仅凭截图看不到焦点落点，且 `gapBlurFail` 仍见浮层 | `gapBlurOk.png`, `gapLayersOpen.png`, `gapLayersEsc.png`, `gapBlurFail.png`; 截图不能证明键盘焦点、Esc 是否消费及 J/K 是否继续生效 | 保留当前截图作为历史反例；用真实键盘操作日志/AX focus 及关闭后截图补证，最终版本不能以 DOM 或实现报告替代 | NOT VERIFIED |
| FEE-V | P3 | 320 px 右栏层级基本稳定；长费用态信息密集，截图未覆盖内部滚动后的上/下边界 | `feeAdd.png`, `feeFlat.png`; 当前视口无明显裁字，但不能证明长栏全量可达 | 复验右栏滚动顶/中/底及窄屏对应态；若本轮不测，保持 NOT VERIFIED | NOT VERIFIED（滚动边界） |

## 空间对照

| 场景 | CSS 视口 / DPR | 关键容器 | before / during / after 可见几何 | 结论 |
| --- | --- | --- | --- | --- |
| l 序列正常/成交/缺柱/回退 | 1440×900 / 1 | `chart-stage` | JSON 均为 x=284, y=68, w=1156, h=788；底栏 y=856, h=44 | 主图框稳定；状态信息在图内/浮层呈现方式变化 |
| v 序列窄屏 | 1080×800 / 1 | `chart-stage` | JSON 均为 x=284, y=68, w=796, h=688；底栏 y=756, h=44 | 无明显回流；提示与说明卡占用图内阅读空间 |
| `narrowFinal` | 1080×800 / 1 | `chart-stage` + 缺柱提示带 | `chart-stage` 仍 x=284, y=68, w=796, h=688；提示带在底栏前可见 | 未见主图框跳变；窄屏垂直余量最小 |
| `feeAdd`/`feeFlat` | 1440×900 / 1 | `recall-chart-column` + 计划侧栏 | 图列 x=44, w=1076；侧栏 x=1120, w=320；二者 y=68, h=788 | 与右栏参考比例一致，长文本滚动边界未证 |

## 控件审计边界与覆盖

本次是截图驱动的独立视觉复核，保留 issue 19 的受测范围，不冒充全站控件普查：

- 原登记/执行分母：本票视觉范围 5 个 l 状态 + 5 个 v 状态 + `narrowFinal` + 5 个 gap/layer 状态 + 2 个 x 状态 + 2 个费用状态，共 20 个截图状态；20/20 已直接查看并有同名 JSON。
- 真实点击/键盘覆盖：不在本独立静态审查中重新操作，点击覆盖、点击尝试率、状态/选项覆盖均为 **NOT VERIFIED**；截图与 JSON 的事件轨迹只能作辅助，不能替代本人的真实操作证据。
- 已检查：图高、主图与左/右栏几何、图表标记、缺柱说明、底栏、窄屏可读性、图层浮层视觉状态。
- 未检查/排除：数据正确性、保存/回读、完整历史泄露、策略、部署、性能、物理触控、整站控件全集。

## 放行门槛

| 门槛 | 结论 | 依据/未决 |
| --- | --- | --- |
| 功能正确性 | NOT VERIFIED | 本报告不执行回放、重读、J/K 或持久化动作 |
| 端到端状态链 | NOT VERIFIED | 同名 JSON 有请求与事件轨迹，但本复核不把它们当作独立操作证据 |
| 独立视觉对照 | FAIL | 主框架和栏位稳定；P2-01 浮层遮图、P3-01 窄屏提示密集；F08 焦点视觉证据不足 |
| 数据保护 | NOT APPLICABLE（本报告只读视觉复核） | 未写入数据库，不代签数据保护 |

未检查的功能与焦点门槛不能改写为 PASS。请主控在整合验收时保留本报告中的 FAIL/NOT VERIFIED，并以最终 D07 修正版的真实键盘证据复测 P2-01、F08-V 及窄屏缺柱提示。
