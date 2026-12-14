import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createCatalog, strategyKey } from '../../lib/strategy-workbench/catalog';
import { CatalogUI } from './catalog-ui';
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });
it.each([1,2,3,4])('shows persisted source and seen records at step %i', async step => {
 const repo=createCatalog(localStorage, fn=>fn()); let db=await repo.read(); const key=strategyKey(db.strategies[0]);
 const base={id:'base',submissionKey:'base',name:'源实验',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'1000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole' as const}},partial:false};
 db=await repo.saveDraft(base,db.revision); db=await repo.confirm('base',db.revision); const source=db.experiments[0];
 db=await repo.saveDraft({...base,id:'derived',submissionKey:'derived',name:'派生草稿',step,sourceExperimentId:source.id,sourceCombinationIds:[source.combinations[0].id],seenSources:[{action:'advance' as const,experimentId:source.id,sourceId:source.id,through:'2024-06-18'},{action:'advance' as const,experimentId:source.id,sourceId:source.id,through:'2024-06-17'}]},db.revision);
 render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()}/>); fireEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
 const region=screen.getByRole('region',{name:'实验来源'}); expect(within(region).getByText('源实验')).toBeInTheDocument(); expect(within(region).getByText(new RegExp(source.combinations[0].strategy.name))).toHaveTextContent(`v${source.combinations[0].strategy.version}`); expect(within(region).getByText(/截至 2024-06-18 · 2 条记录/)).toBeInTheDocument(); expect(within(region).getByText(/逐日观察.*2024-06-18/)).toBeInTheDocument(); if (step === 1) { fireEvent.change(screen.getByLabelText('实验名称'), {target:{value:'修改后的草稿'}}); expect(within(region).getByText('源实验')).toBeInTheDocument(); }
});
it('keeps missing source identifiers visible and does not add a source to ordinary drafts', async()=>{
 const repo=createCatalog(localStorage,fn=>fn()); let db=await repo.read(); const draft={id:'d',submissionKey:'d',name:'草稿',step:1,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[],funds:{},partial:false};
 db=await repo.saveDraft({...draft,sourceExperimentId:'missing-experiment',sourceCombinationIds:['missing-combination']},db.revision); const ui=render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()}/>); fireEvent.click(await screen.findByRole('button',{name:'继续编辑'})); const region=screen.getByRole('region',{name:'实验来源'}); expect(within(region).getByText(/missing-experiment/)).toBeInTheDocument(); expect(within(region).getByText(/missing-combination/)).toBeInTheDocument(); ui.unmount();
 db=await repo.read(); await repo.saveDraft({...draft,sourceExperimentId:undefined,sourceCombinationIds:undefined},db.revision); render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()}/>); fireEvent.click(await screen.findByRole('button',{name:'继续编辑'})); expect(screen.queryByRole('region',{name:'实验来源'})).not.toBeInTheDocument();
});
