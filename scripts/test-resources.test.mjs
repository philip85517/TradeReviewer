import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { symlinkSync, renameSync, readFileSync } from 'node:fs';
import { createTestSession, cleanupExpiredSessions } from './test-resources.mjs';
test('cleans owned resources and is idempotent', async () => {
 const cwd=mkdtempSync(join('/private/tmp','resources-'));
 try { const s=createTestSession({cwd,minFreeBytes:0,estimatedBytes:1}); writeFileSync(join(s.root,'test.sqlite'), 'fixture'); await s.finish({status:'PASS'}); assert.equal(existsSync(s.root),false); await s.finish({status:'PASS'}); } finally {rmSync(cwd,{recursive:true,force:true});}
});
test('failure retention and unsafe cleanup', async () => {
 const cwd=mkdtempSync(join('/private/tmp','resources-'));
 try { const s=createTestSession({cwd,minFreeBytes:0,estimatedBytes:1,retainFailure:true}); await assert.rejects(s.finish({status:'FAIL',cleanupSafe:false})); assert.ok(existsSync(s.root)); await s.finish({status:'FAIL',summary:'failed'}); assert.ok(existsSync(s.root)); } finally {rmSync(cwd,{recursive:true,force:true});}
});
test('rejects insufficient free space', () => {
 const cwd=mkdtempSync(join('/private/tmp','resources-'));
 try { assert.throws(()=>createTestSession({cwd,minFreeBytes:Number.MAX_SAFE_INTEGER-1,estimatedBytes:1}),/insufficient free/); assert.equal(existsSync(join(cwd,'.data')),false); assert.equal(existsSync(join(cwd,'.scratch')),false); } finally {rmSync(cwd,{recursive:true,force:true});}
});
test('open SQLite blocks deletion until closed', async () => {
 const cwd=mkdtempSync(join('/private/tmp','resources-'));
 try { const s=createTestSession({cwd,minFreeBytes:0,estimatedBytes:1}); const db=new DatabaseSync(join(s.root,'db.sqlite')); db.exec('create table t (x); insert into t values (1)'); await assert.rejects(s.finish({status:'PASS'}),/handles/); db.close(); const result=await s.finish({status:'PASS',summary:{message:'ok'}}); assert.equal(result.removed,true); assert.deepEqual(await s.finish({status:'PASS'}),result); assert.deepEqual(JSON.parse(readFileSync(result.resultPath)).summary,{message:'ok'}); } finally {rmSync(cwd,{recursive:true,force:true});}
});
test('rejects symlinks and replaced roots or manifests', async () => {
 const cwd=mkdtempSync(join('/private/tmp','resources-'));
 try { symlinkSync('/private/tmp',join(cwd,'.data')); assert.throws(()=>createTestSession({cwd,minFreeBytes:0,estimatedBytes:1}),/symlink/); rmSync(join(cwd,'.data')); const s=createTestSession({cwd,minFreeBytes:0,estimatedBytes:1}); const mf=join(s.root,'manifest.json'); renameSync(mf,mf+'.old'); symlinkSync(mf+'.old',mf); await assert.rejects(s.finish({status:'PASS'})); rmSync(mf); renameSync(mf+'.old',mf); renameSync(s.root,s.root+'.old'); symlinkSync(s.root+'.old',s.root); assert.throws(()=>s.checkBudget()); await assert.rejects(s.finish({status:'PASS'})); } finally {rmSync(cwd,{recursive:true,force:true});}
});
test('budget overrun and retention limit remove failure resources', async () => {
 const cwd=mkdtempSync(join('/private/tmp','resources-'));
 try { const s=createTestSession({cwd,minFreeBytes:0,estimatedBytes:1,maxBytes:512,retainFailure:true,retentionLimitBytes:512}); writeFileSync(join(s.root,'log'),Buffer.alloc(1024)); assert.throws(()=>s.checkBudget(),/budget/); assert.equal((await s.finish({status:'FAIL'})).removed,true); } finally {rmSync(cwd,{recursive:true,force:true});}
});
test('expired dead owner is dry-run then removed, active owner protected', async () => {
 const cwd=mkdtempSync(join('/private/tmp','resources-'));
 try { const s=createTestSession({cwd,minFreeBytes:0,estimatedBytes:1}); const now=Date.now()+2*86400000; assert.equal(cleanupExpiredSessions({cwd,now})[0].eligible,false); const file=join(s.root,'manifest.json'); const m=JSON.parse(readFileSync(file)); m.ownerPID=2147483647; writeFileSync(file,JSON.stringify(m)); assert.equal(cleanupExpiredSessions({cwd,now})[0].eligible,true); assert.ok(existsSync(s.root)); assert.equal(cleanupExpiredSessions({cwd,now,apply:true})[0].removed,true); assert.deepEqual(cleanupExpiredSessions({cwd,now,apply:true}),[]); } finally {rmSync(cwd,{recursive:true,force:true});}
});

test('PASS removes resources even with failure retention enabled', async () => {
 const cwd=mkdtempSync(join('/private/tmp','resources-'));
 try { const s=createTestSession({cwd,minFreeBytes:0,estimatedBytes:1,retainFailure:true}); const result=await s.finish({status:'PASS'}); assert.equal(result.retained,false); assert.equal(existsSync(s.root),false); } finally {rmSync(cwd,{recursive:true,force:true});}
});
