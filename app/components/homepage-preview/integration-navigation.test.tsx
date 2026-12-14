import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FullHomepage } from './full-homepage';
import { StrategyNavigation } from '../strategy-workbench/strategy-navigation';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('connects the homepage and strategy navigation to the real destinations', () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  render(<FullHomepage />);
  expect(screen.getByRole('link', { name: '策略台' })).toHaveAttribute('href', '/strategy');
  expect(screen.getByRole('link', { name: '分析' })).toHaveAttribute('href', '/?workspace=insights');
  expect(screen.getByRole('link', { name: '数据' })).toHaveAttribute('href', '/?workspace=data');
  cleanup();
  render(<StrategyNavigation />);
  expect(screen.getByRole('link', { name: '首页' })).toHaveAttribute('href', '/home');
});
