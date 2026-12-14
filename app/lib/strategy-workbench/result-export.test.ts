import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { commonResultDates, resultCsv, noCommonCsv } from './result-export';
import { createElement } from 'react';
import { act, fireEvent, render, screen, cleanup, waitFor } from '@testing-library/react';
import { ResultsView } from '../../components/strategy-workbench/results';
import { vi } from 'vitest';
import type { ExperimentSnapshot, ResultProjection } from './domain';
describe('result CSV', () => {
  it('preserves unknown, escapes text and exports only filtered events through R', async () => {
    const experiment: ExperimentSnapshot = {
      id: 'e',
      submissionKey: 's',
      name: 'A,"B"',
      t0: '2024-01-01',
      time: '00:00',
      timezone: 'UTC',
      market: 'x',
      universe: 'x',
      nominalEnd: '2024-01-03',
      actualEnd: '2024-01-03',
      dataVersion: 'v1',
      seenSources: [],
      combinations: [{
        id: 'c',
        capital: 100,
        currency: 'CNY',
        feePercent: 0,
        slippagePercent: 1,
        shareRule: 'whole',
        strategy: {
          id: 's',
          name: '策略',
          version: 'v2',
          packages: [],
          executable: true,
          publishedAt: ''
        }
      }]
    };
    const projection: ResultProjection = {
      resultThrough: '2024-01-02',
      intersection: null,
      seenSources: [],
      combinations: [{
        id: 'c',
        executionThrough: '2024-01-02',
        valuationThrough: '2024-01-02',
        valid: true,
        bars: [],
        holdings: [],
        contributions: [],
        plans: [],
        drawdownHistory: [],
        exposureHistory: [],
        events: [{
          id: '1',
          combinationId: 'c',
          day: '2024-01-02',
          type: '买',
          description: '当前'
        }, {
          id: '2',
          combinationId: 'c',
          day: '2024-01-03',
          type: '买',
          description: '未来'
        }],
        metrics: {
          netAsset: null,
          returnPercent: null,
          drawdownPercent: null,
          exposurePercent: null,
          cash: 0,
          holdingsValue: null,
          realized: null,
          unrealized: null,
          fee: null,
          closedTrades: 0,
          benchmark: null,
          quality: null,
          unknownReason: null
        }
      }]
    };
    const csv = resultCsv(experiment, projection, ['c'], '买');
    expect(csv).toContain('"A,""B"""');
    expect(csv).toContain('"—"');
    expect(csv).toContain('"0"');
    expect(csv).toContain('当前');
    expect(csv).not.toContain('未来');
    expect(csv).toContain('v2');
    experiment.name = '=HYPERLINK("https://example.test")';
    experiment.combinations[0].strategy.name = '  +SUM(1,2)';
    projection.combinations[0].events[0].description = '\t@cmd';
    projection.combinations[0].contributions = [{ id: 'negative', name: '-unsafe', value: -2.5, reason: '\r=1+1' }];
    const safeCsv = resultCsv(experiment, projection, ['c'], '买');
    expect(safeCsv).toContain(`"'=HYPERLINK(""https://example.test"")"`);
    expect(safeCsv).toContain(`"'  +SUM(1,2)"`);
    expect(safeCsv).toContain(`"'\t@cmd"`);
    expect(safeCsv).toContain(`"'-unsafe","-2.5","'\r=1+1"`);
    experiment.name = 'A,"B"';
    experiment.combinations[0].strategy.name = '策略';
    projection.combinations[0].events[0].description = '当前';
    projection.combinations[0].bars = [{ day: '2024-01-01', value: 110 }, { day: '2024-01-02', value: 121 }];
    projection.combinations[0].metrics.returnPercent = 21;
    const bias = { remaining: ['示例 A'], missing: ['示例 B'], packageName: '筛选包', capability: '日线', start: '2024-01-01', end: '2024-01-03', historical: '部分缺失', universe: '覆盖不足', trading: '模型未知' };
    experiment.combinations[0].coverageBias = bias;
    experiment.sourceCoverageBias = [{ ...bias, missing: ['来源 C'], packageName: '来源包' }];
    for (const mode of ['result', 'compare'] as const) {
      const exported = resultCsv(experiment, projection, ['c'], '', experiment.t0, projection.resultThrough, mode);
      for (const value of ['覆盖偏差', '示例 A', '示例 B', '筛选包', '日线', '2024-01-03', '部分缺失', '覆盖不足', '模型未知', '来源 C', '来源包']) expect(exported).toContain(value);
    }
    projection.combinations[0].metrics.quality = 'mock 合成样本';
    experiment.combinations[0].coverageBias = {
      remaining: ['Mock 示例标的 A'], missing: ['Mock 示例标的 B'], packageName: '自定义 Mock 包',
      capability: 'mock 历史日线', start: '2024-01-01', end: '2024-01-03',
      historical: 'Mock 示例标的 B 日线不可知，A 可评估',
      universe: 'Mock 原始集合 A、B；B 不可评估',
      trading: 'Mock 收盘信号、下一可交易开盘；真实覆盖未知',
    };
    projection.combinations[0].plans = [{ id: 'p', day: '2024-01-02', status: '待执行', description: '合成候选，目标权重 50%' }, { id: 'p2', day: '2024-01-02', status: '待执行', description: '自定义计划' }];
    projection.combinations[0].events[0].description = '合成示例买入 12.50 股，价格 3.20，费用 0.04；不代表真实撮合。';
    projection.combinations[0].events.push({ id: '3', combinationId: 'c', day: '2024-01-02', type: '买', description: '自定义成交' });
    const sampleCsv = resultCsv(experiment, projection, ['c'], '');
    expect(sampleCsv).toContain('候选目标权重 50%');
    expect(sampleCsv).toContain('买入 12.50 股，价格 3.20，费用 0.04。');
    expect(sampleCsv).toContain('自定义计划');
    expect(sampleCsv).toContain('自定义成交');
    expect(sampleCsv).toContain('"示例数据"');
    expect(sampleCsv).toContain('"剩余集合","示例标的 A","缺失集合","示例标的 B"');
    expect(sampleCsv).toContain('"能力","示例历史日线"');
    expect(sampleCsv).toContain('示例标的 B 日线不可知，A 可评估');
    expect(sampleCsv).toContain('示例集合 A、B；B 不可评估');
    expect(sampleCsv).toContain('收盘信号、下一可交易开盘；真实覆盖未知');
    expect(sampleCsv).toContain('自定义 Mock 包');
    expect(experiment.combinations[0].coverageBias?.remaining[0]).toBe('Mock 示例标的 A');
    expect(projection.combinations[0].metrics.quality).toBe('mock 合成样本');
    const compareCsv = resultCsv(experiment, projection, ['c'], '', experiment.t0, projection.resultThrough, 'compare');
    expect(compareCsv).toContain('共同区间起点净值为分母；其余金额指标截至 2024-01-02');
    expect(compareCsv).toContain('"10.000000000000009"');
    expect(commonResultDates(projection, [])).toEqual([]);
    expect(resultCsv(experiment, projection, [], '', experiment.t0, projection.resultThrough, 'compare')).not.toContain('"策略","v2"');

    projection.combinations[0].bars = [{ day: '2024-01-01', value: 100 }, { day: '2024-01-02', value: 100.3 }];
    projection.combinations[0].metrics.drawdownPercent = -2;
    experiment.partial = true;
    experiment.nominalEnd = '2024-01-10';
    const changes = vi.fn(), derive = vi.fn().mockResolvedValue(undefined), back = vi.fn();
    let resolveDate!: () => void;
    const selectDate = vi.fn(() => new Promise<void>(resolve => { resolveDate = resolve; }));
    render(createElement(ResultsView, { experiment, projection, onUiStateChange: changes, onSelectResultDate: selectDate, onReturnObserve: back, onDeriveDraft: derive }));
    expect(screen.getByText(/名义区间.*2024-01-10.*实际覆盖.*2024-01-03/)).toBeTruthy();
    fireEvent.click(screen.getByText('资金与收益口径说明'));
    expect(screen.getByText(/已实现：已平仓交易的盈亏/)).toBeTruthy();
    expect(screen.getByText(/未实现：尚未平仓持仓的浮动盈亏.*未知/)).toBeTruthy();
    expect(screen.getByLabelText('事件类型')).toBeTruthy();
    expect(screen.getByLabelText('事件起始')).toBeTruthy();
    expect(screen.getByLabelText('事件结束')).toBeTruthy();
    const date = screen.getByLabelText('结果截止') as HTMLInputElement;
    date.focus();
    fireEvent.change(date, { target: { value: '2024-01-01' } });
    expect(selectDate).not.toHaveBeenCalled();
    expect(date.value).toBe('2024-01-01');
    fireEvent.keyDown(date, { key: 'Enter' });
    await waitFor(() => expect(selectDate).toHaveBeenCalledWith('2024-01-01'));
    expect(date.disabled).toBe(false);
    expect(document.activeElement).toBe(date);
    await act(async () => { resolveDate(); });
    selectDate.mockRejectedValueOnce(new Error('超出共同截止'));
    fireEvent.change(date, { target: { value: '2024-01-03' } });
    fireEvent.keyDown(date, { key: 'Enter' });
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toContain('超出共同截止');
    expect(date.value).toBe('2024-01-03');
    expect(document.activeElement).toBe(date);
    expect(screen.getByText('1.0030')).toBeTruthy();
    const style = document.createElement('style');
    style.textContent = readFileSync('app/components/strategy-workbench/results.css', 'utf8');
    document.head.appendChild(style);
    const positiveValue = screen.getAllByText('21%').find(node => node.closest('.sw-positive'))!;
    expect(getComputedStyle(positiveValue).color).toBe('rgb(83, 215, 160)');
    const negativeValue = screen.getAllByText('-2%').find(node => node.closest('.sw-negative'))!;
    expect(getComputedStyle(negativeValue).color).toBe('rgb(255, 133, 146)');
    style.remove();
    const help = screen.getByRole('button', { name: '净资产：—，口径详情' });
    fireEvent.click(help);
    expect(help.getAttribute('aria-expanded')).toBe('true');
    const detail = screen.getByRole('dialog', { name: '净资产 · 口径详情' });
    expect(detail.textContent).toContain('策略 · CNY · 截至 2024-01-02');
    expect(detail.textContent).toContain('该指标未提供');
    expect(detail.textContent).toContain('完整值—');
    expect(detail.textContent).not.toContain('非共同区间');
    fireEvent.keyDown(detail, { key: 'Escape' });
    expect(help.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(help);
    fireEvent.click(help);
    expect(help.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: '回撤' }));
    fireEvent.click(screen.getByRole('button', { name: '组合对比' }));
    fireEvent.click(screen.getByRole('button', { name: '查看观察' }));
    expect(back.mock.calls[0][0].returnContext).toMatchObject({ chartMode: '回撤', focusId: 'result-row-c' });
    fireEvent.click(screen.getByRole('checkbox', { name: '选择比较 策略' }));
    expect(screen.getByText(/未选择组合或没有共同有效估值日期/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '基于此配置新建实验' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    // A shorter result cutoff can invalidate both the event range and filter.
    const persisted = vi.fn();
    const initialUiState = { mode: 'result' as const, combinationId: 'c', highlighted: ['c'], filter: '买', scrollY: 0, rangeStart: '2024-01-02', rangeEnd: '2024-01-02' };
    const props = { experiment, projection, initialUiState, onUiStateChange: persisted, onSelectResultDate: vi.fn(), onReturnObserve: vi.fn(), onDeriveDraft: vi.fn() };
    const view = render(createElement(ResultsView, props));
    const earlier = { ...projection, resultThrough: '2024-01-01' };
    view.rerender(createElement(ResultsView, { ...props, projection: earlier }));
    await waitFor(() => expect(screen.getByLabelText('事件结束')).toHaveValue('2024-01-01'));
    expect(screen.getByLabelText('事件起始')).toHaveValue('2024-01-01');
    expect(screen.getByLabelText('事件类型')).toHaveValue('');
    expect(persisted.mock.lastCall?.[0]).toMatchObject({ filter: '', rangeStart: undefined, rangeEnd: undefined });
    cleanup();

    let resize!: ResizeObserverCallback;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    render(createElement(ResultsView, props));
    const chart = screen.getByRole('group', { name: '净值历史曲线' });
    act(() => resize([{ contentRect: { width: 270, height: 280 } } as ResizeObserverEntry], {} as ResizeObserver));
    expect(chart.getAttribute('viewBox')).toBe('0 0 270 280');
    expect(chart.querySelector('text')?.getAttribute('font-size')).toBe('12');
    fireEvent.click(screen.getByRole('button', { name: '组合对比' }));
    const comparison = screen.getByRole('group', { name: '策略历史曲线' });
    act(() => resize([{ contentRect: { width: 270, height: 280 } } as ResizeObserverEntry], {} as ResizeObserver));
    expect(comparison.getAttribute('viewBox')).toBe('0 0 270 280');
    fireEvent.keyDown(screen.getByRole('button', { name: '选择 策略' }), { key: 'Enter' });
    expect(persisted.mock.lastCall?.[0].combinationId).toBe('c');
    cleanup();
    vi.unstubAllGlobals();
  });
});
it('exports a no-common inspection without a result date or fabricated returns', () => {
 const csv=noCommonCsv({name:'实验',id:'e',dataVersion:'v',combinations:[{id:'p',strategy:{name:'甲',version:'1'}}]} as never,{kind:'no-common',inspectionThrough:'2024-06-18',commonResult:null,selectedIds:['p'],ranges:[{id:'p',days:['2024-06-14','2024-06-17']} ]});
 expect(csv).toContain('无共同区间');expect(csv).toContain('检查上限');expect(csv).toContain('2024-06-18');expect(csv).not.toContain('结果截止');expect(csv).toContain('2024-06-14、2024-06-17');
});
