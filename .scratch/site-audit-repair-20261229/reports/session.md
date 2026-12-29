# 84-RESTORE 会话与日期修复记录

状态：实现样本完成，浏览器验收由协调者负责；本报告不标记接受。

## 覆盖范围

- 自定义范围现在逐字段校验。空值、非日历日期（包括 `2025-02-30`、`2025-04-31`、`bad`）、公元 `0000` 和逆序范围均保持在当前会话中并显示修正提示，不回退为今天或全部。
- 无效范围阻断阶段总结读取、模式样本请求和阶段总结保存。账户、市场和页签仍保留，日期修正后可继续。
- 无法完整解析的分析会话保留可识别的账户、市场和页签，并提供“使用当前筛选”确认入口；模式请求在确认前保持阻断。
- 草稿读取区分缺失、损坏和存储不可用。读取失败不清除已有存储值，内存草稿仍可编辑并显示离开页面可能丢失的短提示；写入被拒绝或配额失败时显示无法暂存提示。

## 定向证据

- 新增纯函数样本覆盖空值不替换、非法日期、公元 `0000`、逆序和有效闰日范围。
- 会话样本覆盖保留账户/页签、只清除不可解析日期字段、损坏草稿不回写，以及存储拒绝写入的失败返回。
- 定向命令：

  `npm run test:unit -- app/components/insights/review-summary-state.test.ts app/components/insights/analysis-session.test.ts app/components/insights/review-summary.test.tsx`

  结果：3 个测试文件、28 个测试通过。

  隔离复跑：`npm run test:isolated -- --estimated-bytes 200000000 --max-bytes 700000000 --min-free-bytes 10000000000 -- /bin/bash -c 'npm run test:unit -- app/components/insights/review-summary-state.test.ts app/components/insights/analysis-session.test.ts app/components/insights/review-summary.test.tsx'`，结果 PASS，资源已清理。

## 协调者需验证的控件与旅程

| 控件/旅程 | 预期 |
|---|---|
|自定义开始/结束日期|非法、空值、逆序时保留账户和页签，出现修正提示；不显示替代范围结果|
|阶段总结读取|非法范围期间无读取请求，修正后才读取当前 `scopeId/rangeId`|
|模式分析|非法范围期间无历史样本请求，修正后请求对应范围|
|阶段总结编辑/保存|非法范围禁用编辑与保存；有效范围仍可编辑并保存|
|会话损坏提示|出现“使用当前筛选”，确认后才恢复当前可见范围并允许继续|
|草稿读失败/损坏|原草稿不被覆盖或删除，显示内存编辑风险说明|
|草稿写失败/配额|显示“无法暂存本地草稿。请在离开前保存阶段总结。”|

## 边界

未启动服务，未使用部署数据库，未进行真实浏览器或视觉验收。协调者在构建前接手检查工作区 hook 中草稿写入副作用的实现方式，并负责 v15 `ss16badDate`、`ss16readDenied`、`ss16missing` 的真实回归。
