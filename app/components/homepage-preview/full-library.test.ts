import {describe,expect,it} from 'vitest';
import {fullLibraryEntry} from './full-library';

describe('fullLibraryEntry production parser boundaries',()=>{
 it('treats a direct no-query entry as the legal all-scope default',()=>{
  expect(fullLibraryEntry({})).toMatchObject({accounts:[],market:'all',from:null,to:null,returnTo:undefined,notice:''});
 });

 it('keeps a legal homepage handoff unchanged',()=>{
  expect(fullLibraryEntry({accounts:'["A"]',market:'US',rangeMode:'custom',from:'2026-08-01',to:'2026-08-31',instrument:'US:A',returnTo:'/home'})).toMatchObject({accounts:['A'],market:'US',from:'2026-08-01',to:'2026-08-31',instrumentId:'US:A',returnTo:'/home',notice:''});
 });

 it('recovers each explicit malformed scope parameter with a notice',()=>{
  expect(fullLibraryEntry({accounts:'oops'}).notice).toContain('账户参数无效');
  expect(fullLibraryEntry({accounts:''}).notice).toContain('账户参数无效');
  expect(fullLibraryEntry({accounts:'[]'}).notice).toContain('账户参数无效');
  expect(fullLibraryEntry({accounts:['A','B']}).notice).toContain('账户参数无效');
  expect(fullLibraryEntry({market:'bad'}).notice).toContain('市场参数无效');
  expect(fullLibraryEntry({rangeMode:'custom',from:'2026-02-30',to:'2026-01-01'}).notice).toContain('成交期间参数无效');
  expect(fullLibraryEntry({rangeMode:'custom',from:['2026-08-01','2026-08-01'],to:'2026-08-31'}).notice).toContain('成交期间参数无效');
 });
});
