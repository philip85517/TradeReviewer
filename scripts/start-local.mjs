import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { inspectDatabaseIdentity } from "./runtime-database-identity.mjs";
import { resolveRuntimeConfig } from "./runtime-config.mjs";

const SYSTEM_CA_CANDIDATES = [
  "/etc/ssl/cert.pem",
  "/etc/ssl/certs/ca-certificates.crt",
  "/etc/pki/tls/certs/ca-bundle.crt",
];

export function resolveExtraCaCertificates({
  env = process.env,
  exists = existsSync,
} = {}) {
  const configured = env.NODE_EXTRA_CA_CERTS?.trim();
  if (configured) return configured;
  return SYSTEM_CA_CANDIDATES.find((path) => exists(path));
}

export function buildStartEnvironment(options = {}) {
  const env = { ...(options.env ?? process.env) };
  const caPath = resolveExtraCaCertificates(options);
  if (caPath) env.NODE_EXTRA_CA_CERTS = caPath;
  const runtime = options.runtime ?? resolveRuntimeConfig(options);
  if ((runtime.databasePathSource === "config" || runtime.databasePathSource === "worktree") && !(options.exists ?? existsSync)(runtime.databasePath)) {
    throw new Error(`Configured SQLite database does not exist: ${runtime.databasePath}; ${runtime.databasePathSource === "worktree" ? "initialize the test database with standard dev (npm run dev)" : "check the explicit configuration target and initialize or restore it separately"}`);
  }
  env.TRADEREVIEW_DB_PATH = runtime.databasePath;
  env.TRADEREVIEW_DB_ROLE = runtime.databaseRole;
  for (const [name, fallback] of [["TRADEREVIEW_HOME_WORKER", "1"], ["TRADEREVIEW_LIBRARY_WORKER", "1"], ["HOME_SOURCE_SYNC", "0"]]) {
    env[name] ??= fallback;
    if (env[name] !== "0" && env[name] !== "1") throw new Error(`${name} must be 0 or 1`);
  }
  return env;
}

export function buildVinextArguments(args = [], options = {}) {
  const runtime = options.runtime ?? resolveRuntimeConfig(options);
  const input = args[0] === "--dev" ? args.slice(1) : args;
  const {values,tokens} = parseArgs({args:input,tokens:true,options:{
    port:{type:'string',short:'p'}, hostname:{type:'string',short:'H'}, host:{type:'string'}, help:{type:'boolean',short:'h'},
    ...(args[0] === '--dev' ? {verbose:{type:'boolean'},turbopack:{type:'boolean'},'experimental-https':{type:'boolean'},'prerender-all':{type:'boolean'},precompress:{type:'boolean'},'prerender-concurrency':{type:'string'}} : {}),
  }});
  // Both Web entries receive only canonical, unique options. In particular,
  // vinext ignores compact shorts/--host and validates repeated values in order.
  const forwarded = [], seen = new Set();
  for(const token of tokens){
    if(token.kind !== 'option')throw new Error('Argument terminators are not supported');
    const name=token.name === 'host' ? 'hostname' : token.name;
    if(seen.has(name))throw new Error(`Duplicate option: --${name}`);
    seen.add(name);forwarded.push(`--${name}`);
    if(token.value !== undefined)forwarded.push(token.value);
  }
  if(values.port !== undefined && (!values.port.trim() || !Number.isInteger(Number(values.port)) || Number(values.port)<1 || Number(values.port)>65535)) throw new Error('Invalid port');
  for(const name of ['host','hostname'])if(values[name] !== undefined && (!values[name].trim() || values[name].includes('\0') || values[name].startsWith('-'))) throw new Error('Invalid hostname');
  const concurrency=values['prerender-concurrency'];
  if(concurrency !== undefined && (!Number.isInteger(Number(concurrency)) || Number(concurrency)<1)) throw new Error('Invalid prerender concurrency');
  const hasPort = values.port !== undefined;
  const hasHostname = values.host !== undefined || values.hostname !== undefined;
  return [
    args[0] === "--dev" ? "dev" : "start",
    ...forwarded,
    ...(hasHostname ? [] : ["--hostname", runtime.hostname]),
    ...(hasPort ? [] : ["--port", String(runtime.port)]),
  ];
}

// The library worker resolves the file immediately. Publish only a closed,
// empty WAL database so siblings do not race the first journal-mode switch.
function prepareNewDatabase(path) {
  if (lstatSync(path, { throwIfNoEntry: false })) return;
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (lstatSync(path + suffix, { throwIfNoEntry: false })) {
      throw new Error(`Orphan SQLite sidecar: ${path + suffix}`);
    }
  }
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(parent, ".start-db-"));
  try {
    const file = join(staging, "empty.sqlite");
    writeFileSync(file, "", { flag: "wx", mode: 0o600 });
    const db = new DatabaseSync(file);
    try {
      if (db.prepare("PRAGMA journal_mode = WAL").get().journal_mode !== "wal") {
        throw new Error("Cannot enable WAL on new SQLite database");
      }
    } finally { db.close(); }
    linkSync(file, path); // Atomic, fails if another creator won the name.
  } finally { rmSync(staging, { recursive: true, force: true }); }
}

/** Create only an explicitly requested deployment database. Normal startup
 * never calls this for a missing deployment target, so a bad mount cannot be
 * hidden by an empty replacement database. Schema migration remains in the
 * normal startup path after this atomic seed exists. */
export function initializeDeploymentDatabase(runtime, args = []) {
  if (!args.includes("--init-deployment-database")) return false;
  if (args.length !== 1) {
    throw new Error("--init-deployment-database must be used alone");
  }
  if (runtime.databaseRole !== "deployment") {
    throw new Error("--init-deployment-database requires TRADEREVIEW_DB_ROLE=deployment");
  }
  if (runtime.databasePathSource !== "environment" && runtime.databasePathSource !== "config") {
    throw new Error("--init-deployment-database requires an explicit deployment database configuration");
  }
  if (lstatSync(runtime.databasePath, { throwIfNoEntry: false })) {
    throw new Error(`Refusing to initialize an existing deployment database: ${runtime.databasePath}`);
  }
  prepareNewDatabase(runtime.databasePath);
  return true;
}

function processGroupsFromProc() {
  if (process.platform !== "linux") return [];
  const groups = [];
  for (const entry of readdirSync("/proc", { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
    try {
      const stat = readFileSync(`/proc/${entry.name}/stat`, "utf8");
      const close = stat.lastIndexOf(")");
      if (close < 0) continue;
      const fields = stat.slice(close + 1).trim().split(/\s+/);
      const group = Number(fields[2]); // state, ppid, pgrp
      if (Number.isSafeInteger(group) && group > 0) groups.push(group);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "EACCES") throw error;
    }
  }
  return groups;
}

function processGroups() {
  if (process.platform === "linux" && !existsSync("/bin/ps")) {
    return processGroupsFromProc();
  }
  const output = execFileSync("/bin/ps", ["-axo", "pgid="], { encoding: "utf8", timeout: 1000 });
  const groups = output.trim().split(/\s+/);
  if (!groups.every(group => /^\d+$/.test(group) && Number.isSafeInteger(Number(group)))) throw new Error("Cannot read process-group membership");
  return groups.map(Number);
}

// Keep short records from separate children together across pipe reads. Bound
// memory even for output without a newline, and preserve the original bytes.
function pipeLog(stream, write, onError) {
  let pending = Buffer.alloc(0);
  stream.on('data', chunk => {
    const data = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    let offset = 0;
    for (let end; (end = data.indexOf(10, offset)) !== -1; offset = end + 1) {
      write(data.subarray(offset, end + 1));
    }
    pending = data.subarray(offset);
    if (pending.length >= 65536) {
      write(pending);
      pending = Buffer.alloc(0);
    }
  });
  stream.once('close', () => { if (pending.length) write(pending); });
  stream.on('error', onError);
}

export function startLocalServer(args = process.argv.slice(2), serviceLog) {
  const report = serviceLog ? text => serviceLog.write(text + '\n') : console.error;
  const command = process.platform === "win32" ? "vinext.cmd" : "vinext";
  const runtime = resolveRuntimeConfig();
  // Initialization is a one-shot operation, separate from help or launch.
  if (initializeDeploymentDatabase(runtime, args)) return;
  const launchArguments = buildVinextArguments(args, { runtime });
  const environment = buildStartEnvironment({ runtime });
  // Complete all configuration and argument validation before either spawn.
  if (!launchArguments.includes('--help')) {
    const explicit = runtime.databasePathSource === "environment";
    const needsFile = environment.TRADEREVIEW_LIBRARY_WORKER === "1";
    if (explicit && needsFile && runtime.databaseRole !== "deployment") {
      prepareNewDatabase(runtime.databasePath);
    }
    const identity = inspectDatabaseIdentity(runtime.databasePath, explicit && !needsFile && runtime.databaseRole !== "deployment");
    (serviceLog ? report : console.log)('[TradeReview database] ' + JSON.stringify({ role: runtime.databaseRole, pathSource: runtime.databasePathSource, ...identity }));
    environment.TRADEREVIEW_MANAGED_DATABASE = JSON.stringify({ path: runtime.databasePath, role: runtime.databaseRole });
  }
  const development = launchArguments[0] === 'dev';
  const grouped = process.platform !== 'win32', owned = [];
  let stopping = false, failure = null;
  const groupHasMembers = child => {
    return processGroups().some(group => group === child.pid);
  };
  const signalGroup = (child, signal) => {
    if (!child.pid) return;
    try { if(grouped) process.kill(-child.pid,signal); else child.kill(signal); }
    catch(error) {
      if(error.code === 'ESRCH')return;
      // EPERM alone cannot prove exit. Accept only an independently empty
      // owned POSIX group; live or unknown membership remains a failure.
      if(grouped&&error.code === 'EPERM'&&!groupHasMembers(child))return;
      throw error;
    }
  };
  const alive = child => {
    if(!child.pid)return false;
    if(!grouped)return child.exitCode === null && child.signalCode === null;
    try {process.kill(-child.pid,0);return true;} catch(error) {
      if(error.code === 'ESRCH')return false;
      if(error.code !== 'EPERM')throw error;
      // A denied signal probe does not establish whether the owned group is
      // empty. Only a successful independent membership read can do that.
      return groupHasMembers(child);
    }
  };
  const handlers = new Map();
  const signalFailuresReported = new Set();
  const signalOwnedGroups = signal => {
    for(const child of owned)try {signalGroup(child,signal);} catch(error) {
      failure ??= 1;
      const key=`${child.pid}:${signal}`;
      if(!signalFailuresReported.has(key)){
        report(`无法停止本地服务进程组 ${child.pid} (${signal})：${error.message}`);
        signalFailuresReported.add(key);
      }
    }
  };
  const stop = (code, signal='SIGTERM') => {
    if(code && failure === null) failure=code;
    if(stopping)return;
    stopping=true;
    signalOwnedGroups(signal);
    const started=Date.now();
    let probeFailureReported=false, killEscalated=false;
    const timer=setInterval(()=>{
      // Group ownership survives a worker SIGKILL: its build/source/GC children
      // still belong to this group even when its own stop handler cannot run.
      // POSIX KILL is one escalation round; keep polling until groups vanish.
      // Windows retains its original repeated child.kill behavior.
      if(Date.now()-started>=2000&&(!grouped||!killEscalated)){
        killEscalated=true;
        signalOwnedGroups('SIGKILL');
      }
      let groupsGone=true;
      for(const child of owned)try {if(alive(child))groupsGone=false;} catch(error) {
        // Unknown membership must not skip the remaining cleanup/escalation.
        groupsGone=false;
        failure ??= 1;
        if(!probeFailureReported){report(`无法检查本地服务进程组：${error.message}`);probeFailureReported=true;}
      }
      if(groupsGone || Date.now()-started>=3000){
        if(!groupsGone){failure ??= 1;report('本地服务进程组未全部退出，保留失败状态');}
        clearInterval(timer);
        for(const [name,handler]of handlers)process.off(name,handler);
        process.exitCode=failure ?? 0;
      }
    },25);
  };
  for(const signal of ['SIGINT','SIGTERM']){
    const handler=()=>stop(0,signal);handlers.set(signal,handler);process.on(signal,handler);
  }
  const launch = (program, parameters, worker=null) => {
    const stdio = serviceLog ? ['inherit', 'pipe', 'pipe'] : 'inherit';
    const child=spawn(program,parameters,{env:environment,stdio,detached:grouped});
    owned.push(child);
    if (serviceLog) {
      const forward = data => {
        try { serviceLog.write(data); } catch { stop(1); }
      };
      for (const stream of [child.stdout, child.stderr]) pipeLog(stream, forward, () => stop(1));
    }
    child.on('error',error=>{report(`无法启动${worker ?? '本地服务'}：${error.message}`);stop(1);});
    child.on(serviceLog ? 'exit' : 'close',(code,signal)=>{if(!stopping)stop(worker ? (code || 1) : (signal ? 1 : code ?? 1));});
    return child;
  };
  if(environment.TRADEREVIEW_HOME_WORKER === '1' && !launchArguments.includes('--help'))launch(process.execPath,[fileURLToPath(new URL('./home-worker.mjs',import.meta.url))],'首页后台进程');
  if(environment.TRADEREVIEW_LIBRARY_WORKER === '1' && !launchArguments.includes('--help'))launch(process.execPath,[fileURLToPath(new URL('./library-worker.mjs',import.meta.url))],'交易库后台进程');
  launch(development ? command : process.execPath,development ? launchArguments : [fileURLToPath(new URL('./start-production.mjs',import.meta.url)),...launchArguments.slice(1)]);
}

export function isMainModule(moduleUrl = import.meta.url, argvPath = process.argv[1]) {
  return Boolean(argvPath && fileURLToPath(moduleUrl) === resolve(argvPath));
}

if (isMainModule()) {
  const path = process.env.TRADEREVIEW_SERVICE_LOG;
  delete process.env.TRADEREVIEW_SERVICE_LOG;
  let log;
  if (path && process.env.TRADEREVIEW_DB_ROLE === 'deployment') {
    const { createServiceLog } = await import('./service-log.mjs');
    log = createServiceLog(path);
    process.once('exit', () => log.close());
    process.on('uncaughtExceptionMonitor', error => {
      try { log.write('[TradeReview launcher] ' + (error.code || error.name) + '\n'); } catch {}
    });
    setInterval(() => log.check(), 5000).unref();
  }
  startLocalServer(process.argv.slice(2), log);
}
