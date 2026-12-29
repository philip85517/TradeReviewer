import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PracticeImport } from './practice-import';

const headers = [
  '交易编号', '类型', '日期和时间', '信号', '价格 CNY', '大小（数量）', '大小（价值）',
  '净损益 CNY', '回报 %', '手续费 CNY', '有利波动 CNY', '有利波动 %', '不利波动 CNY',
  '不利波动 %', '累计损益 CNY', '累计损益 %', '持续时间（K线）',
];
const rows = [
  ['1', '多头进场', '2024-01-02', 'Buy market order', '10', '2', '20', '0', '0', '0', '0', '0', '0', '0', '0', '0', '1'],
  ['1', '多头出场', '2024-01-03', 'Close position', '11', '2', '22', '0', '0', '0', '0', '0', '0', '0', '0', '0', '1'],
];
const validCsv = [headers, ...rows].map(row => row.join(',')).join('\n');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function selectFile(content = validCsv, name = '回放交易_SSE_600330_2024-01-02.csv') {
  const file = new File([content], name, { type: 'text/csv' });
  fireEvent.change(document.getElementById('practice-import-file')!, { target: { files: [file] } });
  return file;
}

describe('PracticeImport', () => {
  it('does not POST on selection and shows a reliable confirmation summary', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      ok: true, inserted: 2, duplicate: 0, tradeCount: 2, existingBatch: false, symbol: '600330',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const onImported = vi.fn();
    render(<PracticeImport onImported={onImported} />);

    selectFile();

    expect(fetch).not.toHaveBeenCalled();
    expect(await screen.findByRole('dialog', { name: '确认导入模拟盘 CSV' })).toBeTruthy();
    expect(screen.getByText('TradingView 模拟盘')).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByText(/沪市/)).toHaveTextContent('600330');
    expect(screen.getByText('成交笔数')).toBeTruthy();
    expect(screen.getByText('（去重前）')).toBeTruthy();
    expect(screen.getByText('2 条')).toBeTruthy();
    expect(screen.getByText('确认前不会写入交易库；取消或更换文件均不会产生写入。')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '确认并导入' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(onImported).toHaveBeenCalledWith('600330');
    expect(document.activeElement).toBe(document.getElementById('simulation-import-button'));
  });

  it('starts on a safe preview action and keeps keyboard focus within the preview', async () => {
    const user = userEvent.setup();
    render(<PracticeImport />);
    selectFile();
    await screen.findByRole('dialog', { name: '确认导入模拟盘 CSV' });

    const dialog = screen.getByRole('dialog', { name: '确认导入模拟盘 CSV' });
    const cancel = within(dialog).getByRole('button', { name: '取消' });
    const confirm = within(dialog).getByRole('button', { name: '确认并导入' });
    const close = within(dialog).getByRole('button', { name: '取消导入核对' });
    expect(cancel).toHaveFocus();

    await user.tab();
    expect(confirm).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(confirm).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: '导入模拟 CSV' })).toHaveFocus();
  });

  it('keeps the confirmation panel in place and blocks a second confirm while writing', async () => {
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(r => { resolve = r; }));
    render(<PracticeImport />);
    selectFile();
    await screen.findByRole('dialog', { name: '确认导入模拟盘 CSV' });

    const confirm = screen.getByRole('button', { name: '确认并导入' });
    confirm.focus();
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: '确认导入模拟盘 CSV' })).toBeInTheDocument();
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(confirm).toHaveFocus();
    expect(screen.getByRole('button', { name: '导入中…' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('正在写入模拟成交，请稍候。')).toBeInTheDocument();
    expect(screen.queryByText('确认前不会写入交易库；取消或更换文件均不会产生写入。')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: '确认导入模拟盘 CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消导入核对' })).toBeDisabled();

    resolve(new Response(JSON.stringify({ ok: true, inserted: 2, duplicate: 0, tradeCount: 2, existingBatch: false, symbol: '600330' }), { status: 200 }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '确认导入模拟盘 CSV' })).toBeNull());
  });

  it('cancels without writing and permits selecting the same file again', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    render(<PracticeImport />);
    selectFile();
    await screen.findByRole('dialog', { name: '确认导入模拟盘 CSV' });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.getElementById('simulation-import-button'));

    selectFile();
    expect(await screen.findByRole('dialog', { name: '确认导入模拟盘 CSV' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '更换文件' })).toHaveLength(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('simulation-import-button'));
  });

  it('rejects invalid content locally without offering a retransmit action', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    render(<PracticeImport />);
    selectFile('not,a,TradingView,file', 'bad.csv');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('未写入任何交易');
    expect(screen.queryByRole('button', { name: /重试|重新上传|再次导入/ })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
