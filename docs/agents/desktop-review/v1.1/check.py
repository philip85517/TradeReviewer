"""Functional checks for the v1.1 evidence gate. Uses local temporary records only."""
from pathlib import Path
from tempfile import TemporaryDirectory
from hashlib import sha256
import score


def seal(root):
    names = ['catalog.tsv','SHA256SUMS','decisions.tsv','proof.tsv']
    (root/'seal.sha256').write_text(''.join(f'{sha256((root/k).read_bytes()).hexdigest()}  {k}\n' for k in names))


def fixture(root):
    here = Path(__file__).parent
    ids = [r['id'] for f in ('states.tsv','challenges.tsv') for r in score.read(here/f)]
    assert len(set(ids)) == len(ids) == 61
    (root/'raw').mkdir()
    (root/'decisions.tsv').write_text('id\tdimension\tchoice\treason\n')
    (root/'catalog.tsv').write_text('id\tpage\tmodule\tscenario\tevidence\n'+
        ''.join(k+'\tp\tm\ts\te\n' for k in ids))
    proofs = (here/'proof-template.tsv').read_text().strip()+'\n'
    hashes = ''
    for dim,tags in [('V','PPSP'),('I','ARCK')]:
        data = (here/'template.tsv').read_text().strip()+'\n'
        for sid in ids:
            data += f'{sid}\t{dim}\t10\t10\t10\t10\te\tr\tL\tOK\n'
            refs = ' '.join(f'[p{i}=log#normal{i}|log#edge{i}]' for i in range(1,5))
            proofs += '\t'.join([sid,dim,*tags,'FULL','YES',refs,'why'])+'\n'
        for name in ('1','c'):
            path = root/'raw'/(dim.lower()+name+'.tsv')
            path.write_text(data)
            hashes += f'{sha256(path.read_bytes()).hexdigest()}  raw/{path.name}\n'
    (root/'SHA256SUMS').write_text(hashes)
    (root/'proof.tsv').write_text(proofs)
    seal(root)


def test(root):
    fixture(root)
    a,b = score.result(root)
    assert a.count('· PASS')==2 and (a,b)==score.result(root)
    for f in [root/'catalog.tsv',root/'proof.tsv',*(root/'raw').glob('*.tsv')]:
        f.write_text(f.read_text().replace('X04.2','X04.3'))
    relock(root)
    assert score.result(root)[0].count('· NOT VERIFIED') == 2
    for f in [root/'catalog.tsv',root/'proof.tsv',*(root/'raw').glob('*.tsv')]:
        f.write_text(f.read_text().replace('X04.3','X04.2'))
    relock(root)
    assert score.admit('I',2,'10','A') == 'NV'
    assert score.admit('I',3,'9','E') == 'NV'
    assert score.admit('I',1,'10','C') == 'NV'
    assert score.admit('I',1,'NA','NA') == 'NA'
    assert score.admit('I',2,'4','F') == '4'
    path = root/'proof.tsv'
    proof = path.read_text()
    for bad in ('', '[p1=log#normal1|log#normal1]'):
        path.write_text(proof.replace('[p1=log#normal1|log#edge1]',bad,1))
        seal(root)
        try:
            score.result(root)
        except ValueError as e:
            assert 'required' in str(e)
        else:
            raise AssertionError('unsupported full mark')
    path.write_text(proof)
    seal(root)
    path.write_text(proof.replace('A\tR\tC\tK','A\tU\tA\tE'))
    try:
        score.result(root)
    except ValueError:
        pass
    else:
        raise AssertionError('unsealed edits must fail')
    seal(root)
    a,b = score.result(root)
    assert 'I · NOT VERIFIED' in a and '10\tNV\tNV\tNV' in b
    path.write_text(path.read_text().replace('A\tU\tA\tE','A\tR\tC\tK'))
    for f in (root/'raw').glob('i*.tsv'):
        f.write_text(f.read_text().replace('10\t10\t10\t10','10\t10\t6\t10',1))
    relock(root)
    a,_ = score.result(root)
    assert 'I · FAIL' in a and '关键项低于 8 A01.1' in a and '均值 9.' in a


def relock(root):
    (root/'SHA256SUMS').write_text(''.join(f'{sha256(f.read_bytes()).hexdigest()}  raw/{f.name}\n'
                                         for f in sorted((root/'raw').glob('*.tsv'))))
    seal(root)


if __name__ == '__main__':
    with TemporaryDirectory() as tmp:
        test(Path(tmp))
    print('desktop review v1.1 checks passed')
