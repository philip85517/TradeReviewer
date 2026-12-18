const validScope = (prefix: string) => `${prefix}.instrument_id is not null and length(trim(${prefix}.instrument_id)) > 0`;
const addScope = (prefix: string) => `insert into recall_evidence_scopes(account,instrument,version,status) select coalesce(${prefix}.account,''),${prefix}.instrument_id,0,'dirty' where ${validScope(prefix)} and not exists (select 1 from recall_evidence_scopes where account=coalesce(${prefix}.account,'') and instrument=${prefix}.instrument_id);`;
const bump = `select case when (select facts_version from recall_evidence_head where id=1) >= 9007199254740991 then raise(abort,'recall evidence version overflow') end; update recall_evidence_head set facts_version=facts_version+1 where id=1;`;
const trigger = (name: string, table: string, action: string, body: string, when = '') => `create trigger ${name} after ${action} on ${table} ${when} begin ${body} end;`;
export const RECALL_EVIDENCE_SCHEMA = `
create table recall_evidence_head(id integer primary key check(id=1),instance text not null check(length(instance)>0),rule text not null check(length(rule)>0),facts_version integer not null check(typeof(facts_version)='integer' and facts_version between 1 and 9007199254740991));
insert into recall_evidence_head values(1,lower(hex(randomblob(16))),'recall-v1',1);
create table recall_evidence_scopes(account text not null,instrument text not null check(length(trim(instrument))>0),version integer not null check(typeof(version)='integer' and version between 0 and 9007199254740991),status text not null check(status in ('dirty','ready','failed')),error text check(error is null or length(error)<=512),primary key(account,instrument));
create table recall_evidence_results(account text not null,instrument text not null,episode_id text not null check(length(episode_id)>0),digest text not null check(length(digest)=64 and digest not glob '*[^0-9a-f]*'),execution_count integer not null check(typeof(execution_count)='integer' and execution_count>=0),instance text not null,rule text not null,version integer not null check(typeof(version)='integer' and version between 1 and 9007199254740991),primary key(account,instrument,episode_id),foreign key(account,instrument) references recall_evidence_scopes(account,instrument) on delete cascade);
insert into recall_evidence_scopes(account,instrument,version,status) select distinct coalesce(account,''),instrument_id,0,'dirty' from executions where instrument_id is not null and length(trim(instrument_id))>0;
${trigger('recall_evidence_execution_insert','executions','insert',addScope('new')+bump)}
${trigger('recall_evidence_execution_update','executions','update',addScope('old')+addScope('new')+bump)}
${trigger('recall_evidence_execution_delete','executions','delete',addScope('old')+bump)}
${['import_batches','trade_revisions'].flatMap(table => ['insert','update','delete'].map(action => trigger(`recall_evidence_${table}_${action}`,table,action,bump))).join('\n')}
${trigger('recall_evidence_instrument_insert','instruments','insert',bump)}
${trigger('recall_evidence_instrument_delete','instruments','delete',bump)}
${trigger('recall_evidence_instrument_update','instruments','update',bump,'when old.id is not new.id or old.symbol is not new.symbol or old.market is not new.market or old.currency is not new.currency')}
`;
