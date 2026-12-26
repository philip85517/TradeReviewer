"""Report the next review and compute priorities from signed, comparable rounds."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def review(data):
    tracks = data["tracks"]
    rank = {key: spec["priority"] for key, spec in tracks.items()}
    streak = dict.fromkeys(tracks, 0)
    last_gain = {}
    previous = 25
    output = []
    for row in data["rounds"]:
        n = row["round"]
        if n != previous + 1 or not (ROOT / row["acceptance"]).is_file():
            raise ValueError(f"R{n} 缺少连续轮次或验收记录")
        previous = n
        for key, sample in row["metrics"].items():
            spec = tracks[key]
            if sample.get("status") != "comparable":
                streak[key] = 0
                last_gain.pop(key, None)
                output.append(f"R{n} {key} 不计收益，{sample['reason']}")
                continue
            before, after = sample["before"], sample["after"]
            gain = (before - after) * {"lower": 1, "higher": -1}[spec["direction"]]
            pct = f"{gain / abs(before):+.1%}" if before else "无比例"
            delta = f"{gain-last_gain[key]:+g}" if key in last_gain else "首次"
            last_gain[key] = gain
            output.append(f"R{n} {key} {before} → {after}，收益 {gain:+g} {spec['unit']}（{pct}），边际变化 {delta}")
            if gain < 0 or spec["protected"] or gain >= spec["threshold"]:
                streak[key] = 0
                if gain < 0:
                    output.append(f"{key} 回归，优先复查")
                continue
            streak[key] += 1
            if streak[key] == 2:
                rank[key] = min(2, rank[key] + 1)
                streak[key] = 0
                output.append(f"R{n} {key} 连续两次低收益，调整至 P{rank[key]}")
        if n % 5 == 0:
            report = data["reviews"].get(str(n))
            if not report or not (ROOT / report).is_file():
                return output + [f"优先整体复评 R{n-4}–R{n}，再排 R{n+1}"]
    if previous >= 55:
        audit = ROOT / "R55-SCORING-AUDIT.md"
        rules = ROOT.parents[1] / "agents" / "desktop-review" / "v1.1"
        files = ("ACCEPTANCE.md", "RUBRIC.md", "template.tsv", "proof-template.tsv",
                 "states.tsv", "challenges.tsv", "score.py", "check.py")
        if (not audit.is_file() or "<!-- R55-scoring-audit: accepted v1.1 -->" not in audit.read_text()
                or not all((rules / name).is_file() for name in files)):
            raise ValueError("R56 规划前须完成 R55 评分审计并归档桌面规则 v1.1")
        output.append("R55 评分审计和桌面规则 v1.1 已归档，产品验收另计")
    output.extend(f"P{rank[k]} {k}" for k in sorted(rank, key=rank.get)
                  if tracks[k].get("closed_at", previous+1) > previous)
    return output + [f"已验收至 R{previous}，下次整体复评 R{previous//5*5+5}"]


if __name__ == "__main__":
    print(*review(json.loads((ROOT / "iterations.json").read_text())), sep="\n")
