import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CatalogUI } from './catalog-ui';
import { createCatalog } from '../../lib/strategy-workbench/catalog';

afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });
it.each(['button', 'escape'] as const)('restores parent detail scroll and package focus after %s', async close => {
  const db = await createCatalog(localStorage, fn => fn()).read();
  const strategy = db.strategies[0];
  render(<CatalogUI initialSection="library" onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: strategy.name }));
  const parent = screen.getByRole('dialog', { name: `${strategy.name}详情` });
  const container = parent.parentElement!;
  const trigger = within(parent).getAllByRole('button', { name: '查看包说明' })[2];
  container.scrollTop = 50;
  trigger.focus(); fireEvent.click(trigger);
  const child = screen.getByRole('dialog', { name: `${strategy.packages[2].name}详情` });
  expect(container.scrollTop).toBe(0);
  if (close === 'button') fireEvent.click(within(child).getByRole('button', { name: '关闭' }));
  else fireEvent.keyDown(document, { key: 'Escape' });
  expect(container.scrollTop).toBe(50);
  expect(document.getElementById(trigger.id)).toHaveFocus();
});
