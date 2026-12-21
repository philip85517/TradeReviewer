import { CircleAlert } from "lucide-react";
import { useState } from "react";
import type { Timeframe } from "../../lib/market/types";
import type { RecallDecision } from "../../lib/recall/types";
import { unmatchedSnapshotReason } from "./recall-format";
import type { RecallWorkspaceProps } from "./recall-workspace-types";

export function MarketReadNotice({
  timeframe, provider, issue, empty, unmatched, retry,
}: {
  timeframe: Timeframe;
  provider?: string | null;
  issue?: "denied" | "failed";
  empty: boolean;
  unmatched: boolean;
  retry: RecallWorkspaceProps["onRetryMarketRead"];
}) {
  const [attempt, setAttempt] = useState<"idle" | "reading" | "done" | "failed">("idle");
  const reading = attempt === "reading";
  const reason = issue === "denied" ? "无权限读取行情"
    : issue === "failed" || attempt === "failed" ? "行情读取失败"
    : empty ? "本地暂无行情数据" : "部分成交缺少对应行情";
  async function readAgain() {
    if (!retry || reading) return;
    setAttempt("reading");
    try {
      await retry(timeframe);
      setAttempt("done");
    } catch {
      setAttempt("failed");
    }
  }
  return (
    <div className={`recall-market-notice ${empty ? "is-empty" : "is-partial"}`}>
      <div role="status" aria-atomic="true">
        <strong><CircleAlert size={15} aria-hidden="true" />{timeframe} · {reading ? "正在重新读取行情…" : <>{attempt === "done" && "重试结果 · "}{reason}</>}</strong>
        <span>来源：本地行情库{provider && ` · ${provider}`} · 数据集版本未知</span>
        {unmatched && <span>{unmatchedSnapshotReason}</span>}
        <span>{issue === "denied" ? "请确认访问权限后重试。" : "可在顶部「检查/修复数据」核对行情。"}</span>
      </div>
      {retry && <button type="button" aria-label="重新读取行情" disabled={reading} onClick={readAgain}>
        {reading ? "读取中…" : "重新读取行情"}
      </button>}
    </div>
  );
}

// Recovery instructions must follow the same visibility boundary as the list,
// even when the user rewinds or opens the list while the alert is visible.
export function missingSnapshotNotice(
  decisions: RecallDecision[],
  missing: string[],
  isListed: (decision: RecallDecision) => boolean,
  openAction: "展开复盘导航" | "展开交易列表" | null,
) {
  if (!missing.length) return null;
  const missingIds = new Set(missing);
  const labels = decisions.flatMap((decision, index) =>
    missingIds.has(decision.id) && isListed(decision) ? [`第${index + 1}笔决策`] : []);
  const steps = ["仍缺少决策快照。"];
  if (labels.length) {
    const open = openAction ? `先${openAction}，再` : "";
    steps.push(`请${open}在「本回合记录」中选择${labels.join("、")}，${labels.length > 1 ? "逐笔" : ""}点击「留存当前快照」。`);
  }
  if (labels.length < missing.length) {
    steps.push("请用「下一笔决策」逐笔揭示，对缺少快照的决策点击「留存当前快照」。");
  }
  return steps.join("");
}
