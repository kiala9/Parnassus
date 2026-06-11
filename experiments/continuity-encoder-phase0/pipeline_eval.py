# Phase 0 — pipeline-shape evaluation: lexical-prefilter -> int8 rerank
# vs the full-scan numbers, answering "is reranker-only enough (no dense)?"
#
# Production sketch under test: candidate windows = windows mentioning any
# bigram of the claimed destination (the auto-dismiss channel requires
# destination grounding on top-1 anyway, so this is the minimal sufficient
# candidate set); rerank only those with the int8 model.
#
# Also quantifies the ceiling: movement cases whose gold span never mentions
# the destination (alias / pronoun reference) are unreachable by this
# pipeline by construction — they escalate, costing recall not precision.
import json
import re
import sys
import time
from pathlib import Path

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from quantize_and_eval import (  # noqa: E402
    OnnxScorer, build_query, load_cases, span_hit, windows, REPO, SWARM,
)

RESULTS = HERE / "results"
REPORT = HERE / "report"
MODELS_DIR = HERE / "models"


def bigrams(s: str) -> list[str]:
    clean = re.sub(r"[（(].*?[）)]", "", s)
    clean = re.sub(r"[、/，,。·\s]", "", clean)
    return [clean[i : i + 2] for i in range(len(clean) - 1)] or ([clean] if clean else [])


def dest_coverage(window: str, to_state: str) -> float:
    toks = bigrams(to_state)
    if not toks:
        return 0.0
    return sum(1 for t in toks if t in window) / len(toks)


def sigmoid(x):
    return 1 / (1 + np.exp(-x))


def sweep_recall_at_precision(scores, is_dismiss, grounded, target=0.95):
    """Auto-dismiss channel: grounded cases ranked by score; find best recall
    with precision >= target. Returns (n_auto, precision, recall)."""
    order = np.argsort(scores)[::-1]
    best = (0, 1.0, 0.0)
    tp = fp = 0
    n_dismiss = max(1, int(is_dismiss.sum()))
    for idx in order:
        if not grounded[idx] or not np.isfinite(scores[idx]):
            continue
        if is_dismiss[idx]:
            tp += 1
        else:
            fp += 1
        prec = tp / (tp + fp)
        if prec >= target:
            best = (tp + fp, prec, tp / n_dismiss)
    return best


def auc(scores_pos, scores_neg):
    if len(scores_pos) == 0 or len(scores_neg) == 0:
        return float("nan")
    all_s = np.concatenate([scores_pos, scores_neg])
    ranks = all_s.argsort().argsort() + 1
    r_pos = ranks[: len(scores_pos)].sum()
    n_p, n_n = len(scores_pos), len(scores_neg)
    return float((r_pos - n_p * (n_p + 1) / 2) / (n_p * n_n))


def run_pipeline(model_key: str, cases, ctx_cache):
    scorer = OnnxScorer(MODELS_DIR / f"{model_key}-int8")
    rows = []
    t_total = 0.0
    for case in cases:
        wins = windows(ctx_cache[case["context_file"]])
        cand_idx = [i for i, w in enumerate(wins) if dest_coverage(w, case["to_state"]) > 0]
        cands = [wins[i] for i in cand_idx]
        t0 = time.perf_counter()
        if cands:
            scores = scorer.score(build_query(case), cands)
        else:
            scores = np.array([])
        dt = time.perf_counter() - t0
        t_total += dt
        if len(scores):
            order = scores.argsort()[::-1]
            top1 = cands[order[0]]
            max_score = float(scores.max())
            top1_grounded = dest_coverage(top1, case["to_state"]) >= 0.5
            top1_hit = span_hit(top1, case["gold_spans"])
            top3_hit = any(span_hit(cands[j], case["gold_spans"]) for j in order[:3])
        else:
            top1, max_score, top1_grounded, top1_hit, top3_hit = None, -np.inf, False, False, False
        # ceiling: does any candidate window contain the gold span?
        gold_reachable = any(span_hit(c, case["gold_spans"]) for c in cands) if case["gold_spans"] else None
        rows.append({
            "case_id": case["case_id"],
            "n_windows": len(wins),
            "n_candidates": len(cands),
            "max_score": max_score,
            "top1_grounded": top1_grounded,
            "top1_hit": top1_hit,
            "top3_hit": top3_hit,
            "gold_reachable": gold_reachable,
            "latency_ms": dt * 1000,
        })
    return rows, t_total


def main() -> None:
    cases = load_cases()
    case_by_id = {c["case_id"]: c for c in cases}
    ctx_cache = {
        cf: (SWARM / cf).read_text(encoding="utf-8")
        for cf in {c["context_file"] for c in cases}
    }
    lines = ["# Phase 0 — pipeline eval: lexical prefilter -> int8 rerank", ""]

    for model_key in ("mminilm-l12", "bge-reranker-base"):
        rows, t_total = run_pipeline(model_key, cases, ctx_cache)
        by_id = {r["case_id"]: r for r in rows}
        ids = [r["case_id"] for r in rows]
        scores = np.array([by_id[i]["max_score"] for i in ids])
        is_dismiss = np.array([case_by_id[i]["verdict_label"] == "dismiss" for i in ids])
        grounded = np.array([by_id[i]["top1_grounded"] for i in ids])

        mov = [i for i in ids if case_by_id[i]["evidence_label"] == "movement_narrated" and case_by_id[i]["gold_spans"]]
        hit1 = np.mean([by_id[i]["top1_hit"] for i in mov])
        hit3 = np.mean([by_id[i]["top3_hit"] for i in mov])
        unreachable = [i for i in mov if not by_id[i]["gold_reachable"]]

        finite = np.isfinite(scores)
        auc_v = auc(scores[finite & is_dismiss], scores[finite & ~is_dismiss]) if finite.any() else float("nan")
        n_auto, prec, recall = sweep_recall_at_precision(scores, is_dismiss, grounded, 0.95)

        n_cand = np.array([by_id[i]["n_candidates"] for i in ids])
        n_win = np.array([by_id[i]["n_windows"] for i in ids])
        lat = np.array([by_id[i]["latency_ms"] for i in ids])

        # full-scan int8 reference
        ref = json.loads((RESULTS / f"{model_key}-int8.json").read_text(encoding="utf-8"))
        ref_by_id = {r["case_id"]: r for r in ref["results"]}
        ref_hit1 = np.mean([ref_by_id[i]["top"][0]["hit"] for i in mov])
        # full-scan top-1 agreement with pipeline top-1 verdict path
        same_top1 = np.mean([
            bool(by_id[i]["n_candidates"])
            and ref_by_id[i]["top"][0]["window"] == (
                None if not by_id[i]["n_candidates"] else None
            ) is not None  # placeholder, computed below differently
            for i in ids
        ])

        lines += [
            f"## {model_key}-int8 · 词法预筛 → rerank",
            "",
            f"- 候选窗：mean {n_cand.mean():.1f} / median {np.median(n_cand):.0f} / max {n_cand.max()}（全章 mean {n_win.mean():.0f} 窗，预筛压缩 {n_win.mean()/max(n_cand.mean(),0.01):.0f}×）",
            f"- 零候选直接保/升级的 case：{int((n_cand == 0).sum())}/{len(ids)}",
            f"- span hit@1（movement, n={len(mov)}）：管线 {hit1:.2%} vs 全扫 {ref_hit1:.2%}",
            f"- span hit@3：{hit3:.2%}",
            f"- 天花板：gold span 不含目的地 token、词法预筛永远够不到的 movement case：{len(unreachable)}/{len(mov)}（{len(unreachable)/len(mov):.1%}）",
            f"- AUC（有候选的 case）：{auc_v:.3f}",
            f"- 锚定 + 95% 精度档：auto-销 {n_auto} 例 · 销-prec {prec:.2%} · 销-recall {recall:.2%}",
            f"- 单 claim 延迟：mean {lat.mean():.0f} ms / p95 {np.percentile(lat, 95):.0f} ms（全扫 int8 对照 {ref['per_case_ms']:.0f} ms）",
            "",
        ]
        if unreachable:
            lines.append("  unreachable 明细：")
            for i in unreachable:
                c = case_by_id[i]
                lines.append(f"  - {i}: {c['claim'][:60]} | gold: {c['gold_spans'][0][:50]}")
            lines.append("")

    out = REPORT / "pipeline-eval.md"
    out.write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
