# P7（28）编辑条锁定/删除图标：独立静态视觉复核

复核人：view4（未参与实现）。本报告只作直接看图的视觉对照，不代签点击功能、持久化、动画、键盘焦点、真实读屏或触摸输入。

## 冻结条件与范围

- 规格/范围：`.scratch/b-impl/DESIGN-COVERAGE.md` 第七期 28；工单 [`28-icons.md`](issues/28-icons.md)。本期只看编辑条的锁定、解锁和删除图标及其状态，不扩展到其它绘图命令。
- 参考：[`draw-open.png`](../reference/draw-open.png)（开左栏）、[`draw.png`](../reference/draw.png)（收左栏）。参考图的旧标签为“实际成交 / 模拟分仓”；本期正式方案明确沿用当前的“成交明细 / 决策记录”，因此不把标签差异列为 P7 缺陷。
- 实际证据：`.data/b-impl/p7/full/` 的 1440×900 `selected/moving/cancel/locked/blocked/relocked/unlocked/deleted/undo/closed` 以及 1080×800 `small/smallopen/smalllock/smallunlock`；旧偏左证据为 [`actual/selected.png`](../../../../../.data/b-impl/p7/actual/selected.png)。所有截图均直接打开比对，未启动服务。
- 环境边界：截图像素尺寸如上；截图未记录浏览器缩放/DPR，不能据像素尺寸反推 CSS/DPR。数据均为 FB 日线、密度 200；开栏时主图从 x=284 开始，底栏保持在视口内。
- 排除：真实点击/删除阻断/撤销链、保存和重载、AX/读屏、键盘/触控、动效中间帧均 `NOT VERIFIED`；本报告只判断截图中已经呈现的静态状态与层级。

## 结论

**最终 `full` 批次在本期图标视觉范围内 PASS。** 1440×900 开栏/收栏和 1080×800 开栏/收栏中，锁、解锁、删除图标均在各自 34×36 按钮框内居中，工具条没有越出主图、价格轴或底栏；锁定态能看出锁定高亮、删除禁用变暗，解锁后两者恢复可辨。拖动中工具条隐藏、取消/撤销后恢复，删除后对象和工具条消失，均未造成主图或底栏回流。

旧的 [`actual/selected.png`](../../../../../.data/b-impl/p7/actual/selected.png) 保留为历史 FAIL：锁/删除 glyph 相对按钮框向左约 5px（同批 `actual/small*` 也有同样偏移）。最终 `full` 的 `selected/small*` 已修正为居中，不能用新证据抹除旧失败。

## 逐状态直接所见

| 状态 | 直接观察 | 静态视觉结论 |
| --- | --- | --- |
| 选中、拖动、取消 | [`full/selected.png`](../../../../../.data/b-impl/p7/full/selected.png) 的蓝色趋势线、白色端点和编辑条都在图表层；[`full/moving.png`](../../../../../.data/b-impl/p7/full/moving.png) 拖动中编辑条隐藏，线仍在图内；[`full/cancel.png`](../../../../../.data/b-impl/p7/full/cancel.png) 选中层和编辑条回归 | PASS；拖动态未留下悬浮条或底栏遮挡 |
| 解锁态图标 | `selected/cancel/undo/closed` 的锁为开锁 glyph、删除为 trash glyph；两者在 34×36 按钮框中心，和 [`draw-open.png`](../reference/draw-open.png) 的图标形态/顺序同态 | PASS |
| 锁定与禁删 | [`full/locked.png`](../../../../../.data/b-impl/p7/full/locked.png) 与 [`full/blocked.png`](../../../../../.data/b-impl/p7/full/blocked.png) 中锁图标高亮、删除图标变暗但仍在原位；趋势线与编辑条仍清晰，没有“禁用后消失”或布局跳动 | PASS（视觉状态）；是否真的阻断删除不由截图签收 |
| 重新锁定、解锁 | [`full/relocked.png`](../../../../../.data/b-impl/p7/full/relocked.png) 保持锁定视觉；[`full/unlocked.png`](../../../../../.data/b-impl/p7/full/unlocked.png) 恢复开锁 glyph 与可辨删除 glyph，编辑条宽度/位置不变 | PASS（视觉状态）；状态链未签收 |
| 删除、撤销、收栏 | [`full/deleted.png`](../../../../../.data/b-impl/p7/full/deleted.png) 中趋势线和编辑条均消失，图表、侧栏、底栏仍完整；[`full/undo.png`](../../../../../.data/b-impl/p7/full/undo.png) 恢复线、端点和编辑条；[`full/closed.png`](../../../../../.data/b-impl/p7/full/closed.png) 收栏后主图占满，编辑条仍在图层内 | PASS（静态呈现） |

## 1080×800 断点

- [`full/small.png`](../../../../../.data/b-impl/p7/full/small.png)：收栏时编辑条位于主图上方，锁和删除均在按钮框内；底栏单行可见，无裁切。
- [`full/smallopen.png`](../../../../../.data/b-impl/p7/full/smallopen.png)：左栏宽度约 240px，图表从 x=284 开始；编辑条完整落在主图内，右端与价格轴/视口保持间距。
- [`full/smalllock.png`](../../../../../.data/b-impl/p7/full/smalllock.png) 与 [`full/smallunlock.png`](../../../../../.data/b-impl/p7/full/smallunlock.png)：锁定高亮/删除变暗和解锁恢复均保持图标中心、按钮尺寸、工具条宽度不变；无窄屏专属溢出或重叠。

## 旧偏左证据与修后对照

- 历史 [`actual/selected.png`](../../../../../.data/b-impl/p7/actual/selected.png) 直接看图可见锁/删除 glyph 偏向按钮左侧；其 `.details` 记录按钮框 x=1055.97/1091.97，而 glyph 内框 x=1060.97/1096.97。
- 修后 [`full/selected.png`](../../../../../.data/b-impl/p7/full/selected.png) 的相同按钮框保持不变，glyph 内框为 x=1065.97/1101.97，位于 34px 框内的中心位置；1080 的 [`full/small.png`](../../../../../.data/b-impl/p7/full/small.png) 同态修正，未见旧偏左复现。
- 这组几何记录只辅助解释直接看图所见，不能替代真实交互或可访问性检查。

## 问题与边界

| 问题 ID | 严重度 | 证据 | 结论 |
| --- | --- | --- | --- |
| P7-V01（历史） | P2（已修后复验） | [`actual/selected.png`](../../../../../.data/b-impl/p7/actual/selected.png)；对照 [`full/selected.png`](../../../../../.data/b-impl/p7/full/selected.png) | 旧版锁/删除 glyph 在按钮内向左约 5px；`full` 及窄屏状态已居中，当前视觉不再复现。保留旧 FAIL。 |

未覆盖的真实动作、焦点环、键盘路径、读屏名称、持久化/回读和动画连续性均为 `NOT VERIFIED`；`.details` 中的“锁定图形/解锁图形/删除趋势线”只能作为辅助名称记录，不能代替读屏验收。当前 PASS 仅适用于第七期锁/删除图标的静态视觉与两档截图布局，不代表整页或功能验收通过。
