import { handleLibraryRead } from '../../../lib/library-read-model/business-server';
export const dynamic = 'force-dynamic';
export async function GET(request: Request, context: { params: Promise<{ operation: string }> }): Promise<Response> {
  return handleLibraryRead(request, (await context.params).operation);
}
