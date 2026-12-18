import { buildTradeEpisodes } from '../trades/episodes';
import { createTradeRevisionDeltaApplier } from '../storage/apply-trade-revision-delta';
import type { TradeExecution } from '../trades/types';
import type { EpisodeIdentityRequest, EpisodeIdentityResponse } from './episode-identity-protocol';
export function createEpisodeIdentityProcessor() {
    let session: string | null = null, version = 0, rows: TradeExecution[] = [];
    let applier = createTradeRevisionDeltaApplier();
    return (request: EpisodeIdentityRequest): EpisodeIdentityResponse => {
        try {
            let exists: boolean | null = null;
            if (request.kind === 'reset') {
                rows = request.rows;
                session = request.session;
                version = 0;
                applier = createTradeRevisionDeltaApplier();
            }
            else {
                if (session !== request.session || request.baseVersion !== version || request.nextVersion !== version + 1)
                    throw new Error('Session or version mismatch');
                const next = applier.apply(rows, request.delta);
                if (request.selectedId !== null)
                    exists = buildTradeEpisodes(next).some(e => e.id === request.selectedId);
                rows = next;
                version = request.nextVersion;
            }
            return { requestId: request.requestId, session: request.session, version, exists };
        }
        catch (error) {
            session = null;
            rows = [];
            applier.clear();
            const e = error instanceof Error ? error : new Error(String(error));
            return { requestId: request.requestId, session: request.session, version, exists: null, error: { name: e.name, message: e.message } };
        }
    };
}
