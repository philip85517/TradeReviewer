// Local stdin only. Do not echo source documents or untrusted payloads on failure.
import { readFileSync } from "node:fs";
import { auditHistoricalEvidence } from "../app/lib/market/research-authorization";

const [flag, asOf, ...extra] = process.argv.slice(2);
const warmup = extra.length === 1 && extra[0] === "--warmup";
if (flag !== "--as-of" || !asOf || (extra.length > 0 && !warmup)) {
  console.error(
    "用法：node --import tsx scripts/strategy-history-evidence.ts --as-of <含时区的截止时间> [--warmup] < bundle.json",
  );
  process.exitCode = 1;
} else {
  try {
    const report = auditHistoricalEvidence(JSON.parse(readFileSync(0, "utf8")), asOf, { warmup });
    console.log(JSON.stringify(report, null, 2));
    if (!report.evidenceVerified) process.exitCode = 2;
  } catch {
    console.error("预检输入无效，请核对 JSON、行情字段、证据与原始行的一一对应关系及带时区时间。");
    process.exitCode = 1;
  }
}
