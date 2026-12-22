'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import './practice-import.css';

export function PracticeImport({ onImported }: { onImported?: (symbol: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!message || pending || failed) return;
    const timer = setTimeout(() => setMessage(''), 5000);
    return () => clearTimeout(timer);
  }, [message, pending, failed]);

  const choose = () => input.current?.click();
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setPending(true);
    setMessage('正在校验并导入…');
    setFailed(false);
    try {
      const body = new FormData();
      body.append('file', file, file.name);
      const response = await fetch('/api/trading-library/import', { method: 'POST', body });
      const payload = await response.json().catch(() => null) as { error?: { message?: string }; diagnostics?: Array<{ row?: number; message?: string }>; existingBatch?: boolean; tradeCount?: number; symbol?: string } | null;
      if (!response.ok) {
        const rows = [...new Set((payload?.diagnostics ?? []).map(item => item.row).filter((row): row is number => Number.isInteger(row)))].sort((a, b) => a - b);
        const standaloneRows = rows.length > 8 ? rows : rows.filter(row => !payload?.error?.message?.includes(`第 ${row} 行`));
        const detail = standaloneRows.length ? `（错误行：${standaloneRows.join('、')}）` : '';
        throw new Error(`${payload?.error?.message || '导入失败，未写入任何交易。'}${detail}`);
      }
      setMessage(`${payload?.existingBatch ? '该文件已导入，没有新增成交。' : '已导入 ' + (payload?.tradeCount ?? 0) + ' 条模拟成交。'}${payload?.symbol ? ` 已按 ${payload.symbol} 展示。` : ''}`);
      onImported?.(payload?.symbol ?? '');
    } catch (error) {
      setFailed(true);
      setMessage(file.name + ' · ' + (error instanceof Error ? error.message : '未能确认导入结果，请刷新核对。'));
    } finally {
      setPending(false);
      requestAnimationFrame(() => trigger.current?.focus());
    }
  };

  return <span className="practice-import">
    <input ref={input} id="practice-import-file" type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} onChange={upload} aria-describedby="practice-import-feedback" />
    <button ref={trigger} id="simulation-import-button" type="button" onClick={choose} disabled={pending} aria-busy={pending}>
      {pending ? '导入中…' : '导入模拟 CSV'}
    </button>
    {message && <p id="practice-import-feedback" className={failed ? 'practice-import-feedback error' : 'practice-import-feedback'} role={failed ? 'alert' : 'status'} aria-live="polite">{message}{!pending && <button type="button" aria-label="关闭导入提示" onClick={() => {
      setMessage(''); trigger.current?.focus();
    }}>×</button>}</p>}
  </span>;
}
