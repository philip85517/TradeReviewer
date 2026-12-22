import { openSqliteDatabase } from "../../../../db/sqlite";
import {
  createFxService,
  type FxService,
} from "../../../lib/fx/fx-service";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import type { DatabaseSync } from "node:sqlite";
import { apiErrorResponse, assertSameOriginMutation, noStoreJson } from "../../../lib/http";
import { validateFxMutation } from "../../fx/http";

export const runtime = "nodejs";

function storageError(): Response {
  return noStoreJson({ error: { code: "storage-unavailable", message: "汇率状态暂时不可用" } }, 503);
}

async function refreshFx(service: FxService): Promise<Response> {
  try {
    return noStoreJson(await service.refresh());
  } catch {
    return storageError();
  }
}

export function createFxHandlers(service: FxService) {
  return {
    async GET(request: Request) {
      void request;
      try {
        return noStoreJson(await service.ensureDaily());
      } catch {
        return storageError();
      }
    },
    async POST(request: Request) {
      try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
      return refreshFx(service);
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
    await validateFxMutation(request);
  } catch (error) {
    return apiErrorResponse(error);
  }
  try {
    const database = openSqliteDatabase();
    return await refreshFx(getDefaultService(database));
  } catch {
    return storageError();
  }
}
