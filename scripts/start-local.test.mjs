import { afterAll, describe, expect, test } from "vitest";

import {
  buildStartEnvironment,
  buildVinextArguments,
  initializeDeploymentDatabase,
  isMainModule,
  resolveExtraCaCertificates,
} from "./start-local.mjs";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

describe("local server TLS environment", () => {
  test("defaults to managed derived recovery without opting into source network writes", () => {
    expect(buildStartEnvironment({env:{TRADEREVIEW_DB_PATH:'/tmp/private-start.sqlite'},exists:()=>false})).toMatchObject({TRADEREVIEW_HOME_WORKER:'1',TRADEREVIEW_LIBRARY_WORKER:'1',HOME_SOURCE_SYNC:'0'});
    expect(buildStartEnvironment({env:{TRADEREVIEW_DB_PATH:'/tmp/private-start.sqlite',TRADEREVIEW_HOME_WORKER:'0',HOME_SOURCE_SYNC:'1'},exists:()=>false})).toMatchObject({TRADEREVIEW_HOME_WORKER:'0',HOME_SOURCE_SYNC:'1'});
    for(const name of ['TRADEREVIEW_HOME_WORKER','TRADEREVIEW_LIBRARY_WORKER','HOME_SOURCE_SYNC'])expect(()=>buildStartEnvironment({env:{TRADEREVIEW_DB_PATH:'/tmp/private-start.sqlite',[name]:'yes'},exists:()=>false})).toThrow(/0.*1/);
    expect(()=>buildStartEnvironment({env:{TRADEREVIEW_DB_PATH:'/tmp/../unsafe.sqlite'},exists:()=>false})).toThrow(/unsafe/);
    expect(()=>buildVinextArguments(['--port','not-a-port'])).toThrow(/port/i);
  });
  test("starts the development server through the same TLS-aware launcher", () => {
    const args = ["--dev", "--host", "127.0.0.1"];
    expect(buildVinextArguments(args, { env: {} })).toEqual([
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3333",
    ]);
    const env = { TRADEREVIEW_DB_PATH: "/tmp/isolated-start.sqlite" };
    expect(buildVinextArguments(args, { env })).toEqual([
      "dev", "--hostname", "127.0.0.1", "--port", "3022",
    ]);
    expect(buildVinextArguments([...args, "--port", "5101"], { env })).toEqual([
      "dev", "--hostname", "127.0.0.1", "--port", "5101",
    ]);
  });

  test("keeps an explicitly configured CA bundle", () => {
    expect(
      resolveExtraCaCertificates({
        env: { NODE_EXTRA_CA_CERTS: "/custom/ca.pem" },
        exists: () => false,
      }),
    ).toBe("/custom/ca.pem");
  });

  test("selects the first existing system CA bundle", () => {
    expect(
      resolveExtraCaCertificates({
        env: {},
        exists: (path) => path === "/etc/ssl/cert.pem",
      }),
    ).toBe("/etc/ssl/cert.pem");
  });

  test("does not disable TLS when no system CA bundle is available", () => {
    expect(
      buildStartEnvironment({
        env: { PATH: "/usr/bin" },
        exists: (path) => path === "/workspace/tradereview/.data/tradereview-test.sqlite",
        cwd: "/workspace/tradereview",
      }),
    ).toEqual({
      PATH: "/usr/bin",
      TRADEREVIEW_DB_PATH: "/workspace/tradereview/.data/tradereview-test.sqlite",
      TRADEREVIEW_DB_ROLE: "test",
      TRADEREVIEW_HOME_WORKER: "1",
      TRADEREVIEW_LIBRARY_WORKER: "1",
      HOME_SOURCE_SYNC: "0",
    });
  });

  test("rejects missing worktree database before launching", () => {
    const directory = mkdtempSync(join(tmpdir(), "runtime-missing-"));
    try {
      expect(() => buildStartEnvironment({cwd: directory, env: {}, exists: existsSync})).toThrow(/standard dev/i);
      expect(existsSync(join(directory, ".data"))).toBe(false);
    } finally { rmSync(directory, {recursive: true, force: true}); }
  });

  test("keeps an explicitly configured database path", () => {
    expect(
      buildStartEnvironment({
        env: {
          PATH: "/usr/bin",
          TRADEREVIEW_DB_PATH: "/var/lib/tradereview/tradereview.sqlite",
        },
        exists: () => false,
        cwd: "/workspace/tradereview",
      }),
    ).toEqual({
      PATH: "/usr/bin",
      TRADEREVIEW_DB_PATH: "/var/lib/tradereview/tradereview.sqlite",
      TRADEREVIEW_DB_ROLE: "unknown",
      TRADEREVIEW_HOME_WORKER: "1",
      TRADEREVIEW_LIBRARY_WORKER: "1",
      HOME_SOURCE_SYNC: "0",
    });
  });

  test("uses the shared runtime config for database and fixed port defaults", () => {
    const directory = mkdtempSync(join(tmpdir(), "trade-review-runtime-"));
    const databasePath = join(directory, "tradereview.sqlite");
    const configPath = join(directory, "runtime.json");
    writeFileSync(configPath, JSON.stringify({ databasePath, port: 3123, hostname: "127.0.0.1" }));
    writeFileSync(databasePath, "");

    expect(buildStartEnvironment({
      env: { NODE_ENV: "development", TRADEREVIEW_RUNTIME_CONFIG: configPath },
      exists: (path) => path === configPath || path === databasePath,
      cwd: "/workspace/tradereview",
    })).toMatchObject({ TRADEREVIEW_DB_PATH: databasePath });
    expect(buildVinextArguments([], {
      env: { NODE_ENV: "development", TRADEREVIEW_RUNTIME_CONFIG: configPath },
      exists: () => false,
      cwd: "/workspace/tradereview",
    })).toEqual(["start", "--hostname", "127.0.0.1", "--port", "3123"]);
  });

  test("keeps an explicit port supplied by the caller", () => {
    expect(buildVinextArguments(["--dev", "--port", "3025"], {
      env: { NODE_ENV: "test" },
      exists: () => false,
      cwd: "/workspace/tradereview",
    })).toEqual(["dev", "--port", "3025", "--hostname", "127.0.0.1"]);
  });

  test("rejects a repeated semantic option before its last value can hide an invalid value", () => {
    expect(()=>buildVinextArguments(['--dev','--port','invalid','-p','3333'])).toThrow(/duplicate/i);
    expect(()=>buildVinextArguments(['--dev','--host','bad','--hostname=127.0.0.1'])).toThrow(/duplicate/i);
    expect(()=>buildVinextArguments(['--'])).toThrow(/terminator/i);
  });

  test("forwards canonical arguments that both actual consumers interpret consistently", async () => {
    const {parseArgs:parseVinext}=await import(new URL('../cli-args.js',import.meta.resolve('vinext/server/prod-server')).href);
    for(const args of [['-p3333','-H127.0.0.1'],['-p','3333','-H','127.0.0.1'],['--port=3333','--host=127.0.0.1']]){
      const forwarded=buildVinextArguments(['--dev',...args]).slice(1);
      expect(forwarded).toEqual(['--port','3333','--hostname','127.0.0.1']);
      expect(parseVinext(forwarded)).toMatchObject({port:3333,hostname:'127.0.0.1'});
      expect(parseArgs({args:forwarded,options:{port:{type:'string',short:'p'},hostname:{type:'string',short:'H'},host:{type:'string'},help:{type:'boolean',short:'h'}}}).values).toMatchObject({port:'3333',hostname:'127.0.0.1'});
    }
    expect(buildVinextArguments(['--dev','-hp3333'])).toEqual(['dev','--help','--port','3333','--hostname','127.0.0.1']);
  });

  test("fails clearly for malformed explicit runtime config", () => {
    expect(() => buildStartEnvironment({
      env: { TRADEREVIEW_RUNTIME_CONFIG: "/tmp/malformed-runtime.json" },
      readFile: () => "{",
      exists: () => true,
    })).toThrow(/runtime config/i);
  });

  test("refuses to launch with a missing configured main database", () => {
    expect(() => buildStartEnvironment({
      env: { NODE_ENV: "development", TRADEREVIEW_RUNTIME_CONFIG: "/tmp/runtime.json" },
      readFile: () => JSON.stringify({ databasePath: "/tmp/missing-tradereview.sqlite" }),
      exists: (path) => path === "/tmp/runtime.json",
    })).toThrow(/check the explicit configuration.*initialize or restore/i);
  });

  test("creates a deployment database only with the explicit initialization flag", () => {
    const directory = mkdtempSync(join(tmpdir(), "deployment-init-"));
    const databasePath = join(directory, "tradereview.sqlite");
    try {
      const runtime = { databasePath, databasePathSource: "environment", databaseRole: "deployment" };
      expect(initializeDeploymentDatabase(runtime, ["--init-deployment-database"])).toBe(true);
      expect(statSync(databasePath).isFile()).toBe(true);
      const db = new DatabaseSync(databasePath);
      expect(db.prepare("PRAGMA journal_mode").get().journal_mode).toBe("wal");
      db.close();
      expect(() => initializeDeploymentDatabase(runtime, ["--init-deployment-database"])).toThrow(/existing/);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  test("deployment initialization is standalone and missing production databases fail even without workers", () => {
    const directory = mkdtempSync(join(tmpdir(), "deployment-standalone-"));
    const databasePath = join(directory, "empty.sqlite");
    const options = { env: { ...process.env, TRADEREVIEW_DB_PATH: databasePath, TRADEREVIEW_DB_ROLE: "deployment",
      TRADEREVIEW_HOME_WORKER: "0", TRADEREVIEW_LIBRARY_WORKER: "0" }, stdio: "pipe", timeout: 10000 };
    const local = join(process.cwd(), "scripts", "start-local.mjs");
    const production = join(process.cwd(), "scripts", "start-production.mjs");
    try {
      expect(() => execFileSync(process.execPath, [local, "--init-deployment-database", "--help"], options)).toThrow(/used alone/);
      for (const entry of [local, production]) {
        expect(() => execFileSync(process.execPath, [entry], options)).toThrow(/ENOENT/);
        expect(existsSync(databasePath)).toBe(false);
      }
      execFileSync(process.execPath, [local, "--init-deployment-database"], options);
      expect(existsSync(databasePath)).toBe(true);
      expect(() => execFileSync(process.execPath, [local, "--init-deployment-database"], options)).toThrow(/existing/);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  test("does not create a deployment database without the explicit flag", () => {
    const directory = mkdtempSync(join(tmpdir(), "deployment-no-init-"));
    try {
      const runtime = { databasePath: join(directory, "tradereview.sqlite"), databasePathSource: "environment", databaseRole: "deployment" };
      expect(initializeDeploymentDatabase(runtime, [])).toBe(false);
      expect(existsSync(runtime.databasePath)).toBe(false);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  test("keeps unsafe database paths rejected before normalization", () => {
    for (const databasePath of ["/", "/tmp/../unsafe.sqlite", "/tmp/tradereview.sqlite/"]) {
      expect(() => buildStartEnvironment({
        env: { TRADEREVIEW_RUNTIME_CONFIG: "/tmp/runtime.json" },
        readFile: () => JSON.stringify({ databasePath }),
        exists: () => true,
      })).toThrow(/unsafe/i);
    }
  });

  test("recognizes a Unicode launcher path as the main module", () => {
    const directory = mkdtempSync(join(tmpdir(), "tradereview-启动-"));
    const launcherPath = join(directory, "start-local.mjs");
    try {
      expect(isMainModule(`file://${launcherPath}`, launcherPath)).toBe(true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

// Run the unchanged launcher in its own process; only its slow Web/worker
// programs are controlled fixtures. The worker owns a real live descendant.
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const cleanupEvidence=[];
const processMembership=()=>execFileSync('/bin/ps',['-axo','pid=,pgid='],{encoding:'utf8',timeout:1000}).trim().split('\n').map(line=>{
  const fields=line.trim().split(/\s+/);
  if(fields.length!==2||!fields.every(value=>/^\d+$/.test(value)&&Number.isSafeInteger(Number(value))))throw new Error('Invalid fixture process membership');
  return {pid:Number(fields[0]),pgid:Number(fields[1])};
});
afterAll(()=>{if(process.env.LAUNCHER_STOP_EVIDENCE)writeFileSync(process.env.LAUNCHER_STOP_EVIDENCE,JSON.stringify(cleanupEvidence,null,2));});
async function managedFixture(workerMode='running',extraEnv={},args=[]){
  const directory=realpathSync(mkdtempSync(join(tmpdir(),'managed-home-start-')));
  for(const name of ['start-local.mjs','runtime-config.mjs','runtime-database-identity.mjs'])copyFileSync(fileURLToPath(new URL(name,import.meta.url)),join(directory,name));
  writeFileSync(join(directory,'start-production.mjs'),`import {writeFileSync} from 'node:fs';import {spawn} from 'node:child_process';if(process.env.FIXTURE_WEB_DESCENDANT==='1'){const child=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});process.stdout.write('ready');setInterval(()=>{},1000)"],{stdio:['ignore','pipe','ignore']});child.stdout.once('data',()=>writeFileSync(process.env.FIXTURE_DIR+'/descendant.pid',String(child.pid)));}writeFileSync(process.env.FIXTURE_DIR+'/web.pid',String(process.pid));if(process.argv.includes('--help'))setTimeout(()=>process.exit(0),200);process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),Number(process.env.FIXTURE_WEB_STOP_DELAY??0)));setInterval(()=>{},1000);`);
  writeFileSync(join(directory,'home-worker.mjs'),`import {writeFileSync} from 'node:fs';import {spawn} from 'node:child_process';writeFileSync(process.env.FIXTURE_DIR+'/worker.pid',String(process.pid));if(process.env.FIXTURE_WORKER==='fail')process.exit(17);if(process.env.FIXTURE_WORKER_STOP_DELAY)process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),Number(process.env.FIXTURE_WORKER_STOP_DELAY)));const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});writeFileSync(process.env.FIXTURE_DIR+'/descendant.pid',String(child.pid));setInterval(()=>{},1000);`);
  writeFileSync(join(directory,'library-worker.mjs'),`import {realpathSync,writeFileSync} from 'node:fs';import {spawn} from 'node:child_process';writeFileSync(process.env.FIXTURE_DIR+'/library.pid',JSON.stringify({pid:process.pid,path:realpathSync(process.env.TRADEREVIEW_DB_PATH)}));if(process.env.FIXTURE_LIBRARY==='fail')process.exit(19);if(process.env.FIXTURE_LIBRARY==='zero')process.exit(0);const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});writeFileSync(process.env.FIXTURE_DIR+'/library-descendant.pid',String(child.pid));setInterval(()=>{},1000);`);
  // The native EPERM was captured once but fresh empty-group probes returned
  // ESRCH. Inject that OS result in the actual launcher, retaining real groups
  // and real ps membership rather than simulating the shutdown algorithm.
  if(extraEnv.FIXTURE_PROBE)writeFileSync(join(directory,'probe.mjs'),`
    import cp from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {writeFileSync} from 'node:fs';
    const kill=process.kill.bind(process);
    process.kill=(pid,signal)=>{
      if(pid<0&&signal===0){
        writeFileSync(process.env.FIXTURE_DIR+'/probe.pid',String(-pid));
        if(['live','ps-failure'].includes(process.env.FIXTURE_PROBE))throw Object.assign(new Error('injected kill EPERM'),{code:'EPERM'});
        try{return kill(pid,signal);}catch(error){if(error.code==='ESRCH')throw Object.assign(new Error('injected kill EPERM'),{code:'EPERM'});throw error;}
      }
      return kill(pid,signal);
    };
    if(process.env.FIXTURE_PROBE==='ps-failure'){
      cp.execFileSync=()=>{throw new Error('injected membership read failure');};
      syncBuiltinESMExports();
    }
  `);
  if(extraEnv.FIXTURE_STOP_PROBE)writeFileSync(join(directory,'stop-probe.mjs'),`
    import cp from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {appendFileSync} from 'node:fs';
    const kill=process.kill.bind(process),read=cp.execFileSync,mode=process.env.FIXTURE_STOP_PROBE;
    let deniedGroup,emptyGroup;
    const record=value=>appendFileSync(process.env.FIXTURE_DIR+'/stop-events.jsonl',JSON.stringify({...value,at:Date.now()})+'\\n');
    const denied=()=>Object.assign(new Error('injected stop kill EPERM'),{code:'EPERM'});
    process.kill=(pid,signal)=>{
      if(pid<0&&signal!==0)record({kind:'signal',pgid:-pid,signal});
      if(pid<0&&signal==='SIGKILL'&&mode==='empty-kill'){
        try{return kill(pid,signal);}catch(error){if(error.code==='ESRCH'){emptyGroup=-pid;record({kind:'denied-empty-kill',pgid:-pid,signal});throw denied();}throw error;}
      }
      if(pid<0&&signal==='SIGTERM'&&mode!=='empty-kill'&&(!deniedGroup||deniedGroup===-pid)){
        if(!deniedGroup){try{kill(pid,0);}catch(error){if(error.code==='ESRCH')return kill(pid,signal);throw error;}deniedGroup=-pid;}
        record({kind:'denied-live-term',pgid:deniedGroup,signal});throw denied();
      }
      return kill(pid,signal);
    };
    cp.execFileSync=(program,args,options)=>{
      if(program==='/bin/ps'&&args.join(' ')==='-axo pgid='){
        if(deniedGroup&&mode==='ps-failure'){record({kind:'ps-failure',pgid:deniedGroup});throw new Error('injected stop membership read failure');}
        if(deniedGroup&&mode==='ps-empty'){record({kind:'ps-empty',pgid:deniedGroup});return '   \\n';}
        if(deniedGroup&&mode==='ps-malformed'){record({kind:'ps-malformed',pgid:deniedGroup});return '1\\nnot-a-pgid\\n';}
        if(deniedGroup&&mode==='ps-unsafe-integer'){record({kind:'ps-unsafe-integer',pgid:deniedGroup});return '1\\n9007199254740993\\n';}
        const result=read(program,args,options),groups=result.trim().split(/\\s+/).map(Number),pgid=deniedGroup??emptyGroup;record({kind:'ps-membership',pgid,member:groups.includes(pgid),groupCount:groups.length});return result;
      }
      return read(program,args,options);
    };
    syncBuiltinESMExports();
  `);
  // A deterministic syscall/ps model of the observed reaping interval. Only
  // the repeat-KILL counterexample synthesizes pending PGID membership; real
  // dummy processes still receive the first KILL and cleanup uses native ps.
  if(extraEnv.FIXTURE_ESCALATION_PROBE)writeFileSync(join(directory,'escalation-probe.mjs'),`
    import cp from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {appendFileSync,readFileSync} from 'node:fs';
    const kill=process.kill.bind(process),read=cp.execFileSync,mode=process.env.FIXTURE_ESCALATION_PROBE;
    const record=value=>appendFileSync(process.env.FIXTURE_DIR+'/stop-events.jsonl',JSON.stringify({...value,at:Date.now()})+'\\n');
    const denied=()=>Object.assign(new Error('injected escalation kill EPERM'),{code:'EPERM'});
    let target,reapProbes=0,firstKillAccepted=false,firstDenied=false;
    const pending=()=>target&&mode==='reap-window'&&reapProbes>0;
    process.kill=(pid,signal)=>{
      if(pid<0&&signal!==0)record({kind:'signal',pgid:-pid,signal});
      if(pid<0&&signal==='SIGKILL'&&-pid===Number(readFileSync(process.env.FIXTURE_DIR+'/worker.pid','utf8'))){
        target=-pid;
        if(mode==='reap-window'){
          if(!firstKillAccepted){const result=kill(pid,signal);firstKillAccepted=true;reapProbes=2;record({kind:'accepted-first-kill',pgid:target,signal,native:true});return result;}
          if(pending()){record({kind:'denied-repeat-kill',pgid:target,signal,synthetic:true});throw denied();}
        }else{
          firstDenied=true;record({kind:'denied-first-kill',pgid:target,signal,synthetic:true});throw denied();
        }
      }
      if(pid<0&&signal===0&&-pid===target&&pending()){record({kind:'pending-reap-probe',pgid:target,synthetic:true});throw denied();}
      return kill(pid,signal);
    };
    cp.execFileSync=(program,args,options)=>{
      if(program==='/bin/ps'&&args.join(' ')==='-axo pgid='){
        if(firstDenied&&mode==='first-kill-unknown'){record({kind:'first-kill-ps-failure',pgid:target});throw new Error('injected first KILL membership read failure');}
        const result=read(program,args,options);
        if(pending()){reapProbes--;record({kind:'pending-reap-membership',pgid:target,member:true,remainingProbes:reapProbes,synthetic:true});return result.trimEnd()+'\\n'+target+'\\n';}
        record({kind:'ps-membership',pgid:target,member:result.trim().split(/\\s+/).map(Number).includes(target),synthetic:false});return result;
      }
      return read(program,args,options);
    };
    syncBuiltinESMExports();
  `);
  const child=spawn(process.execPath,[...(extraEnv.FIXTURE_PROBE?['--import',join(directory,'probe.mjs')]:[]),...(extraEnv.FIXTURE_STOP_PROBE?['--import',join(directory,'stop-probe.mjs')]:[]),...(extraEnv.FIXTURE_ESCALATION_PROBE?['--import',join(directory,'escalation-probe.mjs')]:[]),join(directory,'start-local.mjs'),...args],{env:{...process.env,NODE_ENV:'test',TRADEREVIEW_DB_PATH:join(directory,'private.sqlite'),FIXTURE_DIR:directory,FIXTURE_WORKER:workerMode,...extraEnv},stdio:['ignore','pipe','pipe']});
  let log='';child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);
  const exited=once(child,'exit');
  const pid=name=>name==='library'?JSON.parse(readFileSync(join(directory,name+'.pid'),'utf8')).pid:Number(readFileSync(join(directory,name+'.pid'),'utf8'));
  const wait=async predicate=>{const until=Date.now()+5000;while(!predicate()){if(Date.now()>until)throw new Error('managed fixture timeout: '+log);await pause(20);}};
  const gone=id=>{try{process.kill(id,0);return false;}catch(error){if(error.code==='ESRCH')return true;throw error;}};
  const stopEvents=()=>existsSync(join(directory,'stop-events.jsonl'))?readFileSync(join(directory,'stop-events.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[];
  const metrics={};
  return {child,exited,pid,wait,gone,stopEvents,metrics,libraryInfo:()=>JSON.parse(readFileSync(join(directory,'library.pid'),'utf8')),databasePath:join(directory,'private.sqlite'),log:()=>log,exists:name=>existsSync(join(directory,name+'.pid')),async cleanup(){
    child.kill('SIGTERM');await Promise.race([exited,pause(1500)]);
    const groups=['worker','web','library'].filter(name=>existsSync(join(directory,name+'.pid'))).map(name=>({name,pid:pid(name)}));
    const pids=['worker','web','descendant','library','library-descendant'].filter(name=>existsSync(join(directory,name+'.pid'))).map(name=>({name,pid:pid(name)}));
    for(const group of groups)try{process.kill(-group.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH'&&!(error.code==='EPERM'&&!processMembership().some(row=>row.pgid===group.pid)))throw error;}
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await exited;
    const until=Date.now()+3000;let members;
    do{members=processMembership();if(!members.some(row=>groups.some(group=>group.pid===row.pgid)||pids.some(p=>p.pid===row.pid)))break;await pause(20);}while(Date.now()<until);
    const remaining=members.filter(row=>groups.some(group=>group.pid===row.pgid)||pids.some(p=>p.pid===row.pid));
    const events=stopEvents();
    const evidence={mode:extraEnv.FIXTURE_STOP_PROBE??extraEnv.FIXTURE_PROBE??extraEnv.FIXTURE_ESCALATION_PROBE??workerMode,directory,launcherPid:child.pid,exitCode:child.exitCode,exitSignal:child.signalCode,groups,pids,remaining,events,metrics,databaseCreated:existsSync(join(directory,'private.sqlite')),logTail:log.slice(-4096),removed:false};
    cleanupEvidence.push(evidence);
    expect(remaining,'fixture resources still active; keep directory').toEqual([]);
    if(events.length)expect(events.filter(event=>event.kind==='signal').every(event=>groups.some(group=>group.pid===event.pgid)),'signal targeted an unowned PGID').toBe(true);
    rmSync(directory,{recursive:true,force:true});evidence.removed=!existsSync(directory);
  }};
}
test('managed startup rejects invalid launch specifications before either program can run',async()=>{
  const f=await managedFixture('running',{},['--port','invalid']);try{await f.wait(()=>f.child.exitCode!==null);expect(f.child.exitCode,f.log()).not.toBe(0);expect(f.exists('worker')).toBe(false);expect(f.exists('web')).toBe(false);expect(existsSync(f.databasePath)).toBe(false);}finally{await f.cleanup();}
},10000);
test('managed startup handles help without running a worker',async()=>{
  const f=await managedFixture('fail',{},['-h']);try{await f.wait(()=>f.child.exitCode!==null);expect(f.child.exitCode,f.log()).toBe(0);expect(f.exists('web')).toBe(true);expect(f.exists('worker')).toBe(false);expect(existsSync(f.databasePath)).toBe(false);}finally{await f.cleanup();}
},10000);
test('managed startup preserves worker failure and cleans a SIGKILLed worker descendant',async()=>{
  const f=await managedFixture();try{await f.wait(()=>f.exists('worker')&&f.exists('web')&&f.exists('descendant'));const worker=f.pid('worker'),descendant=f.pid('descendant'),web=f.pid('web');process.kill(worker,'SIGKILL');
    await f.wait(()=>f.child.exitCode!==null);expect(f.child.exitCode,f.log()).not.toBe(0);await f.wait(()=>f.gone(descendant)&&f.gone(web));
  }finally{await f.cleanup();}
},12000);
test('managed startup fails closed when its worker cannot initialize',async()=>{
  const f=await managedFixture('fail', {TRADEREVIEW_HOME_WORKER:'1'});try{await f.wait(()=>f.child.exitCode!==null);expect(f.child.exitCode,f.log()).toBe(17);if(f.exists('web'))await f.wait(()=>f.gone(f.pid('web')));}finally{await f.cleanup();}
},12000);
test.each(['1','0'])('managed startup stops normally with explicit worker=%s',async enabled=>{
  const f=await managedFixture('running',{TRADEREVIEW_HOME_WORKER:enabled});try{await f.wait(()=>f.exists('web')&&(enabled==='0'||f.exists('descendant')));f.child.kill('SIGTERM');const [code]=await f.exited;expect(code,f.log()).toBe(0);expect(f.exists('worker')).toBe(enabled==='1');await f.wait(()=>f.gone(f.pid('web')));if(enabled==='1')await f.wait(()=>f.gone(f.pid('descendant')));
  }finally{await f.cleanup();}
},12000);

test('managed startup verifies empty owned groups after signal-0 EPERM',async()=>{
  const f=await managedFixture('running',{TRADEREVIEW_HOME_WORKER:'0',FIXTURE_PROBE:'empty'});
  try{
    await f.wait(()=>f.exists('web'));f.child.kill('SIGTERM');
    const [code]=await f.exited;
    expect(f.exists('probe')).toBe(true);expect(code,f.log()).toBe(0);
    expect(f.gone(f.pid('web'))).toBe(true);
  }finally{await f.cleanup();}
},10000);
test.each(['live','ps-failure'])('managed startup cannot mistake %s membership evidence for a gone group',async mode=>{
  const f=await managedFixture('running',{TRADEREVIEW_HOME_WORKER:'0',FIXTURE_PROBE:mode,FIXTURE_WEB_STOP_DELAY:'10000',FIXTURE_WEB_DESCENDANT:mode==='ps-failure'?'1':'0'});
  try{
    await f.wait(()=>f.exists('web')&&(mode!=='ps-failure'||f.exists('descendant')));const stoppingAt=Date.now();f.child.kill('SIGTERM');
    await f.wait(()=>f.exists('probe'));
    if(mode==='live'){
      expect(f.gone(f.pid('web'))).toBe(false);
      expect(f.child.exitCode,f.log()).toBe(null);
      await f.wait(()=>f.child.exitCode!==null);
      const [code]=await f.exited;expect(code,f.log()).toBe(0);
      f.metrics.stopMs=Date.now()-stoppingAt;expect(f.metrics.stopMs).toBeGreaterThanOrEqual(1900);
    }else{
      await f.wait(()=>f.child.exitCode!==null);
      const [code]=await f.exited;expect(code,f.log()).not.toBe(0);
      f.metrics.stopMs=Date.now()-stoppingAt;expect(f.metrics.stopMs).toBeGreaterThanOrEqual(2900);expect(f.metrics.stopMs).toBeLessThan(5000);
      expect(f.gone(f.pid('web')),f.log()).toBe(true);
      expect(f.gone(f.pid('descendant')),f.log()).toBe(true);
      expect(f.log().match(/injected membership read failure/g)).toHaveLength(1);
      expect(f.log()).toMatch(/未全部退出/);
    }
    expect(f.gone(f.pid('web'))).toBe(true);
  }finally{await f.cleanup();}
},10000);

test('managed startup accepts stop EPERM only for independently empty groups and repeated stop',async()=>{
  const f=await managedFixture('running',{TRADEREVIEW_HOME_WORKER:'0',FIXTURE_STOP_PROBE:'empty-kill',FIXTURE_WEB_STOP_DELAY:'10000'});
  try{
    await f.wait(()=>f.exists('library')&&f.exists('library-descendant')&&f.exists('web'));f.child.kill('SIGTERM');await pause(50);f.child.kill('SIGTERM');
    const [code]=await f.exited;expect(code,f.log()).toBe(0);
    const denied=f.stopEvents().filter(event=>event.kind==='denied-empty-kill');expect(denied.length,f.log()).toBeGreaterThan(0);
    expect(denied.every(event=>event.signal==='SIGKILL')).toBe(true);
    expect(f.stopEvents().some(event=>event.kind==='ps-membership'&&!event.member&&denied.some(d=>event.pgid===d.pgid))).toBe(true);
    const signals=f.stopEvents().filter(event=>event.kind==='signal');
    expect(signals.find(event=>event.signal==='SIGKILL').at-signals.find(event=>event.signal==='SIGTERM').at).toBeGreaterThanOrEqual(1900);
    expect(signals.filter(event=>event.pgid===f.pid('web')&&event.signal==='SIGTERM')).toHaveLength(1);
    expect(f.gone(f.pid('web'))).toBe(true);expect(f.gone(f.pid('library-descendant'))).toBe(true);
    expect(f.log()).not.toMatch(/无法停止|无法检查|未退出/);
  }finally{await f.cleanup();}
},12000);

test.each(['live-term','ps-failure','ps-empty','ps-malformed','ps-unsafe-integer'])('managed startup rejects stop EPERM with %s evidence while cleaning other groups',async mode=>{
  const f=await managedFixture('running',{TRADEREVIEW_HOME_WORKER:'0',FIXTURE_STOP_PROBE:mode});
  try{
    await f.wait(()=>f.exists('library')&&f.exists('library-descendant')&&f.exists('web'));f.child.kill('SIGTERM');
    await f.wait(()=>f.stopEvents().some(event=>event.kind==='denied-live-term'));
    const denied=f.stopEvents().find(event=>event.kind==='denied-live-term');expect(f.gone(denied.pgid)).toBe(false);
    await f.wait(()=>f.gone(f.pid('web')));expect(f.child.exitCode,f.log()).toBe(null);
    const [code]=await f.exited;expect(code,f.log()).not.toBe(0);
    expect(f.log()).toMatch(/无法停止本地服务进程组/);expect(f.log()).not.toMatch(/at signalGroup|at Timeout\._onTimeout/);
    expect(f.stopEvents().some(event=>event.kind==='signal'&&event.pgid===denied.pgid&&event.signal==='SIGKILL')).toBe(true);
    if(mode==='live-term')expect(f.stopEvents().some(event=>event.kind==='ps-membership'&&event.pgid===denied.pgid&&event.member)).toBe(true);
    else expect(f.stopEvents().some(event=>event.kind===mode)).toBe(true);
  }finally{await f.cleanup();}
},12000);

test('managed startup preserves worker failure code when another stop signal is denied',async()=>{
  const f=await managedFixture('fail',{FIXTURE_STOP_PROBE:'live-term'});
  try{
    const [code]=await f.exited;expect(code,f.log()).toBe(17);
    expect(f.stopEvents().some(event=>event.kind==='denied-live-term')).toBe(true);
    expect(f.log()).toMatch(/无法停止本地服务进程组/);
  }finally{await f.cleanup();}
},12000);

test('managed startup escalates once and waits for independently confirmed group disappearance',async()=>{
  const f=await managedFixture('running',{FIXTURE_WORKER_STOP_DELAY:'10000',FIXTURE_ESCALATION_PROBE:'reap-window'});
  try{
    await f.wait(()=>f.exists('worker')&&f.exists('descendant')&&f.exists('library')&&f.exists('library-descendant')&&f.exists('web'));
    const stoppingAt=Date.now();f.child.kill('SIGTERM');const [code]=await f.exited;
    expect(code,f.log()).toBe(0);
    const events=f.stopEvents(),home=f.pid('worker');
    expect(events.filter(event=>event.kind==='accepted-first-kill'&&event.pgid===home)).toHaveLength(1);
    expect(events.filter(event=>event.kind==='signal'&&event.signal==='SIGKILL'&&event.pgid===home)).toHaveLength(1);
    expect(events.some(event=>event.kind==='pending-reap-probe'&&event.pgid===home)).toBe(true);
    expect(events.filter(event=>event.kind==='pending-reap-membership'&&event.pgid===home&&event.member)).toHaveLength(2);
    expect(events.some(event=>event.kind==='denied-repeat-kill')).toBe(false);
    expect(events.filter(event=>event.kind==='signal'&&event.signal==='SIGTERM'&&event.pgid===home)).toHaveLength(1);
    expect(['worker','descendant','library','library-descendant','web'].every(name=>f.gone(f.pid(name)))).toBe(true);
    f.metrics.stopMs=Date.now()-stoppingAt;expect(f.metrics.stopMs).toBeGreaterThanOrEqual(1900);expect(f.metrics.stopMs).toBeLessThan(5000);
    expect(f.log()).not.toMatch(/无法停止|无法检查|未全部退出/);
  }finally{await f.cleanup();}
},12000);

test.each(['first-kill-live','first-kill-unknown'])('managed startup preserves first KILL %s failure while other groups finish',async mode=>{
  const f=await managedFixture('running',{FIXTURE_WORKER_STOP_DELAY:'2700',FIXTURE_ESCALATION_PROBE:mode});
  try{
    await f.wait(()=>f.exists('worker')&&f.exists('descendant')&&f.exists('library')&&f.exists('library-descendant')&&f.exists('web'));
    f.child.kill('SIGTERM');const [code]=await f.exited;
    expect(code,f.log()).not.toBe(0);
    const events=f.stopEvents(),home=f.pid('worker');
    expect(events.filter(event=>event.kind==='denied-first-kill'&&event.pgid===home)).toHaveLength(1);
    for(const name of ['worker','library','web'])expect(events.filter(event=>event.kind==='signal'&&event.signal==='SIGKILL'&&event.pgid===f.pid(name))).toHaveLength(1);
    const deniedIndex=events.findIndex(event=>event.kind==='denied-first-kill');
    for(const name of ['library','web'])expect(events.slice(deniedIndex+1).some(event=>event.kind==='signal'&&event.signal==='SIGKILL'&&event.pgid===f.pid(name))).toBe(true);
    if(mode==='first-kill-live')expect(events.some(event=>event.kind==='ps-membership'&&event.pgid===home&&event.member)).toBe(true);
    else expect(events.some(event=>event.kind==='first-kill-ps-failure'&&event.pgid===home)).toBe(true);
    expect(['worker','descendant','library','library-descendant','web'].every(name=>f.gone(f.pid(name)))).toBe(true);
    expect(f.log()).toMatch(/无法停止本地服务进程组/);expect(f.log()).not.toMatch(/at signalGroup|at Timeout\._onTimeout/);
    if(mode==='first-kill-unknown')expect(f.log()).toMatch(/injected first KILL membership read failure/);
  }finally{await f.cleanup();}
},12000);

test('startup binds child and identity to one config snapshot', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'runtime-snapshot-')));
  for (const name of ['start-local.mjs', 'runtime-config.mjs', 'runtime-database-identity.mjs']) copyFileSync(fileURLToPath(new URL(name, import.meta.url)), join(dir, name));
  const first = join(dir, 'first.sqlite'), second = join(dir, 'second.sqlite'), config = join(dir, 'config.json');
  writeFileSync(first, ''); writeFileSync(second, '');
  writeFileSync(config, JSON.stringify({ databasePath: first, role: 'test' }));
  writeFileSync(join(dir, 'preload.mjs'), `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module'; const read=fs.readFileSync; let count=0; fs.readFileSync=(path,...args)=>{if(path===process.env.TRADEREVIEW_RUNTIME_CONFIG){count++; fs.writeFileSync(process.env.COUNT_FILE,String(count)); if(count>1)return JSON.stringify({databasePath:process.env.SECOND,role:'deployment'});} return read(path,...args)}; syncBuiltinESMExports();`);
  writeFileSync(join(dir, 'start-production.mjs'), `import {writeFileSync} from 'node:fs'; writeFileSync(process.env.CHILD_FILE,JSON.stringify({path:process.env.TRADEREVIEW_DB_PATH,role:process.env.TRADEREVIEW_DB_ROLE}));`);
  const env = { ...process.env, TRADEREVIEW_DB_PATH: '', TRADEREVIEW_DB_ROLE: '', TRADEREVIEW_RUNTIME_CONFIG: config, TRADEREVIEW_HOME_WORKER: '0', TRADEREVIEW_LIBRARY_WORKER: '0', COUNT_FILE: join(dir,'count'), CHILD_FILE: join(dir,'child'), SECOND: second };
  delete env.TRADEREVIEW_DB_ROLE;
  try {
    const child = spawn(process.execPath, ['--import',join(dir,'preload.mjs'),join(dir,'start-local.mjs')], {env});
    let output=''; child.stdout.on('data', b=>output+=b); child.stderr.on('data', b=>output+=b);
    const [code] = await once(child, 'exit');
    expect(code, output).toBe(0);
    expect(readFileSync(join(dir,'count'),'utf8')).toBe('1');
    expect(JSON.parse(readFileSync(join(dir,'child'),'utf8'))).toEqual({path:first,role:'test'});
    const line=output.split('\n').find(x=>x.startsWith('[TradeReview database] '));
    expect(JSON.parse(line.slice('[TradeReview database] '.length))).toMatchObject({path:first,role:'test',pathSource:'config'});
  } finally { rmSync(dir,{recursive:true,force:true}); }
}, 10000);

test('library worker defaults on and shares explicit database',async()=>{
  const f=await managedFixture('running',{TRADEREVIEW_HOME_WORKER:'0'});
  try {
    await f.wait(()=>f.exists('library')&&f.exists('library-descendant')&&f.exists('web'));
    expect(f.libraryInfo().path).toBe(f.databasePath);
    if (process.platform !== 'win32') expect(statSync(f.databasePath).mode & 0o777).toBe(0o600);
    const db = new DatabaseSync(f.databasePath, {readOnly:true});
    try {
      expect(db.prepare('PRAGMA journal_mode').get().journal_mode).toBe('wal');
      expect(db.prepare('SELECT count(*) AS n FROM sqlite_master').get().n).toBe(0);
    } finally { db.close(); }
    f.child.kill('SIGTERM');
    const [code]=await f.exited;
    expect(code,f.log()).toBe(0);
    await f.wait(()=>f.gone(f.pid('library'))&&f.gone(f.pid('library-descendant'))&&f.gone(f.pid('web')));
  } finally {await f.cleanup();}
},12000);

test('managed startup preserves existing databases and refuses orphan sidecars',async()=>{
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'managed-target-')));
  const path = join(dir,'existing.sqlite');
  try {
    const db = new DatabaseSync(path);
    try { db.exec('CREATE TABLE sentinel(value)'); } finally { db.close(); }
    const original = readFileSync(path);
    const env = {TRADEREVIEW_DB_PATH:path,TRADEREVIEW_DB_ROLE:'test',TRADEREVIEW_HOME_WORKER:'0'};
    const f = await managedFixture('running',env);
    try {
      await f.wait(()=>f.exists('library')&&f.exists('web'));
      expect(readFileSync(path)).toEqual(original);
    } finally { await f.cleanup(); }

    const missing = join(dir,'missing.sqlite');
    writeFileSync(missing+'-wal','sentinel');
    const blocked = await managedFixture('running',{...env,TRADEREVIEW_DB_PATH:missing});
    try {
      await blocked.wait(()=>blocked.child.exitCode!==null);
      expect(blocked.child.exitCode).not.toBe(0);
      expect(blocked.log()).toMatch(/Orphan SQLite sidecar/);
      expect(blocked.exists('library')||blocked.exists('web')||existsSync(missing)).toBe(false);
      expect(readFileSync(missing+'-wal','utf8')).toBe('sentinel');
    } finally { await blocked.cleanup(); }
  } finally { rmSync(dir,{recursive:true,force:true}); }
},15000);
test.each(['fail','zero'])('library worker %s exit stops other owned processes',async mode=>{
 const f=await managedFixture('running',{FIXTURE_LIBRARY:mode}); try {await f.wait(()=>f.child.exitCode!==null);expect(f.child.exitCode,f.log()).not.toBe(0);if(f.exists('web'))await f.wait(()=>f.gone(f.pid('web')));if(f.exists('worker'))await f.wait(()=>f.gone(f.pid('worker'))); } finally {await f.cleanup();}
},12000);
test('library worker can be disabled and help never starts it',async()=>{
 for(const [env,args] of [[{TRADEREVIEW_LIBRARY_WORKER:'0'},[]],[{},['--help']]]) {const f=await managedFixture('running',env,args);try {await f.wait(()=>f.exists('web'));if(!args.length)f.child.kill('SIGTERM');await f.exited;expect(f.exists('library')).toBe(false);}finally{await f.cleanup();}}
},12000);
test('invalid library worker configuration starts nothing',async()=>{const f=await managedFixture('running',{TRADEREVIEW_LIBRARY_WORKER:'bad'});try{await f.exited;expect(f.child.exitCode).not.toBe(0);expect(f.exists('library')).toBe(false);expect(f.exists('worker')).toBe(false);expect(f.exists('web')).toBe(false);expect(existsSync(f.databasePath)).toBe(false);}finally{await f.cleanup();}},10000);

test('unexpected web exit stops both workers and descendants',async()=>{
 const f=await managedFixture();try{await f.wait(()=>f.exists('worker')&&f.exists('library')&&f.exists('library-descendant')&&f.exists('web')); process.kill(f.pid('web'),'SIGKILL'); await f.exited; expect(f.child.exitCode,f.log()).not.toBe(0); await f.wait(()=>f.gone(f.pid('worker'))&&f.gone(f.pid('library'))&&f.gone(f.pid('library-descendant'))); }finally{await f.cleanup();}
},12000);
test('unexpected home worker exit stops library worker and web',async()=>{
 const f=await managedFixture();try{await f.wait(()=>f.exists('worker')&&f.exists('library')&&f.exists('library-descendant')&&f.exists('web')); process.kill(f.pid('worker'),'SIGKILL'); await f.exited; expect(f.child.exitCode,f.log()).not.toBe(0); await f.wait(()=>f.gone(f.pid('library'))&&f.gone(f.pid('library-descendant'))&&f.gone(f.pid('web'))); }finally{await f.cleanup();}
},12000);
