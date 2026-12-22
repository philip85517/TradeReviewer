/**
 * Persistent overlay for a simulation practice's user-confirmed date.
 *
 * Source executions and import metadata remain immutable.  The projection
 * builder joins this table by its opaque practice id and uses `manual_date`
 * when present; a re-import therefore cannot silently restore the filename
 * date.  The history table is append-only so a correction is auditable and
 * can be reconstructed without rewriting the original trade rows.
 */
export const PRACTICE_DATE_V42 = `
CREATE TABLE practice_dates (
  practice_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  account TEXT NOT NULL,
  instrument_id TEXT NOT NULL,
  source_date TEXT NOT NULL,
  manual_date TEXT,
  stable_sequence INTEGER NOT NULL DEFAULT 0 CHECK (stable_sequence >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TEXT NOT NULL DEFAULT current_timestamp,
  CHECK (length(practice_id) > 0),
  CHECK (length(run_id) > 0),
  CHECK (length(instrument_id) > 0),
  CHECK (source_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (manual_date IS NULL OR manual_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
) STRICT;

CREATE INDEX practice_dates_scope
  ON practice_dates(run_id, account, instrument_id);
CREATE INDEX practice_dates_manual_date
  ON practice_dates(instrument_id, manual_date)
  WHERE manual_date IS NOT NULL;
CREATE UNIQUE INDEX practice_dates_effective_sequence
  ON practice_dates(account, instrument_id, COALESCE(manual_date, source_date), stable_sequence)
  WHERE stable_sequence > 0;

CREATE TABLE practice_date_history (
  practice_id TEXT NOT NULL REFERENCES practice_dates(practice_id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  previous_sequence INTEGER CHECK (previous_sequence IS NULL OR previous_sequence >= 0),
  next_sequence INTEGER NOT NULL CHECK (next_sequence >= 0),
  previous_date TEXT,
  next_date TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('source', 'manual', 'reimport', 'rebuild')),
  changed_at TEXT NOT NULL DEFAULT current_timestamp,
  PRIMARY KEY (practice_id, version),
  CHECK (previous_date IS NULL OR previous_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (next_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
) STRICT;

-- Keep an initial source-date fact for every row.  Application writes use the
-- same table's optimistic version fence and append the subsequent history
-- record in one transaction; this trigger only covers first materialisation.
CREATE TRIGGER practice_dates_history_insert
AFTER INSERT ON practice_dates
BEGIN
  INSERT INTO practice_date_history
    (practice_id, version, previous_date, next_date, previous_sequence, next_sequence, source)
  VALUES
    (NEW.practice_id, NEW.version, NULL,
      COALESCE(NEW.manual_date, NEW.source_date),
      NULL, NEW.stable_sequence,
      CASE WHEN NEW.manual_date IS NULL THEN 'source' ELSE 'manual' END);
END;

CREATE TRIGGER practice_dates_history_update
AFTER UPDATE OF source_date, manual_date, stable_sequence, version ON practice_dates
WHEN OLD.version <> NEW.version
BEGIN
  INSERT INTO practice_date_history
    (practice_id, version, previous_date, next_date, previous_sequence, next_sequence, source)
  VALUES
    (NEW.practice_id, NEW.version,
      COALESCE(OLD.manual_date, OLD.source_date),
      COALESCE(NEW.manual_date, NEW.source_date),
      OLD.stable_sequence, NEW.stable_sequence,
      CASE WHEN NEW.manual_date IS NOT NULL AND NEW.manual_date IS NOT OLD.manual_date
        THEN 'manual'
        WHEN NEW.source_date IS NOT OLD.source_date THEN 'reimport'
        ELSE 'rebuild' END);
END;

-- Backfill the already-published projection after the audit triggers exist.
-- Projection accounts are json_quote(original_account); normalize them here
-- because practice_dates stores the original account value.  Preserve every
-- non-conflicting positive legacy sequence, including gaps.  Only legacy
-- duplicates/invalid values receive a new tail number, so a new practice
-- cannot claim a number that an old projection row visibly owned.
CREATE TEMP TABLE practice_date_legacy_backfill AS
SELECT run_id,
  CASE WHEN json_valid(account) AND json_type(account)='text'
    THEN json_extract(account, '$') ELSE account END AS account_value,
  instrument_id, practice_id, practice_date AS source_date,
  CASE WHEN json_valid(model_json)
    THEN COALESCE(CAST(json_extract(model_json, '$.row.sequence') AS INTEGER), 0)
    ELSE 0 END AS legacy_sequence
FROM library_projection_practices;

CREATE TEMP TABLE practice_date_allocated AS
WITH counted AS (
  SELECT l.*,
    COUNT(*) OVER (
      PARTITION BY account_value, instrument_id, source_date, legacy_sequence
    ) AS same_sequence,
    MAX(CASE WHEN legacy_sequence > 0 THEN legacy_sequence ELSE 0 END) OVER (
      PARTITION BY account_value, instrument_id, source_date
    ) AS max_sequence
  FROM practice_date_legacy_backfill AS l
), conflicts AS (
  SELECT c.*,
    ROW_NUMBER() OVER (
      PARTITION BY account_value, instrument_id, source_date
      ORDER BY CASE WHEN legacy_sequence > 0 THEN legacy_sequence ELSE 2147483647 END,
        practice_id
    ) AS allocation
  FROM counted AS c
  WHERE c.legacy_sequence <= 0 OR c.same_sequence > 1
)
SELECT c.run_id, c.account_value, c.instrument_id, c.practice_id, c.source_date,
  CASE WHEN c.legacy_sequence > 0 AND c.same_sequence = 1
    THEN c.legacy_sequence ELSE x.max_sequence + x.allocation END AS stable_sequence
FROM counted AS c
LEFT JOIN conflicts AS x ON x.practice_id=c.practice_id;

INSERT INTO practice_dates
  (practice_id, run_id, account, instrument_id, source_date, stable_sequence)
SELECT practice_id, run_id, account_value, instrument_id, source_date, stable_sequence
FROM practice_date_allocated
WHERE account_value IS NOT NULL;

DROP TABLE practice_date_allocated;
DROP TABLE practice_date_legacy_backfill;
`;
