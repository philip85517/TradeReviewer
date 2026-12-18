// Count fragments before validation. A repeated day or a second invalid
// calendar date must not be hidden by normalization or deduplication.
export function practiceDateFromFileName(fileName: string): string | undefined {
  if (typeof fileName !== "string") return undefined;
  const name = fileName.split(/[\\/]/).at(-1);
  const fragments = name?.match(/(?<!\d)(?:\d{8}|\d{4}-\d{2}-\d{2})(?!\d)/g);
  if (fragments?.length !== 1) return undefined;

  const day = fragments[0].replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  const time = Date.parse(day);
  if (day.startsWith("0000-") || !Number.isFinite(time)) return undefined;
  return new Date(time).toISOString().slice(0, 10) === day ? day : undefined;
}
