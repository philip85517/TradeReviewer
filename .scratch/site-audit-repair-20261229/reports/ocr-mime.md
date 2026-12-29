# PERF-P1-2 · OCR WASM MIME

状态：实现完成，协调者负责构建与浏览器独立验收；本报告不宣称发布验收完成。

## 变更边界

- 仅修改 `proxy.ts`，新增精确 matcher `/ocr/ort/ort-wasm-simd-threaded.jsep.wasm`。
- 特殊响应限定 `NODE_ENV=production`；开发/测试环境不读取可能过期的 `dist/client`，直接交回原静态链。
- 只对 GET/HEAD 且 pathname 精确匹配的请求读取固定的 `process.cwd()/dist/client/ocr/ort/ort-wasm-simd-threaded.jsep.wasm`。不拼接用户提供的路径，也不影响根重定向或其他静态路径。
- 使用 Node 26 `openAsBlob` 的 Blob stream；响应显式设置 `Content-Type: application/wasm`、实际 `Content-Length` 和 `Cache-Control: public, max-age=3600, must-revalidate`。HEAD 保留头部但不返回 body。
- 文件缺失、Node 文件 API 不可用或读取初始化失败时返回 `undefined`，交回 Vinext 原静态处理；没有修改 headers 配置、部署配置、模型或依赖。

## 最小本地验证

使用当前已有 `dist/client` 文件（未构建、未启动服务）直接调用 proxy：

|请求|结果|关键响应|
|---|---|---|
|GET `/ocr/ort/ort-wasm-simd-threaded.jsep.wasm?x=1`|PASS|200，`application/wasm`，25,014,754 bytes，body stream 存在|
|HEAD 同路径|PASS|200，同 MIME 和长度，body 为空|
|POST 同路径|PASS|不由 proxy 处理，返回 `undefined`|
|GET 同路径、cwd 下缺文件|PASS|返回 `undefined`，沿用原静态路径|
|根重定向、开发 prototype、生产门槛、mock 文件缺失|PASS|既有 `app/page.test.tsx`：8 tests passed；不依赖真实产物|

精确 GET/HEAD 探针通过后，未运行 build、服务或全仓测试。仍待协调者用生产构建和真实浏览器确认实际加载链、传输次数及 AX 不变；本切片不确认导入结果。
