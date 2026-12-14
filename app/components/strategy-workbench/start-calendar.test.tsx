import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StartCalendar } from './start-calendar';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const days = ['2024-06-14', '2024-06-17', '2024-07-01'];

describe('StartCalendar', () => {
  it('opens on the first trading month without assigning an empty value, and selects only enabled days', () => {
    const onChange = vi.fn();
    render(<StartCalendar value="" onChange={onChange} days={days} describedBy="help" invalid={false} />);
    fireEvent.click(screen.getByLabelText('起始日期'));
    expect(screen.getByText('2024 年 6 月')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {name: '2024-06-15'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: '2024-06-14'}));
    expect(onChange).toHaveBeenCalledWith('2024-06-14');
    expect(screen.queryByText('2024 年 6 月')).not.toBeInTheDocument();
  });
  it('supports manual entry and keyboard movement between available dates', () => {
    const onChange = vi.fn();
    render(<StartCalendar value="2024-06-14" onChange={onChange} days={days} describedBy="help" invalid={false} />);
    const input = screen.getByLabelText('起始日期');
    fireEvent.change(input, {target: {value: '2024-06-15'}});
    expect(onChange).toHaveBeenCalledWith('2024-06-15');
    fireEvent.keyDown(input, {key: ' '});
    const day = screen.getByRole('button', {name: '2024-06-14'});
    day.focus();
    fireEvent.keyDown(day, {key: 'ArrowRight'});
    expect(screen.getByRole('button', {name: '2024-06-17'})).toHaveFocus();
    fireEvent.blur(screen.getByRole('button', {name: '2024-06-17'}), {relatedTarget: document.body});
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('keeps an out-of-range typed value while opening at the nearest boundary', () => {
    const onChange = vi.fn();
    render(<StartCalendar value="2017-12-31" onChange={onChange} days={days} describedBy="help" invalid />);
    fireEvent.click(screen.getByRole('button', {name: '打开日历'}));
    expect(screen.getByText('2024 年 6 月')).toBeInTheDocument();
    expect(screen.getByRole('button', {name: '上个月'})).toHaveAttribute('aria-disabled', 'true');
    expect(onChange).not.toHaveBeenCalled();
    const next = screen.getByRole('button', {name: '下个月'});
    next.focus();
    fireEvent.click(next);
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(next).toHaveFocus();
    fireEvent.click(next);
    expect(screen.getByText('2024 年 7 月')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
    expect(screen.getByLabelText('起始日期')).toHaveFocus();
  });
  it('keeps focus on internal inert clicks and closes on outside pointer', () => {
    render(<StartCalendar value="" onChange={vi.fn()} days={days} describedBy="help" invalid={false} />);
    const toggle = screen.getByRole('button', {name:'打开日历'});
    toggle.focus();
    fireEvent.click(toggle);
    const panel = screen.getByRole('dialog');
    const weekend = screen.getByRole('button', {name:'2024-06-15'});
    expect(fireEvent.pointerDown(weekend)).toBe(false);
    expect(fireEvent.pointerDown(panel)).toBe(false);
    expect(toggle).toHaveFocus();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('places the panel beside the field when neither vertical side fits', () => {
    vi.stubGlobal('innerHeight', 600);
    vi.stubGlobal('innerWidth', 1024);
    let anchorTop = 280;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
      const top = this.tagName === 'LABEL' ? anchorTop - 22 : anchorTop;
      return {x:99, y:top, left:99, right:307, top, bottom:top + 36, width:208, height:36, toJSON() { return {}; }};
    });
    render(<StartCalendar value="" onChange={vi.fn()} days={days} describedBy="help" invalid={false} />);
    fireEvent.click(screen.getByRole('button', {name:'打开日历'}));
    expect(screen.getByRole('dialog')).toHaveStyle({left:'218px', top:'-12px'});
    anchorTop = 120;
    fireEvent.scroll(window);
    expect(screen.getByRole('dialog')).toHaveStyle({left:'218px', top:'0px'});
    anchorTop = 417;
    fireEvent.scroll(window);
    expect(screen.getByRole('dialog')).toHaveStyle({left:'218px', top:'-149px'});
    expect(screen.getByLabelText('起始日期').parentElement).toHaveClass('is-open');
  });
  it('chooses a stable side at 720px even when opened after scrolling', () => {
    vi.stubGlobal('innerHeight', 720);
    vi.stubGlobal('innerWidth', 1280);
    let anchorTop = 311;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
      const top = this.tagName === 'LABEL' ? anchorTop - 22 : anchorTop;
      return {x:99, y:top, left:99, right:307, top, bottom:top + 36, width:208, height:36, toJSON() { return {}; }};
    });
    const {container} = render(<main data-strategy-scroll><StartCalendar value="" onChange={vi.fn()} days={days} describedBy="help" invalid={false} /></main>);
    const scroll = container.querySelector('main')!;
    scroll.scrollTop = 100;
    fireEvent.click(screen.getByRole('button', {name:'打开日历'}));
    expect(screen.getByRole('dialog')).toHaveStyle({left:'218px'});
    scroll.scrollTop = 0; anchorTop = 411;
    fireEvent.scroll(scroll);
    expect(screen.getByRole('dialog')).toHaveStyle({left:'218px'});
  });
  it('uses the lower placement at the standard 900px viewport', () => {
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('innerWidth', 1440);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({x:99, y:280, left:99, right:307, top:280, bottom:316, width:208, height:36, toJSON() { return {}; }});
    render(<StartCalendar value="" onChange={vi.fn()} days={days} describedBy="help" invalid={false} />);
    fireEvent.click(screen.getByRole('button', {name:'打开日历'}));
    expect(screen.getByRole('dialog')).toHaveStyle({left:'0px', top:'46px'});
  });
  it('supports opening, month navigation, escape and returning focus', () => {
    render(<StartCalendar value="2024-06-14" onChange={vi.fn()} days={days} describedBy="help" invalid />);
    const input = screen.getByLabelText('起始日期');
    fireEvent.keyDown(input, {key:'ArrowDown', altKey:true});
    const panel = screen.getByRole('dialog');
    expect(within(panel).getByRole('button', {name:'2024-06-14'})).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel).getByRole('button', {name:'2024-06-14'})).toHaveAttribute('tabindex', '0');
    fireEvent.click(within(panel).getByRole('button', {name:'下个月'}));
    expect(screen.getByText('2024 年 7 月')).toBeInTheDocument();
    fireEvent.keyDown(panel, {key:'Escape'});
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });
});
