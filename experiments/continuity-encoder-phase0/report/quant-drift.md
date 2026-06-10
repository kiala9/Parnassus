# Phase 0 — int8 quantization drift accounting

### bge-reranker-base

- torch→onnx: logit Δ mean 2.7285 / max 5.5178 · prob Δ mean 0.2391 / max 0.2678 · top-1 一致 100.0% · top-3 重合 100.0%
- onnx→int8: logit Δ mean 0.3421 / max 1.9782 · prob Δ mean 0.0146 / max 0.3063 · top-1 一致 71.3% · top-3 重合 76.0%
- torch→int8: logit Δ mean 2.7133 / max 5.4959 · prob Δ mean 0.2347 / max 0.2678 · top-1 一致 71.3% · top-3 重合 76.0%
- hit@1 (movement, torch): 60.87%
- hit@1 (movement, onnx): 60.87%
- hit@1 (movement, int8): 55.43%

- latency top-3 (CPU 4t): onnx-fp32 179 ms · onnx-int8 51 ms
- disk: onnx-fp32 1112 MB · onnx-int8 279 MB

### mminilm-l12

- torch→onnx: logit Δ mean 0.0000 / max 0.0000 · prob Δ mean 0.0000 / max 0.0000 · top-1 一致 100.0% · top-3 重合 100.0%
- onnx→int8: logit Δ mean 0.2397 / max 0.7402 · prob Δ mean 0.0254 / max 0.1290 · top-1 一致 83.6% · top-3 重合 88.9%
- torch→int8: logit Δ mean 0.2397 / max 0.7402 · prob Δ mean 0.0254 / max 0.1290 · top-1 一致 83.6% · top-3 重合 88.9%
- hit@1 (movement, torch): 57.61%
- hit@1 (movement, onnx): 57.61%
- hit@1 (movement, int8): 58.70%

- latency top-3 (CPU 4t): onnx-fp32 49 ms · onnx-int8 21 ms
- disk: onnx-fp32 471 MB · onnx-int8 119 MB
