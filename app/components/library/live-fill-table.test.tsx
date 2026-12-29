import { useEffect, useState } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LiveFillTable } from "./live-fill-table";
import type { LiveFill, LiveFillPage } from "../../lib/trades/live-fills";
import type { Instrument } from "../../lib/trades/types";

afterEach(() => {
  document.body.removeAttribute("tabindex");
  cleanup();
});

const stock: Instrument = {
  id: "CN-SH:600330", symbol: "600330", name: "天通股份", market: "CN-SH", currency: "CNY",
};

function row(id: string): LiveFill {
  return {
    id, instrumentId: stock.id, accountId: "account-live", tradingDate: "2026-01-02",
    side: "buy", quantity: "100", price: "10", fee: "1", currency: "CNY", feeCurrency: "CNY",
    episodeIds: [],
  };
}

function page(pageNumber: number, total: number): LiveFillPage {
  return { page: pageNumber, total, rows: Array.from({ length: Math.min(50, total) }, (_, index) => row(`${pageNumber}-${index}`)) };
}

function Harness({
  total = 100,
  initialPage = 1,
  fail = false,
  outside = false,
  delayMs = 0,
  onPage = vi.fn(),
}: {
  total?: number;
  initialPage?: number;
  fail?: boolean;
  outside?: boolean;
  delayMs?: number;
  onPage?: (page: number) => void;
}) {
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<React.ReactNode>();
  const changePage = (next: number) => {
    onPage(next);
    setStatus(undefined);
    setBusy(true);
    window.setTimeout(() => {
      if (fail) {
        setStatus("成交页读取失败");
        setBusy(false);
        return;
      }
      setCurrentPage(next);
      setBusy(false);
    }, delayMs);
  };
  useEffect(() => {
    // Native controls can be blurred by the browser when busy disables them.
    // Keep that real-world transition explicit in the jsdom harness.
    if (busy) {
      document.body.tabIndex = -1;
      document.body.focus();
    }
  }, [busy]);
  return <>
    {outside && <input aria-label="页面外控件" />}
    <LiveFillTable page={page(currentPage, total)} busy={busy} status={status}
      instrument={() => stock} state={() => "pending"} from="" to=""
      descending={false} expandedId={undefined} onToggle={vi.fn()} onSort={vi.fn()} onDates={vi.fn()}
      onPage={changePage}>
      <aside>详情</aside>
    </LiveFillTable>
  </>;
}

function RecoveryHarness({ outside = false }: { outside?: boolean }) {
  const [currentPage, setCurrentPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const loadPage = (next: number) => {
    setFailed(false);
    setBusy(true);
    window.setTimeout(() => {
      setCurrentPage(next);
      setBusy(false);
    }, 0);
  };
  const status = failed ? <>
    <button type="button" data-live-fill-retry onClick={() => loadPage(2)}>重试读取</button>
    <button type="button" data-live-fill-first onClick={() => {
      setFailed(false);
      setCurrentPage(1);
      setBusy(false);
    }}>返回第一页</button>
  </> : undefined;
  return <>
    {outside && <input aria-label="页面外控件" />}
    <LiveFillTable page={page(currentPage, 100)} busy={busy} status={status}
      instrument={() => stock} state={() => "pending"} from="" to=""
      descending={false} expandedId={undefined} onToggle={vi.fn()} onSort={vi.fn()} onDates={vi.fn()}
      onPage={() => {
        setBusy(true);
        window.setTimeout(() => {
          setFailed(true);
          setBusy(false);
        }, 0);
      }}>
      <aside>详情</aside>
    </LiveFillTable>
  </>;
}

it("restores focus to the available pagination control after page two returns to page one", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const next = screen.getByRole("button", { name: "下一页" });
  await user.click(next);
  await waitFor(() => expect(screen.getByText("2 / 2")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "上一页" })).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "上一页" }));
  await waitFor(() => expect(screen.getByText("1 / 2")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "下一页" })).toHaveFocus();
});

it("keeps the report-currency explanation visible beside live fills", () => {
  render(<LiveFillTable page={page(1, 1)} busy={false}
    instrument={() => stock} state={() => "pending"} from="" to=""
    descending={false} expandedId={undefined} onToggle={vi.fn()} onSort={vi.fn()} onDates={vi.fn()}
    onPage={vi.fn()}>
    <aside>详情</aside>
  </LiveFillTable>);

  expect(screen.getByText("报告计价仅影响参考折算，成交价格和费用保留原币。")).toBeVisible();
});

it("describes the current and next fill-date sort order without renaming the control", async () => {
  const onSort = vi.fn();
  const { rerender } = render(<LiveFillTable page={page(1, 1)} busy={false}
    instrument={() => stock} state={() => "pending"} from="" to=""
    descending={false} expandedId={undefined} onToggle={vi.fn()} onSort={onSort} onDates={vi.fn()}
    onPage={vi.fn()}>
    <aside>详情</aside>
  </LiveFillTable>);

  const ascending = screen.getByRole("button", { name: "成交日期 ↑" });
  expect(ascending).toHaveAttribute("title", "当前按成交日期升序，点击切换为降序");
  expect(ascending).toHaveAccessibleDescription("当前按成交日期升序，点击后切换为降序");
  await userEvent.setup().click(ascending);
  expect(onSort).toHaveBeenCalledOnce();

  rerender(<LiveFillTable page={page(1, 1)} busy={false}
    instrument={() => stock} state={() => "pending"} from="" to=""
    descending expandedId={undefined} onToggle={vi.fn()} onSort={onSort} onDates={vi.fn()}
    onPage={vi.fn()}>
    <aside>详情</aside>
  </LiveFillTable>);
  const descending = screen.getByRole("button", { name: "成交日期 ↓" });
  expect(descending).toHaveAttribute("title", "当前按成交日期降序，点击切换为升序");
  expect(descending).toHaveAccessibleDescription("当前按成交日期降序，点击后切换为升序");
});

it("supports keyboard pagination and keeps the native disabled state while busy", async () => {
  const user = userEvent.setup();
  const onPage = vi.fn();
  render(<Harness onPage={onPage} delayMs={500} />);
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
  expect(onPage).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.getByText("2 / 2")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "上一页" })).toHaveFocus();
});

it("restores the reverse button from the last page", async () => {
  const user = userEvent.setup();
  render(<Harness total={150} initialPage={3} />);
  const previous = screen.getByRole("button", { name: "上一页" });
  await user.click(previous);
  await waitFor(() => expect(screen.getByText("2 / 3")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "上一页" })).toHaveFocus();
});

it("does not steal focus after the user moves to another control during a request", async () => {
  const user = userEvent.setup();
  render(<Harness outside />);
  await user.click(screen.getByRole("button", { name: "下一页" }));
  const outside = screen.getByRole("textbox", { name: "页面外控件" });
  outside.focus();
  await waitFor(() => expect(screen.getByText("2 / 2")).toBeInTheDocument());
  outside.focus();
  expect(outside).toHaveFocus();
});

it("does not steal focus when the page request fails", async () => {
  const user = userEvent.setup();
  render(<Harness fail outside />);
  await user.click(screen.getByRole("button", { name: "下一页" }));
  const outside = screen.getByRole("textbox", { name: "页面外控件" });
  outside.focus();
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("读取失败"));
  expect(screen.getByText("1 / 2")).toBeInTheDocument();
  expect(outside).toHaveFocus();
});

it("focuses retry only for a failed pagination request, then restores pagination after retry", async () => {
  const user = userEvent.setup();
  render(<RecoveryHarness />);
  await user.click(screen.getByRole("button", { name: "下一页" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "重试读取" })).toHaveFocus());
  await user.click(screen.getByRole("button", { name: "重试读取" }));
  await waitFor(() => expect(screen.getByText("2 / 2")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "上一页" })).toHaveFocus();
});

it("restores the available pagination control after returning to the first page from an error", async () => {
  const user = userEvent.setup();
  render(<RecoveryHarness />);
  await user.click(screen.getByRole("button", { name: "下一页" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "重试读取" })).toHaveFocus());
  await user.click(screen.getByRole("button", { name: "返回第一页" }));
  await waitFor(() => expect(screen.getByText("1 / 2")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "下一页" })).toHaveFocus();
});

it("does not autofocus recovery on an initial failed page load", () => {
  render(<LiveFillTable page={page(1, 100)} busy={false}
    status={<button type="button" data-live-fill-retry>重试读取</button>}
    instrument={() => stock} state={() => "pending"} from="" to=""
    descending={false} expandedId={undefined} onToggle={vi.fn()} onSort={vi.fn()} onDates={vi.fn()}
    onPage={vi.fn()}>
    <aside>详情</aside>
  </LiveFillTable>);
  expect(screen.getByRole("button", { name: "重试读取" })).not.toHaveFocus();
});

it("keeps both controls disabled and inert on a single page", async () => {
  const user = userEvent.setup();
  render(<Harness total={50} outside />);
  const outside = screen.getByRole("textbox", { name: "页面外控件" });
  outside.focus();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
  outside.focus();
  expect(outside).toHaveFocus();
});
