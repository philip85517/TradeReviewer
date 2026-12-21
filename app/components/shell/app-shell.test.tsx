import { render, screen } from '@testing-library/react';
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

it('uses the current review guard even when opening a review keeps the library highlighted', async () => {
  const user = userEvent.setup();
  const list = vi.fn();
  const review = vi.fn();
  const { rerender } = render(<AppShell><LibraryOrReview onSelect={list} /></AppShell>);
  const home = screen.getByRole('button', { name: '首页' });
  rerender(<AppShell><LibraryOrReview onSelect={review} /></AppShell>);
  await user.click(home);
  expect(list).not.toHaveBeenCalled();
  expect(review).toHaveBeenCalledWith('home', home);
});
