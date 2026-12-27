# 导航专项追加复验：N01 / N02 / N04 / N07 / N10

复验时间：2026-12-26 21:02（Asia/Shanghai）
服务：隔离副本 `http://127.0.0.1:39189`，数据库 `.data/b-impl/exports/check.sqlite`。未修改产品代码、主库或 39187 服务。

## 结果

| ID | 结果 | 实际覆盖 | 证据 |
| --- | --- | --- | --- |
| N01 | PASS | 点击“返回交易库”后回到交易库，再次进入恢复 FB 复盘上下文。 | [`N01-source-return-reopen.json`](../../../../../.data/b-impl/exports/nav-extra/evidence/N01-source-return-reopen.json) |
| N02 | PARTIAL | FB 精确项在前，搜索与 Esc 还焦通过。主审纠正原判，IFBH 是 HK:6603，并非 HK:FB，同码证据无效。 | [`N02-search-FB-focus-esc.json`](../../../../../.data/b-impl/exports/nav-extra/evidence/N02-search-FB-focus-esc.json)、[`N02-same-code-market.json`](../../../../../.data/b-impl/exports/nav-extra/evidence/N02-same-code-market.json) |
| N04 | PASS | 股票抽屉真实搜索 `BABA` 并选中，等待跨标的加载后回到交易复盘，标的、草稿和回合上下文均可见。 | [`N04-cross-symbol-draft.json`](../../../../../.data/b-impl/exports/nav-extra/evidence/N04-cross-symbol-draft.json) |
| N07 | PASS | FB 有 17 个回合；在“交易回合”原生选择器聚焦后按 ArrowDown，回合从 2015-04-15 切换到 2019-01-31，顶栏/内容随之更新。 | [`N07-round-fast-switch.json`](../../../../../.data/b-impl/exports/nav-extra/evidence/N07-round-fast-switch.json) |
| N10 | NOT VERIFIED / FAIL | 当前隔离数据顶部显示“来源未知”，未提供模拟盘回合，因此无法证明模拟盘运行标识、原日期及收益/持仓信息的真实展示。 | [`N10-simulation-source-identity-error.json`](../../../../../.data/b-impl/exports/nav-extra/evidence/N10-simulation-source-identity-error.json) |

## 问题与边界

- N04 第一次切换 BABA 需要等待本地回放状态加载；控制台出现已有接口 `GET /api/storage/recall?...BABA` 404，最终页面仍正确展示 BABA 复盘上下文。本次将“等待后可取回”记录为通过，不把 404 隐去。
- 运行期间 FB 行情解析接口多次返回 502；不影响本专项的搜索、回合切换和导航断言，但属于已有环境/数据源问题。
- N10 必须补充带“模拟盘”来源与运行标识的隔离交易样本后重验；本次没有用文案模拟或把“来源未知”当作通过。
