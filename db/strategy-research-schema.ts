// Research is isolated from both original trades and the V41 demo ledger.
export const STRATEGY_RESEARCH_V43 = `
  create table strategy_research_snapshots (
    id text primary key not null,
    payload_json text not null check(json_valid(payload_json))
  ) strict;
  create trigger strategy_research_snapshot_fixed before update on strategy_research_snapshots
    begin select raise(abort,'immutable research snapshot'); end;
  create trigger strategy_research_snapshot_retained before delete on strategy_research_snapshots
    begin select raise(abort,'immutable research snapshot'); end;

  create table strategy_research_runs (
    id text primary key not null,
    snapshot_id text not null references strategy_research_snapshots(id),
    config_json text not null check(json_valid(config_json)),
    revision integer not null default 0 check(revision >= 0)
  ) strict;
  create table strategy_research_days (
    run_id text not null references strategy_research_runs(id),
    revision integer not null check(revision >= 0),
    trading_date text not null,
    request_key text not null,
    state_json text not null check(json_valid(state_json)),
    primary key(run_id, revision),
    unique(run_id, trading_date),
    unique(run_id, request_key)
  ) strict;
`;

// REPLACE can bypass delete triggers when recursive_triggers is off.
export const STRATEGY_RESEARCH_V44 = `
  create trigger strategy_snapshot_no_replace before insert on strategy_research_snapshots
    when exists(select 1 from strategy_research_snapshots where id=new.id and payload_json<>new.payload_json)
    begin select raise(abort,'immutable research snapshot'); end;
  create trigger strategy_run_no_replace before insert on strategy_research_runs
    when exists(select 1 from strategy_research_runs where id=new.id)
    begin select raise(abort,'immutable research configuration'); end;
  create trigger strategy_run_progress before update on strategy_research_runs
    when old.id<>new.id or old.snapshot_id<>new.snapshot_id or old.config_json<>new.config_json
      or new.revision<>old.revision+1
      or not exists(select 1 from strategy_research_days where run_id=old.id and revision=new.revision)
    begin select raise(abort,'invalid research checkpoint'); end;
  create trigger strategy_day_no_replace before insert on strategy_research_days
    when exists(select 1 from strategy_research_days where run_id=new.run_id and
      (revision=new.revision or trading_date=new.trading_date or request_key=new.request_key))
    begin select raise(abort,'immutable research receipt'); end;
  create trigger strategy_day_fixed before update on strategy_research_days
    begin select raise(abort,'immutable research day'); end;
  create trigger strategy_day_retained before delete on strategy_research_days
    begin select raise(abort,'immutable research day'); end;
`;
