import {openSqliteDatabase} from '../../../../db/sqlite';
import {homeHttp} from '../../../lib/home/http';
import { apiErrorResponse, assertSameOriginMutation, drainMutationBody } from '../../../lib/http';
export const runtime='nodejs';
async function handle(request:Request,context:{params:Promise<{operation:string}>}){
 const {operation}=await context.params;
 return homeHttp(openSqliteDatabase(),operation,request);
}
export const GET=handle;
export async function POST(request: Request, context: { params: Promise<{ operation: string }> }) {
 try {
   assertSameOriginMutation(request);
   await drainMutationBody(request);
 } catch (error) {
   return apiErrorResponse(error);
 }
 return handle(request, context);
}
