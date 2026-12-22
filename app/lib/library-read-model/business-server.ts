import { noStoreJson } from '../http';
import { dispatchLibraryRead, isLibraryReadOperation, parseLibraryReadRequest } from './business-request';
import { openBusinessReadPort } from './business-storage';
import { libraryReadErrorResponse } from './business-response';

export async function handleLibraryRead(request: Request, operation: string): Promise<Response> {
  if (!isLibraryReadOperation(operation)) return noStoreJson({ error: { code: 'not-found', message: '未找到', retryable: false } }, 404);
  try {
    const parsed = parseLibraryReadRequest(request, operation);
    const port = openBusinessReadPort();
    return noStoreJson(await dispatchLibraryRead(port, parsed));
  } catch (error) {
    return libraryReadErrorResponse(error);
  }
}
