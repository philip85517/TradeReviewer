import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

async function render(path) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(new URL(path, "http://localhost/"), {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

function checkNoDemo(html) {
  assert.doesNotMatch(html, /小鹏汽车|XPEV|演示交易|演示行情|持仓统计|图表工具栏|尚未成交/);
  assert.doesNotMatch(html, /demo-xpev-2025|demo-buy-1|demo-buy-2|demo-sell-1/);
  assert.doesNotMatch(html, /codex-preview|Building your site|react-loading-skeleton/i);
}

async function renderPage(path) {
  const response = await render(path);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<title>TradeReview — 历史交易复盘<\/title>/i);
  checkNoDemo(html);
  return html;
}

test("redirects the root to the real trading room", async () => {
  const response = await render("/");
  assert.equal(response.status, 307);
  const location = new URL(response.headers.get("location"), "http://localhost/");
  assert.equal(location.href, "http://localhost/home");
  checkNoDemo(await response.text());

  const html = await renderPage(location.pathname);
  assert.match(html, /<h1>我的交易室<\/h1>/);
  assert.match(html, /正在读取首页完整结果/);
});

test("server-renders the historical trade review workspace", async () => {
  const html = await renderPage("/trades");
  assert.match(html, /正在连接交易数据/);
  assert.match(html, /正在从 SQLite 读取交易记录/);
});

test("client bundle contains no unrevealed demo executions", () => {
  const clientDirectory = new URL("../dist/client/", import.meta.url);
  const files = readdirSync(clientDirectory, {
    recursive: true,
    withFileTypes: true,
  });
  const bundle = files
    .filter((entry) => entry.isFile() && /\.(?:js|html|json)$/.test(entry.name))
    .map((entry) =>
      readFileSync(join(entry.parentPath, entry.name), "utf8"),
    )
    .join("\n");

  assert.doesNotMatch(bundle, /demo-buy-1|demo-buy-2|demo-sell-1/);
});

test("emits an importable same-origin ONNX Runtime JSEP module", async () => {
  const runtimeModule = join(
    new URL("../dist/client/ocr/ort/", import.meta.url).pathname,
    "ort-wasm-simd-threaded.jsep.mjs",
  );

  const imported = await import(pathToFileURL(runtimeModule).href);

  assert.equal(typeof imported.default, "function");
});
