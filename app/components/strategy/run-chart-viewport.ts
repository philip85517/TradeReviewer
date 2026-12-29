export interface RunLogicalRange {
  from: number;
  to: number;
}

const MAX_DEFAULT_BARS = 18;

/**
 * Pick a stable first view for a run. Short runs get symmetric breathing room
 * so T0 and the first revealed bars do not stick to the right edge. Once the
 * run is longer than the comfortable window, the default follows its tail.
 */
export function centerRunRange(dataCount: number): RunLogicalRange {
  if (!Number.isFinite(dataCount) || dataCount <= 0) return { from: -2, to: 2 };
  const count = Math.max(1, Math.floor(dataCount));
  const width = Math.min(MAX_DEFAULT_BARS, count === 1 ? 4 : count + 4);
  if (count > MAX_DEFAULT_BARS) return { from: count - width - .5, to: count - .5 };
  const center = (count - 1) / 2;
  return { from: center - width / 2, to: center + width / 2 };
}

/** Translate an existing range only when the newly revealed index is outside it. */
export function revealRunIndex(range: RunLogicalRange, index: number, edgePadding = .5): RunLogicalRange {
  if (!Number.isFinite(index) || !Number.isFinite(range.from) || !Number.isFinite(range.to)
    || range.to <= range.from) return range;
  const shift = index - edgePadding < range.from
    ? index - edgePadding - range.from
    : index + edgePadding > range.to ? index + edgePadding - range.to : 0;
  return shift ? { from: range.from + shift, to: range.to + shift } : range;
}
