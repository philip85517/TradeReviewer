import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
  linkSync,
} from "node:fs";
import { dirname, extname, basename, join } from "node:path";
import { randomUUID } from "node:crypto";

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const PRIVATE_MODE = 0o600;

function dayAt(ms) {
  return new Date(ms + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function regularFile(stat, label) {
  if (!stat.isFile() || stat.nlink !== 1) {
    throw new Error(`service log path is not a private regular file: ${label}`);
  }
}

function privateDirectory(path) {
  const stat = lstatSync(path);
  if (!stat.isDirectory()) throw new Error(`service log parent is not a directory: ${path}`);
}

function safeLstat(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function openPrivate(path, { exclusive = false } = {}) {
  const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_CREAT;
  const fd = openSync(path, exclusive ? flags | constants.O_EXCL : flags, PRIVATE_MODE);
  try {
    const stat = fstatSync(fd);
    regularFile(stat, path);
    fchmodSync(fd, PRIVATE_MODE);
    return { fd, stat };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function archiveName(path, day) {
  const file = basename(path);
  const extension = extname(file);
  const stem = extension ? file.slice(0, -extension.length) : file;
  return join(dirname(path), `${stem}.${day}.${randomUUID()}${extension || ".log"}`);
}

function writeAll(fd, data) {
  let offset = 0;
  while (offset < data.byteLength) {
    const written = writeSync(fd, data, offset, data.byteLength - offset);
    if (!written) throw new Error("service log write made no progress");
    offset += written;
  }
}

/**
 * Synchronous, private log sink used by one service owner.
 *
 * The active path is kept stable for the caller.  Completed files are moved
 * beside it with a date and a random suffix; no historical file is removed.
 */
export function createServiceLog(path, { now = Date.now, maxBytes = 8 * 1024 * 1024 } = {}) {
  if (typeof path !== "string" || !path || !Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new TypeError("invalid service log path or maxBytes");
  }
  const parent = dirname(path);
  privateDirectory(parent);

  let fd;
  let stat;
  const initial = safeLstat(path);
  if (initial) regularFile(initial, path);
  ({ fd, stat } = openPrivate(path));
  if (initial && !sameFile(initial, stat)) {
    closeSync(fd);
    throw new Error(`service log path changed while opening: ${path}`);
  }

  let size = stat.size;
  let activeDay = size ? dayAt(stat.mtimeMs) : dayAt(now());
  let closed = false;

  function currentDay() {
    return dayAt(now());
  }

  // If another process renamed/replaced the active pathname, only switch once
  // a new ordinary, single-link file can be opened.  Until then the old fd is
  // still valid and remains the write target.
  function reconnectIfDetached() {
    if (closed) return false;
    try {
      privateDirectory(parent);
      const pathStat = safeLstat(path);
      if (pathStat) regularFile(pathStat, path);
      const fdStat = fstatSync(fd);
      if (pathStat && sameFile(pathStat, fdStat)) {
        stat = fdStat;
        size = fdStat.size;
        return true;
      }
      const opened = openPrivate(path);
      const previous = fd;
      fd = opened.fd;
      stat = opened.stat;
      size = stat.size;
      activeDay = size ? dayAt(stat.mtimeMs) : dayAt(now());
      closeSync(previous);
      return true;
    } catch {
      return false;
    }
  }

  function rotate(day) {
    if (closed) return false;
    if (size === 0) {
      activeDay = day;
      return true;
    }

    try {
      const pathStat = safeLstat(path);
      const fdStat = fstatSync(fd);
      if (!pathStat) throw new Error("active service log pathname disappeared");
      regularFile(pathStat, path);
      if (!sameFile(pathStat, fdStat)) throw new Error("active service log pathname changed");
    } catch {
      return false;
    }

    let temporary;
    let temporaryPath;
    let archive;
    let linked = false;
    try {
      // Build the replacement before detaching the current file.  A failed
      // reopen therefore never destroys the only valid write handle.
      temporaryPath = join(parent, `.${basename(path)}.next.${randomUUID()}`);
      temporary = openPrivate(temporaryPath, { exclusive: true });
      archive = archiveName(path, activeDay);

      // link() reserves the archive name without overwrite races. The
      // following rename replaces the active name atomically, leaving the
      // final archive with a single link.
      linkSync(path, archive);
      linked = true;
      renameSync(temporaryPath, path);
      linked = false;
      const replacement = temporary;
      const previous = fd;
      fd = replacement.fd;
      temporary = null;
      try { closeSync(previous); } catch {}
      stat = replacement.stat;
      size = 0;
      activeDay = day;
      return true;
    } catch {
      if (temporary) try { closeSync(temporary.fd); } catch {}
      if (linked) try { unlinkSync(archive); } catch {}
      // Temporary files are not historical evidence; clean them when the
      // archive move did not complete. The old fd remains usable.
      if (temporaryPath) try { unlinkSync(temporaryPath); } catch {}
      return false;
    }
  }

  function check() {
    if (closed) return false;
    if (!reconnectIfDetached()) return false;
    const day = currentDay();
    if (size > 0 && (day !== activeDay || size >= maxBytes)) return rotate(day);
    if (size === 0) activeDay = day;
    return true;
  }

  function write(value) {
    if (closed) throw new Error("service log is closed");
    if (!Buffer.isBuffer(value) && typeof value !== "string" && !(value instanceof Uint8Array)) {
      throw new TypeError("service log write expects a string or Buffer");
    }
    const data = Buffer.isBuffer(value) ? value : Buffer.from(value);
    if (check() && size > 0 && size + data.byteLength > maxBytes) rotate(currentDay());
    writeAll(fd, data);
    size += data.byteLength;
    return data.byteLength;
  }

  function close() {
    if (closed) return;
    try { fsyncSync(fd); } catch {}
    closeSync(fd);
    closed = true;
  }

  return { write, check, close };
}
