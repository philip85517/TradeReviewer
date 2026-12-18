import type { TradeExecution } from '../trades/types';
import type { TradeRevisionDeltaResult } from '../storage/trade-revisions';
import type { EpisodeIdentityRequest, EpisodeIdentityResponse } from './episode-identity-protocol';
export function createEpisodeIdentityVerifier(options: {
    workerFactory?: () => Worker;
    timeoutMs?: number;
} = {}) {
    let worker: Worker | null = null, baseline: TradeExecution[] | null = null, version = 0, sequence = 0, generation = 0, disposed = false;
    let pending: {
        reject: (error: Error) => void;
        timer: ReturnType<typeof setTimeout>;
    } | null = null;
    let tail: Promise<unknown> = Promise.resolve();
    function close(error: Error) {
        worker?.terminate();
        worker = null;
        baseline = null;
        if (pending) {
            clearTimeout(pending.timer);
            const p = pending;
            pending = null;
            p.reject(error);
        }
    }
    function send(request: EpisodeIdentityRequest, expectedVersion: number): Promise<EpisodeIdentityResponse> {
        if (disposed)
            return Promise.reject(new Error('Verifier disposed'));
        if (!worker) {
            worker = (options.workerFactory ?? (() => new Worker(new URL('./episode-identity-worker-entry.ts', import.meta.url), { type: 'module' })))();
            const created = worker;
            created.addEventListener('error', () => { if (worker === created)
                close(new Error('Worker error')); });
            created.addEventListener('messageerror', () => { if (worker === created)
                close(new Error('Worker message error')); });
        }
        const active = worker;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => close(new Error('Worker request timed out')), options.timeoutMs ?? 5000);
            pending = { reject, timer };
            active.addEventListener('message', function onMessage(event: MessageEvent<EpisodeIdentityResponse>) {
                active.removeEventListener('message', onMessage);
                if (!pending || worker !== active)
                    return;
                const response = event.data;
                if (!response || response.requestId !== request.requestId || response.session !== request.session || (!response.error && response.version !== expectedVersion) || (!response.error && (request.kind === 'reset' ? response.exists !== null : request.selectedId === null ? response.exists !== null : typeof response.exists !== 'boolean'))) {
                    close(new Error('Worker protocol mismatch'));
                    return;
                }
                clearTimeout(pending.timer);
                pending = null;
                if (response.error) {
                    const e = new Error(response.error.message);
                    e.name = response.error.name;
                    close(e);
                    reject(e);
                }
                else
                    resolve(response);
            });
            try {
                active.postMessage(request);
            }
            catch (e) {
                close(e instanceof Error ? e : new Error(String(e)));
            }
        });
    }
    function queue<T>(fn: () => Promise<T>): Promise<T> {
        const result = tail.then(() => { if (disposed)
            throw new Error('Verifier disposed'); return fn(); });
        tail = result.catch(() => { });
        return result;
    }
    async function reset(rows: TradeExecution[]) {
        const session = String(++generation);
        await send({ kind: 'reset', requestId: ++sequence, session, rows }, 0);
        baseline = rows;
        version = 0;
    }
    return {
        prepare(rows: TradeExecution[]): Promise<void> { return queue(() => reset(rows)); },
        verify({ before, after, delta, selectedId }: {
            before: TradeExecution[];
            after: TradeExecution[];
            delta: TradeRevisionDeltaResult;
            selectedId: string | null;
        }): Promise<boolean | null> {
            return queue(async () => {
                if (baseline !== before)
                    await reset(before);
                const response = await send({ kind: 'update', requestId: ++sequence, session: String(generation), baseVersion: version, nextVersion: version + 1, delta, selectedId }, version + 1);
                version++;
                baseline = after;
                return response.exists;
            });
        },
        dispose(): void { disposed = true; close(new Error('Verifier disposed')); },
    };
}
