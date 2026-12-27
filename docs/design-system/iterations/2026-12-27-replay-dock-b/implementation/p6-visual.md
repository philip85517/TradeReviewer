# P6 第六期绘图呈现与编辑连续性：独立视觉复核

复核人：view4（未参与实现）
范围：`.scratch/b-impl/DESIGN-COVERAGE.md` 第六期 27c/27d、`.scratch/b-impl/p6.md`；仅作静态截图视觉比对，不代签功能、数据库、请求、动画、设备时序或读屏。

## 证据与基准

- 原型：[`draw.png`](../reference/draw.png)、[`draw-open.png`](../reference/draw-open.png)。
- 窄一档：`.data/b-impl/p6/live/` 全部指定序列，PNG 2600×1406（CSS 1300×703、DPR2），两侧栏关闭、密度选择为 200；截图顶部实际显示 178 根（6.43 px/根），底栏可见。
- 宽一档：[`match/selected.png`](../../../../../.data/b-impl/p6/match/selected.png)、[`match/closed.png`](../../../../../.data/b-impl/p6/match/closed.png) 为与原型同状态的 1440×900 复验；[`wide/`](../../../../../.data/b-impl/p6/wide) 是另一时点（04-14/买入、收盘前）的配对样本，作为布局证据，不与 04-15 16:00 原型混判。
- 最终展示：[`P6Done.png`](../../../../../.data/b-impl/showcase/P6Done.png)、[`P6List.png`](../../../../../.data/b-impl/showcase/P6List.png)、[`P6Back.png`](../../../../../.data/b-impl/showcase/P6Back.png)。

## 结论

当前版本的主图、绘图层、编辑态/拖动态工具条、底栏和侧栏开合在两档视口中均保持完整，没有发现新的主图遮挡、裁切或图层越界阻断。`earlyCancel.png` 仍保留为早期候选失败证据；当前 `postCancel.png` 已回到 `postStart.png` 的原线位，且工具条回归，和 27d 要求相符。

## 逐组看图结果

| 状态组 | 直接所见 | 视觉结论 |
|---|---|---|
| 早期候选 | [`earlyStart.png`](../../../../../.data/b-impl/p6/live/earlyStart.png) 的初始线无选中层；[`earlyHold.png`](../../../../../.data/b-impl/p6/live/earlyHold.png) 显示拖后线、端点；[`earlyCancel.png`](../../../../../.data/b-impl/p6/live/earlyCancel.png) 仍留在拖后位置并保留工具条，未回原线位 | 历史 FAIL 保留，不移作当前版本结论 |
| 当前线拖动/取消 | [`postStart.png`](../../../../../.data/b-impl/p6/live/postStart.png) 无编辑层；[`postHold.png`](../../../../../.data/b-impl/p6/live/postHold.png) 线与两个白色端点出现，编辑工具条隐藏（拖动态）；[`postCancel.png`](../../../../../.data/b-impl/p6/live/postCancel.png) 回到起始水平线，工具条恢复 | 视觉 PASS；取消后的线位、层和工具条均恢复 |
| 松手/撤销/重做 | [`postRelease.png`](../../../../../.data/b-impl/p6/live/postRelease.png) 目标线和工具条恢复；[`postUndo.png`](../../../../../.data/b-impl/p6/live/postUndo.png) 回到原位；[`postRedo.png`](../../../../../.data/b-impl/p6/live/postRedo.png) 回到目标位 | 视觉 PASS；拖动中的临时层不残留到底栏，释放后编辑层回归 |
| 文字拖动/编辑/退出/重载 | [`postTextHold.png`](../../../../../.data/b-impl/p6/live/postTextHold.png) 文字框随选中态显示，未压到底栏；[`postEdit.png`](../../../../../.data/b-impl/p6/live/postEdit.png) 编辑浮层居中落在主图下半部，未遮挡底栏；[`postExitEdit.png`](../../../../../.data/b-impl/p6/live/postExitEdit.png) 文字仍在主图内；[`postReload.png`](../../../../../.data/b-impl/p6/live/postReload.png) 重载后文字框保留 | 视觉 PASS。`postExitEdit` 中的十字线/日期牌是截图时鼠标悬停态，未作为结构缺陷计入 |
| 端点、文字取消、拖出主图 | [`edgeMoving.png`](../../../../../.data/b-impl/p6/live/edgeMoving.png) 端点拖动时线段与端点仍在画布；[`edgeReset.png`](../../../../../.data/b-impl/p6/live/edgeReset.png)、[`textReset.png`](../../../../../.data/b-impl/p6/live/textReset.png)、[`outsideReset.png`](../../../../../.data/b-impl/p6/live/outsideReset.png) 均回到主图内，工具条/选中层不越出 | 视觉 PASS；未见画布外残留或底栏覆盖 |

## 1440×900 与原型对照

- [`match/selected.png`](../../../../../.data/b-impl/p6/match/selected.png) 对 [`draw-open.png`](../reference/draw-open.png)：左交易列表宽度、图表左移、趋势线斜率、端点、工具条的相对层级均同态；列表底部“已显示 1 笔 / 持仓 15 股”可见。
- [`match/closed.png`](../../../../../.data/b-impl/p6/match/closed.png) 对 [`draw.png`](../reference/draw.png)：侧栏收起后主图占满，趋势线和工具条仍在图表层，底栏未被裁切。`P6Done/P6Back` 与该闭合布局一致，`P6List` 与开列表布局一致。
- `wide/buy.png`、`wide/selected.png`、`wide/inflight.png`、`wide/released.png`、`wide/undo.png` 提供另一收盘前时点的同一层级证据：拖动中工具条消失、释放后回归、撤销回原线位；其行情日期/交易状态不同，不能用作与 `draw*.png` 的数据像素相等比较。

## 非阻断差异记录

- P2-视觉-01：原型工具条的锁定/删除为图标按钮；实际 `postCancel`、`match/selected` 等截图显示为“锁定”“删除”文字按钮。尺寸和层级未破坏，但控件视觉密度与原型不完全一致。
- P2-视觉-02：原型开列表的两个标签为“实际成交 / 模拟分仓”；实际 `P6List.png`、`match/selected.png` 为“成交明细 / 决策记录”。交易行、列表宽度、底部计数和层次可读，差异限于标签文案/图标语义。

## 边界与未覆盖

本报告只覆盖指定截图的静态视觉：主图、K 线/均线、绘图线和文字层、端点、编辑工具条、交易列表开合、底栏和浮层遮挡。未覆盖真实交互功能、持久化正确性、动画连续帧、设备时钟/性能、触摸/触控笔、真实读屏、键盘焦点以及其他视口；这些不因本视觉结论而转为已验证。
