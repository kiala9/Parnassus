# Phase 0 — calibration / local-final-rate analysis over eval_encoders.py output.
#
# Per model:
#   span retrieval   hit@1 / hit@3 on movement_narrated cases
#   verdict AUC      max_score separating dismiss vs keep_warn
#   calibration      score deciles -> empirical dismiss precision (+ PNG curve)
#   two-speed policy 销 warn 顶格 (dismiss precision target) + 保 warn 低门槛:
#                    tau_hi = min score with dismiss-precision >= target
#                    tau_lo = max score with keep-precision >= target
#                    local-final rate = share of cases outside (tau_lo, tau_hi)
import json
import sys
from pathlib import Path

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
RESULTS = HERE / "results"
REPORT = HERE / "report"

PRECISION_TARGETS = [0.90, 0.95]


def load_cases() -> dict[str, dict]:
    cases = {}
    for line in (DATA / "cases.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            c = json.loads(line)
            cases[c["case_id"]] = c
    return cases


def auc(scores_pos: np.ndarray, scores_neg: np.ndarray) -> float:
    """Rank-based AUC: P(score_pos > score_neg)."""
    if len(scores_pos) == 0 or len(scores_neg) == 0:
        return float("nan")
    all_s = np.concatenate([scores_pos, scores_neg])
    ranks = all_s.argsort().argsort() + 1
    r_pos = ranks[: len(scores_pos)].sum()
    n_p, n_n = len(scores_pos), len(scores_neg)
    return float((r_pos - n_p * (n_p + 1) / 2) / (n_p * n_n))


def sweep_tau_hi(scores: np.ndarray, is_dismiss: np.ndarray, target: float):
    """Lowest threshold whose dismiss precision >= target; returns (tau, n_auto, prec, recall)."""
    order = scores.argsort()[::-1]
    best = None
    tp = fp = 0
    for idx in order:
        if not np.isfinite(scores[idx]):  # masked out (e.g. failed grounding)
            break
        if is_dismiss[idx]:
            tp += 1
        else:
            fp += 1
        prec = tp / (tp + fp)
        if prec >= target:
            best = (float(scores[idx]), tp + fp, prec, tp / max(1, int(is_dismiss.sum())))
    return best  # None if never reaches target


def sweep_tau_lo(scores: np.ndarray, is_keep: np.ndarray, target: float):
    """Highest threshold below which keep precision >= target."""
    order = scores.argsort()
    best = None
    tp = fp = 0
    for idx in order:
        if is_keep[idx]:
            tp += 1
        else:
            fp += 1
        prec = tp / (tp + fp)
        if prec >= target:
            best = (float(scores[idx]), tp + fp, prec, tp / max(1, int(is_keep.sum())))
    return best


def normalize(scores: np.ndarray, kind: str) -> np.ndarray:
    if kind == "cross":  # reranker logits -> sigmoid
        return 1 / (1 + np.exp(-scores))
    return scores  # cosine already in [-1, 1]


import re as _re


def _bigrams(s: str) -> list[str]:
    clean = _re.sub(r"[（(].*?[）)]", "", s)
    clean = _re.sub(r"[、/，,。·\s]", "", clean)
    return [clean[i : i + 2] for i in range(len(clean) - 1)] or ([clean] if clean else [])


def dest_grounded(case: dict, window: str) -> bool:
    """Deterministic post-filter: top window must actually mention the claimed
    destination (>=50% bigram coverage). Operationalizes span-citation audit."""
    toks = _bigrams(case["to_state"])
    if not toks:
        return False
    return sum(1 for t in toks if t in window) / len(toks) >= 0.5


def main() -> None:
    cases = load_cases()
    REPORT.mkdir(exist_ok=True)
    lines = ["# Phase 0 — zero-shot encoder calibration report", ""]
    summary_rows = []

    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(7, 5))
        have_plt = True
    except Exception:
        have_plt = False

    for res_p in sorted(RESULTS.glob("*.json")):
        payload = json.loads(res_p.read_text(encoding="utf-8"))
        model_key = res_p.stem
        per_case = {r["case_id"]: r for r in payload["results"]}
        ids = [cid for cid in per_case if cid in cases]

        raw = np.array([per_case[cid]["max_score"] for cid in ids])
        scores = normalize(raw, payload["kind"])
        is_dismiss = np.array([cases[cid]["verdict_label"] == "dismiss" for cid in ids])
        is_keep = ~is_dismiss

        # --- span retrieval on movement cases
        mov = [cid for cid in ids if cases[cid]["evidence_label"] == "movement_narrated" and cases[cid]["gold_spans"]]
        hit1 = np.mean([per_case[cid]["top"][0]["hit"] for cid in mov])
        hit3 = np.mean([any(t["hit"] for t in per_case[cid]["top"][:3]) for cid in mov])
        # implicit-only subset
        mov_imp = [cid for cid in mov if cases[cid].get("difficulty") == "implicit"]
        hit1_imp = np.mean([per_case[cid]["top"][0]["hit"] for cid in mov_imp]) if mov_imp else float("nan")

        # --- verdict AUC
        verdict_auc = auc(scores[is_dismiss], scores[is_keep])

        # --- per-evidence-class mean scores
        cls_means = {}
        for cls in ("movement_narrated", "presence_only", "alias_same_place", "none"):
            sel = np.array([cases[cid]["evidence_label"] == cls for cid in ids])
            cls_means[cls] = float(scores[sel].mean()) if sel.any() else float("nan")

        # --- decoy case
        decoy = next((cid for cid in ids if cid == "adj-ch21-linqiu-kiln"), None)
        decoy_score = float(scores[ids.index(decoy)]) if decoy else float("nan")
        decoy_rank = float((scores >= decoy_score).mean()) if decoy else float("nan")

        # --- calibration bins
        bins = np.quantile(scores, np.linspace(0, 1, 11))
        calib = []
        for lo, hi in zip(bins[:-1], bins[1:]):
            sel = (scores >= lo) & (scores <= hi)
            if sel.sum() == 0:
                continue
            calib.append((float(lo), float(hi), int(sel.sum()), float(is_dismiss[sel].mean())))

        # --- two-speed policy
        policy = {}
        for target in PRECISION_TARGETS:
            hi = sweep_tau_hi(scores, is_dismiss, target)
            lo = sweep_tau_lo(scores, is_keep, target)
            n = len(ids)
            n_hi = hi[1] if hi else 0
            n_lo = lo[1] if lo else 0
            policy[target] = {
                "tau_hi": hi[0] if hi else None,
                "auto_dismiss": n_hi,
                "dismiss_precision": hi[2] if hi else None,
                "dismiss_recall": hi[3] if hi else None,
                "tau_lo": lo[0] if lo else None,
                "auto_keep": n_lo,
                "keep_precision": lo[2] if lo else None,
                "keep_recall": lo[3] if lo else None,
                "local_final_rate": (n_hi + n_lo) / n,
                "escalate_rate": 1 - (n_hi + n_lo) / n,
            }

        # --- two-speed policy + deterministic destination-grounding post-filter
        grounded = np.array([
            dest_grounded(cases[cid], per_case[cid]["top"][0]["window"]) for cid in ids
        ])
        g_scores = np.where(grounded, scores, -np.inf)
        policy_g = {}
        for target in PRECISION_TARGETS:
            hi = sweep_tau_hi(g_scores, is_dismiss, target)
            n = len(ids)
            n_hi = hi[1] if hi else 0
            policy_g[target] = {
                "tau_hi": hi[0] if hi else None,
                "auto_dismiss": n_hi,
                "dismiss_precision": hi[2] if hi else None,
                "dismiss_recall": hi[3] if hi else None,
                "local_final_rate": n_hi / n,
            }

        # --- audit: of auto-dismissed movement-evidence cases, top-1 span hit share
        if policy[0.95]["tau_hi"] is not None:
            tau = policy[0.95]["tau_hi"]
            auto_ids = [cid for cid, s in zip(ids, scores) if s >= tau]
            auto_mov = [cid for cid in auto_ids if cid in mov]
            audit_hit = (
                np.mean([per_case[cid]["top"][0]["hit"] for cid in auto_mov])
                if auto_mov else float("nan")
            )
        else:
            audit_hit = float("nan")

        lines += [
            f"## {model_key}  (`{payload['model']}`, {payload['kind']}-encoder, {payload['per_case_ms']} ms/case)",
            "",
            f"- span hit@1 (movement, n={len(mov)}): **{hit1:.2%}**  · hit@3: {hit3:.2%}  · implicit-only hit@1 (n={len(mov_imp)}): {hit1_imp:.2%}",
            f"- verdict AUC (dismiss vs keep_warn): **{verdict_auc:.3f}**",
            f"- mean score by evidence class: movement {cls_means['movement_narrated']:.3f} · presence {cls_means['presence_only']:.3f} · alias {cls_means['alias_same_place']:.3f} · none {cls_means['none']:.3f}",
            f"- ch20→21 decoy case score: {decoy_score:.3f} (above {decoy_rank:.0%} of all cases — lower is better)",
            "",
            "| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |",
            "|---|---|---|---|---|---|---|---|---|---|",
        ]
        def fmt(v, pct=False):
            if v is None:
                return "—"
            return f"{v:.2%}" if pct else f"{v:.3f}"

        for target, p in policy.items():
            lines.append(
                f"| {target:.0%} | {fmt(p['tau_hi'])} | {p['auto_dismiss']} | "
                f"{fmt(p['dismiss_precision'], True)} | {fmt(p['dismiss_recall'], True)} | "
                f"{fmt(p['tau_lo'])} | {p['auto_keep']} | {fmt(p['keep_precision'], True)} | "
                f"{p['local_final_rate']:.2%} | {p['escalate_rate']:.2%} |"
            )
        lines += [
            "",
            "with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):",
            "",
            "| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |",
            "|---|---|---|---|---|---|",
        ]
        for target, p in policy_g.items():
            lines.append(
                f"| {target:.0%} | {fmt(p['tau_hi'])} | {p['auto_dismiss']} | "
                f"{fmt(p['dismiss_precision'], True)} | {fmt(p['dismiss_recall'], True)} | "
                f"{p['local_final_rate']:.2%} |"
            )
        lines += [
            "",
            f"- auditability: top-1 gold-span hit among auto-销 movement cases @95% = {audit_hit:.2%}",
            "",
            "calibration bins (score range → n, dismiss share):",
            "",
        ]
        for lo_, hi_, n_, share in calib:
            lines.append(f"- [{lo_:.3f}, {hi_:.3f}]  n={n_:>3}  dismiss={share:.2%}")
        lines.append("")

        summary_rows.append((model_key, hit1, verdict_auc, policy[0.95]["local_final_rate"], payload["per_case_ms"]))

        if have_plt:
            xs = [(lo_ + hi_) / 2 for lo_, hi_, _, _ in calib]
            ys = [share for _, _, _, share in calib]
            ax.plot(xs, ys, marker="o", label=model_key)

    if have_plt:
        ax.set_xlabel("max window score (normalized)")
        ax.set_ylabel("empirical dismiss precision")
        ax.set_title("Phase 0 calibration: score vs dismiss share")
        ax.legend()
        ax.grid(alpha=0.3)
        fig.tight_layout()
        fig.savefig(REPORT / "calibration.png", dpi=130)
        lines.append(f"![calibration](calibration.png)")

    lines += [
        "",
        "## summary",
        "",
        "| model | span hit@1 | verdict AUC | 本地终局率@95% | ms/case |",
        "|---|---|---|---|---|",
    ]
    for row in summary_rows:
        lines.append(f"| {row[0]} | {row[1]:.2%} | {row[2]:.3f} | {row[3]:.2%} | {row[4]} |")

    out = REPORT / "phase0-report.md"
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
