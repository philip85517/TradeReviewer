"""Recompute the conditional product rankings from locked, independent TSV sheets."""
import csv
import hashlib
import sys
from collections import Counter, defaultdict
from fractions import Fraction as F
from pathlib import Path

KEYS = 'V1 V2 V3 V4 I1 I2 I3 I4'.split()
HEADER = Path(__file__).with_name('template.tsv').read_text().strip().split('\t')
DIMS = ('V', 'I')


def require(test, message):
    if not test:
        raise ValueError(message)


def read(path):
    lines = [l for l in path.read_text().splitlines() if l.strip() and not l.startswith(chr(96)*3)]
    data = [l.split('\t') for l in lines]
    require(data and all(len(x) == len(data[0]) for x in data), str(path))
    return [dict(zip(data[0], x)) for x in data[1:]]


def mean(scores):
    values = [x for x in scores if x is not None]
    return sum(values, F(0)) / len(values) if values else None


def grade(scores, cap, severe=False, minimum=1):
    values = [x for x in scores if x is not None]
    if len(values) < minimum:
        return None
    return min(mean(values), min(values) + cap, 4 if severe else 10)


def fmt(x):
    if x is None:
        return 'NV'
    i = int(F(x)*100 + F(1, 2))
    return f'{i//100}.{i%100:02d}'


def sortkey(x):
    return (x is None, x)


def emit(path, header, records):
    with path.open('w', newline='') as f:
        writer = csv.writer(f, delimiter='\t', lineterminator='\n', quoting=csv.QUOTE_MINIMAL)
        writer.writerow(header.split())
        writer.writerows(records)


def compute(root, out):
    inventory = read(root/'catalog.tsv')
    cat = {r['id']:r for r in inventory}
    assign = {r['id']:r['owners'].split('/') for r in read(root/'assign.tsv')}
    require(len(cat)==len(inventory) and set(cat)==set(assign) and
            all(len(set(x))==len(x)==2 for x in assign.values()), 'inventory/owners')
    modules = defaultdict(list)
    groups = defaultdict(list)
    for s in sorted(cat):
        modules[s.split('.')[0]].append(s)
    for m in modules:
        groups[m[0]].append(m)
    require(len(modules)>=46 and len(cat)>=61 and len(groups)>=9, 'incomplete inventory')
    locks = {}
    for line in (root/'raw.sha256').read_text().splitlines():
        h, p = line.split('  ', 1)
        require(hashlib.sha256((root/p).read_bytes()).hexdigest()==h, 'digest '+p)
        locks[p]=h
    data = {}
    for label in sorted(set(sum(assign.values(), []))):
        filename = 'raw/'+label+'.tsv'
        require(filename in locks, 'missing lock '+label)
        rows = read(root/filename)
        require([r['id'] for r in rows]==sorted(s for s in assign if label in assign[s]), label)
        for r in rows:
            s = r['id']
            require(list(r)==HEADER and all(v.strip() for v in r.values()), label+s)
            require(r['flag'] in ('V','I','VI','OK') and r['scope'] in ('PART','FULL'), label+s)
            for k in KEYS:
                require(r[k] in ['NV']+[str(i) for i in range(11)], label+s+k)
                r[k] = None if r[k]=='NV' else int(r[k])
            data[label,s]=r
    changes = root/'withdraw.tsv'
    if changes.exists():
        for record in read(changes):
            key = record['owner'],record['id']
            k = record['item']
            require(k in KEYS and data[key][k] is not None and record['reason'].strip(), 'withdraw')
            data[key][k] = None
    states, notes, stats, agreement = {}, [], Counter(), defaultdict(list)
    out.mkdir(exist_ok=True,parents=True)
    for s in sorted(cat):
        a,b = (data[label,s] for label in assign[s])
        row = {}
        alerts = []
        for k in KEYS:
            x,y = a[k],b[k]
            if None in (x,y):
                row[k]=None
                if x!=y:
                    alerts.append(k+'单边')
                    stats['single'+k[0]]+=1
                else:
                    stats['missing'+k[0]]+=1
            else:
                row[k]=F(x+y,2)
                delta=abs(x-y)
                agreement[k[0]].append(delta)
                if delta>=3:
                    alerts.append(k+'差'+str(delta))
            if max(x or 0,y or 0)>=9:
                alerts.append(k+'高档')
                stats['high'+k[0]]+=int((x or 0)>=9)+int((y or 0)>=9)
        row['flag']=''.join(d for d in DIMS if d in a['flag']+b['flag']) or 'OK'
        if row['flag']!='OK':
            alerts.append('重大'+row['flag'])
        if a['scope']!=b['scope']:
            alerts.append('覆盖不同')
        row['scope']='FULL' if a['scope']==b['scope']=='FULL' and None not in row.values() else 'PART'
        for d in DIMS:
            ks=[k for k in KEYS if k[0]==d]
            ballots=[[r[k] for k in ks if r[k] is not None] for r in (a,b)]
            if min(map(len,ballots))<3:
                alerts.append(d+'不足三项')
            if all(ballots) and abs(mean(ballots[0])-mean(ballots[1]))>=F(3,2):
                alerts.append(d+'均差')
            row[d]=grade([row[k] for k in ks],2,d in row['flag'],3)
            if row[d] is None:
                alerts.append(d+'合并缺证')
            row['low'+d]=','.join(k for k in ks if row[k]!=None and row[k]<=4) or '-'
        states[s]=row
        notes.append([s,*['/'.join(str(r[k]) if r[k]!=None else 'NV' for r in (a,b)) for k in KEYS],
                      a['flag']+'/'+b['flag'],'、'.join(alerts) or '-'])
    emit(out/'compare.tsv','id '+' '.join(KEYS)+' flags checks',notes)
    emit(out/'states.tsv','id page module scenario '+' '.join(KEYS)+' V I flag scope lowV lowI',
         ([s,cat[s]['page'],cat[s]['module'],cat[s]['scenario'],*[fmt(row[k]) for k in KEYS+list(DIMS)],
           row['flag'],row['scope'],row['lowV'],row['lowI']] for s,row in states.items()))
    scores={}
    for m, ids in modules.items():
        row={'flag':''.join(d for d in DIMS if any(d in states[s]['flag'] for s in ids)) or 'OK'}
        for d in DIMS:
            row[d]=grade([states[s][d] for s in ids],1,d in row['flag'])
        row['min']=None if None in (row['V'],row['I']) else min(row['V'],row['I'])
        row['full']=sum(states[s]['scope']=='FULL' for s in ids)
        row['count']=sum(states[s][k] is not None for s in ids for k in KEYS)
        row['weak']=min(((states[s][k],s,k) for s in ids for k in KEYS if states[s][k]!=None),default=(None,'-','-'))
        scores[m]=row
    for order in ('min','V','I'):
        ranked=sorted(modules,key=lambda m:(sortkey(scores[m][order]),m))
        lines=[]
        for m in ranked:
            row=scores[m]
            ids=modules[m]
            r=cat[ids[0]]
            w,s,k=row['weak']
            lines.append([m,r['page'],r['module'],fmt(row['V']),fmt(row['I']),fmt(row['min']),
                          row['flag'],f"{row['count']}/{len(ids)*8}",f"{row['full']}/{len(ids)}",s,k,fmt(w)])
        emit(out/(order+'.tsv'),'id page module V I min flag paired full state item score',lines)
    pages={p:{d:mean(scores[m][d] for m in ms) for d in DIMS} for p,ms in groups.items()}
    emit(out/'pages.tsv','group page modules V I',
         ([p,cat[modules[ms[0]][0]]['page'],len(ms),fmt(pages[p]['V']),fmt(pages[p]['I'])] for p,ms in groups.items()))
    full=sum(r['scope']=='FULL' for r in states.values())
    print('modules',len(modules),'states',len(states),'FULL',full,'review',sum(x[-1]!='-' for x in notes))
    for d in DIMS:
        values=sorted(r[d] for r in scores.values() if r[d]!=None)
        ag=agreement[d]
        critical=[s for s,r in states.items() if r['low'+d]!='-' or d in r['flag']]
        severe=[s for s,r in states.items() if d in r['flag']]
        p10=values[(len(values)-1)//10] if values else None
        overall=mean(p[d] for p in pages.values())
        core=[row[d] for g,row in pages.items() if g!='X' and row[d] is not None]
        hits=sum(x>=F(44,5) for x in values)
        known=bool(critical or any(x<8 for x in values) or any(x<F(44,5) for x in core))
        complete=full==len(states)
        status='FAIL' if known else 'NOT VERIFIED' if not complete else ('PASS' if
                overall>=F(44,5) and p10>=F(17,2) and hits*5>=4*len(modules) else 'FAIL')
        print(d,status,'conditional',fmt(overall),'official',fmt(overall) if complete else 'NV',
              'coreMin',fmt(min(core,default=None)),'scored',len(values),'min',fmt(min(values,default=None)),
              'P10',fmt(p10),'below6',sum(x<6 for x in values),'8.8+',hits,
              'paired',len(ag),'single',stats['single'+d],'missing',stats['missing'+d],
              'equal',ag.count(0),'within1',sum(x<=1 for x in ag),'diff3+',sum(x>=3 for x in ag),
              'MAE',fmt(mean(ag)),'high',stats['high'+d],'critical',len(critical),'severe',','.join(severe) or '-')


if __name__=='__main__':
    root=Path(sys.argv[1])
    compute(root,Path(sys.argv[2]) if len(sys.argv)>2 else root/'results')
