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
