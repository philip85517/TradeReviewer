export type ReferenceSpec = {
  readonly primaryKeys: readonly string[];
  readonly columns: readonly string[];
  readonly jsonColumns: readonly string[];
};

export const EXECUTION_COLUMNS: ReadonlySet<string> = new Set([
  "id", "import_batch_id", "instrument_id", "account", "side", "executed_at",
  "quantity", "price", "fee", "currency", "evidence_json", "created_at",
  "updated_at", "trade_nature", "simulation_run_id",
]);

export const PRINCIPAL_SPEC: ReferenceSpec = {
  primaryKeys: ["account_id"],
  columns: ["account_id", "currency", "amount", "as_of", "status", "source", "revision", "updated_at"],
  jsonColumns: [],
};

function referenceSpec(primaryKeys: readonly string[], columns: readonly string[], jsonColumns: readonly string[] = []): ReferenceSpec {
  return { primaryKeys, columns, jsonColumns };
}

export const REFERENCE_SPECS: Readonly<Record<string, ReferenceSpec>> = {
  import_batches: referenceSpec(
    ["id"],
    ["id", "source_fingerprint", "source_name", "source_type", "imported_at", "record_count", "reconciliation_json", "evidence_json", "created_at", "trade_nature", "simulation_run_id"],
    ["reconciliation_json", "evidence_json"],
  ),
  reviews: referenceSpec(
    ["episode_id"],
    ["episode_id", "instrument_id", "cursor_json", "plan_json", "review_json", "drawings_json", "revisions_json", "confirmed_tags_json", "created_at", "updated_at"],
    ["cursor_json", "plan_json", "review_json", "drawings_json", "revisions_json", "confirmed_tags_json"],
  ),
  tag_suggestions: referenceSpec(
    ["id"],
    ["id", "episode_id", "instrument_id", "tag", "status", "evidence_json", "created_at", "updated_at"],
    ["evidence_json"],
  ),
  app_settings: referenceSpec(["key"], ["key", "value_json", "updated_at"], ["value_json"]),
  trade_revisions: referenceSpec(
    ["id"],
    ["id", "instrument_id", "account_id", "request_json", "revision_json", "recorded_at"],
    ["request_json", "revision_json"],
  ),
  recall_documents: referenceSpec(
    ["episode_id"],
    ["episode_id", "draft_json", "finalized_json", "revision", "updated_at"],
    ["draft_json", "finalized_json"],
  ),
  recall_plan_versions: referenceSpec(
    ["episode_id", "version_kind", "entity_id"],
    ["episode_id", "version_kind", "document_revision", "entity_id", "state", "plan_id", "decision_id", "parent_version_id", "kind", "direction", "currency", "price_basis", "entry", "initial_stop", "size_input_mode", "size_input_value", "resolved_quantity", "quantity_unit", "capital_amount", "capital_currency", "capital_as_of", "capital_source", "capital_snapshot_ref", "recorded_phase", "source", "recorded_at", "knowledge_cursor", "execution_cursor", "has_seen_future", "retained_at", "revision_reason", "quantity_step", "step_source", "rounding", "derived_unrounded_quantity", "rounding_delta", "budget_amount", "budget_currency", "budget_scope", "budget_source_description", "budget_evidence_reference", "budget_provenance", "budget_knowledge_cursor", "budget_execution_cursor"],
    [],
  ),
  recall_plan_targets: referenceSpec(
    ["episode_id", "version_kind", "plan_entity_id", "entity_id"],
    ["episode_id", "version_kind", "document_revision", "plan_entity_id", "entity_id", "ordinal", "price", "quantity", "ratio"],
    [],
  ),
  recall_risk_baselines: referenceSpec(
    ["episode_id", "version_kind", "entity_id"],
    ["episode_id", "version_kind", "document_revision", "entity_id", "scope", "decision_id", "plan_version_id", "amount", "currency", "method", "method_version", "frozen_at", "corrects_baseline_id"],
    [],
  ),
  recall_retained_bundles: referenceSpec(
    ["episode_id", "version_kind", "entity_id"],
    ["episode_id", "version_kind", "document_revision", "entity_id", "snapshot_id", "capture_revision", "retained_at", "evidence_digest", "evidence_json", "decisions_json", "capture_phase", "capture_cursor", "capture_execution_cursor", "capture_timeframe", "capture_viewport_json", "capture_has_seen_future"],
    ["evidence_json", "decisions_json", "capture_viewport_json"],
  ),
  recall_bundle_plans: referenceSpec(["episode_id", "version_kind", "bundle_id", "plan_version_id"], ["episode_id", "version_kind", "document_revision", "bundle_id", "plan_version_id"]),
  recall_bundle_baselines: referenceSpec(["episode_id", "version_kind", "bundle_id", "baseline_id"], ["episode_id", "version_kind", "document_revision", "bundle_id", "baseline_id"]),
  recall_plan_associations: referenceSpec(["episode_id", "version_kind", "plan_id"], ["episode_id", "version_kind", "document_revision", "plan_id", "decision_id", "status"]),
  recall_exit_evaluations: referenceSpec(
    ["episode_id", "version_kind", "entity_id"],
    ["episode_id", "version_kind", "document_revision", "entity_id", "state", "evaluation_id", "captured_decision_id", "early_exit", "adherence", "reason", "reason_detail", "compared_plan_version_id", "compared_target_id", "dictionary_version", "source", "recorded_by", "recorded_phase", "recorded_at", "knowledge_cursor", "execution_cursor", "has_seen_future", "retained_at"],
  ),
  recall_evaluation_associations: referenceSpec(["episode_id", "version_kind", "evaluation_id"], ["episode_id", "version_kind", "document_revision", "evaluation_id", "decision_id", "status"]),
  recall_evaluation_tags: referenceSpec(["episode_id", "version_kind", "evaluation_entity_id", "tag_id"], ["episode_id", "version_kind", "document_revision", "evaluation_entity_id", "tag_id", "dictionary_version"]),
  recall_evaluation_evidence: referenceSpec(["episode_id", "version_kind", "evaluation_entity_id", "ordinal"], ["episode_id", "version_kind", "document_revision", "evaluation_entity_id", "ordinal", "kind", "drawing_id", "text_revision", "owner_id", "snapshot_id"]),
  recall_evaluation_executions: referenceSpec(["episode_id", "version_kind", "evaluation_entity_id", "execution_id"], ["episode_id", "version_kind", "document_revision", "evaluation_entity_id", "execution_id"]),
  recall_bundle_evaluations: referenceSpec(["episode_id", "version_kind", "bundle_id", "evaluation_revision_id"], ["episode_id", "version_kind", "document_revision", "bundle_id", "evaluation_revision_id"]),
  recall_evaluation_selections: referenceSpec(["episode_id", "version_kind", "decision_id"], ["episode_id", "version_kind", "document_revision", "decision_id", "evaluation_id"]),
  recall_actual_metric_sources: referenceSpec(
    ["episode_id", "version_kind", "bundle_id"],
    ["episode_id", "version_kind", "document_revision", "bundle_id", "status", "missing_reason", "method_version", "capture_revision", "evidence_digest", "computed_at", "source_bundle_id", "risk_baseline_id", "risk_plan_version_id", "risk_amount", "risk_currency", "risk_scope", "risk_method"],
  ),
  recall_actual_metrics: referenceSpec(["episode_id", "version_kind", "bundle_id", "scope", "scope_id", "metric_key"], ["episode_id", "version_kind", "document_revision", "bundle_id", "scope", "scope_id", "metric_key", "value", "reason", "currency", "unit", "method_version"]),
  recall_actual_metric_refs: referenceSpec(["episode_id", "version_kind", "bundle_id", "ref_kind", "ref_id"], ["episode_id", "version_kind", "document_revision", "bundle_id", "ref_kind", "ref_id"]),
  recall_actual_metric_exits: referenceSpec(["episode_id", "version_kind", "bundle_id", "execution_id"], ["episode_id", "version_kind", "document_revision", "bundle_id", "execution_id", "decision_id", "quantity"]),
  recall_manual_evaluations: referenceSpec(["episode_id", "version_kind", "entity_id"], ["episode_id", "version_kind", "document_revision", "entity_id", "state", "evaluation_id", "target_scope", "target_decision_id", "dictionary_version", "source", "recorded_by", "recorded_phase", "recorded_at", "knowledge_cursor", "execution_cursor", "has_seen_future", "retained_at"]),
  recall_manual_evaluation_tags: referenceSpec(["episode_id", "version_kind", "evaluation_entity_id", "tag_id"], ["episode_id", "version_kind", "document_revision", "evaluation_entity_id", "tag_id", "dictionary_version"]),
  recall_manual_evaluation_evidence: referenceSpec(["episode_id", "version_kind", "evaluation_entity_id", "ordinal"], ["episode_id", "version_kind", "document_revision", "evaluation_entity_id", "ordinal", "kind", "drawing_id", "text_revision", "owner_id", "snapshot_id"]),
  recall_manual_evaluation_executions: referenceSpec(["episode_id", "version_kind", "evaluation_entity_id", "execution_id"], ["episode_id", "version_kind", "document_revision", "evaluation_entity_id", "execution_id"]),
  recall_manual_evaluation_associations: referenceSpec(["episode_id", "version_kind", "evaluation_id"], ["episode_id", "version_kind", "document_revision", "evaluation_id", "decision_id", "status"]),
  recall_manual_evaluation_association_executions: referenceSpec(["episode_id", "version_kind", "evaluation_id", "execution_id"], ["episode_id", "version_kind", "document_revision", "evaluation_id", "execution_id"]),
  recall_bundle_manual_evaluations: referenceSpec(["episode_id", "version_kind", "bundle_id", "manual_evaluation_revision_id"], ["episode_id", "version_kind", "document_revision", "bundle_id", "manual_evaluation_revision_id"]),
};
