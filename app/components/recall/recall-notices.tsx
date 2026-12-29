import { CircleAlert, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { MarketReadIssue, Timeframe } from "../../lib/market/types";
import type { RecallDecision } from "../../lib/recall/types";
import { unmatchedSnapshotReason } from "./recall-format";
import type { RecallWorkspaceProps } from "./recall-workspace-types";

export function MarketGapDetails({ children }: { children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const button = trigger.current;
    const detail = panel.current;
    return () => {
      // Going back or repairing a gap can remove the focused control.
      if (button === document.activeElement || detail?.contains(document.activeElement)) {
        button?.closest<HTMLElement>("#recall-room")?.focus({ preventScroll: true });
      }
    };
  }, []);
  return <>
    <button ref={trigger} type="button" className="recall-gap-trigger" popoverTarget={id} aria-haspopup="dialog"
      onKeyDown={event => {
        // The native toggle event can arrive after a fast Escape.
        if (panel.current?.matches(":popover-open")) event.stopPropagation();
      }}>
      <CircleAlert size={13} aria-hidden="true" />成交缺少行情
    </button>
    <div ref={panel} id={id} className="recall-gap-detail" role="dialog" aria-label="缺少行情说明" popover="auto"
      tabIndex={-1} onToggle={event => {
        if (event.newState === "open") event.currentTarget.focus({ preventScroll: true });
      }}>
      {children}
      <button type="button" aria-label="关闭缺少行情说明" popoverTarget={id} popoverTargetAction="hide">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  </>;
}

export function MarketReadNotice({
  timeframe, provider, issue, empty, unmatched, retry,
}: {
  timeframe: Timeframe;
  provider?: string | null;
  issue?: MarketReadIssue;
  empty: boolean;
  unmatched: boolean;
  retry: RecallWorkspaceProps["onRetryMarketRead"];
}) {
  const [attempt, setAttempt] = useState<"idle" | "reading" | "done" | "failed">("idle");
  const reading = attempt === "reading";
  const reason = issue === "calendar" ? "交易日历信息不足，暂不能确认该周期行情"
    : issue === "denied" ? "无权限读取行情"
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
        <span>{issue === "calendar"
          ? "日历核实前，暂时无法使用该周期的图表和回放。"
          : issue === "denied" ? "请确认访问权限后重试。" : "打开顶部「复盘工具」中的「检查/修复数据」核对行情。"}</span>
      </div>
      {retry && issue !== "calendar" && <button type="button" aria-label="重新读取行情" aria-disabled={reading} aria-busy={reading} onClick={readAgain}>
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
    steps.push(`请${open}在「决策记录」的「本回合记录」中选择${labels.join("、")}，${labels.length > 1 ? "逐笔" : ""}点击「保存快照」留存当前快照。`);
  }
  if (labels.length < missing.length) {
    steps.push("请用「下一笔决策」逐笔揭示，对缺少快照的决策点击「保存快照」留存当前快照。");
  }
  return steps.join("");
}
