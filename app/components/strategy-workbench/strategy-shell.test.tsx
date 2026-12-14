import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
vi.mock('./strategy-navigation', () => ({ StrategyNavigation: () => null }));
import { StrategyShell } from './strategy-shell';
it('retains the complete breadcrumb in a focusable titled single element', () => {
  const name = '策略台 / 实验 / 超长名称ABC，。'.repeat(20);
  render(<StrategyShell breadcrumb={name}><h1>标题</h1></StrategyShell>);
  const breadcrumb = screen.getByText(name);
  expect(breadcrumb.getAttribute('title')).toBe(name);
  expect(breadcrumb.getAttribute('tabindex')).toBe('0');
  expect(breadcrumb.className).toBe('sw-breadcrumb');
  expect(breadcrumb.children).toHaveLength(0);
});
