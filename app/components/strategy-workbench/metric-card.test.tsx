import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MetricCard } from './metric-card';
afterEach(cleanup);
it('opens the whole card with dialog focus and restores focus when closed', () => {
  render(<><MetricCard label="净资产" value="12345.678" compactValue="1.23万" explanation="现金与持仓市值之和" context="组合 A · 截至 2026-01-01" /><button>其他</button></>);
  const trigger = screen.getByRole('button', { name: /净资产：12345.678/ });
  fireEvent.click(trigger); expect(screen.getByRole('dialog')).toHaveFocus(); expect(screen.getByRole('dialog')).toHaveTextContent('12345.678');
  fireEvent.keyDown(document, { key: 'Escape' }); expect(screen.queryByRole('dialog')).toBeNull(); expect(trigger).toHaveFocus();
  fireEvent.click(trigger); fireEvent.click(screen.getByRole('button', { name: '关闭口径详情' })); expect(trigger).toHaveFocus();
  fireEvent.click(trigger); fireEvent.pointerDown(screen.getByText('其他')); screen.getByText('其他').focus(); expect(screen.queryByRole('dialog')).toBeNull(); expect(screen.getByText('其他')).toHaveFocus();
});
it('closes stale detail on a changed context and remains closed when the old context returns', () => {
  const view = render(<MetricCard label="净资产" value="1" explanation="旧" context="组合 A" identity="a" />);
  fireEvent.click(screen.getByRole('button')); view.rerender(<MetricCard label="净资产" value="2" explanation="新" context="组合 B" identity="b" />);
  expect(screen.queryByRole('dialog')).toBeNull();
  view.rerender(<MetricCard label="净资产" value="1" explanation="旧" context="组合 A" identity="a" />);
  expect(screen.queryByRole('dialog')).toBeNull();
});
