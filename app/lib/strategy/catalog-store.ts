import "server-only";
import { validateMethod } from "./catalog-evaluate";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withSqliteTransaction } from "../../../db/sqlite";
import { ApiBadRequestError, ApiConflictError } from "../http";
import {
  packageKinds,
  type Catalog,
  type CatalogResult,
  type Management,
  type ManagementCommand,
  type Method,
  type SaveMethod,
} from "../contracts/strategy-catalog";
import { builtInMethods, rulePackages } from "./catalog-packages";

function requireValid(value: unknown, message = "策略库请求无效"): asserts value {
  if (!value) throw new ApiBadRequestError(message);
}
function fields(value: unknown, keys: string[]) {
  requireValid(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => keys.includes(k)),
  );
}
function bounded(s: unknown, n: number): s is string {
  return typeof s === "string" && s.length <= n;
}
function conflict(): never {
  throw new ApiConflictError("版本冲突，请重新读取后核对修改");
}
type Preferences = Record<string, Management>;
function state(db: DatabaseSync) {
  const row = db.prepare("select revision,preferences from strategy_catalog_state where id=1").get()!;
  return { revision: Number(row.revision), preferences: JSON.parse(String(row.preferences)) as Preferences };
}

function read(db: DatabaseSync): Catalog {
  const { revision, preferences } = state(db);
  const counts = new Map<string, Set<string>>();
  function count(key: string, id: string) {
    const set = counts.get(key) ?? new Set<string>();
    set.add(id);
    counts.set(key, set);
  }
  // One experiment may contain several groups using the same rule.
  for (const row of db
    .prepare("select config_json from strategy_research_runs where json_type(config_json,'$.method')='object'")
    .iterate()) {
    const { method, experiment } = JSON.parse(String(row.config_json)) as { method: Method; experiment: string };
    count(method.id + "@" + method.version, experiment);
    for (const k of packageKinds) count("locked:" + method.slots[k].id, experiment);
  }
  const saved = db.prepare("select payload from strategy_catalog_methods order by version desc").all();
  const methods = [...saved.map((r) => JSON.parse(String(r.payload)) as Method), ...builtInMethods].map((m) => ({
    ...m,
    experiments: counts.get(m.id + "@" + m.version)?.size ?? 0,
  }));
  const seen = new Set<string>();
  for (const method of methods) {
    const historical = seen.has(method.id);
    seen.add(method.id);
    for (const kind of packageKinds) {
      const s = method.slots[kind];
      if (historical) count("history:" + s.id, method.id + "@" + method.version);
      else {
        count("latest:" + s.id, method.id);
        count(s.id + "@" + s.version, method.id);
      }
    }
  }
  const groups = Map.groupBy(rulePackages, (p) => p.id);
  const packages = Array.from(groups.values(), (versions, order) => {
    const p = versions[0],
      id = p.id;
    const prefs = preferences[id] ?? { order, pinned: false, archived: false, tags: [], note: "" };
    return {
      ...p,
      ...prefs,
      versions,
      references: {
        latest: counts.get("latest:" + id)?.size ?? 0,
        current: counts.get(id + "@" + p.version)?.size ?? 0,
        historical: counts.get("history:" + id)?.size ?? 0,
        experiments: counts.get("locked:" + id)?.size ?? 0,
      },
    };
  });
  return { revision, methods, packages };
}

export function readCatalog(db: DatabaseSync) {
  if (db.isTransaction) return read(db);
  db.exec("begin");
  try {
    const result = read(db);
    db.exec("commit");
    return result;
  } catch (e) {
    if (db.isTransaction) db.exec("rollback");
    throw e;
  }
}
function manage(c: Catalog, cmd: ManagementCommand): Preferences {
  if (cmd.type === "manage") {
    fields(cmd, ["type", "id", "changes"]);
    const p = c.packages.find((x) => x.id === cmd.id),
      a = cmd.changes;
    fields(a, ["pinned", "tags", "note", "archived"]);
    requireValid(p && Object.keys(a).length);
    if (a.tags !== undefined) {
      requireValid(
        Array.isArray(a.tags) &&
          a.tags.length <= 20 &&
          a.tags.every((t) => bounded(t, 32) && t.trim() === t && t && !/[、,，]/.test(t)),
        "标签最多20个，每个1至32字",
      );
      p.tags = [...new Set(a.tags)];
    }
    if (a.note !== undefined) {
      requireValid(bounded(a.note, 1000), "备注最多1000字");
      p.note = a.note;
    }
    if (a.archived !== undefined) {
      requireValid(typeof a.archived === "boolean" && a.pinned === undefined && a.archived !== p.archived);
      p.archived = a.archived;
      p.pinned = false;
      if (!p.archived) p.order = 1 + Math.max(...c.packages.filter((x) => x.kind === p.kind).map((x) => x.order));
    }
    if (a.pinned !== undefined) {
      requireValid(typeof a.pinned === "boolean" && !p.archived);
      p.pinned = a.pinned;
    }
  } else {
    fields(cmd, ["type", "kind", "ids"]);
    const live = c.packages.filter((p) => p.kind === cmd.kind && !p.archived);
    requireValid(
      cmd.type === "sort" &&
        live.length &&
        Array.isArray(cmd.ids) &&
        new Set(cmd.ids).size === live.length &&
        cmd.ids.length === live.length,
    );
    const pins = live.filter((x) => x.pinned).length;
    cmd.ids.forEach((id, i) => {
      const p = live.find((x) => x.id === id);
      requireValid(p && p.pinned === i < pins, "仅能在同组内排序");
      p.order = i;
    });
  }
  return Object.fromEntries(
    c.packages.map(({ id, pinned, archived, tags, note, order }) => [id, { pinned, archived, tags, note, order }]),
  );
}

function compose(c: Catalog, cmd: SaveMethod): Method {
  fields(cmd, ["type", "base", "mode", "key", "draft", "keepArchived"]);
  const { base, draft: d, mode } = cmd;
  requireValid(["create", "copy", "update"].includes(mode) && typeof cmd.keepArchived === "boolean");
  if (base !== undefined) fields(base, ["id", "version"]);
  const original = c.methods.find((m) => m.id === base?.id && m.version === base.version);
  requireValid(mode === "create" ? base === undefined : original, "来源版本不存在");
  if (mode === "update" && c.methods.find((m) => m.id === base!.id) !== original) conflict();
  fields(d, ["name", "description", "quantity", "rebalance", "slots"]);
  requireValid(
    bounded(d.name, 80) && d.name.trim() && bounded(d.description, 1000),
    "请填写名称（最多80字），说明最多1000字",
  );
  requireValid(
    Number.isSafeInteger(d.quantity) &&
      d.quantity > 0 &&
      d.quantity <= 1000000 &&
      d.quantity % 100 === 0 &&
      ["daily", "hold"].includes(d.rebalance),
    "数量须为整手，最多100万股",
  );
  fields(d.slots, packageKinds);
  const packages = {} as Method["packages"];
  for (const kind of packageKinds) {
    const s = d.slots[kind];
    fields(s, ["id", "version", "preset", "value"]);
    const p = c.packages.find((x) => x.kind === kind && x.id === s.id);
    const v = p?.versions.find((x) => x.version === s.version);
    requireValid(
      p && v && v.semantics && v.compatibility === "sample-v1" && v.market === "CN-SH",
      "缺少可执行的兼容版本",
    );
    const prior = original?.slots[kind];
    if (p.archived && !(cmd.keepArchived && prior?.id === s.id && prior.version === s.version))
      throw new ApiConflictError("包已归档，请恢复、替换或确认沿用原版本");
    requireValid(
      typeof s.preset === "string" &&
        Object.hasOwn(v.presets, s.preset) &&
        Number.isFinite(s.value) &&
        s.value >= v.min &&
        s.value <= v.max,
      "预设或有效参数超出允许范围",
    );
    packages[kind] = v;
  }
  return {
    ...d,
    name: d.name.trim(),
    id: mode === "update" ? base!.id : randomUUID(),
    version: mode === "update" ? base!.version + 1 : 1,
    source: "我的策略",
    sourceVersion: base,
    packages,
    experiments: 0,
    publishedAt: new Date().toISOString(),
  };
}
export function mutateCatalog(db: DatabaseSync, expected: unknown, command: unknown): CatalogResult {
  requireValid(Number.isSafeInteger(expected) && command && typeof command === "object");
  const cmd = command as SaveMethod | ManagementCommand;
  return withSqliteTransaction(db, () => {
    const c = read(db);
    if (cmd.type === "save") {
      requireValid(bounded(cmd.key, 128) && cmd.key.trim());
      const prior = db
        .prepare("select request_json,payload from strategy_catalog_methods where request_key=?")
        .get(cmd.key);
      if (prior) {
        if (prior.request_json !== JSON.stringify(cmd)) conflict();
        return { catalog: c, saved: JSON.parse(String(prior.payload)) };
      }
    }
    if (c.revision !== expected) conflict();
    let saved: Method | undefined;
    if (cmd.type === "save") {
      saved = compose(c, cmd);
      try {
        validateMethod(saved);
      } catch {
        throw new ApiBadRequestError("策略版本或执行语义不兼容");
      }
      db.prepare("insert into strategy_catalog_methods values(?,?,?,?,?)").run(
        saved.id,
        saved.version,
        JSON.stringify(saved),
        cmd.key,
        JSON.stringify(cmd),
      );
      db.exec("update strategy_catalog_state set revision=revision+1");
    } else {
      db.prepare("update strategy_catalog_state set revision=revision+1,preferences=?").run(
        JSON.stringify(manage(c, cmd)),
      );
    }
    return { catalog: read(db), saved };
  });
}

// Read one immutable version without pulling mutable preferences or counts into the ledger.
export function resolveMethod(db: DatabaseSync, key: string): Method {
  const parts = /^catalog:([a-z0-9-]+)@([1-9]\d*)$/.exec(key);
  requireValid(parts, "缺少确切策略版本");
  const [, id, v] = parts;
  const version = Number(v);
  requireValid(Number.isSafeInteger(version));
  const row = db.prepare("select payload from strategy_catalog_methods where id=? and version=?").get(id, version);
  const method: Method | undefined = row
    ? JSON.parse(String(row.payload))
    : builtInMethods.find((m) => m.id === id && m.version === version);
  requireValid(method, "策略版本不存在");
  validateMethod(method);
  return { ...method, experiments: null };
}
