import { openExistingSqliteDatabase } from '../../../../db/sqlite';
import { apiErrorResponse, assertSameOriginMutation, ApiBadRequestError, ApiConflictError, ApiPayloadTooLargeError, ApiServiceUnavailableError } from '../../../lib/http';
import { fingerprintBytes } from '../../../lib/import/file-fingerprint';
import { parseTradingViewSimulationCsv } from '../../../lib/import/tradingview-simulation';
import { ExecutionImportRepo, TradingViewFileChangedError } from '../../../lib/storage/sqlite/execution-import-repo';
import { InstrumentRepo } from '../../../lib/storage/sqlite/instrument-repo';
import type { ImportHistoryEntry } from '../../../lib/storage/import-history';

export const runtime = 'nodejs';

// The parser is deliberately bounded before multipart decoding so a rejected
// upload cannot allocate an unbounded request body in the server process.
export const MAX_IMPORT_BYTES = 16 * 1024 * 1024;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function invalid(message: string, diagnostics?: unknown): Response {
  return json({ error: { code: 'invalid-import', message }, ...(diagnostics ? { diagnostics } : {}) }, 400);
}

function isUpload(value: FormDataEntryValue | undefined): value is File {
  return Boolean(value) && typeof value === 'object' &&
    typeof (value as File).arrayBuffer === 'function' &&
    typeof (value as File).name === 'string' && Number.isFinite((value as File).size);
}

async function readBoundedBody(request: Request): Promise<Uint8Array> {
  if (!request.body) throw new ApiBadRequestError('上传内容为空。');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > MAX_IMPORT_BYTES) throw new ApiPayloadTooLargeError('导入文件超过 16 MB 限制。');
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

export async function POST(request: Request): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'multipart/form-data') return invalid('请上传 TradingView 模拟交易 CSV 文件。');
  const multipartContentType = request.headers.get('content-type')!;
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_IMPORT_BYTES) {
    return apiErrorResponse(new ApiPayloadTooLargeError('导入文件超过 16 MB 限制。'));
  }

  let form: FormData;
  try {
    const body = await readBoundedBody(request);
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': multipartContentType } }).formData();
  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) return apiErrorResponse(error);
    return invalid('上传内容无法读取，请重试。');
  }
  const values = form.getAll('file');
  if ([...form.keys()].length !== 1 || values.length !== 1 || !isUpload(values[0])) return invalid('请选择一个 CSV 文件。');
  const value = values[0];
  if (value.size < 1) return invalid('CSV 文件为空。');
  if (value.size > MAX_IMPORT_BYTES) return apiErrorResponse(new ApiPayloadTooLargeError('导入文件超过 16 MB 限制。'));
  const fileName = value.name.trim();
  if (!fileName) return invalid('CSV 文件名不能为空。');

  const bytes = new Uint8Array(await value.arrayBuffer());
  const fingerprint = fingerprintBytes(bytes);
  const parsed = parseTradingViewSimulationCsv(bytes, { fileName, sourceFileId: fingerprint });
  if (parsed.blocked || parsed.records.length === 0) {
    const details = parsed.diagnostics.slice(0, 8).map(item => `${item.row && !item.message.startsWith(`第 ${item.row} 行`) ? `第 ${item.row} 行：` : ''}${item.message}`).join('；');
    return invalid(`文件未通过严格校验，未写入任何交易。${details ? ` ${details}` : ''}`, parsed.diagnostics);
  }

  const batchId = `tradingview:${fingerprint}`;
  const executions = parsed.records.map(record => ({
    ...record,
    source: { ...record.source, batchId },
  }));
  const times = executions.map(record => record.executedAt).sort();
  const history: ImportHistoryEntry = {
    id: batchId,
    fileName,
    sourceLabel: 'TradingView 模拟盘',
    sourceKind: 'tradingview',
    tradeNature: 'simulation',
    simulationRunId: parsed.simulationRunId,
    importedAt: new Date().toISOString(),
    firstTradeAt: times[0],
    lastTradeAt: times[times.length - 1],
    tradeCount: executions.length,
    instrumentCount: new Set(executions.map(record => record.instrument.id)).size,
    excludedInstrumentCount: 0,
    excludedRecordCount: parsed.exclusions.reduce((total, item) => total + item.count, 0),
    duplicateTradeCount: 0,
    unresolvedInstrumentCount: 0,
  };

  let database: ReturnType<typeof openExistingSqliteDatabase> | undefined;
  try {
    database = openExistingSqliteDatabase(false);
    const repo = new ExecutionImportRepo(database, new InstrumentRepo(database));
    const merge = repo.mergeTradingViewImport({ executions, importHistory: [history] });
    return json({
      ok: true,
      fingerprint,
      batchId,
      simulationRunId: parsed.simulationRunId,
      inserted: merge.inserted,
      duplicate: merge.duplicate,
      conflict: merge.conflict,
      existingBatch: merge.inserted === 0 && merge.duplicate === executions.length,
      symbol: executions[0].instrument.symbol,
      tradeCount: executions.length,
    });
  } catch (error) {
    if (error instanceof TradingViewFileChangedError) {
      return apiErrorResponse(new ApiConflictError('同名文件的内容已变更，暂不支持替换。原练习已保留，未写入新成交。'));
    }
    if (error instanceof Error && /conflict/i.test(error.message)) {
      return apiErrorResponse(new ApiConflictError('该导入与已有交易存在冲突，未写入。'));
    }
    return apiErrorResponse(new ApiServiceUnavailableError('模拟交易导入暂时不可用，未写入。'));
  } finally {
    database?.close();
  }
}
