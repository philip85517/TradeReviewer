/**
 * Derived lookup rows for library-scoped import history.
 *
 * Each batch has one row with a NULL account_id.  Monthly/revision account
 * ownership is stored as deduplicated rows for the same batch.  Keeping these
 * two row kinds in one table lets the query service drive monthly reads from
 * has_monthly while account reads use the account_id index, without parsing a
 * batch's JSON on every request.
 */
export const IMPORT_BATCH_SCOPE_SCHEMA = `
CREATE TABLE import_batch_scopes (
  -- Only batches own these rows. REPLACE on source_fingerprint may displace
  -- a different id without firing its DELETE trigger. The cascade still runs.
  batch_id TEXT NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  account_id TEXT,
  has_monthly INTEGER NOT NULL DEFAULT 0 CHECK (has_monthly IN (0, 1))
);

CREATE UNIQUE INDEX import_batch_scopes_batch_row
  ON import_batch_scopes(batch_id)
  WHERE account_id IS NULL;
-- Include the NULL flags so cascades can locate all rows by batch_id.
-- The partial index above enforces uniqueness for NULL accounts.
CREATE UNIQUE INDEX import_batch_scopes_account_row
  ON import_batch_scopes(batch_id, account_id);
CREATE INDEX import_batch_scopes_monthly
  ON import_batch_scopes(has_monthly, batch_id)
  WHERE has_monthly = 1;
CREATE INDEX import_batch_scopes_account
  ON import_batch_scopes(account_id, batch_id)
  WHERE account_id IS NOT NULL;
-- Rebuild account rows from the complete monthly document and all revisions
-- sharing its id.  The view is reused by every trigger so insert/update/delete
-- paths cannot drift apart. The batch row is deliberately independent: an
-- empty monthly statement remains discoverable via has_monthly.
CREATE VIEW import_batch_scope_accounts AS
SELECT b.id AS batch_id, json_extract(b.reconciliation_json, '$.monthly.accountId') AS account_id
FROM import_batches b
WHERE json_type(b.reconciliation_json, '$.monthly') = 'object'
  AND typeof(json_extract(b.reconciliation_json, '$.monthly.accountId')) = 'text'
  AND json_extract(b.reconciliation_json, '$.monthly.accountId') <> ''
UNION
SELECT b.id, json_extract(p.value, '$.accountId')
FROM import_batches b, json_each(b.reconciliation_json, '$.monthly.positions') p
WHERE typeof(json_extract(p.value, '$.accountId')) = 'text'
  AND json_extract(p.value, '$.accountId') <> ''
UNION
SELECT b.id, json_extract(e.value, '$.accountId')
FROM import_batches b, json_each(b.reconciliation_json, '$.monthly.events') e
WHERE typeof(json_extract(e.value, '$.accountId')) = 'text'
  AND json_extract(e.value, '$.accountId') <> ''
UNION
SELECT b.id, json_extract(z.value, '$.accountId')
FROM import_batches b, json_each(b.reconciliation_json, '$.monthly.zeroStockEvidence') z
WHERE typeof(json_extract(z.value, '$.accountId')) = 'text'
  AND json_extract(z.value, '$.accountId') <> ''
UNION
SELECT b.id, json_extract(r.request_json, '$.accountId')
FROM import_batches b
JOIN trade_revisions r ON r.id = b.id
WHERE typeof(json_extract(r.request_json, '$.accountId')) = 'text'
  AND json_extract(r.request_json, '$.accountId') <> '';

-- Rebuild the batch flags first.  Account rows are filled from the shared view.
INSERT INTO import_batch_scopes(batch_id, account_id, has_monthly)
SELECT id,
       NULL,
       CASE WHEN json_type(reconciliation_json, '$.monthly') = 'object' THEN 1 ELSE 0 END
FROM import_batches;
INSERT OR IGNORE INTO import_batch_scopes(batch_id, account_id)
SELECT batch_id, account_id FROM import_batch_scope_accounts;

CREATE TRIGGER import_batch_scopes_batches_insert
AFTER INSERT ON import_batches
BEGIN
  -- INSERT OR REPLACE may remove the old source row without invoking the
  -- source DELETE trigger when recursive triggers are disabled. Always clear
  -- the derived rows explicitly before rebuilding the replacement.
  DELETE FROM import_batch_scopes WHERE batch_id = NEW.id;
  INSERT INTO import_batch_scopes(batch_id, account_id, has_monthly)
  VALUES (NEW.id, NULL,
    CASE WHEN json_type(NEW.reconciliation_json, '$.monthly') = 'object' THEN 1 ELSE 0 END);
  INSERT OR IGNORE INTO import_batch_scopes(batch_id, account_id)
  SELECT batch_id, account_id FROM import_batch_scope_accounts WHERE batch_id = NEW.id;
END;

CREATE TRIGGER import_batch_scopes_batches_update
AFTER UPDATE OF id, reconciliation_json, source_fingerprint ON import_batches
BEGIN
  DELETE FROM import_batch_scopes WHERE batch_id IN (OLD.id, NEW.id);
  INSERT INTO import_batch_scopes(batch_id, account_id, has_monthly)
  VALUES (NEW.id, NULL,
    CASE WHEN json_type(NEW.reconciliation_json, '$.monthly') = 'object' THEN 1 ELSE 0 END);
  INSERT OR IGNORE INTO import_batch_scopes(batch_id, account_id)
  SELECT batch_id, account_id FROM import_batch_scope_accounts WHERE batch_id = NEW.id;
END;

CREATE TRIGGER import_batch_scopes_batches_delete
AFTER DELETE ON import_batches
BEGIN
  DELETE FROM import_batch_scopes WHERE batch_id = OLD.id;
END;

CREATE TRIGGER import_batch_scopes_revisions_insert
AFTER INSERT ON trade_revisions
BEGIN
  DELETE FROM import_batch_scopes WHERE batch_id = NEW.id AND account_id IS NOT NULL;
  INSERT OR IGNORE INTO import_batch_scopes(batch_id, account_id)
  SELECT batch_id, account_id FROM import_batch_scope_accounts WHERE batch_id = NEW.id;
END;

CREATE TRIGGER import_batch_scopes_revisions_update
AFTER UPDATE OF id, request_json ON trade_revisions
BEGIN
  DELETE FROM import_batch_scopes WHERE batch_id IN (OLD.id, NEW.id) AND account_id IS NOT NULL;
  INSERT OR IGNORE INTO import_batch_scopes(batch_id, account_id)
  SELECT batch_id, account_id FROM import_batch_scope_accounts
  WHERE batch_id IN (OLD.id, NEW.id);
END;

CREATE TRIGGER import_batch_scopes_revisions_delete
AFTER DELETE ON trade_revisions
BEGIN
  DELETE FROM import_batch_scopes WHERE batch_id = OLD.id AND account_id IS NOT NULL;
  INSERT OR IGNORE INTO import_batch_scopes(batch_id, account_id)
  SELECT batch_id, account_id FROM import_batch_scope_accounts WHERE batch_id = OLD.id;
END;
`;
