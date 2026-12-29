# 复核边界与证据矩阵

原始行动计划 `docs/site-audit-p0-p1-action-plan-2026-12-29.md`（来源工作树 site_audit_optimization），SHA-256 `27140a76748d0b1ae7d4ce47e453500a7603823fcb4c8c52de7a4c4fc44bae12`。按正文标题与索引键去重，26 项，P0 与 P1 各 13。未提供配套画板或正式 element ID，以下为本轮审计定位名，行号为原文。原文建议是待检假设。版本 5cf4baf80f065500808fecf97bf38e930212079b，当前工作树 detached，原文来源工作树 9ab6398245。协调者负责浏览器、整页视觉、数据安全、交叉核验与集成。研究员只读查证，界面研究员未实现该界面，另查同态截图。未派发产品开发。

触发为指定清单的局部复核，无用户排除。每行按下列旅程取默认选项、第一页、首个可见匹配及可见图点集合。未覆盖状态单列，不作全站评分。无相关界面的条目无视觉或控件分母。浏览器实际使用当前发布件、隔离在线备份、桌面 Chrome 100% DPR 1，1440×900、749×699、390×844，初始滚动为 0，导航默认，允许主动展开及滚动，不允许遮挡、误标、串账户。预算 2 GB、上限 3 GB、保留 8 GB，协调者负责受管会话退出，原库只读。测试服务及运行明细另见[浏览器记录](BROWSER.md)。正确性优先，先核样本再剖析，不压测。

|原项与行|元素或对象|负责人和详细证据|状态、操作与反例|初态|[复核判定](README.md)|
|---|---|---|---|---|---|
|DB-P0-1 L61–74|页空间与填充|[storage](issues/01-storage.md)|核对页数、有效载荷与空闲，避免把 JSON 长度当全部字段|NOT VERIFIED|部分|
|DB-P0-2 L75–88|连接与统计|[storage](issues/01-storage.md)|查生效设置与统计表，区分现状与历史|NOT VERIFIED|未证|
|DB-P0-3 L89–101|缓存边界|[storage](issues/01-storage.md)|读表职责和备份组成，不能从容量推出锁等待|NOT VERIFIED|未证|
|DB-P1-1 L102–112|单行读写|[storage](issues/01-storage.md)|比较目录、结果与明细访问粒度，区分单行与热读|NOT VERIFIED|部分|
|DB-P1-2 L113–128|导入失效|[storage](issues/01-storage.md)|按事件核对触发器与表达式，不能按总数推单次成本|NOT VERIFIED|未证|
|PERF-P0-1 L129–141|发布事务|[release](issues/02-release.md)|比对一次发布的复用、重建、实际写路径|NOT VERIFIED|部分|
|PERF-P0-2 L142–153|发布日志|[release](issues/02-release.md)|量行长和输出点，区分序列化与阻塞|NOT VERIFIED|成立|
|PERF-P0-3 L154–166|分析请求|[surface](issues/03-surface.md) + coordinator|直达阶段总结→模式分析，分 GET、写入、取消和就绪|NOT VERIFIED|成立|
|PERF-P1-1 L167–178|目录请求|[surface](issues/03-surface.md) + coordinator|交易库首屏→标的→回合→统计→列表，分别计数与字节|NOT VERIFIED|部分|
|PERF-P1-2 L179–194|OCR 资源|[release](issues/02-release.md)|比对发布件同名文件哈希、压缩变体与实际加载|NOT VERIFIED|部分|
|PERF-P1-3 L195–209|列表窗口|[surface](issues/03-surface.md) + coordinator|两种浏览视图登记行数、DOM 和交互风险|NOT VERIFIED|部分|
|UX-P0-1 L210–220|分析范围|[surface](issues/03-surface.md) + coordinator|全账户→阶段总结→模式分析，对照组、币种、分母和全局范围|NOT VERIFIED|部分|
|UX-P0-2 L221–231|成交顺序|[surface](issues/03-surface.md) + coordinator|直接进入列表→点日期→重载，对照方向、首尾和提示|NOT VERIFIED|部分|
|UX-P0-3 L232–242|账户身份|[storage](issues/01-storage.md) + coordinator|首页、交易库、分析核对选项同名与别名，禁止猜主子关系|NOT VERIFIED|反证|
|UX-P1-1 L243–252|数据筛选|[surface](issues/03-surface.md) + coordinator|导入、行情、健康、索引切换，核对筛选显示、作用域与正文位置|NOT VERIFIED|成立|
|UX-P1-2 L253–264|复盘返回|[surface](issues/03-surface.md) + coordinator|直达队列→寻找返回→核对空草稿与真实错误，区分入口|NOT VERIFIED|部分|
|UX-P1-3 L265–280|地址与地标|[surface](issues/03-surface.md) + coordinator|根入口稳定后数 URL 字符，策略切到我的实验后核对 AX 与 DOM|NOT VERIFIED|部分|
|VIS-P0-1 L281–292|散点与表格|[surface](issues/03-surface.md) + coordinator|模式分析检查边缘点、线宽、表格及键盘等价入口|NOT VERIFIED|部分|
|VIS-P0-2 L293–303|窄屏导航|[surface](issues/03-surface.md) + coordinator|390 直达首页、交易库、策略，比较导航、正文宽度与折行|NOT VERIFIED|成立|
|VIS-P1-1 L304–314|下拉方向|[surface](issues/03-surface.md) + coordinator|策略版本发布与其他页对照，区分排序方向和展开提示|NOT VERIFIED|部分|
|VIS-P1-2 L315–328|首页层级|[surface](issues/03-surface.md) + coordinator|检查持仓占位、切换层级、口径图标可辨性|NOT VERIFIED|部分|
|VIS-P1-3 L329–346|指标语义|[surface](issues/03-surface.md) + coordinator|按标的、按回合、统计对照列头位置、胜率符号、刻度和标记|NOT VERIFIED|部分|
|ARCH-P0-1 L347–357|工作树|[release](issues/02-release.md)|核对当前、来源、部署与本地远端跟踪引用|NOT VERIFIED|反证|
|ARCH-P0-2 L358–368|模块边界|[release](issues/02-release.md)|查查询参数、分包和历史恢复的真实依赖|NOT VERIFIED|部分|
|ARCH-P1-1 L369–379|原型暴露|[release](issues/02-release.md)|检查生产条件及可访问性，区分源码和产物|NOT VERIFIED|反证|
|ARCH-P1-2 L380–392|样式边界|[release](issues/02-release.md)|逐文件统计与入口依赖，不以行数推下载成本|NOT VERIFIED|部分|

## 首批设计补充

[分析范围决议](comments/04-scope/20261229T155916Z-resolution.md)与[首批修复设计](UX-REPAIR.md)对应分析范围、账户身份、成交顺序、指标表达、复盘返回、数据筛选和日志七行。保留既有基线与未验状态，新增合成样例只作预期值。
