import { projectRecallSplitUnits } from './split-valuation';
import { replayPositionAtPrice } from '../replay/position-ledger';
import { describe, expect, it } from 'vitest';
import { calculateRecallActualMetrics, createRecallActualMetricsSlot, type RecallActualMetricsInput } from './actual-metrics';
import type { TradeEpisode } from '../trades/types';
import { NO_REVEALED_EXECUTIONS, nextRecallDecisionState, type RecallReplayCursor } from '../replay/recall-replay';
import type { Candle } from '../market/types';
import { TRADINGVIEW_CANONICAL_ACCOUNT_ID, TRADINGVIEW_CANONICAL_ACCOUNT_LABEL } from '../trades/tradingview-account-identity';
function fixture(): RecallActualMetricsInput & {
    decisions: import('./types').RecallDecision[];
    planVersions: import('./types').RecallPlanVersion[];
    riskBaselines: import('./types').RecallRiskBaseline[];
} {
    const instrument = { id: 'X', symbol: 'X', name: 'X', market: 'CN', currency: 'CNY' };
    const executions = [['entry', 'buy', '1000', '56', '20'], ['exit-a', 'sell', '600', '64', '12'], ['exit-b', 'sell', '400', '61', '8']].map(([id, side, quantity, price, fee], i) => ({ id, side: side as 'buy' | 'sell', quantity, price, fee, executedAt: `2026-01-0${i + 1}T10:00:00Z`, accountId: 'a', accountLabel: 'a', instrument, source: { platform: 'test', row: i } }));
    const episode: TradeEpisode = { id: 'ep', accountId: 'a', accountLabel: 'a', instrument, direction: 'long', status: 'closed', startedAt: executions[0].executedAt, openingQuantity: '1000', remainingQuantity: '0', executions };
    return { episode, decisions: [{ id: 'd', executionIds: ['entry'] }, { id: 'x', executionIds: ['exit-a', 'exit-b'] }], planVersions: [{ id: 'v', planId: 'p', decisionId: 'd', kind: 'initial', recordedPhase: 'pre-entry', source: 'retrospective', recordedAt: '2026-01-01', retainedAt: '2026-01-01', knowledgeCutoff: { cursor: '2026-01-01', executionCursor: '__recall_before_first_execution__' }, hasSeenFuture: false, input: { direction: 'long', currency: 'CNY', priceBasis: 'raw', entry: '56', initialStop: '52', targets: [{ id: 't', price: '68', quantity: '1000', ratio: null }], sizeInputMode: 'quantity', sizeInputValue: '1000', resolvedQuantity: '1000', quantityUnit: 'share', capital: null } }], riskBaselines: [{ id: 'r', scope: 'decision', decisionId: 'd', planVersionId: 'v', amount: '4000', currency: 'CNY', method: 'planned-price-risk', methodVersion: 'risk-v1', frozenAt: '2026-01-01' }], context: { phase: 'post-review', cursor: '2026-01-04', executionCursor: 'exit-b' }, source: { documentRevision: 3, evidenceDigest: 'digest', computedAt: '2026-01-04' } };
}

function setSimulationScope(f: RecallActualMetricsInput, simulationRunId: string) {
    f.episode.tradeNature = 'simulation';
    f.episode.simulationRunId = simulationRunId;
    f.episode.executions.forEach(execution => {
        execution.source = { ...execution.source, tradeNature: 'simulation', simulationRunId };
    });
}

function setCanonicalTradingViewScope(f: RecallActualMetricsInput) {
    f.episode.accountId = TRADINGVIEW_CANONICAL_ACCOUNT_ID;
    f.episode.accountLabel = TRADINGVIEW_CANONICAL_ACCOUNT_LABEL;
    f.episode.tradeNature = 'simulation';
    f.episode.simulationRunId = undefined;
    f.episode.executions.forEach((execution, index) => {
        execution.accountId = TRADINGVIEW_CANONICAL_ACCOUNT_ID;
        execution.accountLabel = TRADINGVIEW_CANONICAL_ACCOUNT_LABEL;
        execution.source = {
            ...execution.source,
            platform: 'tradingview',
            tradingNature: 'simulated',
            simulationRunId: `legacy-source-run-${index + 1}`,
        };
        delete execution.source.tradeNature;
    });
}

describe('actual metrics', () => {
    it('reprojects an owned core with current mark, source and decisions', () => {
        const f = fixture();
        const freeze = (value: unknown): void => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); } };
        freeze(f.episode);
        const slot = createRecallActualMetricsSlot();
        const owner = { generation: {}, episode: f.episode };
        expect(slot.read(f, owner)).toEqual(calculateRecallActualMetrics(f));
        f.decisions[1].id = 'changed';
        f.source.computedAt = 'later';
        f.mark = { price: '75', time: '2026-01-04', priceBasis: 'raw' };
        expect(slot.read(f, owner)).toEqual(calculateRecallActualMetrics(f));
        const replacement = fixture();
        replacement.episode.executions[0].price = '40';
        freeze(replacement.episode);
        owner.generation = {};
        owner.episode = replacement.episode;
        expect(slot.read(replacement, owner)).toEqual(calculateRecallActualMetrics(replacement));
    });
    it('preserves partial fee remainders while revaluing owned fills', () => {
        const f = fixture();
        const template = f.episode.executions[0];
        f.episode.executions = [
            ['a', 'buy', '3', '10'], ['b', 'sell', '1', '11'], ['c', 'sell', '1', '11'], ['d', 'sell', '1', '12'],
        ].map(([id, side, quantity, price], i) => ({ ...template, id, side: side as 'buy' | 'sell', quantity, price, fee: '0.01', executedAt: `2026-01-0${i + 1}T10:00:00Z`, source: { ...template.source, row: i } }));
        f.decisions = []; f.planVersions = []; f.riskBaselines = [];
        const freeze = (v: unknown): void => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.values(v).forEach(freeze); Object.freeze(v); } };
        freeze(f.episode);
        const owner = { generation: {}, episode: f.episode };
        const slot = createRecallActualMetricsSlot();
        f.context = { phase: 'holding', cursor: '2026-01-03T12:00:00Z', executionCursor: 'c' };
        f.mark = { price: '13', time: f.context.cursor, priceBasis: 'raw' };
        const current = slot.read(f, owner);
        expect(current.exitAllocations.map(x => x.entryFee.value)).toEqual(['0', '0']);
        expect(current.metrics.unrealizedGross.value).toBe('3');
        f.mark.price = '14';
        expect(slot.read(f, owner).metrics.unrealizedGross.value).toBe('4');
        f.context = { phase: 'post-review', cursor: '2026-01-04T12:00:00Z', executionCursor: 'd' };
        const closed = slot.read(f, owner);
        expect(closed.exitAllocations.map(x => x.entryFee.value)).toEqual(['0', '0', '0.01']);
        expect(closed.metrics.realizedNet.value).toBe('3.96');
        expect(closed).toEqual(calculateRecallActualMetrics(f));
    });
    it('projects verified SNDK split units at the visible cutoff without rewriting source facts', () => {
        const f = fixture();
        const instrument = { id: 'US:SNDK', symbol: 'SNDK', name: 'Synthetic Alpha', market: 'US', currency: 'USD' };
        const entry = { ...f.episode.executions[0], instrument, executedAt: '2026-05-07T14:30:00Z', quantity: '2', price: '24', fee: '1' };
        f.episode = { ...f.episode, instrument, direction: 'long', status: 'open', executions: [entry] };
        f.planVersions = []; f.riskBaselines = [];
        f.context = { phase: 'post-review', cursor: '2026-11-20T21:00:00Z', executionCursor: entry.id };
        f.mark = { price: '4', time: '2026-11-20T21:00:00Z', priceBasis: 'raw' };
        const original = JSON.stringify(f.episode);
        const after = calculateRecallActualMetrics(f);
        expect(after.metrics.remainingQuantity.value).toBe('16');
        expect(after.metrics.averageEntryPrice.value).toBe('3');
        expect(after.metrics.unrealizedGross.value).toBe('16');
        expect(after.metrics.remainingEntryFee.value).toBe('1');
        f.mark = { price: '30', time: '2026-11-19T20:00:00Z', priceBasis: 'raw' };
        expect(calculateRecallActualMetrics(f).metrics.unrealizedGross.value).toBe('12');
        f.context.cursor = '2026-11-19T20:00:00Z';
        const before = calculateRecallActualMetrics(f);
        expect(before.metrics.remainingQuantity.value).toBe('2');
        expect(before.metrics.averageEntryPrice.value).toBe('24');
        expect(before.metrics.unrealizedGross.value).toBe('12');
        expect(JSON.stringify(f.episode)).toBe(original);
    });
    it('keeps SNDK statement-backed footer and actual gross units consistent across the split', () => {
        const f = fixture();
        const instrument = { id: 'US:SNDK', symbol: 'SNDK', name: 'Synthetic Alpha', market: 'US', currency: 'USD' };
        const position = { accountId: 'a', market: 'US', symbol: 'SNDK', phase: 'closing' as const, date: '2026-05-13', quantity: '1', cost: '24', source: [] };
        const buy = { ...f.episode.executions[0], instrument, executedAt: '2026-05-05T14:15:00Z', quantity: '2', price: '24', fee: '2', source: { platform: 'tiger', row: 1, statementPositions: [position] } };
        const sell = { ...buy, id: 'exit', side: 'sell' as const, executedAt: '2026-05-12T14:30:00Z', quantity: '1', price: '32', fee: '2.03' };
        f.episode = { ...f.episode, instrument, direction: 'long', status: 'open', executions: [buy, sell] };
        f.planVersions = []; f.riskBaselines = [];
        f.context = { phase: 'post-review', cursor: '2026-11-20T21:00:00Z', executionCursor: sell.id };
        f.mark = { price: '4.25', time: '2026-11-20T21:00:00Z', priceBasis: 'raw' };
        const original = JSON.stringify(f.episode);
        const projected = projectRecallSplitUnits(f.episode.executions, f.context.cursor, f.mark);
        const footer = replayPositionAtPrice({ executions: projected.executions, markPrice: projected.markPrice!, cursor: f.context.cursor, visibleExecutionIds: [buy.id, sell.id] });
        expect(footer.quantity).toBe('8');
        expect(footer.averageCost).toBe('3');
        expect(footer.unrealizedPnl).toBe('10');
        expect(projected.notes.join(' ')).toContain('拆股推算');
        const actual = calculateRecallActualMetrics(f);
        expect(actual.metrics.remainingQuantity.value).toBe('8');
        expect(actual.metrics.averageEntryPrice.value).toBe('3');
        expect(actual.metrics.unrealizedGross.value).toBe('10');
        expect(actual.metrics.realizedNet.value).toBe('4.97');
        expect(actual.exitAllocations[0].quantity).toBe('1');
        expect(JSON.stringify(f.episode)).toBe(original);
        // A post-action sale is already in current units and must not be scaled twice.
        const laterSale = { ...sell, id: 'post-split-exit', executedAt: '2026-11-20T16:00:00Z', quantity: '4', price: '5', fee: '0' };
        const mixed = projectRecallSplitUnits([buy, sell, laterSale], f.context.cursor, f.mark);
        expect(mixed.executions.map(e => e.quantity)).toEqual(['16', '8', '4']);
        expect(replayPositionAtPrice({ executions: mixed.executions, markPrice: mixed.markPrice!, cursor: f.context.cursor }).quantity).toBe('4');
        // A round closed before the action retains its historical fill units.
        const closed = projectRecallSplitUnits([buy, { ...sell, quantity: '2' }], f.context.cursor, f.mark);
        expect(closed.executions.map(e => e.quantity)).toEqual(['2', '2']);
        expect(closed.notes).toEqual([]);
        const anchored = { ...buy, source: { ...buy.source, openingPosition: { ...position, phase: 'opening' as const, date: '2026-05-04' } } };
        expect(projectRecallSplitUnits([anchored, sell], f.context.cursor, f.mark).reason).toBe('corporate-action-reconciliation-required');
        const futureAnchor = { ...anchored, source: { ...anchored.source, openingPosition: { ...anchored.source.openingPosition, date: '2026-11-23' } } };
        expect(projectRecallSplitUnits([futureAnchor, sell], f.context.cursor, f.mark).reason).toBeNull();

    });
    it('uses the same date-only visibility as Recall at a next-decision knowledge boundary', () => {
        const instrument = { id: 'CN-SH:TEST', symbol: 'TEST', name: 'Test', market: 'CN-SH', currency: 'CNY' };
        const execution = {
            id: 'date-only', accountId: 'account-1', accountLabel: 'Test account', instrument, side: 'buy' as const,
            executedAt: '2025-01-03T07:00:00.000Z', quantity: '30', price: '1.10', fee: '0',
            source: { platform: 'china-merchants', row: 1, timePrecision: 'date-only' as const, sourceTimestampText: '20250103', sourceTimezone: 'Asia/Shanghai' },
        };
        const candles: Candle[] = [
            { time: '2025-01-02T00:00:00.000Z', knowledgeAt: '2025-01-02T07:00:00.000Z', tradingDates: ['2025-01-02'], open: 1, high: 1.2, low: .9, close: 1.1, volume: 1 },
            { time: '2025-01-03T00:00:00.000Z', knowledgeAt: '2025-01-03T07:00:00.000Z', tradingDates: ['2025-01-03'], open: 1, high: 1.2, low: .9, close: 1.1, volume: 1 },
        ];
        const before: RecallReplayCursor = { cursor: candles[0].knowledgeAt!, executionCursor: NO_REVEALED_EXECUTIONS, mode: 'replay', revealedCandles: [candles[0]], revealedExecutions: [], currentCandle: candles[0] };
        const replay = nextRecallDecisionState({ candles, executions: [execution], decisions: [{ id: 'decision', executionIds: [execution.id] }], current: before });
        const episode: TradeEpisode = { id: 'ep-date-only', accountId: execution.accountId, accountLabel: execution.accountLabel, instrument, direction: 'long', status: 'open', startedAt: execution.executedAt, openingQuantity: execution.quantity, remainingQuantity: execution.quantity, executions: [execution] };
        const metrics = calculateRecallActualMetrics({ episode, decisions: [], planVersions: [], riskBaselines: [], context: { phase: 'holding', cursor: replay.cursor, executionCursor: replay.executionCursor }, mark: { price: '1.07', time: candles[1].knowledgeAt!, priceBasis: 'raw' }, source: { documentRevision: 1, evidenceDigest: 'fixture', computedAt: replay.cursor } });
        expect(metrics.executionIds).toEqual(replay.revealedExecutions.map(({ id }) => id));
    });
    it('requires a comparable source plan for price risk only', () => {
        for (const patch of [{ priceBasis: 'adjusted' as const }, { priceBasis: null }, { direction: 'short' as const }, { currency: 'USD' }]) {
            const f = fixture();
            Object.assign(f.planVersions[0].input, patch);
            const r = calculateRecallActualMetrics(f);
            expect(r.metrics.actualR.value).toBeNull();
            expect(r.denominator).toBeNull();
        }
        const f = fixture();
        f.planVersions[0].input.priceBasis = 'adjusted';
        f.riskBaselines[0].method = 'fixed-budget';
        expect(calculateRecallActualMetrics(f).metrics.actualR.value).toBe('1.69');
    });
    it('uses corrected initial comparison prices even without a new risk', () => {
        const f = fixture();
        f.planVersions.push({ ...structuredClone(f.planVersions[0]), id: 'correction', kind: 'correction', parentVersionId: 'v', input: { ...f.planVersions[0].input, entry: '60', initialStop: null } });
        const r = calculateRecallActualMetrics(f);
        expect(r.metrics.actualR.value).toBeNull();
        expect(r.metrics.entryPriceDeviation.value).toBe('-4');
        expect(r.metrics.targetRealization.value).toBeNull();
    });
    it('labels target realization net over gross and risk method', () => { const r = calculateRecallActualMetrics(fixture()); expect(r.metrics.targetRealization.value?.startsWith('0.56333333333333333333')).toBe(true); expect(r.denominator?.method).toBe('planned-price-risk'); });
    it('conserves the final minor-unit fee remainder', () => { const f = fixture(); f.episode.executions[0].fee = '0.01'; const r = calculateRecallActualMetrics(f); expect(r.exitAllocations.map(x => x.entryFee.value)).toEqual(['0', '0.01']); expect(r.metrics.remainingEntryFee.value).toBe('0'); });
    it('rejects cross currency and unknown cost or quantity', () => {
        for (const mutate of [(f: RecallActualMetricsInput) => { f.episode.executions[0].source.settlement = { currency: 'USD', quantity: '1000', grossAmount: '56000', netAmount: '56020', fees: {} }; }, (f: RecallActualMetricsInput) => { f.episode.executions[0].source.historyIncomplete = ['missing']; }, (f: RecallActualMetricsInput) => { f.episode.executions[0].quantity = ''; }]) {
            const f = fixture();
            mutate(f);
            expect(calculateRecallActualMetrics(f).metrics.netPnl.value).toBeNull();
        }
    });
    it('uses settlement gross exactly and never subtracts settlement fees twice', () => { const f = fixture(); f.episode.executions[0].price = '57'; f.episode.executions[0].source.settlement = { currency: 'CNY', quantity: '1000', grossAmount: '56000', netAmount: '56020', fees: { commission: '20' } }; expect(calculateRecallActualMetrics(f).metrics.netPnl.value).toBe('6760'); });
    it('requires episode budget before second opening decision but permits split fills', () => { const f = fixture(); const first = f.episode.executions[0]; first.quantity = '500'; first.fee = '10'; f.episode.executions.splice(1, 0, { ...structuredClone(first), id: 'add', executedAt: '2026-01-01T11:00:00Z' }); f.decisions[0].executionIds.push('add'); expect(calculateRecallActualMetrics(f).metrics.actualR.value).toBe('1.69'); f.decisions[0].executionIds.pop(); f.decisions.push({ id: 'add-d', executionIds: ['add'] }); expect(calculateRecallActualMetrics(f).metrics.actualR.value).toBeNull(); const b = f.riskBaselines[0]; b.scope = 'episode'; b.method = 'fixed-budget'; f.planVersions[0].riskBudget = { amount: '4000', currency: 'CNY', scope: 'episode', sourceDescription: 'budget', evidenceReference: null, provenance: 'retrospective', effectiveKnowledgeCutoff: { cursor: '2026-01-01T10:00:00Z', executionCursor: 'entry' } }; expect(calculateRecallActualMetrics(f).metrics.actualR.value).toBe('1.69'); f.planVersions[0].riskBudget.effectiveKnowledgeCutoff.executionCursor = 'add'; expect(calculateRecallActualMetrics(f).metrics.actualR.value).toBeNull(); });
    it('rejects adjusted marks and incompatible plan prices', () => { const f = fixture(); f.context.executionCursor = 'exit-a'; f.mark = { price: '64', time: '2026-01-02', priceBasis: 'adjusted' }; f.planVersions[0].input.priceBasis = 'adjusted'; const r = calculateRecallActualMetrics(f); expect(r.metrics.unrealizedGross.value).toBeNull(); expect(r.metrics.entryPriceDeviation.value).toBeNull(); });
    it('conserves gross cost through additions after partial exits', () => {
        const f = fixture();
        const add = { ...structuredClone(f.episode.executions[0]), id: 'add', quantity: '200', price: '60', fee: '4', executedAt: '2026-01-02T11:00:00Z' };
        f.episode.executions.splice(2, 0, add);
        f.episode.executions[3].quantity = '600';
        f.episode.executions[3].fee = '12';
        f.decisions.push({ id: 'add-d', executionIds: ['add'] });
        expect(calculateRecallActualMetrics(f).metrics.netPnl.value).toBe('6952');
    });
    it('does not fall back past a retained correction missing risk', () => {
        const f = fixture();
        f.planVersions.push({ ...structuredClone(f.planVersions[0]), id: 'correction', kind: 'correction', parentVersionId: 'v', input: { ...f.planVersions[0].input, initialStop: null } });
        expect(calculateRecallActualMetrics(f).metrics.actualR.value).toBeNull();
    });
    it('ignores a future correction beyond either cutoff', () => {
        const f = fixture();
        f.planVersions.push({ ...structuredClone(f.planVersions[0]), id: 'correction', kind: 'correction', parentVersionId: 'v', knowledgeCutoff: { cursor: '2026-01-05', executionCursor: 'exit-b' } });
        f.riskBaselines.push({ ...f.riskBaselines[0], id: 'r2', planVersionId: 'correction', amount: '2000', correctsBaselineId: 'r' });
        expect(calculateRecallActualMetrics(f).metrics.actualR.value).toBe('1.69');
    });
    it('conserves exact golden partial fees and frozen R', () => { const r = calculateRecallActualMetrics(fixture()); expect(r.metrics.netPnl.value).toBe('6760'); expect(r.metrics.actualR.value).toBe('1.69'); expect(r.metrics.weightedExitPrice.value).toBe('62.8'); expect(r.exitAllocations.map(x => [x.entryFee.value, x.netPnl.value])).toEqual([['12', '4776'], ['8', '1984']]); });
    it('does not apply the final same-day balance to a partial exit or a rewind', () => {
        const f = fixture();
        const [entry, partial, final] = f.episode.executions;
        final.executedAt = partial.executedAt;
        [partial, final].forEach((execution, i) => {
            execution.source = { ...execution.source, fileFingerprint: 'doc', page: 1, row: i + 2, sourceOrder: i + 2, timePrecision: 'date-only' };
        });
        entry.source.statementPositions = ['400', '0'].map((quantity, i) => ({
            documentId: 'test:doc', accountId: entry.accountId, market: entry.instrument.market, symbol: entry.instrument.symbol,
            phase: 'closing', date: '2026-01-02', quantity, source: [{ page: 1, row: i + 2, role: 'transaction-position' }],
        }));
        f.mark = { price: '64', time: partial.executedAt, priceBasis: 'raw' };
        const freeze = (v: unknown): void => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.values(v).forEach(freeze); Object.freeze(v); } };
        freeze(f.episode);
        const owner = { generation: {}, episode: f.episode };
        const slot = createRecallActualMetricsSlot();
        for (const fill of [partial, final, partial]) {
            f.context = { phase: 'holding', cursor: '2026-01-02T23:59:59.999Z', executionCursor: fill.id };
            const actual = slot.read(f, owner);
            expect(actual).toEqual(calculateRecallActualMetrics(f));
            expect(actual.metrics.remainingQuantity.value).toBe(fill === partial ? '400' : '0');
            if (fill === partial) {
                expect(actual.executionIds).toEqual(['entry', 'exit-a']);
                expect(actual.metrics.unrealizedGross.value).toBe('3200');
                expect(actual.metrics.remainingEntryFee.value).toBe('8');
            }
        }
    });
    it('does not reveal later fills from complete captured payload', () => { const f = fixture(); f.context = { phase: 'holding', cursor: '2026-01-02T12:00:00Z', executionCursor: 'exit-a' }; f.mark = { price: '64', time: '2026-01-02T11:00:00Z', priceBasis: 'raw' }; const r = calculateRecallActualMetrics(f); expect(r.executionIds).toEqual(['entry', 'exit-a']); expect(r.metrics.remainingQuantity.value).toBe('400'); expect(r.metrics.unrealizedGross.value).toBe('3200'); expect(r.metrics.remainingEntryFee.value).toBe('8'); expect(r.metrics.actualR.value).toBeNull(); });
    it('keeps a date-only execution hidden at market close until its knowledge boundary', () => {
        const f = fixture();
        f.episode.instrument.market = 'CN-SH';
        f.episode.executions.forEach(execution => {
            execution.source = { ...execution.source, timePrecision: 'date-only' };
        });
        f.episode.executions[2].fee = '';
        f.episode.executions[2].source = { ...f.episode.executions[2].source, historyIncomplete: ['later'] };
        f.context = { phase: 'holding', cursor: '2026-01-02T07:00:00.000Z', executionCursor: 'exit-a' };
        expect(calculateRecallActualMetrics(f).executionIds).toEqual(['entry']);
        f.context.cursor = '2026-01-02T23:59:59.999Z';
        const r = calculateRecallActualMetrics(f);
        expect(r.executionIds).toEqual(['entry', 'exit-a']);
        expect(r.metrics.remainingQuantity.value).toBe('400');
        expect(r.metrics.realizedGross.value).toBe('4800');
        expect(r.metrics.realizedNet.value).toBe('4776');
        expect(r.metrics.netPnl).toMatchObject({ value: null, reason: 'episode-open' });
    });
    it('keeps distinct same-day decisions at their stable replay boundary', () => {
        const f = fixture();
        f.episode.instrument.market = 'CN-SH';
        f.episode.executions.forEach(execution => {
            execution.source = { ...execution.source, timePrecision: 'date-only' };
        });
        f.episode.executions[1].executedAt = '2026-01-02T08:00:00.000Z';
        f.episode.executions[2].executedAt = '2026-01-02T07:00:00.000Z';
        // Same-day date-only fills share their knowledge date; the stable
        // execution id selects an exact prefix without revealing its sibling.
        f.context = { phase: 'holding', cursor: '2026-01-02T23:59:59.999Z', executionCursor: 'exit-a' };
        const r = calculateRecallActualMetrics(f);
        expect(r.executionIds).toEqual(['entry', 'exit-a']);
        expect(r.metrics.remainingQuantity.value).toBe('400');
    });
    it('keeps future statement evidence off a date-only execution boundary', () => {
        const f = fixture();
        f.episode.instrument.market = 'CN-SH';
        f.episode.executions.forEach(execution => {
            execution.source = { ...execution.source, timePrecision: 'date-only' };
        });
        f.episode.executions[0].source.openingPosition = {
            accountId: 'a', market: 'CN-SH', symbol: 'X', phase: 'closing', date: '2026-01-03', quantity: '0', source: [],
        };
        f.context = { phase: 'holding', cursor: '2026-01-02T07:00:00.000Z', executionCursor: 'exit-a' };
        expect(calculateRecallActualMetrics(f).executionIds).toEqual(['entry']);
        f.context.cursor = '2026-01-02T23:59:59.999Z';
        const r = calculateRecallActualMetrics(f);
        expect(r.executionIds).toEqual(['entry', 'exit-a']);
        expect(r.metrics.remainingQuantity.value).toBe('400');
        expect(r.metrics.averageEntryPrice.value).toBe('56');
        expect(r.metrics.realizedGross.value).toBe('4800');
    });
    it('keeps gross known when fees missing', () => { const f = fixture(); f.episode.executions[0].fee = ''; const r = calculateRecallActualMetrics(f); expect(r.metrics.realizedGross.value).toBe('6800'); expect(r.metrics.netPnl.value).toBeNull(); expect(r.metrics.actualR.value).toBeNull(); });
    it('does not let future episode accuracy contaminate an early visible ledger', () => { const f = fixture(); f.context.executionCursor = 'entry'; f.context.cursor = '2026-01-01T12:00:00Z'; f.episode.accuracy = { pnl: 'unavailable', reasons: ['history-incomplete'] }; f.episode.executions[2].source.historyIncomplete = ['later']; expect(calculateRecallActualMetrics(f).metrics.averageEntryPrice.value).toBe('56'); });
    it('rejects unknown episode budget execution cutoff', () => { const f = fixture(); f.riskBaselines[0].scope = 'episode'; f.riskBaselines[0].method = 'fixed-budget'; f.planVersions[0].riskBudget = { amount: '4000', currency: 'CNY', scope: 'episode', sourceDescription: 'budget', evidenceReference: null, provenance: 'retrospective', effectiveKnowledgeCutoff: { cursor: '2026-01-01', executionCursor: 'typo' } }; expect(calculateRecallActualMetrics(f).metrics.actualR.value).toBeNull(); });
    it('handles short mirror', () => { const f = fixture(); f.episode.direction = 'short'; f.episode.executions.forEach(e => { e.side = e.side === 'buy' ? 'sell' : 'buy'; e.price = String(112 - Number(e.price)); }); f.planVersions[0].input.direction = 'short'; expect(calculateRecallActualMetrics(f).metrics.netPnl.value).toBe('6760'); });
    it('hides all actual facts before entry', () => { const f = fixture(); f.context.phase = 'pre-entry'; expect(Object.values(calculateRecallActualMetrics(f).metrics).every(m => m.value === null)).toBe(true); });
    it('calculates a simulation episode when every visible execution belongs to the same run', () => {
        const f = fixture();
        setSimulationScope(f, 'run-a');
        const r = calculateRecallActualMetrics(f);
        expect(r.executionIds).toEqual(['entry', 'exit-a', 'exit-b']);
        expect(r.metrics.netPnl).toMatchObject({ value: '6760', reason: null });
        expect(r.metrics.actualR).toMatchObject({ value: '1.69', reason: null });
    });
    it('accepts canonical run-null scope while retaining legacy source run evidence', () => {
        const f = fixture();
        setCanonicalTradingViewScope(f);
        const sourceRuns = f.episode.executions.map(execution => execution.source.simulationRunId);

        const r = calculateRecallActualMetrics(f);

        expect(r.metrics.realizedGross).toMatchObject({ value: '6800', reason: null });
        expect(r.metrics.netPnl).toMatchObject({ value: '6760', reason: null });
        expect(r.metrics.actualR).toMatchObject({ value: '1.69', reason: null });
        expect(sourceRuns).toEqual(['legacy-source-run-1', 'legacy-source-run-2', 'legacy-source-run-3']);
        expect(f.episode.executions.map(execution => execution.source.simulationRunId)).toEqual(sourceRuns);
    });
    it.each(['account', 'instrument', 'nature', 'platform'] as const)('rejects a canonical execution with a conflicting %s', conflict => {
        const f = fixture();
        setCanonicalTradingViewScope(f);
        const execution = f.episode.executions[2];
        if (conflict === 'account') execution.accountId = 'another-account';
        if (conflict === 'instrument') execution.instrument = { ...execution.instrument, id: 'CN-SH:OTHER' };
        if (conflict === 'nature') execution.source = { ...execution.source, tradeNature: 'live' };
        if (conflict === 'platform') execution.source = { ...execution.source, platform: 'futu' };

        const r = calculateRecallActualMetrics(f);

        expect(r.metrics.realizedGross).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
        expect(r.metrics.netPnl).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
    });
    it('rejects a canonical execution with a non-TradingView platform when its source run is absent', () => {
        const f = fixture();
        setCanonicalTradingViewScope(f);
        f.context = { phase: 'holding', cursor: '2026-01-01T12:00:00Z', executionCursor: 'entry' };
        f.episode.executions[0].source = { ...f.episode.executions[0].source, platform: 'futu' };
        delete f.episode.executions[0].source.simulationRunId;

        const r = calculateRecallActualMetrics(f);

        expect(r.metrics.remainingQuantity).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
    });
    it('rejects conflicting canonical nature evidence when the legacy run matches', () => {
        const f = fixture();
        setCanonicalTradingViewScope(f);
        f.context = { phase: 'holding', cursor: '2026-01-01T12:00:00Z', executionCursor: 'entry' };
        f.episode.simulationRunId = 'legacy-source-run-1';
        f.episode.executions[0].source = {
            ...f.episode.executions[0].source,
            tradeNature: 'simulation',
            tradingNature: 'live',
        };

        const r = calculateRecallActualMetrics(f);

        expect(r.metrics.remainingQuantity).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
    });
    it('rejects a visible execution from a different simulation run without returning zero metrics', () => {
        const f = fixture();
        setSimulationScope(f, 'run-a');
        f.episode.executions[2].source = { ...f.episode.executions[2].source, simulationRunId: 'run-b' };
        const r = calculateRecallActualMetrics(f);
        expect(r.executionIds).toEqual(['entry', 'exit-a', 'exit-b']);
        expect(r.metrics.realizedGross).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
        expect(r.metrics.netPnl).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
        expect(r.metrics.actualR).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
    });
    it('rejects a visible live and simulation execution mixed in one episode without pseudo-zero output', () => {
        const f = fixture();
        f.episode.tradeNature = 'live';
        f.episode.simulationRunId = undefined;
        f.episode.executions.forEach(execution => {
            execution.source = { ...execution.source, tradeNature: 'live' };
            delete execution.source.simulationRunId;
        });
        f.episode.executions[2].source = { ...f.episode.executions[2].source, tradeNature: 'simulation', simulationRunId: 'run-a' };
        const r = calculateRecallActualMetrics(f);
        expect(r.executionIds).toEqual(['entry', 'exit-a', 'exit-b']);
        expect(r.metrics.realizedGross).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
        expect(r.metrics.netPnl).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
        expect(r.metrics.actualR).toMatchObject({ value: null, reason: 'execution-scope-mismatch' });
    });
    it('ignores a future execution from a different run until that execution is revealed', () => {
        const f = fixture();
        setSimulationScope(f, 'run-a');
        f.episode.executions[2].source = { ...f.episode.executions[2].source, simulationRunId: 'run-b' };
        f.context = { phase: 'holding', cursor: '2026-01-02T12:00:00Z', executionCursor: 'exit-a' };
        const r = calculateRecallActualMetrics(f);
        expect(r.executionIds).toEqual(['entry', 'exit-a']);
        expect(r.metrics.realizedGross).toMatchObject({ value: '4800', reason: null });
        expect(r.metrics.netPnl).toMatchObject({ value: null, reason: 'episode-open' });
        expect(r.metrics.actualR).toMatchObject({ value: null, reason: 'episode-open' });
    });
});
