# TradeReview V3 明暗主题

浅色使用 V3，深色沿用 TradeReview 原版样式和图表配色。工作树按原方式执行 `npm run dev`，再打开[首页](http://127.0.0.1:3333/home)、[交易库](http://127.0.0.1:3333/trades)、[复盘队列](http://127.0.0.1:3333/trades?mode=queue)或[统计分析](http://127.0.0.1:3333/trades?view=insights)。这会使用当前工作树的测试库，遵守[数据库版本规则](../../../../../../conf/DATABASE-POLICY.md)。本轮验收另用隔离副本。

- 桌面左栏的太阳或月亮在「设置」上方。紧凑宽度在导航菜单或「设置」旁，独立复盘工作区在右上角「复盘工具」里。
- 首次使用默认深色。当前浏览器按同源保存选择，同源标签页联动。浏览器阻止存储时仍能切换当前页面。主题独立于行情涨跌配色。
- 主题入口和首屏脚本见 [theme](../../../../../../app/components/theme)，色板及页面样式见 [themes](../../../../../../app/styles/themes)，复盘画布通过 [replay-palette](../../../../../../app/components/chart/replay-palette.ts) 更新已有图表。旧版独立对照工具与含交易数据的实拍仅在本机留存。

[项目开发及验证流程](../../../../../agents/development-workflow.md)
