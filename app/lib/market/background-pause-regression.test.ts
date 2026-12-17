import {describe,it,expect} from 'vitest';
import {createHomeMarketReadScheduler} from './home-market-read-scheduler';
const deferred = <T,>() => { let resolve!: (v:T)=>void; const promise = new Promise<T>(r=>resolve=r); return {promise,resolve}; };
describe('revision background pause',()=>{
 it('holds only queued background, permits interactive promotion, and resumes on the last lease',async()=>{
  const s=createHomeMarketReadScheduler({concurrency:2,interactiveReserve:1}); const gate=deferred<string>(); const started:string[]=[];
  const active=s.read('active',signal=>{started.push('active');expect(signal.aborted).toBe(false);return gate.promise});
  const release1=s.pauseBackground(),release2=s.pauseBackground();
  const queued=s.read('queued',async()=>{started.push('queued');return 'queued'});
  const interactive=s.read('interactive',async()=>{started.push('interactive');return 'interactive'},undefined,'interactive');
  await expect(interactive).resolves.toBe('interactive'); expect(started).toEqual(['active','interactive']);
  release1();release1();expect(started).toEqual(['active','interactive']);
  const promoted=s.read('queued',async()=>{throw Error('dedup failed')},undefined,'interactive');
  await expect(promoted).resolves.toBe('queued'); await expect(queued).resolves.toBe('queued');
  const delayed=s.read('delayed',async()=>{started.push('delayed');return 'delayed'}); expect(started).not.toContain('delayed');
  release2(); gate.resolve('active'); await expect(active).resolves.toBe('active'); await expect(delayed).resolves.toBe('delayed');s.dispose();
 });
 it('honors queued cancellation and disposal with a held lease',async()=>{
  const s=createHomeMarketReadScheduler();const release=s.pauseBackground();const abort=new AbortController();let starts=0;
  const cancelled=s.read('cancelled',async()=>{starts++;return 1},abort.signal);abort.abort();await expect(cancelled).rejects.toMatchObject({name:'AbortError'});
  const pending=s.read('pending',async()=>{starts++;return 2});s.dispose();await expect(pending).rejects.toMatchObject({name:'AbortError'});release();release();expect(starts).toBe(0);
 });
});
