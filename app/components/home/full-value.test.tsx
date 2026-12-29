import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { numericReadout, useFullValueReadout } from './full-value';

function Readout({ value = '123456789012.3456789', context = 'first' }) {
  const { bind, tooltip } = useFullValueReadout(context);
  return <><button {...bind(value)}>金额</button>{tooltip}</>;
}
const rect = (x: number, y: number, width: number, height: number) => new DOMRect(x, y, width, height);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('full decimal readout', () => {
  it('shortens typed price and amount readouts while preserving notes', () => {
    expect(numericReadout('9.340871944667950812', 'price', '成本价：', ' CNY').display).toBe('成本价：9.3409 CNY');
    expect(numericReadout('1234567.89123', 'amount', '持仓市值：', '；拆股按 1 拆 8').display).toBe('持仓市值：1,234,567.89；拆股按 1 拆 8');
    expect(numericReadout('0.000000123', 'quantity').display).toBe('<0.000001');
    expect(numericReadout('-0.000000123', 'amount').display).toBe('>−0.01');
    expect(numericReadout('12345', 'amount').exact).toBeUndefined();
  });

  it('reveals the original value only after explicit Enter', () => {
    function Typed() {
      const { bind, tooltip } = useFullValueReadout('typed');
      return <><button {...bind(numericReadout('9.340871944667950812', 'price', '成本价：', ' CNY'), 'typed-cost')}>成本价</button>{tooltip}</>;
    }
    render(<Typed />);
    const trigger = screen.getByRole('button');
    fireEvent.focus(trigger);
    expect(screen.getByRole('tooltip')).toHaveTextContent('成本价：9.3409 CNY');
    expect(screen.getByRole('tooltip')).toHaveTextContent('点击或按 Enter 查看原值');
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getByRole('tooltip')).toHaveTextContent('成本价：9.340871944667950812 CNY');
  });

  it('keeps an explicitly opened narrow detail value in card flow', () => {
    vi.stubGlobal('innerWidth', 390); vi.stubGlobal('innerHeight', 844);
    function Detail() {
      const { bind, tooltip } = useFullValueReadout('narrow-detail');
      return <section className="hp-holding-detail"><div className="hp-detail-cards">
        <article><button {...bind(numericReadout('9.340871944667950812', 'price'), 'cost')}>9.34</button>{tooltip}</article>
        <article>持仓市值(CNY)</article>
      </div></section>;
    }
    render(<Detail />);
    const trigger = screen.getByRole('button');
    fireEvent.focus(trigger); fireEvent.click(trigger);
    expect(screen.getByRole('tooltip')).toHaveClass('hp-full-readout--inline');
    expect(screen.getByRole('tooltip').parentElement).toBe(trigger.closest('article'));
  });

  it('follows its source cell on document and nested horizontal scroll', () => {
    let source = rect(220, 120, 80, 40);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'tooltip' ? rect(0, 0, 180, 42) : source;
    });
    render(<Readout />);
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '220px', top: '166px' });
    source = rect(160, 220, 80, 40);
    fireEvent.scroll(document);
    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '160px', top: '266px' });
    source = rect(-200, 220, 80, 40);
    fireEvent.scroll(screen.getByRole('button'));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('measures long content when avoiding the lower and right viewport edges', () => {
    vi.stubGlobal('innerWidth', 390); vi.stubGlobal('innerHeight', 844);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'tooltip' ? rect(0, 0, 320, 126) : rect(300, 760, 70, 40);
    });
    render(<Readout />);
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '58px', top: '628px' });
  });

  it('moves a long desktop readout above the holdings table heading when below would cover it', () => {
    vi.stubGlobal('innerWidth', 1080); vi.stubGlobal('innerHeight', 800);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'tooltip') return rect(0, 0, 360, 126);
      if (this.tagName === 'THEAD') return rect(0, 198, 1000, 40);
      return rect(196, 145, 90, 20);
    });
    render(<section className="hp-holdings">
      <header className="hp-holdings-title"><p><Readout /></p></header>
      <table><thead><tr><th /></tr></thead></table>
    </section>);
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toHaveStyle({ top: '13px' });
  });

  it('closes when its source scrolls behind an ancestor clipping edge', () => {
    let source = rect(120, 120, 40, 40);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.clip) return rect(100, 100, 200, 200);
      return this.getAttribute('role') === 'tooltip' ? rect(0, 0, 180, 42) : source;
    });
    render(<div data-clip="true" style={{ overflowX: 'auto' }}><Readout /></div>);
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    source = rect(50, 120, 40, 40); // Still in the window, fully outside the table.
    fireEvent.scroll(screen.getByRole('button').parentElement!);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('restores the focused value after hover and dismisses that hover before its dialog', () => {
    const outerKey = vi.fn();
    function Pair() {
      const { bind, tooltip } = useFullValueReadout('same');
      return <div onKeyDown={outerKey}><button {...bind('first')}>A</button><button {...bind('second')}>B</button>{tooltip}</div>;
    }
    render(<Pair />);
    const focused = screen.getByRole('button', { name: 'A' }), hovered = screen.getByRole('button', { name: 'B' });
    act(() => focused.focus());
    fireEvent.mouseEnter(hovered);
    expect(screen.getByRole('tooltip')).toHaveTextContent('second');
    fireEvent.mouseLeave(hovered);
    expect(screen.getByRole('tooltip')).toHaveTextContent('first');
    fireEvent.mouseEnter(hovered);
    fireEvent.keyDown(focused, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(outerKey).not.toHaveBeenCalled();
    fireEvent.mouseLeave(hovered);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.keyDown(focused, { key: 'Escape' });
    expect(outerKey).toHaveBeenCalledTimes(1);
  });

  it('invalidates the old readout when its data snapshot changes', () => {
    const page = render(<Readout />);
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('123456789012.3456789');
    page.rerender(<Readout value="0" context="next" />);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('0');
  });

  it('associates its complete value with the trigger and closes without stealing focus', () => {
    render(<Readout />);
    const trigger = screen.getByRole('button');
    act(() => trigger.focus());
    expect(trigger).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseLeave(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.blur(trigger);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('keeps identical values associated with only the active trigger', () => {
    function Pair() {
      const { bind, tooltip } = useFullValueReadout('same-values');
      return <div><button {...bind('未知', 'market-value')}>市值</button><button {...bind('未知', 'unrealized')}>浮盈</button>{tooltip}</div>;
    }
    render(<Pair />);
    const market = screen.getByRole('button', { name: '市值' });
    const unrealized = screen.getByRole('button', { name: '浮盈' });

    fireEvent.focus(market);
    const tooltip = screen.getByRole('tooltip');
    expect(market).toHaveAttribute('aria-describedby', tooltip.id);
    expect(unrealized).not.toHaveAttribute('aria-describedby');

    fireEvent.focus(unrealized);
    const nextTooltip = screen.getByRole('tooltip');
    expect(unrealized).toHaveAttribute('aria-describedby', nextTooltip.id);
    expect(market).not.toHaveAttribute('aria-describedby');
  });
});
