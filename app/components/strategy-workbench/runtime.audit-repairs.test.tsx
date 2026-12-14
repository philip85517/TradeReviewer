import { renderToString } from 'react-dom/server';
import { expect, it } from 'vitest';
import { StrategyApp } from './strategy-app';

it('keeps navigation and a loading status in server output while saved context is restored', () => {
  const html = renderToString(<StrategyApp />);
  expect(html).toContain('主导航');
  expect(html).toContain('正在读取实验');
  expect(html).not.toContain('创建实验');
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { createCatalog, strategyKey } from '../../lib/strategy-workbench/catalog';
import { RunWorkbench } from './run-workbench';
vi.mock('./chart', () => ({ Chart: () => <div>图表</div> }));
afterEach(() => { cleanup(); localStorage.clear(); });
it('shows the current combination and viewing date metrics in the statistics panel', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn());
  let db = await repo.read();
  const keys = db.strategies.slice(0, 2).map(strategyKey);
  db = await repo.saveDraft({ id: 'audit', submissionKey: 'audit', name: '测试', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: keys, funds: Object.fromEntries(keys.map((k, i) => [k, { capital: String(1000 + i), currency: 'CNY', feePercent: '0.1', slippagePercent: '0.2', shareRule: 'whole' as const }])), partial: false }, db.revision);
  const experiment = (await repo.confirm('audit', db.revision)).experiments[0];
  render(<RunWorkbench experiment={experiment} onCatalog={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button', { name: '统计指标' }));
  const panel = screen.getByText('查看日 2024-06-14 · 估值截止 2024-06-14').closest('aside')!;
  expect(within(panel).getByText('1,000 CNY')).toBeInTheDocument();
  expect(within(panel).getByText('最大回撤')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: new RegExp(experiment.combinations[1].strategy.name) }));
  expect(within(panel).getByText('1,001 CNY')).toBeInTheDocument();
});


it('pauses playback while reading metric details and remains paused after closing', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn());
  let db = await repo.read();
  const keys = db.strategies.slice(0, 2).map(strategyKey);
  db = await repo.saveDraft({ id: 'play-metric', submissionKey: 'play-metric', name: '测试', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: keys, funds: Object.fromEntries(keys.map(k => [k, { capital: '1000', currency: 'CNY', feePercent: '0.1', slippagePercent: '0.2', shareRule: 'whole' as const }])), partial: false }, db.revision);
  const experiment = (await repo.confirm('play-metric', db.revision)).experiments[0];
  render(<RunWorkbench experiment={experiment} onCatalog={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button', { name: '播放' }));
  await screen.findByText(/回放 ·\s*2024-06-17/ , {}, { timeout: 5000 });
  const trigger = screen.getByRole('button', { name: /^净资产.*口径详情/ });
  fireEvent.click(trigger);
  expect(await screen.findByRole('dialog', { name: /净资产 · 口径详情/ })).toBeInTheDocument();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1500)); });
  expect(screen.getByText(/回放 ·\s*2024-06-17/)).toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: /净资产 · 口径详情/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '关闭口径详情' }));
  expect(screen.getByRole('button', { name: '播放' })).toBeInTheDocument();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1500)); });
  expect(screen.getByText(/回放 ·\s*2024-06-17/)).toBeInTheDocument();
}, 12000);
