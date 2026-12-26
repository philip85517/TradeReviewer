import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecallDocument } from '../../lib/recall/types';
import type { TradeEpisode } from '../../lib/trades/types';
import { RecallExportDialog } from './recall-export-dialog';

const generate = vi.hoisted(() => vi.fn());
vi.mock('../../lib/recall-export/pptx', () => ({ createRecallPptxBlob: generate }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); generate.mockReset(); });
const episode: TradeEpisode = { id: 'episode', accountId: 'account', accountLabel: 'Test', instrument: { id: 'US:TEST', symbol: 'TEST', name: '测试', market: 'US', currency: 'USD' },
    direction: 'long', status: 'open', startedAt: '2026-01-01', openingQuantity: '1', remainingQuantity: '1', executions: [] };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function document(): RecallDocument {
    return { version: 1, episodeId: 'episode', revision: 1, decisions: [], snapshots: [], working: { drawings: [], timeframe: '1D', cursor: '2026-01-01', executionCursor: '2026-01-01', selectedDecisionId: null }, status: 'in-progress', updatedAt: '2026-01-01' };
}
describe('PPTX export action', () => {
    it('shows each retained image and its recorded source facts before download', () => {
        const base = document();
        const input: RecallDocument = {
            ...base,
            decisions: [{ id: 'decision-1', executionIds: [] }],
            snapshots: [
                { id: 'entry-shot', phase: 'pre-entry', decisionId: 'decision-1', timeframe: '1D', cursor: '2026-01-01T01:00:00.000Z', executionCursor: 'execution-unknown', candles: [], drawings: [], imageDataUrl: PNG, createdAt: '2026-01-01T01:01:00.000Z', updatedAt: '2026-01-01T01:01:00.000Z' },
                { id: 'hold-shot', phase: 'holding', decisionId: 'decision-1', timeframe: '1D', cursor: '2026-01-01T02:00:00.000Z', executionCursor: '2026-01-01T02:00:00.000Z', candles: [], drawings: [], imageDataUrl: PNG, createdAt: '2026-01-01T02:01:00.000Z', updatedAt: '2026-01-01T02:01:00.000Z' },
            ],
        };
        render(<RecallExportDialog document={input} episode={episode} onClose={() => {}} />);
        expect(screen.getAllByRole('img', { name: /已留存原图预览/ })).toHaveLength(2);
        expect(screen.getByText('entry-shot')).toBeInTheDocument();
        expect(screen.getByText('hold-shot')).toBeInTheDocument();
        expect(screen.getByText(/决策 1 · 快照 1/)).toBeInTheDocument();
        expect(screen.getByText(/行情截止 2026\/01\/01 09:00:00/)).toBeInTheDocument();
        expect(screen.getByText(/execution-unknown（未找到对应成交记录）/)).toBeInTheDocument();
        expect(screen.getByText(/当前草稿的已留存快照/)).toBeInTheDocument();
        expect(screen.queryByText(/上次完成版本/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '关闭导出' }).closest('.recall-export-context')).not.toBeNull();
        expect(window.document.querySelector('.recall-export-snapshot-details')).not.toBeNull();
    });

    it('keeps the completion replacement boundary and selected source visible beside ZIP actions', () => {
        const completed = { ...document(), status: 'completed' as const, completedAt: '2026-01-01T01:00:00.000Z' };
        const input: RecallDocument = { ...document(), status: 'completed', lastCompleted: completed };
        render(<RecallExportDialog document={input} episode={episode} onClose={() => {}} />);

        expect(screen.getByText(/“上次完成版本”指最近一次完成.*2026.*再次完成会替换它，这里无法导出更早版本/)).toBeInTheDocument();
        expect(screen.getByText('导出来源：当前完成版本')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '下载 ZIP' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '上次完成版本' }));
        expect(screen.getByText('导出来源：上次完成版本')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '下载 ZIP' })).toBeInTheDocument();
    });

    it('labels the current retained draft separately from the historical completed source', () => {
        const baseline = { ...document(), status: 'completed' as const, completedAt: '2026-01-01T01:00:00.000Z' };
        const input: RecallDocument = {
            ...document(),
            status: 'needs-confirmation',
            lastCompleted: baseline,
            working: { ...document().working, cursor: '2026-01-02' },
        };
        render(<RecallExportDialog document={input} episode={episode} onClose={() => {}} />);
        expect(screen.getByRole('button', { name: /当前草稿（已留存内容）/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '上次完成版本' })).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent(/当前草稿（已留存内容）/);
        expect(screen.getByText(/当前草稿的已留存快照/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '上次完成版本' }));
        expect(screen.getByText(/最近一次完成时的已留存快照/)).toBeInTheDocument();
        expect(screen.getByText(/不包含当前草稿或未留存编辑/)).toBeInTheDocument();
    });

    it('compares the latest retained global image with the completed version without using snapshot counts', () => {
        const oldGlobal = { id: 'global-old', decisionId: 'global' as const, timeframe: '1D' as const, cursor: '2026-01-01T01:00:00.000Z', executionCursor: '', candles: [], drawings: [], imageDataUrl: PNG, createdAt: '2026-01-01T01:01:00.000Z', updatedAt: '2026-01-01T01:01:00.000Z' };
        const currentGlobal = { ...oldGlobal, id: 'global-current', imageDataUrl: `${PNG}changed`, createdAt: '2026-01-02T01:01:00.000Z', updatedAt: '2026-01-02T01:01:00.000Z' };
        const completed = { ...document(), status: 'completed' as const, completedAt: '2026-01-01T02:00:00.000Z', snapshots: [oldGlobal] };
        const input: RecallDocument = { ...document(), status: 'needs-confirmation', snapshots: [currentGlobal], lastCompleted: completed };
        render(<RecallExportDialog document={input} episode={episode} onClose={() => {}} />);
        expect(screen.getByText(/与上次完成相比：最近留存的全局总结图原图不同/)).toBeInTheDocument();
    });

    it('does not duplicate the working-edit warning already summarized above the manifest', () => {
        const input: RecallDocument = {
            ...document(),
            working: { ...document().working, drawings: [{ id: 'draft-line' }] as never },
        };
        render(<RecallExportDialog document={input} episode={episode} onClose={() => {}} />);
        expect(screen.getByText(/当前工作图存在编辑状态/)).toBeInTheDocument();
        expect(screen.queryByText(/当前工作图或阶段编辑上下文仍有未留存绘图/)).not.toBeInTheDocument();
    });

    it('downloads a PPTX without saving/reordering and retains existing ZIP action', async () => {
        generate.mockResolvedValue(new Blob(['PPTX']));
        const url = vi.fn(() => 'blob:pptx'); const revoke = vi.fn();
        Object.defineProperty(window.URL, 'createObjectURL', { configurable: true, value: url });
        Object.defineProperty(window.URL, 'revokeObjectURL', { configurable: true, value: revoke });
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const input = document(); const before = JSON.stringify(input); const onOrderChange = vi.fn(); const onExported = vi.fn();
        render(<RecallExportDialog document={input} episode={episode} onClose={() => {}} onOrderChange={onOrderChange} onExported={onExported} generatedAt="2026-01-02" />);
        expect(screen.getByRole('button', { name: '下载 ZIP' })).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: '下载 PPTX' }));
        await screen.findByText('PPTX 已开始下载');
        expect(click).toHaveBeenCalledOnce();
        expect(onExported).toHaveBeenCalledWith(expect.objectContaining({ status: 'pptx', fileName: expect.stringMatching(/\.pptx$/) }));
        expect(onOrderChange).not.toHaveBeenCalled(); expect(JSON.stringify(input)).toBe(before);
    });
    it('reports generator failures while preserving the document and allowing retry', async () => {
        generate.mockRejectedValue(new Error('图片不可用'));
        const input = document(); const before = JSON.stringify(input);
        render(<RecallExportDialog document={input} episode={episode} onClose={() => {}} />);
        fireEvent.click(screen.getByRole('button', { name: '下载 PPTX' }));
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('图片不可用'));
        expect(screen.getByRole('button', { name: '下载 PPTX' })).toBeEnabled();
        expect(JSON.stringify(input)).toBe(before);
    });
});
