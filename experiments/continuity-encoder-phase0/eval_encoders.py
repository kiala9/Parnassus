# Phase 0 — zero-shot encoder evaluation over the transition-adjudication set.
#
# For each case: score every sentence window of the chapter against the claim,
# record max score + top-k windows + whether top windows hit the gold span.
# Downstream (report step) sweeps thresholds for calibration / local-final rate.
#
# Models (zero training, per 2026-06-10 ratified Phase 0 scope):
#   bge-m3              bi-encoder dense retrieval        (primary candidate)
#   chinese-roberta-wwm mean-pooled embedding baseline    (distillation target,
#                       zero-shot weakness expected & documented)
#   bge-reranker-v2-m3  cross-encoder relevance           (stretch candidate)
import argparse
import json
import re
import sys
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
SWARM = REPO / "test-fixtures" / ".swarm"
DATA = HERE / "data"
OUT = HERE / "results"

SENT_SPLIT = re.compile(r"(?<=[。！？；])|(?=\n)")


def split_sentences(text: str) -> list[str]:
    return [p.strip() for p in SENT_SPLIT.split(text) if p.strip()]


def windows(text: str, size: int = 2) -> list[str]:
    """Overlapping windows of `size` consecutive sentences."""
    sents = split_sentences(text)
    if len(sents) <= size:
        return ["".join(sents)] if sents else []
    return ["".join(sents[i : i + size]) for i in range(len(sents) - size + 1)]


def span_hit(window: str, gold_spans: list[str]) -> bool:
    for g in gold_spans:
        g = g.strip()
        if not g:
            continue
        if g in window or window in g:
            return True
        # tolerate punctuation drift: 12-char core probe
        core = re.sub(r"[，。！？；：“”\s]", "", g)[:12]
        if core and core in re.sub(r"[，。！？；：“”\s]", "", window):
            return True
    return False


def load_cases() -> list[dict]:
    cases = []
    for line in (DATA / "cases.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            cases.append(json.loads(line))
    return cases


def build_query(case: dict) -> str:
    return (
        f"{case['subject']}从{case['from_state']}移动到{case['to_state']}"
        f"（离开、前往、抵达或进入的过程描写）"
    )


def eval_biencoder(model_name: str, cases: list[dict], ctx_cache: dict) -> list[dict]:
    from sentence_transformers import SentenceTransformer
    import torch

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = SentenceTransformer(model_name, device=device)
    results = []
    emb_cache: dict[str, object] = {}
    for i, case in enumerate(cases):
        text = ctx_cache[case["context_file"]]
        wins = windows(text)
        if case["context_file"] not in emb_cache:
            emb_cache[case["context_file"]] = model.encode(
                wins, normalize_embeddings=True, show_progress_bar=False
            )
        w_emb = emb_cache[case["context_file"]]
        q_emb = model.encode([build_query(case)], normalize_embeddings=True)
        sims = (w_emb @ q_emb.T).ravel()
        order = sims.argsort()[::-1][:5]
        top = [
            {"window": wins[j], "score": float(sims[j]), "hit": span_hit(wins[j], case["gold_spans"])}
            for j in order
        ]
        results.append({
            "case_id": case["case_id"],
            "max_score": float(sims.max()),
            "top": top,
        })
        if (i + 1) % 40 == 0:
            print(f"  {model_name}: {i + 1}/{len(cases)}")
    return results


def eval_crossencoder(
    model_name: str, cases: list[dict], ctx_cache: dict, trust_remote_code: bool = False
) -> list[dict]:
    from sentence_transformers import CrossEncoder
    import torch

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = CrossEncoder(
        model_name, device=device, max_length=512, trust_remote_code=trust_remote_code
    )
    results = []
    for i, case in enumerate(cases):
        text = ctx_cache[case["context_file"]]
        wins = windows(text)
        query = build_query(case)
        scores = model.predict([(query, w) for w in wins], show_progress_bar=False)
        order = scores.argsort()[::-1][:5]
        top = [
            {"window": wins[j], "score": float(scores[j]), "hit": span_hit(wins[j], case["gold_spans"])}
            for j in order
        ]
        results.append({
            "case_id": case["case_id"],
            "max_score": float(scores.max()),
            "top": top,
        })
        if (i + 1) % 20 == 0:
            print(f"  {model_name}: {i + 1}/{len(cases)}")
    return results


MODELS = {
    "bge-m3": ("BAAI/bge-m3", "bi", False),
    "roberta-wwm": ("hfl/chinese-roberta-wwm-ext", "bi", False),
    "bge-reranker-v2-m3": ("BAAI/bge-reranker-v2-m3", "cross", False),
    # smaller reranker tier (~280-306M)
    "bge-reranker-base": ("BAAI/bge-reranker-base", "cross", False),
    "bce-reranker-base": ("maidalun1020/bce-reranker-base_v1", "cross", False),
    "gte-mlr-base": ("Alibaba-NLP/gte-multilingual-reranker-base", "cross", True),
    # smallest multilingual cross-encoder (~118M)
    "mminilm-l12": ("cross-encoder/mmarco-mMiniLMv2-L12-H384-v1", "cross", False),
}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", nargs="+", default=list(MODELS), choices=list(MODELS))
    args = parser.parse_args()

    cases = load_cases()
    ctx_cache = {
        cf: (SWARM / cf).read_text(encoding="utf-8")
        for cf in {c["context_file"] for c in cases}
    }
    print(f"{len(cases)} cases, {len(ctx_cache)} chapters")

    OUT.mkdir(exist_ok=True)
    for key in args.models:
        name, kind, trc = MODELS[key]
        print(f"== {key} ({name}) ==")
        t0 = time.time()
        if kind == "bi":
            results = eval_biencoder(name, cases, ctx_cache)
        else:
            results = eval_crossencoder(name, cases, ctx_cache, trust_remote_code=trc)
        dt = time.time() - t0
        payload = {
            "model": name,
            "kind": kind,
            "elapsed_s": round(dt, 1),
            "per_case_ms": round(dt * 1000 / len(cases), 1),
            "results": results,
        }
        out_p = OUT / f"{key}.json"
        out_p.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"  done in {dt:.1f}s -> {out_p}")


if __name__ == "__main__":
    main()
