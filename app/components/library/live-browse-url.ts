import { readStatisticsSelection, writeStatisticsSelection } from "../../lib/navigation/statistics-selection";
import type { SharedScope, SharedReportCurrency } from "../../lib/reviews/shared-scope";
import type { ReviewQueueSort } from "../../lib/reviews/review-queue";
import type { TradeLibraryRoomFilters } from "../../lib/reviews/trading-room-pending";
import type { TradeLibraryBrowseState } from "./library-browse-state";

type ParamValue = string | string[] | undefined;
type BrowseParams = Record<string, ParamValue>;

export type LiveBrowseUrlResult = {
  browse: Partial<TradeLibraryBrowseState>;
  reportCurrency: SharedReportCurrency;
  notice?: string;
};

const BROWSE_MARKETS = new Set(["all", "a-share", "CN-SH", "CN-SZ", "hk-connect", "HK", "US"]);
const SOURCE_MARKETS = new Set(["CN", "HK", "US"]);
const SORTS = new Set<ReviewQueueSort>([
  "newest", "oldest", "pending-first", "completed-first", "net-profit", "net-loss", "return-high", "return-low",
]);
// IDs are opaque application values.  In particular, account labels may contain
// spaces and punctuation (for example “示例券商 · 尾号9001”); only controls and
// unbounded input are rejected here.
const SAFE_ID = /^(?!\.\.?$)[^\u0000-\u001f\u007f]{1,200}$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function one(value: ParamValue): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length === 1 && typeof value[0] === "string") return value[0];
  return undefined;
}

function cleanId(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && SAFE_ID.test(trimmed) ? trimmed : undefined;
}

function validDay(value: string | undefined): value is string {
  if (!value || !DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validRange(from: string | undefined, to: string | undefined): from is string {
  return Boolean(from && to && validDay(from) && validDay(to) && from <= to);
}

function list(value: ParamValue, max = 100): string[] | undefined {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? (() => {
        try {
          const parsed: unknown = JSON.parse(value);
          return Array.isArray(parsed) ? parsed : undefined;
        } catch {
          return undefined;
        }
      })()
      : undefined;
  if (!raw || raw.length > max || !raw.every((item): item is string => typeof item === "string")) return undefined;
  if (raw.some((item) => !item.trim())) return undefined;
  const values = [...new Set(raw.filter((item) => SAFE_ID.test(item)))];
  return values.length === raw.length ? values : undefined;
}

function plainString(value: ParamValue, max = 200): string | undefined {
  const candidate = one(value)?.trim();
  return candidate && candidate.length <= max && !/[\u0000-\u001f\u007f]/.test(candidate) ? candidate : undefined;
}

function invalid(notices: string[], field: string) {
  notices.push(field);
}

function parseRoomFilters(params: BrowseParams, notices: string[]): TradeLibraryRoomFilters | undefined {
  const instrumentIds = list(params.localInstruments);
  const instrument = cleanId(one(params.localInstrument));
  const ids = instrumentIds ?? (instrument ? [instrument] : undefined);
  const query = plainString(params.localQuery);
  const markets = list(params.localMarkets);
  const currencies = list(params.localCurrencies);
  const statuses = list(params.localReviewStatuses);
  if (params.localInstruments !== undefined || params.localInstrument !== undefined) {
    if (!ids) invalid(notices, "标的");
  }
  if (!ids && !query && !markets && !currencies && !statuses) return undefined;
  // The local room replaces the entire source room during workspace hydration.
  // Keep the homepage position when only its currency was serialized locally.
  const sourceInstrument = cleanId(one(params.instrument));
  return {
    assetCategory: "all",
    assetType: "all",
    query: query ?? "",
    instrumentIds: ids ?? (sourceInstrument ? [sourceInstrument] : []),
    markets: markets ?? [],
    currencies: currencies ?? [],
    reviewStatuses: (statuses ?? []).filter((value): value is TradeLibraryRoomFilters["reviewStatuses"][number] =>
      value === "pending" || value === "completed" || value === "deferred"),
  };
}

export function readLiveBrowse(params: BrowseParams): LiveBrowseUrlResult {
  const notices: string[] = [];
  const browse: Partial<TradeLibraryBrowseState> = {};
  const statistics = readStatisticsSelection(one(params.stats), one(params.bucket), one(params.memberPage));
  if (statistics) browse.statistics = statistics;
  const mode = one(params.mode);
  if (mode === "stocks" || mode === "queue") browse.mode = mode;
  else if (mode !== undefined) invalid(notices, "视图");
  if (mode === "stocks") browse.showFills = false;
  const tab = one(params.tab);
  if (tab === "fills" && mode === undefined) {
    browse.mode = "stocks";
    browse.showFills = true;
  } else if (tab !== undefined && tab !== "fills") invalid(notices, "交易库标签");
  const fillFrom = one(params.fillFrom);
  const fillTo = one(params.fillTo);
  if (fillFrom !== undefined || fillTo !== undefined) {
    if (validRange(fillFrom, fillTo) && fillTo) browse.fillRange = {from: fillFrom, to: fillTo};
    else invalid(notices, "逐笔成交日期");
  }
  if (one(params.fillOrder) === "desc") browse.fillDescending = true;
  const fillPage = one(params.fillPage);
  if (fillPage !== undefined) {
    if (/^[1-9]\d{0,5}$/.test(fillPage)) browse.fillPage = Number(fillPage);
    else invalid(notices, "成交页码");
  }

  const query = plainString(params.q);
  if (query !== undefined) browse.query = query;
  else if (params.q !== undefined) invalid(notices, "搜索");

  const marketValue = one(params.browseMarket);
  if (marketValue !== undefined) {
    if (BROWSE_MARKETS.has(marketValue)) browse.market = marketValue;
    else invalid(notices, "市场");
  }

  const localAccounts = list(params.localAccounts);
  if (localAccounts !== undefined) {
    browse.accounts = localAccounts;
    browse.account = localAccounts.length === 1 ? localAccounts[0] : "all";
  } else if (params.localAccounts !== undefined) invalid(notices, "本地账户");

  const brokers = list(params.brokers);
  if (brokers !== undefined) browse.brokers = brokers;
  else if (params.brokers !== undefined) invalid(notices, "券商");

  const year = plainString(params.year, 4);
  if (year === undefined && params.year !== undefined) invalid(notices, "年份");
  else if (year !== undefined && /^(?:19|20|21|22)\d{2}$/.test(year)) browse.year = year;
  else if (year !== undefined) invalid(notices, "年份");

  const closeFrom = one(params.closeFrom);
  const closeTo = one(params.closeTo);
  if (closeFrom !== undefined || closeTo !== undefined) {
    if (validRange(closeFrom, closeTo)) {
      browse.closeDateFrom = closeFrom;
      browse.closeDateTo = closeTo;
    } else invalid(notices, "成交期间");
  }

  const roomFilters = parseRoomFilters(params, notices);
  if (roomFilters) browse.roomFilters = roomFilters;

  const reviewStatus = one(params.reviewStatus);
  if (reviewStatus === "all" || reviewStatus === "pending" || reviewStatus === "completed") browse.reviewStatus = reviewStatus;
  else if (reviewStatus !== undefined) invalid(notices, "复盘状态");
  const sort = one(params.sort);
  if (sort && SORTS.has(sort as ReviewQueueSort)) browse.sort = sort as ReviewQueueSort;
  else if (sort !== undefined) invalid(notices, "排序");

  for (const [key, values] of [["positionStatus", ["all", "open", "closed"]], ["dataStatus", ["all", "complete", "incomplete"]]] as const) {
    const value = one(params[key]);
    if (value === undefined) continue;
    if ((values as readonly string[]).includes(value)) browse[key] = value;
    else invalid(notices, key === "positionStatus" ? "持仓状态" : "行情状态");
  }
  const tag = one(params.tag);
  if (tag !== undefined) {
    if (tag === "all" || cleanId(tag)) browse.tag = tag;
    else invalid(notices, "标签");
  }

  const page = one(params.page);
  const pageNumber = page && /^\d{1,7}$/.test(page) ? Number(page) : undefined;
  if (page !== undefined && (!pageNumber || pageNumber < 1 || pageNumber > 1_000_000)) invalid(notices, "页码");
  else if (pageNumber) {
    if (browse.mode === "queue") browse.roundPage = pageNumber;
    else browse.stockPage = pageNumber;
  }

  const currency = one(params.currency);
  const reportCurrency = currency === "HKD" || currency === "original" ? currency : "CNY";
  if (currency !== undefined && currency !== reportCurrency) invalid(notices, "计价");
  return {
    browse,
    reportCurrency,
    ...(notices.length > 0 ? { notice: `以下交易库条件无效，已忽略：${[...new Set(notices)].join("、")}` } : {}),
  };
}

function sourceAccounts(scope: SharedScope): string[] {
  if (scope.nature !== "live") return [];
  return [...new Set(scope.accountIds
    .filter((value): value is string => typeof value === "string")
    .filter((value) => value !== "all" && SAFE_ID.test(value)))];
}

function setJson(params: URLSearchParams, key: string, values: readonly string[]) {
  if (values.length > 0) params.set(key, JSON.stringify(values));
  else params.delete(key);
}

function preserveSource(current: URL, output: URLSearchParams, state: TradeLibraryBrowseState) {
  const sourceMarket = current.searchParams.get("market");
  if (sourceMarket && SOURCE_MARKETS.has(sourceMarket) &&
      (sourceMarket === state.market || (sourceMarket === "CN" && ["a-share", "CN-SH", "CN-SZ"].includes(state.market)))) {
    output.set("market", sourceMarket);
  }
  const instrument = cleanId(current.searchParams.get("instrument") ?? undefined);
  if (instrument && state.roomFilters?.instrumentIds.length === 1 && state.roomFilters.instrumentIds[0] === instrument) {
    output.set("instrument", instrument);
  }
  if (current.searchParams.get("returnTo") === "/home") output.set("returnTo", "/home");
}

export function liveBrowseHref(
  current: string,
  state: TradeLibraryBrowseState,
  scope: SharedScope,
  range: { from: string | null; to: string | null } | null,
): string {
  let currentUrl: URL;
  try {
    currentUrl = new URL(current, "http://tradereview.local");
  } catch {
    currentUrl = new URL("/trades", "http://tradereview.local");
  }
  const params = new URLSearchParams();
  preserveSource(currentUrl, params, state);
  writeStatisticsSelection(params, state.statistics);
  setJson(params, "accounts", sourceAccounts(scope));
  const hadRange = currentUrl.searchParams.has("rangeMode") || currentUrl.searchParams.has("from") || currentUrl.searchParams.has("to");
  if (range && validRange(range.from ?? undefined, range.to ?? undefined)) {
    const mode = currentUrl.searchParams.get("rangeMode");
    params.set("rangeMode", mode && mode !== "all" ? mode : "custom");
    params.set("from", range.from!);
    params.set("to", range.to!);
  } else if (hadRange) {
    params.set("rangeMode", "all");
  }

  const fillsUrl = state.showFills === true || (state.showFills !== false && state.mode !== "queue" &&
    Boolean(state.fillDescending || state.fillRange || (state.fillPage && state.fillPage > 1)));
  if (state.mode === "queue") params.set("mode", "queue");
  else if (fillsUrl) params.set("tab", "fills");
  else if (state.showFills === false) params.set("mode", "stocks");
  if (state.fillRange) {
    params.set("fillFrom", state.fillRange.from);
    params.set("fillTo", state.fillRange.to);
  }
  if (state.fillDescending) params.set("fillOrder", "desc");
  if (state.fillPage && state.fillPage > 1) params.set("fillPage", String(state.fillPage));
  if (state.query.trim()) params.set("q", state.query.trim());
  if (state.market !== "all") params.set("browseMarket", state.market);
  if (state.accounts.length !== scope.accountIds.length || state.accounts.some((id, i) => scope.accountIds[i] !== id)) {
    params.set("localAccounts", JSON.stringify(state.accounts));
  }
  if (state.brokers.length > 0) setJson(params, "brokers", state.brokers);
  if (state.year !== "all") params.set("year", state.year);
  if (state.closeDateFrom && state.closeDateTo && validRange(state.closeDateFrom, state.closeDateTo)) {
    params.set("closeFrom", state.closeDateFrom);
    params.set("closeTo", state.closeDateTo);
  }
  const room = state.roomFilters;
  if (room?.instrumentIds.length && !params.has("instrument")) setJson(params, "localInstruments", room.instrumentIds);
  if (room?.query.trim()) params.set("localQuery", room.query.trim());
  if (room?.markets.length) setJson(params, "localMarkets", room.markets);
  if (room?.currencies.length) setJson(params, "localCurrencies", room.currencies);
  if (room?.reviewStatuses.length) setJson(params, "localReviewStatuses", room.reviewStatuses);
  if (state.reviewStatus !== "all") params.set("reviewStatus", state.reviewStatus);
  if (state.sort !== "newest") params.set("sort", state.sort);
  if (state.positionStatus !== "all") params.set("positionStatus", state.positionStatus);
  if (state.dataStatus !== "all") params.set("dataStatus", state.dataStatus);
  if (state.tag !== "all") params.set("tag", state.tag);
  const page = state.mode === "queue" ? state.roundPage : state.stockPage;
  if (page > 1) params.set("page", String(page));
  if (scope.reportCurrency !== "CNY") params.set("currency", scope.reportCurrency);
  const query = params.toString();
  return query ? `/trades?${query}` : "/trades";
}
