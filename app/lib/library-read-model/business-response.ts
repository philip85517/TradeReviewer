import { noStoreJson } from '../http';
import { LibraryReadError, type LibraryReadErrorCode } from '../simulation-library/contracts';
import { BusinessProjectionUnavailable } from './business-projection-read-port';

const errorResponses: Record<LibraryReadErrorCode, { status: 400 | 403 | 404 | 409 | 503; message: string }> = {
  contract: { status: 400, message: '请求或数据无效' },
  'not-found': { status: 404, message: '未找到' },
  'version-expired': { status: 409, message: '快照已过期' },
  forbidden: { status: 403, message: '无权访问' },
  network: { status: 503, message: '服务不可用' },
};

export function libraryReadErrorResponse(error: unknown): Response {
  if (error instanceof BusinessProjectionUnavailable) {
    const messages = {
      initializing: '交易库正在准备结果，请稍后重试',
      updating: '交易库数据更新中，请稍后重试',
      failed: '交易库结果更新失败，请稍后重试',
    } as const;
    return noStoreJson({ error: { code: 'network', message: messages[error.reason], retryable: true, availability: error.reason } }, 503);
  }
  if (error instanceof LibraryReadError) {
    const response = errorResponses[error.code];
    return noStoreJson({ error: { code: error.code, message: response.message, retryable: error.retryable } }, response.status);
  }
  return noStoreJson({ error: { code: 'network', message: '服务不可用', retryable: true } }, 503);
}
