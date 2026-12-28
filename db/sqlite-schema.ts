import { STRATEGY_REPLAY_V47 } from "./strategy-replay-schema";
import { STRATEGY_EXPERIMENTS_V46 } from "./strategy-experiments-schema";
import { STRATEGY_CATALOG_V45 } from "./strategy-catalog-schema";
import { STRATEGY_RESEARCH_V43, STRATEGY_RESEARCH_V44 } from "./strategy-research-schema";
import { PRACTICE_DATE_V42 } from "./practice-date-schema";
import { LIVE_INDEX_HOLDING_QUOTE_SCHEMA, LIVE_INDEX_HOLDING_QUOTE_GUARDED_TRIGGERS } from "./live-index-holding-quote-schema";
import { LIVE_MARKET_BADGE_SCHEMA } from "./live-market-badge-schema";
import { LIVE_INDEX_SCHEMA } from "./live-index-schema";
import { RECALL_EVIDENCE_SCHEMA } from "../app/lib/recall/evidence-schema";
import { LIBRARY_PROJECTION_SCHEMA } from "./library-projection-schema";
import { LEGACY_LIBRARY_SCOPE_INDEX_SCHEMA, LIBRARY_SCOPE_INDEX_SCHEMA } from "./library-scope-schema";
import { HOME_BUSINESS_PAIRING_SCHEMA } from "./home-business-pairing-schema";
import { HOME_METRIC_OBJECT_SCHEMA, HOME_SCHEMA, HOME_REFRESH_SCHEMA, HOME_SOURCE_TRIGGERS, HOME_QUOTE_TRIGGER_FIX, HOME_SOURCE_JOBS_SCHEMA, HOME_SOURCE_CHANGE_V2, HOME_DAILY_CANDLE_TRIGGER_GUARD_V37 } from "./home-schema";
import { HOME_FULL_SCHEMA } from "./home-full-schema";
import { createHash } from "node:crypto";

import { TRADINGVIEW_ACCOUNT_MIGRATION_SCHEMA } from "./tradingview-account-migration-schema";
import { PRACTICE_CAPITAL_SCHEMA } from "./practice-capital-schema";
import { IMPORT_BATCH_SCOPE_SCHEMA } from "./import-batch-scope-schema";
import { LIBRARY_PROJECTION_VALUATION_V40 } from "./library-projection-valuation-schema";
import { STRATEGY_SCHEMA_V41 } from "./strategy-schema";

export interface SqliteMigration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
  readonly checksum: string;
}

const unifiedSchemaSql = `
create table if not exists data_migrations (
  source_fingerprint text primary key,
  source_client_id text not null,
  version integer not null,
  status text not null,
  counts_json text not null check (json_valid(counts_json)),
  validation_digest text,
  created_at text not null default current_timestamp,
  completed_at text
);

create table if not exists instruments (
  id text primary key,
  symbol text not null,
  name text not null,
  market text not null,
  currency text not null,
  metadata_json text check (metadata_json is null or json_valid(metadata_json)),
  created_at text not null default current_timestamp,
  updated_at text not null default current_timestamp
);

create table if not exists import_batches (
  id text primary key,
  source_fingerprint text unique,
  source_name text,
  source_type text,
  imported_at text not null,
  record_count integer not null default 0,
  reconciliation_json text check (reconciliation_json is null or json_valid(reconciliation_json)),
  evidence_json text check (evidence_json is null or json_valid(evidence_json)),
  created_at text not null default current_timestamp
);

create table if not exists executions (
  id text primary key,
  import_batch_id text references import_batches(id) on delete set null,
  instrument_id text not null references instruments(id) on delete restrict,
  account text,
  side text not null,
  executed_at text not null,
  quantity text not null,
  price text not null,
  fee text,
  currency text,
  evidence_json text check (evidence_json is null or json_valid(evidence_json)),
  created_at text not null default current_timestamp,
  updated_at text not null default current_timestamp
);

create index if not exists executions_instrument_executed_at on executions(instrument_id, executed_at);

create table if not exists reviews (
  episode_id text primary key,
  instrument_id text references instruments(id) on delete set null,
  cursor_json text check (cursor_json is null or json_valid(cursor_json)),
  plan_json text check (plan_json is null or json_valid(plan_json)),
  review_json text check (review_json is null or json_valid(review_json)),
  drawings_json text check (drawings_json is null or json_valid(drawings_json)),
  revisions_json text check (revisions_json is null or json_valid(revisions_json)),
  confirmed_tags_json text check (confirmed_tags_json is null or json_valid(confirmed_tags_json)),
  created_at text not null default current_timestamp,
  updated_at text not null
);

create table if not exists daily_candles (
  instrument_id text not null references instruments(id) on delete cascade,
  date text not null,
  adjustment_mode text not null default 'raw',
  open text not null,
  high text not null,
  low text not null,
  close text not null,
  volume text,
  primary key (instrument_id, date, adjustment_mode)
);

create table if not exists market_candles (
  instrument_id text not null references instruments(id) on delete cascade,
  interval text not null,
  timestamp text not null,
  adjustment_mode text not null default 'raw',
  open text not null,
  high text not null,
  low text not null,
  close text not null,
  volume text,
  primary key (instrument_id, interval, timestamp, adjustment_mode)
);

create table if not exists coverage (
  instrument_id text not null references instruments(id) on delete cascade,
  adjustment_mode text not null default 'raw',
  start_date text,
  end_date text,
  updated_at text not null default current_timestamp,
  primary key (instrument_id, adjustment_mode)
);

create table if not exists interval_coverage (
  instrument_id text not null references instruments(id) on delete cascade,
  interval text not null,
  adjustment_mode text not null default 'raw',
  start_timestamp text,
  end_timestamp text,
  updated_at text not null default current_timestamp,
  primary key (instrument_id, interval, adjustment_mode)
);

create table if not exists provider_symbols (
  instrument_id text not null references instruments(id) on delete cascade,
  provider text not null,
  provider_symbol text not null,
  metadata_json text check (metadata_json is null or json_valid(metadata_json)),
  updated_at text not null default current_timestamp,
  primary key (instrument_id, provider),
  unique (provider, provider_symbol)
);

create table if not exists tag_suggestions (
  id text primary key,
  episode_id text references reviews(episode_id) on delete cascade,
  instrument_id text references instruments(id) on delete set null,
  tag text not null,
  status text not null,
  evidence_json text check (evidence_json is null or json_valid(evidence_json)),
  created_at text not null default current_timestamp,
  updated_at text not null default current_timestamp
);

create table if not exists market_data_jobs (
  id text primary key,
  instrument_id text references instruments(id) on delete cascade,
  provider text not null,
  interval text,
  status text not null,
  progress_json text check (progress_json is null or json_valid(progress_json)),
  error_json text check (error_json is null or json_valid(error_json)),
  created_at text not null default current_timestamp,
  updated_at text not null default current_timestamp
);

create table if not exists app_settings (
  key text primary key,
  value_json text not null check (json_valid(value_json)),
  updated_at text not null default current_timestamp
);
`;

const repositoryCompletenessSql = `
alter table daily_candles add column provider text;
alter table daily_candles add column provider_symbol text;
alter table daily_candles add column currency text;
alter table daily_candles add column fetched_at text;

alter table market_candles add column provider text;
alter table market_candles add column provider_symbol text;
alter table market_candles add column currency text;
alter table market_candles add column fetched_at text;
alter table market_candles add column knowledge_at text;

alter table interval_coverage add column details_json text check (details_json is null or json_valid(details_json));
`;

const apiCompletenessSql = `
alter table coverage add column details_json text check (details_json is null or json_valid(details_json));
`;

const simulationScopeSql = `
alter table import_batches add column trade_nature text;
alter table import_batches add column simulation_run_id text;
alter table executions add column trade_nature text;
alter table executions add column simulation_run_id text;
`;

const localizedInstrumentNameSql = `
alter table instruments add column localized_name_json text check (localized_name_json is null or json_valid(localized_name_json));
`;

const recallWorkspaceSql = `
create table if not exists recall_documents (
  episode_id text primary key,
  draft_json text not null check (json_valid(draft_json)),
  finalized_json text check (finalized_json is null or json_valid(finalized_json)),
  revision integer not null default 0 check (revision >= 0),
  updated_at text not null
);
`;

const recallPlanSql = `
create table recall_plan_versions (
 episode_id text not null, version_kind text not null check(version_kind in ('draft','formal')), document_revision integer not null check(document_revision>=0),
 entity_id text not null, state text not null check(state in ('draft','retained')), plan_id text not null, decision_id text not null, parent_version_id text,
 kind text not null check(kind in ('initial','adjustment','correction')), direction text check(direction in ('long','short')), currency text,
 price_basis text check(price_basis in ('raw','adjusted')), entry text, initial_stop text, size_input_mode text not null check(size_input_mode in ('quantity','amount','ratio')),
 size_input_value text, resolved_quantity text, quantity_unit text not null check(quantity_unit in ('share','unit')),
 capital_amount text, capital_currency text, capital_as_of text, capital_source text, capital_snapshot_ref text,
 recorded_phase text not null check(recorded_phase in ('pre-entry','holding','post-review')), source text not null check(source='retrospective'), recorded_at text not null,
 knowledge_cursor text not null, execution_cursor text not null, has_seen_future integer not null check(has_seen_future in (0,1)), retained_at text,
 primary key(episode_id,version_kind,entity_id)
);
create table recall_plan_targets (
 episode_id text not null, version_kind text not null, document_revision integer not null, plan_entity_id text not null, entity_id text not null, ordinal integer not null,
 price text, quantity text, ratio text, primary key(episode_id,version_kind,plan_entity_id,entity_id),
 foreign key(episode_id,version_kind,plan_entity_id) references recall_plan_versions(episode_id,version_kind,entity_id) on delete cascade
);
create table recall_risk_baselines (
 episode_id text not null, version_kind text not null, document_revision integer not null, entity_id text not null, scope text not null check(scope in ('decision','episode')),
 decision_id text, plan_version_id text not null, amount text not null, currency text not null, method text not null check(method in ('planned-price-risk','fixed-budget')),
 method_version text not null check(method_version='risk-v1'), frozen_at text not null, corrects_baseline_id text,
 primary key(episode_id,version_kind,entity_id),foreign key(episode_id,version_kind,plan_version_id) references recall_plan_versions(episode_id,version_kind,entity_id) on delete cascade,
 check(scope!='decision' or decision_id is not null)
);
create table recall_retained_bundles (
 episode_id text not null, version_kind text not null check(version_kind in ('draft','formal')), document_revision integer not null, entity_id text not null,
 snapshot_id text not null, capture_revision integer not null, retained_at text not null, evidence_digest text not null,
 evidence_json text not null check(json_valid(evidence_json)), decisions_json text not null check(json_valid(decisions_json)), primary key(episode_id,version_kind,entity_id)
);
create table recall_bundle_plans (
 episode_id text not null, version_kind text not null, document_revision integer not null, bundle_id text not null, plan_version_id text not null,
 primary key(episode_id,version_kind,bundle_id,plan_version_id),
 foreign key(episode_id,version_kind,bundle_id) references recall_retained_bundles(episode_id,version_kind,entity_id) on delete cascade,
 foreign key(episode_id,version_kind,plan_version_id) references recall_plan_versions(episode_id,version_kind,entity_id) on delete cascade
);
create table recall_bundle_baselines (
 episode_id text not null, version_kind text not null, document_revision integer not null, bundle_id text not null, baseline_id text not null,
 primary key(episode_id,version_kind,bundle_id,baseline_id),
 foreign key(episode_id,version_kind,bundle_id) references recall_retained_bundles(episode_id,version_kind,entity_id) on delete cascade,
 foreign key(episode_id,version_kind,baseline_id) references recall_risk_baselines(episode_id,version_kind,entity_id) on delete cascade
);
`;

const recallPlanCaptureContextSql = `
create table recall_plan_associations (
 episode_id text not null, version_kind text not null check(version_kind in ('draft','formal')), document_revision integer not null,
 plan_id text not null, decision_id text, status text not null check(status in ('linked','needs-confirmation')),
 primary key(episode_id,version_kind,plan_id), check((status='linked' and decision_id is not null) or (status='needs-confirmation' and decision_id is null))
);
alter table recall_retained_bundles add column capture_phase text check(capture_phase in ('pre-entry','holding','post-review'));
alter table recall_retained_bundles add column capture_cursor text;
alter table recall_retained_bundles add column capture_execution_cursor text;
alter table recall_retained_bundles add column capture_timeframe text;
alter table recall_retained_bundles add column capture_viewport_json text check(capture_viewport_json is null or json_valid(capture_viewport_json));
alter table recall_retained_bundles add column capture_has_seen_future integer check(capture_has_seen_future in (0,1));
`;

const recallRevisionsSizingEvaluationsSql = `
alter table recall_plan_versions add column revision_reason text;
alter table recall_plan_versions add column quantity_step text;
alter table recall_plan_versions add column step_source text;
alter table recall_plan_versions add column rounding text;
alter table recall_plan_versions add column derived_unrounded_quantity text;
alter table recall_plan_versions add column rounding_delta text;
alter table recall_plan_versions add column budget_amount text;
alter table recall_plan_versions add column budget_currency text;
alter table recall_plan_versions add column budget_scope text;
alter table recall_plan_versions add column budget_source_description text;
alter table recall_plan_versions add column budget_evidence_reference text;
alter table recall_plan_versions add column budget_provenance text;
alter table recall_plan_versions add column budget_knowledge_cursor text;
alter table recall_plan_versions add column budget_execution_cursor text;

create table recall_exit_evaluations (
 episode_id text not null, version_kind text not null check(version_kind in ('draft','formal')), document_revision integer not null,
 entity_id text not null, state text not null check(state in ('draft','retained')), evaluation_id text not null, captured_decision_id text not null,
 early_exit text check(early_exit in ('yes','no','uncertain')), adherence text check(adherence in ('as-planned','deviated','no-plan')),
 reason text check(reason in ('planned-partial','structure-invalid','risk-reduction','emotion','capital-need','other')), reason_detail text,
 compared_plan_version_id text, compared_target_id text, dictionary_version text not null check(dictionary_version='manual-v1'),
 source text not null check(source='manual-retrospective'), recorded_by text not null check(recorded_by='user'),
 recorded_phase text not null check(recorded_phase='post-review'), recorded_at text not null, knowledge_cursor text not null,
 execution_cursor text not null, has_seen_future integer not null check(has_seen_future in (0,1)), retained_at text,
 primary key(episode_id,version_kind,entity_id), check(reason!='other' or (reason_detail is not null and length(trim(reason_detail))>0)),
 check(compared_target_id is null or compared_plan_version_id is not null)
);
create table recall_evaluation_associations (
 episode_id text not null, version_kind text not null check(version_kind in ('draft','formal')), document_revision integer not null,
 evaluation_id text not null, decision_id text, status text not null check(status in ('linked','needs-confirmation')),
 primary key(episode_id,version_kind,evaluation_id),check((status='linked' and decision_id is not null) or (status='needs-confirmation' and decision_id is null))
);
create table recall_evaluation_tags (
 episode_id text not null, version_kind text not null, document_revision integer not null, evaluation_entity_id text not null,
 tag_id text not null check(tag_id in ('position','entry','exit','analysis')), dictionary_version text not null check(dictionary_version='manual-v1'),
 primary key(episode_id,version_kind,evaluation_entity_id,tag_id),
 foreign key(episode_id,version_kind,evaluation_entity_id) references recall_exit_evaluations(episode_id,version_kind,entity_id) on delete cascade
);
create table recall_evaluation_evidence (
 episode_id text not null, version_kind text not null, document_revision integer not null, evaluation_entity_id text not null, ordinal integer not null,
 kind text not null check(kind in ('text','snapshot')), drawing_id text, text_revision integer, owner_id text, snapshot_id text,
 primary key(episode_id,version_kind,evaluation_entity_id,ordinal),
 foreign key(episode_id,version_kind,evaluation_entity_id) references recall_exit_evaluations(episode_id,version_kind,entity_id) on delete cascade,
 check((kind='text' and drawing_id is not null and text_revision>0 and owner_id is not null and snapshot_id is null) or (kind='snapshot' and snapshot_id is not null and drawing_id is null and text_revision is null and owner_id is null))
);
create table recall_evaluation_executions (
 episode_id text not null, version_kind text not null, document_revision integer not null, evaluation_entity_id text not null, execution_id text not null,
 primary key(episode_id,version_kind,evaluation_entity_id,execution_id),
 foreign key(episode_id,version_kind,evaluation_entity_id) references recall_exit_evaluations(episode_id,version_kind,entity_id) on delete cascade
);
create table recall_bundle_evaluations (
 episode_id text not null, version_kind text not null, document_revision integer not null, bundle_id text not null, evaluation_revision_id text not null,
 primary key(episode_id,version_kind,bundle_id,evaluation_revision_id),
 foreign key(episode_id,version_kind,evaluation_revision_id) references recall_exit_evaluations(episode_id,version_kind,entity_id) on delete cascade
);
`;

const recallEvaluationSelectionSql = `
create table recall_evaluation_selections (
 episode_id text not null, version_kind text not null check(version_kind in ('draft','formal')), document_revision integer not null,
 decision_id text not null, evaluation_id text not null,
 primary key(episode_id,version_kind,decision_id),
 foreign key(episode_id,version_kind,evaluation_id) references recall_evaluation_associations(episode_id,version_kind,evaluation_id) on delete cascade
);
`;

const recallActualMetricsSql = `
create table recall_actual_metric_sources (
 episode_id text not null, version_kind text not null check(version_kind in ('draft','formal')), document_revision integer not null,
 bundle_id text not null, status text not null check(status in ('available','legacy-absent')), missing_reason text,
 method_version text check(method_version='actual-v1'), capture_revision integer not null, evidence_digest text not null, computed_at text, source_bundle_id text,
 risk_baseline_id text, risk_plan_version_id text, risk_amount text, risk_currency text, risk_scope text check(risk_scope in ('decision','episode')), risk_method text check(risk_method in ('planned-price-risk','fixed-budget')),
 primary key(episode_id,version_kind,bundle_id),
 foreign key(episode_id,version_kind,bundle_id) references recall_retained_bundles(episode_id,version_kind,entity_id) on delete cascade,
 check((status='available' and method_version is not null and computed_at is not null and missing_reason is null) or (status='legacy-absent' and method_version is null and missing_reason is not null))
);
create table recall_actual_metrics (
 episode_id text not null, version_kind text not null, document_revision integer not null, bundle_id text not null,
 scope text not null check(scope in ('bundle','exit')), scope_id text not null, metric_key text not null,
 value text, reason text, currency text, unit text not null, method_version text not null check(method_version='actual-v1'),
 primary key(episode_id,version_kind,bundle_id,scope,scope_id,metric_key),
 foreign key(episode_id,version_kind,bundle_id) references recall_actual_metric_sources(episode_id,version_kind,bundle_id) on delete cascade,
 check((value is null and reason is not null) or (value is not null and reason is null)),
 check((scope='bundle' and scope_id='') or (scope='exit' and length(scope_id)>0))
);
create table recall_actual_metric_refs (
 episode_id text not null, version_kind text not null, document_revision integer not null, bundle_id text not null,
 ref_kind text not null check(ref_kind in ('execution','plan','risk')), ref_id text not null,
 primary key(episode_id,version_kind,bundle_id,ref_kind,ref_id),
 foreign key(episode_id,version_kind,bundle_id) references recall_actual_metric_sources(episode_id,version_kind,bundle_id) on delete cascade
);
create table recall_actual_metric_exits (
 episode_id text not null, version_kind text not null, document_revision integer not null, bundle_id text not null,
 execution_id text not null, decision_id text, quantity text not null,
 primary key(episode_id,version_kind,bundle_id,execution_id),
 foreign key(episode_id,version_kind,bundle_id) references recall_actual_metric_sources(episode_id,version_kind,bundle_id) on delete cascade
);
`;

const recallManualEvaluationsSql = `
create table recall_manual_evaluations (
 episode_id text not null, version_kind text not null check(version_kind in ('draft','formal')), document_revision integer not null,
 entity_id text not null, state text not null check(state in ('draft','retained')), evaluation_id text not null,
 target_scope text not null check(target_scope='episode'), target_decision_id text check(target_decision_id is null),
 dictionary_version text not null check(dictionary_version='manual-v1'), source text not null check(source='manual-retrospective'),
 recorded_by text not null check(recorded_by='user'), recorded_phase text not null check(recorded_phase='post-review'), recorded_at text not null,
 knowledge_cursor text not null, execution_cursor text not null, has_seen_future integer not null check(has_seen_future in (0,1)), retained_at text,
 primary key(episode_id,version_kind,entity_id)
);
create table recall_manual_evaluation_tags (
 episode_id text not null, version_kind text not null, document_revision integer not null, evaluation_entity_id text not null,
 tag_id text not null check(tag_id in ('position','entry','analysis')), dictionary_version text not null check(dictionary_version='manual-v1'),
 primary key(episode_id,version_kind,evaluation_entity_id,tag_id),
 foreign key(episode_id,version_kind,evaluation_entity_id) references recall_manual_evaluations(episode_id,version_kind,entity_id) on delete cascade
);
create table recall_manual_evaluation_evidence (
 episode_id text not null, version_kind text not null, document_revision integer not null, evaluation_entity_id text not null, ordinal integer not null,
 kind text not null check(kind in ('text','snapshot')), drawing_id text, text_revision integer, owner_id text, snapshot_id text,
 primary key(episode_id,version_kind,evaluation_entity_id,ordinal),
 foreign key(episode_id,version_kind,evaluation_entity_id) references recall_manual_evaluations(episode_id,version_kind,entity_id) on delete cascade,
 check((kind='text' and drawing_id is not null and text_revision>0 and owner_id is not null and snapshot_id is null) or (kind='snapshot' and snapshot_id is not null and drawing_id is null and text_revision is null and owner_id is null))
);
create table recall_manual_evaluation_executions (
 episode_id text not null, version_kind text not null, document_revision integer not null, evaluation_entity_id text not null, execution_id text not null,
 primary key(episode_id,version_kind,evaluation_entity_id,execution_id),
 foreign key(episode_id,version_kind,evaluation_entity_id) references recall_manual_evaluations(episode_id,version_kind,entity_id) on delete cascade
);
create table recall_manual_evaluation_associations (
 episode_id text not null, version_kind text not null, document_revision integer not null, evaluation_id text not null,
 decision_id text check(decision_id is null), status text not null check(status in ('linked','needs-confirmation')),
 primary key(episode_id,version_kind,evaluation_id)
);
create table recall_manual_evaluation_association_executions (
 episode_id text not null, version_kind text not null, document_revision integer not null, evaluation_id text not null, execution_id text not null,
 primary key(episode_id,version_kind,evaluation_id,execution_id),
 foreign key(episode_id,version_kind,evaluation_id) references recall_manual_evaluation_associations(episode_id,version_kind,evaluation_id) on delete cascade
);
create table recall_bundle_manual_evaluations (
 episode_id text not null, version_kind text not null, document_revision integer not null, bundle_id text not null, manual_evaluation_revision_id text not null,
 primary key(episode_id,version_kind,bundle_id,manual_evaluation_revision_id)
);
`;

function migration(version: number, name: string, sql: string): SqliteMigration {
  return {
    version,
    name,
    sql,
    checksum: createHash("sha256").update(sql).digest("hex"),
  };
}

export const SQLITE_MIGRATIONS: readonly SqliteMigration[] = [
  migration(1, "unified-storage-schema", unifiedSchemaSql),
  migration(2, "preserve-repository-provenance", repositoryCompletenessSql),
  migration(3, "preserve-api-coverage-details", apiCompletenessSql),
  migration(4, "audited-trade-revisions", `
    create table trade_revisions (
      id text primary key,
      instrument_id text not null references instruments(id),
      account_id text not null,
      request_json text not null check(json_valid(request_json)),
      revision_json text not null check(json_valid(revision_json)),
      recorded_at text not null
    );
    create index trade_revisions_instrument on trade_revisions(instrument_id, recorded_at);
  `),
  migration(5, "persist-trade-nature-and-simulation-scope", simulationScopeSql),
  migration(6, "persist-localized-instrument-names", localizedInstrumentNameSql),
  migration(7, "persist-recall-workspace-drafts-and-finalized-versions", recallWorkspaceSql),
  migration(8, "project-recall-plans-and-retained-evidence", recallPlanSql),
  migration(9, "project-current-plan-associations-and-capture-context", recallPlanCaptureContextSql),
  migration(10, "project-plan-revisions-sizing-and-exit-evaluations", recallRevisionsSizingEvaluationsSql),
  migration(11, "project-explicit-current-evaluation-selection", recallEvaluationSelectionSql),
  migration(12, "project-frozen-recall-actual-metrics", recallActualMetricsSql),
  migration(13, "project-frozen-recall-manual-evaluations", recallManualEvaluationsSql),
  migration(14, "tradingview-account-migration", TRADINGVIEW_ACCOUNT_MIGRATION_SCHEMA),
  migration(15, "durable-home-read-model", HOME_SCHEMA + HOME_REFRESH_SCHEMA + HOME_SOURCE_TRIGGERS),
  migration(16, "invalidate-removed-home-quotes", HOME_QUOTE_TRIGGER_FIX),
  migration(17, "home-source-completion-and-fx-direction", HOME_SOURCE_JOBS_SCHEMA),
  migration(18, "home-object-confirmed-subtotals", HOME_METRIC_OBJECT_SCHEMA),
  migration(19, "cover-home-native-closing-prices", `
    CREATE INDEX daily_candles_home_raw
    ON daily_candles(instrument_id,date,close,currency,provider)
    WHERE adjustment_mode='raw';
  `),
  migration(20, "capture-home-source-facts-and-corrections", HOME_SOURCE_CHANGE_V2),
  migration(21, "persist-home-business-pairing-confirmations", HOME_BUSINESS_PAIRING_SCHEMA),
  // Keep v22's SQL/checksum stable; v30 replaces only this derived index.
  migration(22, "cover-library-account-directory", LEGACY_LIBRARY_SCOPE_INDEX_SCHEMA),
  migration(23, "durable-library-practice-projection", LIBRARY_PROJECTION_SCHEMA),
  migration(24, "durable-recall-evidence-summary", RECALL_EVIDENCE_SCHEMA),
  migration(25, "manual-live-trade-index", LIVE_INDEX_SCHEMA),
  migration(26, "live-market-badge", LIVE_MARKET_BADGE_SCHEMA),
  migration(27, "live-index-holding-quote", LIVE_INDEX_HOLDING_QUOTE_SCHEMA),
  migration(28, "invalidate-date-only-transaction-balances", `
    -- Revisions already write the effective rows to executions and import_batches.
    -- A balance for a date-only fill can be carried by another fill or its monthly report.
    WITH positions(p) AS (
      SELECT j.value FROM executions e, json_each(e.evidence_json,'$.source.statementPositions') j
      WHERE j.type='object'
      UNION ALL
      SELECT evidence_json -> '$.source.openingPosition' FROM executions
      WHERE json_type(evidence_json,'$.source.openingPosition')='object'
      UNION ALL
      SELECT j.value FROM import_batches b, json_each(b.reconciliation_json,'$.monthly.positions') j
      WHERE j.type='object'
    )
    UPDATE recall_evidence_head SET facts_version=facts_version+1
    WHERE id=1 AND EXISTS (
      SELECT 1 FROM positions
      WHERE p ->> 'phase'='closing'
        AND (p ->> 'accountId', p ->> 'date', upper(p ->> 'market'),
             CASE WHEN upper(p ->> 'market')='HK' THEN ltrim(trim(p ->> 'symbol'),'0')
                  ELSE upper(trim(p ->> 'symbol')) END) IN (
          SELECT coalesce(e.account,''), e.executed_at, upper(i.market),
                 CASE WHEN upper(i.market)='HK' THEN ltrim(trim(i.symbol),'0')
                      ELSE upper(trim(i.symbol)) END
          FROM executions e JOIN instruments i ON i.id=e.instrument_id
          WHERE length(e.executed_at)=10
        )
        AND EXISTS (
          SELECT 1 FROM json_each(p,'$.source') f
          WHERE f.type='object' AND f.value ->> 'role'='transaction-position'
        )
    );
  `),
  migration(29, "invalidate-library-practice-pairing-compatibility", `
    -- Pairing now prefers source.sourceTradeId and rejects malformed legacy IDs.
    -- Only invalidate existing projection buckets; raw executions stay untouched.
    UPDATE library_projection_versions AS p
    SET version=version+1, dirty=1
    WHERE EXISTS (
      SELECT 1 FROM executions e
      WHERE e.trade_nature='simulation'
        AND e.simulation_run_id=p.run_id
        AND json_quote(e.account) IS p.account
        AND e.instrument_id=p.instrument_id
        AND CASE WHEN json_valid(e.evidence_json) THEN
          (
            json_type(e.evidence_json,'$.source.sourceTradeId') IS NOT NULL
            OR (
              json_type(e.evidence_json,'$.source.simulationTradeId') IS NOT NULL
              AND (
                json_type(e.evidence_json,'$.source.simulationTradeId') <> 'text'
                OR json_extract(e.evidence_json,'$.source.simulationTradeId') = ''
                OR json_extract(e.evidence_json,'$.source.simulationTradeId') GLOB '*[^0-9]*'
              )
            )
          )
        ELSE 0 END
    );
  `),
  migration(30, "cover-library-account-directory-with-source-evidence", `
    DROP INDEX IF EXISTS executions_library_account_directory;
    ${LIBRARY_SCOPE_INDEX_SCHEMA}
    -- The directory is derived from raw provenance.  Invalidate its consumers
    -- without rewriting executions or any earlier migration's bytes.
    UPDATE recall_evidence_head
    SET facts_version=facts_version+1
    WHERE id=1;
  `),
  migration(31, "expire-round-evidence-before-order-conflicts", `
    -- The episode digest includes direction and accuracy. Retire pre-fix
    -- tokens once, without rewriting executions or retained review evidence.
    UPDATE recall_evidence_head
    SET facts_version=facts_version+1
    WHERE id=1 AND EXISTS (
      SELECT 1 FROM recall_evidence_scopes
      WHERE version=recall_evidence_head.facts_version
    );
  `),
  migration(32, "expire-round-evidence-at-flat-boundaries", `
    -- Invalidate only published facts. A prior pending version already
    -- requires a rebuild, including when upgrading directly from v30.
    UPDATE recall_evidence_head
    SET facts_version=facts_version+1
    WHERE id=1 AND EXISTS (
      SELECT 1 FROM recall_evidence_scopes
      WHERE version=recall_evidence_head.facts_version
    );
  `),
  migration(33, "expire-round-evidence-for-verified-ipo-order", `
    -- An execution-backed allotment can restore direction and net P&L.
    -- Only retire a current publication. Pending facts already rebuild.
    UPDATE recall_evidence_head
    SET facts_version=facts_version+1
    WHERE id=1 AND EXISTS (
      SELECT 1 FROM recall_evidence_scopes
      WHERE version=recall_evidence_head.facts_version
    );
  `),
  migration(34, "invalidate-library-practice-time-precision", `
    -- Rebuild only scopes with date-only fills. Do not rewrite the original
    -- execution timestamps used for pairing, version hashes and replay.
    UPDATE library_projection_versions AS p
    SET version=version+1, dirty=1
    WHERE EXISTS (
      SELECT 1 FROM executions e
      WHERE e.trade_nature='simulation'
        AND e.simulation_run_id=p.run_id
        AND json_quote(e.account) IS p.account
        AND e.instrument_id=p.instrument_id
        AND CASE WHEN json_valid(e.evidence_json) THEN
          json_extract(e.evidence_json,'$.source.timePrecision')='date-only'
        ELSE 0 END
    );
  `),
  migration(35, "invalidate-library-projection-for-practice-rule-v2", `
    ${PRACTICE_CAPITAL_SCHEMA}
    CREATE TABLE library_projection_issues (
      run_id TEXT NOT NULL, account TEXT NOT NULL, instrument_id TEXT NOT NULL,
      reason TEXT NOT NULL CHECK (reason IN ('account', 'date')),
      PRIMARY KEY (run_id, account, instrument_id)
    ) STRICT;
    -- Practice source dates and open-tail pairing are interpreted by the v2
    -- builder. Rebuild every existing bucket without rewriting executions.
    UPDATE library_projection_head
    SET rule_version=2,
        initial_complete=CASE WHEN EXISTS (SELECT 1 FROM library_projection_versions) THEN 0 ELSE 1 END
    WHERE id=1;
    UPDATE library_projection_versions
    SET version=version+1, dirty=1;
  `),
  migration(36, "index-scoped-executions-and-review-lookups", `
    CREATE INDEX executions_account_instrument_executed_at ON executions(account, instrument_id, executed_at, id);
    CREATE INDEX executions_import_batch_id ON executions(import_batch_id) WHERE import_batch_id IS NOT NULL;
    CREATE INDEX tag_suggestions_episode_id ON tag_suggestions(episode_id, id);
    CREATE INDEX market_data_jobs_instrument_id ON market_data_jobs(instrument_id, id);

    -- These objects previously bootstrapped after migrations. Pin their v36
    -- definitions here so a fresh database can install the same triggers.
    CREATE TABLE IF NOT EXISTS home_full_release(release_id TEXT PRIMARY KEY,manifest_json TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS home_full_module(release_id TEXT NOT NULL,kind TEXT NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(release_id,kind));
    CREATE TABLE home_validation_revision(
      id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL
    ) STRICT;
    INSERT INTO home_validation_revision VALUES (1, 0);
    ${["home_full_release", "home_full_module", "home_release", "home_release_scope", "home_trade_set", "home_holding_trade"]
      .flatMap(table => ["insert", "update", "delete"].map(event => `
        CREATE TRIGGER ${table}_validation_${event} AFTER ${event} ON ${table}
        BEGIN
          UPDATE home_validation_revision SET revision=revision+1 WHERE id=1;
        END;
      `)).join("")}
  `),
  migration(37, "guard-quote-and-candle-invalidation-triggers", `
${LIVE_INDEX_HOLDING_QUOTE_GUARDED_TRIGGERS}
${HOME_DAILY_CANDLE_TRIGGER_GUARD_V37}
  `),
  migration(38, "adopt-home-full-release-schema", HOME_FULL_SCHEMA),
  migration(39, "index-import-batch-account-and-monthly-scopes", IMPORT_BATCH_SCOPE_SCHEMA),
  migration(40, "historical-ending-candle-valuation", LIBRARY_PROJECTION_VALUATION_V40),
  migration(41, "create-strategy-workbench-tables", STRATEGY_SCHEMA_V41),
  migration(42, "persist-practice-dates-and-sequences", PRACTICE_DATE_V42),
  migration(43, "strategy-research-snapshots-and-ledger", STRATEGY_RESEARCH_V43),
  migration(44, "guard-research-history-and-receipts", STRATEGY_RESEARCH_V44),
  migration(45, "strategy-package-preferences-and-method-versions", STRATEGY_CATALOG_V45),
  migration(46, "strategy-experiment-drafts-and-receipts", STRATEGY_EXPERIMENTS_V46),
  migration(47, "strategy-replay-cursors-requests-and-exposures", STRATEGY_REPLAY_V47),
];
