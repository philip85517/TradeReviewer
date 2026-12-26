"""v1.1 evidence checks and rankings. Reuses the frozen v1 file validator only."""
import hashlib
import runpy
import re
import sys
from pathlib import Path
from fractions import Fraction as F

base = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'v1/score.py'))
read, check, mean, show = (base[k] for k in ('read', 'check', 'mean', 'show'))
keys = ('c1', 'c2', 'c3', 'c4')
minimum = {'I': ('A', 'R', 'C', 'K'), 'V': ('P', 'P', 'S', 'P')}
target = F('8.8')


def admit(dim, index, grade, code):
    """Keep supported judgements as-is. Never impute a grade or erase a witnessed failure."""
    if grade == 'NA':
        check(code == 'NA', 'NA requires scope reason')
        return 'NA'
    check(code in ('U', 'E', 'A', 'C', 'K', 'R', 'F', 'P', 'S'), code)
    if grade == 'NV':
        check(code in ('U','E'), 'NV requires U or existence only')
        return 'NV'
    if code in ('U', 'E'):
        return 'NV'
    if code == 'F':
        check(F(grade) < 10, 'a documented defect cannot be perfect')
        return grade
    return grade if code == minimum[dim][index] else 'NV'


def validate(folder):
    names = set()
    for line in (folder/'seal.sha256').read_text().splitlines():
        digest, name = line.split('  ', 1)
        check(name not in names and name in ('catalog.tsv', 'SHA256SUMS', 'decisions.tsv', 'proof.tsv'), name)
        names.add(name)
        check(hashlib.sha256((folder/name).read_bytes()).hexdigest() == digest, name)
    check(len(names) == 4, 'incomplete seal')
    states, data, cross = base['inputs'](folder)
    for d in minimum:
        check(sum(key[0] == d for key in cross) >= max(3,(len(states)+4)//5), ('cross coverage', d))
    blockers = {k for k, r in cross.items() if r['severity'] == 'BLOCK'}
    for path in (folder / 'raw').glob('*.tsv'):
        for r in read(path):
            if r['severity'] == 'BLOCK':
                blockers.add((r['dimension'], r['id']))
    proof = {}
    for r in read(folder / 'proof.tsv'):
        key = r['dimension'], r['id']
        check(key in data and key not in proof, key)
        check(r['scope'] in ('FULL', 'PART') and r['critical'] in ('YES', 'NO'), key)
        check(all(r[x].strip() for x in ('source', 'justification')), key)
        if r['scope'] == 'FULL':
            for i, c in enumerate(keys, 1):
                grade = data[key][c]
                if grade in ('NA','NV') or F(grade) != 10:
                    continue
                pairs = re.findall(rf'\[p{i}=([^|\[\]]+)\|([^|\[\]]+)\]', r['source'])
                check(len(pairs) == 1, (key, c, 'normal and boundary evidence required'))
                a, b = (x.strip() for x in pairs[0])
                check(a and b and a != b, (key, c, 'distinct locators required'))
        proof[key] = r
    check(set(proof) == set(data), 'incomplete proof')
    check(all(proof['I', k]['critical'] == proof['V', k]['critical'] for k in states), 'critical mismatch')
    return states, data, proof, blockers


def order(pair):
    key, value = pair
    return value is None, value or 0, key


def result(folder):
    states, data, proof, blockers = validate(folder)
    report = ['# 桌面评审 v1.1', '', '仅展示有证据的条件统计。缺证不签发全站成绩。详见 [逐项依据](proof.tsv)。', '']
    required = {r['id'] for name in ('states.tsv', 'challenges.tsv')
                for r in read(Path(__file__).with_name(name))}
    absent = sorted(required - states.keys())
    if absent:
        report.extend(['缺少预登记状态或挑战 ' + ', '.join(absent) + '。', ''])
    totals, rows = {}, ['id\tdimension\tc1\tc2\tc3\tc4\tscore\tscope\tcritical\tflag']
    weak = {}
    for dim in ('V', 'I'):
        values, missing, defects, lows = {}, [], [], []
        count = applicable = 0
        for k in states:
            key = dim, k
            pr, raw = proof[key], data[key]
            g = [admit(dim, i, raw[c], pr['p'+str(i+1)]) for i,c in enumerate(keys)]
            numeric = [F(x) for x in g if x not in ('NA', 'NV')]
            count += len(numeric)
            applicable += 4 - g.count('NA')
            if 'NV' in g or pr['scope'] != 'FULL':
                missing.append(k)
            if key in blockers:
                defects.append(k)
            if pr['critical'] == 'YES' and numeric and min(numeric) < 8:
                lows.append(k)
            values[k] = mean(numeric)
            flags = [s for ok,s in [(k in defects,'BLOCK'),(k in lows,'LOW'),(k in missing,'NV')] if ok]
            rows.append('\t'.join([k,dim,*g,show(values[k]),pr['scope'],pr['critical'],','.join(flags) or 'OK']))
        groups = sorted({k.split('.')[0] for k in states})
        mods = {m: mean(x for k,x in values.items() if k.split('.')[0] == m) for m in groups}
        totals[dim] = mods
        pages = {a: mean(x for k,x in mods.items() if k[0]==a) for a in sorted({m[0] for m in mods})}
        for m in groups:
            sid, val = min(((k,v) for k,v in values.items() if k.split('.')[0]==m), key=order)
            weak[dim,m] = sid + ' ' + states[sid]['scenario'] + ' ' + show(val)
        arr = sorted(x for x in mods.values() if x is not None)
        core = min((v for k,v in pages.items() if k!='X' and v is not None), default=None)
        met = sum(x >= target for x in arr)
        metrics = [mean(pages.values()),core,min(arr,default=None),arr[(len(arr)-1)//10] if arr else None,F(met,len(groups))]
        failed = any(x is not None and x<t for x,t in zip(metrics,[target,target,8,F('8.5'),F('0.8')]))
        status = 'FAIL' if defects or lows or failed else 'NOT VERIFIED' if missing or absent or None in metrics else 'PASS'
        report += [f'## {dim} · {status}', '',
                   ('正式全站分 NV（必测证据未齐）。' if missing or absent else '完整样本均分 '+show(metrics[0])+'，仍需人工签收。'),
                   f'证据判据 {count}/{applicable}，无缺项状态 {len(states)-len(missing)}/{len(states)}，有值模块 {len(arr)}/{len(groups)}。',
                   f'条件均值 {show(metrics[0])}，核心最低 {show(core)}，模块最低 {show(metrics[2])}，P10 {show(metrics[3])}，达线 {met}/{len(groups)}。',
                   '重大报告 '+(', '.join(defects) or '无')+'。关键项低于 8 '+(', '.join(lows) or '无')+'。',
                   '缺证 '+(', '.join(missing) or '无')+'。', '',
                   '页面升序 ' + ' · '.join(f'{a} {show(x)}' for a,x in sorted(pages.items(), key=order)), '',
                   '|模块|条件分|最低有值状态|','|---|---:|---|']
        report.extend(f'|{m}|{show(x)}|{weak[dim,m]}|' for m,x in sorted(mods.items(),key=order))
        report.append('')
    low = {m: None if None in (x,totals['I'][m]) else min(x,totals['I'][m]) for m,x in totals['V'].items()}
    report += ['## 综合短板升序','','|模块|较低分|最低状态|','|---|---:|---|']
    for m,x in sorted(low.items(),key=order):
        detail = ' / '.join(d+' '+weak[d,m] for d in totals if x==totals[d][m])
        report.append(f'|{m}|{show(x)}|{detail}|')
    return '\n'.join(report)+'\n', '\n'.join(rows)+'\n'


if __name__ == '__main__':
    root = Path(sys.argv[1])
    report, detail = result(root)
    (root/'SCORE.md').write_text(report,encoding='utf-8')
    (root/'detail.tsv').write_text(detail,encoding='utf-8')
