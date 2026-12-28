// Read-only collection audit. No database handle, cache update or snapshot publication.
import { readFileSync } from "node:fs";
import { inspectHistoricalDaily, preflightDaily } from "../app/lib/market/research-preflight";

async function run() {
  const [mode, source, ...extra] = process.argv.slice(2);
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (mode === "--offline" && !source) return preflightDaily(input.query, input.batch);
  if (
    mode === "--live" &&
    !extra.length &&
    (source === "baostock" || source === "tencent" || source === "eastmoney")
  ) {
    return inspectHistoricalDaily(input.query, AbortSignal.timeout(20000), source);
  }
  throw new Error("从标准输入读取 JSON，指定 --offline 或 --live baostock|eastmoney|tencent");
}
run()
  .then((report) => console.log(JSON.stringify(report, null, 2)))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "预检失败");
    process.exitCode = 1;
  });
