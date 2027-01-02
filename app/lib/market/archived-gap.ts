export const ARCHIVE_LABELS = {
  "delisted-symbol": "历史代码无法查询",
  "symbol-history": "更名后历史行情缺失",
  "intraday-unavailable": "分时缺失且价格冲突",
} as const;

/** Explicitly reviewed missing bars. A provider error alone never creates an archive. */
export type ArchivedGap = {
  category: keyof typeof ARCHIVE_LABELS;
  reason: string;
  reviewedAt: string;
  /** Exchange trading dates for daily bars, UTC start instants for hourly bars. */
  keys: string[];
};

function validKey(key: unknown): key is string {
  if (typeof key !== "string" || !Number.isFinite(Date.parse(key))) return false;
  const iso = new Date(key).toISOString();
  return key === iso || key === iso.slice(0, 10);
}

export function isArchivedGap(value: unknown): value is ArchivedGap {
  if (!value || typeof value !== "object") return false;
  const gap = value as Partial<ArchivedGap>;
  return typeof gap.category === "string" && Object.hasOwn(ARCHIVE_LABELS, gap.category)
    && typeof gap.reason === "string" && gap.reason.trim().length > 0
    && typeof gap.reviewedAt === "string" && Number.isFinite(Date.parse(gap.reviewedAt))
    && Array.isArray(gap.keys) && gap.keys.length > 0 && gap.keys.every(validKey)
    && new Set(gap.keys).size === gap.keys.length;
}

export function archiveMessage(gap: ArchivedGap): string {
  return `${ARCHIVE_LABELS[gap.category]}，已归档 ${gap.keys.length} 个缺口，更新时跳过。${gap.reason}`;
}
