"""Offline reproducibility checks for desktop review v1."""
from fractions import Fraction
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

import score


def reject(root):
    try:
        score.main(root)
    except ValueError:
        return
    raise AssertionError("expected invalid or unadjudicated input")


def write_panel(root, changed="6", blocker=False):
    states = [("A01.1", "6"), ("A01.2", "10"), ("A02.1", "8"),
              ("B01.1", "9"), ("X01.1", "NV")]
    header = Path(__file__).with_name("template.tsv").read_text().splitlines()[0]
    lines = ["id\tpage\tmodule\tscenario\tevidence"]
    lines += [f"{key}\t{key[0]}\t{key[:3]}\ts\te" for key, _ in states]
    (root / "catalog.tsv").write_text("\n".join(lines) + "\n")
    hashes = []
    for name in ("i1", "v1", "ic", "vc"):
        lines = [header]
        for key, val in states[:3] if name.endswith("c") else states:
            if name == "ic" and key == "A01.1":
                val = changed
            flag = "BLOCK" if blocker and name == "i1" and key == "A01.1" else "OK"
            lines.append(f"{key}\t{name[0].upper()}\t{val}\t{val}\t{val}\tNA\te\tx\tL\t{flag}")
        path = root / "raw" / (name + ".tsv")
        path.write_text("\n".join(lines) + "\n")
        hashes.append(f"{sha256(path.read_bytes()).hexdigest()}  raw/{path.name}")
    (root / "SHA256SUMS").write_text("\n".join(hashes) + "\n")


def check(root):
    assert score.show(Fraction("8.7995")) == "8.800"
    assert Fraction("8.7995") < score.TARGET
    (root / "raw").mkdir()
    decisions = root / "decisions.tsv"
    header = "id\tdimension\tchoice\treason\n"
    decisions.write_text(header)
    write_panel(root)
    result = root / "SCORE.md"
    score.main(root)
    first = result.read_bytes()
    assert first.count(b"|8.500|8.000|8.000|8.000|1/4|25.000%|") == 2
    score.main(root)
    assert result.read_bytes() == first
    (root / "raw/ic.tsv").write_text("broken")
    reject(root)
    write_panel(root, "8")
    reject(root)
    write_panel(root, blocker=True)
    reject(root)
    decisions.write_text(header + "A01.1\tI\tcross\tproof\n")
    score.main(root)
    assert "见裁决） A01.1" in result.read_text(encoding="utf-8")


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        check(Path(folder))
    print("desktop review v1 checks passed")
