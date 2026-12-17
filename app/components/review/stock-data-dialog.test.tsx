import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StockDataDialog } from "./stock-data-dialog";
import type { TradeExecution } from "../../lib/trades/types";
beforeEach(() => { Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView; });
const instrument = { id: "US:QZTA", symbol: "QZTA", name: "Synthetic Alpha", market: "US", currency: "USD" };
const execution: TradeExecution = { id: "original", instrument, accountId: "a", accountLabel: "账户A", source: { platform: "tiger", row: 0 }, executedAt: "2027-03-11T14:22:31Z", side: "buy", quantity: "12", price: "17.35", fee: "0" };
it("requires explicit historical reveal and confirms a correction before writing", async () => {
 const user = userEvent.setup(); const onRevise = vi.fn().mockResolvedValue(undefined); const loadHistory = vi.fn().mockResolvedValue([]);
 render(<StockDataDialog loadRawExecution={async record => record} instrument={instrument} initialAccountId="a" executions={[execution]} cursor="2027-03-10T00:00:00Z" marketSummary="行情部分可用" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={onRevise} loadHistory={loadHistory} onSupplement={vi.fn()} retainedReviews={[]} />);
 expect(screen.queryByText(/17.35/)).not.toBeInTheDocument(); expect(loadHistory).not.toHaveBeenCalled();
 await user.click(screen.getByRole("button", { name: "查看完整数据并暂停复盘" }));
 await user.click(screen.getByRole("button", { name: "编辑成交" }));
 await user.clear(screen.getByLabelText("数量")); await user.type(screen.getByLabelText("数量"), "24");
 await user.type(screen.getByLabelText("修订原因"), "核对原凭证");
 await user.click(screen.getByRole("button", { name: "预览修改" }));
 expect(onRevise).not.toHaveBeenCalled(); expect(screen.getByText("确认本次修订")).toBeInTheDocument();
 await user.click(screen.getByRole("button", { name: "确认保存修订" }));
 await waitFor(() => expect(onRevise).toHaveBeenCalledWith(expect.objectContaining({ instrumentId: instrument.id, accountId: "a", changes: [{ before: execution, after: expect.objectContaining({ quantity: "24" }) }] })));
});
it("retains source time precision when only quantity changes", async () => {
 const user=userEvent.setup(); const onRevise=vi.fn().mockResolvedValue(undefined);
 const precise={...execution,executedAt:"2027-03-11T14:22:31.123Z",source:{...execution.source,timePrecision:"date-only" as const,sourceTimestampText:"2027-03-11"}};
 render(<StockDataDialog loadRawExecution={async record => record} instrument={instrument} initialAccountId="a" executions={[precise]} marketSummary="本地行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={onRevise} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));await user.clear(screen.getByLabelText("数量"));await user.type(screen.getByLabelText("数量"),"24");await user.type(screen.getByLabelText("修订原因"),"核对数量");await user.click(screen.getByRole("button",{name:"预览修改"}));await user.click(screen.getByRole("button",{name:"确认保存修订"}));
 expect(onRevise.mock.calls[0][0].changes[0].after).toMatchObject({executedAt:precise.executedAt,source:precise.source,quantity:"24"});
});
it("recovers the account from revision history after every execution was removed", async () => {
 const user=userEvent.setup();const onSupplement=vi.fn();
 render(<StockDataDialog loadRawExecution={async record => record} instrument={instrument} initialAccountId="" executions={[]} marketSummary="本地行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={vi.fn()} loadHistory={vi.fn().mockResolvedValue([{id:"removed",instrumentId:instrument.id,accountId:"a",reason:"移除误单",recordedAt:"2026-09-06T00:00:00Z",changes:[{before:execution,after:null}]}])} onSupplement={onSupplement} retainedReviews={[]} />);
 await waitFor(()=>expect(screen.getByRole("combobox",{name:"当前账户"})).toHaveValue("a"));
 await user.click(screen.getByRole("button",{name:"为本股补充文件"}));expect(onSupplement).toHaveBeenCalledWith("a","file");
});

it("keeps an unknown fee unknown and cancel does not write", async () => {
 const user=userEvent.setup(); const onRevise=vi.fn(); const onClose=vi.fn();
 const unknown={...execution, source:{...execution.source, feeStatus:"unknown" as const}};
 render(<StockDataDialog loadRawExecution={async record => record} instrument={instrument} initialAccountId="a" executions={[unknown]} marketSummary="本地行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={onClose} onRevise={onRevise} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 expect(screen.getByText("费用（未知）")).toBeInTheDocument();
 await user.click(screen.getByRole("button",{name:"取消修改"}));
 expect(onRevise).not.toHaveBeenCalled();
});

it("keeps date-only precision when changing the date and hides history while editing", async () => {
 const user=userEvent.setup(); const onRevise=vi.fn().mockResolvedValue(undefined);
 const dateOnly={...execution,source:{...execution.source,timePrecision:"date-only" as const,sourceTimestampText:"2027-03-11"},executedAt:"2027-03-11T00:00:00.000Z"};
 const loadHistory=vi.fn().mockResolvedValue([{id:"r1",instrumentId:instrument.id,accountId:"a",reason:"旧修订",recordedAt:"2026-09-01T00:00:00Z",changes:[{before:dateOnly,after:null}]}]);
 render(<StockDataDialog loadRawExecution={async record => record} instrument={instrument} initialAccountId="a" executions={[dateOnly]} marketSummary="行情完整" marketDetails={Array.from({length:50},(_,i)=>`技术日志 ${i}`)} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={onRevise} loadHistory={loadHistory} onSupplement={vi.fn()} retainedReviews={[]} />);
 expect(screen.getByText(/查看行情覆盖与技术诊断（50 项）/).closest("details")).not.toHaveAttribute("open");
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 expect(screen.queryByText(/修订历史（/)).not.toBeInTheDocument();
 await user.clear(screen.getByLabelText("成交时间（交易所时区）")); await user.type(screen.getByLabelText("成交时间（交易所时区）"),"2026-07-25");
 await user.type(screen.getByLabelText("修订原因"),"修正日期"); await user.click(screen.getByRole("button",{name:"预览修改"})); await user.click(screen.getByRole("button",{name:"确认保存修订"}));
 await waitFor(() => expect(onRevise).toHaveBeenCalled());
 expect(onRevise.mock.calls[0][0].changes[0].after).toMatchObject({source:{timePrecision:"date-only",sourceTimestampText:"2026-07-25"}});
 expect(onRevise.mock.calls[0][0].changes[0].after?.source.feeStatus).toBeUndefined();
});

it("focuses and centers saved feedback once after success, never on failure", async () => {
 const user = userEvent.setup();
 const scroll = vi.fn();
 const focus = vi.spyOn(HTMLElement.prototype, "focus");
 Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
 let resolveHistory!: (value: never[]) => void;
 const history = vi.fn().mockResolvedValueOnce([]).mockImplementationOnce(() => new Promise<never[]>(resolve => { resolveHistory = resolve; }));
 const onRevise = vi.fn().mockRejectedValueOnce(new Error("保存失败")).mockResolvedValueOnce(undefined);
 render(<StockDataDialog loadRawExecution={async record => record} instrument={instrument} initialAccountId="a" executions={[execution]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={onRevise} loadHistory={history} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button", {name:"编辑成交"}));
 await user.clear(screen.getByLabelText("数量")); await user.type(screen.getByLabelText("数量"), "200");
 await user.type(screen.getByLabelText("修订原因"), "核对数量"); await user.click(screen.getByRole("button", {name:"预览修改"}));
 await user.click(screen.getByRole("button", {name:"确认保存修订"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("保存失败");
 expect(screen.getByText("确认本次修订")).toBeInTheDocument();
 expect(screen.queryByText("修订已保存，成交与回合已更新。")).not.toBeInTheDocument();
 expect(scroll.mock.contexts.every(element => element instanceof HTMLButtonElement && element.textContent === "取消读取")).toBe(true);
 await user.click(screen.getByRole("button", {name:"确认保存修订"}));
 const status = await screen.findByText("修订已保存，成交与回合已更新。");
 await waitFor(() => expect(status).toHaveFocus());
 expect(scroll.mock.contexts.filter(element => element === status)).toHaveLength(1);
 expect(scroll.mock.calls[scroll.mock.contexts.indexOf(status)]).toEqual([{block:"center"}]);
 expect(focus).toHaveBeenCalledWith({preventScroll:true});
 expect(onRevise.mock.calls[0][0]).toEqual(onRevise.mock.calls[1][0]);
 await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
 await act(async () => { resolveHistory([]); });
 expect(scroll.mock.contexts.filter(element => element === status)).toHaveLength(1);
});

it("repositions clipped focused feedback on resize without stealing focus, and cleans up", async () => {
 const user = userEvent.setup(); const scroll = vi.fn(); const focus = vi.spyOn(HTMLElement.prototype, "focus");
 Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
 const view = render(<StockDataDialog loadRawExecution={async record => record} instrument={instrument} initialAccountId="a" executions={[execution]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={vi.fn().mockResolvedValue(undefined)} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button", {name:"编辑成交"})); await user.type(screen.getByLabelText("修订原因"), "核对");
 await user.click(screen.getByRole("button", {name:"预览修改"})); await user.click(screen.getByRole("button", {name:"确认保存修订"}));
 const status = await screen.findByText("修订已保存，成交与回合已更新。"); const dialog = screen.getByRole("dialog"); const header = dialog.querySelector("header")!;
 const rect = (top: number, bottom: number) => ({top,bottom,left:0,right:100,width:100,height:bottom-top,x:0,y:top,toJSON:()=>({})});
 vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(rect(0, 500)); vi.spyOn(header, "getBoundingClientRect").mockReturnValue(rect(0, 80));
 const statusRect = vi.spyOn(status, "getBoundingClientRect").mockReturnValue(rect(100, 120));
 const focusCount = focus.mock.calls.length; const statusScrollCount = () => scroll.mock.contexts.filter(element => element === status).length; const initialScroll = statusScrollCount();
 window.dispatchEvent(new Event("resize")); expect(statusScrollCount()).toBe(initialScroll);
 statusRect.mockReturnValue(rect(490, 520)); window.dispatchEvent(new Event("resize")); expect(statusScrollCount()).toBe(initialScroll + 1);
 statusRect.mockReturnValue(rect(60, 75)); window.dispatchEvent(new Event("resize")); expect(statusScrollCount()).toBe(initialScroll + 2);
 expect(focus).toHaveBeenCalledTimes(focusCount);
 screen.getByText(/修订历史（/).focus(); window.dispatchEvent(new Event("resize")); expect(statusScrollCount()).toBe(initialScroll + 2);
 await user.click(screen.getByRole("button", {name:"编辑成交"})); window.dispatchEvent(new Event("resize")); expect(statusScrollCount()).toBe(initialScroll + 2);
 await user.click(screen.getByRole("button", {name:"取消修改"})); window.dispatchEvent(new Event("resize")); expect(statusScrollCount()).toBe(initialScroll + 2);
 view.unmount(); window.dispatchEvent(new Event("resize")); expect(statusScrollCount()).toBe(initialScroll + 2);
});

it("clears a saved revision and offers reload when identity verification fails", async () => {
 const user = userEvent.setup();
 Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
 const onRevise = vi.fn().mockResolvedValue({kind:"verification-failed"});
 const history = vi.fn().mockResolvedValue([]);
 render(<StockDataDialog loadRawExecution={async record => record} instrument={instrument} initialAccountId="a" executions={[execution]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={onRevise} loadHistory={history} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 await user.type(screen.getByLabelText("修订原因"),"核对");
 await user.click(screen.getByRole("button",{name:"预览修改"}));
 await user.click(screen.getByRole("button",{name:"确认保存修订"}));
 expect(await screen.findByText(/修订已保存，但本地数据或回合核对未完成/)).toBeInTheDocument();
 expect(screen.getByRole("button",{name:"重新载入已保存数据"})).toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"确认保存修订"})).not.toBeInTheDocument();
 expect(onRevise).toHaveBeenCalledTimes(1);
 await waitFor(()=>expect(history).toHaveBeenCalledTimes(2));
});

it("uses the authoritative raw execution as the revision snapshot", async () => {
 const user = userEvent.setup(); const onRevise = vi.fn().mockResolvedValue(undefined);
 const raw = {...execution, accountLabel:"原始账户", source:{...execution.source, row:42}};
 const prepared = {...execution, accountLabel:"展示账户", source:{...execution.source, row:99}};
 const loadRawExecution = vi.fn().mockResolvedValue(raw);
 render(<StockDataDialog loadRawExecution={loadRawExecution} instrument={instrument} initialAccountId="a" executions={[prepared]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={onRevise} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 await user.clear(await screen.findByLabelText(/费用（已知/)); await user.type(screen.getByLabelText(/费用（已知/), "11");
 await user.type(screen.getByLabelText("修订原因"),"核对");
 await user.click(screen.getByRole("button",{name:"预览修改"})); await user.click(screen.getByRole("button",{name:"确认保存修订"}));
 expect(loadRawExecution).toHaveBeenCalled();
 expect(onRevise.mock.calls[0][0].changes[0]).toEqual({before:raw,after:{...raw,fee:"11",source:{...raw.source,feeStatus:"reported"}}});
});

it("aborts a cancelled raw read and ignores its late response", async () => {
 const user = userEvent.setup(); let resolve!: (value: TradeExecution) => void; let signal!: AbortSignal;
 const loader = vi.fn((_record: TradeExecution, requestSignal: AbortSignal) => { signal = requestSignal; return new Promise<TradeExecution>(done => { resolve = done; }); });
 render(<StockDataDialog loadRawExecution={loader} instrument={instrument} initialAccountId="a" executions={[execution]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={vi.fn()} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 expect(screen.getByText(/正在读取原始成交/)).toBeInTheDocument();
 await user.click(screen.getByRole("button",{name:"取消读取"}));
 expect(signal.aborted).toBe(true);
 await act(async () => resolve(execution));
 expect(screen.queryByLabelText("修订原因")).not.toBeInTheDocument();
});

it("keeps the current read controller when an earlier cancelled read settles", async () => {
 const user = userEvent.setup(); const signals: AbortSignal[] = []; const resolves: Array<(value: TradeExecution) => void> = [];
 const loader = vi.fn((_record: TradeExecution, signal: AbortSignal) => { signals.push(signal); return new Promise<TradeExecution>(resolve => { resolves.push(resolve); }); });
 render(<StockDataDialog loadRawExecution={loader} instrument={instrument} initialAccountId="a" executions={[execution]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={vi.fn()} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 await user.click(screen.getByRole("button",{name:"取消读取"}));
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 await act(async () => resolves[0](execution));
 await user.click(screen.getByRole("button",{name:"取消读取"}));
 expect(signals[0].aborted).toBe(true);
 expect(signals[1].aborted).toBe(true);
 await act(async () => resolves[1](execution));
 expect(screen.queryByLabelText("修订原因")).not.toBeInTheDocument();
});

it("removes using the authoritative raw before snapshot", async () => {
 const user = userEvent.setup(); const onRevise = vi.fn().mockResolvedValue(undefined);
 const raw = {...execution, accountLabel:"原始账户", source:{...execution.source,row:42}};
 const prepared = {...execution, accountLabel:"展示账户", source:{...execution.source,row:99}};
 render(<StockDataDialog loadRawExecution={vi.fn().mockResolvedValue(raw)} instrument={instrument} initialAccountId="a" executions={[prepared]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={onRevise} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"移除此记录"}));
 await user.type(await screen.findByLabelText("修订原因"),"误导入");
 await user.click(screen.getByRole("button",{name:"预览修改"}));
 await user.click(screen.getByRole("button",{name:"确认保存修订"}));
 expect(onRevise.mock.calls[0][0].changes).toEqual([{before:raw,after:null}]);
});

it("rejects a raw execution with a mismatched market", async () => {
 const user = userEvent.setup(); const onRevise = vi.fn();
 const wrong = {...execution,instrument:{...instrument,market:"HK"}};
 render(<StockDataDialog loadRawExecution={vi.fn().mockResolvedValue(wrong)} instrument={instrument} initialAccountId="a" executions={[execution]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={onRevise} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("原始成交身份不匹配");
 expect(screen.queryByLabelText("修订原因")).not.toBeInTheDocument();
 expect(onRevise).not.toHaveBeenCalled();
});

it("scrolls the pending read cancellation into view and focuses it", async () => {
 const user = userEvent.setup(); const scroll = vi.fn(); const focus = vi.spyOn(HTMLElement.prototype, "focus");
 Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
 const loader = vi.fn(() => new Promise<TradeExecution>(() => {}));
 const view = render(<StockDataDialog loadRawExecution={loader} instrument={instrument} initialAccountId="a" executions={[execution]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={vi.fn()} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 const cancel = screen.getByRole("button",{name:"取消读取"});
 expect(scroll).toHaveBeenCalledExactlyOnceWith({block:"center"});
 expect(cancel).toHaveFocus();
 expect(focus).toHaveBeenCalledWith({preventScroll:true});
 await user.keyboard("{Enter}");
 expect(screen.queryByRole("button",{name:"取消读取"})).not.toBeInTheDocument();
 const count = scroll.mock.calls.length;
 view.unmount(); window.dispatchEvent(new Event("resize"));
 expect(scroll).toHaveBeenCalledTimes(count);
});

it("keeps the pending cancel visible on resize and removes its listener", async () => {
 const user = userEvent.setup(); const scroll = vi.fn(); const focus = vi.spyOn(HTMLElement.prototype, "focus");
 Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
 const view = render(<StockDataDialog loadRawExecution={() => new Promise<TradeExecution>(() => {})} instrument={instrument} initialAccountId="a" executions={[execution]} marketSummary="行情完整" marketDetails={[]} refreshing={false} onRefresh={vi.fn()} onClose={vi.fn()} onRevise={vi.fn()} loadHistory={vi.fn().mockResolvedValue([])} onSupplement={vi.fn()} retainedReviews={[]} />);
 await user.click(screen.getByRole("button",{name:"编辑成交"}));
 const button = screen.getByRole("button",{name:"取消读取"}); const dialog = screen.getByRole("dialog"); const header = dialog.querySelector("header")!;
 const rect = (top:number,bottom:number) => ({top,bottom,left:0,right:100,width:100,height:bottom-top,x:0,y:top,toJSON:()=>({})});
 vi.spyOn(dialog,"getBoundingClientRect").mockReturnValue(rect(0,500)); vi.spyOn(header,"getBoundingClientRect").mockReturnValue(rect(0,80));
 const buttonRect = vi.spyOn(button,"getBoundingClientRect").mockReturnValue(rect(100,120));
 const initial = scroll.mock.calls.length; const focusCount = focus.mock.calls.length;
 window.dispatchEvent(new Event("resize")); expect(scroll).toHaveBeenCalledTimes(initial);
 buttonRect.mockReturnValue(rect(490,520)); window.dispatchEvent(new Event("resize")); expect(scroll).toHaveBeenCalledTimes(initial+1);
 buttonRect.mockReturnValue(rect(60,75)); window.dispatchEvent(new Event("resize")); expect(scroll).toHaveBeenCalledTimes(initial+2);
 expect(focus).toHaveBeenCalledTimes(focusCount);
 await user.click(button); window.dispatchEvent(new Event("resize")); expect(scroll).toHaveBeenCalledTimes(initial+2);
 view.unmount(); window.dispatchEvent(new Event("resize")); expect(scroll).toHaveBeenCalledTimes(initial+2);
});
