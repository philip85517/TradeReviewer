const mark = (select: string) => `
 INSERT INTO library_projection_versions(run_id,account,instrument_id,version,dirty)
 ${select} ON CONFLICT(run_id,account,instrument_id) DO UPDATE SET version=version+1,dirty=1;`;
const execution = (ref: string) =>
  mark(
    `SELECT ${ref}.simulation_run_id,json_quote(${ref}.account),${ref}.instrument_id,1,1 WHERE ${ref}.trade_nature='simulation' AND ${ref}.simulation_run_id IS NOT NULL`,
  );
const instrument = (ref: string) =>
  mark(
    `SELECT DISTINCT simulation_run_id,json_quote(account),instrument_id,1,1 FROM executions WHERE instrument_id=${ref}.id AND trade_nature='simulation' AND simulation_run_id IS NOT NULL`,
  );
const batch = (ref: string) =>
  mark(
    `SELECT DISTINCT simulation_run_id,json_quote(account),instrument_id,1,1 FROM executions WHERE trade_nature='simulation' AND simulation_run_id IS NOT NULL AND simulation_run_id=CASE WHEN json_valid(${ref}.reconciliation_json) THEN json_extract(${ref}.reconciliation_json,'$.simulationRunId') END`,
  );
const trigger = (name: string, when: string, table: string, body: string) =>
  `CREATE TRIGGER library_projection_${name} ${when} ON ${table} BEGIN ${body} END;`;
export const LIBRARY_PROJECTION_SCHEMA = `
CREATE TABLE library_projection_head (id INTEGER PRIMARY KEY CHECK(id=1), instance TEXT NOT NULL, rule_version INTEGER NOT NULL, generation INTEGER NOT NULL, initial_complete INTEGER NOT NULL, published_at TEXT, last_error TEXT);
INSERT INTO library_projection_head VALUES (1,lower(hex(randomblob(16))),1,0,0,NULL,NULL);
CREATE TABLE library_projection_versions (run_id TEXT NOT NULL, account TEXT NOT NULL, instrument_id TEXT NOT NULL, version INTEGER NOT NULL, dirty INTEGER NOT NULL, PRIMARY KEY(run_id,account,instrument_id));
CREATE TABLE library_projection_practices (run_id TEXT NOT NULL, account TEXT NOT NULL, instrument_id TEXT NOT NULL, practice_id TEXT NOT NULL, practice_date TEXT NOT NULL, market TEXT NOT NULL, search TEXT NOT NULL, net_amount TEXT, net_currency TEXT, model_json TEXT NOT NULL, PRIMARY KEY(run_id,account,instrument_id));
-- account stores json_quote(account), preserving NULL separately from empty string.
CREATE UNIQUE INDEX library_projection_practice_id ON library_projection_practices(practice_id);
CREATE INDEX library_projection_bucket ON library_projection_practices(account,instrument_id,practice_date);
CREATE INDEX library_projection_date ON library_projection_practices(practice_date);
CREATE TABLE library_projection_pairs (run_id TEXT NOT NULL, account TEXT NOT NULL, instrument_id TEXT NOT NULL, ordinal INTEGER NOT NULL, pair_json TEXT NOT NULL, PRIMARY KEY(run_id,account,instrument_id,ordinal));
CREATE INDEX library_projection_scope ON executions(simulation_run_id,account,instrument_id,executed_at,id) WHERE trade_nature='simulation';
CREATE INDEX library_projection_batch_run ON import_batches(CASE WHEN json_valid(reconciliation_json) THEN json_extract(reconciliation_json,'$.simulationRunId') END);
${mark("SELECT DISTINCT simulation_run_id,json_quote(account),instrument_id,1,1 FROM executions WHERE trade_nature='simulation' AND simulation_run_id IS NOT NULL")}
UPDATE library_projection_head SET initial_complete=1 WHERE NOT EXISTS (SELECT 1 FROM library_projection_versions WHERE dirty=1);
${trigger("execution_before_insert", "BEFORE INSERT", "executions", mark("SELECT simulation_run_id,json_quote(account),instrument_id,1,1 FROM executions WHERE id=NEW.id AND trade_nature='simulation' AND simulation_run_id IS NOT NULL"))}
${trigger("execution_insert", "AFTER INSERT", "executions", execution("NEW"))}
${trigger("execution_update", "AFTER UPDATE", "executions", execution("OLD") + execution("NEW"))}
${trigger("execution_delete", "AFTER DELETE", "executions", execution("OLD"))}
${trigger("instrument_before_insert", "BEFORE INSERT", "instruments", instrument("NEW"))}
${trigger("instrument_insert", "AFTER INSERT", "instruments", instrument("NEW"))}
${trigger("instrument_update", "AFTER UPDATE", "instruments", instrument("OLD") + instrument("NEW"))}
${trigger("instrument_delete", "BEFORE DELETE", "instruments", instrument("OLD"))}
${trigger("batch_before_insert", "BEFORE INSERT", "import_batches", mark("SELECT DISTINCT e.simulation_run_id,json_quote(e.account),e.instrument_id,1,1 FROM executions e JOIN import_batches b ON b.id=NEW.id WHERE e.trade_nature='simulation' AND e.simulation_run_id IS NOT NULL AND e.simulation_run_id=CASE WHEN json_valid(b.reconciliation_json) THEN json_extract(b.reconciliation_json,'$.simulationRunId') END"))}
${trigger("batch_insert", "AFTER INSERT", "import_batches", batch("NEW"))}
${trigger("batch_update", "AFTER UPDATE", "import_batches", batch("OLD") + batch("NEW"))}
${trigger("batch_delete", "AFTER DELETE", "import_batches", batch("OLD"))}
`;
