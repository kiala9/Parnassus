# Phase 0 — int8 quantization accounting for the two retained rerankers.
#
# Pipeline per model:
#   1. export ONNX fp32 (optimum)            -> models/<key>-onnx/
#   2. dynamic int8 quantization             -> models/<key>-int8/
#   3. rescore the 171-case set on both      -> results/<key>-onnx.json / <key>-int8.json
#   4. drift accounting vs torch fp32        -> report/quant-drift.md
#   5. top-3 CPU latency (4 threads)
#
# ONNX binaries stay out of git (see .gitignore); results + report go in.
import json
import re
import sys
import time
from pathlib import Path

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
SWARM = REPO / "test-fixtures" / ".swarm"
DATA = HERE / "data"
RESULTS = HERE / "results"
REPORT = HERE / "report"
MODELS_DIR = HERE / "models"

CANDIDATES = {
    "bge-reranker-base": "BAAI/bge-reranker-base",
    "mminilm-l12": "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1",
}

SENT_SPLIT = re.compile(r"(?<=[。！？；])|(?=\n)")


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
    return [
        json.loads(line)
        for line in (DATA / "cases.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]


def build_query(case: dict) -> str:
    return (
        f"{case['subject']}从{case['from_state']}移动到{case['to_state']}"
        f"（离开、前往、抵达或进入的过程描写）"
    )


def export_and_quantize(key: str, model_id: str) -> tuple[Path, Path]:
    from optimum.onnxruntime import ORTModelForSequenceClassification, ORTQuantizer
    from optimum.onnxruntime.configuration import AutoQuantizationConfig
    from transformers import AutoTokenizer

    fp32_dir = MODELS_DIR / f"{key}-onnx"
    int8_dir = MODELS_DIR / f"{key}-int8"
    if not (fp32_dir / "model.onnx").exists():
        print(f"  exporting {model_id} -> {fp32_dir}")
        model = ORTModelForSequenceClassification.from_pretrained(model_id, export=True)
        model.save_pretrained(fp32_dir)
        AutoTokenizer.from_pretrained(model_id).save_pretrained(fp32_dir)
    if not list(int8_dir.glob("*.onnx")):
        print(f"  quantizing -> {int8_dir}")
        quantizer = ORTQuantizer.from_pretrained(fp32_dir)
        qconfig = AutoQuantizationConfig.avx2(is_static=False, per_channel=True)
        quantizer.quantize(save_dir=int8_dir, quantization_config=qconfig)
        AutoTokenizer.from_pretrained(fp32_dir).save_pretrained(int8_dir)
    return fp32_dir, int8_dir


class OnnxScorer:
    def __init__(self, model_dir: Path, threads: int = 4):
        import onnxruntime as ort
        from transformers import AutoTokenizer

        onnx_files = sorted(model_dir.glob("*.onnx"))
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        self.sess = ort.InferenceSession(
            str(onnx_files[0]), opts, providers=["CPUExecutionProvider"]
        )
        self.tok = AutoTokenizer.from_pretrained(model_dir)
        self.input_names = {i.name for i in self.sess.get_inputs()}

    def score(self, query: str, texts: list[str], batch_size: int = 16) -> np.ndarray:
        out = []
        for i in range(0, len(texts), batch_size):
            chunk = texts[i : i + batch_size]
            enc = self.tok(
                [query] * len(chunk), chunk,
                truncation=True, max_length=512, padding=True, return_tensors="np",
            )
            feed = {k: v for k, v in enc.items() if k in self.input_names}
            logits = self.sess.run(None, feed)[0]
            out.append(logits.reshape(len(chunk), -1)[:, 0])
        return np.concatenate(out)


def eval_onnx(key: str, model_dir: Path, tag: str, cases: list[dict], ctx_cache: dict) -> Path:
    out_p = RESULTS / f"{key}-{tag}.json"
    if out_p.exists():
        print(f"  {out_p.name} exists, skip")
        return out_p
    scorer = OnnxScorer(model_dir)
    results = []
    t0 = time.time()
    for i, case in enumerate(cases):
        wins = windows(ctx_cache[case["context_file"]])
        scores = scorer.score(build_query(case), wins)
        order = scores.argsort()[::-1][:5]
        top = [
            {"window": wins[j], "score": float(scores[j]), "hit": span_hit(wins[j], case["gold_spans"])}
            for j in order
        ]
        results.append({"case_id": case["case_id"], "max_score": float(scores.max()), "top": top})
        if (i + 1) % 40 == 0:
            print(f"  {key}-{tag}: {i + 1}/{len(cases)}")
    dt = time.time() - t0
    payload = {
        "model": f"{key} ({tag})", "kind": "cross",
        "elapsed_s": round(dt, 1), "per_case_ms": round(dt * 1000 / len(cases), 1),
        "results": results,
    }
    out_p.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"  {key}-{tag} done in {dt:.1f}s")
    return out_p


def latency_top3(model_dir: Path) -> float:
    text = (SWARM / "chapters/0021/text.md").read_text(encoding="utf-8")
    top3 = windows(text)[:3]
    query = "林秋从七号门外移动到废柴窑（离开、前往、抵达或进入的过程描写）"
    scorer = OnnxScorer(model_dir)
    scorer.score(query, top3)  # warmup
    t0 = time.perf_counter()
    for _ in range(5):
        scorer.score(query, top3)
    return (time.perf_counter() - t0) / 5 * 1000


def sigmoid(x):
    return 1 / (1 + np.exp(-x))


def drift_account(key: str, cases: list[dict]) -> list[str]:
    """Compare torch-fp32 / onnx-fp32 / onnx-int8 per-case scores + policy flips."""
    case_by_id = {c["case_id"]: c for c in cases}
    tracks = {}
    for tag, fname in [("torch", f"{key}.json"), ("onnx", f"{key}-onnx.json"), ("int8", f"{key}-int8.json")]:
        payload = json.loads((RESULTS / fname).read_text(encoding="utf-8"))
        tracks[tag] = {r["case_id"]: r for r in payload["results"]}
    ids = sorted(tracks["torch"])
    lines = [f"### {key}", ""]
    for a, b in [("torch", "onnx"), ("onnx", "int8"), ("torch", "int8")]:
        sa = np.array([tracks[a][i]["max_score"] for i in ids])
        sb = np.array([tracks[b][i]["max_score"] for i in ids])
        d = np.abs(sa - sb)
        # probability-space drift (what thresholds actually see)
        dp = np.abs(sigmoid(sa) - sigmoid(sb))
        top1_same = np.mean([
            tracks[a][i]["top"][0]["window"] == tracks[b][i]["top"][0]["window"] for i in ids
        ])
        top3_overlap = np.mean([
            len({t["window"] for t in tracks[a][i]["top"][:3]}
                & {t["window"] for t in tracks[b][i]["top"][:3]}) / 3
            for i in ids
        ])
        lines.append(
            f"- {a}→{b}: logit Δ mean {d.mean():.4f} / max {d.max():.4f} · "
            f"prob Δ mean {dp.mean():.4f} / max {dp.max():.4f} · "
            f"top-1 一致 {top1_same:.1%} · top-3 重合 {top3_overlap:.1%}"
        )
    # task metric deltas: hit@1 on movement cases
    mov = [i for i in ids if case_by_id[i]["evidence_label"] == "movement_narrated" and case_by_id[i]["gold_spans"]]
    for tag in ("torch", "onnx", "int8"):
        h1 = np.mean([tracks[tag][i]["top"][0]["hit"] for i in mov])
        lines.append(f"- hit@1 (movement, {tag}): {h1:.2%}")
    lines.append("")
    return lines


def main() -> None:
    cases = load_cases()
    ctx_cache = {
        cf: (SWARM / cf).read_text(encoding="utf-8")
        for cf in {c["context_file"] for c in cases}
    }
    MODELS_DIR.mkdir(exist_ok=True)
    report_lines = ["# Phase 0 — int8 quantization drift accounting", ""]
    for key, model_id in CANDIDATES.items():
        print(f"== {key} ==")
        fp32_dir, int8_dir = export_and_quantize(key, model_id)
        eval_onnx(key, fp32_dir, "onnx", cases, ctx_cache)
        eval_onnx(key, int8_dir, "int8", cases, ctx_cache)
        report_lines += drift_account(key, cases)
        ms_fp32 = latency_top3(fp32_dir)
        ms_int8 = latency_top3(int8_dir)
        size_fp32 = sum(f.stat().st_size for f in fp32_dir.glob("*.onnx*")) / 1e6
        size_int8 = sum(f.stat().st_size for f in int8_dir.glob("*.onnx*")) / 1e6
        report_lines += [
            f"- latency top-3 (CPU 4t): onnx-fp32 {ms_fp32:.0f} ms · onnx-int8 {ms_int8:.0f} ms",
            f"- disk: onnx-fp32 {size_fp32:.0f} MB · onnx-int8 {size_int8:.0f} MB",
            "",
        ]
    out = REPORT / "quant-drift.md"
    out.write_text("\n".join(report_lines), encoding="utf-8")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
