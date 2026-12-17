/**
 * The v22 expression is kept byte-for-byte for migration compatibility.  It
 * is deliberately not used by the current directory reader: a broker name is
 * not evidence that an execution is live.
 */
export const LIBRARY_ACCOUNT_LABEL_SQL = "coalesce(json_extract(evidence_json,'$.accountLabel'),'')";
export const LEGACY_LIBRARY_ACCOUNT_NATURE_SQL = `coalesce(
  json_extract(evidence_json,'$.source.tradeNature'),
  trade_nature,
  case json_extract(evidence_json,'$.source.tradingNature')
    when 'simulated' then 'simulation'
    else json_extract(evidence_json,'$.source.tradingNature') end,
  case json_extract(evidence_json,'$.source.platform')
    when 'tradingview' then 'simulation'
    when 'futu' then 'live'
    when 'tiger' then 'live'
    when 'china-merchants' then 'live'
    else 'unknown' end
)`;
export const LEGACY_LIBRARY_ACCOUNT_PREDICATE_SQL = "account is not null and account<>''";
export const LEGACY_LIBRARY_SCOPE_INDEX_SCHEMA = `
  create index executions_library_account_directory
  on executions(account, ${LIBRARY_ACCOUNT_LABEL_SQL}, ${LEGACY_LIBRARY_ACCOUNT_NATURE_SQL})
  where ${LEGACY_LIBRARY_ACCOUNT_PREDICATE_SQL};
`;

export const LIBRARY_ACCOUNT_PREDICATE_SQL =
  "account is not null and account<>'' and coalesce(json_extract(evidence_json,'$.source.platform'),'')<>'demo'";

export const LIBRARY_VERIFIED_IPO_FORMAT_RULE_ID_SQL = "'manual/verified-ipo-allotment@1'";

/** Compact source fields are repeated in the query and index to keep the
 * actual directory SELECT a SQLite covering-index read. */
export const LIBRARY_ACCOUNT_TRADE_NATURE_SQL = "coalesce(json_extract(evidence_json,'$.source.tradeNature'),trade_nature)";
export const LIBRARY_ACCOUNT_TRADING_NATURE_SQL = "json_extract(evidence_json,'$.source.tradingNature')";
export const LIBRARY_ACCOUNT_PLATFORM_SQL = "json_extract(evidence_json,'$.source.platform')";
export const LIBRARY_ACCOUNT_INPUT_KIND_SQL = "json_extract(evidence_json,'$.source.inputKind')";
export const LIBRARY_ACCOUNT_FORMAT_RULE_SQL = "json_extract(evidence_json,'$.source.formatRuleId')";
export const LIBRARY_ACCOUNT_FINGERPRINT_SQL = "json_extract(evidence_json,'$.source.fileFingerprint')";
export const LIBRARY_ACCOUNT_SIMULATION_EVIDENCE_SQL = `json_type(evidence_json,'$.source.simulationRunId') is not null
    or simulation_run_id is not null
    or json_type(evidence_json,'$.source.simulationTradeId') is not null
    or json_type(evidence_json,'$.source.simulationRole') is not null
    or json_type(evidence_json,'$.source.simulationSignal') is not null
    or json_type(evidence_json,'$.source.simulationReport') is not null
    or json_type(evidence_json,'$.source.sourceReport') is not null`;
export const LIBRARY_ACCOUNT_VERIFIED_IPO_ID_SQL =
  `case when ${LIBRARY_ACCOUNT_FORMAT_RULE_SQL}=${LIBRARY_VERIFIED_IPO_FORMAT_RULE_ID_SQL} then id end`;

export const LIBRARY_ACCOUNT_DIRECTORY_SQL = `
  with directory as materialized (
  select distinct account as id,
    ${LIBRARY_ACCOUNT_LABEL_SQL} as label,
    ${LIBRARY_ACCOUNT_TRADE_NATURE_SQL} as trade_nature,
    ${LIBRARY_ACCOUNT_TRADING_NATURE_SQL} as trading_nature,
    ${LIBRARY_ACCOUNT_PLATFORM_SQL} as platform,
    ${LIBRARY_ACCOUNT_INPUT_KIND_SQL} as input_kind,
    ${LIBRARY_ACCOUNT_FORMAT_RULE_SQL} as format_rule_id,
    ${LIBRARY_ACCOUNT_FINGERPRINT_SQL} as file_fingerprint,
    ${LIBRARY_ACCOUNT_SIMULATION_EVIDENCE_SQL} as simulation_evidence,
    ${LIBRARY_ACCOUNT_VERIFIED_IPO_ID_SQL} as verified_ipo_execution_id
  from executions
  where ${LIBRARY_ACCOUNT_PREDICATE_SQL}
  )
  select * from directory order by id,label,trade_nature,trading_nature,platform,input_kind,format_rule_id,file_fingerprint,simulation_evidence,verified_ipo_execution_id
`;
export const LIBRARY_SCOPE_INDEX_SCHEMA = `
  create index executions_library_account_directory
  on executions(account, ${LIBRARY_ACCOUNT_LABEL_SQL},
    ${LIBRARY_ACCOUNT_TRADE_NATURE_SQL}, ${LIBRARY_ACCOUNT_TRADING_NATURE_SQL},
    ${LIBRARY_ACCOUNT_PLATFORM_SQL}, ${LIBRARY_ACCOUNT_INPUT_KIND_SQL},
    ${LIBRARY_ACCOUNT_FORMAT_RULE_SQL}, ${LIBRARY_ACCOUNT_FINGERPRINT_SQL},
    ${LIBRARY_ACCOUNT_SIMULATION_EVIDENCE_SQL}, ${LIBRARY_ACCOUNT_VERIFIED_IPO_ID_SQL})
  where ${LIBRARY_ACCOUNT_PREDICATE_SQL};
`;
