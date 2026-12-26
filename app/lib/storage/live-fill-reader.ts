import { isLiveFillPage } from "./live-projection-guards";
import { parsePublishedJson } from "./published-json";
import { liveFillPage, type LiveFillPage } from "../trades/live-fills";

/** The caller verifies the entire publication seal. Decode only requested JSON lines. */
export type LiveFillPageOptions = {
  descending?: boolean;
  from?: string;
  to?: string;
};

type FilteredFillCache = {
  key: string;
  fills: LiveFillPage["rows"];
  episodeIds: string[];
};

type FillPublicationCache = {
  body: string;
  fills: LiveFillPage["rows"];
  range?: FilteredFillCache;
};

// Cache only under the verified publication object supplied by the caller.
// A replaced publication gets a fresh entry and old entries remain collectible;
// there is no cache keyed by body/revision text or shared across connections.
const fillPublicationCache = new WeakMap<object, FillPublicationCache>();

function parsePublishedFills(body: string): LiveFillPage["rows"] | null {
  const catalogEnd = body.indexOf("\n");
  if (catalogEnd < 0) return null;
  const fills: LiveFillPage["rows"] = [];
  let start = catalogEnd + 1;
  for (let pageNumber = 1; ; pageNumber++) {
    const end = body.indexOf("\n", start);
    const result = parsePublishedJson(body.slice(start, end < 0 ? undefined : end));
    if (!isLiveFillPage(result, pageNumber)) return null;
    fills.push(...result.rows);
    if (end < 0) break;
    start = end + 1;
  }
  return fills;
}

function copyLiveFillPage(page: LiveFillPage): LiveFillPage {
  return {
    ...page,
    rows: page.rows.map(row => ({ ...row, episodeIds: [...row.episodeIds] })),
    ...(page.episodeIds ? { episodeIds: [...page.episodeIds] } : {}),
  };
}

/**
 * Read one page from a verified directory publication.
 *
 * The no-filter path intentionally scans only the requested NDJSON line. Full
 * validation is retained for reverse and date-filtered reads because those
 * operations need the complete publication sequence before slicing.
 */
export function readLiveFillPage(
  body: string,
  page: number,
  options?: LiveFillPageOptions,
  publication?: object,
): LiveFillPage | null {
  if (!Number.isSafeInteger(page) || page < 1) return null;
  const hasDateFilter = Boolean(options?.from || options?.to);

  // Preserve the fast path: a normal forward page parses only its own line and
  // returns the same validated object shape as before.
  if (!options || (!options.descending && !hasDateFilter)) {
    let start = 0;
    for (let i = 0; i < page; i++) {
      const newline = body.indexOf("\n", start);
      if (newline < 0) return null;
      start = newline + 1;
    }
    const end = body.indexOf("\n", start);
    const result = parsePublishedJson(body.slice(start, end < 0 ? undefined : end));
    return isLiveFillPage(result, page) ? result : null;
  }

  const cached = publication && fillPublicationCache.get(publication);
  let publicationCache = cached;
  const fills = cached?.body === body ? cached.fills : parsePublishedFills(body);
  if (!fills) return null;

  if (publication && (!cached || cached.body !== body)) {
    publicationCache = { body, fills };
    fillPublicationCache.set(publication, publicationCache);
  }

  // Reverse-only reads need the complete sequence for page arithmetic but do
  // not need an identity filter or the range's episode candidates.
  if (!hasDateFilter) return copyLiveFillPage(liveFillPage(fills, page, options.descending));

  // Filter before slicing: a narrow range must not depend on where the
  // publication happened to split its NDJSON pages.
  const rangeKey = JSON.stringify([options.from ?? null, options.to ?? null]);
  let filtered = publicationCache?.range?.key === rangeKey ? publicationCache.range : undefined;
  if (!filtered) {
    const rangeFills = fills.filter(fill =>
      (!options.from || fill.tradingDate >= options.from) &&
      (!options.to || fill.tradingDate <= options.to));
    filtered = {
      key: rangeKey,
      fills: rangeFills,
      episodeIds: [...new Set(rangeFills.flatMap(fill => fill.episodeIds))],
    };
    if (publicationCache) publicationCache.range = filtered;
  }
  const result = liveFillPage(filtered.fills, page, options.descending);
  result.episodeIds = filtered.episodeIds;
  return copyLiveFillPage(result);
}
