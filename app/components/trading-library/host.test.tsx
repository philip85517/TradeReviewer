import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { presetRange } from '../../lib/library-preview/practice-date-range';
import { TradingLibraryHost } from './host';

const captured = vi.hoisted(() => ({ now: undefined as (() => Date) | undefined }));
vi.mock('../library-preview/library-preview', () => ({ LibraryPreview: (props: { dateNow: () => Date }) => { captured.now = props.dateNow; return null; } }));
afterEach(() => vi.useRealTimers());
it('uses the current clock for formal date presets', () => {
 vi.useFakeTimers(); vi.setSystemTime(new Date('2027-03-10T04:00:00Z'));
 render(<TradingLibraryHost initialSearch="view=simulation" />);
 const now = captured.now!();
 expect(presetRange('week', now)).toEqual({ from: '2027-03-08', to: '2027-03-10' });
 expect(presetRange('month', now)).toEqual({ from: '2027-03-01', to: '2027-03-10' });
 expect(presetRange('year', now)).toEqual({ from: '2027-01-01', to: '2027-03-10' });
});
