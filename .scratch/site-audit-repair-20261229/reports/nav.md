# 08-nav · 窄屏主导航修复报告

## 触发、版本与范围

依据 `.scratch/site-audit-repair-20261229/issues/08-nav.md`、本批 `DESIGN-COVERAGE.md` 的 VIS-P0-2 行、`.scratch/site-audit-wayfinder-20261229/UX-REPAIR.md` L76、`research/surface.md` 及 home390/strategy390/library390 历史截图，统一首页与策略页的窄屏主导航。此次检查基于当前工作树代码；未启动服务、未写数据库、未修改共享 workspace、策略 catalog 或 holdings。桌面布局及页面专用工具保留原实现。

## 修复结果

- 在 `app/components/room-navigation.tsx` 增加共享 `CompactRoomNavigation`，首页与策略页使用相同的主导航顺序、入口文案、图标和展开/收起行为，避免两套窄屏菜单继续漂移。
- 首页 `full-homepage.tsx` 挂载共享入口；`homepage-preview.css` 在窄屏隐藏左侧桌面 rail 并显示顶部主导航，保留首页的交易库按钮回调和页面内容工具。
- 策略 `strategy-home.tsx` 改挂共享入口；`strategy-home.css` 只在窄屏隐藏 AppShell rail、清除其占位并显示专用顶部入口，桌面 rail 不变，策略页其余工具不变。
- 保留编辑离开保护；菜单项在普通点击后收起并将焦点还给摘要按钮，Escape 也收起并返焦点。首页交易库动作仍调用原页面回调，没有把页面专用行为改成重复链接。

## 控件登记与验证

| 控件/旅程 | 组件证据 | 当前状态 |
|---|---|---|
| 首页/策略窄屏主导航入口 | `CompactRoomNavigation`；相同六项顺序 | PASS（组件测试） |
| 展开后的主导航项目与当前态 | `aria-current`、固定顺序、策略/首页当前项 | PASS（组件测试） |
| 首页交易库页面专用动作 | `onLibrary` 按钮回调，点击后关闭并返焦点 | PASS（组件测试） |
| 策略编辑时离开保护 | `window.confirm` 拒绝时保留菜单与页面 | PASS（组件测试） |
| Escape/收起/焦点回归 | details 键盘处理与组件断言 | PASS（组件测试） |
| 390×844/断点两侧真实渲染、1440×900 桌面不变 | 需真实浏览器截图和布局检查 | NOT VERIFIED（协调者负责） |
| 鼠标、键盘、物理触摸及无横向溢出 | 需真实浏览器独立验收 | NOT VERIFIED（协调者负责） |

执行的最小验证：

```text
npx vitest run app/components/room-navigation.test.tsx
  1 file, 4 tests passed
npx eslint app/components/room-navigation.tsx app/components/room-navigation.test.tsx app/components/home/full-homepage.tsx app/components/strategy/strategy-home.tsx
  passed
git diff --check
  passed
```

## 边界与交接

未编辑 `app/components/workspace`、策略 catalog、持仓区域或共享样式；未引入新依赖。真实浏览器、历史截图对比、断点两侧和触摸证据尚未由本工作者执行，不能据此宣称视觉或完整交互验收通过。报告不将 issue 标记为 accepted，由协调者完成独立实测并决定后续状态。
