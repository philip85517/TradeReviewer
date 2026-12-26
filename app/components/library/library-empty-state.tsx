import type { ReactNode } from "react";

type LibraryEmptyStateProps = {
  hasScopedEmptyState: boolean;
  action: ReactNode;
};

export function LibraryEmptyState({ hasScopedEmptyState, action }: LibraryEmptyStateProps) {
  return (
    <div className="library-empty">
      <strong>{hasScopedEmptyState ? "当前范围没有可确认的实盘成交" : "还没有导入交易"}</strong>
      {hasScopedEmptyState && <span>可切换交易性质查看其他成交。</span>}
      {action}
    </div>
  );
}
