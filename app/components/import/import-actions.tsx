"use client";

import { ChevronDown, ImageUp, Upload } from "lucide-react";
import { useRef, useState } from "react";

export type ImportActionsProps = {
  disabled?: boolean;
  compact?: boolean;
  menuLabel?: string;
  onTradingView?: () => void;
  onFile: () => void;
  onScreenshot: () => void;
};

/** All entry points open the workspace's one pair of file inputs. */
export function ImportActions({ disabled, compact, menuLabel, onFile, onScreenshot, onTradingView }: ImportActionsProps) {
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
      className="import-menu import-menu-inline"
      data-open={open ? "true" : "false"}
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
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen(!open);
        }}
      >
        {menuLabel ? <>{menuLabel}<ChevronDown size={15} /></> : <><Upload size={16} />导入交易记录</>}
      </button>
      {open && (
        <div className="import-menu-options" data-inline="true" role="menu" aria-label="导入方式">
          <div className="import-menu-heading">
            <div>
              <span className="import-menu-kicker">当前操作</span>
              <strong>选择导入来源</strong>
            </div>
            <span className="import-menu-scope">下方为历史记录，选择来源不会修改历史批次</span>
          </div>
          <div className="import-menu-items">
            <button type="button" role="menuitem" onClick={() => closeMenu(onFile)}>导入记录 · PDF / Excel</button>
            <button type="button" role="menuitem" onClick={() => closeMenu(onScreenshot)}>截图恢复</button>
            {onTradingView && <button type="button" role="menuitem" onClick={() => closeMenu(onTradingView)}>导入 TradingView 模拟交易</button>}
          </div>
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
