export const STRATEGY_REPLAY_V47 = `
CREATE TABLE strategy_replay_views (
  experiment TEXT PRIMARY KEY REFERENCES strategy_experiments(id),
  version INTEGER NOT NULL,
  selected INTEGER NOT NULL,
  cursors TEXT NOT NULL CHECK(json_valid(cursors)),
  pending TEXT CHECK(pending IS NULL OR json_valid(pending))
) STRICT;
CREATE TABLE strategy_replay_requests (
  experiment TEXT NOT NULL REFERENCES strategy_experiments(id),
  request_key TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY(experiment,request_key)
) STRICT;
CREATE TABLE strategy_replay_seen (
  experiment TEXT NOT NULL REFERENCES strategy_experiments(id),
  request_key TEXT NOT NULL,
  date TEXT NOT NULL,
  source TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  origin TEXT REFERENCES strategy_experiments(id),
  PRIMARY KEY(experiment,request_key)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER strategy_seen_no_replace BEFORE INSERT ON strategy_replay_seen
WHEN EXISTS(SELECT 1 FROM strategy_replay_seen WHERE experiment=NEW.experiment AND request_key=NEW.request_key)
BEGIN SELECT RAISE(ABORT,'Immutable replay exposure'); END;
CREATE TRIGGER strategy_seen_no_update BEFORE UPDATE ON strategy_replay_seen
BEGIN SELECT RAISE(ABORT,'Immutable replay exposure'); END;
CREATE TRIGGER strategy_seen_no_delete BEFORE DELETE ON strategy_replay_seen
BEGIN SELECT RAISE(ABORT,'Immutable replay exposure'); END;
`;
