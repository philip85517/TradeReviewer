import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const MANIFEST_PATH = "conf/eslint-archives.json";
const BASELINE = "83d620a337b9f12ac6e38febdd2cffef556074b0";

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function fail(message) {
  throw new Error(`archive integrity check failed: ${message}`);
}

function safeRelativePath(value, index) {
  if (typeof value !== "string" || value.length === 0) {
    fail(`files[${index}].path must be a non-empty string`);
  }
  if (
    value.includes("\\")
    || value.includes("\0")
    || path.isAbsolute(value)
    || path.win32.isAbsolute(value)
    || value.split("/").some((part) => part === "" || part === "." || part === "..")
    || path.posix.normalize(value) !== value
    || [..."*?[]{}!+@()"].some((character) => value.includes(character))
  ) {
    fail(`files[${index}].path is not an exact safe relative path: ${JSON.stringify(value)}`);
  }
  return value;
}

function readOriginal(relativePath, expectedDigest, expectedSize) {
  const filename = path.join(ROOT, relativePath);
  const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!stat?.isFile() || fs.realpathSync(filename) !== filename) {
    fail(`${relativePath}: missing, non-regular file or symlink in path`);
  }
  const bytes = fs.readFileSync(filename);
  if ((expectedSize !== undefined && bytes.length !== expectedSize) || sha256(bytes) !== expectedDigest) {
    fail(`${relativePath}: byte length or SHA-256 changed`);
  }
  return bytes;
}

export function archiveConfig(expectedManifestHash) {
  // Verify before file discovery so deletion cannot silently reduce coverage.
  const manifest = JSON.parse(readOriginal(MANIFEST_PATH, expectedManifestHash).toString("utf8"));
  if (manifest.baseline !== BASELINE || manifest.files.length !== 61) {
    fail("unexpected archive baseline or count");
  }

  const digests = new Map();
  const files = manifest.files.map((entry, index) => {
    const relativePath = safeRelativePath(entry.path, index);
    const filename = path.join(ROOT, relativePath);
    if (digests.has(filename)) fail(`duplicate path ${relativePath}`);
    readOriginal(relativePath, entry.sha256, entry.bytes);
    digests.set(filename, entry.sha256);
    return relativePath;
  });

  return {
    files,
    processor: {
      preprocess(text, filename) {
        // Editors and --stdin can supply different text for a verified path.
        return digests.get(filename) === sha256(text) ? [] : [text];
      },
      postprocess(messageLists) {
        return messageLists.flat();
      },
    },
  };
}
