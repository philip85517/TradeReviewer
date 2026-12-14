import { validateRevealedLedger, type ProgressiveLedgerSource, type RevealRequest } from './revealed-ledger';
export function createHttpLedgerSource(endpoint:string, options?:{fetch?:typeof globalThis.fetch}):ProgressiveLedgerSource {
 let url:URL; try {url=new URL(endpoint);} catch {throw new Error('服务地址无效');}
 if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||Number(url.port)===0||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(endpoint)) throw new Error('服务地址无效');
 const fetcher=options?.fetch??globalThis.fetch;
 async function send(experiment:Parameters<ProgressiveLedgerSource['read']>[0], request?:RevealRequest, signal?:AbortSignal) {
  if(request && (!request || typeof request!=='object'||Object.keys(request).sort().join(',')!=='action,expectedRevealRevision,operationId'||!Number.isSafeInteger(request.expectedRevealRevision)||request.expectedRevealRevision<0||typeof request.operationId!=='string'||!request.operationId||request.operationId.length>256||!['advance','reveal'].includes(request.action))) throw new Error('请求无效');
  let response:Response;
  try {response=await fetcher(`${url.origin}/experiments/${encodeURIComponent(experiment.id)}/${request?'reveal-next':'revealed-ledger'}`,request?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal}:undefined);} catch(e) {if(e && typeof e==='object' && 'name' in e && e.name==='AbortError') throw e; throw new Error('服务结果暂时无法确认，请重试',{cause:e});}
  if(!response.ok) throw new Error(response.status===409?'版本冲突，请重新读取':response.status===503?'服务暂时不可用，请重试':'服务结果暂时无法确认，请重试');
  try {const result=validateRevealedLedger(await response.json(),experiment); if(request) {const receipt=result.reveals[request.expectedRevealRevision]; if(result.revealRevision!==request.expectedRevealRevision+1 || !receipt || receipt.operationId!==request.operationId || receipt.action!==request.action) throw new Error();} return result;} catch(e) {if(e && typeof e==='object' && 'name' in e && e.name==='AbortError') throw e; throw new Error('服务数据无效，请重试',{cause:e});}
 }
 return {read:experiment=>send(experiment),revealNext:(experiment,request,signal)=>{if(!request) return Promise.reject(new Error('请求无效')); return send(experiment,request,signal);}};
}
