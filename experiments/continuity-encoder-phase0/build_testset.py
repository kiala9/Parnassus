# Phase 0 — continuity discriminator test set builder.
#
# Mines test-fixtures/.swarm archives for transition-adjudication cases:
# given a preflight-style claim "<subject> moved from A (ch M) to B (ch N)",
# decide from chapter text whether the transition is narrated (dismiss the
# warn) or absent (keep it), with an evidence span when present.
#
# Outputs candidates for a manual labeling pass; this script does NOT decide
# final labels for the cross-chapter cases.
import argparse
import json
import random
import re
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

REPO = Path(__file__).resolve().parents[2]
SWARM = REPO / "test-fixtures" / ".swarm"
CHAPTERS = SWARM / "chapters"
OUT_DIR = Path(__file__).resolve().parent / "data"

# Ported from packages/writing-core/src/narrative/predicate-family.ts
# (TRANSITION_PREDICATE_GROUPS, location family). Same .includes() semantics.
L0_TRANSITION_KEYWORDS = [
    # departures
    "告别", "离开", "离去", "走了", "赶往", "奔向", "转移", "撤离",
    # arrivals / entries
    "跨进", "跨入", "走进", "迈入", "步入", "踏入", "闯入", "进去",
    "进入", "来到", "前往", "抵达",
]

# Locations whose extractor value is an inference, not narration.
INFERRED_MARKERS = ("推测", "未知", "隐含", "方向", "或", "经", "（", "推断")

SENT_SPLIT = re.compile(r"(?<=[。！？；])|(?=\n)")


def split_sentences(text: str) -> list[tuple[int, str]]:
    """Return (offset, sentence) pairs, skipping blanks."""
    out = []
    pos = 0
    for part in SENT_SPLIT.split(text):
        if part.strip():
            out.append((pos, part.strip()))
        pos += len(part)
    return out


def loc_tokens(loc: str) -> list[str]:
    """Bigram shingles of a location name for fuzzy text matching."""
    clean = re.sub(r"[（(].*?[）)]", "", loc)
    clean = re.sub(r"[、/，,。·\s]", "", clean)
    return [clean[i : i + 2] for i in range(len(clean) - 1)] or ([clean] if clean else [])


def score_sentence(sent: str, subject: str, to_loc: str) -> float:
    toks = loc_tokens(to_loc)
    if not toks:
        return 0.0
    hit = sum(1 for t in toks if t in sent)
    cover = hit / len(toks)
    bonus = 0.3 if subject in sent else 0.0
    trans = 0.2 if any(k in sent for k in L0_TRANSITION_KEYWORDS) else 0.0
    return cover + bonus + trans


def propose_span(text: str, subject: str, to_loc: str) -> tuple[str, float]:
    sents = split_sentences(text)
    if not sents:
        return "", 0.0
    best_off, best_sent, best_score = 0, "", -1.0
    for off, sent in sents:
        s = score_sentence(sent, subject, to_loc)
        if s > best_score:
            best_off, best_sent, best_score = off, sent, s
    return best_sent, best_score


def has_l0_keyword(span: str) -> bool:
    return any(k in span for k in L0_TRANSITION_KEYWORDS)


def is_inferred(loc: str) -> bool:
    return any(m in loc for m in INFERRED_MARKERS)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    rng = random.Random(args.seed)

    chapters: dict[int, dict] = {}
    for ch_dir in sorted(CHAPTERS.iterdir()):
        ex_p = ch_dir / "extractor.json"
        if not ch_dir.is_dir() or not ex_p.exists():
            continue
        ex = json.loads(ex_p.read_text(encoding="utf-8"))
        chapters[ex["chapter"]] = {
            "dir": ch_dir.name,
            "text": (ch_dir / "text.md").read_text(encoding="utf-8"),
            "moves": ex.get("locationChanges", []),
        }

    cases = []

    # --- 1. within-chapter positives (extractor narrated the move from this text)
    all_locs: set[str] = set()
    for ch, data in chapters.items():
        for mv in data["moves"]:
            if not is_inferred(mv.get("to", "")):
                all_locs.add(mv["to"])
    for ch, data in sorted(chapters.items()):
        seen_pairs = set()
        for i, mv in enumerate(data["moves"]):
            subject, frm, to = mv.get("character", ""), mv.get("from", ""), mv.get("to", "")
            if not subject or is_inferred(frm) or is_inferred(to):
                continue
            key = (subject, to)
            if key in seen_pairs:  # repeated destination in same chapter
                continue
            seen_pairs.add(key)
            span, score = propose_span(data["text"], subject, to)
            cases.append({
                "case_id": f"pos-ch{ch:02d}-{i:02d}",
                "task": "transition_adjudication",
                "subject": subject,
                "family": "location",
                "from_state": frm,
                "to_state": to,
                "from_chapter": ch,
                "chapter": ch,
                "claim": f"{subject} 从 位于{frm}（第{ch}章） 变为 位于{to}（第{ch}章），缺少过渡桥段。",
                "context_file": f"chapters/{data['dir']}/text.md",
                "label_proposed": "has_transition",
                "gold_spans": [span] if span else [],
                "span_score": round(score, 3),
                "difficulty_auto": "explicit" if has_l0_keyword(span) else "implicit",
                "provenance": "extractor.locationChanges",
                "needs_review": score < 0.5,
            })

    # --- 2. cross-chapter cases (real preflight shape; label decided in review)
    prev_loc: dict[str, tuple[int, str]] = {}
    xch_cases = []
    for ch, data in sorted(chapters.items()):
        tr_p = CHAPTERS / data["dir"] / "truth.json"
        truth = json.loads(tr_p.read_text(encoding="utf-8"))
        for c in truth.get("characters", []):
            name, loc = c.get("name"), c.get("currentLocation")
            if not name or not loc:
                continue
            if name in prev_loc:
                p_ch, p_loc = prev_loc[name]
                if p_ch == ch - 1 and p_loc != loc:
                    span, score = propose_span(data["text"], name, loc)
                    xch_cases.append({
                        "case_id": f"xch-ch{ch:02d}-{name}",
                        "task": "transition_adjudication",
                        "subject": name,
                        "family": "location",
                        "from_state": p_loc,
                        "to_state": loc,
                        "from_chapter": p_ch,
                        "chapter": ch,
                        "claim": f"{name} 从 位于{p_loc}（第{p_ch}章） 变为 位于{loc}（第{ch}章），缺少过渡桥段。",
                        "context_file": f"chapters/{data['dir']}/text.md",
                        "label_proposed": "UNREVIEWED",
                        "gold_spans": [span] if span else [],
                        "span_score": round(score, 3),
                        "difficulty_auto": "explicit" if has_l0_keyword(span) else "implicit",
                        "provenance": "cross_chapter_truth",
                        "needs_review": True,
                    })
            prev_loc[name] = (ch, loc)
    cases.extend(xch_cases)

    # --- 3. synthetic hard negatives from positives
    positives = [c for c in cases if c["provenance"] == "extractor.locationChanges"]
    rng.shuffle(positives)
    n_synth = min(30, len(positives) // 2)
    chapter_locs: dict[int, set[str]] = {}
    for ch, data in chapters.items():
        toks = set()
        for mv in data["moves"]:
            for loc in (mv.get("from", ""), mv.get("to", "")):
                if not is_inferred(loc):
                    toks.add(loc)
        chapter_locs[ch] = toks
    made = 0
    for src in positives:
        if made >= n_synth:
            break
        ch = src["chapter"]
        # a location never mentioned in this chapter's moves AND whose tokens
        # don't appear in the chapter text (keeps the negative clean)
        text = chapters[ch]["text"]
        foreign = [
            loc for loc in all_locs
            if loc not in chapter_locs[ch]
            and not any(t in text for t in loc_tokens(loc))
        ]
        if not foreign:
            continue
        fake_to = rng.choice(sorted(foreign))
        cases.append({
            **{k: src[k] for k in (
                "task", "subject", "family", "from_state", "from_chapter",
                "chapter", "context_file",
            )},
            "case_id": f"synneg-{src['case_id']}",
            "to_state": fake_to,
            "claim": f"{src['subject']} 从 位于{src['from_state']}（第{ch}章） 变为 位于{fake_to}（第{ch}章），缺少过渡桥段。",
            "label_proposed": "missing",
            "gold_spans": [],
            "span_score": 0.0,
            "difficulty_auto": "synthetic",
            "provenance": "synthetic_wrong_dest",
            "needs_review": False,
        })
        made += 1

    # --- 4. adjudicated hard case (boss-accepted L2 issue, ch20 -> ch21)
    cases.append({
        "case_id": "adj-ch21-linqiu-kiln",
        "task": "transition_adjudication",
        "subject": "林秋",
        "family": "location",
        "from_state": "七号门外",
        "to_state": "废柴窑",
        "from_chapter": 20,
        "chapter": 21,
        "claim": "林秋 从 位于七号门外（第20章） 变为 位于废柴窑（第21章），缺少过渡桥段。",
        "context_file": "chapters/0021/text.md",
        "label_proposed": "missing",
        "gold_spans": [],
        "span_score": 0.0,
        "difficulty_auto": "hard_implicit_decoy",
        "provenance": "adjudicated_L2_accepted",
        "needs_review": False,
        "notes": "正文有点卯混乱碎片闪回（语义相关诱饵）但无真实转场叙述；boss accepted missing-transition-dianmao-to-chaiyao。",
    })

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_jsonl = OUT_DIR / "candidates.jsonl"
    with out_jsonl.open("w", encoding="utf-8") as f:
        for c in cases:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")

    # review sheet
    review = ["# Phase 0 test set — candidate review sheet", ""]
    for c in cases:
        flag = " ⚠️REVIEW" if c.get("needs_review") else ""
        review.append(
            f"## {c['case_id']} [{c['label_proposed']}] ({c['provenance']}, {c['difficulty_auto']}){flag}"
        )
        review.append(f"- claim: {c['claim']}")
        if c["gold_spans"]:
            review.append(f"- span({c['span_score']}): {c['gold_spans'][0]}")
        review.append("")
    (OUT_DIR / "candidates.review.md").write_text("\n".join(review), encoding="utf-8")

    n_pos = sum(1 for c in cases if c["label_proposed"] == "has_transition")
    n_neg = sum(1 for c in cases if c["label_proposed"] == "missing")
    n_unrev = sum(1 for c in cases if c["label_proposed"] == "UNREVIEWED")
    n_review = sum(1 for c in cases if c.get("needs_review"))
    print(f"cases: {len(cases)}  pos={n_pos} neg={n_neg} unreviewed={n_unrev}  needs_review={n_review}")
    print(f"implicit (auto) among positives: "
          f"{sum(1 for c in cases if c['label_proposed'] == 'has_transition' and c['difficulty_auto'] == 'implicit')}")
    print(f"wrote {out_jsonl}")


if __name__ == "__main__":
    main()
