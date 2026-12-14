import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense, startTransition, useLayoutEffect } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ local: vi.fn(), http: vi.fn(), ledger: vi.fn(), catalogProps: [] as any[], runProps: [] as any[] }));
vi.mock('../../lib/strategy-workbench/catalog', () => ({ createCatalog: m.local }));
vi.mock('../../lib/strategy-workbench/http-catalog', () => ({ createHttpCatalog: m.http }));
vi.mock('../../lib/strategy-workbench/http-ledger', () => ({ createHttpLedgerSource: m.ledger }));
vi.mock('./catalog-ui', () => ({ CatalogUI: (props: any) => { m.catalogProps.push(props); return <div>catalog {props.initialSection}</div>; } }));
vi.mock('./run-workbench', () => ({ RunWorkbench: (props: any) => { m.runProps.push(props); return <div>run {props.experiment.name}</div>; } }));
import { StrategyApp } from './strategy-app';
const current = 'tradereview.strategy-workbench.v12.current';
const screenKey = 'tradereview.strategy-workbench.v12.screen';
const stageKey = 'tradereview.strategy-workbench.v12.stage.same';
const exp = (id: string, name: string) => ({ id, name });
function deferred() { let resolve!: (x: any) => void; let reject!: (x: any) => void; const promise = new Promise<any>((a,b) => { resolve=a; reject=b; }); return {promise, resolve, reject}; }
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks(); m.catalogProps.length=0; m.runProps.length=0; m.local.mockReturnValue({read: vi.fn()}); m.http.mockImplementation((url: string) => ({url, read: vi.fn()})); m.ledger.mockImplementation((url: string) => ({url})); });
afterEach(cleanup);
it('constructs neither factory on SSR and uses no external ledger or status locally', async () => {
 renderToString(<StrategyApp catalogUrl="A" />); renderToString(<StrategyApp />); expect(m.local).not.toHaveBeenCalled(); expect(m.http).not.toHaveBeenCalled(); expect(m.ledger).not.toHaveBeenCalled();
 render(<StrategyApp />); await screen.findByText('catalog experiments'); expect(m.local).toHaveBeenCalledTimes(1); expect(m.ledger).not.toHaveBeenCalled(); expect(m.catalogProps.at(-1).externalRunStatus).toBeUndefined();
 act(() => m.catalogProps.at(-1).onOpenExperiment(exp('same','local'))); expect(m.runProps.at(-1).ledgerSource).toBeUndefined();
});
it.each(['catalog','ledger'])('keeps data and retries when %s constructor fails without local fallback', async which => {
 localStorage.setItem(current,'same'); const read=vi.fn().mockResolvedValue({experiments:[exp('same','A')]}); m.http.mockReturnValue({read});
 if (which==='catalog') m.http.mockImplementationOnce(() => {throw Error('bad')}); else m.ledger.mockImplementationOnce(() => {throw Error('bad')});
 render(<StrategyApp catalogUrl="A" />); await screen.findByRole('alert'); expect(localStorage.getItem(current)).toBe('same'); expect(m.local).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('重试')); expect(await screen.findByText('run A')).toBeInTheDocument(); expect(m.local).not.toHaveBeenCalled();
});
it('retries a current read rejection without deleting data or falling back', async () => {
 localStorage.setItem(current,'same'); const read=vi.fn().mockRejectedValueOnce(Error('bad')).mockResolvedValueOnce({experiments:[exp('same','A')]}); m.http.mockReturnValue({read});
 render(<StrategyApp catalogUrl="A" />); await screen.findByRole('alert'); expect(localStorage.getItem(current)).toBe('same'); fireEvent.click(screen.getByText('重试')); expect(await screen.findByText('run A')).toBeInTheDocument(); expect(m.http).toHaveBeenCalledTimes(1); expect(m.local).not.toHaveBeenCalled();
});
it.each([['same','resolve'],['same','reject'],['different','resolve'],['different','reject']])('gates and ignores old restoration (%s ID, %s)', async (ids, outcome) => {
 localStorage.setItem(current,'same'); const a=deferred(), b=deferred(); const repoA={read:vi.fn(() => a.promise)}, repoB={read:vi.fn(() => b.promise)}; m.http.mockImplementation((url: string) => url==='A'?repoA:repoB);
 const view=render(<StrategyApp catalogUrl="A" />); expect(screen.getByRole('status')).toBeInTheDocument();
 if(ids==='different') localStorage.setItem(current,'other');
 view.rerender(<StrategyApp catalogUrl="B" />); expect(screen.getByRole('status')).toBeInTheDocument(); expect(screen.queryByText('run A')).toBeNull();
 await act(async () => { b.resolve({experiments:[exp(ids==='same'?'same':'other','B')]}); }); expect(screen.getByText('run B')).toBeInTheDocument();
 await act(async () => { if(outcome==='resolve') a.resolve({experiments:[exp('same','A')]}); else a.reject(Error('old')); });
 expect(screen.getByText('run B')).toBeInTheDocument(); expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the same pair and experiment across list, run, rerender and return', async () => {
 const repo={read:vi.fn().mockResolvedValue({experiments:[exp('same','A')]})}, ledger={tag:'ledger'}; m.http.mockReturnValue(repo); m.ledger.mockReturnValue(ledger);
 localStorage.setItem(current,'same'); localStorage.setItem(screenKey,'catalog');
 const view=render(<StrategyApp catalogUrl="A" />); await screen.findByText('catalog experiments'); const first=m.catalogProps.at(-1); expect(first.catalog).toBe(repo); expect(first.externalRunStatus).toBe(true);
 act(() => first.onOpenExperiment(exp('same','A'))); const run=m.runProps.at(-1); expect(run.catalog).toBe(repo); expect(run.ledgerSource).toBe(ledger);
 view.rerender(<StrategyApp catalogUrl="A" />); expect(m.runProps.at(-1).experiment).toBe(run.experiment);
 act(() => m.runProps.at(-1).onCatalog()); expect(m.catalogProps.at(-1).catalog).toBe(repo); act(() => m.catalogProps.at(-1).onBack()); expect(m.runProps.at(-1).experiment).toBe(run.experiment); expect(m.http).toHaveBeenCalledTimes(1); expect(m.ledger).toHaveBeenCalledTimes(1);
});
it.each(['resolve','reject'])('ignores delayed back %s after newer navigation', async outcome => {
 const d=deferred(); m.http.mockReturnValue({read:vi.fn(() => d.promise)}); render(<StrategyApp catalogUrl="A" />); await screen.findByText('catalog experiments'); const old=m.catalogProps.at(-1); localStorage.setItem(current,'same');
 act(() => old.onBack()); act(() => old.onOpenExperiment(exp('new','new'))); expect(screen.getByText('run new')).toBeInTheDocument();
 await act(async () => { if(outcome==='resolve') d.resolve({experiments:[exp('same','old')]}); else d.reject(Error('old')); }); expect(screen.getByText('run new')).toBeInTheDocument(); expect(screen.queryByRole('alert')).toBeNull(); expect(localStorage.getItem(current)).toBe('new');
});
it('back failure shows retry and restores saved experiment', async () => {
 const read=vi.fn().mockRejectedValueOnce(Error('bad')).mockResolvedValueOnce({experiments:[exp('same','A')]}); m.http.mockReturnValue({read}); render(<StrategyApp catalogUrl="A" />); await screen.findByText('catalog experiments'); localStorage.setItem(current,'same'); act(() => m.catalogProps.at(-1).onBack()); await screen.findByRole('alert'); fireEvent.click(screen.getByText('重试')); expect(await screen.findByText('run A')).toBeInTheDocument();
});
it('retained child callbacks cannot affect replacement or later navigation', async () => {
 const repos={A:{read:vi.fn().mockResolvedValue({experiments:[exp('same','A')]})},B:{read:vi.fn().mockResolvedValue({experiments:[exp('same','B')]})}}; m.http.mockImplementation((url:'A'|'B')=>repos[url]);
 localStorage.setItem(current,'same'); localStorage.setItem(screenKey,'catalog'); const view=render(<StrategyApp catalogUrl="A" />); await screen.findByText('catalog experiments'); const oldCatalog=m.catalogProps.at(-1); act(()=>oldCatalog.onOpenExperiment(exp('same','A'))); const oldRun=m.runProps.at(-1);
 view.rerender(<StrategyApp catalogUrl="B" />); await screen.findByText('run B'); const before=[localStorage.getItem(current),localStorage.getItem(screenKey),localStorage.getItem(stageKey),sessionStorage.getItem('strategy-business-section')];
 act(()=>{oldCatalog.onOpenExperiment(exp('old','old')); oldCatalog.onBack(); oldRun.onCatalog(); oldRun.onSectionChange('library'); oldRun.onStageChange('result');});
 expect(screen.getByText('run B')).toBeInTheDocument(); expect([localStorage.getItem(current),localStorage.getItem(screenKey),localStorage.getItem(stageKey),sessionStorage.getItem('strategy-business-section')]).toEqual(before);
 const bRun=m.runProps.at(-1); act(()=>bRun.onCatalog()); expect(screen.getByText('catalog experiments')).toBeInTheDocument(); act(()=>{bRun.onCatalog(); bRun.onSectionChange('library'); bRun.onStageChange('result');}); expect(screen.getByText('catalog experiments')).toBeInTheDocument(); expect(localStorage.getItem(stageKey)).toBe(before[2]);
 const lastCatalog=m.catalogProps.at(-1); view.unmount(); act(()=>{lastCatalog.onOpenExperiment(exp('old','old')); lastCatalog.onBack(); bRun.onCatalog(); bRun.onSectionChange('library'); bRun.onStageChange('result');}); expect(localStorage.getItem(current)).toBe('same'); expect(localStorage.getItem(stageKey)).toBe(before[2]);
});
it('invalidates callbacks during layout unmount before passive cleanup', async () => {
 function LaterSibling() { useLayoutEffect(() => () => { m.runProps.at(-1)?.onStageChange('result'); }, []); return null; }
 function Parent() { return <><StrategyApp catalogUrl="A" /><LaterSibling /></>; }
 m.http.mockReturnValue({read:vi.fn().mockResolvedValue({experiments:[exp('same','A')]})}); localStorage.setItem(current,'same'); const view=render(<Parent />); await screen.findByText('run A'); view.unmount(); expect(localStorage.getItem(stageKey)).toBeNull();
});

it('keeps committed source callbacks usable when a replacement render suspends', async () => {
 const never=new Promise(()=>{}); function Suspend({url}:{url:string}) { if(url==='B') throw never; return null; }
 function Tree({url}:{url:string}) { return <Suspense fallback={<div>pending</div>}><StrategyApp catalogUrl={url}/><Suspend url={url}/></Suspense>; }
 const view=render(<Tree url="A" />); await screen.findByText('catalog experiments'); const old=m.catalogProps.at(-1);
 act(()=>{startTransition(()=>view.rerender(<Tree url="B" />));}); expect(screen.getByText('catalog experiments')).toBeInTheDocument();
 act(()=>old.onOpenExperiment(exp('same','A'))); expect(screen.getByText('run A')).toBeInTheDocument();
});

it.fails('ancestor layout cleanup invokes callback before descendant unmount cleanup', async () => {
 function Parent() { useLayoutEffect(() => () => { m.runProps.at(-1)?.onStageChange('result'); }, []); return <StrategyApp catalogUrl="A" />; }
 m.http.mockReturnValue({read:vi.fn().mockResolvedValue({experiments:[exp('same','A')]})}); localStorage.setItem(current,'same'); const view=render(<Parent />); await screen.findByText('run A'); view.unmount(); expect(localStorage.getItem(stageKey)).toBeNull();
});

it('keeps a back-read error visible when the removed catalog invokes old callbacks', async () => {
 const d=deferred(); m.http.mockReturnValue({read:vi.fn(()=>d.promise)}); render(<StrategyApp catalogUrl="A" />); await screen.findByText('catalog experiments'); const old=m.catalogProps.at(-1); localStorage.setItem(current,'same'); act(()=>old.onBack()); await act(async()=>d.reject(Error('bad'))); await screen.findByRole('alert');
 act(()=>old.onOpenExperiment(exp('other','old'))); expect(screen.getByRole('alert')).toBeInTheDocument(); expect(localStorage.getItem(current)).toBe('same');
});

it('commits loading instead of the previous run before replacement passive effects', async () => {
 let observed=''; const b=deferred(); m.http.mockImplementation((url:string)=>({read:vi.fn(()=>url==='A'?Promise.resolve({experiments:[exp('same','A')]}):b.promise)}));
 function Observer({url}:{url:string}) { useLayoutEffect(()=>{ if(url==='B') observed=document.body.textContent ?? ''; },[url]); return null; }
 function Tree({url}:{url:string}) { return <><StrategyApp catalogUrl={url}/><Observer url={url}/></>; }
 localStorage.setItem(current,'same'); const view=render(<Tree url="A"/>); await screen.findByText('run A'); view.rerender(<Tree url="B"/>); expect(observed).not.toContain('run A'); expect(observed).toContain('正在读取实验');
});
