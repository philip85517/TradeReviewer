# Chart / F02 追加复验报告

## 范围与边界

- 环境：独立副本 `.data/b-impl/exports/check.sqlite`，服务 `http://127.0.0.1:39189`，单浏览器，1440×900。
- 仅写入 `.data/b-impl/exports/chart-new/` 证据与本报告；未修改产品代码、主库或其他服务。
- PUT 夹具：首次 `PUT /api/storage/settings` 或 `PUT /api/storage/reviews` 返回 503，后续请求放行，用于验证失败可见与恢复链路。

## 结果

| ID | 结果 | 证据 / 结论 |
| --- | --- | --- |
| C04 | PASS | `.data/b-impl/exports/chart-new/evidence/C04-dual-axis-zoom.json`。滚轮后几何从 168 根/7.78 px/根/ratio 3.37 变为 152 根/8.56 px/根/ratio 3.06；净图区保持 x=44、y=68、宽 1396、高 788，未发生高度变形。 |
| C07 | PASS | `C07-settings-failure-retry.json`。主题选择触发 503 时显示“图表设置未能保存到 SQLite，请稍后重试。”；再次选择蓝涨橙跌后 `data-color-scheme=blue-orange`、radio 选中值一致且无残留告警。 |
| C01 | PASS | `C01-missing-period-boundary.json`。15m/1H/4H 缺行情时禁用并显示“尚未获取/公开行情源暂不可用”，未伪造 K 线。 |
| C06 | PASS（本轮边界） | `C06-short-history-density.json`。事实行报告实际 152 根、7.78 px/根，并保留 180/200/220 密度入口；没有按目标密度虚构历史。主审另以真短周线样本核得 57/19/4/0。 |
| C12 | PASS（本轮边界） | `C12-ma-short-sample.json`。设置项完整；短样本图例仅含 OHLC/量，不补造 MA5/20/60。主审另以真短周线样本核验均线缺样本边界。 |
| F02 | 主审已验 PASS；本脚本绘图路径 NOT VERIFIED | 本地证据 `F02-review-status-put-failure-retry-error.json` 保留了初始失败：通过趋势线拖拽未出现独立“复盘状态保存失败/重试保存复盘状态”入口，原因是该交互路径未形成可提交的 drawing state。主审随后使用换周期触发真实 `PUT /api/storage/reviews` 503，已验证失败提示、重试恢复与页面状态保留；因此不以本地误触路径冒充绘图验收。 |

## 未核与问题

1. 本轮未能用趋势线拖拽形成可提交绘图状态，不能单独证明绘图编辑路径的 F02 失败恢复；保留失败截图/JSON，后续应在有可提交 drawing state 的真实回放阶段补测。
2. 页面启动仍记录既有 `GET /api/instruments/resolve?market=US&symbol=FB` 502；不影响本轮缺周期边界与本地历史数据核验，但会使公开行情周期保持禁用。
3. 本地 C06/C12 使用当前短历史视图；57/19/4/0 周线样本由主审另行验收，不将 152 根结果扩大解释为全短样本覆盖。

## 产物

- 脚本：`.data/b-impl/exports/chart-new/chart-new.mjs`
- 汇总：`.data/b-impl/exports/chart-new/results.json`
- 截图与逐项 JSON：`.data/b-impl/exports/chart-new/evidence/`
