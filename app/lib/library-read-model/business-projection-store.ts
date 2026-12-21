import type { DatabaseSync } from "node:sqlite";
import {
  buildBusinessPracticeModels,
  type Raw,
  type Batch,
  type Model,
} from "./business-practice-builder";
import { withPracticeCapital } from "./practice-capital";

type Version = {
  run_id: string;
  account: string;
  instrument_id: string;
  version: number;
};
export type ProjectionSummary = Omit<Model, "pairs">;
type Item = Version & { model: Model | null; issue?: "account" | "date" };
export type ProjectionCapture = {
  instance: string;
  generation: number;
  ruleVersion: number;
  items: Item[];
};
const RULE = 2;
export function createBusinessProjectionStore(db: DatabaseSync) {
  const head = () =>
    db.prepare("SELECT * FROM library_projection_head WHERE id=1").get() as {
      instance: string;
      rule_version: number;
      generation: number;
      initial_complete: number;
      published_at: string | null;
      last_error: string | null;
    };
  const pending = () =>
    db
      .prepare(
        "SELECT run_id,account,instrument_id,version FROM library_projection_versions WHERE dirty=1 ORDER BY run_id,account,instrument_id",
      )
      .all() as Version[];
  const check = () => {
    const h = head();
    if (!h || h.rule_version !== RULE)
      throw new Error("Unsupported library projection rule version");
    return h;
  };
  return {
    status() {
      const h = check();
      return {
        instance: h.instance,
        ruleVersion: h.rule_version,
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
          const model = buildBusinessPracticeModels(rows, batches)[0] ?? null;
          return {
            ...v,
            // Empty scopes are tombstones, not invalid practices.
            ...(!model && rows.length ? { issue: rows[0].account?.trim() ? "date" : "account" } : {}),
            model: model ? withPracticeCapital(db, model, rows) : null,
          };
        });
        db.exec("COMMIT");
        return {
          instance: h.instance,
          generation: h.generation,
          ruleVersion: h.rule_version,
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
      const prepared = capture.items.map((item) => ({
        ...item,
        json: item.model
          ? JSON.stringify({
              row: item.model.row,
              gross: item.model.gross,
              fees: item.model.fees,
              openFees: item.model.openFees,
              source: item.model.source,
              capital: item.model.capital,
            })
          : null,
        pairs: item.model?.pairs.map((p) => JSON.stringify(p)) ?? [],
      }));
      db.exec("BEGIN IMMEDIATE");
      try {
        const h = check();
        const current = pending();
        if (
          h.instance !== capture.instance ||
          h.rule_version !== capture.ruleVersion ||
          JSON.stringify(current) !==
            JSON.stringify(
              capture.items.map(
                ({ run_id, account, instrument_id, version }) => ({
                  run_id,
                  account,
                  instrument_id,
                  version,
                }),
              ),
            )
        ) {
          const exact =
            h.instance === capture.instance &&
            h.rule_version === capture.ruleVersion &&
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
        if (h.generation !== capture.generation) {
          db.exec("ROLLBACK");
          return "stale";
        }
        if (!current.length && h.initial_complete) {
          db.exec("ROLLBACK");
          return "already-published";
        }
        const buckets = new Set<string>();
        const old = db.prepare(
          "SELECT account,instrument_id,practice_date FROM library_projection_practices WHERE run_id=? AND account=? AND instrument_id=?",
        );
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
          const previous = old.get(...args) as
            | { account: string; instrument_id: string; practice_date: string }
            | undefined;
          if (previous)
            buckets.add(
              JSON.stringify([
                previous.account,
                previous.instrument_id,
                previous.practice_date,
              ]),
            );
          del.run(...args);
          delPairs.run(...args);
          clearIssue.run(...args);
          if (item.issue) recordIssue.run(...args, item.issue);
          if (item.model) {
            const r = item.model.row;
            buckets.add(
              JSON.stringify([item.account, r.instrument.id, r.practiceDate]),
            );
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
        const bucketQuery = db.prepare(
          "SELECT run_id,account,instrument_id,practice_id,model_json FROM library_projection_practices WHERE account=? AND instrument_id=? AND practice_date=?",
        );
        const update = db.prepare(
          "UPDATE library_projection_practices SET model_json=? WHERE run_id=? AND account=? AND instrument_id=?",
        );
        for (const bucket of buckets) {
          const args = JSON.parse(bucket) as [string, string, string];
          const entries = bucketQuery.all(...args) as {
            run_id: string;
            account: string;
            instrument_id: string;
            practice_id: string;
            model_json: string;
          }[];
          entries.sort((a, b) => a.practice_id.localeCompare(b.practice_id));
          entries.forEach((e, i) => {
            const model = JSON.parse(e.model_json) as ProjectionSummary;
            model.row.sequence = i + 1;
            update.run(
              JSON.stringify(model),
              e.run_id,
              e.account,
              e.instrument_id,
            );
          });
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
      db.prepare(
        "UPDATE library_projection_head SET last_error=? WHERE id=1",
      ).run(message);
    },
  };
}
