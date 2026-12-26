"""Recalculate the v1 desktop blind review. Python 3.10+, standard library."""
import csv
import hashlib
import re
import sys
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction as F
from pathlib import Path

DIMS = {"V": ["语义", "密度", "稳定", "一致"], "I": ["导航", "恢复", "连续", "无障碍"]}
TARGET = F("8.8")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    with path.open(encoding="utf-8-sig") as stream:
        for row in csv.DictReader(stream, delimiter="\t", quoting=csv.QUOTE_NONE):
            check(None not in row and all(row.values()), (path, row))
            yield row


def mean(values):
    values = [x for x in values if x is not None]
    return sum(values, F(0)) / len(values) if values else None


def show(x):
    if x is None:
        return "NV"
    return str((Decimal(x.numerator) / Decimal(x.denominator)).quantize(
        Decimal("0.001"), rounding=ROUND_HALF_UP))


def sub(row):
    return [row[f"c{i}"] for i in range(1, 5)]


def numeric(row):
    return [F(x) for x in sub(row) if x not in ("NA", "NV")]


def value(row):
    return mean(numeric(row))


def order(kv):
    k, v = kv
    return v is None, v or 0, k


def dispute(a, b):
    if a["severity"] != b["severity"] or "BLOCK" in (a["severity"], b["severity"]):
        return True
    for x, y in zip(sub(a), sub(b)):
        if x in ("NV", "NA") or y in ("NV", "NA"):
            if x != y:
                return True
        elif abs(F(x) - F(y)) >= 2:
            return True
    return value(a) is not None and abs(value(a) - value(b)) >= 1


def inputs(root):
    raw, cross, locked = {}, {}, set()
    for line in (root / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split()
        check(re.fullmatch(r"raw/[vi](?:[0-9]+|c)\.tsv", name) and name not in locked, name)
        locked.add(name)
        path = root / name
        check(hashlib.sha256(path.read_bytes()).hexdigest() == digest, name)
        dest = cross if path.stem.endswith("c") else raw
        for row in read(path):
            key = row["dimension"], row["id"]
            check(key not in dest and key[0] == path.stem[0].upper(), key)
            check(row["severity"] in ("OK", "BLOCK") and row["uncertainty"] in ("H", "M", "L"), key)
            check(all(x * 2 in range(21) for x in numeric(row)), key)
            check(sub(row) != ["NA"] * 4, key)
            dest[key] = row
    check(locked == {"raw/" + p.name for p in (root / "raw").glob("*.tsv")}, "unlocked")
    states = {}
    for row in read(root / "catalog.tsv"):
        sid = row["id"]
        check(re.fullmatch(r"[A-Z][0-9]+\.[0-9]+", sid) and sid not in states, sid)
        states[sid] = row
    check(set(raw) == {(d, s) for s in states for d in DIMS}, "incomplete panel")
    check(cross.keys() <= raw.keys(), "unknown cross sample")
    for dim in DIMS:
        check(sum(d == dim for d, _ in cross) >= 3, "cross panel")
    decisions = {}
    for r in read(root / "decisions.tsv"):
        key = r["dimension"], r["id"]
        check(key in cross and key not in decisions, key)
        decisions[key] = r["choice"]
    missing = [key for key, row in cross.items() if dispute(raw[key], row) and key not in decisions]
    check(not missing, ("adjudicate", missing))
    for key, row in raw.items():
        check(row["severity"] != "BLOCK" or key in cross, ("review blocker", key))
    for key, op in decisions.items():
        check(op in ("primary", "cross", "NV"), key)
        if op == "cross":
            raw[key] = cross[key]
        elif op == "NV":
            raw[key] = dict(raw[key], c1="NV", c2="NV", c3="NV", c4="NV")
    return states, raw, cross


def main(root):
    states, records, cross = inputs(root)
    originals = {(r["dimension"], r["id"]): r for p in (root / "raw").glob("*.tsv")
                 if not p.stem.endswith("c") for r in read(p)}
    modules = {k.split(".")[0]: r["module"] for k, r in states.items()}
    pages = {k[0]: r["page"] for k, r in states.items()}
    lines = ["# 桌面盲评 v1.0 · 条件统计", "",
             "按原始分数计算，空缺置后。所有出现 NV 的汇总仅供定位，联合门槛不能通过。"
             "页面字母、模块和状态 ID 见 [catalog.tsv](catalog.tsv)。原始分见 [锁分清单](SHA256SUMS)，"
             "复核见 [裁决](decisions.tsv)。", ""]
    totals, weakest = {}, {}
    for dim, labels in DIMS.items():
        rows = {k: records[dim, k] for k in states}
        scores = {k: value(r) for k, r in rows.items()}
        mods = {m: mean(x for k, x in scores.items() if k.split(".")[0] == m) for m in modules}
        totals[dim] = mods
        for m in mods:
            sid, score = min(((k, v) for k, v in scores.items() if k.split(".")[0] == m), key=order)
            low = "、".join(label for label, s in zip(labels, sub(rows[sid]))
                           if s not in ("NA", "NV") and F(s) == min(numeric(rows[sid])))
            weakest[dim, m] = f"{sid} {states[sid]['scenario']} · {low} {show(score)}"
        pg = {p: mean(x for m, x in mods.items() if m[0] == p) for p in pages}
        arr = sorted(x for x in mods.values() if x is not None)
        check(arr, dim)
        core = min(x for p, x in pg.items() if p != "X" and x is not None)
        pct = arr[(len(arr) - 1) // 10]
        passed = sum(x >= TARGET for x in arr)
        partial = [k for k, r in rows.items() if "NV" in sub(r)]
        blocked = [k for k in rows if originals[dim, k]["severity"] == "BLOCK"
                   or cross.get((dim, k), {}).get("severity") == "BLOCK"]
        measures = (mean(pg.values()), core, arr[0], pct, F(passed, len(mods)))
        ok = all(v >= t for v, t in zip(measures, (TARGET, TARGET, 8, F("8.5"), F("0.8"))))
        status = "FAIL" if blocked or not ok else "NOT VERIFIED" if partial else "PASS"
        lines += ["## " + ("视觉" if dim == "V" else "交互") + " · " + status, "",
                  f"有值状态 {sum(x is not None for x in scores.values())}/{len(rows)}，"
                  f"无 NV 状态 {len(rows)-len(partial)}/{len(rows)}，"
                  f"有值模块 {len(arr)}/{len(mods)}。交叉评审 {sum(d == dim for d, _ in cross)} 条。",
                  "", "|均值|核心页最低|模块最低|模块 P10|达到 8.8|占全部模块|",
                  "|---:|---:|---:|---:|---:|---:|",
                  "|" + "|".join(map(show, measures[:4])) + f"|{passed}/{len(mods)}|{show(measures[-1]*100)}%|",
                  "", "未全验 " + (", ".join(partial) or "无") + "。重大阻断报告（含交叉评审，见裁决） " + (", ".join(blocked) or "无") + "。",
                  "", "模块分布（左闭右开） " + " · ".join(
                      f"{a}–{b} {sum(F(a) <= x < F(b) for x in arr)}"
                      for a, b in [("0", "8"), ("8", "8.5"), ("8.5", "8.8"), ("8.8", "9")])
                  + f" · ≥9 {sum(x >= 9 for x in arr)} · NV {len(mods)-len(arr)}。",
                  "", "已评分子项 / 适用子项（含 NV） " + " · ".join(
                      f"{label} {sum(sub(r)[i] not in ('NA','NV') for r in rows.values())}/"
                      f"{sum(sub(r)[i] != 'NA' for r in rows.values())}"
                      for i, label in enumerate(labels)),
                  "", "页面从低到高 " + " · ".join(f"{p} {pages[p]} {show(v)}" for p, v in sorted(pg.items(), key=order)),
                  "", "|模块|分值|状态链与最低子项|样本证据|扣分和不确定性|", "|---|---:|---|---|---|"]
        for m, v in sorted(mods.items(), key=order):
            for k, x in sorted(((k, x) for k, x in scores.items() if k.startswith(m+".")), key=order):
                r = rows[k]
                low = "、".join(label + score for label, score in zip(labels, sub(r))
                               if score not in ("NA","NV") and F(score) == min(numeric(r))) or "NV"
                lines.append("|" + "|".join(s.replace("|", "／") for s in [
                    m + " " + modules[m], show(v), f"{k} {states[k]['scenario']} {show(x)} · {low}",
                    r["evidence"], r["reason"] + " " + r["uncertainty"]]) + "|")
        lines.append("")
    combined = {m: min(totals[d][m] for d in DIMS) if all(totals[d][m] is not None for d in DIMS)
                else None for m in modules}
    lines += ["## 综合短板榜", "", "末列为较低维度中得分最低的有值状态及其最低子项，分值为该状态均值。证据及缺项见上表。",
              "", "|页面|模块|视觉|交互|较低分|状态与子项|", "|---|---|---:|---:|---:|---|"]
    for m, x in sorted(combined.items(), key=order):
        detail = " / ".join(d + " " + weakest[d, m] for d in DIMS if x == totals[d][m])
        lines.append(f"|{pages[m[0]]}|{m} {modules[m]}|{show(totals['V'][m])}|{show(totals['I'][m])}|{show(x)}|{detail}|")
    reasons = {(r["dimension"], r["id"]): r for r in read(root / "decisions.tsv")}
    lines += ["", "## 交叉复核", "", "|维度与状态|首评|跨评|触发争议|采用|依据|", "|---|---|---|---|---|---|"]
    for key, other in sorted(cross.items()):
        first, decision = originals[key], reasons.get(key, {})
        def describe(r):
            return "/".join(sub(r)) + " · " + show(value(r)) + " " + r["severity"]
        lines.append("|" + " ".join(key) + "|" + describe(first) + "|" + describe(other)
                     + "|" + ("是" if dispute(first, other) else "否") + "|" + decision.get("choice", "primary")
                     + "|" + decision.get("reason", "未触发争议，保留首评").replace("|", "／") + "|")
    (root / "SCORE.md").write_text("\n".join(lines)+"\n", encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
