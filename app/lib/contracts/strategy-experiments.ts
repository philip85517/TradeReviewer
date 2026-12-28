import type { Method } from "./strategy-catalog";
import type { ResearchTerm, ResearchWindow } from "../market/research-calendar";
export type Allocation = {
  id: string;
  version: number;
  cash: string;
  fee: string;
  tax: string;
  slippage: string;
}; // rates as % e.g. "0.03"
export type Coverage = {
  token: string;
  eligible: string[];
  gaps: { id: string; reason: string }[];
  start: string;
  end: string;
};
export type Draft = {
  coverageToken?: string;
  copiedFrom?: string;
  id: string;
  revision: number;
  step: 1 | 2 | 3 | 4;
  name: string;
  date: string;
  time: string;
  timeZone?: "Asia/Shanghai" | "UTC";
  market: string;
  universe: string;
  term: ResearchTerm;
  blind: boolean;
  allowPartial: boolean;
  query: string;
  groups: Allocation[];
};
export function newDraft(): Draft {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    step: 1,
    name: "",
    date: "2024-06-14",
    time: "16:00",
    timeZone: "Asia/Shanghai",
    market: "CN-SH",
    universe: "sample",
    term: "3m",
    blind: true,
    allowPartial: false,
    query: "",
    groups: [],
  };
}
export function allocation(m: Method): Allocation {
  return { id: m.id, version: m.version, cash: "", fee: "", tax: "", slippage: "" };
}
export type PreviewGroup = {
  method: Method;
  rows: {
    symbol: string;
    reason: string;
    close: string;
    quantity: number;
    weight: string;
    publicAt: string;
  }[];
  cashWeight: string;
  message: string;
}; // weights percent string without %
export type Preview = {
  coverage?: Coverage;
  fingerprint: string;
  snapshot: string;
  window: ResearchWindow;
  groups: PreviewGroup[];
};
export type Experiment = {
  lastView?: { group: number; date: string };
  seen?: import("./strategy-replay").ReplaySeen;
  draft: Draft;
  updatedAt: string;
  status: "草稿" | "未开始" | "暂停" | "失败" | "完成";
  failure?: string;
  preview?: Preview;
  runs: { id: string; revision: number; date: string; cash: string; netAsset: string; holdings: number }[];
};
