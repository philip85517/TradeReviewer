import type { readResearch } from "../strategy/research-service";

export type ReplayDay = ReturnType<typeof readResearch> & { amountPrecision?: 40 };
export type ReplayBar = {
  date: string;
  open: string;
  high: string;
  low: string;
  close: string;
  weekEnd: boolean;
};
export type ReplaySource = "step" | "play" | "target" | "retry";
export type ReplayRequest = {
  id: string;
  action: "open" | "step" | "view" | "group" | "nextFill";
  group?: number;
  revision?: number;
  event?: number;
  source?: ReplaySource;
  expected?: number;
  key?: string;
  version?: number;
};
export type ReplayProgress = {
  revision: number;
  date: string;
  view: number;
  failure?: { date: string; reason: string };
};
export type ReplaySeen = {
  date: string;
  at: string;
  source: ReplaySource | "group" | "view" | "copy";
};
export type Replay = {
  id: string;
  version: number;
  group: number;
  event?: number;
  common: number;
  days: ReplayDay[];
  bars: Record<string, ReplayBar[]>;
  progress: ReplayProgress[];
  seen: ReplaySeen | null;
  notice?: string;
};

/** Only days and bars are appended to the prior projection at appendFrom. */
export type ReplayDelta = Replay & { appendFrom: number };

export type ResultSnapshot = Pick<Replay, "id" | "version" | "seen" | "bars" | "progress" | "common"> & {
  groups: ReplayDay[][];
};
export type ReplayLocation = {
  group: number;
  revision: number;
  event?: number;
  symbol?: string;
  detail?: string;
};
