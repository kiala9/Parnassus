# Phase 0 — apply the manual labeling pass (Opus review, 2026-06-11) on top of
# build_testset.py candidates and emit the final labeled test set.
#
# Label model:
#   evidence_label — what the chapter text objectively contains for the claim:
#     movement_narrated  the move/arrival is narrated (incl. implicit verbs)
#     presence_only      subject merely shown at destination / indirect cue
#     alias_same_place   from/to are the same place under different names
#     none               nothing relevant in the text
#   verdict_label — the human-editor adjudication of the preflight warn:
#     dismiss            warn is noise (transition evidenced / trivial / alias)
#     keep_warn          warn is real (genuine narrative gap)
import json
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

DATA = Path(__file__).resolve().parent / "data"

MOVEMENT = "movement_narrated"
PRESENCE = "presence_only"
ALIAS = "alias_same_place"
NONE = "none"

# case_id -> disposition. action: keep | drop. Omitted ids default to drop.
D: dict[str, dict] = {}

keep_movement = [
    "pos-ch01-02", "pos-ch01-03", "pos-ch01-04", "pos-ch01-05",
    "pos-ch02-03", "pos-ch02-05",
    "pos-ch03-01", "pos-ch03-09", "pos-ch03-13", "pos-ch03-14",
    "pos-ch04-00", "pos-ch04-01", "pos-ch04-06", "pos-ch04-09",
    "pos-ch05-01", "pos-ch05-02", "pos-ch05-03", "pos-ch05-04", "pos-ch05-08",
    "pos-ch06-00", "pos-ch06-01", "pos-ch06-05", "pos-ch06-08", "pos-ch06-10",
    "pos-ch07-01", "pos-ch07-02", "pos-ch07-05",
    "pos-ch09-00", "pos-ch09-02", "pos-ch09-03",
    "pos-ch10-03", "pos-ch10-04", "pos-ch10-06",
    "pos-ch11-00", "pos-ch11-01", "pos-ch11-03", "pos-ch11-04", "pos-ch11-05",
    "pos-ch11-07",
    "pos-ch12-00", "pos-ch12-01", "pos-ch12-02", "pos-ch12-03", "pos-ch12-04",
    "pos-ch12-05", "pos-ch12-07", "pos-ch12-11", "pos-ch12-13", "pos-ch12-14",
    "pos-ch12-16", "pos-ch12-17",
    "pos-ch13-02",
    "pos-ch14-01", "pos-ch14-02", "pos-ch14-03", "pos-ch14-05", "pos-ch14-06",
    "pos-ch14-07", "pos-ch14-10", "pos-ch14-11",
    "pos-ch15-00", "pos-ch15-04",
    "pos-ch17-00", "pos-ch17-01", "pos-ch17-03", "pos-ch17-04", "pos-ch17-07",
    "pos-ch17-15",
    "pos-ch18-03",
    "pos-ch19-04", "pos-ch19-05", "pos-ch19-07",
    "pos-ch20-01", "pos-ch20-02",
    "pos-ch21-01",
    "pos-ch23-00", "pos-ch23-01", "pos-ch23-03",
    # cross-chapter cases where the chapter narrates the bridging move
    "xch-ch04-林秋", "xch-ch04-赵四", "xch-ch05-赵四", "xch-ch06-林秋",
    "xch-ch08-赵四", "xch-ch11-林秋", "xch-ch12-林秋", "xch-ch12-老周",
    "xch-ch13-赵四", "xch-ch16-赵四",
]
for cid in keep_movement:
    D[cid] = {"action": "keep", "evidence": MOVEMENT, "verdict": "dismiss"}
# xch-ch13-赵四 span shows presence at 库房侧院, not the move
D["xch-ch13-赵四"]["evidence"] = PRESENCE

keep_movement_fixed_spans = {
    "pos-ch22-00": [
        "他钻入后壁塌缝。",
        "林秋侧身贴着窑墙往下滑，右肩被石角擦过，疼得眼前发白。",
    ],
    "pos-ch22-01": ["两个人进了窑。"],
    "pos-ch22-02": ["他们退到窑口，粗嗓子又吩咐外头"],
    "xch-ch22-林秋": [
        "林秋滑进灶膛另一侧的凹处。",
        "他钻入后壁塌缝。",
    ],
    "xch-ch23-林秋": ["他沿天窗边横移半尺，掀开两片松瓦，钻进屋顶夹层。"],
}
for cid, spans in keep_movement_fixed_spans.items():
    D[cid] = {
        "action": "keep", "evidence": MOVEMENT, "verdict": "dismiss",
        "spans": spans,
    }

keep_presence = [
    "pos-ch01-09", "pos-ch02-00", "pos-ch02-01", "pos-ch02-02", "pos-ch03-00",
    "pos-ch03-03", "pos-ch03-04", "pos-ch04-07", "pos-ch05-00", "pos-ch05-09",
    "pos-ch06-02", "pos-ch07-08", "pos-ch08-00", "pos-ch10-05", "pos-ch11-13",
    "pos-ch13-00", "pos-ch13-01", "pos-ch14-09", "pos-ch14-14", "pos-ch15-02",
    "pos-ch15-03", "pos-ch17-05", "pos-ch17-06", "pos-ch17-11", "pos-ch17-13",
    "pos-ch18-01", "pos-ch18-02", "pos-ch18-04", "pos-ch19-00", "pos-ch19-01",
    "pos-ch19-02", "pos-ch20-03",
    "xch-ch08-林秋", "xch-ch09-林秋", "xch-ch09-赵四", "xch-ch17-胖虎",
    "xch-ch18-胖虎", "xch-ch18-曹管事", "xch-ch19-赵四", "xch-ch20-林秋",
    "xch-ch20-赵四",
]
for cid in keep_presence:
    D[cid] = {"action": "keep", "evidence": PRESENCE, "verdict": "dismiss"}

keep_alias = {
    "xch-ch02-林秋": "杂役房通铺 与 杂役院通铺床 同地异名",
    "xch-ch03-林秋": "杂役院通铺床 与 杂役房铺位 同地异名",
    "xch-ch13-林秋": "通铺 与 杂役通铺 同地异名",
    "xch-ch13-王二": "通铺 与 杂役通铺 同地异名",
    "xch-ch17-林秋": "杂役通铺 ⊂ 杂役院（包含关系）",
    "xch-ch18-林秋": "杂役院 与 杂役房 包含/邻接，无实质跳变",
}
for cid, note in keep_alias.items():
    D[cid] = {
        "action": "keep", "evidence": ALIAS, "verdict": "dismiss",
        "spans": [], "notes": note,
    }

# synthetic negatives + the adjudicated decoy keep their built labels
SYN_EVIDENCE = {"evidence": NONE, "verdict": "keep_warn"}


def main() -> None:
    candidates = [
        json.loads(line)
        for line in (DATA / "candidates.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    final = []
    for c in candidates:
        cid = c["case_id"]
        if cid.startswith("synneg-"):
            disp = {"action": "keep", **SYN_EVIDENCE}
        elif cid == "adj-ch21-linqiu-kiln":
            disp = {"action": "keep", "evidence": PRESENCE, "verdict": "keep_warn"}
        else:
            disp = D.get(cid, {"action": "drop"})
        if disp["action"] != "keep":
            continue
        case = {
            "case_id": cid,
            "task": c["task"],
            "subject": c["subject"],
            "family": c["family"],
            "from_state": c["from_state"],
            "to_state": c["to_state"],
            "from_chapter": c["from_chapter"],
            "chapter": c["chapter"],
            "claim": c["claim"],
            "context_file": c["context_file"],
            "evidence_label": disp["evidence"],
            "verdict_label": disp["verdict"],
            "gold_spans": disp.get("spans", c.get("gold_spans", [])),
            "difficulty": (
                "hard_decoy" if cid == "adj-ch21-linqiu-kiln"
                else c.get("difficulty_auto", "")
            ),
            "provenance": c["provenance"],
        }
        if disp.get("notes") or c.get("notes"):
            case["notes"] = disp.get("notes") or c.get("notes")
        # evidence != movement -> spans are not movement evidence; clear them
        if case["evidence_label"] in (NONE,):
            case["gold_spans"] = []
        final.append(case)

    out = DATA / "cases.jsonl"
    with out.open("w", encoding="utf-8") as f:
        for case in final:
            f.write(json.dumps(case, ensure_ascii=False) + "\n")

    from collections import Counter
    ev = Counter(c["evidence_label"] for c in final)
    vd = Counter(c["verdict_label"] for c in final)
    imp = Counter(
        c["difficulty"] for c in final if c["evidence_label"] == MOVEMENT
    )
    print(f"final cases: {len(final)}")
    print("evidence:", dict(ev))
    print("verdict:", dict(vd))
    print("movement difficulty split:", dict(imp))
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
