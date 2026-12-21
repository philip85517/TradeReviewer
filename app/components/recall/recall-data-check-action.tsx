import { createContext, useContext } from "react";

// The header slot is supplied by the host, but only Recall knows which fills
// the chart has revealed. A market timestamp cannot distinguish tied fills.
export const RevealedExecutionIds = createContext<ReadonlySet<string>>(new Set());

export function RecallDataCheckAction({ onInspect }: {
  onInspect: (revealed: ReadonlySet<string>) => void;
}) {
  const revealed = useContext(RevealedExecutionIds);
  return (
    <button
      type="button"
      className="recall-header-action recall-header-action--repair"
      aria-label="检查/修复数据"
      onClick={() => onInspect(revealed)}
    >
      检查/修复数据
    </button>
  );
}
