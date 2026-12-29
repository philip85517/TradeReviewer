# 发布、资源和工程基线复核

**最重要的修正**是首页曾有 27.26 秒慢发布，但该样本的日表插入循环按当前代码应为零次。日志确实积累大量诊断数据。先减少诊断负担并测完整发布，再决定优化哪段。另有一个重复的 WASM 文件，尚无证据表明首屏下载了两遍。当前工作树已对齐部署。

## 边界

2026-12-29 13:24–13:27 UTC。依据[范围矩阵](../DESIGN-COVERAGE.md)和原文行号，部署根为原文的 TradingReview，current 指向 releases/20261229T090018Z-b8c4a093e7。只读检查，不构建、重发、写库、清理或测压。发布清单及抽查部署件中的构建入口、首页存储、Worker、启动器、根页、预览页、交易页、全局样式和 OCR 引擎九份源文件与本树逐字节一致。日志是部署路径上累积的文件，无逐行 Git 标识。基于本版的写入推演与历史 SQL 实测分开。

## 首页慢发布与复用（PERF-P0-1，原文 129–141）· 耗时成立，重写归因被代码反证

- 日志 service-3022.log 第 147 行 JSON 同一条记录，读 1,175.32、计算 6,470.80、persist 19,614.65、总计 27,260.77 ms，objects 阶段 2,516.13 ms，复用 301、构建 0。scopes、rebuiltScopes、reusedScopes 均 32，dailyRows 为 137,088。
- [构建入口 L25–37](../../../scripts/home-build-entry.ts#L25)关闭 buildRelease 的提前复用，先计算 result，再构造完整首页和 prepared。rebuiltScopes 与 dailyRows 取自 result，reusedScopes 取自 prepared。[复用判定 L171–184](../../../app/lib/home/store.ts#L171)按已发布版本和内容分组，命中者移入 reuse。32 个范围全部命中时，prepared.scopes 为空。[写入 L212–248](../../../app/lib/home/store.ts#L212)对 reuse 只建范围引用，日表插入只遍历剩余范围。删除日表在[过期回收 L109–141](../../../app/lib/home/store.ts#L109)，且需无引用。该样本按此路径推得 0 条新增日行，未直接跟踪历史 SQL。
- persistMs 从 buildRelease 返回开始计，包括 buildFullRelease、内容比对、stage 与 publish。[预计算与分区 L259–274](../../../app/lib/home/store.ts#L259)、[模块校验写入 L11–25](../../../app/lib/home/full-persistence.ts#L11)与[财务分区 L399–419](../../../app/lib/home/full-store.ts#L399)在复用时仍执行。后者的 BEGIN IMMEDIATE 覆盖部分计算，值得单测持锁。对象缓存命中也包括[取数和恢复 L269–293](../../../app/lib/home/builder.ts#L269)。未证实持锁 19.61 秒或耗在哈希。
- 建议在隔离库逐个核对无变化、单一变化、冷重建。先比完整金额、分母、范围成员、证据和截止值，再记录 computedScopes、reusedScopes、stagedScopes、actualDailyInserts、完整投影、分区、提交、锁等待与 GC，各自分时。复用数加新写范围数等于总范围数，无变化新增日行须为 0。仅在剖析后确定改法和耗时门槛。

## 发布日志（PERF-P0-2，原文 142–153）· 膨胀成立，单行数值与进程归因需改

按原始字节 splitlines，不含行尾。快照 SHA-256 为 `06b4d1ebeb5d7e11d2a464b9c26fe1013708f9a9efd619e0cd5c3954a36ac649`。全文件 149 行、83,030,283 B，其中 35 行含“首页结果已发布”，合计 83,009,711 B，单行 2,370,112–2,372,781 B。第 147 行长 2,372,767 B，其中四个非空诊断数组各 328 条，紧凑重编码分别约 609、575、585、602 kB。当前样本不支持 14.2 MB/行，也不支持单一数组解释全部体积。

[服务启动 L248–250](../../../scripts/start-local.mjs#L248)分开启动首页 Worker 和 Web。[Worker L65–69](../../../scripts/home-worker.mjs#L65)收到子进程结果再整体序列化，此时构建计时已结束。不能从日志长度推出 Web 主线程被阻塞。[原生部署 L226–233](../../../scripts/deploy-native-runtime.mjs#L226)追加打开同一文件，未见该路径内轮转，系统外置策略未验证。建议在子进程发送前汇总限制字段，失败保留分段、错误分类、关联 ID 和计数，默认不输出原始诊断。成功和失败样本均查 UTF-8 字节、隐私和轮转后写入新文件，单行 <4 KiB 可作候选预算。另测 IPC、序列化、并发 Web 延迟与 24 小时增量，不承诺删除旧日志。

## 构建、OCR 与保留（PERF-P1-2，原文 179–194）· 重复文件成立，首屏和回收收益未证

- 对部署路径运行 du -sk，dist/client 为 197,296 KiB，约 192.7 MiB。app/releases 有 5 份，合计 8,432,628 KiB。数据库 backups 可见部分 8,754,588 KiB，两处子目录权限拒绝，合计只作下界。当前 release 已在 releases 内，目录统计不代表 APFS 可释放空间。[发布保留 L982–984](../../../scripts/deploy.mjs#L982)有默认值 5，[容器备份 L58、L175–185](../../../deploy/ops/backup-db.sh#L58)有保留期，不能直接套到本机部署库备份。所有回退与备份均保护，未执行任何清理。
- current/dist/client 的 ocr/ort/ort-wasm-simd-threaded.jsep.wasm 和 assets/ort-wasm-simd-threaded.jsep-C887KxcQ.wasm 各 25,014,754 B，SHA-256 同为 `2e0a3d0e3f6b7c13ecfaba38c13691fd19c9ed470e72f9d7d8416ca59ab6dbcd`。assets 的 gz、br、zst 合计 14,369,347 B。另三种静态变体各有不同哈希。构建 manifest 将 10,473,426 B 的 dist-8-65QJQd.js 与 11,341,486 B 的 worker-entry-C9UNuyOJ-EhIzhVdm.js 分别映射至 PaddleOCR 主模块和 worker，不能认定两个 JS 整体重复。构建告警未重跑。
- [OCR 引擎 L141–160](../../../app/lib/import/screenshot/ocr-engine.ts#L141)已有动态 import 和 /ocr/ort/ 路径，发布件的 ort.bundle.min-JclugZmH.js 也引用带哈希文件。先以浏览器分别记录未导入、实际导入、回退时请求与解码结果，再验证单一寻址。压缩副本和网络传输分开比较，必须保留目标环境可用性，55 MB 总预算尚无充分依据。

## 版本偏差（ARCH-P0-1，原文 347–357）· 来源树成立，本树不适用

git rev-list --left-right --count main...origin/master 为 0 / 250。来源树 HEAD 与本地 main 同为 9ab6398245。当前 detached HEAD、本地 origin/master 引用和部署 app/current/release.json 的 fullcommit 均为 5cf4baf80f065500808fecf97bf38e930212079b。未联网更新远端引用。实施前再次对照目标基线即可，无需为复核重建分支或清理 main。

## 交易路由（ARCH-P0-2，原文 358–368）· 共享入口成立，五模块映射有误

[入口 L19–36](../../../app/trades/page.tsx#L19)和[解析 L11–49](../../../app/trades/trades-url.ts#L11)将 view=insights/data/settings 交工作区，simulation 另行处理。mode=queue 属于[浏览状态 L108–114、L255–259](../../../app/components/library/live-browse-url.ts#L108)，对应[按回合浏览 L543–550](../../../app/components/library/library-header.tsx#L543)，不能无条件重定向到独立复盘页。[共享组件 L6–9、L96–101、L506–508](../../../app/components/trade-review-workspace.tsx#L6)有静态依赖、动态加载和返回状态。没有证据证明 query 写法本身造成串台。先列直达、前进后退、回合勾选、草稿恢复和分包实测，再决定是否调整 URL。

## 生产原型（ARCH-P1-1，原文 369–379）· 源码存在，生产入口开放被反证

策略原型目录 wc -l 合计 9,068。根页[第 20–41 行](../../../app/page.tsx#L20)仅在非生产环境导入。[预览页第 5–7 行](../../../app/library-preview/page.tsx#L5)生产环境调用 notFound。协调者在同版隔离服务 localhost:60316 以 GET 核验，/library-preview 为 404，/?prototype=strategy&variant=A 与 /?prototype=strategy-create&variant=A 均 307 至 /home 并保留查询。dist/client 和 dist/server 未压缩 JS、MJS、CSS、JSON 搜索 strategy-prototype、creation-prototype、running-prototype 均零命中，字符串搜索不能排除内联。manifest 确有独立预览夹具 assets/preview-fixture-Ckwqzktg.js（7,411 B）。只针对已证明的产物依赖评估隔离，保留开发用途，未证首屏加载或编译收益。

## 样式与大文件（ARCH-P1-2，原文 380–392）· 规模成立，影响未量化

git ls-files app db scripts worker 中 .ts/.tsx/.mjs/.js/.jsx/.css，排除路径含 .test. 或 .spec.，按换行数共 1,037 个文件、207,689 行，30 个超过 1,000 行，含原型。CSS 31,473 行。[根布局 L8](../../../app/layout.tsx#L8)的[全局入口 L1–8](../../../app/globals.css#L1)直接引入六个 app/styles 文件共 6,903 行，依导入次序为 1,125 / 1,144 / 1,211 / 1,128 / 1,138 / 1,157。31,473 行是整个样本中的 CSS 总量。先核首屏实际压缩传输、跨页覆盖和样式冲突，按职责和变更风险选单一边界。同态视觉、焦点、返回和绘图行为分别对照，不把行数降幅计为性能收益。
