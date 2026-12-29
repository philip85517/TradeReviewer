# 83-CUR 独立定向验证

范围：第四批矩阵限定的 `browser-state-export`、`sqlite-repositories`、`sqlite-store` 测试路径。未改产品实现、API、部署数据库或原库。

## 结果

- PASS — 浏览器导出。四条无历史旧元数据记录 CN-SH、CN-SZ、HK、US 导出为 CNY、CNY、HKD、USD；第二阶段为 HK:701 预置历史执行原币 USD，经过元数据导出后仍为 USD。未知 JP 市场导出拒绝并抛出 `Invalid legacy instrument metadata`，不猜币种。
- PASS — 客户端旧适配器回退写入。无窄写 API 时，四市场写入 `mergeExecutions` 的新记录原币为 CNY、CNY、HKD、USD；第二阶段已有 HK:701/USD 记录仍写入 USD；未知市场在派生币种时抛出 `Unsupported instrument market`。
- PASS — 服务端存储与重读。`SqliteStore.putInstrumentMetadata` 写入四市场后，`getInstruments` 与 `getInstrumentMetadata` 重读得到相同市场、原币和元数据；第二阶段已有 HK:701/USD 行在元数据写入后仍为 USD。未知市场在验证阶段抛出 `证券元数据结果无效`，无猜测写入。

## 证据

使用指定隔离命令：

```text
npm run test:isolated -- --estimated-bytes 200000000 --max-bytes 700000000 --min-free-bytes 10000000000 -- /bin/bash -c 'npm run test:unit -- app/lib/storage/browser-state-export.test.ts app/lib/storage/sqlite-repositories.test.ts app/lib/storage/sqlite-store.test.ts'
```

结果：PASS，隔离资源 `6d18a333-22dd-4535-9b7e-fe879a450942`，`cleanupSafe: true`，资源已移除。`git diff --check` 通过。

## 未验证与产品边界

- `ResolvedInstrument` 契约本身不含 `currency`；本轮显式原币证据使用已有执行/SQLite instrument 记录（HK:701/USD），未把旧元数据对象中非契约的独立 `currency` 字段当作可信来源，也未引入迁移语义。
- 未启动真实服务，也未调用 HTTP 路由；窄写 API 的直接转发/服务端路由错误契约不在本次三个测试文件范围内。上述 SQLite 存储测试覆盖的是服务端仓储层的实际写入与重读。
