import {expect,it} from 'vitest';
import {frozenRuleEvidence} from './observe-evidence';
it('exposes only the matching frozen observation at its cutoff',()=>{
 const config={strategy:{id:'strategy-ema',version:'1.4',packages:[{id:'screen-quality',version:'2.0',parameters:'市值 > ¥200亿；日成交额 > ¥2000万'},{id:'entry-ema',version:'1.3',parameters:'EMA20 ±2%'}]}} as never;
 expect(frozenRuleEvidence('mock-1',config,'2024-06-18')).toBeNull();expect(frozenRuleEvidence('mock-1',config,'2024-06-19')).toContain('2024-06-19');expect(frozenRuleEvidence('other',config,'2024-06-19')).toBeNull();
});
