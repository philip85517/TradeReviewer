// Empty practice_id is the currency default. Practice keys are nonempty base64url.
// Reuse the projection version fence so a concurrent capture cannot publish an
// old return after a capital edit, even on the first build of a new practice.
const invalidate = (ref: "NEW" | "OLD") => `
  UPDATE library_projection_versions SET version=version+1, dirty=1
  WHERE (run_id, account, instrument_id) IN (
    SELECT simulation_run_id, json_quote(account), instrument_id FROM executions
    WHERE trade_nature='simulation' AND simulation_run_id IS NOT NULL AND currency=${ref}.currency
  ) AND (
    ${ref}.practice_id='' OR (run_id, account, instrument_id) IN (
      SELECT run_id, account, instrument_id FROM library_projection_practices
      WHERE practice_id=${ref}.practice_id
    )
  );`;

export const PRACTICE_CAPITAL_SCHEMA = `
CREATE TABLE practice_capital (
  currency TEXT NOT NULL CHECK(currency IN ('CNY','USD','HKD','USDT')),
  practice_id TEXT NOT NULL,
  amount TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version>0),
  PRIMARY KEY(currency, practice_id)
) STRICT;
CREATE TRIGGER practice_capital_insert AFTER INSERT ON practice_capital BEGIN ${invalidate("NEW")} END;
CREATE TRIGGER practice_capital_delete AFTER DELETE ON practice_capital BEGIN ${invalidate("OLD")} END;
CREATE TRIGGER practice_capital_update AFTER UPDATE ON practice_capital BEGIN ${invalidate("NEW")} END;
`;
