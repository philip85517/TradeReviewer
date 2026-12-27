# 视觉与交互设计文档

|文档|版本与用途|备注|
|---|---|---|
|[复盘 B 版 · 交易列表左侧停靠](iterations/2026-12-27-replay-dock-b/README.md)|**2026-12-27 · 已选 B**|[92 项对照](iterations/2026-12-27-replay-dock-b/DESIGN-COVERAGE.md) · [实施方案](iterations/2026-12-27-replay-dock-b/PLAN.md) · [验收表](iterations/2026-12-27-replay-dock-b/ACCEPTANCE.md)。[候选版复核](iterations/2026-12-27-replay-dock-b/RELEASE-REVIEW.md)，整体验收未通过|
|[桌面复盘页怎样给 K 线留出更多空间](iterations/2026-12-26-replay-chart-space/README.md)|**2026-12-26 · A 版历史基线**|[详细设计与交互对照](iterations/2026-12-26-replay-chart-space/plan-a/README.md) · [实施方案](../superpowers/plans/2026-12-26-replay-plan-a.md)。已有工作区实现，旧验收已重开。后续按 B 版设计|
|[11/6最新完整文档与决定](iterations/2026-11-06-current-visual-progress/README.md)|**当前进展总入口**|完整worktree核对；已确认/暂定/历史分开；冲突覆盖表与独立PR记录|
|[交易库设计规范](trading-library-design-spec.html) · [源文档](trading-library-design-spec.md)|**当前业务逻辑规范**|统一领域词汇、练习与回合、导入保护、日期及统计口径|
|[全站公共规范与首页完整设计](baselines/2026-10-22-homepage-v2.5/visual-spec.html)|**V2.5 · 当前规范**|全站原则、视觉基础和共享控件统一来源；首页保留完整布局及交易库入口|
|[交易库视觉设计规范](baselines/2026-10-26-trading-library-v2.0/visual-spec.html)|**V2.0 · 当前交易库视觉规范**|依据《交易库设计规范》校正练习、复盘回合、日期、导入保护及统计图例；保留 E 布局|
|[交易库 V1.1](baselines/2026-10-24-trading-library-v1.1/visual-spec.html)|历史冻结版本|保留 E 定型过程与原评论；逻辑修订见 V2.0|
|[交易库 V1.0](baselines/2026-10-22-trading-library-v1.0/visual-spec.html)|历史工作版本|保留原评论和布局探索；现行交易库规范见 V2.0|
|[复盘页视觉规范](baselines/2026-10-22-review-workspace-v1.0/visual-spec.html)|**V1.0 · 历史改写候选**|旧回合/表单/Text规则待按最新方向回填；先读11/6总入口，candidate45等仍待审|
|[策略台视觉方案](baselines/2026-10-24-strategy-workbench-v1.2/visual-spec.html) · [公共扩展 SW01–SW08](shared/strategy-workbench-v1.2/manual.html)|**V1.2 · 最新策略静态设计包**|含11/6四卡与推进规则修订；仅分区/四卡已确认，其余暂定；原静态验收仅对应旧版本|
|[策略台 V1.0](baselines/2026-10-22-strategy-workbench-v1.0/visual-spec.html)|历史设计与依赖|保留要素映射、旧验收与原 FAIL；后续视觉表达见 V1.2|
|[11/6 本地视觉资料整合](iterations/2026-11-06-visual-spec-consolidation/README.md)|来源、聊天时间与 cherry-pick 记录|区分当前规范、未批准原型及历史；不代表已合入 master|
|[拆分前完整快照](baselines/2026-10-22-homepage-v2.4.2/visual-spec.html)|V2.4.2 · 冻结基线|保存拆分前累计内容、图稿和43条评论；不作为后续新增修订入口|
|[版本拆分与验收记录](iterations/2026-10-22-design-doc-split/README.md)|本次追溯入口|版本职责、评论归属、完整性检查和启动说明|
|[原首页 V2.4.1](baselines/2026-10-20-homepage-v2.4.1/visual-spec.html)|历史工作版本|原目录保留，不覆盖历史内容|
|[迭代档案索引](iterations/README.md)|历次诊断、方案选择与修复|历史待确认按记录日期理解，以当前规范与用户确认结果为准|

预览启动：在仓库根目录运行 `./docs/design-system/start-design-preview.sh`。默认端口 3090，当前规范使用各自独立的评论身份；历史版本与评论继续保留。

修改《交易库设计规范》源文档后，运行 `python3 docs/design-system/build-trading-library-spec.py` 同步其阅读页。确认来源保留在仓库，源文档继续提供原始引用。

复盘工作区 V1.0 独立预览：在当前仓库根目录执行 `PORT=3091 docs/design-system/start-design-preview.sh`。详见该版本 [README](baselines/2026-10-22-review-workspace-v1.0/README.md)。
