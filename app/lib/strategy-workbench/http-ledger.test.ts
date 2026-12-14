import { expect, it } from 'vitest';
import { createHttpLedgerSource } from './http-ledger';
import { experiment, initial, next } from './progressive-ledger-test-fixtures';
it('uses the exact routes, request body and signal',async()=>{const calls: [string,RequestInit|undefined][]=[]; const fetch=async (url: string | URL | Request, init?:RequestInit)=>{calls.push([String(url),init]);return Response.json(init?.method ? next() : initial);}; const source=createHttpLedgerSource('http://127.0.0.1:3333',{fetch:fetch as typeof globalThis.fetch}); await source.read(experiment); const signal=new AbortController().signal; const request={expectedRevealRevision:0,operationId:'op',action:'advance' as const}; await source.revealNext(experiment,request,signal); expect(calls[0][0]).toBe('http://127.0.0.1:3333/experiments/dynamic%2Fid/revealed-ledger'); expect(calls[1][0]).toBe('http://127.0.0.1:3333/experiments/dynamic%2Fid/reveal-next'); expect(calls[1][1]?.body).toBe(JSON.stringify(request)); expect(calls[1][1]?.signal).toBe(signal);});
it('rejects invalid URL, requests and error responses without fallback',async()=>{for(const url of ['', 'http://localhost:3333','http://127.0.0.1:3333/path']) expect(()=>createHttpLedgerSource(url)).toThrow(); let count=0; const source=createHttpLedgerSource('http://127.0.0.1:3333',{fetch:async()=>{count++;return new Response('',{status:503});}}); await expect(source.revealNext(experiment,{expectedRevealRevision:-1,operationId:'x',action:'advance'})).rejects.toThrow(); expect(count).toBe(0); await expect(source.read(experiment)).rejects.toThrow();});
it('rejects an overlong operation ID before issuing a request',async()=>{let calls=0; const source=createHttpLedgerSource('http://127.0.0.1:3333',{fetch:async()=>{calls++; return Response.json(next());}}); await expect(source.revealNext(experiment,{expectedRevealRevision:0,operationId:'x'.repeat(257),action:'advance'})).rejects.toThrow('请求无效'); expect(calls).toBe(0);});
it('reports HTTP failures, malformed and mismatched receipts without retries',async()=>{
 const request={expectedRevealRevision:0,operationId:'op',action:'advance' as const};
 for(const [response,message] of [[new Response('',{status:409}),'版本冲突'],[new Response('',{status:503}),'服务暂时不可用'],[Response.json({}),'服务数据无效'],[Response.json({...next(),reveals:[{revision:1,day:'2024-06-17',action:'advance',operationId:'other'}]}),'服务数据无效']] as const) {
  let count=0; const source=createHttpLedgerSource('http://127.0.0.1:3333',{fetch:async()=>{count++; return response;}}); await expect(source.revealNext(experiment,request)).rejects.toThrow(message); expect(count).toBe(1);
 }
});
it('preserves abort and reports a lost response as uncertain without retries',async()=>{
 const lost=new Error('connection lost'); let count=0; const source=createHttpLedgerSource('http://127.0.0.1:3333',{fetch:async()=>{count++;throw lost;}}); await expect(source.revealNext(experiment,{expectedRevealRevision:0,operationId:'op',action:'advance'})).rejects.toMatchObject({message:'服务结果暂时无法确认，请重试',cause:lost}); expect(count).toBe(1);
 const abort=new DOMException('aborted','AbortError'); const stopped=createHttpLedgerSource('http://127.0.0.1:3333',{fetch:async()=>{throw abort;}}); await expect(stopped.revealNext(experiment,{expectedRevealRevision:0,operationId:'op',action:'advance'})).rejects.toBe(abort);
});
it('preserves AbortError raised while reading a successful response body',async()=>{
 const abort=new DOMException('body canceled','AbortError'); const response=new Response('{}'); response.json=async()=>{throw abort;};
 const source=createHttpLedgerSource('http://127.0.0.1:3333',{fetch:async()=>response});
 await expect(source.read(experiment)).rejects.toBe(abort);
});
