import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrategyShell } from './strategy-shell';

afterEach(() => { cleanup(); localStorage.clear(); });
test('navigation exposes named links and unavailable settings', () => {
  render(<StrategyShell breadcrumb="策略台">内容</StrategyShell>);
  for (const name of ['首页', '交易库', '分析', '数据', '策略台']) expect(screen.getByRole('link', { name })).toBeTruthy();
  expect(screen.getByRole('button', { name: '设置，尚未开放' })).toBeDisabled();
});
test('expansion persists across remount and navigation guard cancels leaving', () => {
  const guard = vi.fn(() => false);
  const view = render(<StrategyShell breadcrumb="策略台" onNavigateRequest={guard}>内容</StrategyShell>);
  fireEvent.click(screen.getByRole('button', { name: '展开导航' }));
  expect(localStorage.getItem('tradereview.strategy-workbench.v12.demo.nav')).toBe('expanded');
  const link = screen.getByRole('link', { name: '交易库' });
  expect(fireEvent.click(link)).toBe(false);
  expect(guard).toHaveBeenCalledWith('/?workspace=library');
  view.unmount();
  render(<StrategyShell breadcrumb="策略台">内容</StrategyShell>);
  expect(screen.getByRole('button', { name: '收起导航' })).toHaveAttribute('aria-expanded', 'true');
});
test('narrow menu closes on Escape and returns focus to its toggle', () => {
  localStorage.setItem('tradereview.strategy-workbench.v12.demo.nav', 'expanded');
  const original = window.matchMedia;
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  try {
    render(<StrategyShell breadcrumb="策略台">内容</StrategyShell>);
    fireEvent.click(screen.getByRole('button', { name: '展开导航' }));
    expect(screen.getByRole('button', { name: '关闭导航菜单' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('button', { name: '展开导航' })).toHaveFocus();
    expect(localStorage.getItem('tradereview.strategy-workbench.v12.demo.nav')).toBe('expanded');
    fireEvent.click(screen.getByRole('button', { name: '展开导航' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭导航菜单' }));
    expect(screen.getByRole('button', { name: '展开导航' })).toHaveFocus();
  } finally { window.matchMedia = original; }
});
test('collapsed strategy entry exposes controlled destinations', () => {
  const change = vi.fn();
  const view = render(<StrategyShell breadcrumb="策略台" strategySection="library" onStrategySectionChange={change}>内容</StrategyShell>);
  fireEvent.click(screen.getByRole('link', { name: '策略台' }));
  expect(screen.getByRole('navigation', { name: '策略台目录' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '策略库' })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(screen.getByRole('button', { name: '我的实验' }));
  expect(change).toHaveBeenCalledWith('experiments');
  view.rerender(<StrategyShell breadcrumb="策略台" strategySection="experiments" onStrategySectionChange={change}>内容</StrategyShell>);
  expect(screen.getByRole('button', { name: '我的实验' })).toHaveAttribute('aria-current', 'page');
});
test('narrow destination rejection keeps drawer open; success closes and restores focus', () => {
  const original = window.matchMedia;
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  try {
    const change = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<StrategyShell breadcrumb="策略台" onStrategySectionChange={change}>内容</StrategyShell>);
    fireEvent.click(screen.getByRole('button', { name: '展开导航' }));
    fireEvent.click(screen.getByRole('button', { name: '策略库' }));
    expect(screen.getByRole('button', { name: '关闭导航菜单' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '我的实验' }));
    expect(screen.getByRole('button', { name: '展开导航' })).toHaveFocus();
  } finally { window.matchMedia = original; }
});

test('successful delayed navigation closes a narrow drawer and restores focus', () => {
 const original=window.matchMedia; window.matchMedia=vi.fn().mockReturnValue({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()});
 try { render(<StrategyShell breadcrumb="策略台" onStrategySectionChange={() => false}>内容</StrategyShell>); fireEvent.click(screen.getByRole('button',{name:'展开导航'})); fireEvent.click(screen.getByRole('button',{name:'策略库'})); fireEvent(window,new Event('strategy-navigation-complete')); expect(screen.getByRole('button',{name:'展开导航'})).toHaveFocus(); } finally { window.matchMedia=original; }
});
test('strategy navigation uses shared approved icon geometry', async () => {
  const { NavigationIcon } = await import('../navigation-icon');
  render(<StrategyShell breadcrumb="策略台">内容</StrategyShell>);
  const expected = render(<div>{(['home', 'library', 'analysis', 'data', 'strategy', 'settings'] as const).map(name => <NavigationIcon key={name} name={name} />)}</div>);
  const labels = ['首页', '交易库', '分析', '数据', '策略台'];
  const actual = [...labels.map(name => screen.getByRole('link', {name}).querySelector('svg')!), screen.getByRole('button', {name:'设置，尚未开放'}).querySelector('svg')!];
  const references = expected.container.querySelectorAll('svg');
  actual.forEach((svg, i) => { expect(svg.innerHTML).toBe(references[i].innerHTML); expect(svg.getAttribute('stroke-width')).toBe('1'); });
});

test('navigation toggle uses 16-coordinate arrows in both states', () => {
  localStorage.setItem('tradereview.strategy-workbench.v12.demo.nav', 'collapsed');
  render(<StrategyShell breadcrumb="策略台">内容</StrategyShell>);
  const toggle = screen.getByRole('button', {name:'展开导航'});
  expect(toggle.querySelector('svg')).toHaveAttribute('viewBox', '0 0 16 16');
  expect(toggle.querySelector('svg')).toHaveAttribute('stroke-width', '1');
  expect(toggle.querySelector('path')).toHaveAttribute('d', 'M6 3.3333 10.6667 8 6 12.6667');
  fireEvent.click(toggle);
  const expanded = screen.getByRole('button', {name:'收起导航'});
  expect(expanded).toHaveAttribute('aria-expanded', 'true');
  expect(expanded.querySelector('svg')).toHaveAttribute('viewBox', '0 0 16 16');
  expect(expanded.querySelector('path')).toHaveAttribute('d', 'M10 3.3333 5.3333 8 10 12.6667');
});

test('narrow drawer cycles focus in both directions and leaves modal dialogs alone', () => {
  const original = window.matchMedia;
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  try {
    render(<StrategyShell breadcrumb="策略台" onStrategySectionChange={() => false}>内容</StrategyShell>);
    fireEvent.click(screen.getByRole('button', {name:'展开导航'}));
    const toggle = screen.getByRole('button', {name:'收起导航'});
    toggle.focus();
    fireEvent.keyDown(toggle, {key:'Tab'});
    expect(screen.getByRole('link', {name:'首页'})).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, {key:'Tab', shiftKey:true});
    expect(toggle).toHaveFocus();
    screen.getByRole('button', {name:'策略库'}).focus();
    fireEvent.keyDown(document.activeElement!, {key:'Tab'});
    expect(screen.getByRole('button', {name:'我的实验'})).toHaveFocus();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    const button = document.createElement('button');
    dialog.appendChild(button); document.body.appendChild(dialog); button.focus();
    const tab = new KeyboardEvent('keydown', {key:'Tab', bubbles:true, cancelable:true});
    button.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    fireEvent.keyDown(button, {key:'Escape'});
    expect(screen.getByRole('button', {name:'关闭导航菜单'})).toBeTruthy();
    dialog.remove();
  } finally { window.matchMedia = original; }
});
