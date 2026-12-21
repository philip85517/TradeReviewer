import { openSqliteDatabase } from "../../../../db/sqlite";
import {
  createFxService,
  type FxService,
} from "../../../lib/fx/fx-service";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import type { DatabaseSync } from "node:sqlite";
import { assertSameOriginMutation, apiErrorResponse, drainMutationBody } from "../../../lib/http";

export const runtime = "nodejs";

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function storageError(): Response {
  return json({ error: { code: "storage-unavailable", message: "汇率状态暂时不可用" } }, 503);
}

export function createFxHandlers(service: FxService) {
  return {
    async GET(request: Request) {
      void request;
      try {
        return json(await service.ensureDaily());
      } catch {
        return storageError();
      }
    },
    async POST(request: Request) {
      try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
      try {
        return json(await service.refresh());
      } catch {
        return storageError();
      }
    },
  };
}

const services = new WeakMap<DatabaseSync, FxService>();
function getDefaultService(database: DatabaseSync): FxService {
  const existing = services.get(database);
  if (existing) return existing;
  const service = createFxService({ store: getSqliteStore(database) });
  services.set(database, service);
  return service;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const database = openSqliteDatabase();
    return await createFxHandlers(getDefaultService(database)).GET(request);
  } catch {
    return storageError();
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOriginMutation(request);
    await drainMutationBody(request);
  } catch (error) {
    return apiErrorResponse(error);
  }
  try {
    const database = openSqliteDatabase();
    return await createFxHandlers(getDefaultService(database)).POST(request);
  } catch {
    return storageError();
  }
}
