const openScopes = (ref: string, extra = "") => `
  INSERT INTO library_projection_versions(run_id,account,instrument_id,version,dirty)
  SELECT d.run_id,d.account,d.instrument_id,1,1
  FROM library_projection_valuation_dependencies d
  WHERE ${ref}.adjustment_mode='raw'
    AND d.instrument_id=${ref}.instrument_id
    AND d.end_trading_date=${ref}.date
    AND d.currency IS ${ref}.currency
    ${extra}
  ON CONFLICT(run_id,account,instrument_id) DO UPDATE SET version=version+1,dirty=1;
`;

// Publish verifies the captured close under the write lock, then records
// exact dependencies (including missing prices). Subsequent candle writes
// invalidate the matching scopes without duplicating timezone logic in SQL.
export const LIBRARY_PROJECTION_VALUATION_V40 = `
CREATE TABLE library_projection_valuation_dependencies (
  run_id TEXT NOT NULL,
  account TEXT NOT NULL,
  instrument_id TEXT NOT NULL,
  end_trading_date TEXT NOT NULL,
  currency TEXT NOT NULL,
  PRIMARY KEY(run_id,account,instrument_id)
) STRICT;
CREATE INDEX library_projection_valuation_dependency_candle
  ON library_projection_valuation_dependencies(instrument_id,end_trading_date,currency);

CREATE TRIGGER library_projection_daily_candle_insert_v40
AFTER INSERT ON daily_candles
WHEN NEW.adjustment_mode='raw'
BEGIN
  ${openScopes("NEW")}
END;

CREATE TRIGGER library_projection_daily_candle_update_v40
AFTER UPDATE ON daily_candles
WHEN (OLD.adjustment_mode='raw' OR NEW.adjustment_mode='raw')
  AND (OLD.close IS NOT NEW.close
    OR OLD.instrument_id IS NOT NEW.instrument_id
    OR OLD.date IS NOT NEW.date
    OR OLD.currency IS NOT NEW.currency
    OR OLD.adjustment_mode IS NOT NEW.adjustment_mode)
BEGIN
  ${openScopes("OLD", "AND (OLD.instrument_id IS NOT NEW.instrument_id OR OLD.date IS NOT NEW.date OR OLD.currency IS NOT NEW.currency OR OLD.adjustment_mode IS NOT NEW.adjustment_mode)")}
  ${openScopes("NEW")}
END;

CREATE TRIGGER library_projection_daily_candle_delete_v40
AFTER DELETE ON daily_candles
WHEN OLD.adjustment_mode='raw'
BEGIN
  ${openScopes("OLD")}
END;

UPDATE library_projection_head
SET rule_version=3,
    initial_complete=CASE WHEN EXISTS (SELECT 1 FROM library_projection_versions) THEN 0 ELSE 1 END
WHERE id=1;
UPDATE library_projection_versions
SET version=version+1, dirty=1;
`;
