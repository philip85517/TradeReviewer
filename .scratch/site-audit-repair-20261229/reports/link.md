# H-LINK 首页分享与返回状态

## 实现

- 在 `app/components/home/full-state.ts` 增加集中式 URL/session 还原与序列化纯函数。
- 有效 `state` 参数先于 session 读取；sessionStorage 抛错或 JSON 损坏时，仍可独立还原有效链接。
- 存在显式有效 `state` 时不继承 session 中另一会话的 contribution memories。
- 活动 contribution mode 始终以 `state.request.contribution` 为准；旧的双模式 `contributionState` 仍可读取。
- URL 写回保持原 `state` JSON 格式；仅在非活动模式是非默认状态时写入 `contributionState`，默认的非活动模式删除冗余参数。
- 非活动记忆只接受对应 mode、合法 category/market/sort/direction、历史模式不带局部未平仓、以及 1–1,000,000 的整数页码；非法值回落默认值。
- 未改路由、位置恢复、策略页面或数据库。

## 最小反例与验证

新增 `app/components/home/full-state.restore.test.ts`，覆盖：

1. sessionStorage 抛错时有效显式 state 仍生效；
2. 显式 state 不带入另一会话的贡献记忆；
3. 非默认非活动模式保留，默认模式不生成冗余 `contributionState`；
4. 旧双模式链接兼容读取，活动模式由 state 覆盖重复 memory；
5. 非法 mode/category/page 记忆被忽略。

独立隔离测试：

```text
npm run test:isolated -- -- ./node_modules/.bin/vitest run app/components/home/full-state.restore.test.ts
PASS · 5 tests
```

直接运行既有 `full-cutover.test.tsx`：42 个通过，1 个既有失败（“ends initial no-publication loading after 503…” 找不到“持仓暂不可用”）；该失败在本 slice 未修改，保留给协调者判断。未启动服务、未改库。

## 边界

本报告只证明 H-LINK 的状态解析/序列化纯函数和受影响还原样本；新窗口、刷新、真实首页返回及独立视觉复核仍需协调者按矩阵验收。

## 协调者复查

上文“既有失败”的归因撤回。与 HEAD 相比，持仓空行清理时局部提示被首页原因替换，属于本轮回归。已复原该语义并重跑，详见[第二批 H-EMPTY](../SECOND-ACCEPTANCE.md)。H-LINK 同时对齐历史模式不支持局部持仓筛选与最大页码约束，沿用服务端最终校验。
