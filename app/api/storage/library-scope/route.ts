import { openSqliteDatabase } from '../../../../db/sqlite';
import { noStoreJson } from '../../../lib/http';
import { getSqliteStore, InvalidLibraryScopeError } from '../../../lib/storage/sqlite-store';
import { isMonthlyEvidenceScope } from '../../../lib/import/monthly-statement';
export const runtime = 'nodejs';
export async function GET(request: Request) {
    const params = new URL(request.url).searchParams;
    const scope = {
        accountId: params.get('accountId') ?? '', instrumentId: params.get('instrumentId') ?? ''
    };
    if (params.getAll('accountId').length !== 1 || params.getAll('instrumentId').length !== 1 || !isMonthlyEvidenceScope(scope) || scope.accountId === 'all' || scope.accountId.length > 500 || scope.instrumentId.length > 200 || scope.accountId.trim() !== scope.accountId)
        return noStoreJson({
            error: {
                code: 'invalid-library-scope', message: 'A single account and security are required'
            }
        }, 400);
    try {
        return noStoreJson(getSqliteStore(openSqliteDatabase()).getLibraryScope(scope));
    }
    catch (error) {
        if (error instanceof InvalidLibraryScopeError)
            return noStoreJson({
                error: {
                    code: 'invalid-library-scope', message: 'Library scope was not found'
                }
            }, 400);
        return noStoreJson({
            error: {
                code: 'database-unavailable', message: 'Storage database is unavailable'
            }
        }, 503);
    }
}
