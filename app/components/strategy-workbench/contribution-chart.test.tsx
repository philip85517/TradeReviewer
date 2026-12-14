import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ContributionChart } from './results';
afterEach(cleanup);
it('plots positive and negative contributions around one zero line without inventing zero or missing bars', () => {
  const { container, getByText } = render(<ContributionChart capital={100} currency="CNY" contributions={[
    {id:'a', name:'长资产名称甲', value:117.88}, {id:'b', name:'乙', value:-51},
    {id:'c', name:'丙', value:0}, {id:'d', name:'丁', value:null, reason:'估值缺失'}
  ]}/>);
  expect(container.querySelectorAll('.sw-contribution-zero')).toHaveLength(1);
  expect(getByText('0')).toHaveClass('sw-contribution-zero');
  expect(container.querySelectorAll('.sw-contribution-bar')).toHaveLength(2);
  expect(container.querySelector('[data-sign="positive"]')).toHaveStyle({bottom:'50%'});
  expect(container.querySelector('[data-sign="negative"]')).toHaveStyle({top:'50%'});
  expect(getByText('+117.88')).toBeTruthy(); expect(getByText('-51.00')).toBeTruthy();
  expect(getByText('0.00')).toBeTruthy(); expect(getByText('— 估值缺失')).toBeTruthy();
  expect(getByText('合计 — 百分点（部分贡献估值未知）')).toBeTruthy();
  expect(getByText('长资产名称甲')).toBeTruthy();
});

it('converts amounts by the actual capital and preserves tiny, unknown and zero values', () => {
  const {getByText, container} = render(<ContributionChart capital={1500.127890123} currency="CNY" contributions={[
    {id:'a',name:'甲',value:1.38},{id:'b',name:'乙',value:-0.00001},{id:'c',name:'丙',value:0},{id:'d',name:'丁',value:null}
  ]}/>);
  expect(getByText('+0.09')).toHaveAttribute('title', expect.stringContaining('金额约 1.38 CNY'));
  expect(getByText('-<0.01')).toHaveClass('sw-negative');
  expect(getByText('0.00')).not.toHaveClass('sw-positive');
  expect(getByText('— 估值未知')).toBeTruthy();
  expect(container.querySelectorAll('.sw-contribution-bar')).toHaveLength(2);
});
it('does not invent a contribution or total when capital is unavailable', () => {
  const {getByText, container} = render(<ContributionChart capital={0} contributions={[{id:'a',name:'甲',value:1.38}]}/>);
  expect(getByText('— 本金不可用')).toBeTruthy();
  expect(getByText('合计 — 百分点（本金不可用）')).toBeTruthy();
  expect(container.querySelectorAll('.sw-contribution-bar')).toHaveLength(0);
});

it('sums unrounded amounts before dividing and formats a true zero', () => {
  const {getByText, rerender} = render(<ContributionChart capital={100} contributions={[
    {id:'a',name:'甲',value:0.004},{id:'b',name:'乙',value:0.004}
  ]}/>);
  expect(getByText('合计 +<0.01 百分点')).toHaveAttribute('title', '按贡献金额合计与组合本金计算');
  rerender(<ContributionChart capital={100} contributions={[
    {id:'a',name:'甲',value:1e100},{id:'b',name:'乙',value:0.1},{id:'c',name:'丙',value:-1e100}
  ]}/>);
  expect(getByText('合计 +0.10 百分点')).toBeTruthy();
  rerender(<ContributionChart capital={100} contributions={[
    {id:'a',name:'甲',value:5},{id:'b',name:'乙',value:-5}
  ]}/>);
  expect(getByText('合计 0.00 百分点')).toBeTruthy();
});

it('keeps extreme values compact and avoids floating point overflow and tails', () => {
  const {getByText, rerender} = render(<ContributionChart capital={1} currency="CNY" contributions={[
    {id:'a',name:'甲',value:0.1 + 0.2}, {id:'b',name:'乙',value:1e100}
  ]}/>);
  expect(getByText('+30.00')).toHaveAttribute('title', '金额约 0.3 CNY；原始金额见 CSV');
  expect(getByText('+1.00e+102')).toBeInTheDocument();
  rerender(<ContributionChart capital={Number.MIN_VALUE} contributions={[{id:'a',name:'甲',value:1e308}]}/>);
  expect(getByText('合计 +2.00e+633 百分点')).toBeTruthy();
});
