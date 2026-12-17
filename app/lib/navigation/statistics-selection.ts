import type { StatisticsSelection } from "../library-statistics";

export const defaultStatistics: StatisticsSelection = { metric: "rate", bucket: null, page: 1 };

export function readStatisticsSelection(metric?: string | null, bin?: string | null, memberPage?: string | null): StatisticsSelection | undefined {
  if (metric !== "rate" && metric !== "amount") return;
  const bucket = bin && /^[0-4]$/.test(bin) ? Number(bin) : null;
  const page = bucket !== null && memberPage && /^[1-9]\d*$/.test(memberPage) ? Number(memberPage) : 1;
  return { metric, bucket, page: Number.isSafeInteger(page) ? page : 1 };
}

export function writeStatisticsSelection(params: URLSearchParams, selection?: StatisticsSelection) {
  if (!selection) return;
  params.set("stats", selection.metric);
  if (selection.bucket === null) return;
  params.set("bucket", String(selection.bucket));
  if (selection.page > 1) params.set("memberPage", String(selection.page));
}
