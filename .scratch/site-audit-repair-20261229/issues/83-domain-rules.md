# 统一交易身份、币种和样本口径

ID: 83-domain-rules
State: closed
Status: accepted
Assignee: coordinator
集成负责人: coordinator
Priority: P0

## Scope / Refs

复用[账户识别](07-identity.md)、[指标](02-order.md)与[分析](04-analysis.md)。共用身份和范围解析，保留各指标独立的有效条件。

[架构补充与原项映射](../ARCHITECTURE.md) · [实施矩阵](../DESIGN-COVERAGE.md)。共享文件由原任务负责人统筹，避免重复修改。

## Blocked by

None

## 验收标准与反例

- [x] 同名集合增减、筛选或更名时，稳定 ID 与别名对应。逐页核对首页、交易库、分析和返回，无串户。
- [x] 对照四个支持市场、未知市场及显式原币，客户端、服务端和导出结果一致。未知不猜币种，不回填历史。
- [x] 用五回合样本和来源冲突、TradingView、旧模拟运行对照纳入 ID、排除原因、费用可信度及收益率分母。记录独立预期和实际结果。

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。补跨端导出及组合来源、同名突变对照。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

第三批 ID-C 委派 order 处理共享账户名纯函数冲突，限定矩阵列出的两个文件与 reports/identity-collision.md。不得合并身份或改动持久化。协调者独立核对。

## 第四批复核

按[第四批矩阵](../DESIGN-COVERAGE.md)分工，见[证据与限制](../FOURTH-ACCEPTANCE.md)。

协调者 · 2026-12-29 UTC · 局部通过。三批和四批分别复验四同名户、改名、市场默认币种与显式原币、冲突来源、旧模拟运行和五回合分母。 [本批结果](../FOURTH-ACCEPTANCE.md)
