export const STRATEGY_CATALOG_V45 = `
CREATE TABLE strategy_catalog_state (
 id INTEGER PRIMARY KEY CHECK(id=1),
 revision INTEGER NOT NULL CHECK(revision>=0),
 preferences TEXT NOT NULL CHECK(json_valid(preferences))
) STRICT;
INSERT INTO strategy_catalog_state VALUES (1,0,'{}');

CREATE TABLE strategy_catalog_methods (
 id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 request_key TEXT NOT NULL UNIQUE,
 request_json TEXT NOT NULL CHECK(json_valid(request_json)),
 PRIMARY KEY(id,version)
) STRICT;
CREATE TRIGGER strategy_catalog_insert BEFORE INSERT ON strategy_catalog_methods
WHEN EXISTS(SELECT 1 FROM strategy_catalog_methods WHERE (id=NEW.id AND version=NEW.version) OR request_key=NEW.request_key)
BEGIN SELECT RAISE(ABORT,'Immutable strategy version'); END;
CREATE TRIGGER strategy_catalog_update BEFORE UPDATE ON strategy_catalog_methods
BEGIN SELECT RAISE(ABORT,'Immutable strategy version'); END;
CREATE TRIGGER strategy_catalog_delete BEFORE DELETE ON strategy_catalog_methods
BEGIN SELECT RAISE(ABORT,'Immutable strategy version'); END;
`;
