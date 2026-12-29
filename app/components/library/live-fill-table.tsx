"use client";

import { InstrumentName } from "./instrument-name";
import Decimal from "decimal.js";
import { Fragment, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { instrumentPresentation } from "../../lib/instruments/instrument-presentation";
import { LIVE_FILL_PAGE_SIZE, type LiveFill, type LiveFillPage } from "../../lib/trades/live-fills";
import type { Instrument } from "../../lib/trades/types";
import styles from "./live-fill-table.module.css";

const statusLabels = { pending: "待复盘", deferred: "暂不复盘", completed: "已复盘" };

type LiveFillTableProps = {
  page: LiveFillPage;
  instrument: (row: LiveFill) => Instrument;
  state: (row: LiveFill) => keyof typeof statusLabels;
  expandedId?: string;
  onToggle: (row: LiveFill) => void;
  children: ReactNode;
  onPage: (page: number) => void;
  descending: boolean;
  onSort: () => void;
  from: string;
  to: string;
  onDates: (from: string, to: string) => void;
  busy: boolean;
  status?: ReactNode;
};

function FillDates({ from, to, onDates, busy }: Pick<LiveFillTableProps, "from" | "to" | "onDates" | "busy">) {
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const error = Boolean(start) !== Boolean(end) ? "请填写起止日期"
    : start > end ? "开始日期不能晚于结束日期" : "";
  const canApply = !busy && !error && (start !== from || end !== to);
  return (
    <form className={styles.dates} onSubmit={event => {
      event.preventDefault();
      if (canApply) onDates(start, end);
    }}>
      <span>成交日期</span>
      <input type="date" aria-label="成交开始日期" disabled={busy} value={start}
        onChange={event => setStart(event.target.value)} />
      至
      <input type="date" aria-label="成交结束日期" disabled={busy} value={end}
        onChange={event => setEnd(event.target.value)} />
      <button type="submit" disabled={!canApply}>应用日期</button>
      <button type="button" disabled={busy || !(start || end || from || to)} onClick={() => {
        setStart("");
        setEnd("");
        if (from || to) onDates("", "");
      }}>清除日期</button>
      {error && <span className={styles.error} role="alert">{error}</span>}
    </form>
  );
}

// Pad to the display minimum without rounding away broker precision.
function money(value: string, currency: string) {
  const [whole, fraction = ""] = value.split(".");
  const amount = /^-?\d+(?:\.\d+)?$/.test(value) ? `${whole}.${fraction.padEnd(2, "0")}` : value;
  return <>{amount} <small>{currency}</small></>;
}

function placePriceHint(cell: HTMLElement | null) {
  if (!cell) return;
  const owner = cell.closest(".workspace.library-mode") ?? cell.closest(".trade-library");
  const top = Math.max(0, owner?.getBoundingClientRect().top ?? 0);
  // The hint needs 20px of text, 2px of border and a 2px gap.
  cell.toggleAttribute("data-price-below", cell.getBoundingClientRect().top - top < 24);
}

export function LiveFillTable({
  page, instrument, state, expandedId, onToggle, children, onPage, descending, onSort,
  from, to, onDates, busy,
  status,
}: LiveFillTableProps) {
  const priceDescriptionPrefix = useId();
  const sortDescriptionId = useId();
  const railRef = useRef<HTMLElement>(null);
  const paginationRef = useRef<HTMLElement>(null);
  const paginationFocus = useRef<{ page: number; direction: "previous" | "next" } | undefined>(undefined);
  const lastPaginationFocus = useRef<{ page: number; direction: "previous" | "next" } | undefined>(undefined);
  const pages = Math.max(1, Math.ceil(page.total / LIVE_FILL_PAGE_SIZE));
  useLayoutEffect(() => {
    const request = paginationFocus.current;
    if (!request) return;
    // A failed directory request can keep the table busy while exposing
    // recovery actions. Focus retry only while the paging request still owns
    // focus; an initial load has no request and must not autofocus recovery.
    if (status) {
      const retry = railRef.current?.querySelector<HTMLButtonElement>("[data-live-fill-retry]");
      if (!retry) {
        paginationFocus.current = undefined;
        return;
      }
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement &&
          !paginationRef.current?.contains(active)) {
        paginationFocus.current = undefined;
        return;
      }
      retry.focus({ preventScroll: true });
      return;
    }
    if (busy) return;
    if (page.page !== request.page) return;

    paginationFocus.current = undefined;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement &&
        !paginationRef.current?.contains(active)) return;
    const buttons = paginationRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [];
    const preferred = buttons[request.direction === "previous" ? 0 : 1];
    const fallback = buttons[request.direction === "previous" ? 1 : 0];
    (preferred?.disabled ? fallback : preferred)?.focus({ preventScroll: true });
  }, [busy, page.page, status]);

  const requestPage = (nextPage: number, direction: "previous" | "next") => {
    const request = { page: nextPage, direction };
    lastPaginationFocus.current = request;
    paginationFocus.current = request;
    onPage(nextPage);
  };
  return (
    <section ref={railRef} className={styles.rail} aria-label="实盘成交" aria-busy={busy}
      onClickCapture={event => {
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest("[data-live-fill-retry]")) {
          // The retry control replaces the failed page request's fragment;
          // re-arm its original target explicitly before the fragment unmounts.
          paginationFocus.current = lastPaginationFocus.current;
        } else if (target?.closest("[data-live-fill-first]")) {
          const request = { page: 1, direction: "previous" as const };
          lastPaginationFocus.current = request;
          paginationFocus.current = request;
        }
      }}>
      <div className={styles.card}>
        <div className={styles.toolbar}>
          <span className={styles.count} role="status">{page.total} 笔成交</span>
          <FillDates key={from + "/" + to} from={from} to={to} onDates={onDates} busy={busy} />
          <nav ref={paginationRef} aria-label="成交分页" className={styles.pagination}>
            <span>每页 {LIVE_FILL_PAGE_SIZE} 笔</span>
            <button type="button" disabled={busy || page.page <= 1}
              data-library-focus="fill-page-prev"
              onClick={() => requestPage(page.page - 1, "previous")}>上一页</button>
            <span>{page.page} / {pages}</span>
            <button type="button" disabled={busy || page.page >= pages}
              data-library-focus="fill-page-next"
              onClick={() => requestPage(page.page + 1, "next")}>下一页</button>
          </nav>
        </div>
        <p className={styles.currencyHint}>报告计价仅影响参考折算，成交价格和费用保留原币。</p>
        <div className={styles.head}>
          <button type="button" disabled={busy} onClick={onSort} aria-describedby={sortDescriptionId}
            title={descending ? "当前按成交日期降序，点击切换为升序" : "当前按成交日期升序，点击切换为降序"}>
            成交日期 {descending ? "↓" : "↑"}
          </button>
          <span id={sortDescriptionId} hidden>
            当前按成交日期{descending ? "降序" : "升序"}，点击后切换为{descending ? "升序" : "降序"}
          </span>
          <span>标的</span><span>代码</span><span>方向</span>
          <span>数量</span><span>价格</span><span>费用</span><span>状态</span>
        </div>
        {status && <div className={styles.message} role="alert">{status}</div>}
        {!page.rows.length && !busy && (
          <p className={styles.empty}>当前筛选范围内没有成交，请调整成交日期或其他筛选条件。</p>
        )}
        {page.rows.map((row, rowIndex) => {
          const stock = instrument(row);
          const presentation = instrumentPresentation(stock);
          const status = state(row);
          const expanded = row.id === expandedId;
          const fullPrice = /^-?\d+\.\d{3,}$/.test(row.price) ? `${row.price} ${row.currency}` : undefined;
          const price = fullPrice ? new Decimal(row.price).toFixed(2, Decimal.ROUND_HALF_UP) : row.price;
          const nameId = presentation.originalName !== presentation.primaryName ? `${priceDescriptionPrefix}-name-${rowIndex}` : undefined;
          const priceDescriptionId = `${priceDescriptionPrefix}-price-${rowIndex}`;
          return (
            <Fragment key={row.id}>
              <button type="button" className={`library-fill-row ${styles.row}`}
                data-library-focus={`fill:${row.id}`} aria-expanded={expanded}
                aria-describedby={[nameId, fullPrice && priceDescriptionId].filter(Boolean).join(" ") || undefined}
                onFocus={fullPrice ? event => placePriceHint(event.currentTarget.querySelector("[data-full-price]")) : undefined}
                disabled={busy} onClick={() => onToggle(row)}>
                <span>{row.tradingDate}</span>
                <InstrumentName name={presentation} descriptionId={nameId} />
                <span>{stock.symbol}</span>
                <span>{row.side === "buy" ? "买入" : "卖出"}</span>
                <span>{row.quantity}</span>
                <span data-full-price={fullPrice} onMouseEnter={fullPrice ? event => placePriceHint(event.currentTarget) : undefined}>
                  {money(price, row.currency)}
                </span>
                <span>{row.fee === null ? "费用待核对" : money(row.fee, row.feeCurrency)}</span>
                <span className={styles.status} data-status={status}>{statusLabels[status]}</span>
                {fullPrice && <span id={priceDescriptionId} hidden>原价 {fullPrice}</span>}
              </button>
              {expanded && children}
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}
