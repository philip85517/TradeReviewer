export function comparisonSource(day: string, selectedIds: string[] | undefined, fallbackIds: string[]) {
  return `${day}:${(selectedIds ?? fallbackIds).join(',')}`;
}
