import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("help works without a database", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/library-worker.mjs", "--help"],
    { encoding: "utf8", env: { ...process.env, TRADEREVIEW_DB_PATH: "" } },
  );
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--once/);
});

import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  readdirSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";

const resourceRoot = process.env.TRADEREVIEW_TEST_RESOURCE_ROOT;
if (!resourceRoot) throw new Error("Managed test resource root is required");
const run = (path, args = ["--once"]) =>
  spawnSync(process.execPath, ["scripts/library-worker.mjs", ...args], {
    encoding: "utf8",
    env: { ...process.env, TRADEREVIEW_DB_PATH: path },
    timeout: 30000,
  });
const childCloses = new WeakMap();
function spawnWorker(...args) {
  const child = spawn(...args);
  childCloses.set(child, new Promise(resolveClose => child.once("close", resolveClose)));
  return child;
}
async function cleanupChild(child) {
  if (!child) return;
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  await childCloses.get(child);
}
const parse = (result) => JSON.parse(result.stdout.trim().split("\n").at(-1));
const source = (run, role, file = "source_2026-01-01.csv") =>
  JSON.stringify({
    source: {
      platform: "tradingview",
      simulationRunId: run,
      simulationTradeId: "1",
      simulationRole: role,
      fileName: file,
    },
  });
function add(db, run, file) {
  const q = db.prepare(
    "INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  for (const role of ["entry", "exit"])
    q.run(
      `${run}-${role}`,
      "CN-SH:1",
      "a",
      role === "entry" ? "buy" : "sell",
      role === "entry" ? "2020-01-01" : "2020-01-02",
      "2",
      role === "entry" ? "10" : "15",
      "1",
      "CNY",
      source(run, role, file),
      "simulation",
      run,
    );
}

test("invalid paths have no side effects", () => {
  const dir = mkdtempSync(join(resourceRoot, "invalid-path-"));
  const missing = join(dir, "absent", "test.sqlite");
  try {
    assert.equal(existsSync(missing), false);
    for (const path of ["", "relative.sqlite", missing]) assert.notEqual(run(path).status, 0);
    assert.equal(existsSync(join(dir, "absent")), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A missing practice date is a data quarantine, not an infrastructure
// failure. Force a real transaction rollback to test worker retry behavior.
function interruptPublication(db) {
  db.exec(`CREATE TRIGGER interrupt_publication BEFORE INSERT ON library_projection_practices
    BEGIN SELECT RAISE(ABORT, 'publication interrupted'); END`);
}

test("once publishes, quarantines a bad date, and resumes after restart", () => {
  const dir = mkdtempSync(join(resourceRoot, "library-projection-worker-"));
  const path = join(dir, "test.sqlite");
  writeFileSync(path, "");
  let db;
  try {
    assert.equal(parse(run(path)).result, "idle");
    db = new DatabaseSync(path);
    db.exec(
      "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')",
    );
    add(db, "run");
    db.close(); db = undefined;
    const first = parse(run(path));
    assert.equal(first.queue, "business");
    assert.equal(first.result, "published");
    assert.ok(first.evidencePendingCount > 0);
    const second = parse(run(path));
    assert.equal(second.queue, "evidence");
    assert.equal(second.result, "published");
    assert.equal(second.evidencePendingCount, 0);
    assert.deepEqual(readdirSync(resourceRoot).filter(n => n.startsWith("library-worker-runtime-")), []);
    db = new DatabaseSync(path);
    assert.equal(db.prepare("SELECT status FROM recall_evidence_scopes WHERE account='a' AND instrument='CN-SH:1'").get().status, "ready");
    let summary = JSON.parse(
      db.prepare("SELECT model_json FROM library_projection_practices").get()
        .model_json,
    );
    assert.equal(summary.row.net.value.amount, "8");
    db.prepare("UPDATE executions SET fee='2' WHERE id='run-entry'").run();
    db.close(); db = undefined;
    assert.equal(parse(run(path)).result, "published");
    db = new DatabaseSync(path);
    summary = JSON.parse(
      db.prepare("SELECT model_json FROM library_projection_practices").get()
        .model_json,
    );
    assert.equal(summary.row.net.value.amount, "7");
    db.prepare(
      "UPDATE executions SET evidence_json=? WHERE id='run-entry'",
    ).run(source("run", "entry", "bad.csv"));
    db.prepare("UPDATE executions SET evidence_json=? WHERE id='run-exit'").run(
      source("run", "exit", "bad.csv"),
    );
    db.close(); db = undefined;
    const isolated = run(path);
    assert.equal(isolated.status, 0);
    assert.equal(parse(isolated).result, "published");
    assert.equal(parse(isolated).pendingCount, 0);
    assert.deepEqual(readdirSync(resourceRoot).filter(n => n.startsWith("library-worker-runtime-")), []);
    db = new DatabaseSync(path);
    assert.equal(db.prepare("SELECT last_error FROM library_projection_head").get().last_error, null);
    assert.equal(db.prepare("SELECT count(*) n FROM library_projection_versions WHERE dirty=1").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM library_projection_practices").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM executions").get().n, 2);
    db.prepare(
      "UPDATE executions SET evidence_json=? WHERE id='run-entry'",
    ).run(source("run", "entry"));
    db.prepare("UPDATE executions SET evidence_json=? WHERE id='run-exit'").run(
      source("run", "exit"),
    );
    db.close(); db = undefined;
    assert.equal(parse(run(path)).result, "published");
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loop publishes three changes and exits cleanly", async () => {
  const dir = mkdtempSync(join(resourceRoot, "library-projection-worker-"));
  const path = join(dir, "test.sqlite");
  writeFileSync(path, "");
  let child, db;
  try {
    assert.equal(parse(run(path)).result, "idle");
    db = new DatabaseSync(path);
    db.exec(
      "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')",
    );
    add(db, "run");
    const before = new Set(
      readdirSync(resourceRoot).filter((n) =>
        n.startsWith("library-worker-runtime-"),
      ),
    );
    child = spawnWorker(process.execPath, ["scripts/library-worker.mjs"], {
      env: { ...process.env, TRADEREVIEW_DB_PATH: path },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let buffer = "",
      errors = "",
      publications = 0, evidencePublications = 0, updated = 0,
      settled = false;
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    await new Promise((resolveDone, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`loop timed out: ${buffer} ${errors}`)),
        20000,
      );
      child.on("error", reject);
      child.on("exit", (code) => {
        if (!settled)
          reject(new Error(`worker exited early: ${code} ${errors}`));
      });
      child.stdout.on("data", (chunk) => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          const result = JSON.parse(line);
          if (result.queue === "evidence" && result.result === "published") {
            evidencePublications++;
            if (publications > updated && publications < 3) {
              updated = publications;
              db.prepare("UPDATE executions SET fee=? WHERE id='run-entry'").run(String(publications + 1));
            }
          }
          if (result.queue !== "business" || result.result !== "published") continue;
          publications++;
          if (publications === 3) {
            settled = true;
            clearTimeout(timeout);
            resolveDone();
          }
        }
      });
    });
    assert.ok(evidencePublications > 0, "evidence progresses while business remains active");
    const exited = new Promise((resolveExit, reject) => {
      child.once("exit", (code, signal) =>
        code === 0 && signal === null
          ? resolveExit()
          : reject(new Error(`exit ${code}/${signal}: ${errors}`)),
      );
    });
    child.kill("SIGTERM");
    await exited;
    assert.equal(
      JSON.parse(
        db.prepare("SELECT model_json FROM library_projection_practices").get()
          .model_json,
      ).row.net.value.amount,
      "6",
    );
    db.close(); db = undefined;
    const after = readdirSync(resourceRoot).filter(
      (n) => n.startsWith("library-worker-runtime-") && !before.has(n),
    );
    assert.deepEqual(after, []);
    const remaining = parse(run(path));
    assert.equal(remaining.queue, "evidence");
    assert.ok(["published", "idle"].includes(remaining.result));
    assert.equal(parse(run(path)).result, "idle");
  } finally {
    await cleanupChild(child);
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("worker publishes real SqliteStore import and revision", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    resolve: { alias: { "server-only": resolve("tests/server-only.ts") } },
    logLevel: "error",
  });
  const dir = mkdtempSync(join(resourceRoot, "library-projection-worker-"));
  const path = join(dir, "test.sqlite");
  writeFileSync(path, "");
  let db;
  try {
    assert.equal(parse(run(path)).result, "idle");
    const { SqliteStore } = await server.ssrLoadModule(
      "/app/lib/storage/sqlite-store.ts",
    );
    db = new DatabaseSync(path);
    const store = new SqliteStore(db);
    const instrument = {
      id: "CN-SH:1",
      symbol: "1",
      name: "name",
      market: "CN-SH",
      currency: "CNY",
    };
    const sourceBase = {
      platform: "tradingview",
      inputKind: "tradingview",
      tradeNature: "simulation",
      simulationRunId: "run",
      simulationTradeId: "1",
      timePrecision: "date-only",
      sourceTimezone: "Asia/Shanghai",
      fileName: "source_2026-01-01.csv",
    };
    const make = (role) => ({
      id: role,
      source: {
        ...sourceBase,
        simulationRole: role,
        row: role === "entry" ? 1 : 2,
      },
      accountId: "a",
      accountLabel: "a",
      instrument,
      side: role === "entry" ? "buy" : "sell",
      executedAt:
        role === "entry" ? "2020-01-01T00:00:00Z" : "2020-01-02T00:00:00Z",
      quantity: "2",
      price: role === "entry" ? "10" : "15",
      fee: "1",
    });
    store.mergeExecutions([make("entry"), make("exit")]);
    assert.equal(parse(run(path)).result, "published");
    let summary = JSON.parse(
      db.prepare("SELECT model_json FROM library_projection_practices").get()
        .model_json,
    );
    assert.equal(summary.row.net.value.amount, "8");
    const before = store.getExecutions().find((x) => x.id === "entry");
    store.reviseTrades({
      id: "revision",
      instrumentId: instrument.id,
      accountId: "a",
      reason: "fee",
      changes: [{ before, after: { ...before, fee: "2" } }],
    });
    assert.equal(parse(run(path)).result, "published");
    summary = JSON.parse(
      db.prepare("SELECT model_json FROM library_projection_practices").get()
        .model_json,
    );
    assert.equal(summary.row.net.value.amount, "7");
    db.close(); db = undefined;
  } finally {
    db?.close();
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loop backs off after failures and resumes after correction", async () => {
  const dir = mkdtempSync(join(resourceRoot, "library-projection-worker-"));
  const path = join(dir, "test.sqlite");
  writeFileSync(path, "");
  let child, db;
  try {
    assert.equal(parse(run(path)).result, "idle");
    db = new DatabaseSync(path);
    db.exec(
      "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')",
    );
    add(db, "run");
    interruptPublication(db);
    child = spawnWorker(process.execPath, ["scripts/library-worker.mjs"], {
      env: { ...process.env, TRADEREVIEW_DB_PATH: path },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let buffer = "",
      errors = "",
      failures = [], evidenceBetweenFailures = false,
      settled = false;
    child.stderr.on("data", (data) => (errors += data));
    await new Promise((done, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`timeout ${errors}`)),
        15000,
      );
      child.on("error", reject);
      child.on("exit", (code) => {
        if (!settled) reject(new Error(`exit ${code} ${errors}`));
      });
      child.stdout.on("data", (data) => {
        buffer += data;
        let i;
        while ((i = buffer.indexOf("\n")) >= 0) {
          const result = JSON.parse(buffer.slice(0, i));
          buffer = buffer.slice(i + 1);
          if (result.queue === "evidence" && result.result === "published" && failures.length) evidenceBetweenFailures = true;
          if (result.queue === "business" && result.result === "failed") {
            failures.push(Date.now());
            if (failures.length === 3) {
              db.exec("DROP TRIGGER interrupt_publication");
            }
          }
          if (result.queue === "business" && result.result === "published") {
            settled = true;
            clearTimeout(timer);
            done();
          }
        }
      });
    });
    assert.ok(evidenceBetweenFailures, "evidence queue runs while business backs off");
    assert.ok(failures[1] - failures[0] >= 200);
    assert.ok(failures[2] - failures[1] >= 400);
    const exited = new Promise((resolveExit) =>
      child.once("exit", resolveExit),
    );
    child.kill("SIGTERM");
    await exited;
    assert.equal(
      db.prepare("SELECT last_error FROM library_projection_head").get()
        .last_error,
      null,
    );
    db.close(); db = undefined;
  } finally {
    await cleanupChild(child);
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("signal during bundle import exits before opening SQLite or writing a runtime", async () => {
  const dir = mkdtempSync(join(resourceRoot, "library-projection-worker-"));
  const path = join(dir, "test.sqlite");
  writeFileSync(path, "");
  const fixture = join(dir, "slow.mjs");
  writeFileSync(fixture, `
    export function openLibraryProjectionWorker() { throw new Error('opened after shutdown'); }
    console.log("loading");
    await new Promise(resolve => setTimeout(resolve, 300));
  `);
  const child = spawnWorker(process.execPath, ["scripts/library-worker.mjs"], {
    env: { ...process.env, TRADEREVIEW_DB_PATH: path, TRADEREVIEW_LIBRARY_WORKER_BUNDLE: fixture },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await new Promise((done, reject) => {
      const timer = setTimeout(() => reject(new Error("bundle did not load")), 10000);
      child.once("error", reject);
      child.stdout.once("data", () => { clearTimeout(timer); done(); });
    });
    const exited = new Promise((done, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) =>
        code === 0 && signal === null
          ? done()
          : reject(new Error(`exit ${code}/${signal}`)),
      );
    });
    child.kill("SIGTERM");
    await exited;
    assert.equal(readFileSync(path).length, 0);
    assert.deepEqual(readdirSync(dir).sort(), ["slow.mjs", "test.sqlite"]);
    assert.deepEqual(readdirSync(resourceRoot).filter(n => n.startsWith("library-worker-runtime-")), []);
  } finally {
    await cleanupChild(child);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("injected failure closes child and database before deleting its directory", async () => {
  const dir = mkdtempSync(join(resourceRoot, "cleanup-order-"));
  const path = join(dir, "test.sqlite");
  writeFileSync(path, "");
  let child, db;
  const order = [];
  let injected;
  try {
    assert.equal(parse(run(path)).result, "idle");
    db = new DatabaseSync(path);
    child = spawnWorker(process.execPath, ["scripts/library-worker.mjs"], {
      env: { ...process.env, TRADEREVIEW_DB_PATH: path }, stdio: ["ignore", "pipe", "pipe"],
    });
    await new Promise((resolveReady, reject) => {
      const timer = setTimeout(() => reject(new Error("worker did not open")), 10000);
      child.once("error", reject);
      child.stdout.once("data", () => { clearTimeout(timer); resolveReady(); });
    });
    throw new Error("injected test failure");
  } catch (error) {
    injected = error;
  } finally {
    await cleanupChild(child); order.push("child-closed");
    db?.prepare("select 1").get(); db?.close(); order.push("db-closed");
    rmSync(dir, { recursive: true, force: true }); order.push("removed");
  }
  assert.match(injected.message, /injected test failure/);
  assert.deepEqual(order, ["child-closed", "db-closed", "removed"]);
  assert.equal(existsSync(dir), false);
});

test("pending scopes yield and both pending and idle shutdown cleanly", async () => {
  const dir = mkdtempSync(join(resourceRoot, "worker-yield-"));
  const path = join(dir, "test.sqlite"), preload = join(dir, "observe.cjs"), marks = join(dir, "immediates");
  let child, db;
  try {
    writeFileSync(path, "");
    assert.equal(parse(run(path)).result, "idle");
    db = new DatabaseSync(path);
    db.exec("INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')");
    for (let i = 0; i < 4; i++) {
      add(db, `scope${i}`);
      db.prepare("UPDATE executions SET account=? WHERE id IN (?,?)").run(`account${i}`, `scope${i}-entry`, `scope${i}-exit`);
    }
    writeFileSync(preload, `const fs=require('node:fs');const original=global.setImmediate;let sent=false;global.setImmediate=function(...args){if(new Error().stack.includes('library-worker.mjs')) { fs.appendFileSync(${JSON.stringify(marks)},'x'); if(process.env.STOP_ON_YIELD && !sent) { sent=true; process.nextTick(()=>process.kill(process.pid,'SIGTERM')); } } return original(...args)};`);
    const start = (stopOnYield = false) => spawnWorker(process.execPath, ["scripts/library-worker.mjs"], {
      env: { ...process.env, TRADEREVIEW_DB_PATH: path, TRADEREVIEW_TEST_RESOURCE_ROOT: dir, NODE_OPTIONS: `--require=${preload}`, STOP_ON_YIELD: stopOnYield ? "1" : "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const waitFor = (worker, predicate) => new Promise((resolveDone, reject) => {
      let buffer = "", errors = "";
      const timer = setTimeout(() => reject(new Error(`worker timeout ${buffer} ${errors}`)), 15000);
      worker.stderr.on("data", chunk => { errors += chunk; });
      worker.once("error", reject);
      worker.once("close", () => { clearTimeout(timer); reject(new Error(`worker closed early ${errors}`)); });
      worker.stdout.on("data", chunk => {
        buffer += chunk;
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          const result = JSON.parse(line);
          if (predicate(result)) { clearTimeout(timer); resolveDone(); return; }
        }
      });
    });
    child = start(true);
    await waitFor(child, result => result.queue === "business" && result.evidencePendingCount > 2);
    await childCloses.get(child);
    assert.equal(child.exitCode, 0);
    assert.ok(db.prepare("SELECT count(*) n FROM recall_evidence_scopes WHERE status='dirty'").get().n > 0);
    child = start();
    await waitFor(child, result => result.queue === "evidence" && result.result === "idle");
    assert.equal(db.prepare("SELECT count(*) n FROM recall_evidence_scopes WHERE status='ready' AND account LIKE 'account%'").get().n, 4);
    assert.ok(existsSync(marks), "pending work yields with setImmediate");
    child.kill("SIGTERM");
    await childCloses.get(child);
    assert.equal(child.exitCode, 0);
    assert.deepEqual(readdirSync(dir).filter(n => n.startsWith("library-worker-runtime-")), []);
  } finally {
    await cleanupChild(child);
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});


test("delayed business with empty evidence sleeps, responds to SIGTERM and later recovers", async () => {
 const dir=mkdtempSync(join(resourceRoot,"retry-idle-")), path=join(dir,"test.sqlite"), preload=join(dir,"observe.cjs"), marks=join(dir,"marks");
 let child, db;
 try {
  writeFileSync(path, ""); assert.equal(parse(run(path)).result,"idle");
  db=new DatabaseSync(path);
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')");
  add(db,"run");
  interruptPublication(db);
  writeFileSync(preload, `const fs=require('node:fs'); const orig=global.setImmediate; global.setImmediate=function(...args){if(new Error().stack.includes('library-worker.mjs')) fs.appendFileSync(${JSON.stringify(marks)},'x');return orig(...args)};`);
  child=spawnWorker(process.execPath,["scripts/library-worker.mjs"],{env:{...process.env,TRADEREVIEW_DB_PATH:path,TRADEREVIEW_TEST_RESOURCE_ROOT:dir,NODE_OPTIONS:`--require=${preload}`},stdio:["ignore","pipe","pipe"]});
  await new Promise((done,reject)=>{
   let buffer="", failures=0, started=false;
   const timeout=setTimeout(()=>reject(new Error("retry idle timeout")),12000);
   child.once("error",reject); child.once("close",()=>{clearTimeout(timeout); if(!started) reject(new Error("worker closed early"));});
   child.stdout.on("data",chunk=>{buffer+=chunk;let i;while((i=buffer.indexOf("\n"))>=0){
    const result=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);
    if(result.queue==="business" && result.result==="failed") failures++;
    if(!started && failures>=2 && result.queue==="evidence" && result.result==="idle" && result.evidencePendingCount===0){
     started=true; const before=existsSync(marks)?readFileSync(marks,"utf8").length:0;
     setTimeout(()=>{try{const after=existsSync(marks)?readFileSync(marks,"utf8").length:0;assert.ok(after-before<=2,`busy loop: ${after-before} immediate callbacks`);clearTimeout(timeout);done();}catch(error){clearTimeout(timeout);reject(error);}},150);
    }
   }});
  });
  child.kill("SIGTERM"); await childCloses.get(child); assert.equal(child.exitCode,0);
  assert.deepEqual(readdirSync(dir).filter(n=>n.startsWith("library-worker-runtime-")),[]);
  assert.match(db.prepare("SELECT last_error FROM library_projection_head").get().last_error, /publication interrupted/);
  db.exec("DROP TRIGGER interrupt_publication");
  assert.equal(parse(run(path)).result,"published");
 } finally {await cleanupChild(child);db?.close();rmSync(dir,{recursive:true,force:true});}
});
