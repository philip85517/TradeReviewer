import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { HeaderControls } from './header-controls';
import { DEFAULT_REQUEST } from '../mock-source';
import { mockInstruments } from './mock-source';
afterEach(cleanup);
const accounts=[{id:'all',name:'全部实盘账户'},{id:'account-9001',name:'示例券商 · 实盘'}];
it('keeps the selected account identity in the trigger name and visible focus hint',()=>{
  render(<HeaderControls request={{...DEFAULT_REQUEST,accountId:'account-9001'}} accounts={[{id:'all',name:'全部实盘账户'},{id:'account-9001',name:'示例券商 · 尾号9001'}]} instruments={[]} pending={false} error={null} onChange={vi.fn()} onOpenInstrument={vi.fn()}/>);
  const trigger=screen.getByRole('button',{name:'实盘账户 · 示例券商 · 尾号9001'});
  expect(trigger).toHaveAttribute('data-account-full-label','示例券商 · 尾号9001');
  trigger.focus();
  expect(trigger).not.toHaveAttribute('title');
  fireEvent.click(trigger);
  expect(screen.getByRole('option',{name:'示例券商 · 尾号9001'})).toHaveAttribute('data-account-full-label','示例券商 · 尾号9001');
});
it('keeps unapplied draft on Escape from the trigger', async()=>{
  const change=vi.fn();render(<HeaderControls request={DEFAULT_REQUEST} accounts={accounts} instruments={mockInstruments('normal')} pending={false} error={null} onChange={change} onOpenInstrument={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'附加筛选'}));
  fireEvent.click(screen.getByRole('checkbox',{name:'ETF'}));
  const trigger=screen.getByRole('button',{name:'附加筛选'}); trigger.focus();
  fireEvent.keyDown(trigger,{key:'Escape'});
  expect(screen.queryByRole('dialog',{name:'附加筛选'})).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'附加筛选'}));
  expect(screen.getByRole('checkbox',{name:'ETF'})).toBeChecked();
  fireEvent.click(screen.getByRole('button',{name:'应用筛选'}));
  expect(change).toHaveBeenCalledWith({filters:{assetTypes:['ETF'],openOnly:false,review:'all'}});
});
it('global search includes exchange identity without altering home scope', async()=>{
  const change=vi.fn(),open=vi.fn();render(<HeaderControls request={{...DEFAULT_REQUEST,market:'CN'}} accounts={accounts} instruments={mockInstruments('normal')} pending={false} error={null} onChange={change} onOpenInstrument={open}/>);
  fireEvent.click(screen.getByRole('button',{name:'全局标的搜索'}));
  fireEvent.change(screen.getByRole('searchbox',{name:'搜索全部标的'}),{target:{value:'AAPL'}});
  await waitFor(()=>expect(screen.getAllByRole('button',{name:/Apple Inc.*NASDAQ/}).length).toBeGreaterThan(0));
  const result=screen.getAllByRole('button',{name:/Apple Inc.*NASDAQ/})[0];
  expect(within(result).getByText(/USD/)).toBeVisible();fireEvent.click(result);
  expect(open.mock.calls[0][0]).toContain('AAPL');expect(change).not.toHaveBeenCalled();
});

it('keeps a draft across equivalent results and account reselection, but drops it on a real scope change',()=>{
  const change=vi.fn();
  const controls=(accountId='all')=><HeaderControls request={{...DEFAULT_REQUEST,accountId,filters:{assetTypes:[],openOnly:false,review:'all'}}}
    accounts={accounts} instruments={[]} pending={false} error={null} onChange={change} onOpenInstrument={vi.fn()}/>;
  const {rerender}=render(controls());
  const toggle=()=>fireEvent.click(screen.getByRole('button',{name:'附加筛选'}));
  const etf=()=>screen.getByRole('checkbox',{name:'ETF'});
  toggle();
  fireEvent.click(etf());
  fireEvent.pointerDown(document.body);
  rerender(controls());
  toggle();
  expect(etf()).toBeChecked();
  fireEvent.click(screen.getByRole('button',{name:/实盘账户 · 全部/}));
  fireEvent.click(screen.getByRole('option',{name:'全部实盘账户'}));
  expect(change).not.toHaveBeenCalled();
  toggle();
  expect(etf()).toBeChecked();
  rerender(controls('account-9001'));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  toggle();
  expect(etf()).not.toBeChecked();
});

it('only opens results for the current committed search, including after retry',async()=>{
  const open=vi.fn();
  const stock=mockInstruments('normal').find(item=>item.code==='AAPL')!;
  const result=(exchange:string)=>({...stock,name:'同名',id:exchange,exchange});
  const search=vi.fn(async (term:string)=>[result(term)]);
  render(<HeaderControls request={DEFAULT_REQUEST} accounts={accounts} instruments={[]}
    pending={false} error={null} onChange={vi.fn()} onOpenInstrument={open} onSearch={search}
    initialSearch={{query:'NASDAQ',open:true,selectedId:'NASDAQ'}}/>);
  const input=screen.getByRole('searchbox');
  const first=await screen.findByRole('button',{name:/同名.*NASDAQ/});
  expect(first).toHaveFocus();
  input.focus();
  search.mockRejectedValueOnce(new Error('offline'));
  fireEvent.change(input,{target:{value:'NYSE'}});
  fireEvent.keyDown(input,{key:'Enter'});
  expect(open).not.toHaveBeenCalled();
  expect(first).not.toBeInTheDocument();
  expect(screen.getByText('正在搜索…')).toBeVisible();
  fireEvent.click(await screen.findByRole('button',{name:'重试搜索'}));
  const current=await screen.findByRole('button',{name:/同名.*NYSE/});
  fireEvent.click(current);
  expect(open).toHaveBeenCalledWith('NYSE',current);
  input.focus();
  fireEvent.keyDown(input,{key:'Enter',isComposing:true});
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input,{key:'Enter',isComposing:true});
  expect(current).not.toBeInTheDocument();
  expect(open).toHaveBeenCalledTimes(1);
  fireEvent.compositionEnd(input);
  await screen.findByRole('button',{name:/同名.*NYSE/});
  fireEvent.keyDown(input,{key:'Enter'});
  expect(open).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenLastCalledWith('NYSE',expect.any(HTMLElement));
  search.mockResolvedValueOnce([result('NYSE'),result('NASDAQ')]);
  fireEvent.change(input,{target:{value:'同名'}});
  await screen.findByRole('button',{name:/同名.*NASDAQ/});
  expect(input).toHaveFocus();
});

it.each(['loading','failure','other result'])('restores a returned result once after %s',async stage=>{
  const stock=mockInstruments('normal').find(item=>item.code==='AAPL')!;
  const initialSearch={query:'AAPL',open:true,selectedId:stock.id};
  const ready=async()=>[stock];
  const controls=(onSearch:typeof ready)=><HeaderControls request={DEFAULT_REQUEST} accounts={accounts}
    instruments={[]} pending={false} error={null} onChange={vi.fn()} onOpenInstrument={vi.fn()}
    initialSearch={initialSearch} onSearch={onSearch}/>;
  const first=vi.fn(ready);
  if(stage==='failure')first.mockRejectedValueOnce(new Error('offline'));
  else first.mockResolvedValueOnce(stage==='loading'?[]:[{...stock,id:'other'}]);
  const {rerender}=render(controls(first));
  const input=screen.getByRole('searchbox');
  if(stage==='failure')fireEvent.click(await screen.findByRole('button',{name:'重试搜索'}));
  else {
    if(stage==='loading')await screen.findByText('没有匹配的标的');
    else await screen.findByRole('button',{name:/Apple Inc.*NASDAQ/});
    expect(input).toHaveFocus();
    rerender(controls(ready));
  }
  const restored=await screen.findByRole('button',{name:/Apple Inc.*NASDAQ/});
  expect(restored).toHaveAttribute('data-home-object',stock.id);
  await waitFor(()=>expect(restored).toHaveFocus());
  input.focus();
  rerender(controls(async()=>[stock]));
  await screen.findByRole('button',{name:/Apple Inc.*NASDAQ/});
  expect(input).toHaveFocus();
});

it.each(['edit','close','compose'])('cancels pending return focus on %s',async action=>{
  const stock=mockInstruments('normal').find(item=>item.code==='AAPL')!;
  const search=vi.fn(async()=>[stock]).mockResolvedValueOnce([]);
  render(<HeaderControls request={DEFAULT_REQUEST} accounts={accounts} instruments={[]}
    pending={false} error={null} onChange={vi.fn()} onOpenInstrument={vi.fn()} onSearch={search}
    initialSearch={{query:'AAPL',open:true,selectedId:stock.id}}/>);
  await screen.findByText('没有匹配的标的');
  const input=screen.getByRole('searchbox');
  if(action==='edit'){
    fireEvent.change(input,{target:{value:'Apple'}});
    fireEvent.change(input,{target:{value:'AAPL'}});
  }else if(action==='close'){
    fireEvent.click(screen.getByRole('button',{name:'关闭全局搜索'}));
    const trigger=screen.getByRole('button',{name:'全局标的搜索'});
    await waitFor(()=>expect(trigger).toHaveFocus());
    fireEvent.click(trigger);
  }else{
    fireEvent.compositionStart(input);
    fireEvent.compositionEnd(input);
  }
  await screen.findByRole('button',{name:/Apple Inc.*NASDAQ/});
  expect(screen.getByRole('searchbox')).toHaveFocus();
});
