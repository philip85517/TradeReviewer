# 产品体验复评 · 1.0

在功能验收之外，评价用户从界面形成的判断、操作成本与结果可信度。先读[协调者流程](ACCEPTANCE.md)并按[行情更新样本](CALIBRATION.md)演练分档。仅将[无目标量表](RUBRIC.md)、[原卷表头](template.tsv)、本组中性任务与必要证据发给每位评审。

## 留档与复算

使用 Python 3 标准库。以仓库为工作目录，运行以下命令。第二条默认重写派生榜单，可指定另一输出目录。

~~~sh
python3 -B docs/agents/desktop-review/product-v1/check_score.py
python3 -B docs/agents/desktop-review/product-v1/score.py .scratch/product-review-01
~~~

- 登记目录使用 UTF-8 TSV，文本内不用制表符和换行。catalog.tsv 包含 id、page、module、scenario、evidence。ID 如 G02.1，首字母为页面，X 为共享组，小数点前为模块。assign.tsv 用 id 与 owners 两列关联两个独立卷号，斜线分隔。扩展清单只能增量登记，语义实质改变时另建版本。
- raw 目录按卷号保存 TSV，原始引用保留。raw.sha256 每行对应 SHA-256、两个空格、相对路径。另存逐会话输入、封卷时间、题单和原件映射以便复核。先确认全部原卷封签，再计算初榜。缺卷、重复状态、越界或哈希失配均中止。证据定位的人工审查是独立步骤，不能由聚合器代替。
- 如有撤项，先保留原目录及初榜，在副本使用 withdraw.tsv，列 owner、id、item、reason，只允许撤为 NV。定位更正另填 refs.tsv，列 owner、id、field、path、reason，禁止改原卷。按项讨论高档、分歧、单边、严重报告和低分。发现事实偏差保留两版及原因，不用协调者偏好替代原分。
- 生成 compare.tsv、states.tsv、V.tsv、I.tsv、min.tsv、pages.tsv。compare 中斜线左、右按 owners 顺序。min 的最低子项并列时仅显示按状态和项名排序的第一个，全部见 states。NV 不参与该值排序，放在末尾。FULL 只表示两卷均确认无缺，仍需核对实际取证范围后才可签收。
- 报告须列独立性限制、覆盖和未验证项，说明已知失败与合成失败、观察到的代价与推断风险。首轮记录见[产品复评](../../../reports/2026-12-22-all-dimensions-85-elevation-plan/PRODUCT-EXPERIENCE-01.md)。后续保留封签、有上下文隔离的复评和同态前后样本。跨版本先对照相同任务后再谈收益。

[评分脚本](score.py)仅汇总文档数据。[合成自检](check_score.py)不读项目数据库。
