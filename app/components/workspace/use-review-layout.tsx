"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Menu, Sparkles } from "lucide-react";
import { useModalFocus } from "../import/use-modal-focus";

type ReviewLayoutState = {
  left: boolean;
  right: boolean;
};

type WorkspaceReviewHeaderProps = {
  reviewLayout: ReviewLayout;
  inert: boolean;
  showDemo: boolean;
  inReview: boolean;
  hasImportedInstrument: boolean;
  onReturnToReview: () => void;
};

export function useReviewLayout() {
  const [mobileTradesOpen, setMobileTradesOpen] = useState(false);
  const [layout, setLayout] = useState<ReviewLayoutState>({ left: true, right: true });
  const [focusedChart, setFocusedChart] = useState(false);
  const layoutBeforeFocus = useRef(layout);
  const [stockDrawerOpen, setStockDrawerOpen] = useState(false);
  const stockDrawerRef = useModalFocus(() => setStockDrawerOpen(false), stockDrawerOpen);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importManagementOpen, setImportManagementOpen] = useState(false);

  const changeFocus = useCallback((next: boolean) => {
    if (next === focusedChart) return;
    if (!next) setLayout(layoutBeforeFocus.current);
    else {
      layoutBeforeFocus.current = layout;
      setLayout({ left: false, right: false });
      setDrawerOpen(false);
      setMobileTradesOpen(false);
    }
    setFocusedChart(next);
  }, [focusedChart, layout]);
  const toggleFocus = () => changeFocus(!focusedChart);

  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 1060px)");
    if (!media) return;
    const closeOnDesktop = () => {
      if (media.matches) {
        setStockDrawerOpen(false);
        setMobileTradesOpen(false);
      }
    };
    media.addEventListener("change", closeOnDesktop);
    return () => media.removeEventListener("change", closeOnDesktop);
  }, []);

  return {
    mobileTradesOpen,
    setMobileTradesOpen,
    layout,
    setLayout,
    focusedChart,
    setFocusedChart,
    changeFocus,
    toggleFocus,
    stockDrawerOpen,
    setStockDrawerOpen,
    stockDrawerRef,
    drawerOpen,
    setDrawerOpen,
    importManagementOpen,
    setImportManagementOpen,
  };
}

export type ReviewLayout = ReturnType<typeof useReviewLayout>;

export function WorkspaceReviewHeader({
  reviewLayout,
  inert,
  showDemo,
  inReview,
  hasImportedInstrument,
  onReturnToReview,
}: WorkspaceReviewHeaderProps) {
  const {
    stockDrawerOpen,
    setStockDrawerOpen,
    layout,
    focusedChart,
    mobileTradesOpen,
    setFocusedChart,
    setLayout,
    setMobileTradesOpen,
    toggleFocus,
  } = reviewLayout;

  return (
    <>
      {inReview && showDemo && !hasImportedInstrument && <header className="page-header review-page-header" aria-label="页面顶栏" inert={inert}>
        <div className="header-actions">
          <span className="demo-chip">
            {showDemo && <Sparkles size={13} />}
            演示行情
          </span>
          <button type="button" className="stock-list-trigger" aria-label="打开股票列表" aria-haspopup="dialog" aria-expanded={stockDrawerOpen} onClick={() => setStockDrawerOpen(true)}><Menu size={19} /><span>股票</span></button>
          <div className="review-layout-controls" inert={inert} aria-label="复盘布局">
            {showDemo && <>
              <button className="mobile-trades-toggle" aria-expanded={mobileTradesOpen} onClick={() => setMobileTradesOpen(value => !value)}>{mobileTradesOpen ? "收起本股交易" : "本股交易"}</button>
              <button className="desktop-left-toggle" aria-expanded={layout.left} onClick={() => { setFocusedChart(false); setLayout(value => ({ ...value, left: !value.left })); }}>{layout.left ? "收起交易导航" : "展开交易导航"}</button>
              <button className="desktop-right-toggle" aria-expanded={layout.right} onClick={() => { setFocusedChart(false); setLayout(value => ({ ...value, right: !value.right })); }}>{layout.right ? "收起复盘面板" : "展开复盘面板"}</button>
            </>}
            <button aria-pressed={focusedChart} onClick={toggleFocus}>{focusedChart ? "标准布局" : "专注图表"}</button>
          </div>
          <div className="user-avatar">ZL</div>
        </div>
      </header>}
      {showDemo && !inReview && <header className="page-header" aria-label="页面顶栏" inert={inert}>
        <div className="header-actions">
          <button type="button" className="secondary-action" onClick={onReturnToReview}>返回演示复盘</button>
        </div>
      </header>}
      {mobileTradesOpen && <button className="stock-drawer-backdrop" aria-label="关闭本股交易遮罩" onClick={() => setMobileTradesOpen(false)} />}
    </>
  );
}
