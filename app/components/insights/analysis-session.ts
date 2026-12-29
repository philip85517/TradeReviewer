import { DEFAULT_SHARED_SCOPE, type SharedScope } from "../../lib/reviews/shared-scope";
import { isReviewSummaryNote } from "../../lib/reviews/review-summary";
import { initialReviewSummaryFilters, type ReviewSummaryDrafts, type ReviewSummaryFilters } from "./review-summary-state";

export type AnalysisSession = {
  scope: SharedScope;
  market: string;
  tab: "summary" | "patterns";
  filters: ReviewSummaryFilters;
  sessionIssue?: "partial" | "unreadable";
};

export type AnalysisDraftStorageIssue = "corrupt" | "unavailable" | "write-failed";

export type AnalysisDraftReadState = {
  drafts: ReviewSummaryDrafts;
  issue?: Exclude<AnalysisDraftStorageIssue, "write-failed">;
};

const key = "tradereview:analysis:session:v1";
const draftKey = key + ":drafts";

export function readAnalysisSession(): AnalysisSession {
  const defaults: AnalysisSession = {
    scope: { ...DEFAULT_SHARED_SCOPE, reportCurrency: "CNY" },
    market: "", tab: "summary", filters: initialReviewSummaryFilters(),
  };
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return defaults;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return { ...defaults, sessionIssue: "unreadable" };
    const record = value as Record<string, unknown>;
    const rawScope = record.scope && typeof record.scope === "object"
      ? record.scope as Record<string, unknown>
      : {};
    let partial = false;
    const nature = ["live", "simulation", "unknown"].includes(rawScope.nature as string)
      ? rawScope.nature as SharedScope["nature"] : (partial = true, defaults.scope.nature);
    const reportCurrency = ["CNY", "HKD", "original"].includes(rawScope.reportCurrency as string)
      ? rawScope.reportCurrency as SharedScope["reportCurrency"] : (partial = true, defaults.scope.reportCurrency);
    const accountIds = Array.isArray(rawScope.accountIds)
      && rawScope.accountIds.length <= 1
      && rawScope.accountIds.every(id => typeof id === "string" && id.length)
      ? rawScope.accountIds as string[] : (partial = true, defaults.scope.accountIds);
    const simulationRunId = rawScope.simulationRunId === null
      || (nature === "simulation" && typeof rawScope.simulationRunId === "string")
      ? rawScope.simulationRunId as string | null : (partial = true, defaults.scope.simulationRunId);
    const scope: SharedScope = { nature, reportCurrency, accountIds, simulationRunId };
    const market = typeof record.market === "string" && (!record.market || accountIds.length === 1)
      ? record.market : (partial = true, "");
    const tab = record.tab === "summary" || record.tab === "patterns"
      ? record.tab : (partial = true, defaults.tab);
    const rawFilters = record.filters && typeof record.filters === "object"
      ? record.filters as Record<string, unknown> : {};
    const validPreset = ["all", "last-30", "last-90", "custom"].includes(rawFilters.preset as string);
    const customStart = typeof rawFilters.customStart === "string"
      && /^(?:\d{4}-\d{2}-\d{2})?$/.test(rawFilters.customStart)
      ? rawFilters.customStart : (partial = true, "");
    const customEnd = typeof rawFilters.customEnd === "string"
      && /^(?:\d{4}-\d{2}-\d{2})?$/.test(rawFilters.customEnd)
      ? rawFilters.customEnd : (partial = true, "");
    const filters = validPreset
      ? { preset: rawFilters.preset as ReviewSummaryFilters["preset"], customStart, customEnd }
      : (partial = true, { ...defaults.filters, customStart, customEnd });
    return { scope, market, tab, filters, ...(partial ? { sessionIssue: "partial" as const } : {}) };
  } catch { return { ...defaults, sessionIssue: "unreadable" }; }
}

export function writeAnalysisSession(session: AnalysisSession) {
  try { sessionStorage.setItem(key, JSON.stringify(session)); } catch { /* Storage can be disabled. */ }
}

// Restored drafts must be compared with the saved version before editing.
export function readAnalysisDraftState(): AnalysisDraftReadState {
  try {
    const raw = sessionStorage.getItem(draftKey);
    if (raw === null) return { drafts: {} };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { drafts: {}, issue: "corrupt" };
    let corrupt = false;
    const drafts = Object.fromEntries(parsed.flatMap(note => {
      if (!note || typeof note !== "object" || !("updatedAt" in note)) {
        corrupt = true;
        return [];
      }
      const check = note.updatedAt === "" ? { ...note, updatedAt: "2000-01-01T00:00:00Z" } : note;
      if (!isReviewSummaryNote(check)) {
        corrupt = true;
        return [];
      }
      return [[check.scopeId + "|" + check.rangeId, { note: { ...check, updatedAt: note.updatedAt === "" ? "" : check.updatedAt }, loaded: false, dirty: true }]];
    }));
    return corrupt ? { drafts, issue: "corrupt" } : { drafts };
  } catch { return { drafts: {}, issue: "unavailable" }; }
}

export function writeAnalysisDrafts(drafts: ReviewSummaryDrafts): boolean {
  try {
    const pending = Object.values(drafts).filter(draft => draft.dirty).map(draft => draft.note);
    if (pending.length) sessionStorage.setItem(draftKey, JSON.stringify(pending));
    else sessionStorage.removeItem(draftKey);
    return true;
  } catch { /* The in-memory copy remains available. */ }
  return false;
}
