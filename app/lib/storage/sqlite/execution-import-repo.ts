import Decimal from "decimal.js";
import { Temporal } from "@js-temporal/polyfill";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { canonicalRecord, type TradeRevision, type TradeRevisionDeltaResult, type TradeRevisionRequest } from "../trade-revisions";
import { belongsToMonthlyDocument } from "../../import/statement-identity";
import { executionCandidateKey, reconcileExecutions, sortExecutions } from "../../import/execution-reconciliation";
import { carryGiftAcquisitionEvidence } from "../../trades/gift-acquisition-evidence";
import type { ImportHistoryEntry } from "../import-history";
import { tradeNatureOf, type TradeExecution } from "../../trades/types";
import type { MergeTradeDataInput, ExecutionMergeReport } from "../sqlite-contracts";
import { withSqliteTransaction } from "../../../../db/sqlite";
import {
  json,
  parseJson,
  type Row,
} from "./values";
import {
  type StoredExecutionEvidence,
  mapExecutionRow,
  readExecutionRow,
} from "./row-mappers";
import { validateInstrument, type InstrumentRepo } from "./instrument-repo";
import {
  revisionComparableRequest,
  validateExecution,
  validateImportHistory,
  withoutLocalizedInstrumentName,
  executionForRevisionWrite,
} from "./execution-validation";
import { projectImportHistoryMonthly, importSnapshot, continueExecution, canCarryAccountCorrection, replacementConflict } from "./execution-evidence";

export class TradingViewFileChangedError extends Error {}

export class ExecutionImportRepo {
  constructor(
    private readonly database: DatabaseSync,
    private readonly instruments: InstrumentRepo,
  ) {}

  getExecutions(): TradeExecution[] {
    return this.readExecutions();
  }

  /** Only the read-only index builder may share instruments within a single query. */
  getLiveIndexExecutions(): TradeExecution[] {
    return this.readExecutions(undefined, new Map());
  }

  private readExecutions(
    evidenceById?: Map<string, StoredExecutionEvidence>,
    instruments?: Map<string, TradeExecution["instrument"]>,
  ): TradeExecution[] {
    const rows = this.database.prepare("select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id = e.instrument_id").iterate();
    return sortExecutions(Array.from(rows, row => readExecutionRow(row, evidenceById, instruments)));
  }

  getImportHistory(): ImportHistoryEntry[] {
    return (this.database.prepare(`
      select b.reconciliation_json, r.request_json as revision_request_json
      from import_batches b
      left join trade_revisions r on r.id = b.id
      order by b.imported_at desc, b.id
    `).all() as Row[]).map((row) =>
      projectImportHistoryMonthly(
        parseJson<ImportHistoryEntry>(row.reconciliation_json, "import history"),
        row.revision_request_json,
      ),
    );
  }


  mergeExecutions(incoming: readonly TradeExecution[]): ExecutionMergeReport {
    return withSqliteTransaction(this.database, () => this.mergeExecutionsInTransaction(incoming));
  }

  mergeTradeData(input: MergeTradeDataInput): ExecutionMergeReport {
    if (!input || !Array.isArray(input.executions)
      || (input.instruments !== undefined && !Array.isArray(input.instruments))
      || (input.importHistory !== undefined && !Array.isArray(input.importHistory))) {
      throw new Error("Invalid trade merge");
    }
    input.instruments?.forEach(validateInstrument);
    input.importHistory?.forEach(validateImportHistory);
    if (input.replaceExecutionIds !== undefined && (!Array.isArray(input.replaceExecutionIds) || input.replaceExecutionIds.some((id) => typeof id !== "string" || !id))) throw new Error("Invalid execution replacements");
    if (input.expectedReplacements !== undefined && !Array.isArray(input.expectedReplacements)) throw new Error("Invalid replacement snapshot");
    input.expectedReplacements?.forEach(validateExecution);
    return withSqliteTransaction(this.database, () => {
      const result = this.mergeExecutionsInTransaction(input.executions, input);
      for (const entry of input.importHistory ?? []) this.putImportHistory(entry);
      return result;
    });
  }

  /** Strict, idempotent boundary used by the TradingView simulation importer. */
  mergeTradingViewImport(input: MergeTradeDataInput): ExecutionMergeReport {
    if (!input || !Array.isArray(input.executions) || !Array.isArray(input.importHistory) || input.importHistory.length !== 1) {
      throw new Error("Invalid TradingView import");
    }
    input.executions.forEach(validateExecution);
    input.importHistory.forEach(validateImportHistory);
    return withSqliteTransaction(this.database, () => {
      const batch = input.importHistory![0];
      const existing = this.database.prepare("select id, simulation_run_id from import_batches where id = ?").get(batch.id) as { id: string; simulation_run_id: string | null } | undefined;
      // A fingerprint identifies the complete source file.  Once its batch is
      // present, equivalent re-imports must not rewrite imported_at, history,
      // or reviewed execution evidence.
      if (existing) {
        if (existing.simulation_run_id !== (batch.simulationRunId ?? null)) throw new Error("Strict simulation import conflict");
        return { inserted: 0, duplicate: input.executions.length, conflict: 0 };
      }
      // A changed export needs a user decision. Never create another practice
      // for the same source name until the replacement workflow exists.
      const sameName = this.database.prepare(`
        SELECT 1 FROM import_batches
        WHERE source_type = 'tradingview' AND trade_nature = 'simulation' AND source_name = ?
        LIMIT 1
      `).get(batch.fileName);
      if (sameName) throw new TradingViewFileChangedError();
      const result = this.mergeExecutionsInTransaction(input.executions, {
        importHistory: input.importHistory,
        strictReconciliation: true,
      });
      this.putImportHistory(batch);
      return result;
    });
  }

  getTradeRevisions(instrumentId: string): TradeRevision[] {
    return (this.database.prepare("select revision_json from trade_revisions where instrument_id = ? order by recorded_at desc, rowid desc").all(instrumentId) as Row[]).map((row) => parseJson<TradeRevision>(row.revision_json, "trade revision"));
  }


  reviseTradesDelta(value: unknown): TradeRevisionDeltaResult {
    return this.reviseTradesWith(value, (revision, ids) => {
      const select = "select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id = e.instrument_id";
      const rows = this.database.prepare(`${select} where e.id in (select value from json_each(?))`).all(JSON.stringify([...ids])) as Row[];
      const upserts = sortExecutions(rows.map(mapExecutionRow));
      const found = new Set(upserts.map((execution) => execution.id));
      return { revision, upserts, removedIds: [...ids].filter((id) => !found.has(id)) };
    });
  }

  reviseTradesWith<T>(value: unknown, build: (revision: TradeRevision, ids: Set<string>) => T): T {
    const input = value as TradeRevisionRequest;
    if (!input || typeof input !== "object" || typeof input.id !== "string" || !input.id || input.id.length > 200 || typeof input.instrumentId !== "string" || !input.instrumentId || typeof input.accountId !== "string" || !input.accountId || typeof input.reason !== "string" || !input.reason.trim() || input.reason.length > 2000 || !Array.isArray(input.changes) || input.changes.length === 0 || input.changes.length > 500) throw new Error("Invalid trade revision");
    json(input, "trade revision");
    if (input.importHistory) {
      validateImportHistory(input.importHistory);
      if (input.importHistory.instrumentCount !== 1 || !input.expectedScope) throw new Error("Invalid supplement batch");
    }
    const ids = new Set<string>();
    for (const change of input.changes) {
      if (!change || typeof change !== "object" || !("before" in change) || !("after" in change) || (!change.before && !change.after)) throw new Error("Invalid trade change");
      for (const record of [change.before, change.after]) {
        if (record === null) continue;
        validateExecution(record);
        if (record.instrument.id !== input.instrumentId || record.accountId !== input.accountId) throw new Error("Invalid trade scope");
      }
      if (change.after) {
        try {
          // Date-only source evidence is intentionally not promoted to a
          // fabricated midnight instant.  PlainDate with reject preserves the
          // stored precision while still rejecting impossible calendar dates.
          if (/^\d{4}-\d{2}-\d{2}$/.test(change.after.executedAt)) {
            Temporal.PlainDate.from(change.after.executedAt, { overflow: "reject" });
          } else {
            Temporal.Instant.from(change.after.executedAt);
          }
          for (const field of ["quantity", "price", "fee"] as const) {
            const value = new Decimal(change.after[field]);
            if (!value.isFinite() || (field === "fee" ? value.lt(0) : value.lte(0))) throw new Error();
          }
        } catch { throw new Error("Invalid trade values"); }
      }
      const id = (change.before ?? change.after)!.id;
      if (ids.has(id) || (change.before && change.after && change.before.id !== change.after.id)) throw new Error("Invalid trade identity");
      ids.add(id);
    }
    return withSqliteTransaction(this.database, () => {
      const requestJson = canonicalRecord(revisionComparableRequest(input));
      const existing = this.database.prepare("select request_json, revision_json from trade_revisions where id = ?").get(input.id) as Row | undefined;
      if (existing) {
        if (existing.request_json !== requestJson) throw new Error("Trade revision conflict");
        return build(parseJson<TradeRevision>(existing.revision_json, "revision"), ids);
      }
      const executionSelect = "select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id = e.instrument_id";
      const targetRows = this.database.prepare(`${executionSelect} where e.id in (select value from json_each(?))`).all(JSON.stringify([...ids])) as Row[];
      const createdAt = new Map(targetRows.map(row => [String(row.id), String(row.created_at)]));
      const currentEvidence = new Map<string, StoredExecutionEvidence>();
      const current = new Map(targetRows.map(row => {
        const execution = readExecutionRow(row, currentEvidence);
        return [execution.id, execution];
      }));
      const instrument = this.instruments.getInstrumentMetadata([input.instrumentId])[0];
      if (!instrument) throw new Error("Invalid trade instrument");
      for (const change of input.changes) {
        if (change.after && (["symbol", "market", "currency"] as const).some(key => change.after!.instrument[key] !== instrument[key])) throw new Error("Invalid trade instrument");
      }
      if (input.expectedScope !== undefined) {
        if (!Array.isArray(input.expectedScope)) throw new Error("Invalid scope snapshot");
        const actual = (this.database.prepare(`${executionSelect} where e.instrument_id = ? and e.account = ?`).all(input.instrumentId, input.accountId) as Row[]).map(mapExecutionRow);
        const ordered = (records: TradeExecution[]) => records.slice().sort((a,b)=>a.id.localeCompare(b.id));
        if (canonicalRecord(ordered(actual).map(withoutLocalizedInstrumentName)) !== canonicalRecord(ordered(input.expectedScope).map(withoutLocalizedInstrumentName))) throw new Error("Trade revision conflict");
      }
      if (!this.database.prepare("select 1 from executions where instrument_id = ? and account = ? limit 1").get(input.instrumentId, input.accountId) && !this.getTradeRevisions(input.instrumentId).some((revision) => revision.accountId === input.accountId)) throw new Error("Invalid trade account");
      for (const change of input.changes) {
        const id = (change.before ?? change.after)!.id;
        const original = current.get(id);
        if (change.before ? !original || canonicalRecord(withoutLocalizedInstrumentName(original)) !== canonicalRecord(withoutLocalizedInstrumentName(change.before)) : Boolean(original)) throw new Error("Trade revision conflict");
      }
      const revision: TradeRevision = { ...input, recordedAt: new Date().toISOString() };
      for (const change of input.changes) {
        if (change.before) this.database.prepare("delete from executions where id = ?").run(change.before.id);
        if (change.after) {
          const currentExecution = change.before
            ? current.get(change.before.id)
            : undefined;
          this.writeExecution(
            executionForRevisionWrite(change.after, currentExecution),
            currentExecution ? currentEvidence.get(currentExecution.id) : undefined,
            currentExecution ? createdAt.get(currentExecution.id) : undefined,
          );
        }
      }
      if (input.importHistory) this.putImportHistory(input.importHistory);
      this.database.prepare("insert into trade_revisions(id, instrument_id, account_id, request_json, revision_json, recorded_at) values (?, ?, ?, ?, ?, ?)").run(input.id, input.instrumentId, input.accountId, requestJson, json(revision, "trade revision"), revision.recordedAt);
      return build(revision, ids);
    });
  }


  mergeExecutionsInTransaction(
    incoming: readonly TradeExecution[],
    options: Omit<MergeTradeDataInput, "executions"> & { strictReconciliation?: boolean } = {},
  ): ExecutionMergeReport {
    incoming.forEach(validateExecution);
    const evidenceById = new Map<string, StoredExecutionEvidence>();
    const original = this.readExecutions(evidenceById);
    const originalById = new Map(original.map(row => [row.id, row]));
    const explicit = new Set(options.replaceExecutionIds);
    if (options.expectedReplacements) {
      const pending = new Set(explicit);
      for (const expected of options.expectedReplacements) {
        const stored = originalById.get(expected.id);
        if (!pending.delete(expected.id) || !stored || importSnapshot(stored) !== importSnapshot(expected)) replacementConflict();
      }
      if (pending.size) replacementConflict();
    }
    // Exclude decided rows from reconciliation, but keep the originals in
    // SQLite until every retained, replaced and removed id has been checked.
    const current = original.filter(row => !explicit.has(row.id));
    const transferred = new Map<string, StoredExecutionEvidence>();
    const preserveCorrection = (id: string, candidates: readonly TradeExecution[]) => {
      const existing = originalById.get(id);
      if (!existing) replacementConflict();
      const evidence = evidenceById.get(id);
      const correction = evidence?.accountCorrection;
      if (!correction) return;
      const matches = candidates.filter(row => canCarryAccountCorrection(existing, row, correction));
      if (matches.length !== 1 || (matches[0].id !== id && originalById.has(matches[0].id)) ||
          (transferred.has(matches[0].id) && transferred.get(matches[0].id) !== evidence)) {
        throw new Error("Account correction replacement identity conflict");
      }
      transferred.set(matches[0].id, evidence);
    };
    for (const id of explicit) preserveCorrection(id, incoming);
    const incomingById = new Map<string, TradeExecution>();
    const preparedIncoming = incoming.map(row => {
      const existing = originalById.get(row.id);
      const prior = incomingById.get(row.id);
      if (prior && (explicit.has(row.id) || importSnapshot(prior) !== importSnapshot(row))) replacementConflict();
      incomingById.set(row.id, row);
      const correction = (transferred.get(row.id) ?? evidenceById.get(row.id))?.accountCorrection;
      if (!correction) return row;
      if (existing && !canCarryAccountCorrection(existing, row, correction)) {
        throw new Error(row.accountId === correction.canonicalAccountId
          ? "Account correction identity conflict" : "Account correction replacement identity conflict");
      }
      return { ...row, accountId: correction.canonicalAccountId };
    });
    const simulationContexts=new Map<string,string>();
    for(const execution of [...current,...preparedIncoming]) {
      if(execution.source.platform!=="tradingview") continue;
      const fingerprint=execution.source.fileFingerprint;
      if (!fingerprint) {
        if (execution.source.tradingNature === "simulated") throw new Error("Invalid simulation fingerprint");
        continue;
      }
      const previous=simulationContexts.get(fingerprint);
      if(previous && previous!==execution.instrument.id) throw new Error("Simulation context conflict");
      simulationContexts.set(fingerprint,execution.instrument.id);
    }
    const reconciliation = reconcileExecutions(current, preparedIncoming);
    if (options.strictReconciliation && reconciliation.conflicts.length > 0) {
      throw new Error("Strict simulation import conflict");
    }
    const monthly = options.importHistory?.flatMap(entry => entry.monthly ? [entry.monthly] : []) ?? [];
    const acceptedIncoming = reconciliation.acceptedIncoming.map(row => {
      const previous = originalById.get(row.id);
      return previous ? continueExecution(previous, row, monthly.length > 0) : row;
    });
    const acceptedIds = new Set(acceptedIncoming.map(row => row.id));
    for (const id of reconciliation.automaticReplacementIds) preserveCorrection(id, acceptedIncoming);
    for (const id of transferred.keys()) {
      if (!acceptedIds.has(id)) throw new Error("Account correction replacement identity conflict");
    }
    const removals = new Set([...explicit, ...reconciliation.automaticReplacementIds]);
    for (const id of acceptedIds) removals.delete(id);
    if (removals.size) {
      const scope = (row: TradeExecution) => canonicalRecord([row.accountId, tradeNatureOf(row), executionCandidateKey(row)]);
      const replacements = new Set(acceptedIncoming.map(scope));
      for (const id of removals) {
        const existing = originalById.get(id)!;
        const withdrawn = monthly.some(document =>
          belongsToMonthlyDocument(existing, document) && document.accountId === existing.accountId);
        if (incomingById.has(id) || (!withdrawn && !replacements.has(scope(existing)))) replacementConflict();
        this.retireImportedExecution(existing, options.importHistory ?? []);
      }
    }
    for (const instrument of options.instruments ?? []) this.instruments.putInstrument(instrument);
    for (const row of acceptedIncoming) {
      const previous = originalById.get(row.id);
      if (previous && importSnapshot(previous) === importSnapshot(row)) continue;
      this.writeExecution(row, transferred.get(row.id) ?? evidenceById.get(row.id));
    }
    return {
      inserted: acceptedIncoming.filter(row => !originalById.has(row.id)).length,
      duplicate: reconciliation.duplicates.length,
      conflict: reconciliation.conflicts.length,
    };
  }

  // The new fill must not inherit the old creation time or source. Keep the
  // retired fill available to the existing, account-scoped revision reader.
  private retireImportedExecution(before: TradeExecution, history: ImportHistoryEntry[]): void {
    const original = this.database.prepare("delete from executions where id = ? returning *").get(before.id);
    if (!original) replacementConflict();
    const revision: TradeRevision = {
      id: "import-replacement:" + randomUUID(),
      instrumentId: before.instrument.id,
      accountId: before.accountId,
      reason: "导入替换，原成交已移出当前记录",
      changes: [{ before, after: null }],
      recordedAt: new Date().toISOString(),
    };
    // Raw audit fields stay private to storage, outside the public revision.
    const request = { kind: "import-replacement", batchIds: history.map(entry => entry.id), original };
    this.database.prepare(`
      insert into trade_revisions(id, instrument_id, account_id, request_json, revision_json, recorded_at)
      values (?, ?, ?, ?, ?, ?)
    `).run(revision.id, revision.instrumentId, revision.accountId, json(request, "import replacement"),
      json(revision, "trade revision"), revision.recordedAt);
  }

  private writeExecution(
    execution: TradeExecution,
    preservedEvidence?: StoredExecutionEvidence,
    preservedCreatedAt?: string,
  ): void {
    const persistedAccountId = preservedEvidence?.accountCorrection?.canonicalAccountId ?? execution.accountId;
    this.instruments.putInstrument(execution.instrument, "execution");
    const batchId = execution.source.batchId;
    if (batchId) {
      const importBatch = {
        id: batchId,
        fileName: execution.source.fileName ?? "",
        sourceLabel: execution.source.platform,
        importedAt: execution.executedAt,
        tradeCount: 0,
        instrumentCount: 0,
        excludedInstrumentCount: 0,
      };
      this.database.prepare(`
        insert into import_batches (id, imported_at, reconciliation_json)
        values (?, ?, ?)
        on conflict(id) do nothing
      `).run(batchId, execution.executedAt, json(importBatch, "import batch"));
    }

    const evidence = json(
      {
        ...(preservedEvidence ?? {}),
        source: execution.source,
        accountLabel: execution.accountLabel,
      },
      "execution evidence",
    );
    this.database.prepare(`
      insert into executions (
        id, import_batch_id, instrument_id, account, side, executed_at,
        quantity, price, fee, currency, trade_nature, simulation_run_id,
        evidence_json, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, coalesce(?, current_timestamp), current_timestamp)
      on conflict(id) do update set
        import_batch_id = excluded.import_batch_id,
        instrument_id = excluded.instrument_id,
        account = excluded.account,
        side = excluded.side,
        executed_at = excluded.executed_at,
        quantity = excluded.quantity,
        price = excluded.price,
        fee = excluded.fee,
        currency = excluded.currency,
        trade_nature = excluded.trade_nature,
        simulation_run_id = excluded.simulation_run_id,
        evidence_json = excluded.evidence_json,
        updated_at = excluded.updated_at
    `).run(
      execution.id,
      batchId ?? null,
      execution.instrument.id,
      persistedAccountId,
      execution.side,
      execution.executedAt,
      execution.quantity,
      execution.price,
      execution.fee,
      execution.instrument.currency,
      execution.source.tradeNature ?? null,
      execution.source.simulationRunId ?? null,
      evidence,
      preservedCreatedAt ?? null,
    );
  }

  putImportHistory(entry: ImportHistoryEntry): void {
    validateImportHistory(entry);
    if (entry.monthly) {
      // A same-ID upsert replaces the previous JSON, so selection-time carry
      // alone cannot preserve a user interpretation across this write path.
      const previous = this.database.prepare(`select b.reconciliation_json, r.request_json as revision_request_json
        from import_batches b left join trade_revisions r on r.id=b.id where b.id=?`).get(entry.id) as Row | undefined;
      const monthly = previous ? projectImportHistoryMonthly(parseJson<ImportHistoryEntry>(previous.reconciliation_json, "import history"),previous.revision_request_json).monthly : undefined;
      if (monthly) entry = {...entry,monthly:{...entry.monthly,events:carryGiftAcquisitionEvidence(entry.monthly.events,monthly.events)}};
    }
    this.database.prepare(`
      insert into import_batches (
        id, source_name, source_type, imported_at, record_count,
        trade_nature, simulation_run_id, reconciliation_json
      ) values (?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        source_name = excluded.source_name,
        source_type = excluded.source_type,
        imported_at = excluded.imported_at,
        record_count = excluded.record_count,
        trade_nature = excluded.trade_nature,
        simulation_run_id = excluded.simulation_run_id,
        reconciliation_json = excluded.reconciliation_json
    `).run(
      entry.id,
      entry.fileName,
      entry.sourceKind ?? "statement",
      entry.importedAt,
      entry.tradeCount,
      entry.tradeNature ?? null,
      entry.simulationRunId ?? null,
      json(entry, "import history"),
    );
  }


}
