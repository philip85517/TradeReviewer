import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, access, rm, symlink, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { statSync } from 'node:fs';
import { copyResource } from './test-resource-copy.mjs';

test('copies bytes, filters env, preserves symlinks, and interrupts between chunks', async () => {
 const root = await mkdtemp(join(tmpdir(), 'resource-copy-'));
 try {
  const src = join(root,'src'), dest = join(root,'dest'); await mkdir(src);
  const bytes = Buffer.alloc(2500, 42); await writeFile(join(src,'file'),bytes); await writeFile(join(src,'.env.local'),'secret'); await symlink('file',join(src,'link'));
  await copyResource(src,dest,{chunkSize:1024});
  assert.deepEqual(await readFile(join(dest,'file')),bytes); await assert.rejects(access(join(dest,'.env.local'))); assert.equal((await lstat(join(dest,'link'))).isSymbolicLink(),true);
  for (const reason of ['cancel', 'budget']) {
   const target = join(root, reason);
   await assert.rejects(copyResource(join(src,'file'),target,{chunkSize:1024,check(){
    try { if (statSync(target).size >= 1024) throw Error(reason); } catch (error) { if (error.code !== 'ENOENT') throw error; }
   }}),new RegExp(reason));
   const size = statSync(target).size; assert.ok(size >= 1024 && size < bytes.length);
   await rm(target); await assert.rejects(access(target));
  }
 } finally { await rm(root,{recursive:true,force:true}); }
});
