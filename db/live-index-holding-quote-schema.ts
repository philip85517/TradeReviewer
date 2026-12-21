export const LIVE_INDEX_HOLDING_QUOTE_SCHEMA = `
CREATE TABLE live_index_holding_quote (
  id INTEGER PRIMARY KEY CHECK(id=1),
  format TEXT NOT NULL,
  directory_seal TEXT NOT NULL,
  body TEXT NOT NULL,
  digest TEXT NOT NULL
) STRICT;

${["daily_candles", "coverage", "interval_coverage", "instruments"].flatMap(table =>
  ["INSERT", "UPDATE", "DELETE"].map(action => `
CREATE TRIGGER live_index_holding_quote_${table}_${action} AFTER ${action} ON ${table}
BEGIN
  DELETE FROM live_index_holding_quote WHERE id=1;
END;`)).join("\n")}
`;

// v27 is immutable. New invalidation semantics are installed by the
// append-only v37 migration instead of changing its migration checksum.
// The published quote includes fetchedAt. A timestamp correction must
// invalidate it even when the OHLCV data is unchanged.
const candleChanged = [
  "instrument_id", "date", "adjustment_mode", "open", "high", "low", "close",
  "volume", "currency", "provider", "provider_symbol", "fetched_at",
].map(column => `OLD.${column} IS NOT NEW.${column}`).join(" OR ");

export const LIVE_INDEX_HOLDING_QUOTE_GUARDED_TRIGGERS =
  ["daily_candles", "coverage", "interval_coverage", "instruments"]
    .flatMap(table => ["INSERT", "UPDATE", "DELETE"].map(action => `
DROP TRIGGER IF EXISTS live_index_holding_quote_${table}_${action};
CREATE TRIGGER live_index_holding_quote_${table}_${action} AFTER ${action} ON ${table}
WHEN EXISTS (SELECT 1 FROM live_index_holding_quote WHERE id=1)
${table === "daily_candles" && action === "UPDATE" ? `AND (${candleChanged})` : ""}
BEGIN
  DELETE FROM live_index_holding_quote WHERE id=1;
END;`))
    .join("\n");
