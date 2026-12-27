# P4 图形工具、文字浮层和绘制
State: open
Status: implemented-awaiting-main-review
Assignee: ink_b
集成负责人 main
Blocked by: 01-core

## Scope / What to build

chart/drawing-canvas、drawing-toolbar、drawing-layers-panel、绘图专用 CSS 与对应测试，绘图模型和捕获另约定。保持原事件接口。限定复盘 B，禁止改其他任务文件、使用真实库、远推或派生子代理。共用组件保留其他调用路径。

## Refs

[版本及逐行要求](../DESIGN-COVERAGE.md) · [设计](../../README.md) · [状态](../../STATE.md) · [门槛](../../ACCEPTANCE.md)。原图相对正式设计 reference/。逐项 D01 D02 D03 D04 D05 D06 D07 D08 D09 R09。按矩阵逐行读取图和对应源码。沿用原流程，授权差异仅设计中明确的产品适配。

## 验收标准与反例

- [ ] 实现最小范围后走真入口，按矩阵检查动作、预期及失败边界。不得跳转或提前揭示。
- [ ] 比对同状态图与尺寸，写入经隔离库重进重载，先小样本后扩大。无写入说明理由。
- [ ] 留功能、数据、视觉三组证据及未验项，main 独立验收，visual 复核。未覆盖不标通过。

## 验收证据

### 组件小样本自验（ink，未替代 main 验收）

- 已实现：选中图形附近单一编辑条（六色、1–4px、实/虚线、锁定/解锁、删除），位置在真实绘图区内夹紧，不参与图表尺寸测量。
- 已实现：文字编辑条保留跟随/自由、字号 12/14/16/18/20/24/32、六色快捷色、宽度明确显示 px、背景和原生颜色输入；编辑仍支持 Enter 换行、⌘/Ctrl+Enter 完成、Esc 取消。
- 已实现：连续拖动仍使用 RAF 合并预览并在 pointerup 单次提交；取消/失捕获不提交半成品。创建手势现在有明确的两条路径：按下拖出至少 4px 后松手提交一根线；第一次单击只保留未完成锚点，第二次单击在不同锚点提交一根线；同点再次单击仍等待，不生成零长线；Esc、pointercancel、失捕获清掉未完成锚点且不落库。
- 已实现：`DrawingLayersPanel` 提供宿主拥有的可选 `onClose`，面板焦点内 Esc 只关闭当前层面板，不越级改变回放状态。
- 已修复：真实入口选中线条时编辑条由 360px 多控件横向溢出改为原型的紧凑单按钮宽度循环（1–4px）和单按钮实/虚线切换，默认 344px 并按绘图区宽度夹紧；窄绘图区低于 300px 时自动换为两行，避免锁定/删除落到画布外。文字编辑卡增加 `min-width:0/max-width:100%`，窄屏样式栏保持卡内横向可滚动；绘图 More 菜单增加 viewport 上限，避免边缘溢出。
- 已实现：`DrawingToolbar` 增加可选 `onToggleLayers`/`layersOpen`，图层入口位于 More 分隔线下、隐藏/全锁定/撤销区上方，使用图层 icon 和 tooltip；main 需将其接到实际 `layersOpen` 状态。
- 兼容：`style.lineStyle?: "solid" | "dashed"` 与字号 20 均为可选新增字段；旧绘图无字段时维持实线和原字号行为。需按项目数据库策略由 main 在交付时记录数据格式影响。
- 测试：定向 4 files / 49 tests passed；完整绘图范围 `npx vitest run app/components/chart/drawing-layers-panel.test.tsx app/components/chart/drawing-canvas.test.tsx app/components/chart/drawing-canvas.recall-review.test.tsx app/components/chart/drawing-toolbar.test.tsx app/lib/chart/drawings.test.ts` → 5 files / 69 tests passed；覆盖编辑条线宽循环、实/虚线、图层入口、趋势线拖动/两次点选、同点二次点击不落库、Esc 取消未完成锚点。
- 类型：`npm run typecheck -- --pretty false` passed。

待 main：接入 `DrawingToolbar onToggleLayers` 与 `DrawingLayersPanel onClose={() => setLayersOpen(false)}`，从真实入口验收 D01–D09/R09，复核参考图同视口视觉和保存/回放边界；本票未执行浏览器、真实库、截图捕获或整页验收。

### 前端控件与视觉空间审计（ink 子范围）

- 触发：本票修改绘图按钮、画布点选/拖动、图层 Esc 和编辑浮层；按 `docs/agents/frontend-control-audit.md` 记录。
- 已检查源码/组件状态：绘图工具按钮与 tooltip、选中图形浮层颜色/线宽/实虚线/锁定/删除、文字编辑栏、图层面板 Esc、拖动与取消路径；组件合成事件证据见上述 69 个定向测试。
- 覆盖边界：真实 DOM/AX、鼠标/键盘浏览器动作、before/during/after 几何、参考图同态截图、保存/返回/reload 和关键断点均由 main 在整页真入口验收；本票为 `NOT VERIFIED`，不把组件测试升级为 UI 通过。

### 第四期主控复验

[逐行样本及原图](../DESIGN-COVERAGE.md) · [实施及剩余条件](../ACCEPTANCE.md#第四期最终复查)。整页仍待人测与实机验收。
