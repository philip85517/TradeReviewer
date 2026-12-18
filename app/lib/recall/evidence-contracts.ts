export interface RecallEvidenceScope { account: string; instrument: string }
export interface RecallEvidenceToken extends RecallEvidenceScope { instance: string; rule: string; version: number }
export interface RecallEvidenceRow { episodeId: string; digest: string; executionCount: number }
export type RecallEvidenceSummary =
  | { status: 'ready'; token: RecallEvidenceToken; episodeId: string; digest: string; executionCount: number }
  | { status: 'updating' | 'failed' | 'missing'; token: RecallEvidenceToken; reason: string };
