import type { TradeExecution } from '../trades/types';
import type { TradeRevisionDeltaResult } from '../storage/trade-revisions';
export type EpisodeIdentityRequest = {
    kind: 'reset';
    requestId: number;
    session: string;
    rows: TradeExecution[];
} | {
    kind: 'update';
    requestId: number;
    session: string;
    baseVersion: number;
    nextVersion: number;
    delta: TradeRevisionDeltaResult;
    selectedId: string | null;
};
export type EpisodeIdentityResponse = {
    requestId: number;
    session: string;
    version: number;
    exists: boolean | null;
    error?: {
        name: string;
        message: string;
    };
};
