import { applyRecallSizing } from '../../lib/recall/sizing';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RecallPlanRevisionSection } from './recall-plan-revisions';
import { emptyRecallPlanInput } from './recall-plan-sidebar';
import type { RecallDocument, RecallPlanDraft } from '../../lib/recall/types';
import type { TradeEpisode } from '../../lib/trades/types';
afterEach(cleanup);
const draft: RecallPlanDraft = { id: 'adj', planId: 'p', decisionId: 'd', kind: 'adjustment', parentVersionId: 'v', reason: '移动止损', input: applyRecallSizing({ ...emptyRecallPlanInput('USD'), direction: 'long', entry: '10', initialStop: '9', sizeInputValue: '2', resolvedQuantity: '2' }), recordedPhase: 'holding', recordedAt: '2026-01-02', source: 'retrospective', knowledgeCutoff: { cursor: '2026-01-02', executionCursor: 'd' }, hasSeenFuture: false };
const document = { version: 1, episodeId: 'e', revision: 0, snapshots: [], working: { drawings: [], timeframe: '1D', cursor: '2026-01-02', executionCursor: 'd', selectedDecisionId: 'd' }, status: 'in-progress', updatedAt: '2026-01-02', decisions: [{ id: 'd', executionIds: ['fill'] }], plans: { drafts: [draft], versions: [{ ...draft, id: 'v', kind: 'initial', parentVersionId: undefined, retainedAt: '2026-01-01' }], riskBaselines: [] }, planAssociations: [{ planId: 'p', decisionId: 'd', status: 'linked' }] } as RecallDocument;
it('preserves invalid revision text and reports it to capture guards', () => { const change = vi.fn(), validation = vi.fn(); render(<RecallPlanRevisionSection document={document} episode={{ instrument: { currency: 'USD', market: 'US' } } as TradeEpisode} phase="holding" knowledgeCutoff={draft.knowledgeCutoff} hasSeenFuture={false} onChangeDocument={change} onValidationChange={validation}/>); fireEvent.change(screen.getByLabelText('计划入场'), { target: { value: 'oops' } }); expect(screen.getByLabelText('计划入场')).toHaveValue('oops'); expect(change).not.toHaveBeenCalled(); expect(validation).toHaveBeenLastCalledWith(expect.any(String)); expect(screen.getByRole('alert')).toBeInTheDocument(); });
it('requires explanation before starting a revision', () => { render(<RecallPlanRevisionSection document={document} episode={{ instrument: { currency: 'USD', market: 'US' } } as TradeEpisode} phase="holding" knowledgeCutoff={draft.knowledgeCutoff} hasSeenFuture={false} onChangeDocument={() => { }}/>); expect(screen.getByRole('button', { name: '调整持仓计划' })).toBeDisabled(); fireEvent.change(screen.getByLabelText('修订理由'), { target: { value: '风险收缩' } }); expect(screen.getByRole('button', { name: '调整持仓计划' })).toBeEnabled(); });
it('keeps rejected text across unrelated renders and resets it on authoritative chart edits', () => {
    const validation = vi.fn();
    const props = { episode: { instrument: { currency: 'USD', market: 'US' } } as TradeEpisode, phase: 'holding' as const, knowledgeCutoff: draft.knowledgeCutoff, hasSeenFuture: false, onChangeDocument: vi.fn(), onValidationChange: validation };
    const view = render(<RecallPlanRevisionSection {...props} document={document}/>);
    fireEvent.change(screen.getByLabelText('计划入场'), { target: { value: 'oops' } });
    view.rerender(<RecallPlanRevisionSection {...props} document={{ ...document, revision: 1 }}/>);
    expect(screen.getByLabelText('计划入场')).toHaveValue('oops');
    const updated = { ...document, plans: { ...document.plans!, drafts: [{ ...draft, input: { ...draft.input, entry: '11' } }] } };
    view.rerender(<RecallPlanRevisionSection {...props} document={updated}/>);
    expect(screen.getByLabelText('计划入场')).toHaveValue('11');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(validation).toHaveBeenLastCalledWith(null);
});
it('keeps the correction editable with actionable budget errors until both fields are valid', () => {
    const change = vi.fn();
    const correction = { ...draft, kind: 'correction' as const };
    render(<RecallPlanRevisionSection document={{ ...document, plans: { ...document.plans!, drafts: [correction] } }} episode={{ instrument: { currency: 'USD', market: 'US' } } as TradeEpisode} phase="holding" knowledgeCutoff={draft.knowledgeCutoff} hasSeenFuture={false} onChangeDocument={change}/>);
    fireEvent.click(screen.getByRole('button', { name: '录入预算' }));
    fireEvent.change(screen.getByLabelText('预算金额'), { target: { value: '0' } });
    expect(screen.getByRole('alert')).toHaveTextContent('预算金额必须是大于 0 的数字');
    fireEvent.change(screen.getByLabelText('预算金额'), { target: { value: '100' } });
    expect(screen.getByRole('alert')).toHaveTextContent('请填写预算来源');
    expect(change).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('预算来源'), { target: { value: '手工记录' } });
    expect(change).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('only offers non-empty decisions for plan relinking and preserves their original sequence', () => {
    const change = vi.fn();
    const pending = {
        ...document,
        decisions: [...document.decisions, { id: 'empty', executionIds: [] }],
        planAssociations: [{ planId: 'p', decisionId: null, status: 'needs-confirmation' as const }],
    };
    render(<RecallPlanRevisionSection document={pending} episode={{ instrument: { currency: 'USD', market: 'US' } } as TradeEpisode} phase="holding" knowledgeCutoff={draft.knowledgeCutoff} hasSeenFuture={false} onChangeDocument={change}/>);
    const select = screen.getByLabelText('重新关联现有决策');
    expect(select).toHaveValue('');
    expect(Array.from(select.querySelectorAll('option')).map(option => option.textContent)).toEqual(['选择有成交的决策', '决策 1 · 1 笔成交']);
    fireEvent.change(select, { target: { value: 'd' } });
    expect(change).toHaveBeenCalledWith(expect.objectContaining({
        planAssociations: [expect.objectContaining({ decisionId: 'd', executionIds: ['fill'], status: 'linked' })],
    }));
});
it('explains and disables relinking when no decision contains a transaction', () => {
    const pending = {
        ...document,
        decisions: [{ id: 'empty', executionIds: [] }],
        planAssociations: [{ planId: 'p', decisionId: null, status: 'needs-confirmation' as const }],
    };
    render(<RecallPlanRevisionSection document={pending} episode={{ instrument: { currency: 'USD', market: 'US' } } as TradeEpisode} phase="holding" knowledgeCutoff={draft.knowledgeCutoff} hasSeenFuture={false} onChangeDocument={() => { }}/>);
    const select = screen.getByLabelText('重新关联现有决策');
    expect(select).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('当前没有包含成交的决策，无法重新关联计划。');
});
it('locks revision inputs and budget while preserving history and relinking', () => {
    const change = vi.fn();
    const budget = { amount: '100', currency: 'USD', scope: 'decision' as const, sourceDescription: '原始预算', evidenceReference: null, provenance: 'retrospective' as const, effectiveKnowledgeCutoff: draft.knowledgeCutoff };
    const correction = { ...draft, kind: 'correction' as const, riskBudget: budget };
    const pending = {
        ...document,
        plans: { ...document.plans!, drafts: [correction] },
        planAssociations: [{ planId: 'p', decisionId: null, status: 'needs-confirmation' as const }],
    };
    render(<RecallPlanRevisionSection document={pending} episode={{ instrument: { currency: 'USD', market: 'US' } } as TradeEpisode} phase="holding" knowledgeCutoff={draft.knowledgeCutoff} hasSeenFuture={false} onChangeDocument={change}/>);
    expect(screen.getByRole('status')).toHaveTextContent('请先重新关联计划，再编辑修订内容。');
    expect(screen.getByLabelText('计划入场')).toBeDisabled();
    expect(screen.getByLabelText('初始止损')).toBeDisabled();
    expect(screen.getByLabelText('修订理由')).toBeDisabled();
    expect(screen.getByLabelText('预算金额')).toBeDisabled();
    expect(screen.getByLabelText('预算来源')).toBeDisabled();
    expect(screen.getByRole('button', { name: '调整持仓计划' })).toBeDisabled();
    expect(screen.getByLabelText('重新关联现有决策')).toBeEnabled();
    fireEvent.click(screen.getByText('查看原版与修订记录'));
    expect(screen.getByText(/原计划.*入场 10/)).toBeInTheDocument();
});
