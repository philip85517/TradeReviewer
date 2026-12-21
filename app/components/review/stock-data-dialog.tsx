"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import Decimal from "decimal.js";
import type { Instrument, TradeExecution } from "../../lib/trades/types";
import type { TradeRevision, TradeRevisionRequest, TradeChange } from "../../lib/storage/trade-revisions";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import { marketTimeZone } from "../../lib/market/trading-date";
import { marketLocalTimestampToIso } from "../../lib/market/providers/errors";
import { useModalFocus } from "../import/use-modal-focus";
import "./stock-data-dialog.css";

export type RevisionOutcome = { kind: "verification-failed" };
type Props = {
 accountLabels?: ReadonlyMap<string, string>;
 instrument: Instrument; initialAccountId: string; executions: TradeExecution[]; cursor?: string;
 revealedExecutionIds?: ReadonlySet<string>;
 marketSummary: string; marketDetails: string[]; refreshing: boolean;
 onFullDataReveal?: () => boolean;
 onRefresh: () => void; onClose: () => void; onRevise: (input: TradeRevisionRequest) => Promise<void | RevisionOutcome>;
 loadRawExecution: (record: TradeExecution, signal: AbortSignal) => Promise<TradeExecution>;
 loadHistory: (instrumentId: string) => Promise<TradeRevision[]>;
 onSupplement: (accountId: string, kind: "file" | "screenshot") => void;
 retainedReviews: Array<{ review?: EpisodeReviewRecord; episodeId: string; drawingCount: number; drawings?: unknown[] }>;
};
type Precision = "date-only" | "second";
const dateOnlyText = (value: string | undefined) => {
 if (!value) return "";
 const match = value.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
 return match ? `${match[1]}-${match[2].padStart(2,"0")}-${match[3].padStart(2,"0")}` : value.slice(0,10);
};
const localTime = (value: string, timezone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23" }).format(new Date(value)).replace(" ","T");
const beijingTime = (value: string, precision: Precision, exchangeTimezone: string) => {
 if (precision === "date-only") return value ? `${value}（仅日期，无法换算时刻）` : "日期未知";
 if (!value) return "未填写";
 try { return localTime(marketLocalTimestampToIso(value.replace("T", " "), exchangeTimezone), "Asia/Shanghai"); } catch { return "无法换算"; }
};
const describe = (record: TradeExecution | null) => record ? `${record.source.timePrecision === "date-only" ? dateOnlyText(record.source.sourceTimestampText) || "日期未知" : localTime(record.executedAt, marketTimeZone(record.instrument.market))} · ${record.source.timePrecision === "date-only" ? "仅日期" : "精确时间"} · ${record.side === "buy" ? "买入" : "卖出"} ${record.quantity} @ ${record.price} ${record.instrument.currency} · 费用 ${record.source.feeStatus === "unknown" ? "未知" : `${record.fee} ${record.instrument.currency}`}` : "无记录";
function Changes({ changes }: { changes: TradeChange[] }) {
 return <div className="trade-change-list">{changes.map((change, index) => <div key={index}><p><strong>修改前：</strong>{describe(change.before)}</p><p><strong>修改后：</strong>{describe(change.after)}</p></div>)}</div>;
}
export function StockDataDialog(props: Props) {
 const [revealed, setRevealed] = useState(!props.cursor && !props.onFullDataReveal);
 const [revealError, setRevealError] = useState(false);
 const [chosenAccountId, setAccountId] = useState(props.initialAccountId);
 const [editing, setEditing] = useState<{ before: TradeExecution | null; remove: boolean }>();
 const [form, setForm] = useState({ time: "", precision: "second" as Precision, side: "buy", quantity: "", price: "", fee: "", feeKnown: true, reason: "" });
 const [preview, setPreview] = useState<TradeRevisionRequest>();
 const aliveRef = useRef(true);
 useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);
 const readGeneration = useRef(0);
 const readController = useRef<AbortController | null>(null);
 useEffect(() => () => { readController.current?.abort(); readGeneration.current++; }, []);
 const [reading, setReading] = useState(false);
 const cancelReadRef = useRef<HTMLButtonElement>(null);
 const cancelRead = () => { readGeneration.current++; readController.current?.abort(); readController.current = null; setReading(false); };
 const [busy, setBusy] = useState(false); const [error, setError] = useState("");
 const [history, setHistory] = useState<TradeRevision[]>([]); const [historyError, setHistoryError] = useState(""); const [historyAttempt, setHistoryAttempt] = useState(0);
 const accountId = chosenAccountId || history[0]?.accountId || "";
 const [saved, setSaved] = useState(false);
 const [verificationFailed, setVerificationFailed] = useState(false);
 const savedRef = useRef<HTMLParagraphElement>(null);
 const close = () => { if (busy) return; cancelRead(); if (editing || preview) { setError("有未保存的修订；请先取消修改或保存后再关闭。"); return; } props.onClose(); };
 const dialogRef = useModalFocus(close);
 useLayoutEffect(() => {
   const button = cancelReadRef.current;
   const dialog = dialogRef.current;
   if (!reading || !button || !dialog) return;
   button.scrollIntoView({ block: "center" });
   button.focus({ preventScroll: true });
   const repositionIfClipped = () => {
     const bounds = dialog.getBoundingClientRect();
     const header = dialog.querySelector(":scope > header")?.getBoundingClientRect();
     const buttonBounds = button.getBoundingClientRect();
     if (buttonBounds.top < Math.max(bounds.top, header?.bottom ?? bounds.top) || buttonBounds.bottom > bounds.bottom) {
       button.scrollIntoView({ block: "center" });
     }
   };
   window.addEventListener("resize", repositionIfClipped);
   return () => window.removeEventListener("resize", repositionIfClipped);
 }, [reading, dialogRef]);
 useLayoutEffect(() => {
   const feedback = savedRef.current;
   const dialog = dialogRef.current;
   if (!saved || !feedback || !dialog) return;
   feedback.scrollIntoView({ block: "center" });
   feedback.focus({ preventScroll: true });
   const repositionIfClipped = () => {
     if (document.activeElement !== feedback) return;
     const bounds = dialog.getBoundingClientRect();
     const header = dialog.querySelector(":scope > header")?.getBoundingClientRect();
     const feedbackBounds = feedback.getBoundingClientRect();
     const readableTop = Math.max(bounds.top, header?.bottom ?? bounds.top);
     if (feedbackBounds.top < readableTop || feedbackBounds.bottom > bounds.bottom) {
       feedback.scrollIntoView({ block: "center" });
     }
   };
   window.addEventListener("resize", repositionIfClipped);
   return () => window.removeEventListener("resize", repositionIfClipped);
 }, [saved, dialogRef]);
 const accounts = useMemo(() => new Map([[props.initialAccountId, props.executions.find(e=>e.accountId===props.initialAccountId)?.accountLabel ?? props.initialAccountId] as const, ...props.executions.map(e=>[e.accountId,e.accountLabel] as const), ...history.map(revision=>[revision.accountId,(revision.changes[0]?.before ?? revision.changes[0]?.after)?.accountLabel ?? revision.accountId] as const)].filter(([id])=>Boolean(id))), [props.executions,props.initialAccountId,history]);
 const { loadHistory, instrument: { id: historyInstrumentId } } = props;
 const records = props.executions.filter(record=>record.accountId===accountId);
 const cursor = props.cursor;
 const revealedCount = !revealed || !cursor ? undefined : records.filter(record =>
   props.revealedExecutionIds?.has(record.id) ?? (Date.parse(record.executedAt) <= Date.parse(cursor))
 ).length;
 useEffect(() => {
   if (!revealed) return;
   let active = true;
   loadHistory(historyInstrumentId).then(value=>{if(active){setHistory(value);setHistoryError("");}}).catch(()=>{if(active)setHistoryError("修订历史读取失败，当前成交仍可核对。");});
   return ()=>{active=false;};
 }, [revealed, loadHistory, historyInstrumentId, historyAttempt]);
 async function readAndEdit(record: TradeExecution, remove = false) {
   const generation = ++readGeneration.current;
   readController.current?.abort();
   const controller = new AbortController(); readController.current = controller;
   setReading(true); setError("");
   try {
     const raw = await props.loadRawExecution(record, controller.signal);
     if (!aliveRef.current || generation !== readGeneration.current) return;
     if (raw.id !== record.id || raw.accountId !== accountId || raw.instrument.id !== props.instrument.id || raw.instrument.market !== props.instrument.market) throw new Error("原始成交身份不匹配，请重新载入。");
     edit(raw, remove);
   } catch (error) { if (aliveRef.current && generation === readGeneration.current) setError(error instanceof Error ? error.message : "读取原始成交失败，请重试。"); }
   finally { if (aliveRef.current && generation === readGeneration.current) setReading(false); if (readController.current === controller) readController.current = null; }
 }
 function edit(before: TradeExecution | null, remove = false) {
   setEditing({before, remove});setPreview(undefined);setError("");setSaved(false);setVerificationFailed(false);
   const precision = before?.source.timePrecision === "date-only" ? "date-only" : "second";
   const timezone = marketTimeZone(before?.instrument.market ?? props.instrument.market);
   setForm({time: before ? (precision === "date-only" ? dateOnlyText(before.source.sourceTimestampText) || localTime(before.executedAt, timezone).slice(0,10) : localTime(before.executedAt, timezone)) : "", precision, side: before?.side ?? "buy",quantity: before?.quantity ?? "",price:before?.price ?? "",fee:before?.fee ?? "",feeKnown: before?.source.feeStatus !== "unknown",reason:""});
 }
 function prepare() {
   if (!editing || !form.reason.trim()) {setError("请填写修订原因。");return;}
   try {
     let after: TradeExecution | null = null;
     if (!editing.remove) {
       for (const field of ["quantity","price"] as const) { const value = new Decimal(form[field]); if (!value.isFinite() || value.lte(0)) throw new Error(); }
       if (form.feeKnown) { const value = new Decimal(form.fee); if (!value.isFinite() || value.lt(0)) throw new Error(); }
       if (!form.time) throw new Error();
       const dateOnly = form.precision === "date-only";
       const timezone = marketTimeZone(props.instrument.market);
       const originalValue = editing.before ? (editing.before.source.timePrecision === "date-only" ? dateOnlyText(editing.before.source.sourceTimestampText) : localTime(editing.before.executedAt, timezone)) : undefined;
       const timeChanged = !editing.before || form.time !== originalValue || (editing.before.source.timePrecision ?? "second") !== form.precision;
       // Keep date-only evidence date-only on write.  Converting it through a
       // local midnight instant would silently invent timezone precision and
       // change the historical source contract.
       const executedAt = dateOnly
         ? form.time
         : timeChanged
           ? marketLocalTimestampToIso(form.time.replace("T"," "), timezone)
           : editing.before!.executedAt;
       const preservedDateSource = dateOnly ? { timePrecision: "date-only" as const, sourceTimestampText: form.time, sourceTimezone: timezone } : { timePrecision: "second" as const, sourceTimestampText: form.time.replace("T"," "), sourceTimezone:timezone };
       after = { id: editing.before?.id ?? `manual:${crypto.randomUUID()}`, instrument: editing.before?.instrument ?? props.instrument, accountId, accountLabel: editing.before?.accountLabel ?? accounts.get(accountId) ?? accountId, source: { ...(editing.before?.source ?? { platform:"manual", row:0 }), ...(timeChanged ? preservedDateSource : {}) }, executedAt, side:form.side === "sell" ? "sell":"buy", quantity:form.quantity,price:form.price,fee:form.feeKnown ? form.fee : (editing.before?.fee || "0") };
       const feeWasUnchanged = Boolean(editing.before && form.fee === editing.before.fee && editing.before.source.feeStatus === undefined);
       after.source = { ...after.source, ...(form.feeKnown ? (feeWasUnchanged ? {} : { feeStatus: "reported" as const }) : { feeStatus: "unknown" as const }) };
     }
     setPreview({ id:crypto.randomUUID(),instrumentId:props.instrument.id,accountId,reason:form.reason.trim(),changes:[{before:editing.before,after}] });setError("");
   } catch { setError("请输入有效时间、正数数量和价格，以及非负费用。"); }
 }
 async function save() {
   if (!preview || busy) return;setBusy(true);setError("");
   try {const outcome = await props.onRevise(preview);if (!aliveRef.current) return;setVerificationFailed(outcome?.kind === "verification-failed");setPreview(undefined);setEditing(undefined);setSaved(true);setHistoryAttempt(value=>value+1);} catch(e) {if (aliveRef.current) setError(e instanceof Error?e.message:"修订未保存，请重试。");} finally{if (aliveRef.current) setBusy(false);}
 }
 return <div className="modal-backdrop stock-data-backdrop"><section ref={dialogRef} className="stock-data-dialog" role="dialog" aria-modal="true" aria-label="检查与修复当前股票数据">
   <header><div><small>当前股票数据</small><h2>{props.instrument.name}（{props.instrument.symbol}）</h2></div><button aria-label="关闭数据检查" disabled={busy} onClick={close}><X size={20}/></button></header>
   {!revealed ? <div className="data-reveal-warning"><p>当前回放只显示游标之前的成交，未显示不代表记录缺失。</p><p>数据检查会展示该股票的完整交易历史，包括尚未回放的成交。</p><button className="primary-action" onClick={()=>{ if (props.onFullDataReveal && !props.onFullDataReveal()) { setRevealError(true); return; } setRevealError(false); setRevealed(true); }}>查看完整数据并暂停复盘</button>{revealError && <p role="alert">复盘尚未准备好，请稍后重试。</p>}</div> : <>
   <label>当前账户<select aria-label="当前账户" disabled={busy || reading || Boolean(editing)} value={accountId} onChange={e=>setAccountId(e.target.value)}>{[...accounts].map(([id,label])=><option key={id} value={id}>{props.accountLabels?.get(id) ?? label}</option>)}</select></label>
   {!editing && <section className="stock-data-market"><h3>行情检查</h3><p role="status">{props.marketSummary}</p>{props.marketDetails.length > 0 && <details><summary>查看行情覆盖与技术诊断（{props.marketDetails.length} 项）</summary><div className="stock-data-coverage">{props.marketDetails.filter(Boolean).map((line,index)=><p key={index}>{line}</p>)}</div></details>}<button disabled={props.refreshing} onClick={props.onRefresh}>{props.refreshing?"正在更新行情…":"更新当前股票行情"}</button></section>}
   <p>补充文件只接收当前股票和账户；补充截图的成交将明确归入上方选定账户。</p>
   {!editing && <><div className="stock-data-actions"><button disabled={!accountId || busy || reading} onClick={()=>edit(null)}>补录成交</button><button disabled={!accountId || busy || reading} onClick={()=>props.onSupplement(accountId,"file")}>为本股补充文件</button><button disabled={!accountId || busy || reading} onClick={()=>props.onSupplement(accountId,"screenshot")}>为本股补充截图</button></div>
   <p>当前账户已存 {records.length} 笔{revealedCount !== undefined ? `，打开检查时已揭示 ${revealedCount} 笔` : ""}。精确时间按交易所时区显示，并提供北京时间换算；日期级来源保留“仅日期”精度。</p>
   {!records.length && <p>当前账户没有成交，可补录或补充导入。</p>}
   {records.map(record=><article className="stock-data-record" key={record.id}><strong>{describe(record)}</strong><details><summary>查看来源</summary><p>{record.source.platform} · {record.source.fileName ?? "未记录文件名"} · 第 {record.source.row+1} 行</p><p>来源时间文本：{record.source.sourceTimestampText ?? "未保存"}</p><p>来源时区：{record.source.sourceTimezone ?? "未记录"}</p>{record.source.batchId&&<p>批次：{record.source.batchId}</p>}{record.source.sourceBounds&&<p>截图区域：x={record.source.sourceBounds.x}，y={record.source.sourceBounds.y}</p>}<p>原图/原文件未保存在当前数据库，请依据来源信息核对原凭证。修改前的原始字段保留在修订历史中。</p></details><div><button disabled={busy || reading} onClick={()=>void readAndEdit(record)}>编辑成交</button><button disabled={busy || reading} onClick={()=>void readAndEdit(record,true)}>移除此记录</button></div></article>)}</>}
   {reading && <p role="status">正在读取原始成交… <button ref={cancelReadRef} onClick={cancelRead}>取消读取</button></p>}
   {editing && <section className="trade-correction"><h3>{editing.remove?"移除误导入记录":editing.before?"编辑成交":"补录成交"}</h3>{!preview ? <form onSubmit={event=>{event.preventDefault();prepare();}}>
     {!editing.remove && <div className="trade-correction-fields"><label>成交时间（交易所时区）<select aria-label="时间精度" value={form.precision} onChange={e=>setForm(current=>{const precision=e.target.value as Precision; if(precision===current.precision)return current; return {...current,precision,time:precision==="date-only"?current.time.slice(0,10):""};})}><option value="second">精确到秒</option><option value="date-only">仅日期</option></select><input aria-label="成交时间（交易所时区）" required type={form.precision === "date-only" ? "date" : "datetime-local"} step="1" value={form.time} onChange={e=>setForm({...form,time:e.target.value})}/><small>交易所时区：{marketTimeZone(props.instrument.market)}；北京时间换算：{beijingTime(form.time, form.precision, marketTimeZone(props.instrument.market))}。</small></label><label>方向<select value={form.side} onChange={e=>setForm({...form,side:e.target.value})}><option value="buy">买入</option><option value="sell">卖出</option></select></label>{([['quantity','数量'],['price',`价格（${props.instrument.currency}）`]] as const).map(([field,label])=><label key={field}>{label}<input required inputMode="decimal" value={form[field]} onChange={e=>setForm({...form,[field]:e.target.value})}/></label>)}<label>费用（{form.feeKnown ? `已知 ${props.instrument.currency}` : "未知"}）<input disabled={!form.feeKnown} inputMode="decimal" value={form.fee} placeholder={form.feeKnown ? "0" : "未知"} onChange={e=>setForm({...form,fee:e.target.value})}/><span><input type="checkbox" checked={form.feeKnown} onChange={e=>setForm({...form,feeKnown:e.target.checked,fee:e.target.checked ? form.fee || "0" : ""})}/> 费用已核实；未知不会按 0 计</span></label></div>}
     <label>修订原因<textarea required value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></label><div className="trade-correction-footer"><button type="submit">预览修改</button><button type="button" onClick={()=>setEditing(undefined)}>取消修改</button></div>
   </form> : <><h4>确认本次修订</h4><Changes changes={preview.changes}/><p>原因：{preview.reason}</p><p>修改可能重建回合与统计。原笔记不会自动挂到新回合，历史记录会保留供核对。</p><div className="trade-correction-footer"><button disabled={busy} onClick={()=>void save()}>{busy?"正在保存…":"确认保存修订"}</button><button disabled={busy} onClick={()=>setPreview(undefined)}>返回修改</button></div></>}</section>}
   {error&&<p role="alert">{error}</p>}{saved&&<p ref={savedRef} tabIndex={-1} role="status">{verificationFailed ? <>修订已保存，但本地数据或回合核对未完成。请重新载入已保存数据后继续核对。 <button type="button" onClick={()=>window.location.reload()}>重新载入已保存数据</button></> : "修订已保存，成交与回合已更新。"}</p>}
   {!editing && <><details className="trade-revision-history"><summary>修订历史（{history.filter(r=>r.accountId===accountId).length}）</summary>{historyError&&<p role="alert">{historyError}<button onClick={()=>setHistoryAttempt(n=>n+1)}>重试读取</button></p>}{history.filter(r=>r.accountId===accountId).map(revision=><article key={revision.id}><strong>{new Date(revision.recordedAt).toLocaleString("zh-CN")} · {revision.reason}</strong><Changes changes={revision.changes}/></article>)}</details>
   {props.retainedReviews.length>0&&<details><summary>原回合保留的笔记与绘图（{props.retainedReviews.length}）</summary>{props.retainedReviews.map(item=><article key={item.episodeId}><p>原回合笔记 · {item.review ? new Date(item.review.updatedAt).toLocaleString("zh-CN") : "保留的绘图"}</p><p>计划：{item.review?.plan.thesis || "未填写"}</p><p>预期路径：{item.review?.plan.expectedPath || "未填写"}</p><p>失效条件：{item.review?.plan.invalidationCondition || "未填写"}</p><p>目标区间：{item.review?.plan.targetRange || "未填写"}</p><p>计划风险：{item.review?.plan.plannedRiskAmount || "未填写"}</p><p>信心评分：{item.review?.plan.confidence ?? "未填写"}</p><p>决策评分：{item.review?.review.decisionQuality ?? "未填写"}，执行评分：{item.review?.review.executionQuality ?? "未填写"}</p><p>风险管理：{item.review?.review.riskManagement || "未填写"}</p><p>心理：{item.review?.review.psychology || "未填写"}</p><p>总结：{item.review?.review.reusableRule || "未填写"}</p><a download="原回合笔记与绘图.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(item,null,2))}`}>导出原笔记与绘图供核对</a><p>绘图：{item.drawingCount} 个，保留在原回合记录中。</p></article>)}</details>}</>}
   </>}
 </section></div>;
}
