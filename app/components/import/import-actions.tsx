"use client";

import { ImageUp, Upload } from "lucide-react";
import { useRef, useState } from "react";

export type ImportActionsProps = {
  disabled?: boolean;
  compact?: boolean;
  onTradingView?: () => void;
  onFile: () => void;
  onScreenshot: () => void;
};

/** All entry points open the workspace's one pair of file inputs. */
export function ImportActions({ disabled, compact, onFile, onScreenshot, onTradingView }: ImportActionsProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  if (disabled && open) setOpen(false);

  function closeMenu(action?: () => void) {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
    action?.();
  }

  if (compact) return (
    <div
      className="import-menu"
      onKeyDown={event => {
        if (open && event.key === "Escape") closeMenu();
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="primary-action"
        aria-disabled={disabled || undefined}
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen(!open);
        }}
      >
        <Upload size={16} />导入交易记录
      </button>
      {open && (
        <div className="import-menu-options" aria-label="导入方式">
          <button type="button" onClick={() => closeMenu(onFile)}>导入记录 · PDF / Excel</button>
          <button type="button" onClick={() => closeMenu(onScreenshot)}>截图恢复</button>
          {onTradingView && <button type="button" onClick={() => closeMenu(onTradingView)}>导入 TradingView 模拟交易</button>}
        </div>
      )}
    </div>
  );

  return <div className={`shared-import-actions ${compact ? "compact" : ""}`}>
    <button type="button" className="primary-action" disabled={disabled} onClick={onFile}><Upload size={16} />{compact ? "导入记录" : "导入交易记录"}</button>
    <button type="button" className="secondary-action" disabled={disabled} onClick={onScreenshot}><ImageUp size={16} />{compact ? "截图恢复" : "从截图恢复交易"}</button>
    {onTradingView && <button type="button" className="secondary-action" disabled={disabled} onClick={onTradingView}><Upload size={16} />导入 TradingView 模拟交易</button>}
  </div>;
}
