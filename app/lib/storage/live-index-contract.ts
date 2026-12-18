export type LiveIndexCounts = {
  executionCount: number;
  instrumentCount: number;
  episodeCount: number;
  holdingCount: number;
};

export type LiveIndexStatus = {
  state: "empty" | "missing" | "dirty" | "running" | "ready" | "stale" | "failed";
  phase?: "calculating" | "validating";
  marketBadgesOnly?: true;
  updatedAt?: string;
  counts?: LiveIndexCounts;
  revision: string;
};
