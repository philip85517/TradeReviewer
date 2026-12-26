import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { liveIndexRevision, matchingLiveDirectory, parseLiveBridge } from "../live-index-store";
import type { EpisodeReviewRecord } from "../../reviews/types";
import type { StoredInstrument } from "../sqlite-contracts";
import type { RecallReviewSummary } from "../../recall/summary";

export type VerifiedDirectoryRow = NonNullable<ReturnType<typeof matchingLiveDirectory>>;

export type VerifiedDirectoryFields = {
  instruments: StoredInstrument[];
  reviews: EpisodeReviewRecord[];
  recallSummaries: RecallReviewSummary[];
};

export type VerifiedDirectory = {
  stamp?: string;
  row: VerifiedDirectoryRow;
  fields: VerifiedDirectoryFields;
  liveDirectoryRevision: string;
};

const verifiedDirectories = new WeakMap<DatabaseSync, VerifiedDirectory>();

// `readLiveFillPage` keys its filtered-publication cache by the verified row
// object. Keep that identity only when every publication component is equal;
// comparing just digest/revision would allow a damaged or mixed-version row to
// borrow decoded fills from another publication.
function sameDirectoryPublication(left: VerifiedDirectoryRow, right: VerifiedDirectoryRow): boolean {
  return left.revision === right.revision
    && left.bridge === right.bridge
    && left.body === right.body
    && left.digest === right.digest;
}

function directoryStamp(database: DatabaseSync): string {
  // Cover instruments, reviews, recall_documents and the projection itself.
  // Unrelated writes conservatively expire this single-entry cache too.
  const row = database.prepare(`SELECT total_changes() AS local, data_version AS external, schema_version AS schema
    FROM pragma_data_version, pragma_schema_version`).get()!;
  return JSON.stringify(row);
}

/**
 * Read and validate the immutable directory publication and its static fields.
 *
 * The cache belongs to the SQLite connection, not a Store instance. A caller
 * transaction deliberately bypasses both reuse and publication so a rollback
 * cannot leave an uncommitted snapshot available to a later request.
 */
export function readVerifiedDirectory(
  database: DatabaseSync,
  cacheable: boolean,
  readFields: (bridge: ReadonlyMap<string, string>) => VerifiedDirectoryFields,
): VerifiedDirectory | null {
  const stamp = cacheable ? directoryStamp(database) : undefined;
  const cached = cacheable
    ? verifiedDirectories.get(database)
    : undefined;
  if (cached && cached.stamp === stamp) return cached;

  const revision = liveIndexRevision(database);
  const row = matchingLiveDirectory(database, revision);
  if (!row) return null;
  const bridge = parseLiveBridge(row.bridge);
  if (!bridge) return null;
  const fields = readFields(new Map(bridge));
  const liveDirectoryRevision = createHash("sha256").update(row.digest)
    .update(JSON.stringify(fields)).digest("hex");

  // Reuse the immutable publication object only after reading and comparing
  // the complete row. Static fields above are deliberately re-read on an
  // invalidated stamp, so reviews/instrument names still get a new revision.
  const publication = cached && sameDirectoryPublication(cached.row, row)
    ? cached.row
    : row;
  const snapshot = { stamp, row: publication, fields, liveDirectoryRevision };
  if (stamp !== undefined && stamp === directoryStamp(database)) {
    verifiedDirectories.set(database, snapshot);
  }
  return snapshot;
}
