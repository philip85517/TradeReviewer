import { StrictMode } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
const calls = vi.hoisted(() => ({ markers: vi.fn(), setRange: vi.fn(), series: vi.fn(), chartOptions: vi.fn(), timeOptions: vi.fn(), data: vi.fn(), crosshair: null as ((param: any) => void) | null, active: null as object | null }));
vi.mock('lightweight-charts', () => {
  let serial = 0;
  return { LineSeries: {}, CandlestickSeries: {}, ColorType: { Solid: 'solid' }, createSeriesMarkers: () => ({ setMarkers: calls.markers }), createChart: (_element: unknown, options: unknown) => {
    calls.chartOptions(options);
    const owner = ++serial; let range: {from:number;to:number} | null = null; let removed = false; const scale = { applyOptions: calls.timeOptions, subscribeVisibleLogicalRangeChange() {}, getVisibleLogicalRange: () => range, fitContent() {}, setVisibleLogicalRange: (value: {from:number;to:number}) => { if (removed) throw new Error('removed chart accessed'); range = value; calls.setRange(value); } };
    return { priceScale: () => ({width: () => 76}), subscribeCrosshairMove(fn: (param: any) => void) { calls.crosshair = fn; }, unsubscribeCrosshairMove() { calls.crosshair = null; }, timeScale: () => scale, addSeries: (_type: unknown, options: unknown) => { calls.series(options); const active = { owner, setData: calls.data }; calls.active = active; return active; }, removeSeries: (series: { owner: number }) => { if (series.owner !== owner) throw new Error('series belongs to removed chart'); }, remove() { removed = true; } };
  } };
});
import { Chart } from './chart';
it('opens short real histories at readable spacing without inventing data', () => {
  const props = { mode: 'value' as const, accountCapital: 100, initialRanges: {}, onRange: vi.fn() };
  for (const [bars, range] of [
    [[{day:'2024-06-14',value:100}], {from:-1,to:1}],
    [[{day:'2024-06-14',value:100},{day:'2024-06-17',value:101}], {from:0,to:3}],
    [[{day:'2024-06-14',value:100},{day:'2024-06-17',value:null},{day:'2024-06-18',value:102}], {from:0,to:3}],
  ] as const) {
    calls.setRange.mockClear(); calls.data.mockClear();
    const view = render(<Chart {...props} bars={[...bars]} />);
    expect(calls.setRange).toHaveBeenLastCalledWith(range);
    expect(calls.data.mock.lastCall?.[0]).toHaveLength(bars.length);
    view.unmount();
  }
});

it('preserves saved zoom and pans only as far as a new endpoint outside it', () => {
  const bars = [{day:'2024-06-14',value:100},{day:'2024-06-17',value:101},{day:'2024-06-18',value:102},{day:'2024-06-19',value:103}];
  const props = {bars, mode:'value' as const, accountCapital:100, initialRanges:{'value:day':{from:-0.5,to:2.5}}, onRange:vi.fn()};
  const view = render(<Chart {...props} visibleThrough="2024-06-17" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:-0.5,to:2.5});
  view.rerender(<Chart {...props} visibleThrough="2024-06-18" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:-0.5,to:2.5});
  view.rerender(<Chart {...props} visibleThrough="2024-06-19" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:0,to:3});
});

it('does not save an empty viewport before the first data arrives', () => {
  calls.setRange.mockClear();
  const props = { mode:'value' as const, accountCapital:100, initialRanges:{}, onRange:vi.fn() };
  const view = render(<Chart {...props} bars={[]} />);
  expect(calls.setRange).not.toHaveBeenCalled();
  view.rerender(<Chart {...props} bars={[{day:'2024-06-14',value:100},{day:'2024-06-17',value:101}]} />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:0,to:3});
});

it('keeps the initial first date in view through two advances, then follows on whole-bar boundaries', () => {
  const bars = [{day:'2024-06-14',value:100},{day:'2024-06-17',value:101},{day:'2024-06-18',value:102},{day:'2024-06-19',value:103},{day:'2024-06-20',value:104}];
  const props = {bars, mode:'value' as const, accountCapital:100, initialRanges:{}, onRange:vi.fn()};
  const view = render(<Chart {...props} visibleThrough="2024-06-17" />);
  view.rerender(<Chart {...props} visibleThrough="2024-06-18" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:0,to:3});
  view.rerender(<Chart {...props} visibleThrough="2024-06-19" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:0,to:3});
  view.rerender(<Chart {...props} visibleThrough="2024-06-20" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:1,to:4});
});

it('opens long histories on a bounded recent window', () => {
  const bars = Array.from({length:100}, (_, i) => ({day:new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10), value:100+i}));
  render(<Chart bars={bars} mode="value" accountCapital={100} initialRanges={{}} onRange={vi.fn()} />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:40,to:99});
});
it('does not reuse a removed chart series when StrictMode remounts chart effects', () => {
  expect(() => render(<StrictMode><Chart bars={[{ day: '2024-06-14', value: 113.1 }]} mode="value" initialRanges={{}} onRange={() => {}} /></StrictMode>)).not.toThrow();
});

it('does not infer a fill marker from an extra bar', () => {
  calls.markers.mockClear();
  render(<Chart bars={[{day:'2024-06-14',value:1},{day:'2024-06-17',value:1}]} mode="candle" initialRanges={{}} onRange={() => {}} />);
  expect(calls.markers).toHaveBeenLastCalledWith([]);
});


it('keeps a visible trade label on the open side of a line endpoint without reading ahead', () => {
  const props = {
    bars: [{ day: '2024-06-14', value: 100 }, { day: '2024-06-17', value: 110 }, { day: '2024-06-18', value: 120 }],
    visibleThrough: '2024-06-17',
    accountCapital: 100,
    initialRanges: {},
    onRange: vi.fn(),
  };
  const view = render(<Chart {...props} mode="value" fills={[{day: '2024-06-17', quantity: 1, side: 'buy'}]} />);
  expect(calls.markers).toHaveBeenLastCalledWith([
    expect.objectContaining({ time: '2024-06-17', position: 'aboveBar', shape: 'arrowUp', text: '买入' }),
  ]);
  view.rerender(<Chart {...props} mode="candle" assetBars={[{day: '2024-06-14', value: 110}, {day: '2024-06-17', value: 100}]}
    fills={[{day: '2024-06-17', quantity: 1, side: 'sell'}]} />);
  expect(calls.markers).toHaveBeenLastCalledWith([
    expect.objectContaining({ time: '2024-06-17', position: 'belowBar', shape: 'arrowDown', text: '卖出' }),
  ]);
});

it('delegates visible range preservation during resize to the chart library', () => {
  calls.chartOptions.mockClear();
  render(<Chart bars={[{day:'2024-06-14',value:1}]} mode="value" initialRanges={{}} onRange={() => {}} />);
  expect(calls.chartOptions).toHaveBeenCalledWith(expect.objectContaining({
    autoSize: true,
    timeScale: expect.objectContaining({lockVisibleTimeRangeOnResize: true, shiftVisibleRangeOnNewBar: false}),
  }));
});

it('uses four decimal places for the net value axis', () => {
  calls.series.mockClear();
  render(<Chart bars={[{day:'2024-06-14',value:1}]} mode="value" initialRanges={{}} onRange={() => {}} />);
  expect(calls.series).toHaveBeenCalledWith(expect.objectContaining({priceFormat:{type:'price',precision:4,minMove:0.0001}}));
});

it('shows only cutoff-safe incomplete week dates and removes them in daily mode', () => {
  calls.markers.mockClear();
  const props = { bars: [{day:'2024-06-17',value:1},{day:'2024-06-24',value:2}], mode:'value' as const, initialRanges:{}, onRange:() => {}, calendar:['2024-06-17','2024-06-18','2024-06-24'], visibleThrough:'2024-06-17' };
  const view = render(<Chart {...props} period="week" />);
  expect(screen.getByText(/未完成周/).textContent).toContain('2024-06-17');
  expect(screen.getByText(/未完成周/).textContent).not.toContain('2024-06-24');
  expect(calls.markers.mock.lastCall?.[0].some((m: {shape:string;text?:string}) => m.shape === 'circle' && !m.text)).toBe(true);
  view.rerender(<Chart {...props} period="day" />);
  expect(screen.queryByText(/未完成周/)).toBeNull();
});

it('passes selected asset incomplete dates to the shared caption without exposing later dates', () => {
  const props = {bars:[{day:'2024-06-17',value:1}], assetBars:[{day:'2024-06-17',value:10},{day:'2024-06-24',value:11}], mode:'candle' as const, initialRanges:{}, onRange:() => {}, calendar:['2024-06-17','2024-06-18','2024-06-24'], visibleThrough:'2024-06-17', renderCaption:(dates:string[]) => <p data-testid="caption">{dates.join('、')}</p>};
  const view = render(<Chart {...props} period="week" />);
  expect(screen.getByTestId('caption').textContent).toBe('2024-06-17');
  view.rerender(<Chart {...props} period="day" />);
  expect(screen.getByTestId('caption').textContent).toBe('');
});

it('uses the selected asset close through the viewing cutoff without inventing OHLC', () => {
  calls.data.mockClear();
  render(<Chart bars={[{day:'2024-06-19',value:10000}]} assetName="甲" assetBars={[{day:'2024-06-17',value:100},{day:'2024-06-19',value:112},{day:'2024-06-20',value:101}]} mode="candle" accountCapital={10000} visibleThrough="2024-06-19" initialRanges={{}} onRange={() => {}} />);
  expect(calls.data).toHaveBeenLastCalledWith([{time:'2024-06-17',value:100},{time:'2024-06-19',value:112}]);
  expect(screen.getByText(/甲.*仅有收盘价/)).toBeTruthy();
});

it('uses two decimals for the actual asset close series', () => {
  calls.series.mockClear();
  render(<Chart bars={[{day:'2024-06-14',value:1}]} assetBars={[{day:'2024-06-14',value:123.456}]} mode="candle" initialRanges={{}} onRange={() => {}} />);
  expect(calls.series).toHaveBeenLastCalledWith(expect.objectContaining({priceFormat:{type:'price',precision:2,minMove:0.01}}));
});

it('reports manual chart navigation but not data updates or clicks', () => {
  const navigate = vi.fn();
  const props = { bars: [{day:'2024-06-14', value:1}], mode:'value' as const, initialRanges:{}, onRange:vi.fn(), onManualNavigation:navigate };
  const view = render(<Chart {...props} />);
  const chart = view.container.querySelector('.sw-chart')!;
  fireEvent.mouseDown(chart, {clientX:10, clientY:10});
  fireEvent.mouseUp(chart, {clientX:10, clientY:10});
  view.rerender(<Chart {...props} bars={[...props.bars, {day:'2024-06-17',value:2}]} />);
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.mouseDown(chart, {clientX:10, clientY:10});
  fireEvent.mouseMove(chart, {clientX:30, clientY:10});
  expect(navigate).toHaveBeenCalledTimes(1);
  fireEvent.wheel(chart, {deltaY:100});
  expect(navigate).toHaveBeenCalledTimes(2);
});


it('shows only the hovered plotted value and clears it on exit or mode and period changes', () => {
  const props = { bars: [{day:'2024-06-14',value:100}, {day:'2024-06-17',value:100.09}, {day:'2024-06-18',value:200}], accountCapital:100, visibleThrough:'2024-06-17', initialRanges:{}, onRange:vi.fn() };
  const view = render(<Chart {...props} mode="value" />);
  const chart = view.container.querySelector('.sw-chart')!;
  Object.defineProperties(chart, {clientWidth:{value:500}, clientHeight:{value:360}});
  const hover = view.container.querySelector('.sw-chart-hover') as HTMLElement;
  expect(calls.chartOptions).toHaveBeenLastCalledWith(expect.objectContaining({crosshair:{vertLine:{labelVisible:false},horzLine:{labelVisible:false}}}));
  act(() => calls.crosshair!({time:'2024-06-17',point:{x:100,y:100},seriesData:new Map([[calls.active, {value:1.0009}]])}));
  expect(hover.hidden).toBe(false);
  expect(hover.textContent).toBe('2024-06-17 · 净值 1.0009');
  act(() => calls.crosshair!({time:'2024-06-18',point:{x:100,y:100},seriesData:new Map()}));
  expect(hover.hidden).toBe(true);
  act(() => calls.crosshair!({time:'2024-06-14',point:{x:100,y:100},seriesData:new Map([[calls.active, {value:1}]])}));
  fireEvent.mouseLeave(chart);
  expect(hover.hidden).toBe(true);
  view.rerender(<Chart {...props} mode="candle" assetBars={[{day:'2024-06-14',value:149.89}]} />);
  act(() => calls.crosshair!({time:'2024-06-14',point:{x:100,y:100},seriesData:new Map([[calls.active, {value:149.89}]])}));
  expect(hover.textContent).toBe('2024-06-14 · 收盘价 149.89');
  view.rerender(<Chart {...props} mode="candle" assetBars={[{day:'2024-06-14',value:149.89}]} period="week" />);
  expect(hover.hidden).toBe(true);
});

it('plots supplied candles, clips future data, aggregates weeks and falls back for close-only history', () => {
  const assetBars = [
    {day:'2024-06-14',value:10,open:9,high:11,low:8},
    {day:'2024-06-17',value:12,open:10,high:13,low:9},
    {day:'2024-06-18',value:14,open:12,high:15,low:11},
  ];
  const props = {bars:assetBars, assetBars, assetName:'样本',mode:'candle' as const, initialRanges:{}, onRange:vi.fn(),calendar:assetBars.map(b=>b.day),fills:[{day:'2024-06-17',side:'buy' as const,quantity:1}]};
  calls.data.mockClear(); calls.markers.mockClear();
  const view=render(<Chart {...props} visibleThrough="2024-06-14" />);
  expect(calls.data).toHaveBeenLastCalledWith([{time:'2024-06-14',open:9,high:11,low:8,close:10}]);
  expect(calls.markers).toHaveBeenLastCalledWith([]);
  view.rerender(<Chart {...props} visibleThrough="2024-06-17" />);
  expect(calls.data).toHaveBeenLastCalledWith([{time:'2024-06-14',open:9,high:11,low:8,close:10},{time:'2024-06-17',open:10,high:13,low:9,close:12}]);
  const chart=view.container.querySelector('.sw-chart')!; Object.defineProperties(chart,{clientWidth:{value:500},clientHeight:{value:360}});
  act(()=>calls.crosshair!({time:'2024-06-17',point:{x:100,y:100},seriesData:new Map([[calls.active,{open:10,high:13,low:9,close:12}]])}));
  expect((view.container.querySelector('.sw-chart-hover') as HTMLElement).textContent).toBe('2024-06-17 · 开 10.00 高 13.00 低 9.00 收 12.00');
  expect(calls.markers.mock.lastCall?.[0]).toEqual([expect.objectContaining({time:'2024-06-17',text:'买入'})]);
  view.rerender(<Chart {...props} period="week" visibleThrough="2024-06-18" />);
  expect(calls.data).toHaveBeenLastCalledWith([{time:'2024-06-14',open:9,high:11,low:8,close:10},{time:'2024-06-17',open:10,high:15,low:9,close:14}]);
  view.rerender(<Chart {...props} assetBars={assetBars.map(({day,value})=>({day,value}))} visibleThrough="2024-06-17" />);
  expect(calls.data).toHaveBeenLastCalledWith([{time:'2024-06-14',value:10},{time:'2024-06-17',value:12}]);
  expect(screen.getByText('样本 · 仅有收盘价')).toBeTruthy();
  expect(calls.timeOptions).toHaveBeenLastCalledWith({tickMarkMaxCharacterLength:8});
});

it('keeps sparse daily and weekly candles narrow without fabricating data, and preserves a saved zoom', () => {
  const bars=[{day:'2024-06-14',value:10,open:9.9,high:10.2,low:9.8},{day:'2024-06-17',value:11,open:10.9,high:11.2,low:10.8}];
  const props={bars,assetBars:bars,mode:'candle' as const,initialRanges:{},onRange:vi.fn(),calendar:bars.map(b=>b.day)};
  calls.data.mockClear(); calls.series.mockClear(); calls.setRange.mockClear();
  const view=render(<Chart {...props} visibleThrough="2024-06-14" />);
  expect(calls.timeOptions).toHaveBeenLastCalledWith({tickMarkMaxCharacterLength:4});
  expect(calls.series).toHaveBeenLastCalledWith(expect.objectContaining({upColor:'#53d7a0',downColor:'#ff8592',wickUpColor:'#53d7a0',wickDownColor:'#ff8592'}));
  expect(calls.setRange).toHaveBeenLastCalledWith({from:-6,to:6});
  expect(calls.data.mock.lastCall?.[0]).toHaveLength(1);
  view.rerender(<Chart {...props} visibleThrough="2024-06-17" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:-6,to:6});
  expect(calls.data.mock.lastCall?.[0]).toHaveLength(2);
  view.rerender(<Chart {...props} visibleThrough="2024-06-17" period="week" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:-5.5,to:6.5});
  view.unmount();
  render(<Chart {...props} initialRanges={{'candle:day':{from:-2,to:5}}} visibleThrough="2024-06-17" />);
  expect(calls.setRange).toHaveBeenLastCalledWith({from:-2,to:5});
});
