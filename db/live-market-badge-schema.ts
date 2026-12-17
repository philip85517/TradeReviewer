// Keep the original progress and retry details authoritative. A raw SQL
// replacement may not fire DELETE, even when it reuses an id.
export const LIVE_MARKET_BADGE_SCHEMA = `
CREATE TABLE live_market_badge (
  id TEXT PRIMARY KEY,
  stamp TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  body TEXT,
  digest TEXT
) STRICT;
INSERT INTO live_market_badge(id) SELECT id FROM market_data_jobs WHERE id IS NOT NULL;

CREATE TRIGGER market_badge_insert AFTER INSERT ON market_data_jobs WHEN NEW.id IS NOT NULL
BEGIN
  DELETE FROM live_market_badge WHERE id=NEW.id;
  INSERT INTO live_market_badge(id) VALUES(NEW.id);
END;
CREATE TRIGGER market_badge_update AFTER UPDATE OF id, progress_json ON market_data_jobs
WHEN OLD.id IS NOT NEW.id OR OLD.progress_json IS NOT NEW.progress_json
BEGIN
  DELETE FROM live_market_badge WHERE id=OLD.id OR id=NEW.id;
  INSERT INTO live_market_badge(id) SELECT NEW.id WHERE NEW.id IS NOT NULL;
END;
CREATE TRIGGER market_badge_delete AFTER DELETE ON market_data_jobs
BEGIN
  DELETE FROM live_market_badge WHERE id=OLD.id;
END;
`;
