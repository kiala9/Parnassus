# Phase 0 gte vs qwen3 reranker supplement

| model | query | engine | hit@1 | hit@3 | AUC | grounded @100% auto / recall | decoy score/rank | ms/case | peak alloc/reserved GiB |
|---|---|---|---:|---:|---:|---|---|---:|---|
| gte-mlr-base | transition | cross_encoder | 46.7% | 75.0% | 0.782 | 63 / 45.0% | 0.660 / 50% | 256.0 | 1.31 / 1.55 |
| gte-mlr-base | fact_probe | cross_encoder | 45.7% | 70.7% | 0.790 | 96 / 68.6% | 0.649 / 42% | 292.5 | 1.33 / 1.66 |
| gte-mlr-base | verify_proxy | cross_encoder | 25.0% | 56.5% | 0.627 | 59 / 42.1% | 0.623 / 42% | 422.5 | 1.38 / 1.94 |
| qwen3-reranker-0.6b | transition | qwen_causal_yesno | 66.3% | 84.8% | 0.872 | 106 / 75.7% | 0.996 / 66% | 2075.9 | 1.65 / 3.61 |
| qwen3-reranker-0.6b | fact_probe | qwen_causal_yesno | 60.9% | 81.5% | 0.773 | 98 / 70.0% | 0.997 / 67% | 2105.8 | 1.68 / 3.53 |
| qwen3-reranker-0.6b | verify_proxy | qwen_causal_yesno | 71.7% | 87.0% | 0.958 | 121 / 86.4% | 0.976 / 82% | 2183.0 | 1.83 / 4.58 |
