'use client';

import { useState } from 'react';
import type { PracticeDetail } from '../../lib/simulation-library/contracts';

export function PracticeDateEditor({ detail, onSaved }: { detail: PracticeDetail; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(detail.practice.practiceDate);
  const cancel = () => {
    if (saving) return;
    setEditing(false); setError('');
    requestAnimationFrame(() => document.getElementById('edit-practice-date')?.focus());
  };
  if (!editing) return <button id="edit-practice-date" type="button" onClick={() => { setDraft(detail.practice.practiceDate); setError(''); setEditing(true); }}>更正练习日期</button>;
  return <form className="practice-detail__actions" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
  }} onSubmit={async event => {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError('');
    try {
      const response = await fetch('/api/trading-library/date', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ practiceId: detail.practice.key.practiceId, snapshotVersion: detail.snapshotVersion, targetDate: draft }),
      });
      if (response.ok) { onSaved(); return; }
      setError(response.status === 409 ? '数据已变化，请保留输入并重新打开练习。'
        : response.status === 400 ? '请输入有效的练习日期。' : '保存失败，请稍后重试。');
    } catch { setError('未能确认保存结果，请重新打开练习核对。'); }
    finally { setSaving(false); }
  }}>
    <label>练习日期 <input autoFocus type="date" value={draft} disabled={saving} required onChange={event => setDraft(event.target.value)} /></label>
    <button type="submit" disabled={saving}>{saving ? '正在保存…' : '保存日期'}</button>
    <button type="button" disabled={saving} onClick={cancel}>取消</button>
    {error && <span role="alert">{error}</span>}
  </form>;
}
