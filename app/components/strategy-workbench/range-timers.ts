type Mode = 'value' | 'candle';
export function scheduleRange(ref: { current: unknown }, mode: Mode, save: () => void) {
  if (typeof ref.current !== 'object' || ref.current === null) ref.current = {};
  const timers = ref.current as Partial<Record<Mode, number>>;
  if (timers[mode] !== undefined) window.clearTimeout(timers[mode]);
  timers[mode] = window.setTimeout(save, 300);
}
