import { lstat, mkdir, open, readdir, readlink, symlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

// Symlinks are copied as links, never traversed. Environment files are excluded.
export async function copyResource(source, destination, { check = () => {}, chunkSize = 1024 * 1024 } = {}) {
 if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 1024 * 1024) throw Error('invalid chunk size');
 check();
 if (basename(source).startsWith('.env')) return;
 const info = await lstat(source);
 check();
 if (info.isSymbolicLink()) { await symlink(await readlink(source), destination); return; }
 if (info.isDirectory()) {
  await mkdir(destination, { recursive: true, mode: info.mode });
  for (const entry of await readdir(source)) { check(); await copyResource(join(source, entry), join(destination, entry), { check, chunkSize }); }
  return;
 }
 if (!info.isFile()) throw Error(`unsupported source type: ${source}`);
 let input, output;
 try {
  input = await open(source, 'r'); output = await open(destination, 'w', info.mode);
  const buffer = Buffer.allocUnsafe(chunkSize);
  while (true) {
   check(); const { bytesRead } = await input.read(buffer, 0, buffer.length, null);
   if (!bytesRead) break;
   let offset = 0;
   while (offset < bytesRead) { check(); const { bytesWritten } = await output.write(buffer, offset, bytesRead - offset); if (!bytesWritten) throw Error('copy made no progress'); offset += bytesWritten; }
  }
  check();
 } finally { try { await input?.close(); } finally { await output?.close(); } }
}
