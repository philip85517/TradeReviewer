import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { withSqliteTransaction } from "../../../db/sqlite";
import { ApiBadRequestError, ApiConflictError } from "../http";
import type {
  Replay,
  ReplayDay,
  ReplayDelta,
  ResultSnapshot,
  ReplayProgress,
  ReplayRequest,
  ReplaySeen,
  ReplaySource,
} from "../contracts/strategy-replay";
import type { Preview } from "../contracts/strategy-experiments";
import { ledgerSnapshot } from "./research-snapshot";
import { readResearch, stepResearch } from "./research-service";

type Cursor = Pick<ReplayProgress, "view" | "failure"> & { event?: number };
type Pending = { key: string; source: ReplaySource; expected: number; started: number };
type Session = {
  id: string;
  ids: string[];
  preview: Preview;
  version: number;
  group: number;
  cursors: Cursor[];
  pending?: Pending;
};
function check(ok: unknown, message = "回放请求参数无效"): asserts ok {
  if (!ok) throw new ApiBadRequestError(message);
}
function conflict(): never {
  throw new ApiConflictError("回放进度冲突，请重新打开实验后核对。");
}
function index(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

export function replaySeen(db: DatabaseSync, id: string): ReplaySeen | null {
  const row = db
    .prepare(
      "select date, seen_at as at,source from strategy_replay_seen where experiment=? order by date desc, seen_at asc limit 1",
    )
    .get(id);
  return (row as ReplaySeen | undefined) ?? null;
}
export function inheritReplaySeen(db: DatabaseSync, fromId: string, toId: string) {
  check(db.isTransaction && fromId !== toId);
  check(db.prepare("select 1 from strategy_experiments where id=?").get(fromId), "复制来源已不存在");
  const seen = replaySeen(db, fromId);
  if (seen)
    db.prepare("insert into strategy_replay_seen values (?,?,?,?,?,?)").run(
      toId,
      "",
      seen.date,
      "copy",
      new Date().toISOString(),
      fromId,
    );
}
export function replaySummary(db: DatabaseSync, id: string) {
  const row = db.prepare("select selected, cursors from strategy_replay_views where experiment=?").get(id);
  if (!row) return;
  const group = Number(row.selected);
  const cursors: Cursor[] = JSON.parse(String(row.cursors));
  const failure = cursors
    .flatMap(({ failure }, i) => (failure ? [`组合 ${i + 1} · ${failure.date} · ${failure.reason}`] : []))
    .join("；");
  return { group, view: cursors[group]?.view, failure: failure || undefined };
}
function load(db: DatabaseSync, id: string): Session {
  const row = db
    .prepare(
      `select receipt, version, selected, cursors, pending from strategy_experiments
    left join strategy_replay_views on experiment=id where id=?`,
    )
    .get(id);
  check(row?.receipt, "找不到已确认的实验");
  const { ids, preview } = JSON.parse(String(row.receipt)) as Pick<Session, "ids" | "preview">;
  return {
    id,
    ids,
    preview,
    version: Number(row.version),
    group: Number(row.selected),
    cursors: row.cursors ? JSON.parse(String(row.cursors)) : ids.map(() => ({ view: 0 })),
    pending: row.pending ? JSON.parse(String(row.pending)) : undefined,
  };
}
function save(db: DatabaseSync, s: Session) {
  db.prepare(
    `insert into strategy_replay_views values(?,?,?,?,?) on conflict(experiment) do update set
    version=excluded.version, selected=excluded.selected,cursors=excluded.cursors,pending=excluded.pending`,
  ).run(s.id, s.version, s.group, JSON.stringify(s.cursors), s.pending ? JSON.stringify(s.pending) : null);
}
function progress(db: DatabaseSync, s: Session) {
  const groups = s.ids.map((id, i) => {
    const { revision, date } = readResearch(db, id);
    const { view, failure } = s.cursors[i];
    return { revision, date, view, ...(failure ? { failure } : {}) };
  });
  return { groups, common: Math.min(...groups.map((g) => g.revision)) };
}
function project(db: DatabaseSync, s: Session, appendFrom?: number): Replay | ReplayDelta {
  const { id, group, version } = s;
  const { view, event } = s.cursors[group];
  const { groups, common } = progress(db, s);
  check(view <= groups[group].revision);
  const projection = { id, group, version, event, progress: groups, common, seen: replaySeen(db, id) };
  const snapshot = ledgerSnapshot(db, s.preview.snapshot);
  if (
    appendFrom !== undefined &&
    view === appendFrom + 1 &&
    groups.every((g) => g.revision === view && !g.failure) &&
    snapshot.appendOnlyBars
  ) {
    const days = committedDays(db, s.ids[group], view, view);
    const day = days[0];
    if (
      day.revision === view &&
      day.date === s.preview.window.dates[appendFrom] &&
      day.at.startsWith(day.date + "T") &&
      day.at === snapshot.day(view).at
    ) {
      const bars = visibleBars(snapshot, day.at, 1);
      return { ...projection, days, bars, appendFrom };
    }
  }
  const days = committedDays(db, s.ids[group], view);
  const bars = visibleBars(snapshot, days[view].at);
  return { ...projection, days, bars };
}
function expose(db: DatabaseSync, s: Session, key: string, source: ReplaySeen["source"]) {
  const view = s.cursors[s.group].view;
  if (view > 0)
    db.prepare("insert into strategy_replay_seen values(?,?,?,?,?,null)").run(
      s.id,
      key,
      s.preview.window.dates[view - 1],
      source,
      new Date().toISOString(),
    );
}
function finish(db: DatabaseSync, s: Session, errors: string[]) {
  const { expected, key, source } = s.pending!;
  const { groups, common } = progress(db, s);
  const date = s.preview.window.dates[expected];
  groups.forEach(({ revision }, i) => {
    const cursor = s.cursors[i];
    if (revision === expected) cursor.failure = { date, reason: errors[i] ?? "推进中断，请重试该日" };
    else delete cursor.failure;
    if (common > expected && (s.group === i || (cursor.view === expected && cursor.event === undefined)))
      s.cursors[i] = { view: common };
  });
  if (common > expected) expose(db, s, key, source);
  delete s.pending;
  save(db, s);
}

function parse(input: unknown) {
  const r = input as ReplayRequest;
  check(r && typeof r.id === "string" && /^[0-9a-f-]{36}$/.test(r.id));
  check(["open", "step", "view", "group", "nextFill"].includes(r.action));
  const allowed = ["action", "id"];
  if (r.action !== "open") {
    allowed.push("version", "key", "group");
    check(
      index(r.version) && index(r.group) && typeof r.key === "string" && r.key.trim() && r.key.length <= 128,
    );
  }
  if (r.action === "step") {
    allowed.push("expected", "source");
    check(
      index(r.expected) &&
        typeof r.source === "string" &&
        ["step", "target", "retry", "play"].includes(r.source),
    );
  }
  if (r.action === "view") {
    allowed.push("revision", "event");
    check(index(r.revision) && (r.event === undefined || index(r.event)));
  }
  check(Object.keys(r).every((k) => allowed.includes(k)));
  return r;
}
function prepare(db: DatabaseSync, r: ReplayRequest): { session: Session; continuous: boolean } | Replay {
  const s = load(db, r.id);
  if (s.pending) {
    // The reservation crosses separate ledger transactions. A completed day
    // can be recovered immediately, even if the process died before saving V.
    // Never run a missing group's transaction from open or a stale retry.
    if (progress(db, s).common === s.pending.expected && Date.now() - s.pending.started < 10_000)
      throw new ApiConflictError("本日仍在推进，请稍后重新打开。");
    finish(db, s, []);
  }
  if (r.action === "open") return project(db, s);
  const key = r.key!,
    group = r.group!;
  const payload = JSON.stringify(r, Object.keys(r).sort());
  const prior = db
    .prepare("select payload from strategy_replay_requests where experiment=? and request_key=?")
    .get(s.id, key);
  if (prior) {
    if (prior.payload !== payload) conflict();
    return project(db, s);
  }
  if (s.version !== r.version || (r.action !== "group" && r.action !== "view" && s.group !== group))
    conflict();
  check(group < s.ids.length);
  const { groups, common } = progress(db, s);
  const synchronized = groups.every((g) => g.revision === common && !g.failure);
  const cursor = s.cursors[group],
    current = groups[group].revision;
  db.prepare("insert into strategy_replay_requests values(?,?,?)").run(s.id, key, payload);
  s.version++;
  if (r.action === "step") {
    if (common !== r.expected) conflict();
    check(common < s.preview.window.dates.length, "已到最后完整交易日");
    check((r.source === "retry") === s.cursors.some((c) => c.failure), "请按当前状态选择重试或推进");
    check(cursor.view === current || (r.source === "retry" && cursor.view === common), "请先返回最新交易日");
    s.pending = { key, source: r.source!, expected: common, started: Date.now() };
    save(db, s);
    return { session: s, continuous: synchronized };
  }
  if (r.action === "nextFill") {
    // Resolve only on explicit navigation. No future event dates in a historical projection.
    const row = db
      .prepare(
        `select revision, json_array_length(state_json,'$.book.fills') as fills
        from strategy_research_days where run_id=? and revision between ? and ?
        and json_array_length(state_json,'$.book.fills') > (case when revision=? then ? else 0 end)
        order by revision limit 1`,
      )
      .get(s.ids[group], cursor.view, current, cursor.view, (cursor.event ?? -1) + 1);
    if (!row) {
      save(db, s);
      return { ...project(db, s), notice: "已展开范围内没有下一笔成交" };
    }
    const view = Number(row.revision);
    s.cursors[group] = {
      view,
      event: view === cursor.view ? (cursor.event ?? -1) + 1 : 0,
      failure: cursor.failure,
    };
  } else if (r.action === "group") {
    if (synchronized && group !== s.group) s.cursors[group] = { view: s.cursors[s.group].view };
    else if (current > common && cursor.view < current) s.cursors[group] = { view: current };
    s.group = group;
  } else {
    const view = r.revision!;
    if (group !== s.group) {
      check(view <= common, "跨组合定位不能越过共同进度");
      s.group = group;
    }
    check(view <= current, "不可查看尚未提交的交易日");
    if (r.event !== undefined)
      check(r.event < readResearch(db, s.ids[group], view).book.fills.length, "该日无此成交");
    s.cursors[group] = { view, event: r.event, failure: cursor.failure };
  }
  expose(db, s, key, r.action === "nextFill" ? "view" : r.action);
  save(db, s);
  return project(db, s);
}

export function replay(db: DatabaseSync, input: unknown, format?: string | null): Replay | ReplayDelta {
  const r = parse(input);
  const result = withSqliteTransaction(db, () => prepare(db, r));
  if ("days" in result) return result;
  // Each call owns an independent ledger transaction. A failed group cannot roll back a peer.
  const { session, continuous } = result;
  const { key, expected, source } = session.pending!;
  const appendFrom = format === "append-v1" && source === "target" && continuous ? expected : undefined;
  const errors: string[] = [];
  session.ids.forEach((id, i) => {
    if (readResearch(db, id).revision > expected) return;
    if (load(db, r.id).pending?.key !== key) conflict();
    try {
      stepResearch(db, id, expected, key);
    } catch (error) {
      errors[i] =
        error instanceof Error && /history|quote|market data/i.test(error.message)
          ? "交易或行情资料不完整，请检查锁定数据"
          : "当日计算或保存失败，未提交该组，请重试";
    }
  });
  return withSqliteTransaction(db, () => {
    const s = load(db, r.id);
    if (!s.pending && s.version === session.version) return project(db, s);
    if (s.pending?.key !== key) conflict();
    finish(db, s, errors);
    return project(db, s, appendFrom);
  });
}

function committedDays(db: DatabaseSync, run: string, view: number, from = 0) {
  const precision = db
    .prepare("select json_extract(config_json, '$.model.amountPrecision') as digits from strategy_research_runs where id=?")
    .get(run)?.digits;
  check(precision === null || precision === 40, "无法识别账本金额精度");
  if (from > 0) {
    const row = db
      .prepare("select count(*) n from strategy_research_days where run_id=? and revision<?")
      .get(run, from);
    check(row?.n === from, "回放账本不完整");
  }
  const days: ReplayDay[] = db
    .prepare("select state_json from strategy_research_days where run_id=? and revision between ? and ? order by revision")
    .all(run, from, view)
    .map((row) => JSON.parse(String(row.state_json)));
  check(days.length === view - from + 1, "回放账本不完整");
  if (precision === 40) for (const day of days) day.amountPrecision = precision;
  return days;
}
function visibleBars(snapshot: ReturnType<typeof ledgerSnapshot>, at: string, limit?: number) {
  const visible = snapshot.view(at, limit);
  const bars = Object.fromEntries(
    Object.entries(visible).map(([symbol, { series }]) => [
      symbol,
      series.flatMap(({ date, open, high, low, close, weekEnd }) =>
        open && high ? [{ date, open, high, low, close, weekEnd }] : [],
      ),
    ]),
  );
  return bars;
}

// Reports never complete pending steps, advance a cursor or expose a peer's unobserved day.
export function resultSnapshot(db: DatabaseSync, id: string): ResultSnapshot {
  return withSqliteTransaction(db, () => {
    const s = load(db, id);
    if (s.pending) throw new ApiConflictError("进度待确认，请先回到观察核对。");
    const { groups: progressRows, common } = progress(db, s);
    const seen = replaySeen(db, id);
    check(!common || (seen && seen.date >= s.preview.window.dates[common - 1]), "请先回到观察核对已看范围");
    const groups = s.ids.map((run) => committedDays(db, run, common));
    return {
      id,
      version: s.version,
      common,
      seen,
      progress: progressRows,
      groups,
      bars: visibleBars(ledgerSnapshot(db, s.preview.snapshot), groups[0][common].at),
    };
  });
}
