const BEIJING_TIME_ZONE = "Asia/Shanghai";

const BEIJING_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const BEIJING_DATE_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  timeZone: BEIJING_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const ZH_CN_NUMERIC = /^(\d{4})\/(\d{2})\/(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/;

function partsFor(
  formatter: Intl.DateTimeFormat,
  timestamp: string,
): Record<string, string> | null {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  // `format()` is much cheaper than `formatToParts()`. Accept only the exact
  // zh-CN numeric shapes produced by the two formatters above; anything else
  // falls back to the parts-based path.
  const match = ZH_CN_NUMERIC.exec(formatter.format(date));
  if (match) {
    return match[4] === undefined
      ? { year: match[1]!, month: match[2]!, day: match[3]! }
      : { year: match[1]!, month: match[2]!, day: match[3]!, hour: match[4]!, minute: match[5]!, second: match[6]! };
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [
      part.type,
      part.value,
    ]),
  );
  return parts;
}

// Labels depend only on the timestamp string (fixed Asia/Shanghai zone), yet
// library/insight views re-format the same episode dates on every update.
// Keep bounded memos of finished labels instead of re-running formatToParts.
const LABEL_CACHE_LIMIT = 20_000;
const BEIJING_DATE_LABELS = new Map<string, string>();
const BEIJING_DATE_TIME_LABELS = new Map<string, string>();

function rememberLabel(
  cache: Map<string, string>,
  timestamp: string,
  label: string,
) {
  if (cache.size >= LABEL_CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(timestamp, label);
}

export function formatBeijingDateTime(timestamp: string) {
  const cached = BEIJING_DATE_TIME_LABELS.get(timestamp);
  if (cached !== undefined) return cached;
  const parts = partsFor(BEIJING_FORMATTER, timestamp);
  const label = parts
    ? `${parts.year}年${parts.month}月${parts.day}日 ${parts.hour}:${parts.minute}:${parts.second}`
    : "时间未知";
  rememberLabel(BEIJING_DATE_TIME_LABELS, timestamp, label);
  return label;
}

export function formatBeijingUnixSeconds(timestamp: number) {
  if (!Number.isFinite(timestamp)) return "时间未知";
  return formatBeijingDateTime(new Date(timestamp * 1000).toISOString());
}

export function formatBeijingDate(timestamp: string) {
  const cached = BEIJING_DATE_LABELS.get(timestamp);
  if (cached !== undefined) return cached;
  const parts = partsFor(BEIJING_DATE_FORMATTER, timestamp);
  const label = parts ? `${parts.year}年${parts.month}月${parts.day}日` : "日期未知";
  rememberLabel(BEIJING_DATE_LABELS, timestamp, label);
  return label;
}

export function formatReplayCursor(timestamp: string) {
  return formatBeijingDateTime(timestamp);
}
