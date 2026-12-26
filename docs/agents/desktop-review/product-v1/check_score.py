"""Boundary checks using synthetic data only. Run with python3 -B."""
from contextlib import redirect_stdout
from io import StringIO
from tempfile import TemporaryDirectory

from score import F, HEADER, Path, compute, emit, fmt, grade, hashlib, mean, read


def trial(base):
    catalog=[]
    assign=[]
    scores=[[],[]]
    for i in range(61):
        m=min(i,45)
        s='ABCDEFGHX'[m%9]+f'{m:02d}.'+str(i-m+1)
        catalog.append([s,s[0],s.split('.')[0],s])
        assign.append([s,'a/b'])
        for n in [0,1]:
            ratings=[9]*8
            flag='OK'
            if i==0:
                ratings[0]=3 # floor + 2 = 5
            if i==1 and n==1:
                ratings[4:6]=['NV','NV'] # no interaction grade
            if i==2 and not n:
                ratings[3]='NV'
            if i==3 and n:
                flag='VI'
            if i==45:
                ratings=[3]*8 # multi-state cap
            scores[n].append([s,*ratings,flag,'PART']+['e']*6)
    emit(base/'catalog.tsv','id page module scenario',catalog)
    emit(base/'assign.tsv','id owners',assign)
    (base/'raw').mkdir()
    locks=[]
    for n,label in enumerate(['a','b']):
        p=base/'raw'/(label+'.tsv')
        emit(p,' '.join(HEADER),sorted(scores[n]))
        locks.append(hashlib.sha256(p.read_bytes()).hexdigest()+'  raw/'+p.name)
    (base/'raw.sha256').write_text('\n'.join(locks)+'\n')
    out=base/'out'
    summary=StringIO()
    with redirect_stdout(summary):
        compute(base,out)
    assert summary.getvalue().count('official NV')==2
    table={r['id']:r for r in read(out/'min.tsv')}
    assert table['A00']['V']=='5.00'
    assert table['B01']['I']=='NV' and table['B01']['min']=='NV'
    assert table['C02']['V']=='9.00' and table['C02']['paired']=='7/8'
    assert table['D03']['V']==table['D03']['I']=='4.00'
    assert table['A45']['min']=='4.00'
    assert read(out/'min.tsv')[-1]['id']=='B01'
    p.write_text(p.read_text()+'\n')
    try:
        compute(base,out)
    except ValueError as e:
        assert 'digest' in str(e)
    else:
        raise AssertionError('modified ballot should fail')


if __name__=='__main__':
    assert fmt(F(809,200))=='4.05'
    assert mean([None,4,7])==F(11,2)
    assert grade([None,None,10,8],2,False,3) is None
    with TemporaryDirectory() as folder:
        trial(Path(folder))
    print('OK: exact rounding, NV, single votes, denominator, caps, ranking, partial, tamper check')
