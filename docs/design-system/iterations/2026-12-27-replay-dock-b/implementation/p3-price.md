# 第三期 · 计划价格与历史快照

触发 D08、G06、P07、P09。主控在隔离库 price 使用真实 Chrome，1440×900，真实鼠标和键盘，已拦截外网。覆盖表、前置阶段及排除范围见[总表](DESIGN-COVERAGE.md)。[读库和拖动](../../../../../.data/b-impl/p3/inspect.mjs) · [断言](../../../../../.data/b-impl/p3/price/verify.mjs)。同名 JSON 有控件、可访问树、事件、API；-db.json 是数据库读数，-during.png 是拖动中。

- D08 持仓原[未展开](../../../../../.data/b-impl/p3/price/base/targetFocus.png)，仅打开 details 后[焦点仍在屏外](../../../../../.data/b-impl/p3/price/base/auto0.png)，入场 Y=1748。二次修正只滚动侧栏，点[入场](../../../../../.data/b-impl/p3/price/base/fix0.png)、[止损](../../../../../.data/b-impl/p3/price/base/fix1.png)、[目标](../../../../../.data/b-impl/p3/price/base/fix2.png)分别是 Y=421、420、420。第一次从关栏打开，后两次先主动收起修订。页面 scrollY 均为 0，主图 1076×788，未挪动回放控制。
- P07 第 2 回合持仓切换至第一张入场前留存。[原版绑定](../../../../../.data/b-impl/p3/price/base/oldFix-link.json) 与[快照现场](../../../../../.data/b-impl/p3/price/base/oldFix.png)均为 175 / 180 / 160。只读的[入场](../../../../../.data/b-impl/p3/price/base/oldFixlock0.png)、[止损](../../../../../.data/b-impl/p3/price/base/oldFixlock1.png)、[目标](../../../../../.data/b-impl/p3/price/base/oldFixlock2.png)逐一拖动均未改库，[返回工作图](../../../../../.data/b-impl/p3/price/base/oldFixreturn.png)恢复 175 / 179 / 160。草稿版本均为 76。G06 原[持仓过程误标](../../../../../.data/b-impl/p3/price/base/old1.png)修成入场前判断，行情只到 02-09 收盘，无可见成交。可访问名称只读为查看计划。
- P09 预算引用 2023-01-11 收盘，02-09 观察位置不允许用该预算改写。[拖动拒绝](../../../../../.data/b-impl/p3/price/base/dragStop.png)，数据库 76 不动。确认事后看完行情，打开修订将止损改为 178，[草稿版本 78](../../../../../.data/b-impl/p3/price/base/retryBudget-db.json)，初始 180 和此前冻结的 179 不变。原错误有重复句号，切到事后仍然显示，[已保留失败现场](../../../../../.data/b-impl/p3/price/base/retryPost.png)。

第 5 回合持仓修订按下表顺序操作，另用第 2 回合止损核对取消与非法。所有合法操作分别等待保存，比较图上线、侧栏输入、数据库修订，冻结版本不变。单位为 USD。

|计划线|Esc 后、错误回滚后|合法拖动后|精确输入后|
|---|---|---|---|
|止损|[179](../../../../../.data/b-impl/p3/price/base/cancelStop.png)、[179](../../../../../.data/b-impl/p3/price/base/invalidStop.png)|[158.8642 → 160.84](../../../../../.data/b-impl/p3/price/base/shortUp.png)|[158.5](../../../../../.data/b-impl/p3/price/base/shortType-db.json)|
|入场|[153.6](../../../../../.data/b-impl/p3/price/base/shortEsc0.png)、[153.6](../../../../../.data/b-impl/p3/price/base/shortBad0.png)|[153.6 → 152.1571](../../../../../.data/b-impl/p3/price/base/shortGood0.png)|[153.2](../../../../../.data/b-impl/p3/price/base/shortType0-db.json)|
|目标|[147.5705](../../../../../.data/b-impl/p3/price/base/shortEsc2.png)、[147.5705](../../../../../.data/b-impl/p3/price/base/shortBad2.png)|[147.5705 → 145.8997](../../../../../.data/b-impl/p3/price/base/shortGood2.png)|[147.2](../../../../../.data/b-impl/p3/price/base/shortType2-db.json)|

[重进持仓修订](../../../../../.data/b-impl/p3/price/base/shortRead.png)及[数据库](../../../../../.data/b-impl/p3/price/base/shortRead-db.json)第 23 版均为 153.2 / 158.5 / 147.2。切入场前锁定，分别拖[入场](../../../../../.data/b-impl/p3/price/base/freeze0.png)、[止损](../../../../../.data/b-impl/p3/price/base/freeze1.png)、[目标](../../../../../.data/b-impl/p3/price/base/freeze2.png)，始终保留 153.6 / 157.5719 / 147.5705。不揭示新成交，截止是 04-04 收盘。[1280 复测](../../../../../.data/b-impl/p3/price/base/compactFocus1.png)止损栏 Y=371。

第 7 回合原始计划超出价格范围。在[更多绘图工具](../../../../../.data/b-impl/p3/price/base/fitControl.png)选择[显示计划价格](../../../../../.data/b-impl/p3/price/base/afterFit.png)，纵轴扩容以容纳价格，横向仍 150 根、6.43 px/根。入场前直接拖动[100 → 103.1037](../../../../../.data/b-impl/p3/price/base/entryMove.png)后[精确输入 101](../../../../../.data/b-impl/p3/price/base/entryType-db.json)，更新初始草稿，观察位置不推进。

[第 2 回合重载](../../../../../.data/b-impl/p3/price/base/freshBudget-db.json)及[持仓表单](../../../../../.data/b-impl/p3/price/base/budgetRead1.png)均为 178。重新尝试[拒绝且恢复](../../../../../.data/b-impl/p3/price/base/rejectFuture.png)后[切阶段](../../../../../.data/b-impl/p3/price/base/clearNotice.png)没有旧错误残留。

[第 7 回合重新进入](../../../../../.data/b-impl/p3/price/base/fitReload.png)确认 101 保留。超出画面时[帮助文字](../../../../../.data/b-impl/p3/price/base/fitHint.png)已指向左侧更多绘图工具，[再显示](../../../../../.data/b-impl/p3/price/base/fitAgain.png)可以看到计划价格。第 5 回合点击止盈后[定位输入框](../../../../../.data/b-impl/p3/price/base/scrollTarget.png)，[内部滚动 1478](../../../../../.data/b-impl/p3/price/base/scrollTarget-geometry.json)。滚轮上移可[看全开头](../../../../../.data/b-impl/p3/price/base/scrollHead.png)，[内部归零](../../../../../.data/b-impl/p3/price/base/scrollHead-geometry.json)，窗口滚动值始终 0。上方非当前内容在内部滚动时出屏属预期。
