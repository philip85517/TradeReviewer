import { afterEach, expect, it, vi } from 'vitest';
import { createHttpLibraryReadPort } from './http-read-port';
import { createMockReadPort } from '../simulation-library/mock-read-port';
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
const unavailable = (availability: string) => json({error:{code:'network',message:availability,retryable:true,availability}},503);
const input = {mode:'simulation' as const,from:'',to:''};
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it('recovers with same signal budget and preserves pinned snapshot', async () => {
  vi.useFakeTimers(); const signal = new AbortController().signal;
  const mock = createMockReadPort('reference'); const options = await mock.readOptions(input,{signal});
  const query = {...options.defaultScope,sort:'date-asc' as const,pageIndex:1,pageSize:6 as const};
  const page = await mock.readPracticePage(query,{signal});
  const fetcher = vi.fn().mockResolvedValueOnce(unavailable('initializing')).mockResolvedValueOnce(json(options)).mockResolvedValueOnce(unavailable('updating')).mockResolvedValueOnce(json(page));
  vi.stubGlobal('fetch',fetcher); const port=createHttpLibraryReadPort('/x');
  const first=port.readOptions(input,{signal}); await vi.advanceTimersByTimeAsync(250); await expect(first).resolves.toEqual(options);
  const second=port.readPracticePage(query,{signal,snapshotVersion:options.snapshotVersion}); await vi.advanceTimersByTimeAsync(250); await expect(second).resolves.toEqual(page);
  expect(fetcher).toHaveBeenCalledTimes(4); expect(new URL(fetcher.mock.calls[3][0],'http://x').searchParams.get('snapshotVersion')).toBe(options.snapshotVersion);
});
it('shares deadline and stops with last availability', async () => {
  vi.useFakeTimers();const signal=new AbortController().signal;const options=await createMockReadPort('reference').readOptions(input,{signal});
  const fetcher=vi.fn().mockResolvedValueOnce(unavailable('initializing')).mockResolvedValueOnce(json(options)).mockImplementation(()=>Promise.resolve(unavailable('updating')));vi.stubGlobal('fetch',fetcher);
  const port=createHttpLibraryReadPort();const a=port.readOptions(input,{signal});await vi.advanceTimersByTimeAsync(250);await a;
  const b=port.readOptions(input,{signal});const outcome=expect(b).rejects.toMatchObject({availability:'updating'});await vi.advanceTimersByTimeAsync(1750);await outcome;expect(fetcher.mock.calls.length).toBeLessThanOrEqual(10);
});
it.each(['failed','network','contract','version-expired'])('does not retry %s', async kind => {
  const body=kind==='failed'?unavailable('failed'):json({error:{code:kind,message:kind,retryable:kind==='network'}},kind==='version-expired'?409:503);
  const fetcher=vi.fn().mockResolvedValue(body);vi.stubGlobal('fetch',fetcher);await expect(createHttpLibraryReadPort().readOptions(input,{signal:new AbortController().signal})).rejects.toMatchObject({code:kind==='failed'?'network':kind});expect(fetcher).toHaveBeenCalledTimes(1);
});
it('abort during waiting prevents future fetches', async () => {
  vi.useFakeTimers();const c=new AbortController();const fetcher=vi.fn().mockResolvedValue(unavailable('updating'));vi.stubGlobal('fetch',fetcher);
  const promise=createHttpLibraryReadPort().readOptions(input,{signal:c.signal});const result=expect(promise).rejects.toMatchObject({name:'AbortError'});await vi.advanceTimersByTimeAsync(1);c.abort();await result;await vi.advanceTimersByTimeAsync(2500);expect(fetcher).toHaveBeenCalledTimes(1);
});
it('deadline aborts a hung retry and returns availability', async () => {
  vi.useFakeTimers();let child:AbortSignal|undefined;const fetcher=vi.fn().mockResolvedValueOnce(unavailable('updating')).mockImplementation((_url,init)=>{child=init.signal;return new Promise(()=>{});});vi.stubGlobal('fetch',fetcher);
  const promise=createHttpLibraryReadPort().readOptions(input,{signal:new AbortController().signal});const result=expect(promise).rejects.toMatchObject({availability:'updating'});await vi.advanceTimersByTimeAsync(2000);await result;expect(child?.aborted).toBe(true);expect(fetcher).toHaveBeenCalledTimes(2);
});
it('rejects malformed availability combinations', async () => {
 for(const error of [{code:'contract',message:'bad',retryable:false,availability:'updating'}, {code:'network',message:'bad',retryable:true,availability:'invalid'}, {code:'network',message:'bad',retryable:true,availability:null}]) {
  const fetcher=vi.fn().mockResolvedValue(json({error},400));vi.stubGlobal('fetch',fetcher);await expect(createHttpLibraryReadPort().readOptions(input,{signal:new AbortController().signal})).rejects.toMatchObject({code:'contract'});expect(fetcher).toHaveBeenCalledTimes(1);
 }
});
it('caller cancellation aborts an active retry', async () => {
 vi.useFakeTimers();const c=new AbortController();let child:AbortSignal|undefined;const fetcher=vi.fn().mockResolvedValueOnce(unavailable('updating')).mockImplementation((_url,init)=>{child=init.signal;return new Promise(()=>{});});vi.stubGlobal('fetch',fetcher);
 const promise=createHttpLibraryReadPort().readOptions(input,{signal:c.signal});const outcome=expect(promise).rejects.toMatchObject({name:'AbortError'});await vi.advanceTimersByTimeAsync(250);c.abort();await outcome;expect(child?.aborted).toBe(true);await vi.advanceTimersByTimeAsync(2000);expect(fetcher).toHaveBeenCalledTimes(2);
});
it('does not share an expired budget across port instances', async () => {
 vi.useFakeTimers();const signal=new AbortController().signal;const fetcher=vi.fn().mockImplementation(()=>Promise.resolve(unavailable('updating')));vi.stubGlobal('fetch',fetcher);
 const a=createHttpLibraryReadPort('/a').readOptions(input,{signal});const aResult=expect(a).rejects.toMatchObject({availability:'updating'});await vi.advanceTimersByTimeAsync(2000);await aResult;
 fetcher.mockResolvedValue(json(await createMockReadPort('reference').readOptions(input,{signal})));await expect(createHttpLibraryReadPort('/b').readOptions(input,{signal})).resolves.toHaveProperty('snapshotVersion');
});
