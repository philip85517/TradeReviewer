import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { AppShell, useRoomShell, type RoomShellConfig } from './app-shell';

vi.mock('next/navigation', () => ({
  usePathname: () => '/trades',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));

function LibraryOrReview({ onSelect }: Pick<RoomShellConfig, 'onSelect'>) {
  useRoomShell({ current: 'library', onSelect });
  return null;
}

function StatefulLibrary({ onSelect, homeHref = '/home?returnTo=%2Ftrades%3Fview%3Dsimulation' }: Pick<RoomShellConfig, 'onSelect'> & { homeHref?: string }) {
  useRoomShell({ current: 'library', onSelect, hrefForRoom: room => room === 'home' ? homeHref : undefined });
  return null;
}

it('uses the current review guard even when opening a review keeps the library highlighted', async () => {
  const user = userEvent.setup();
  const list = vi.fn();
  const review = vi.fn();
  const { rerender } = render(<AppShell><LibraryOrReview onSelect={list} /></AppShell>);
  const home = screen.getByRole('link', { name: '首页' });
  rerender(<AppShell><LibraryOrReview onSelect={review} /></AppShell>);
  await user.click(home);
  expect(list).not.toHaveBeenCalled();
  expect(review).toHaveBeenCalledWith('home', home);
});

it('keeps native destinations available for copied and modified navigation', () => {
  const onSelect = vi.fn();
  const { container } = render(<AppShell><LibraryOrReview onSelect={onSelect} /></AppShell>);
  const scoped = within(container);

  const home = scoped.getByRole('link', { name: '首页' });
  const settings = scoped.getByRole('link', { name: '设置' });
  expect(home).toHaveAttribute('href', '/home');
  expect(settings).toHaveAttribute('href', '/trades?view=settings');

  fireEvent.click(home, { button: 0, ctrlKey: true });
  expect(onSelect).not.toHaveBeenCalled();
});

it('uses a consumer-owned return URL for modified navigation without invoking the guard', async () => {
  const onSelect = vi.fn();
  const { container } = render(<AppShell><StatefulLibrary onSelect={onSelect} /></AppShell>);
  const home = within(container).getByRole('link', { name: '首页' });
  await waitFor(() => expect(home).toHaveAttribute('href', '/home?returnTo=%2Ftrades%3Fview%3Dsimulation'));
  fireEvent.click(home, { button: 0, metaKey: true });
  expect(onSelect).not.toHaveBeenCalled();
});

it('refreshes a consumer-owned return URL when the source filter changes', async () => {
  const onSelect = vi.fn();
  const { container, rerender } = render(<AppShell><StatefulLibrary onSelect={onSelect} homeHref="/home?returnTo=%2Ftrades%3Fview%3Dsimulation%26from%3D2026-10-01" /></AppShell>);
  const getHome = () => within(container).getByRole('link', { name: '首页' });
  await waitFor(() => expect(getHome()).toHaveAttribute('href', '/home?returnTo=%2Ftrades%3Fview%3Dsimulation%26from%3D2026-10-01'));
  rerender(<AppShell><StatefulLibrary onSelect={onSelect} homeHref="/home?returnTo=%2Ftrades%3Fview%3Dsimulation%26from%3D2026-11-01%26to%3D2026-11-30" /></AppShell>);
  await waitFor(() => expect(getHome()).toHaveAttribute('href', '/home?returnTo=%2Ftrades%3Fview%3Dsimulation%26from%3D2026-11-01%26to%3D2026-11-30'));
});
