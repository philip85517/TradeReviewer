'use client';

import { useState } from 'react';
import type { PracticeDetail } from '../../lib/simulation-library/contracts';

export function PracticeCapitalEditor({ detail, onSaved }: { detail: PracticeDetail; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [scope, setScope] = useState('custom');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  if (detail.capital.value.state !== 'known') return null;
  const { currency, amount } = detail.capital.value.value;
  const cancel = () => {
    if (saving) return;
    setEditing(false); setScope('custom'); setError('');
    requestAnimationFrame(() => document.getElementById('edit-practice-capital')?.focus());
  };
  if (!editing) return <button id="edit-practice-capital" type="button" onClick={() => setEditing(true)}>设置练习本金</button>;

  return <form className="practice-detail__actions" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
  }} onSubmit={async event => {
    event.preventDefault();
    if (saving) return;
    const draft = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/trading-library/capital', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          practiceId: detail.practice.key.practiceId, snapshotVersion: detail.snapshotVersion,
          scope, currency, ...(scope === 'inherit' ? {} : { amount: draft.get('amount') }),
        }),
      });
      if (response.ok) { onSaved(); return; }
      setError(response.status === 409 ? '数据已变化，请记下输入并重新打开练习。'
        : response.status === 400 ? '请输入大于零的本金。' : '保存失败，请稍后重试。');
    } catch { setError('未能确认保存结果，请重新打开练习核对。'); }
    finally { setSaving(false); }
  }}>
    <select autoFocus aria-label="本金适用范围" value={scope} disabled={saving} onChange={e => setScope(e.target.value)}>
      <option value="custom">仅本次练习</option>
      <option value="default">修改 {currency} 默认本金</option>
      {detail.capital.origin === 'custom' && <option value="inherit">本次恢复默认</option>}
    </select>
    {scope !== 'inherit' && <label>本金（{currency}） <input key={scope} name="amount" inputMode="decimal"
      defaultValue={scope === 'default' && detail.capital.origin === 'custom' ? '' : amount}
      disabled={saving} required maxLength={64} /></label>}
    {scope === 'default' && <span>将重算所有使用该币种默认本金的练习，单独设置的练习保持不变。</span>}
    <button type="submit" disabled={saving}>{saving ? '正在保存…' : '保存本金'}</button>
    <button type="button" disabled={saving} onClick={cancel}>取消</button>
    {error && <span role="alert">{error}</span>}
  </form>;
}
