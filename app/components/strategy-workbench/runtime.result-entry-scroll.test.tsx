import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dynamicJourney, experiment as holdingExperiment, initial as holdingInitial, next as holdingNext } from '../../lib/strategy-workbench/progressive-ledger-test-fixtures';
import { validateRevealedLedger, type ProgressiveLedgerSource } from '../../lib/strategy-workbench/revealed-ledger';
vi.mock('./chart', () => ({ Chart: () => <div data-testid="chart" /> }));
import { RunWorkbench } from './run-workbench';

beforeEach(() => { let tail = Promise.resolve(); Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => { const next = tail.then(fn); tail = next.then(() => undefined, () => undefined); return next; } } }); });
afterEach(() => { cleanup(); localStorage.clear(); });
async function setup(mode?: 'result' | 'compare') {
  const { experiment, t0 } = await dynamicJourney();
  const snapshot = validateRevealedLedger(t0, experiment);
  const source: ProgressiveLedgerSource = { read: async () => snapshot, revealNext: async () => { throw Error('unexpected'); } };
  const ids = experiment.combinations.map(c => c.id);
  if (mode) localStorage.setItem(`tradereview.strategy-workbench.v12.view.${experiment.id}`, JSON.stringify({ combinationId: ids[0], resultUi: { mode, combinationId: ids[0], highlighted: ids.slice(0, 2), selectedIds: ids.slice(0, 2), filter: '', chartMode: '回撤', rangeStart: experiment.t0, rangeEnd: experiment.t0, scrollY: 99, focusId: 'result-observe', tableScrollLeft: 73 } }));
  render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()} />);
  await screen.findByTestId('chart');
  return { experiment, ids };
}
const scroll = () => document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
async function enter() { fireEvent.click(screen.getByRole('button', { name: '查看结果 / 比较' })); await screen.findByRole('button', { name: '回放观察' }); }

it('shows the viewing-day holding and cash after an advance', async () => {
  let remote = validateRevealedLedger(holdingInitial, holdingExperiment);
  const source: ProgressiveLedgerSource = { read: async () => remote, revealNext: async (_e, request) => {
    const next = holdingNext();
    remote = validateRevealedLedger({ ...next, reveals: [{ revision: 1, day: next.marketThrough, operationId: request.operationId, action: request.action }] }, holdingExperiment, remote); return remote;
  } };
  render(<RunWorkbench experiment={holdingExperiment} ledgerSource={source} onCatalog={vi.fn()} />);
  await screen.findByTestId('chart');
  expect(screen.getByText('0 项')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '下一交易日' }));
  await waitFor(() => expect(screen.getByLabelText('正在查看')).toHaveValue('2024-06-17'));
  const row = screen.getByText('X').closest('.sw-holding-row');
  expect(row).toHaveTextContent('5.50 CNY');
  expect(row).toHaveTextContent('0.55%');
  expect(screen.getByText('现金').closest('.sw-holding-row')).toHaveTextContent('995.00 CNY');
  expect(screen.queryByText('0 项')).not.toBeInTheDocument();
});

it.each(['observe', 'result'] as const)('preserves a user scroll while initial %s data is loading', async stage => {
  const { experiment, t0 } = await dynamicJourney();
  const snapshot = validateRevealedLedger(t0, experiment);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const source: ProgressiveLedgerSource = { read: async () => { await pending; return snapshot; }, revealNext: async () => { throw Error('unexpected'); } };
  const combinationId = experiment.combinations[0].id;
  localStorage.setItem(`tradereview.strategy-workbench.v12.view.${experiment.id}`, JSON.stringify({ combinationId, resultUi: { mode: 'result', combinationId, highlighted: [combinationId], filter: '', scrollY: 99, focusId: 'result-observe' } }));
  render(<RunWorkbench experiment={experiment} ledgerSource={source} initialStage={stage} onCatalog={vi.fn()} />);
  await screen.findByRole('status');
  expect(scroll().scrollTop).toBe(0);
  scroll().scrollTop = 384; fireEvent.scroll(scroll());
  await act(async () => release());
  if (stage === 'result') await screen.findByRole('button', { name: '回放观察' });
  else await screen.findByTestId('chart');
  expect(scroll().scrollTop).toBe(384);
  if (stage === 'result') expect(screen.getByRole('button', { name: '回放观察' })).not.toHaveFocus();
});

it.each(['result', 'compare'] as const)('fresh %s entry keeps choices but ignores old position and focus', async mode => {
  const { experiment } = await setup(mode); scroll().scrollTop = 180;
  await enter();
  expect(scroll().scrollTop).toBe(0);
  expect(document.activeElement).not.toBe(screen.getByRole('button', { name: '回放观察' }));
  expect(screen.getByRole('heading', { name: mode === 'result' ? '阶段结果' : '组合对比' })).toBeInTheDocument();
  expect(screen.getByLabelText('结果截止')).toHaveValue(experiment.t0);
  if (mode === 'result') {
    expect(screen.getByLabelText('事件类型')).toHaveValue('');
    expect(screen.getByLabelText('事件起始')).toHaveValue(experiment.t0);
    expect(screen.getByLabelText('事件结束')).toHaveValue(experiment.t0);
  } else {
    expect(screen.getAllByRole('checkbox', { name: /^选择比较/ }).filter(x => (x as HTMLInputElement).checked).length).toBe(2);
  }
  expect(JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!).result).toBe(experiment.t0);
});
it('fresh entry without prior preference resets observation scroll', async () => {
  await setup(); scroll().scrollTop = 180; await enter(); expect(scroll().scrollTop).toBe(0);
});
it.each(['result', 'compare'] as const)('explicit return restores %s scroll and focus', async mode => {
  const { experiment } = await setup(mode); await enter();
  const table = document.querySelector<HTMLElement>('.sw-result-table');
  if (table) { table.scrollLeft = 73; fireEvent.scroll(table); }
  scroll().scrollTop = 99;
  fireEvent.click(screen.getByRole('button', { name: '回放观察' })); await screen.findByTestId('chart');
  fireEvent.click(screen.getByRole('button', { name: '返回结果' }));
  await screen.findByRole('button', { name: '回放观察' });
  expect(scroll().scrollTop).toBe(99);
  expect(screen.getByRole('button', { name: '回放观察' })).toHaveFocus();
  expect(screen.getByRole('heading', { name: mode === 'result' ? '阶段结果' : '组合对比' })).toBeInTheDocument();
  if (mode === 'compare') expect(document.querySelector<HTMLElement>('.sw-result-table')!.scrollLeft).toBe(73);
  expect(JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!).result).toBe(experiment.t0);
});
it('restores a real event filter, interval and result cutoff after replay', async () => {
  const { experiment, t0, first } = await dynamicJourney();
  let remote = validateRevealedLedger(t0, experiment);
  const source: ProgressiveLedgerSource = { read: async () => remote, revealNext: async (_e, request) => {
    remote = validateRevealedLedger({ ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId, action: request.action }] }, experiment, remote);
    return remote;
  } };
  render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()} />);
  await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button', { name: '下一交易日' }));
  await waitFor(() => expect(screen.getByLabelText('正在查看')).toHaveValue(first.marketThrough));
  await enter();
  const select = screen.getByLabelText('事件类型');
  if (!(select instanceof HTMLSelectElement)) throw new Error('事件类型必须是选择框');
  expect(select.options.length).toBeGreaterThan(1);
  const filter = select.options[1].value;
  fireEvent.change(select, { target: { value: filter } });
  const start = screen.getByLabelText('事件起始');
  fireEvent.change(start, { target: { value: '2024-06-13' } });
  fireEvent.blur(start);
  expect(start).toHaveValue(experiment.t0);
  expect(screen.getByText(/起始日应在 .*请输入完整日期/)).toBeInTheDocument();
  const end = screen.getByLabelText('事件结束');
  fireEvent.change(end, { target: { value: experiment.t0 } });
  expect(screen.queryByText(/起始日应在 .*请输入完整日期/)).not.toBeInTheDocument();
  fireEvent.change(end, { target: { value: first.marketThrough } });
  expect(screen.queryByText(/起始日应在 .*请输入完整日期/)).not.toBeInTheDocument();
  fireEvent.change(start, { target: { value: first.marketThrough } });
  expect(screen.queryByText(/起始日应在 .*请输入完整日期/)).not.toBeInTheDocument();
  scroll().scrollTop = 97;
  fireEvent.click(screen.getByRole('button', { name: '回放观察' })); await screen.findByTestId('chart');
  fireEvent.click(screen.getByRole('button', { name: '返回结果' })); await screen.findByRole('button', { name: '回放观察' });
  expect(screen.getByLabelText('事件类型')).toHaveValue(filter);
  expect(screen.getByLabelText('事件起始')).toHaveValue(first.marketThrough);
  expect(screen.getByLabelText('事件结束')).toHaveValue(first.marketThrough);
  expect(screen.getByLabelText('结果截止')).toHaveValue(first.marketThrough);
  expect(scroll().scrollTop).toBe(97);
});

it('ordinary replay entry resets result scroll after observation renders', async () => {
  await setup(); await enter(); scroll().scrollTop = 720;
  fireEvent.click(screen.getByRole('button', { name: '回放观察' }));
  await screen.findByTestId('chart');
  expect(scroll().scrollTop).toBe(0);
});

it('repeated ordinary entry resets scroll once and observation tabs retain it', async () => {
  await setup(); await enter(); scroll().scrollTop = 720;
  fireEvent.click(screen.getByRole('button', { name: '回放观察' })); await screen.findByTestId('chart');
  expect(scroll().scrollTop).toBe(0);
  scroll().scrollTop = 120; fireEvent.click(screen.getByRole('button', { name: '统计指标' }));
  expect(scroll().scrollTop).toBe(120);
  fireEvent.click(screen.getByRole('button', { name: '返回结果' })); await screen.findByRole('button', { name: '回放观察' });
  scroll().scrollTop = 500; fireEvent.click(screen.getByRole('button', { name: '回放观察' })); await screen.findByTestId('chart');
  expect(scroll().scrollTop).toBe(0);
});

it('failed lookback stays in results and preserves scroll', async () => {
  await setup(); await enter(); scroll().scrollTop = 450;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async () => { throw new Error('storage failed'); } } });
  const replay = screen.getByRole('button', { name: '回放观察' }); replay.focus();
  fireEvent.click(replay);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('回看失败，请重试。');
  expect(replay).toBeInTheDocument();
  expect(scroll().scrollTop).toBe(450);
  const close = screen.getByRole('button', {name: '关闭错误提示'}); close.focus(); fireEvent.click(close);
  expect(screen.queryByRole('alert')).toBeNull(); expect(replay).toHaveFocus(); expect(scroll().scrollTop).toBe(450);
});

it('event entry keeps event focus and date without ordinary scroll reset', async () => {
  const { experiment, t0, first } = await dynamicJourney();
  let remote = validateRevealedLedger(t0, experiment);
  const source: ProgressiveLedgerSource = { read: async () => remote, revealNext: async (_e, request) => {
    remote = validateRevealedLedger({ ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId, action: request.action }] }, experiment, remote); return remote;
  } };
  const spy = vi.fn(); Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: spy });
  render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()} />);
  await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button', { name: '下一交易日' }));
  await waitFor(() => expect(screen.getByLabelText('正在查看')).toHaveValue(first.marketThrough));
  await enter();
  const eventButton = document.querySelector<HTMLButtonElement>('[id^="result-event-"]')!;
  expect(eventButton).toBeTruthy(); const id = eventButton.id.slice('result-event-'.length);
  scroll().scrollTop = 400; fireEvent.click(eventButton);
  await waitFor(() => expect(document.getElementById(`observe-event-${id}`)).toHaveFocus());
  expect(screen.getByLabelText('正在查看')).toHaveValue(first.marketThrough);
  expect(scroll().scrollTop).toBe(400); expect(spy).toHaveBeenCalledWith({ block: 'end' });
  fireEvent.click(screen.getByRole('button', { name: '关闭事件追溯' }));
  expect(document.getElementById(`observe-event-${id}`)).toHaveFocus();
  expect(scroll().scrollTop).toBe(400);
});
