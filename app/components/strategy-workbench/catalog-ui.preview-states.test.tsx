import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CatalogUI } from './catalog-ui';
import { createCatalog } from '../../lib/strategy-workbench/catalog';
const serial = <T,>(fn: () => Promise<T>) => fn();
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });
it.each(['empty', 'missing-data', 'failed'] as const)('discloses preview state %s', async status => {
 Object.defineProperty(navigator, 'locks', {configurable:true,value:{request:(_:string,fn:()=>Promise<unknown>)=>fn()}});
 const repo = createCatalog(localStorage, serial); const db = await repo.read(); const s = db.strategies[0]; s.previewStatus = status; s.previewReason = '状态原因';
 localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
 const key = `${s.id}@${s.version}`;
 await repo.saveDraft({id:'preview-state',submissionKey:'preview-state',name:'测试',step:3,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'100000',currency:'CNY',feePercent:'0.1',slippagePercent:'0.1',shareRule:'whole'}},partial:false},db.revision);
 render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()}/>); fireEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
 expect(screen.getByRole('heading',{level:1,name:'我的实验 · 预览组合'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{level:2,name:'第 3 步 · 预览组合'})).toBeInTheDocument();
 expect(screen.getByText(/数据截止 \/ T0：2024-06-14 15:00 · Asia\/Shanghai。仅使用当时已结束的数据/)).toHaveTextContent('真实行情覆盖未知');
 const card = document.querySelector('.wizard-preview-slot') as HTMLElement;
 expect(within(card).getByText(/状态原因/)).toBeInTheDocument();
 if (status === 'empty') { expect(within(card).getAllByText('100%',{selector:'span'})[0]).toBeInTheDocument(); expect(within(card).getByText('· 起点尚未成交')).toBeInTheDocument(); }
 else { expect(within(card).getByRole('button',{name:'返回策略'})).toBeInTheDocument(); expect(screen.queryByText('示例预览已生成 · 可继续核对创建信息')).not.toBeInTheDocument(); }
});

it('requires explicit partial coverage consent and blocks again when revoked', async () => {
 Object.defineProperty(navigator, 'locks', {configurable:true,value:{request:(_:string,fn:()=>Promise<unknown>)=>fn()}});
 const repo = createCatalog(localStorage, serial); const db = await repo.read(); const s = db.strategies[0]; s.previewStatus = 'missing-data'; s.partialData = true;
 localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db)); const key = `${s.id}@${s.version}`;
 await repo.saveDraft({id:'partial',submissionKey:'partial',name:'测试',step:3,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'100000',currency:'CNY',feePercent:'0.1',slippagePercent:'0.1',shareRule:'whole'}},partial:false},db.revision);
 render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()}/>); fireEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
 expect(screen.getByRole('button',{name:'上一步'})).toHaveAccessibleDescription('：选择策略');
 expect(screen.getByRole('button',{name:'下一步'})).toHaveAccessibleDescription('：确认创建 →');
 expect(screen.getByRole('button',{name:'下一步'})).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox',{name:/明确按剩余集合运行/}));
 expect(within(screen.getByRole('region',{name:/候选与持仓预览/})).getByText('· 起点尚未成交')).toBeInTheDocument(); expect(screen.getByText(/覆盖偏差：仅/)).toBeInTheDocument(); expect(screen.getByText('示例预览已生成 · 可继续核对创建信息')).toBeInTheDocument(); expect(screen.getByRole('button',{name:'下一步'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button',{name:'上一步'})); fireEvent.click(screen.getByRole('checkbox',{name:/明确按剩余集合运行/}));
 expect(screen.getByRole('button',{name:'下一步'})).toBeDisabled();
});

it('blocks the overall preview when a selected strategy fails alongside a ready one', async () => {
 Object.defineProperty(navigator, 'locks', {configurable:true,value:{request:(_:string,fn:()=>Promise<unknown>)=>fn()}});
 const repo = createCatalog(localStorage, serial); const db = await repo.read(); const [ready, failed] = db.strategies; failed.previewStatus = 'failed'; failed.previewReason = '计算失败原因';
 localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db)); const keys = [ready,failed].map(s=>`${s.id}@${s.version}`); const funds = Object.fromEntries(keys.map(key=>[key,{capital:'100000',currency:'CNY',feePercent:'0.1',slippagePercent:'0.1',shareRule:'whole' as const}]));
 await repo.saveDraft({id:'mixed',submissionKey:'mixed',name:'测试',step:3,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:keys,funds,partial:false},db.revision);
 render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()}/>); fireEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
 expect(screen.getByRole('region',{name:`${ready.name} 候选与持仓预览`})).toBeInTheDocument(); expect(screen.getByText(/计算失败原因/)).toBeInTheDocument();
 expect(screen.getByText('预览未完成 · 请处理上述问题后继续')).toBeInTheDocument(); expect(screen.getByRole('button',{name:'下一步'})).toBeDisabled();
});
