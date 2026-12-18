import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LiveFillTable } from "./live-fill-table";
import { prepareLibraryLayout } from "./prepare-library-layout";

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  cleanup();
  vi.unstubAllGlobals();
});

function fixture(expandedId?: string, price = "10", fee = "1") {
  const jobs: Array<() => void> = [];
  vi.stubGlobal("scheduler", { yield: () => new Promise<void>(resolve => jobs.push(resolve)) });
  const rows = Array.from({length: 50}, (_, index) => ({
    id: String(index), instrumentId: "CN-SH:600330", accountId: "A", tradingDate: "2026-01-02",
    side: "buy" as const, quantity: "100", price: index === 0 ? price : "10", fee, currency: "CNY",
    feeCurrency: "CNY", episodeIds: [],
  }));
  const { container, unmount } = render(
    <main className="trade-review-app">
      <div className="workspace library-mode">
        <section className="trade-library">
          <LiveFillTable page={{ page: 1, total: 50, rows }} busy={false} descending={false}
            instrument={({instrumentId}) => ({ id: instrumentId, symbol: "600330", name: "天通股份", market: "CN-SH", currency: "CNY" })}
            state={() => "pending"} expandedId={expandedId} from="" to=""
            onSort={vi.fn()} onDates={vi.fn()} onPage={vi.fn()} onToggle={vi.fn()}>
            <aside>详情</aside>
          </LiveFillTable>
        </section>
      </div>
    </main>
  );
  const section = container.querySelector<HTMLElement>(".trade-library")!;
  const owner = section.parentElement!;
  const buttons = section.querySelectorAll<HTMLButtonElement>(".library-fill-row");
  return { jobs, buttons, unmount, owner, start: () => prepareLibraryLayout(section, owner) };
}

it("prepares the fill page in 8 + 21 + 21 rows before exposing the buttons", async () => {
  const { jobs, buttons, owner, start } = fixture();
  const request = start();
  for (const index of [7, 28]) {
    expect(owner.querySelector("[data-layout-cut]")).toBe(buttons[index]);
    expect(owner.closest("main")).toHaveAttribute("inert");
    jobs.shift()!();
    await Promise.resolve();
  }
  expect(request?.pending).toBe(false);
  expect(owner.querySelector("[data-layout-cut]")).toBeNull();
  expect(owner.closest("main")).not.toHaveAttribute("inert");
  buttons[49].focus();
  expect(start()).toBeUndefined();
  expect(buttons[49]).toHaveFocus();
});

it("skips a fill page with inline detail", () => {
  expect(fixture("12").start()).toBeUndefined();
});

it.each(["switch", "unmount"])("releases the initial layout on %s", async action => {
  const { jobs, owner, unmount, start } = fixture();
  const request = start();
  if (action === "switch") owner.classList.remove("library-mode");
  else unmount();
  jobs.shift()!();
  await Promise.resolve();
  expect(request?.pending).toBe(false);
  expect(owner.querySelector("[data-layout-cut]")).toBeNull();
  expect(owner.closest("main")).not.toHaveAttribute("inert");
  expect(document.querySelector(".review-workspace-loading")).toBeNull();
});

it("rounds only the displayed fill price and exposes its source on the existing row", () => {
  const { buttons } = fixture(undefined, "12.345", "1.234");
  expect(buttons[0].children[5]).toHaveTextContent(/^12\.35 CNY$/);
  expect(buttons[0].children[5]).toHaveAttribute("data-full-price", "12.345 CNY");
  expect(buttons[0]).toHaveAccessibleDescription("原价 12.345 CNY");
  expect(buttons[0].children[6]).toHaveTextContent(/^1\.234 CNY$/);
  expect(buttons[1].children[5]).toHaveTextContent(/^10\.00 CNY$/);
  expect(buttons[1].children[5]).not.toHaveAttribute("data-full-price");
});
