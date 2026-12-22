import type { DatabaseSync } from "node:sqlite";
import {
  buildBusinessPracticeModels,
  type Raw,
  type Batch,
  type Model,
} from "./business-practice-builder";
import { withPracticeCapital } from "./practice-capital";
import { applyPracticeEndingValuation, readEndingClose } from "./practice-valuation";
import { materializePracticeDate, withPracticeDate } from "./practice-date";
import {
  BUSINESS_PROJECTION_RULE_VERSION,
  type BusinessProjectionHead,
  type BusinessProjectionVersion,
  matchesBusinessProjectionFence,
  matchesBusinessProjectionIdentity,
  requireBusinessProjectionRuleVersion,
  sameBusinessProjectionVersions,
} from "./business-projection-rules";

type Version = BusinessProjectionVersion;
export type ProjectionSummary = Omit<Model, "pairs" | "openEntries">;
type Item = Version & { model: Model | null; issue?: "account" | "date" };
export type ProjectionCapture = {
  instance: string;
  generation: number;
  ruleVersion: number;
  items: Item[];
};
export function createBusinessProjectionStore(db: DatabaseSync) {
  const head = () =>
    db.prepare("SELECT * FROM library_projection_head WHERE id=1").get() as {
      instance: string;
      rule_version: number;
      generation: number;
      initial_complete: number;
      published_at: string | null;
      last_error: string | null;
    } | undefined;
  const pending = (): Version[] =>
    db
      .prepare(
        "SELECT run_id,account,instrument_id,version FROM library_projection_versions WHERE dirty=1 ORDER BY run_id,account,instrument_id",
      )
      .all() as Version[];
  const check = (): BusinessProjectionHead & {
    initial_complete: number;
    published_at: string | null;
    last_error: string | null;
  } => {
    const h = head();
    if (!h) throw new Error("Unsupported library projection rule version");
    requireBusinessProjectionRuleVersion(h.rule_version);
    return h;
  };
  return {
    status() {
      const h = check();
      return {
        instance: h.instance,
        ruleVersion: BUSINESS_PROJECTION_RULE_VERSION,
        generation: h.generation,
        initialComplete: !!h.initial_complete,
        pendingCount: pending().length,
        publishedAt: h.published_at,
        lastError: h.last_error,
      };
    },
    capturePending(): ProjectionCapture {
      db.exec("BEGIN");
      try {
        const h = check();
        const versions = pending();
        const items = versions.map((v): Item => {
          const rows = db
            .prepare(
              `SELECT e.*,i.symbol,i.name,i.market FROM executions e JOIN instruments i ON i.id=e.instrument_id WHERE e.trade_nature='simulation' AND e.simulation_run_id=? AND e.account IS ? AND e.instrument_id=? ORDER BY e.simulation_run_id,e.account,e.instrument_id,e.executed_at,e.id`,
            )
            .all(
              v.run_id,
              JSON.parse(v.account),
              v.instrument_id,
            ) as unknown as Raw[];
          const batches = db
            .prepare(
              `SELECT id,record_count,reconciliation_json FROM import_batches WHERE CASE WHEN json_valid(reconciliation_json) THEN json_extract(reconciliation_json,'$.simulationRunId') END = ?`,
            )
            .all(v.run_id) as unknown as Batch[];
          const built = buildBusinessPracticeModels(rows, batches)[0] ?? null;
          const valued = built
            ? applyPracticeEndingValuation(db, built, rows)
            : null;
          const dated = valued
            ? withPracticeDate(db, valued, {
                runId: v.run_id,
                account: JSON.parse(v.account) as string,
                instrumentId: v.instrument_id,
              })
            : null;
          const model = dated
            ? withPracticeCapital(db, dated, rows)
            : null;
          return {
            ...v,
            // Empty scopes are tombstones, not invalid practices.
            ...(!model && rows.length ? { issue: rows[0].account?.trim() ? "date" : "account" } : {}),
            model,
          };
        });
        db.exec("COMMIT");
        return {
          instance: h.instance,
          generation: h.generation,
          ruleVersion: BUSINESS_PROJECTION_RULE_VERSION,
          items,
        };
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    publish(
      capture: ProjectionCapture,
    ): "published" | "stale" | "already-published" {
      db.exec("BEGIN IMMEDIATE");
      try {
        const h = check();
        const current = pending();
        if (
          !matchesBusinessProjectionIdentity(capture, h) ||
          !sameBusinessProjectionVersions(current, capture.items)
        ) {
          const exact =
            matchesBusinessProjectionIdentity(capture, h) &&
            current.length === 0 &&
            capture.items.length > 0 &&
            capture.items.every((item) => {
              const v = db
                .prepare(
                  "SELECT version,dirty FROM library_projection_versions WHERE run_id=? AND account=? AND instrument_id=?",
                )
                .get(item.run_id, item.account, item.instrument_id) as
                | { version: number; dirty: number }
                | undefined;
              return v?.version === item.version && v.dirty === 0;
            });
          db.exec("ROLLBACK");
          return exact ? "already-published" : "stale";
        }
        if (!matchesBusinessProjectionFence(capture, h)) {
          db.exec("ROLLBACK");
          return "stale";
        }
        // Date overlays and stable ordinals are written only after the same
        // pending-version fence used by the projection itself is validated.
        for (const item of capture.items) {
          if (item.model) {
            item.model = materializePracticeDate(db, item.model, {
              runId: item.run_id,
              account: JSON.parse(item.account) as string,
              instrumentId: item.instrument_id,
            });
          }
        }
        const prepared = capture.items.map((item) => ({
          ...item,
          json: item.model
            ? JSON.stringify({
                row: item.model.row,
                gross: item.model.gross,
                fees: item.model.fees,
                openFees: item.model.openFees,
                endTradingDate: item.model.endTradingDate,
                endValuation: item.model.endValuation,
                unrealizedGross: item.model.unrealizedGross,
                source: item.model.source,
                capital: item.model.capital,
              })
            : null,
          pairs: item.model?.pairs.map((p) => JSON.stringify(p)) ?? [],
        }));
        const setValuationDependency = db.prepare(`
          INSERT INTO library_projection_valuation_dependencies
            (run_id,account,instrument_id,end_trading_date,currency)
          VALUES (?,?,?,?,?)
          ON CONFLICT(run_id,account,instrument_id) DO UPDATE SET
            end_trading_date=excluded.end_trading_date,
            currency=excluded.currency
        `);
        const clearValuationDependency = db.prepare(`
          DELETE FROM library_projection_valuation_dependencies
          WHERE run_id=? AND account=? AND instrument_id=?
        `);
        for (const item of capture.items) {
          const model = item.model;
          // Only valued or quote-pending open practices have an ending date.
          if (model?.endTradingDate && model.gross.state === "known") {
            const currency = model.gross.value.currency;
            const captured = model.endValuation?.state === "known" ? model.endValuation.value.price : null;
            // A candle can arrive before the first dependency is published.
            // Check it under the write lock before committing any snapshot.
            if (captured !== readEndingClose(db, item.instrument_id, model.endTradingDate, currency)) {
              db.exec("ROLLBACK");
              return "stale";
            }
            setValuationDependency.run(
              item.run_id, item.account, item.instrument_id,
              model.endTradingDate, currency,
            );
          } else {
            clearValuationDependency.run(item.run_id, item.account, item.instrument_id);
          }
        }
        if (!current.length && h.initial_complete) {
          db.exec("ROLLBACK");
          return "already-published";
        }
        const del = db.prepare(
          "DELETE FROM library_projection_practices WHERE run_id=? AND account=? AND instrument_id=?",
        );
        const delPairs = db.prepare(
          "DELETE FROM library_projection_pairs WHERE run_id=? AND account=? AND instrument_id=?",
        );
        const clearIssue = db.prepare(
          "DELETE FROM library_projection_issues WHERE run_id=? AND account=? AND instrument_id=?",
        );
        const recordIssue = db.prepare(
          "INSERT INTO library_projection_issues VALUES (?,?,?,?)",
        );
        const ins = db.prepare(
          "INSERT INTO library_projection_practices VALUES (?,?,?,?,?,?,?,?,?,?)",
        );
        const pair = db.prepare(
          "INSERT INTO library_projection_pairs VALUES (?,?,?,?,?)",
        );
        for (const item of prepared) {
          const args = [item.run_id, item.account, item.instrument_id] as const;
          del.run(...args);
          delPairs.run(...args);
          clearIssue.run(...args);
          if (item.issue) recordIssue.run(...args, item.issue);
          if (item.model) {
            const r = item.model.row;
            ins.run(
              ...args,
              r.key.practiceId,
              r.practiceDate,
              r.instrument.market,
              [
                r.instrument.id,
                r.instrument.name,
                r.instrument.symbol,
                r.account.label,
              ]
                .join(" ")
                .toLowerCase(),
              r.net.state === "known" ? r.net.value.amount : null,
              r.net.state === "known" ? r.net.value.currency : null,
              item.json,
            );
            item.pairs.forEach((p, i) => pair.run(...args, i, p));
          }
          db.prepare(
            "UPDATE library_projection_versions SET dirty=0 WHERE run_id=? AND account=? AND instrument_id=?",
          ).run(...args);
        }
        db.prepare(
          "UPDATE library_projection_head SET generation=generation+1,initial_complete=1,published_at=?,last_error=NULL WHERE id=1",
        ).run(new Date().toISOString());
        db.exec("COMMIT");
        return "published";
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    recordFailure(message: string) {
      check();
      const result = db.prepare(
        "UPDATE library_projection_head SET last_error=? WHERE id=1 AND rule_version=?",
      ).run(message, BUSINESS_PROJECTION_RULE_VERSION);
      if (Number(result.changes) !== 1) {
        throw new Error("Unsupported library projection rule version");
      }
    },
  };
}
