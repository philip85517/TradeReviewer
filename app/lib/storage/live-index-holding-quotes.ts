import type { DatabaseSync } from "node:sqlite";
import { checkedHoldingQuotes } from "../market/library-market-client";
import { requiredMarketDataRange } from "../market/sync-range";
import type { LiveDirectory } from "../trades/live-directory";
import { parseLibraryMarketRequest, readLibraryMarket } from "./library-market";
import { HOLDING_QUOTE_FORMAT, holdingQuoteDigest } from "./live-index-store";

// data_version tracks commits by other connections. total_changes covers
// writes on this same connection between the read and BEGIN IMMEDIATE.
function sourceStamp(db: DatabaseSync) {
  const version = db.prepare("PRAGMA data_version").get()?.data_version;
  const changes = db.prepare("SELECT total_changes() AS changes").get()?.changes;
  if (typeof version === "number" && typeof changes === "number") return { version, changes };
}

export function prepareHoldingQuotes(db: DatabaseSync, directory: LiveDirectory, seal: string) {
  try {
    const holdings = directory.instruments.filter(summary => summary.open);
    if (!holdings.length || holdings.length > 8 || db.isTransaction) return;
    const requests = [];
    for (const summary of holdings) {
      const { id, market, currency } = summary.instrument;
      const exchange = market.toUpperCase();
      if (exchange !== "CN-SH" && exchange !== "CN-SZ" && exchange !== "HK" && exchange !== "US") return;
      const range = requiredMarketDataRange(summary.firstAt, summary.lastAt, { open: summary.open, market: exchange });
      requests.push({ id, market, currency, ...range });
    }
    const items = parseLibraryMarketRequest({ items: requests });
    if (!items) return;
    const stamp = sourceStamp(db);
    if (!stamp) return;
    const quotes = readLibraryMarket(db, items);
    if (!quotes.every(item => item !== null) || !checkedHoldingQuotes(items, quotes)) return;
    const body = JSON.stringify(quotes);
    return { stamp, seal, body, digest: holdingQuoteDigest(seal, body) };
  } catch {
    // A failed read must leave the trade publication available.
    return;
  }
}

/** Called immediately after claiming publication, before any writes. Source
 * triggers revoke this row on any later edit, even inside this transaction. */
export function publishHoldingQuotes(db: DatabaseSync, candidate: ReturnType<typeof prepareHoldingQuotes>) {
  if (!db.isTransaction) return;
  try {
    const removed = db.prepare("DELETE FROM live_index_holding_quote WHERE id=1").run().changes;
    if (!candidate) return;
    const current = sourceStamp(db);
    const { stamp, seal, body, digest } = candidate;
    if (!current || stamp.version !== current.version || stamp.changes + Number(removed) !== current.changes) return;
    db.prepare(`INSERT INTO live_index_holding_quote(id,format,directory_seal,body,digest)
      VALUES(1,?,?,?,?)`).run(HOLDING_QUOTE_FORMAT, seal, body, digest);
  } catch (error) {
    // Missing v27 or an unavailable cache cannot block the main index.
    if (!db.isTransaction) throw error;
  }
}
