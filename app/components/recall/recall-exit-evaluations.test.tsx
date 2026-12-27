import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { RecallExitEvaluations } from './recall-exit-evaluations';
import { createRecallDocument, mergeRecallDecisions } from '../../lib/recall/document';
import type { TradeEpisode } from '../../lib/trades/types';
import { freezeRecallExitEvaluations, reconcileRecallExitEvaluationAssociations, upsertRecallExitEvaluationDraft, type RecallEvaluationDocument, type RecallExitEvaluationDraft } from '../../lib/recall/exit-evaluations';

const instrument = { id: 'I', symbol: 'I', name: 'I', market: 'US', currency: 'USD' };
const episode: TradeEpisode = {
  id: 'episode', accountId: 'a', accountLabel: 'A', instrument, direction: 'long', status: 'closed', startedAt: '2026-01-01', openingQuantity: '10', remainingQuantity: '0',
  executions: [
    { id: 'a', source: { platform: 'test', row: 1 }, accountId: 'a', accountLabel: 'A', instrument, side: 'sell', executedAt: '2026-01-02', quantity: '3', price: '11', fee: '0' },
    { id: 'b', source: { platform: 'test', row: 2 }, accountId: 'a', accountLabel: 'A', instrument, side: 'sell', executedAt: '2026-01-03', quantity: '7', price: '12', fee: '0' },
  ],
};
const props = { document: createRecallDocument(episode), episode, phase: 'post-review' as const, knowledgeCutoff: { cursor: '2026-01-04', executionCursor: 'b' }, hasSeenFuture: true, onChangeDocument: vi.fn() };
afterEach(cleanup);

function earlyGroup() {
  return within(screen.getByRole('group', { name: '提前退出' }));
}

it('is absent before post-review and keeps real quantity readonly', () => {
  const { rerender } = render(<RecallExitEvaluations {...props} phase="holding" />);
  expect(screen.queryByRole('group', { name: '提前退出' })).not.toBeInTheDocument();
  rerender(<RecallExitEvaluations {...props} />);
  expect(screen.getByText(/实际退出数量：3/)).toBeInTheDocument();
  expect(earlyGroup().getByRole('radio', { name: '未评价' })).toBeChecked();
  expect(screen.getByLabelText('比较计划版本')).toHaveValue('');
});

it('identifies each exit with date, reduce-or-close action, quantity, and weighted price', () => {
  render(<RecallExitEvaluations {...props} />);
  expect(screen.getByRole('option', { name: /2026-01-02[\s\S]*减仓[\s\S]*3[\s\S]*均价 11/ })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: /2026-01-03[\s\S]*清仓[\s\S]*7[\s\S]*均价 12/ })).toBeInTheDocument();
});

it('keeps full quantities and prices tied to the selected short exit', () => {
  const short: TradeEpisode = {
    ...episode, direction: 'short', openingQuantity: '2000000001',
    executions: [
      { ...episode.executions[0], side: 'buy', quantity: '1000000000', price: '12.34567891' },
      { ...episode.executions[1], side: 'buy', quantity: '1000000001', price: '12.34567892' },
    ],
  };
  render(<RecallExitEvaluations {...props} episode={short} document={createRecallDocument(short)} />);
  const select = screen.getByRole('combobox', { name: '退出决策' });
  expect(select).toHaveValue('a');
  expect(within(select).getByRole('option', { selected: true })).toHaveTextContent(
    /退出 1.*2026-01-02.*减仓.*买入平仓.*数量 1000000000\b.*均价 12\.34567891$/,
  );
  expect(screen.getByText(/实际退出数量：1000000000\b/)).toBeInTheDocument();
  expect(screen.getByText(/真实加权均价：12\.34567891\b/)).toBeInTheDocument();

  fireEvent.change(select, { target: { value: 'b' } });
  expect(select).toHaveValue('b');
  expect(within(select).getByRole('option', { selected: true })).toHaveTextContent(
    /退出 2.*2026-01-03.*清仓.*买入平仓.*数量 1000000001\b.*均价 12\.34567892$/,
  );
  expect(screen.getByText(/实际退出数量：1000000001\b/)).toBeInTheDocument();
  expect(screen.getByText(/真实加权均价：12\.34567892\b/)).toBeInTheDocument();
});

it('switches two exits independently and preserves invalid other reason locally', () => {
  const onChange = vi.fn();
  render(<RecallExitEvaluations {...props} onChangeDocument={onChange} />);
  fireEvent.click(earlyGroup().getByRole('radio', { name: '是' }));
  fireEvent.change(screen.getByLabelText('退出决策'), { target: { value: 'b' } });
  expect(earlyGroup().getByRole('radio', { name: '未评价' })).toBeChecked();
  fireEvent.click(earlyGroup().getByRole('radio', { name: '不确定' }));
  fireEvent.change(screen.getByLabelText('退出决策'), { target: { value: 'a' } });
  expect(earlyGroup().getByRole('radio', { name: '是' })).toBeChecked();
  const calls = onChange.mock.calls.length;
  fireEvent.change(screen.getByLabelText('退出原因'), { target: { value: 'other' } });
  expect(screen.getByRole('alert')).toHaveTextContent('说明');
  expect(onChange).toHaveBeenCalledTimes(calls);
  fireEvent.change(screen.getByLabelText('其他原因说明'), { target: { value: '主动保护' } });
  expect(onChange).toHaveBeenCalledTimes(calls + 1);
});

const exitDraft = (id: string, earlyExit: 'yes' | 'no'): RecallExitEvaluationDraft => ({
  id: `d-${id}`, evaluationId: `e-${id}`, decisionId: id, earlyExit, adherence: null, reason: null, reasonDetail: null, comparedPlanVersionId: null, comparedTargetId: null, tags: [], tagDictionaryVersion: 'manual-v1', evidence: [], source: 'manual-retrospective', recordedBy: 'user', recordedPhase: 'post-review', recordedAt: '2026-01-04', knowledgeCutoff: props.knowledgeCutoff, hasSeenFuture: true,
});

function documentWithComparedPlans() {
  const document = createRecallDocument(episode);
  const plan = (id: string, targetId: string, targetPrice: string) => ({
    id, planId: 'lineage', decisionId: 'a', kind: 'adjustment' as const,
    input: {
      direction: 'long' as const, currency: 'USD', priceBasis: 'raw' as const,
      entry: '10', initialStop: '9', targets: [{ id: targetId, price: targetPrice, quantity: null, ratio: null }],
      sizeInputMode: 'quantity' as const, sizeInputValue: '10', resolvedQuantity: '10', quantityUnit: 'share' as const, capital: null,
    },
    recordedPhase: 'holding' as const, source: 'retrospective' as const, recordedAt: '2026-01-03',
    knowledgeCutoff: props.knowledgeCutoff, hasSeenFuture: true, retainedAt: '2026-01-03',
  });
  document.plans = { drafts: [], versions: [plan('v1', 'target-1', '12'), plan('v2', 'target-2', '13')], riskBaselines: [] };
  return document;
}

it('explains a cleared target once, then clears the note after reselection or exit switch', () => {
  const compared = { ...exitDraft('a', 'no'), comparedPlanVersionId: 'v1', comparedTargetId: 'target-1' };
  const initial = upsertRecallExitEvaluationDraft(documentWithComparedPlans(), compared);
  function Harness() {
    const [document, setDocument] = useState(initial);
    return <RecallExitEvaluations {...props} document={document} onChangeDocument={setDocument} />;
  }
  render(<Harness />);

  fireEvent.change(screen.getByLabelText('比较计划版本'), { target: { value: 'v2' } });
  expect(screen.getByRole('status')).toHaveTextContent('已清空原比较目标，请重新选择。');
  expect(screen.getByLabelText('比较目标')).toHaveValue('');

  fireEvent.change(screen.getByLabelText('比较目标'), { target: { value: 'target-2' } });
  expect(screen.queryByRole('status')).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('退出决策'), { target: { value: 'b' } });
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('keeps an unavailable historical plan and target reference visible while allowing a replacement', () => {
  const document = createRecallDocument(episode) as typeof props.document & { exitEvaluations: NonNullable<RecallEvaluationDocument['exitEvaluations']> };
  const compared = { ...exitDraft('a', 'no'), comparedPlanVersionId: 'removed-plan', comparedTargetId: 'removed-target' };
  document.exitEvaluations = {
    drafts: [compared], versions: [],
    associations: [{ evaluationId: compared.evaluationId, decisionId: 'a', status: 'linked', executionIds: ['a'] }],
  };
  document.plans = { drafts: [], versions: [], riskBaselines: [] };
  render(<RecallExitEvaluations {...props} document={document} />);

  expect(screen.getAllByRole('alert').map(node => node.textContent).join(' ')).toMatch(/原比较计划版本已不可用/);
  expect(screen.getAllByRole('alert').map(node => node.textContent).join(' ')).toMatch(/原比较目标已不可用/);
  expect(screen.getByRole('option', { name: '原引用计划版本不可用' })).toBeDisabled();
  expect(screen.getByRole('option', { name: '原引用目标不可用' })).toBeDisabled();
  expect(screen.getByLabelText('比较计划版本')).toHaveValue('removed-plan');
  expect(screen.getByLabelText('比较目标')).toHaveValue('removed-target');
});

it('keeps historical absence explicit instead of filling from current drafts', () => {
  render(<RecallExitEvaluations {...props} readOnly evaluationRevisionIds={[]} />);
  expect(screen.getByText('此留存未记录退出评价')).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: '提前退出' })).not.toBeInTheDocument();
});

it('keeps exit 2 and its revision selected when only the second exit was retained', () => {
  const rated = upsertRecallExitEvaluationDraft(props.document, exitDraft('b', 'no'));
  const { document, revisionIds } = freezeRecallExitEvaluations(rated, {
    bundleId: 'second-only', retainedAt: '2026-01-04', decisionId: 'b', episode,
  });
  render(<RecallExitEvaluations {...props} document={document} readOnly evaluationRevisionIds={revisionIds} />);

  const select = screen.getByRole('combobox', { name: '退出决策' });
  expect(select).toHaveValue(revisionIds![0]);
  expect(within(select).getByRole('option')).toHaveTextContent(/退出 2.*2026-01-03.*清仓.*卖出.*数量 7.*均价 12$/);
  expect(screen.getByText(/实际退出数量：7/)).toHaveTextContent(/真实加权均价：12$/);
  expect(earlyGroup().getByRole('radio', { name: '否' })).toBeChecked();
  expect(earlyGroup().getByRole('radio', { name: '否' })).toBeDisabled();
});

it('reports invalid local input to parent capture guard and clears guard on unmount', () => {
  const onValidationChange = vi.fn();
  const { unmount } = render(<RecallExitEvaluations {...props} onValidationChange={onValidationChange} />);
  fireEvent.change(screen.getByLabelText('退出原因'), { target: { value: 'other' } });
  expect(onValidationChange).toHaveBeenLastCalledWith(expect.stringContaining('说明'));
  fireEvent.change(screen.getByLabelText('退出决策'), { target: { value: 'b' } });
  expect(onValidationChange).toHaveBeenLastCalledWith(expect.stringContaining('说明'));
  fireEvent.change(screen.getByLabelText('退出决策'), { target: { value: 'a' } });
  fireEvent.change(screen.getByLabelText('其他原因说明'), { target: { value: '说明' } });
  expect(onValidationChange).toHaveBeenLastCalledWith(null);
  unmount();
  expect(onValidationChange).toHaveBeenLastCalledWith(null);
});

it('offers actionable current evaluation selection after merging two rated exits', () => {
  let initial = upsertRecallExitEvaluationDraft(props.document, exitDraft('a', 'yes'));
  initial = upsertRecallExitEvaluationDraft(initial, exitDraft('b', 'no'));
  initial = reconcileRecallExitEvaluationAssociations(mergeRecallDecisions(initial, ['a', 'b'], 'a'));
  function Harness() {
    const [document, setDocument] = useState(initial);
    return <RecallExitEvaluations {...props} document={document} onChangeDocument={setDocument} />;
  }
  render(<Harness />);
  expect(earlyGroup().getByRole('radio', { name: '未评价' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('当前采用的退出评价'), { target: { value: 'e-b' } });
  expect(earlyGroup().getByRole('radio', { name: '否' })).toBeEnabled();
  expect(earlyGroup().getByRole('radio', { name: '否' })).toBeChecked();
  expect(screen.getByText(/已评价 1\/1/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('当前采用的退出评价'), { target: { value: 'e-a' } });
  expect(earlyGroup().getByRole('radio', { name: '是' })).toBeChecked();
});
