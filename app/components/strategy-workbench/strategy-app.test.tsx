import { renderToString } from 'react-dom/server';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ experiment: {id:'run-1'} }));
vi.mock('../../lib/strategy-workbench/catalog',()=>({createCatalog:()=>({read:async()=>({experiments:[fixture.experiment]})})}));
vi.mock('./catalog-ui',()=>({CatalogUI:({onOpenExperiment,onBack,initialSection}:{initialSection:string,onOpenExperiment:(e:unknown, stage?: 'result')=>void,onBack:()=>void})=><div>实验目录<span>区域 {initialSection}</span><button onClick={()=>onOpenExperiment(fixture.experiment)}>打开实验</button><button onClick={()=>onOpenExperiment(fixture.experiment, 'result')}>查看结果</button><button onClick={onBack}>返回实验</button></div>}));
vi.mock('./run-workbench',()=>({RunWorkbench:({onCatalog,onSectionChange,initialStage,onStageChange}:{onCatalog:()=>void,onSectionChange:(section:'library'|'experiments')=>void,initialStage:string,onStageChange:(stage:'observe'|'result')=>void})=><div>实际观察<span>{initialStage}</span><button onClick={()=>onStageChange('result')}>切换结果</button><button onClick={onCatalog}>实验列表</button><button onClick={()=>onSectionChange('library')}>运行中打开策略库</button></div>}));
vi.mock('./workbench',()=>({StrategyWorkbench:()=> <div>旧样本</div>}));
import { StrategyApp } from './strategy-app';
beforeEach(()=>{cleanup(); localStorage.clear(); sessionStorage.clear();});
it('defaults to experiments and restores the last actual observation after returning to the list', async()=>{
 const first=render(<StrategyApp/>); expect(await screen.findByText('实验目录')).toBeInTheDocument(); fireEvent.click(screen.getByText('打开实验')); expect(screen.getByText('实际观察')).toBeInTheDocument(); fireEvent.click(screen.getByText('实验列表')); first.unmount();
 render(<StrategyApp/>); await waitFor(()=>expect(screen.getByText('实验目录')).toBeInTheDocument()); fireEvent.click(screen.getByText('返回实验')); await waitFor(()=>expect(screen.getByText('实际观察')).toBeInTheDocument());
});

it('opens a completed experiment directly in the result stage', async () => {
 render(<StrategyApp/>); fireEvent.click(await screen.findByText('查看结果')); expect(screen.getByText('result')).toBeInTheDocument();
});

it('restores the result stage after refresh and after leaving the list', async () => {
 const first=render(<StrategyApp/>); fireEvent.click(await screen.findByText('打开实验')); fireEvent.click(screen.getByText('切换结果')); first.unmount();
 const second=render(<StrategyApp/>); await waitFor(()=>expect(screen.getByText('result')).toBeInTheDocument()); fireEvent.click(screen.getByText('实验列表')); second.unmount();
 render(<StrategyApp/>); fireEvent.click(await screen.findByText('返回实验')); await waitFor(()=>expect(screen.getByText('result')).toBeInTheDocument());
});

it('routes a run section request to the library and restores it on remount', async () => {
 const first = render(<StrategyApp/>); fireEvent.click(await screen.findByText('打开实验')); fireEvent.click(screen.getByText('运行中打开策略库')); expect(sessionStorage.getItem('strategy-business-section')).toBe('library'); first.unmount(); render(<StrategyApp/>); expect(await screen.findByText('实验目录')).toBeInTheDocument();
});

it('renders a stable server section before restoring saved library', async () => { sessionStorage.setItem('strategy-business-section','library'); expect(renderToString(<StrategyApp/>)).toContain('正在读取…'); render(<StrategyApp/>); await waitFor(()=>expect(screen.getByText('区域 library')).toBeInTheDocument()); });
