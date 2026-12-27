import { useMemo, useState } from "react";
import type { ImportHistoryEntry } from "../../lib/storage/import-history";

export function natureLabel(entry: ImportHistoryEntry) {
  const kind = entry.tradeNature ?? entry.tradingNature;
  return entry.sourceKind === "tradingview" || kind === "simulation" || kind === "simulated"
    ? "模拟盘" : kind === "live" ? "实盘" : "性质未知";
}

export function auditCount(value: unknown): number | string {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : "—";
}
export function maskSensitive(value: string): string {
  return value.replace(/\d{4,}/g, match => `••••${match.slice(-4)}`);
}

export function useImportHistory(entries: readonly ImportHistoryEntry[]) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(entries[0]?.id ?? null);
  const [sort, setSort] = useState<"importedAt" | "tradeCount">("importedAt");
  const [descending, setDescending] = useState(true);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const matched = normalized ? entries.filter(entry => [entry.fileName, entry.sourceLabel, entry.sourceKind, entry.tradeNature, natureLabel(entry), entry.sourceKind === "screenshot" && "截图恢复"].filter(Boolean).join(" ").toLowerCase().includes(normalized)) : entries;
    return [...matched].sort((a,b) => { const left = sort === "tradeCount" ? a.tradeCount : a.importedAt; const right = sort === "tradeCount" ? b.tradeCount : b.importedAt; const result = left < right ? -1 : left > right ? 1 : 0; return descending ? -result : result; });
  }, [entries, query, sort, descending]);
  const changeSort = (next: "importedAt" | "tradeCount") => { if (sort === next) setDescending(value => !value); else { setSort(next); setDescending(true); } };
  const selected = filtered.find(entry => entry.id === selectedId) ?? filtered[0];
  return { query, setQuery, filtered, sort, descending, changeSort, selected, setSelectedId };
}
