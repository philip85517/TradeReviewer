"""Cross-check the P17 drag trace against presented Chrome frames, offline.

Pass a session folder with f*.trace, paired f*.json and the exported step CSV.
Chrome timestamps are in microseconds. DOM clocks and output are in ms.
Keep 64-bit trace IDs as integers throughout. Never infer a missing display frame
from the end of EventLatency or from an adjacent gesture.
"""

import collections
import csv
import json
import sys
from pathlib import Path

p = Path(sys.argv[1])
with (p / "rows.csv").open() as stream:
    rows = list(csv.DictReader(stream))
if not rows:
    sys.exit("No drag steps")
matched = 0
stats = collections.Counter()
for trace in sorted(p.glob("f*.trace")):
    with trace.open() as stream:
        a = json.load(stream)["traceEvents"]
    with trace.with_suffix(".json").open() as stream:
        r = json.load(stream)
    submissions = collections.defaultdict(list)
    mains = []
    reports = collections.defaultdict(list)
    ends = collections.defaultdict(list)
    frames = {}
    agg = {}
    for e in sorted(a, key=lambda e: e["ts"]):
        if e["name"] == "ProxyMain::BeginMainFrame" and "dur" in e:
            mains.append(e)
        if (
            e["name"] == "SubmitCompositorFrameToPresentationCompositorFrame"
            and e["ph"] == "b"
        ):
            submissions[e["pid"], e["id2"]["local"]].append(e["ts"])
        if e["name"] == "PipelineReporter":
            if e["ph"] == "b":
                v = e["args"]["frame_reporter"]
                reports[e["pid"], v["frame_sequence"]].append(e)
            if e["ph"] == "e":
                ends[e["pid"], e["id2"]["local"]].append(e["ts"])
        v = e["args"].get("chrome_graphics_pipeline", {})
        if v.get("step") == "STEP_SUBMIT_COMPOSITOR_FRAME":
            frames[v["surface_frame_trace_id"]] = e["ts"]
        if "aggregated_surface_frame_trace_ids" in v:
            agg[v["display_trace_id"]] = v["aggregated_surface_frame_trace_ids"]
    for row in r:
        events = [e for e in row["ev"] if e[0] == "pointermove" and e[1] == 1]
        target = ["line", "text", "end"][row["t"]]
        rr = [
            x
            for x in rows
            if x["tag"] == trace.stem
            and x["target"] == target
            and int(x["run"]) == row["round"]
        ]
        rr.sort(key=lambda x: int(x["step"]))
        if (
            [int(x["step"]) for x in rr] != list(range(1, 13))
            or len(events) != 12
            or len(row["paint"]) != 12
        ):
            stats["invalid drag"] += 1
            continue
        for x, t, ev in zip(rr, row["paint"], events):
            tm = (row["nav"] + t) * 1000
            at = (row["nav"] + ev[3]) * 1000
            # A move can lose its EventLatency link when drawing synchronously.
            # Recover the renderer frame from the measured canvas work.
            match = [e for e in mains if e["ts"] <= tm <= e["ts"] + e["dur"]]
            if len(match) != 1:
                stats["ambiguous"] += 1
                continue
            b = match[0]
            rs = reports[b["pid"], b["args"]["begin_frame_id"]]
            ids = [
                e
                for e in rs
                if e["args"]["frame_reporter"]["state"] == "STATE_PRESENTED_ALL"
            ]
            if len(ids) != 1:
                stats["report"] += 1
                continue
            e = ids[0]
            v = e["args"]["frame_reporter"]
            sf = v["surface_frame_trace_id"]
            df = v["display_trace_id"]
            # A delayed activation can report the earlier surface ID. Require a
            # unique submission in the actual aggregate within 100 microseconds.
            times = [
                y for y in submissions[e["pid"], e["id2"]["local"]] if y >= e["ts"]
            ]
            if not times:
                stats["no times"] += 1
                continue
            idx = [
                k
                for k in agg.get(df, [])
                if k in frames and frames[k] >= tm and abs(frames[k] - times[0]) <= 100
            ]
            if len(idx) != 1:
                stats["link"] += 1
                continue
            if sf != idx[0]:
                stats["remap"] += 1
            sf = idx[0]
            end = next(
                (y for y in ends[e["pid"], e["id2"]["local"]] if y >= e["ts"]), 0
            )
            if end < frames[sf]:
                stats["end"] += 1
                continue

            def ms(t):
                return round(t / 1000, 3)

            matched += 1
            x.update(
                frame_seq=v["frame_sequence"],
                frame_paint=ms(tm - b["ts"]),
                frame_submit=ms(frames[sf] - b["ts"]),
                after_paint=ms(frames[sf] - tm),
                frame_feedback=ms(end - frames[sf]),
                frame_total=ms(end - at),
            )
            if x.get("swap_feedback"):
                stats[
                    "same"
                    if abs(float(x["latency"]) - x["frame_total"]) <= 0.2
                    else "diff"
                ] += 1
print(stats, file=sys.stderr)
if matched != len(rows) or stats["diff"]:
    sys.exit(f"Incomplete or inconsistent frame links: {matched}/{len(rows)}")
w = csv.DictWriter(
    sys.stdout, list(dict.fromkeys(k for x in rows for k in x)), lineterminator="\n"
)
w.writeheader()
w.writerows(rows)
