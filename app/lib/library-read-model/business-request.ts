import type { StatisticsSelection } from '../library-statistics';
import { LibraryReadError, type PracticeQuery, type ReadContext } from '../simulation-library/contracts';
import type { BusinessPort } from './business-storage';

export const libraryReadOperations = ['options', 'practices', 'statistics', 'detail', 'pairs', 'replay'] as const;
export type LibraryReadOperation = (typeof libraryReadOperations)[number];

const allowedParameters: Record<LibraryReadOperation, readonly string[]> = {
  options: ['mode', 'from', 'to'],
  practices: ['from', 'to', 'market', 'accountId', 'search', 'sort', 'pageIndex', 'pageSize'],
  statistics: ['from', 'to', 'market', 'accountId', 'search', 'sort', 'pageIndex', 'pageSize', 'metric', 'bucket', 'page'],
  detail: ['practiceId', 'revisionId', 'practiceVersion'],
  replay: ['practiceId', 'revisionId', 'practiceVersion', 'pairId', 'action', 'step'],
  pairs: ['practiceId', 'revisionId', 'practiceVersion', 'pageIndex', 'pageSize'],
};

const contract = () => new LibraryReadError('contract', '请求参数无效', false);

export type ParsedLibraryReadRequest = {
  operation: LibraryReadOperation;
  params: URLSearchParams;
  context: ReadContext;
};

type PracticeSort = PracticeQuery['sort'];

export function isLibraryReadOperation(operation: string): operation is LibraryReadOperation {
  return (libraryReadOperations as readonly string[]).includes(operation);
}

/** Validate parameters shared by all operations before opening SQLite. */
export function parseLibraryReadRequest(request: Request, operation: LibraryReadOperation): ParsedLibraryReadRequest {
  const params = new URL(request.url).searchParams;
  for (const name of params.keys()) {
    if ((!allowedParameters[operation].includes(name) && name !== 'snapshotVersion') || params.getAll(name).length !== 1) {
      throw contract();
    }
  }
  const snapshot = params.get('snapshotVersion');
  if (snapshot === '') throw contract();
  return {
    operation,
    params,
    context: { signal: request.signal, ...(snapshot === null ? {} : { snapshotVersion: snapshot }) },
  };
}

function required(params: URLSearchParams, name: string, empty = false): string {
  const value = params.get(name);
  if (value === null || (!empty && !value)) throw contract();
  return value;
}

function integer(params: URLSearchParams, name: string): number {
  const value = required(params, name);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw contract();
  return Number(value);
}

function parsePracticeSortAndPageSize(params: URLSearchParams): PracticeSort {
  const sort = required(params, 'sort');
  const pageSize = integer(params, 'pageSize');
  if ((sort !== 'date-asc' && sort !== 'date-desc') || pageSize !== 6) throw contract();
  return sort;
}

function parsePracticeQuery(params: URLSearchParams, sort: PracticeSort): PracticeQuery {
  return {
    from: required(params, 'from', true),
    to: required(params, 'to', true),
    market: required(params, 'market', true),
    accountId: required(params, 'accountId', true),
    search: required(params, 'search', true),
    sort,
    pageIndex: integer(params, 'pageIndex'),
    pageSize: 6,
  };
}

export async function dispatchLibraryRead(port: BusinessPort, request: ParsedLibraryReadRequest): Promise<unknown> {
  const { operation, params, context } = request;

  if (operation === 'options') {
    const mode = required(params, 'mode');
    if (mode !== 'simulation') throw contract();
    return port.readOptions({ mode, from: required(params, 'from', true), to: required(params, 'to', true) }, context);
  }

  if (operation === 'practices') {
    const query = parsePracticeQuery(params, parsePracticeSortAndPageSize(params));
    return port.readPracticePage(query, context);
  }

  if (operation === 'statistics') {
    const sort = parsePracticeSortAndPageSize(params);
    if (!port.readStatistics) throw contract();
    const bucket = required(params, 'bucket', true);
    if (bucket !== 'null' && !/^[0-4]$/.test(bucket)) throw contract();
    const metric = required(params, 'metric');
    if (metric !== 'rate' && metric !== 'amount') throw contract();
    const query = parsePracticeQuery(params, sort);
    const selection: StatisticsSelection = { metric, bucket: bucket === 'null' ? null : Number(bucket), page: integer(params, 'page') };
    return port.readStatistics(query, selection, context);
  }

  const practiceId = required(params, 'practiceId');
  const revisionId = params.get('revisionId');
  const practiceVersion = params.get('practiceVersion');
  if ((revisionId === null) !== (practiceVersion === null) || revisionId === '' || practiceVersion === '') throw contract();

  if (operation === 'replay') {
    const action = required(params, 'action');
    if (action !== 'start' && action !== 'bar' && action !== 'trade' && action !== 'restore') throw contract();
    const step = required(params, 'step') === '0' ? 0 : integer(params, 'step');
    const snapshot = params.get('snapshotVersion');
    if (!snapshot || !revisionId || !practiceVersion || (action === 'start' && step !== 0)) throw contract();
    return port.readPairReplay(
      { practiceId, revisionId, practiceVersion, snapshotVersion: snapshot, pairId: required(params, 'pairId') },
      action,
      step,
      context,
    );
  }

  if (operation === 'detail') {
    return port.readPracticeDetail(
      { practiceId, ...(revisionId === null ? {} : { revisionId, practiceVersion: practiceVersion! }) },
      context,
    );
  }

  if (revisionId === null || integer(params, 'pageSize') !== 6) throw contract();
  return port.readPairPage(
    { practiceId, revisionId, practiceVersion: practiceVersion! },
    { pageIndex: integer(params, 'pageIndex'), pageSize: 6 },
    context,
  );
}
