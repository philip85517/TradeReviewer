'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { fingerprintBytes } from '../../lib/import/file-fingerprint';
import './practice-import.css';

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const marketLabel: Record<string, string> = { 'CN-SH': '沪市', 'CN-SZ': '深市' };

type ImportPreview = {
  file: File;
  fileName: string;
  market: string;
  symbol: string;
  instrumentName: string;
  tradeCount: number;
  warnings: string[];
};

function diagnosticText(diagnostics: Array<{ row?: number; message?: string }>) {
  return diagnostics.slice(0, 8).map(item => item.row && !item.message?.startsWith(`第 ${item.row} 行`)
    ? `第 ${item.row} 行：${item.message ?? '字段无法识别'}` : item.message ?? '文件内容无法识别').join('；');
}

export function PracticeImport({ onImported }: { onImported?: (symbol: string) => void }) {
  const root = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const previewDialog = useRef<HTMLElement>(null);
  const previewCancel = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [holding, setHolding] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);

  const cancelPreview = useCallback(() => {
    if (pending) return;
    restoreFocus.current = true;
    setPreview(null);
  }, [pending]);

  useEffect(() => {
    if (!message || pending || failed || holding) return;
    const timer = setTimeout(() => setMessage(''), 5000);
    return () => clearTimeout(timer);
  }, [message, pending, failed, holding]);

  useLayoutEffect(() => {
    if (!preview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (pending || !previewDialog.current?.contains(document.activeElement)) return;
        event.preventDefault();
        cancelPreview();
        return;
      }
      if (event.key !== 'Tab' || !previewDialog.current?.contains(document.activeElement)) return;
      const focusable = Array.from(previewDialog.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [cancelPreview, pending, preview]);

  useLayoutEffect(() => {
    if (!preview || pending || reading) return;
    previewCancel.current?.focus();
  }, [pending, preview, reading]);

  useLayoutEffect(() => {
    if (!restoreFocus.current || pending || reading || preview) return;
    restoreFocus.current = false;
    trigger.current?.focus();
  }, [pending, preview, reading]);

  const choose = () => {
    if (pending || reading) return;
    restoreFocus.current = true;
    input.current?.click();
  };

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Always clear the native input so cancelling and selecting the same file
    // later still produces a change event.
    event.currentTarget.value = '';
    if (!file || pending || reading) return;
    setPreview(null);
    setMessage('');
    setFailed(false);
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { parseTradingViewSimulationCsv } = await import('../../lib/import/tradingview-simulation');
      const parsed = parseTradingViewSimulationCsv(bytes, {
        fileName: file.name,
        sourceFileId: fingerprintBytes(bytes),
      });
      if (parsed.blocked || parsed.records.length === 0) {
        const details = diagnosticText(parsed.diagnostics);
        throw new Error(`文件未通过校验，未写入任何交易。${details ? ` ${details}` : ''}`);
      }
      const candidate = parsed.candidates[0];
      if (!candidate?.symbol || !candidate.market) {
        throw new Error('无法确认文件标的，未写入任何交易。');
      }
      setPreview({
        file,
        fileName: file.name,
        market: candidate.market,
        symbol: candidate.symbol,
        instrumentName: candidate.sourceName ?? '名称待行情源补充',
        tradeCount: parsed.records.length,
        warnings: parsed.diagnostics.map(item => item.message).filter((item): item is string => Boolean(item)),
      });
    } catch (error) {
      setFailed(true);
      const detail = error instanceof Error ? error.message : '文件内容无法读取。';
      setMessage(`${file.name} · ${detail}`);
    } finally {
      setReading(false);
    }
  };

  const upload = async () => {
    if (!preview || pending) return;
    const file = preview.file;
    restoreFocus.current = true;
    setPending(true);
    setMessage('');
    setFailed(false);
    try {
      const body = new FormData();
      body.append('file', file, file.name);
      const unknown = '未能确认是否写入，请刷新列表核对。';
      const response = await fetch('/api/trading-library/import', { method: 'POST', body }).catch(() => { throw new Error('网络连接中断。' + unknown); });
      const payload = await response.json().catch(() => null) as { ok?: boolean; inserted?: number; duplicate?: number; error?: { message?: string }; diagnostics?: Array<{ row?: number; message?: string }>; existingBatch?: boolean; tradeCount?: number; symbol?: string } | null;
      if (!response.ok) {
        if (!payload?.error?.message) throw new Error(unknown);
        const rows = [...new Set((payload.diagnostics ?? []).map(item => item.row).filter((row): row is number => Number.isInteger(row)))].sort((a, b) => a - b);
        const standaloneRows = rows.length > 8 ? rows : rows.filter(row => !payload?.error?.message?.includes(`第 ${row} 行`));
        const detail = standaloneRows.length ? `（错误行：${standaloneRows.join('、')}）` : '';
        throw new Error(`${payload.error.message}${detail}`);
      }
      if (payload?.ok !== true || !isCount(payload.inserted) || !isCount(payload.duplicate)
        || payload.inserted + payload.duplicate !== payload.tradeCount || !payload.tradeCount
        || payload.existingBatch !== (payload.inserted === 0)) throw new Error(unknown);
      setMessage(payload.existingBatch
        ? '该文件已导入，没有新增成交。'
        : `已写入 ${payload.inserted} 条模拟成交。`);
      setPreview(null);
      onImported?.(typeof payload.symbol === 'string' ? payload.symbol : '');
    } catch (error) {
      setPreview(null);
      setFailed(true);
      setMessage(file.name + ' · ' + (error instanceof Error ? error.message : '未能确认导入结果，请刷新核对。'));
    } finally {
      setPending(false);
    }
  };

  return <span ref={root} className="practice-import">
    <input ref={input} id="practice-import-file" type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} onChange={readFile} aria-describedby="practice-import-feedback" />
    <button ref={trigger} id="simulation-import-button" type="button" onClick={preview ? () => previewCancel.current?.focus() : choose}
      onKeyDown={e => {
        if ((e.key === 'Enter' || e.key === ' ') && (pending || reading || e.repeat)) e.preventDefault();
      }} aria-disabled={pending || reading} aria-busy={pending || reading}>
      {pending ? '导入中…' : reading ? '正在核验…' : preview ? '核对导入' : '导入模拟 CSV'}
    </button>
    {preview && <section ref={previewDialog} className="practice-import-preview" role="dialog" aria-modal="false" aria-labelledby="practice-import-preview-title">
      <div className="practice-import-preview-heading">
        <strong id="practice-import-preview-title">确认导入模拟盘 CSV</strong>
        <button type="button" className="practice-import-preview-close" aria-label="取消导入核对" onClick={cancelPreview} disabled={pending} aria-disabled={pending}>×</button>
      </div>
      <dl>
        <div><dt>文件</dt><dd title={preview.fileName}>{preview.fileName}</dd></div>
        <div><dt>导入目标</dt><dd>TradingView 模拟盘</dd></div>
        <div><dt>标的</dt><dd>{marketLabel[preview.market] ?? preview.market} · {preview.instrumentName === '名称待行情源补充' ? preview.symbol : `${preview.instrumentName}（${preview.symbol}）`}</dd></div>
        <div><dt>成交笔数</dt><dd>{preview.tradeCount} 条 <span className="practice-import-preview-count-note">（去重前）</span></dd></div>
      </dl>
      {preview.warnings.length > 0 && <p className="practice-import-preview-warning">文件提示：{preview.warnings.join('；')}</p>}
      <p className="practice-import-preview-note">{pending ? '正在写入模拟成交，请稍候。' : '确认前不会写入交易库；取消或更换文件均不会产生写入。'}</p>
      <div className="practice-import-preview-actions">
        <button type="button" onClick={choose} disabled={pending}>更换文件</button>
        <button ref={previewCancel} type="button" onClick={cancelPreview} disabled={pending} aria-disabled={pending}>取消</button>
        <button type="button" className="primary" onClick={() => void upload()} aria-disabled={pending} aria-busy={pending}>确认并导入</button>
      </div>
    </section>}
    {message && <p id="practice-import-feedback" className={failed ? 'practice-import-feedback error' : 'practice-import-feedback'} role={failed ? 'alert' : 'status'} aria-live="polite"><span>{message}</span>{!pending && <button type="button" aria-label="关闭导入提示"
      onFocus={() => setHolding(true)} onBlur={() => setHolding(false)} onClick={() => {
      setHolding(false); setMessage(''); trigger.current?.focus();
    }}>×</button>}</p>}
  </span>;
}
