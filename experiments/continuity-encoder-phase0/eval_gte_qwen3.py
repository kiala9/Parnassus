import gc
import json
import math
import re
import sys
import time
from pathlib import Path

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")

REPO = Path(__file__).resolve().parents[1]
EXP = REPO / "experiments" / "continuity-encoder-phase0"
DATA = EXP / "data"
SWARM = REPO / "test-fixtures" / ".swarm"
OUT = REPO / ".tmp-archive" / "phase0-gte-qwen3"
SENT_SPLIT = re.compile(r"(?<=[。！？；])|(?=\n)")

MODELS = {
    "gte-mlr-base": {
        "engine": "cross_encoder",
        "name": "Alibaba-NLP/gte-multilingual-reranker-base",
        "trust_remote_code": True,
        "batch_size": 16,
        "prompt": None,
    },
    "qwen3-reranker-0.6b": {
        "engine": "qwen_causal_yesno",
        "name": "Qwen/Qwen3-Reranker-0.6B",
        "trust_remote_code": False,
        "batch_size": 4,
        "prompt": (
            "Given a narrative continuity claim, retrieve passages that directly "
            "support, refute, or verify the claim with span-level textual evidence."
        ),
    },
    "qwen3-reranker-0.6b-continuity": {
        "engine": "qwen_causal_yesno",
        "name": "Qwen/Qwen3-Reranker-0.6B",
        "trust_remote_code": False,
        "batch_size": 4,
        "prompt": "Given a narrative continuity claim, retrieve passages that directly narrate the movement, arrival, departure, or transition needed to verify the claim.",
    },
}

QUERY_MODES = ("transition", "fact_probe", "verify_proxy")


def split_sentences(text: str) -> list[str]:
    return [p.strip() for p in SENT_SPLIT.split(text) if p.strip()]


def windows(text: str, size: int = 2) -> list[str]:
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


def build_query(case: dict, mode: str = "transition") -> str:
    if mode == "transition":
        return (
            f"{case['subject']}从{case['from_state']}移动到{case['to_state']}"
            f"（离开、前往、抵达或进入的过程描写）"
        )
    if mode == "fact_probe":
        return (
            "请在正文中寻找证据支持这个叙事事实："
            f"{case['subject']}从{case['from_state']}移动到{case['to_state']}。"
            "如果正文没有直接证据，应判为无证据。"
        )
    if mode == "verify_proxy":
        return (
            f"修订后验证：原问题是“{case['claim']}”。"
            f"请判断当前文本是否已经补上{case['subject']}从{case['from_state']}到{case['to_state']}的过渡，"
            "并找出证明 fixed 的片段；没有证据则应判 not_fixed 或 uncertain。"
        )
    raise ValueError(f"unknown query mode: {mode}")


def bigrams(s: str) -> list[str]:
    clean = re.sub(r"[（(].*?[）)]", "", s)
    clean = re.sub(r"[、/，,。·\s]", "", clean)
    return [clean[i : i + 2] for i in range(len(clean) - 1)] or ([clean] if clean else [])


def dest_grounded(case: dict, window: str) -> bool:
    toks = bigrams(case["to_state"])
    if not toks:
        return False
    return sum(1 for t in toks if t in window) / len(toks) >= 0.5


def sigmoid(scores: np.ndarray) -> np.ndarray:
    return 1 / (1 + np.exp(-scores))


def auc(scores_pos: np.ndarray, scores_neg: np.ndarray) -> float:
    if len(scores_pos) == 0 or len(scores_neg) == 0:
        return float("nan")
    all_s = np.concatenate([scores_pos, scores_neg])
    ranks = all_s.argsort().argsort() + 1
    r_pos = ranks[: len(scores_pos)].sum()
    n_p, n_n = len(scores_pos), len(scores_neg)
    return float((r_pos - n_p * (n_p + 1) / 2) / (n_p * n_n))


def sweep_tau_hi(scores: np.ndarray, is_dismiss: np.ndarray, target: float):
    order = scores.argsort()[::-1]
    best = None
    tp = fp = 0
    for idx in order:
        if not np.isfinite(scores[idx]):
            break
        if is_dismiss[idx]:
            tp += 1
        else:
            fp += 1
        prec = tp / (tp + fp)
        if prec >= target:
            best = (float(scores[idx]), tp + fp, prec, tp / max(1, int(is_dismiss.sum())))
    return best


class QwenYesNoReranker:
    def __init__(self, model_name: str, instruction: str, device: str):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        self.torch = torch
        self.device = device
        self.instruction = instruction
        self.tokenizer = AutoTokenizer.from_pretrained(model_name, padding_side="left")
        if self.tokenizer.pad_token is None:
            self.tokenizer.pad_token = self.tokenizer.eos_token
        dtype = torch.bfloat16 if device == "cuda" else torch.float32
        self.model = AutoModelForCausalLM.from_pretrained(
            model_name,
            torch_dtype=dtype,
            low_cpu_mem_usage=True,
        ).to(device).eval()
        self.model.config.pad_token_id = self.tokenizer.pad_token_id
        self.token_false_id = self.tokenizer("no", add_special_tokens=False).input_ids[0]
        self.token_true_id = self.tokenizer("yes", add_special_tokens=False).input_ids[0]
        self.max_length = 2048
        self.prefix = (
            "<|im_start|>system\n"
            "Judge whether the Document meets the requirements based on the Query and the Instruct provided. "
            "Note that the answer can only be \"yes\" or \"no\"."
            "<|im_end|>\n<|im_start|>user\n"
        )
        self.suffix = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"
        self.prefix_tokens = self.tokenizer.encode(self.prefix, add_special_tokens=False)
        self.suffix_tokens = self.tokenizer.encode(self.suffix, add_special_tokens=False)

    def _format_pair(self, query: str, doc: str) -> str:
        return f"<Instruct>: {self.instruction}\n<Query>: {query}\n<Document>: {doc}"

    def _process(self, pairs: list[tuple[str, str]]):
        texts = [self._format_pair(query, doc) for query, doc in pairs]
        inputs = self.tokenizer(
            texts,
            padding=False,
            truncation="longest_first",
            return_attention_mask=False,
            max_length=self.max_length - len(self.prefix_tokens) - len(self.suffix_tokens),
        )
        for i, ids in enumerate(inputs["input_ids"]):
            inputs["input_ids"][i] = self.prefix_tokens + ids + self.suffix_tokens
        batch = self.tokenizer.pad(inputs, padding=True, return_tensors="pt")
        return {key: val.to(self.device) for key, val in batch.items()}

    def predict(self, pairs: list[tuple[str, str]], batch_size: int) -> np.ndarray:
        scores = []
        with self.torch.no_grad():
            for start in range(0, len(pairs), batch_size):
                inputs = self._process(pairs[start : start + batch_size])
                logits = self.model(**inputs).logits[:, -1, :]
                true_logits = logits[:, self.token_true_id]
                false_logits = logits[:, self.token_false_id]
                diff = true_logits - false_logits
                scores.extend(diff.detach().float().cpu().numpy().tolist())
        return np.asarray(scores, dtype=np.float64)


def evaluate_model(model_key: str, cases: list[dict], ctx_cache: dict[str, str], query_mode: str) -> dict:
    import torch
    from sentence_transformers import CrossEncoder

    cfg = MODELS[model_key]
    device = "cuda" if torch.cuda.is_available() else "cpu"
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()

    print(f"== load {model_key} ({cfg['name']}) on {device}; query_mode={query_mode} ==", flush=True)
    t_load0 = time.time()
    if cfg["engine"] == "cross_encoder":
        model = CrossEncoder(
            cfg["name"],
            device=device,
            max_length=512,
            trust_remote_code=cfg["trust_remote_code"],
        )
    elif cfg["engine"] == "qwen_causal_yesno":
        model = QwenYesNoReranker(cfg["name"], cfg["prompt"], device)
    else:
        raise ValueError(f"unknown engine: {cfg['engine']}")
    load_s = time.time() - t_load0

    rows = []
    t_eval0 = time.time()
    for i, case in enumerate(cases):
        wins = windows(ctx_cache[case["context_file"]])
        query = build_query(case, query_mode)
        pairs = [(query, w) for w in wins]
        if cfg["engine"] == "cross_encoder":
            scores = model.predict(
                pairs,
                batch_size=cfg["batch_size"],
                show_progress_bar=False,
            )
        else:
            scores = model.predict(pairs, batch_size=cfg["batch_size"])
        scores = np.asarray(scores, dtype=np.float64)
        order = scores.argsort()[::-1][:5]
        top = [
            {
                "window": wins[j],
                "score": float(scores[j]),
                "hit": span_hit(wins[j], case["gold_spans"]),
                "grounded": dest_grounded(case, wins[j]),
            }
            for j in order
        ]
        rows.append({"case_id": case["case_id"], "max_score": float(scores.max()), "top": top})
        if (i + 1) % 20 == 0:
            print(f"  {model_key}/{query_mode}: {i + 1}/{len(cases)}", flush=True)

    eval_s = time.time() - t_eval0
    peak_alloc = peak_reserved = None
    if torch.cuda.is_available():
        peak_alloc = torch.cuda.max_memory_allocated() / (1024**3)
        peak_reserved = torch.cuda.max_memory_reserved() / (1024**3)

    del model
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    return {
        "model_key": model_key,
        "query_mode": query_mode,
        "engine": cfg["engine"],
        "model": cfg["name"],
        "prompt": cfg["prompt"],
        "kind": "cross",
        "max_length": 512 if cfg["engine"] == "cross_encoder" else 2048,
        "batch_size": cfg["batch_size"],
        "load_s": round(load_s, 1),
        "elapsed_s": round(eval_s, 1),
        "per_case_ms": round(eval_s * 1000 / len(cases), 1),
        "cuda_peak_allocated_gib": None if peak_alloc is None else round(peak_alloc, 2),
        "cuda_peak_reserved_gib": None if peak_reserved is None else round(peak_reserved, 2),
        "results": rows,
    }


def summarize(payload: dict, cases: list[dict]) -> dict:
    case_by_id = {c["case_id"]: c for c in cases}
    per_case = {r["case_id"]: r for r in payload["results"]}
    ids = [cid for cid in per_case if cid in case_by_id]
    raw = np.array([per_case[cid]["max_score"] for cid in ids], dtype=np.float64)
    scores = sigmoid(raw)
    is_dismiss = np.array([case_by_id[cid]["verdict_label"] == "dismiss" for cid in ids])
    mov = [
        cid
        for cid in ids
        if case_by_id[cid]["evidence_label"] == "movement_narrated"
        and case_by_id[cid]["gold_spans"]
    ]
    hit1 = np.mean([per_case[cid]["top"][0]["hit"] for cid in mov])
    hit3 = np.mean([any(t["hit"] for t in per_case[cid]["top"][:3]) for cid in mov])
    grounded = np.array([per_case[cid]["top"][0]["grounded"] for cid in ids])
    g_scores = np.where(grounded, scores, -np.inf)
    policy_g = {}
    for target in (0.95, 1.0):
        hi = sweep_tau_hi(g_scores, is_dismiss, target)
        policy_g[str(target)] = None if hi is None else {
            "tau_hi": hi[0],
            "auto_dismiss": hi[1],
            "dismiss_precision": hi[2],
            "dismiss_recall": hi[3],
            "local_final_rate": hi[1] / len(ids),
        }
    decoy = "adj-ch21-linqiu-kiln"
    decoy_score = float(scores[ids.index(decoy)]) if decoy in ids else float("nan")
    decoy_rank = float((scores >= decoy_score).mean()) if decoy in ids else float("nan")
    return {
        "model_key": payload["model_key"],
        "query_mode": payload["query_mode"],
        "engine": payload["engine"],
        "model": payload["model"],
        "prompt": payload["prompt"],
        "n_cases": len(ids),
        "span_hit1_movement": float(hit1),
        "span_hit3_movement": float(hit3),
        "verdict_auc": auc(scores[is_dismiss], scores[~is_dismiss]),
        "decoy_score": decoy_score,
        "decoy_above_share": decoy_rank,
        "grounded_policy": policy_g,
        "per_case_ms": payload["per_case_ms"],
        "load_s": payload["load_s"],
        "cuda_peak_allocated_gib": payload["cuda_peak_allocated_gib"],
        "cuda_peak_reserved_gib": payload["cuda_peak_reserved_gib"],
        "batch_size": payload["batch_size"],
        "max_length": payload["max_length"],
    }


def main() -> None:
    selected = sys.argv[1:] or ["gte-mlr-base", "qwen3-reranker-0.6b"]
    unknown = [m for m in selected if m not in MODELS]
    if unknown:
        raise SystemExit(f"unknown model key(s): {unknown}")
    OUT.mkdir(parents=True, exist_ok=True)

    cases = load_cases()
    ctx_cache = {
        cf: (SWARM / cf).read_text(encoding="utf-8")
        for cf in {c["context_file"] for c in cases}
    }
    summaries = []
    for model_key in selected:
        for query_mode in QUERY_MODES:
            payload = evaluate_model(model_key, cases, ctx_cache, query_mode)
            out_key = f"{model_key}--{query_mode}"
            (OUT / f"{out_key}.json").write_text(
                json.dumps(payload, ensure_ascii=False, indent=1),
                encoding="utf-8",
            )
            summary = summarize(payload, cases)
            summaries.append(summary)
            print(json.dumps(summary, ensure_ascii=False, indent=2), flush=True)

    (OUT / "summary.json").write_text(
        json.dumps(summaries, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    lines = ["# Phase 0 gte vs qwen3 reranker supplement", ""]
    lines.append(
        "| model | query | engine | hit@1 | hit@3 | AUC | grounded @100% auto / recall | decoy score/rank | ms/case | peak alloc/reserved GiB |"
    )
    lines.append("|---|---|---|---:|---:|---:|---|---|---:|---|")
    for s in summaries:
        pol = s["grounded_policy"]["1.0"]
        pol_txt = "none" if pol is None else (
            f"{pol['auto_dismiss']} / {pol['dismiss_recall']:.1%}"
        )
        lines.append(
            f"| {s['model_key']} | {s['query_mode']} | {s['engine']} | {s['span_hit1_movement']:.1%} | "
            f"{s['span_hit3_movement']:.1%} | {s['verdict_auc']:.3f} | {pol_txt} | "
            f"{s['decoy_score']:.3f} / {s['decoy_above_share']:.0%} | "
            f"{s['per_case_ms']:.1f} | {s['cuda_peak_allocated_gib']} / {s['cuda_peak_reserved_gib']} |"
        )
    report = OUT / "report.md"
    report.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines), flush=True)
    print(f"wrote {report}", flush=True)


if __name__ == "__main__":
    main()
