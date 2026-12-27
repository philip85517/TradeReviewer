# 第三期 · 绘图的选取、撤销、坐标和轴线

主控使用隔离 ink 库，FB 第一回合，Chrome 159.0.8154.113，DPR 1。默认 1440×900，另测 1280×800 和 1080×800。默认桌面鼠标，Esc、Delete 与快捷键另验。排除物理触摸和实际显示器呈现延迟。全页基准见[矩阵](DESIGN-COVERAGE.md#第三期受影响动作追加)，[视觉复核](p3-visual.md)独立。

## D02 直接绘制与拖动

- [色块内部未能选中](../../../../../.data/b-impl/p3/ink/base/rrHit.png)源于可见盈亏区域与命中范围不一致。按实际绘制的最小宽度和两个色块边界统一计算。重测[盈利区](../../../../../.data/b-impl/p3/ink/base/realHit.png)、[止损区](../../../../../.data/b-impl/p3/ink/base/redHit.png)可选，[外部](../../../../../.data/b-impl/p3/ink/base/outside.png)未选中。
- 每行依次选中、按住拖移后 Esc、再拖动并保存、一次撤销、一次重做。对照每个 -data.json 的持久化图形、锚点和原始时间。取消和撤销与原图逐项相同，重做与提交相同，只有目标图形变化，回放截止不变。[浏览器读回](../../../../../.data/b-impl/p3/ink/verify.mjs) · [独立检查脚本](../../../../../.data/b-impl/p3/ink/audit.py) · [版本汇总](../../../../../.data/b-impl/p3/ink/base/five-check.json)。

|图形|原版 → 重做|选中|取消|保存|撤销|重做|
|---|---|---|---|---|---|---|
|趋势线|195 → 198|[图](../../../../../.data/b-impl/p3/ink/base/trend2-before.png)|[图](../../../../../.data/b-impl/p3/ink/base/trend2-escape.png)|[图](../../../../../.data/b-impl/p3/ink/base/trend2-saved.png)|[图](../../../../../.data/b-impl/p3/ink/base/trend2-undo.png)|[读库](../../../../../.data/b-impl/p3/ink/base/trend2-redo-data.json)|
|水平线|199 → 202|[图](../../../../../.data/b-impl/p3/ink/base/level-before.png)|[图](../../../../../.data/b-impl/p3/ink/base/level-escape.png)|[图](../../../../../.data/b-impl/p3/ink/base/level-saved.png)|[图](../../../../../.data/b-impl/p3/ink/base/level-undo.png)|[读库](../../../../../.data/b-impl/p3/ink/base/level-redo-data.json)|
|平行通道|203 → 206|[图](../../../../../.data/b-impl/p3/ink/base/channel-before.png)|[图](../../../../../.data/b-impl/p3/ink/base/channel-escape.png)|[图](../../../../../.data/b-impl/p3/ink/base/channel-saved.png)|[图](../../../../../.data/b-impl/p3/ink/base/channel-undo.png)|[读库](../../../../../.data/b-impl/p3/ink/base/channel-redo-data.json)|
|做多盈亏比|207 → 210|[图](../../../../../.data/b-impl/p3/ink/base/risk-before.png)|[图](../../../../../.data/b-impl/p3/ink/base/risk-escape.png)|[图](../../../../../.data/b-impl/p3/ink/base/risk-saved.png)|[图](../../../../../.data/b-impl/p3/ink/base/risk-undo.png)|[读库](../../../../../.data/b-impl/p3/ink/base/risk-redo-data.json)|
|文字|211 → 214|[图](../../../../../.data/b-impl/p3/ink/base/note-before.png)|[图](../../../../../.data/b-impl/p3/ink/base/note-escape.png)|[图](../../../../../.data/b-impl/p3/ink/base/note-saved.png)|[图](../../../../../.data/b-impl/p3/ink/base/note-undo.png)|[读库](../../../../../.data/b-impl/p3/ink/base/note-redo-data.json)|

## D04、R09 选择安全

[原问题](../../../../../.data/b-impl/p3/ink/base/noteWait.png)是在切换到新建工具后，旧对象仍处于选中态，提交新文字时会恢复旧编辑栏。统一工具入口后，[选中旧对象](../../../../../.data/b-impl/p3/ink/base/oldSelected.png) → [新增文字](../../../../../.data/b-impl/p3/ink/base/clearTool-add.png) → [Delete](../../../../../.data/b-impl/p3/ink/base/clearDelete-data.json)没有误删。逐一使用 [H](../../../../../.data/b-impl/p3/ink/base/guardh.png)、[P](../../../../../.data/b-impl/p3/ink/base/guardp.png)、[T](../../../../../.data/b-impl/p3/ink/base/guardt.png)和[侧栏添加](../../../../../.data/b-impl/p3/ink/base/guardSidebar.png)也未恢复旧栏。撤销新增文字后[原五个对象](../../../../../.data/b-impl/p3/ink/base/fiveAgain-data.json)仍在。

## D02、D03、C06 图层边界

[原底部横线穿过日期](../../../../../.data/b-impl/p3/ink/beforeClip/inkDock.png)。对非文本对象使用实测绘图区裁剪，旧文字卡仍按原布局，价格标签放在绘图区右缘。复核[主图](../../../../../.data/b-impl/p3/ink/base/scale200.png)、[左栏](../../../../../.data/b-impl/p3/ink/base/inkDock.png)、[1280 选中](../../../../../.data/b-impl/p3/ink/base/compactClipped.png)与[1080 左栏](../../../../../.data/b-impl/p3/ink/base/narrowDock.png)。DPR 1 的 1440 视口，底 28 和右 84 px 的绘图层[非透明像素实测](../../../../../.data/b-impl/p3/ink/base/borders.json)开合前中后均为 0。

首次[从自动纵轴开始](../../../../../.data/b-impl/p3/ink/from-auto/zoom-results.json)与按档位后的纵轴范围不同，像素不同，数据锚点相同。改为先选定 200 档后再测。200 → 180 → 220 → 200 → 左栏 → 收回，[真实图层数据](../../../../../.data/b-impl/p3/ink/base/zoom-results.json)显示 200、180、220、200、162、200 根。左栏只改变可见根数，每根保持 6.43 px。三次收栏 200 档绘图 PNG 的 SHA-256 同为 9cab108d…，五图的锚点不变。[脚本](../../../../../.data/b-impl/p3/ink/zoom.mjs)比较的是透明绘图层。K 线自身几何和独立像素检查见[首期](ACCEPTANCE.md)。

## 色块拖动追加采样

小样先[移开](../../../../../.data/b-impl/p3/ink/base/quick00.png)再[原路返回](../../../../../.data/b-impl/p3/ink/base/quick01.png)，确认实际拖动。沿用首期 60 Hz [采样](../../../../../.data/b-impl/p3/ink/rr.mjs)，从盈利色块内开始，每组 10 次，每次 14 个受信任指针移动。保存中由隔离浏览器延迟一次 PUT。每组 140 个移动事件，抬手后编辑栏均恢复。两组[统计](../../../../../.data/b-impl/p3/ink/frames)如下，单位为毫秒。

|状态|帧数|帧间隔 P95 / 最大|超过 33.4|移动至画布清理 P95|松手至浮栏恢复最大|
|---|---:|---:|---:|---:|---:|
|[空闲](../../../../../.data/b-impl/p3/ink/base/idleRR.json)|136|16.8 / 16.8|0|4.0|49.4|
|[保存中](../../../../../.data/b-impl/p3/ink/base/busyRR.json)|134|16.8 / 16.8|0|3.8|60.6|

最终[已保存](../../../../../.data/b-impl/p3/ink/base/settleBusy-data.json)第 230 版，原五图逐项还原，另有触发延迟保存的水平线。仅计 rAF 与画布调用，实际像素呈现时延仍待验证。
