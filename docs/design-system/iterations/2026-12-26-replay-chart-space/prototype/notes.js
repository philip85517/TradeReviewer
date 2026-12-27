const memoMemory = new Map();

const esc = (value = '') => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;');

const icon = (name) => {
  const paths = {
    close: '<path d="M5 5l10 10M15 5L5 15"/>',
    edit: '<path d="M4 12.5V16h3.5L15 8.5 11.5 5 4 12.5Z"/><path d="m10.5 6 3.5 3.5"/>',
    chevron: '<path d="m5 7 5 5 5-5"/>',
    check: '<path d="m4.5 9 3.2 3.2L15.5 4.5"/>',
  };
  return `<svg aria-hidden="true" viewBox="0 0 20 20" focusable="false">${paths[name] || ''}</svg>`;
};

const fillKey = (fill, index) => `${fill.date || 'unknown'}-${fill.time || index}-${fill.side || 'fill'}-${fill.price ?? ''}-${fill.quantity ?? ''}`;

const visibleFills = (state) => (Array.isArray(state?.fills) ? state.fills : [])
  .filter((fill) => fill && (!state?.date || !fill.date || fill.date <= state.date));

const formatFill = (fill) => {
  if (!fill) return '尚未揭示成交';
  const side = fill.side === 'sell' ? '卖出' : '买入';
  return side + '  ' + fill.quantity + ' 股  ·  $' + fill.price.toFixed(2);
};

function memo(key) {
  const [phase, date] = key.split(':');
  const prior = [...memoMemory.keys()].filter(k => k.startsWith(phase + ':') && k.split(':')[1] <= date).sort().at(-1);
  return memoMemory.get(prior) || '';
}

const memoField = (key, label, placeholder, extra = '') => `
  <label class="notes-field ${extra}" data-memo-key="${esc(key)}">
    <span>${esc(label)}</span>
    <textarea data-memo="${esc(key)}" rows="3" placeholder="${esc(placeholder)}">${esc(memo(key))}</textarea>
  </label>`;

export function renderNotes(root, state = {}, close = () => {}) {
  if (!root) return;
  const variant = ['A', 'B', 'C'].includes(state.variant) ? state.variant : 'A';
  const fills = visibleFills(state);
  const current = fills.at(-1);
  const latestBuy = [...fills].reverse().find((fill) => fill.side === 'buy');
  const hasSell = fills.some((fill) => fill.side === 'sell');
  const dateKey = state.date || 'session';
  const buyKey = `buy-before:${dateKey}`;
  const holdingKey = `holding:${dateKey}:${latestBuy ? fillKey(latestBuy, 0) : 'none'}`;
  const closingKey = `closing:${dateKey}:${current ? fillKey(current, fills.length - 1) : 'none'}`;

  const wasOpen = root.querySelector('details')?.open;
  const scroll = root.querySelector('.notes-body')?.scrollTop || 0;
  root.dataset.variant = variant;
  root.setAttribute('aria-label', '复盘记录');
  root.innerHTML = `
    <header class="notes-header">
      <div>
        <p class="notes-kicker">FB　/　日线</p>
        <h2>复盘记录</h2>
      </div>
      <button type="button" class="notes-icon-button" data-close aria-label="关闭复盘记录" title="关闭">${icon('close')}</button>
    </header>
    <div class="notes-rule"></div>
    <section class="notes-current" aria-label="当前已知成交">
      <div class="notes-section-label"><span class="notes-dot ${current?.side === 'sell' ? 'sell' : current?.side === 'buy' ? 'buy' : ''}"></span>${current ? '最近成交' : '当前进度'}</div>
      <p class="notes-fill-status">${esc(formatFill(current))}</p>
      <p class="notes-hint">${current ? esc(current.date+'　'+current.time+' 美东') : '截至 '+esc(state.date)+' 收盘'}</p>
    </section>
    <div class="notes-body">
      <section class="notes-section">
        <div class="notes-section-heading"><span>买入前判断</span><span class="notes-tag">复盘补记</span></div>
        ${memoField(buyKey, '入场依据与计划', '当时看到了什么？什么情况会放弃买入？')}
      </section>
      ${latestBuy ? `<details class="notes-section notes-collapsible">
        <summary><span><span class="notes-section-heading">持仓记录</span><small>补充持仓期间的观察</small></span>${icon('chevron')}</summary>
        ${memoField(holdingKey, '持仓观察', '价格如何发展？你的判断有变化吗…')}
      </details>` : ''}
      ${hasSell ? `<section class="notes-section notes-closing">
        <div class="notes-section-heading"><span>结束复盘</span><span class="notes-tag notes-tag-sell">卖出后</span></div>
        ${memoField(closingKey, '回看这一笔', '这次执行值得保留或调整的地方…')}
      </section>` : ''}
    </div>
    <footer class="notes-footer"><span>${icon('edit')} 刷新页面后清空</span><span class="notes-saved" aria-live="polite">${memo(buyKey) || memo(holdingKey) || memo(closingKey) ? '本页已记录' : '临时草稿'}</span></footer>`;

  if (wasOpen && root.querySelector('details')) root.querySelector('details').open = true;
  root.querySelector('.notes-body').scrollTop = scroll;
  root.querySelector('[data-close]')?.addEventListener('click', () => close());
  root.querySelectorAll('[data-memo]').forEach((field) => {
    field.addEventListener('input', () => {
      memoMemory.set(field.dataset.memo, field.value);
      const saved = root.querySelector('.notes-saved');
      if (saved) saved.textContent = '本页已记录';
    });
  });
}
