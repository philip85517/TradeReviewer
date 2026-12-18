import { createHash } from "node:crypto";
import { realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Tiny, self-contained deployment target. No production metadata or source
// database is used; both commits are explicitly approved for this schema only.
export async function prepareWriterFixture(root, targetDir) {
  const databasePath = join(await realpath(root), "database.sqlite");
  const checksum = "1".repeat(64);
  const db = new DatabaseSync(databasePath);
  try {
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL)");
    db.prepare("INSERT INTO schema_migrations VALUES (1, ?)").run(checksum);
  } finally { db.close(); }
  const { dev, ino } = await stat(databasePath, { bigint: true });
  const config = {
    databasePath, hostname: "127.0.0.1", port: 4321, role: "deployment",
    databaseWriter: {
      device: String(dev), inode: String(ino),
      commits: ["a".repeat(40), "b".repeat(40)],
      migrationsSha256: createHash("sha256").update(JSON.stringify([[1, checksum]])).digest("hex"),
    },
  };
  await writeFile(join(targetDir, "config", "runtime.json"), JSON.stringify(config));
  return config;
}
