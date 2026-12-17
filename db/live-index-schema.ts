// v24 already versions executions, monthly imports, revisions and instrument identity.
// Bootstrap also embeds the display name, including the legacy metadata fallback.
export const LIVE_INDEX_SCHEMA = `
CREATE TABLE live_index_control (
  id INTEGER PRIMARY KEY CHECK(id=1),
  names_version INTEGER NOT NULL CHECK(names_version BETWEEN 0 AND 9007199254740991)
) STRICT;
INSERT INTO live_index_control VALUES(1,0);
CREATE TRIGGER live_index_names AFTER UPDATE ON instruments
WHEN (OLD.name IS NOT NEW.name OR OLD.localized_name_json IS NOT NEW.localized_name_json
      OR (OLD.metadata_json -> '$.localizedName') IS NOT (NEW.metadata_json -> '$.localizedName'))
 AND EXISTS(SELECT 1 FROM executions WHERE instrument_id=NEW.id)
BEGIN
 UPDATE live_index_control SET names_version=names_version+1 WHERE id=1;
END;

CREATE TABLE live_index_job (
  id INTEGER PRIMARY KEY CHECK(id=1),
  token TEXT NOT NULL,
  revision TEXT NOT NULL,
  phase TEXT NOT NULL CHECK(phase IN ('queued','calculating','validating','failed','stale')),
  expires INTEGER NOT NULL
) STRICT;
CREATE TABLE live_index_result (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  counts TEXT NOT NULL,
  bridge TEXT NOT NULL,
  body TEXT NOT NULL,
  digest TEXT NOT NULL
) STRICT;

-- Keep original fills out of the directory read, even on a cold SQLite cache.
CREATE TABLE live_index_directory (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision TEXT NOT NULL,
  bridge TEXT NOT NULL,
  body TEXT NOT NULL,
  digest TEXT NOT NULL
) STRICT;
CREATE TABLE live_index_detail (
  instrument_id TEXT PRIMARY KEY,
  revision TEXT NOT NULL,
  body TEXT NOT NULL,
  digest TEXT NOT NULL
) STRICT;

-- The directory seals a whole publication and is always inserted last.
-- Partial edits invalidate that seal without scanning unrelated detail blocks.
${["live_index_detail", "live_index_result"].flatMap(table =>
  ["INSERT", "UPDATE", "DELETE"].map(action => `
CREATE TRIGGER ${table}_invalidate_${action} AFTER ${action} ON ${table}
BEGIN
  DELETE FROM live_index_directory WHERE id=1;
END;`)).join("\n")}
`;
