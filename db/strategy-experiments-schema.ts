export const STRATEGY_EXPERIMENTS_V46 = `
CREATE TABLE strategy_experiments (
 id TEXT PRIMARY KEY,
 revision INTEGER NOT NULL CHECK(revision > 0),
 draft TEXT NOT NULL CHECK(json_valid(draft)),
 receipt TEXT CHECK(receipt IS NULL OR json_valid(receipt)),
 updated_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER strategy_experiment_lock BEFORE UPDATE ON strategy_experiments
WHEN OLD.receipt IS NOT NULL OR NEW.id<>OLD.id OR NEW.revision<>OLD.revision+1
BEGIN SELECT RAISE(ABORT,'Locked experiment or stale revision'); END;
CREATE TRIGGER strategy_experiment_retain BEFORE DELETE ON strategy_experiments
WHEN OLD.receipt IS NOT NULL
BEGIN SELECT RAISE(ABORT,'Locked experiment'); END;
CREATE TRIGGER strategy_experiment_replace BEFORE INSERT ON strategy_experiments
WHEN EXISTS(SELECT 1 FROM strategy_experiments WHERE id=NEW.id)
BEGIN SELECT RAISE(ABORT,'Duplicate experiment'); END;
`;
