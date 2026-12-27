# X03–X05 / F04 追加复验记录

复验时间：2026-12-26 20:56（Asia/Shanghai）
服务：隔离副本 `http://127.0.0.1:39189`，数据库 `.data/b-impl/exports/check.sqlite`  ；未触碰主服务 39187、产品代码或交易资料。

## 结果

| ID | 结果 | 实测证据 | 说明 |
| --- | --- | --- | --- |
| X03 | PASS | [`results.json`](../../../../../.data/b-impl/exports/extra-export/results.json)、[`X03-refresh-order.json`](../../../../../.data/b-impl/exports/extra-export/evidence/X03-refresh-order.json) | 拖动快照顺序后保存，浏览器刷新回到交易库；重新进入同一复盘后，导出列表首项仍为新顺序，证明排序持久化。 |
| X04 目录取消/成功/部分失败 | PASS | [`X04-directory-cancel.json`](../../../../../.data/b-impl/exports/extra-export/evidence/X04-directory-cancel.json)、[`X04-directory-success.json`](../../../../../.data/b-impl/exports/extra-export/evidence/X04-directory-success.json)、[`X04-directory-partial.json`](../../../../../.data/b-impl/exports/extra-export/evidence/X04-directory-partial.json) | 隔离浏览器中模拟原生 File System Access picker：取消显示“已取消目录选择”；成功写入 7/7；`images` 写入故障显示“目录导出未完成”（0/7）。未宣称真实 OS picker 已验收。 |
| X04 ZIP 失败/重试 | PASS | [`X04-zip-failure-retry.json`](../../../../../.data/b-impl/exports/extra-export/evidence/X04-zip-failure-retry.json)、`artifacts/retry-*.zip` | 人为让 Blob URL 生成失败，错误可见；恢复后再次点击实际生成非空 ZIP。 |
| X05 版本差异 | PASS | [`X05-version-difference.json`](../../../../../.data/b-impl/exports/extra-export/evidence/X05-version-difference.json) | 当前草稿显示 6 张图/1 文档；切换“上次完成版本”显示 4 张图/1 文档，来源说明明确为最近一次完成的已留存快照。 |
| X05 PPTX 失败/重试 | PASS | [`X05-pptx-failure-retry.json`](../../../../../.data/b-impl/exports/extra-export/evidence/X05-pptx-failure-retry.json)、`artifacts/retry-*.pptx` | 人为让 Blob URL 生成失败，显示 PPTX 失败；恢复后再次点击实际生成非空 PPTX。 |
| F04 原生 beforeunload | PASS | [`F04-beforeunload.json`](../../../../../.data/b-impl/exports/extra-export/evidence/F04-beforeunload.json) | 编辑文本后触发真实页面 reload，Playwright 捕获原生 `beforeunload` 对话框并 dismiss；未保存内容离开保护成立。 |

## 边界与未核

- X03 的“刷新”后应用当前会先回到 `/trades`，需要重新点入同一复盘；本次核实的是排序数据在刷新/重新进入后的持久化，未将路由状态保持误报为通过。
- 目录三态使用隔离页内的 File System Access picker stub，以便确定取消、完整写入和中途失败的 UI/结果分支；真实操作系统目录选择器、权限拒绝和真实磁盘 I/O 未核。
- 运行期间控制台记录了 `GET /api/instruments/resolve?market=US&symbol=FB` 的 502，但复盘内容和导出验收路径仍可加载；该行情源问题不属于本专项，保留为环境/已有问题。
