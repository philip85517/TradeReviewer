# 83-SET 领域样本核对

范围限定为 `app/lib/reviews/review-summary.test.ts` 的纯函数链路：范围解析、回合去重、阶段总结与筛选结果。未修改产品或库实现，也未把本报告当作页面/集成验收。

## 独立预期与实际结果

| 样本 | 独立预期 | 实际结果 |
| --- | --- | --- |
| 五回合 `a`–`e`（含重复展示的 `a`） | 5 个回合，4 个已平仓有效，`e` 因未平仓排除；CNY `100 - 45 + 72 = 127`；原币保留 CNY `100`、HKD `-50`、USD `10` | 纳入键为 `a,b,c,d,e`，去重后长度 5；`episodeCount=5`、`trustedClosedCount=4`、`netPnl=127`；排除键 `e`，原因 `未平仓` |
| 两个收益率分母 | 有效样本分母 4；非持平分母 3；盈利 2、亏损 1、持平 1 | `wins=2`、`losses=1`，由 `trustedClosedCount - wins - losses` 得持平 1；测试显式锁定分母 4/3，未把持平误算为亏损 |
| 原币/参考币 | HKD 参考应为 `100/0.90 - 50 + 10*7.20/0.90 = 141.11`；无 FX 时总额未知但保留原币小计 | HKD `141.11`；缺 USD FX 时 `netPnl=null`、`convertedCount=3`、`missingCurrencies=["USD"]`；原币小计不被抹除 |
| 无成本且真实为零 | 丁回合净额为 `0`，费用为 `0`，仍是有效样本；不显示为缺失或亏损 | `episodeIds=["d"]`、`trustedClosedCount=1`、`netPnl="0"`、`fees="0"`、`wins=0`、`losses=0` |
| 费用/成本不可信 | 即便载荷带有 `999` 净额和 `99` 费用，`pnlAvailable=false` 的回合不得进入净额或费用总计，并应保留原因 | 总计仍为可信行的 `netPnl=15`、`fees=3`；`untrusted` 排除原因为 `净盈亏不可核实`，与未平仓 `open` 分开记录 |
| 来源冲突 | 同一回合的入口声明为 live，但执行证据带模拟运行标记时不进入 live；应可在 unknown 范围追溯 | live 纳入键为空，`trustedClosedCount=0`；unknown 纳入键为 `conflict`，`netPnl=10`，无静默排除 |
| TradingView 归一 | 规范 TradingView 账户跨来源显示名与来源运行名仍归入规范账户范围，业务范围不按旧运行切碎 | 规范账户 scope 的 `simulationRunId=null`；纳入键为 `migrated-tv`，有效 1、净额 `10`，无排除项；改显示名不改变 scope ID |
| 旧模拟运行 | 运行 `r` 只纳入 `sim`；不存在的 `other` 运行为空，不能串入 live 或别的模拟运行 | `r` 的纳入键为 `["sim"]`、有效 1、净额 `10`；`other` 纳入键 `[]` |

## 定向验证

执行：

```text
npm run test:isolated -- --estimated-bytes 200000000 --max-bytes 700000000 --min-free-bytes 10000000000 -- /bin/bash -c 'npm run test:unit -- app/lib/reviews/review-summary.test.ts'
```

结果：PASS（隔离资源正常回收，未运行全仓测试）。本轮仅增加上述纯函数样本断言与本报告；未发现需要修改产品/库实现的口径问题。
