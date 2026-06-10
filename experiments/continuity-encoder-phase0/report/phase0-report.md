# Phase 0 — zero-shot encoder calibration report

## bce-reranker-base  (`maidalun1020/bce-reranker-base_v1`, cross-encoder, 370.4 ms/case)

- span hit@1 (movement, n=92): **34.78%**  · hit@3: 55.43%  · implicit-only hit@1 (n=88): 35.23%
- verdict AUC (dismiss vs keep_warn): **0.651**
- mean score by evidence class: movement 0.651 · presence 0.652 · alias 0.648 · none 0.647
- ch20→21 decoy case score: 0.655 (above 25% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.652 | 71 | 90.14% | 45.71% | 0.626 | 1 | 100.00% | 42.11% | 57.89% |
| 95% | 0.655 | 41 | 95.12% | 27.86% | 0.626 | 1 | 100.00% | 24.56% | 75.44% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.638 | 74 | 100.00% | 52.86% | 43.27% |
| 95% | 0.638 | 74 | 100.00% | 52.86% | 43.27% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 46.15%

calibration bins (score range → n, dismiss share):

- [0.626, 0.643]  n= 18  dismiss=72.22%
- [0.643, 0.645]  n= 18  dismiss=77.78%
- [0.645, 0.647]  n= 18  dismiss=66.67%
- [0.647, 0.649]  n= 18  dismiss=88.89%
- [0.649, 0.650]  n= 18  dismiss=83.33%
- [0.650, 0.652]  n= 18  dismiss=77.78%
- [0.652, 0.653]  n= 18  dismiss=88.89%
- [0.653, 0.656]  n= 18  dismiss=83.33%
- [0.656, 0.658]  n= 18  dismiss=94.44%
- [0.658, 0.667]  n= 18  dismiss=94.44%

## bge-m3  (`BAAI/bge-m3`, bi-encoder, 349.7 ms/case)

- span hit@1 (movement, n=92): **39.13%**  · hit@3: 57.61%  · implicit-only hit@1 (n=88): 40.91%
- verdict AUC (dismiss vs keep_warn): **0.730**
- mean score by evidence class: movement 0.695 · presence 0.686 · alias 0.661 · none 0.661
- ch20→21 decoy case score: 0.710 (above 26% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.675 | 102 | 90.20% | 65.71% | — | 0 | — | 59.65% | 40.35% |
| 95% | 0.698 | 64 | 95.31% | 43.57% | — | 0 | — | 37.43% | 62.57% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.560 | 81 | 100.00% | 57.86% | 47.37% |
| 95% | 0.560 | 81 | 100.00% | 57.86% | 47.37% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 51.16%

calibration bins (score range → n, dismiss share):

- [0.560, 0.636]  n= 18  dismiss=61.11%
- [0.636, 0.654]  n= 18  dismiss=61.11%
- [0.654, 0.665]  n= 18  dismiss=66.67%
- [0.665, 0.675]  n= 18  dismiss=83.33%
- [0.675, 0.683]  n= 18  dismiss=72.22%
- [0.683, 0.695]  n= 18  dismiss=94.44%
- [0.695, 0.705]  n= 18  dismiss=83.33%
- [0.705, 0.719]  n= 18  dismiss=94.44%
- [0.719, 0.736]  n= 18  dismiss=94.44%
- [0.736, 0.808]  n= 18  dismiss=100.00%

## bge-reranker-base-int8  (`bge-reranker-base (int8)`, cross-encoder, 2539.8 ms/case)

- span hit@1 (movement, n=92): **55.43%**  · hit@3: 72.83%  · implicit-only hit@1 (n=88): 55.68%
- verdict AUC (dismiss vs keep_warn): **0.801**
- mean score by evidence class: movement 0.967 · presence 0.962 · alias 0.959 · none 0.919
- ch20→21 decoy case score: 0.973 (above 50% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.936 | 141 | 90.07% | 90.71% | — | 0 | — | 82.46% | 17.54% |
| 95% | 0.971 | 94 | 95.74% | 64.29% | — | 0 | — | 54.97% | 45.03% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.773 | 92 | 100.00% | 65.71% | 53.80% |
| 95% | 0.773 | 92 | 100.00% | 65.71% | 53.80% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 64.52%

calibration bins (score range → n, dismiss share):

- [0.613, 0.896]  n= 18  dismiss=38.89%
- [0.896, 0.944]  n= 18  dismiss=61.11%
- [0.944, 0.954]  n= 18  dismiss=94.44%
- [0.954, 0.966]  n= 18  dismiss=72.22%
- [0.966, 0.973]  n= 18  dismiss=66.67%
- [0.973, 0.979]  n= 18  dismiss=88.89%
- [0.979, 0.986]  n= 18  dismiss=100.00%
- [0.986, 0.992]  n= 18  dismiss=88.89%
- [0.992, 0.995]  n= 18  dismiss=100.00%
- [0.995, 0.998]  n= 18  dismiss=100.00%

## bge-reranker-base-onnx  (`bge-reranker-base (onnx)`, cross-encoder, 8292.5 ms/case)

- span hit@1 (movement, n=92): **60.87%**  · hit@3: 76.09%  · implicit-only hit@1 (n=88): 60.23%
- verdict AUC (dismiss vs keep_warn): **0.805**
- mean score by evidence class: movement 0.972 · presence 0.963 · alias 0.954 · none 0.934
- ch20→21 decoy case score: 0.979 (above 42% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.947 | 130 | 90.00% | 83.57% | — | 0 | — | 76.02% | 23.98% |
| 95% | 0.977 | 75 | 96.00% | 51.43% | — | 0 | — | 43.86% | 56.14% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.762 | 97 | 100.00% | 69.29% | 56.73% |
| 95% | 0.762 | 97 | 100.00% | 69.29% | 56.73% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 74.51%

calibration bins (score range → n, dismiss share):

- [0.762, 0.917]  n= 18  dismiss=38.89%
- [0.917, 0.942]  n= 18  dismiss=72.22%
- [0.942, 0.952]  n= 18  dismiss=61.11%
- [0.952, 0.965]  n= 18  dismiss=88.89%
- [0.965, 0.972]  n= 18  dismiss=83.33%
- [0.972, 0.980]  n= 18  dismiss=83.33%
- [0.980, 0.985]  n= 18  dismiss=94.44%
- [0.985, 0.990]  n= 18  dismiss=94.44%
- [0.990, 0.994]  n= 18  dismiss=100.00%
- [0.994, 0.999]  n= 18  dismiss=100.00%

## bge-reranker-base  (`BAAI/bge-reranker-base`, cross-encoder, 418.8 ms/case)

- span hit@1 (movement, n=92): **60.87%**  · hit@3: 76.09%  · implicit-only hit@1 (n=88): 60.23%
- verdict AUC (dismiss vs keep_warn): **0.805**
- mean score by evidence class: movement 0.726 · presence 0.724 · alias 0.722 · none 0.718
- ch20→21 decoy case score: 0.727 (above 42% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.720 | 130 | 90.00% | 83.57% | — | 0 | — | 76.02% | 23.98% |
| 95% | 0.727 | 75 | 96.00% | 51.43% | — | 0 | — | 43.86% | 56.14% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.682 | 97 | 100.00% | 69.29% | 56.73% |
| 95% | 0.682 | 97 | 100.00% | 69.29% | 56.73% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 74.51%

calibration bins (score range → n, dismiss share):

- [0.682, 0.714]  n= 18  dismiss=38.89%
- [0.714, 0.719]  n= 18  dismiss=72.22%
- [0.719, 0.722]  n= 18  dismiss=61.11%
- [0.722, 0.724]  n= 18  dismiss=88.89%
- [0.724, 0.726]  n= 18  dismiss=83.33%
- [0.726, 0.727]  n= 18  dismiss=83.33%
- [0.727, 0.728]  n= 18  dismiss=94.44%
- [0.728, 0.729]  n= 18  dismiss=94.44%
- [0.729, 0.730]  n= 18  dismiss=100.00%
- [0.730, 0.731]  n= 18  dismiss=100.00%

## bge-reranker-v2-m3  (`BAAI/bge-reranker-v2-m3`, cross-encoder, 643.9 ms/case)

- span hit@1 (movement, n=92): **48.91%**  · hit@3: 72.83%  · implicit-only hit@1 (n=88): 50.00%
- verdict AUC (dismiss vs keep_warn): **0.712**
- mean score by evidence class: movement 0.712 · presence 0.709 · alias 0.687 · none 0.694
- ch20→21 decoy case score: 0.726 (above 18% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.710 | 104 | 90.38% | 67.14% | — | 0 | — | 60.82% | 39.18% |
| 95% | 0.723 | 48 | 95.83% | 32.86% | — | 0 | — | 28.07% | 71.93% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.574 | 98 | 100.00% | 70.00% | 57.31% |
| 95% | 0.574 | 98 | 100.00% | 70.00% | 57.31% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 61.76%

calibration bins (score range → n, dismiss share):

- [0.574, 0.679]  n= 18  dismiss=61.11%
- [0.679, 0.691]  n= 18  dismiss=72.22%
- [0.691, 0.705]  n= 18  dismiss=72.22%
- [0.705, 0.710]  n= 18  dismiss=72.22%
- [0.710, 0.714]  n= 18  dismiss=88.89%
- [0.714, 0.719]  n= 18  dismiss=94.44%
- [0.719, 0.722]  n= 18  dismiss=77.78%
- [0.722, 0.725]  n= 18  dismiss=88.89%
- [0.725, 0.728]  n= 18  dismiss=88.89%
- [0.728, 0.730]  n= 18  dismiss=100.00%

## gte-mlr-base  (`Alibaba-NLP/gte-multilingual-reranker-base`, cross-encoder, 448.8 ms/case)

- span hit@1 (movement, n=92): **46.74%**  · hit@3: 75.00%  · implicit-only hit@1 (n=88): 47.73%
- verdict AUC (dismiss vs keep_warn): **0.782**
- mean score by evidence class: movement 0.662 · presence 0.661 · alias 0.654 · none 0.651
- ch20→21 decoy case score: 0.660 (above 50% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.653 | 122 | 90.16% | 78.57% | — | 0 | — | 71.35% | 28.65% |
| 95% | 0.662 | 71 | 95.77% | 48.57% | — | 0 | — | 41.52% | 58.48% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.638 | 82 | 98.78% | 57.86% | 47.95% |
| 95% | 0.638 | 82 | 98.78% | 57.86% | 47.95% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 63.04%

calibration bins (score range → n, dismiss share):

- [0.636, 0.645]  n= 18  dismiss=50.00%
- [0.645, 0.650]  n= 18  dismiss=55.56%
- [0.650, 0.654]  n= 18  dismiss=66.67%
- [0.654, 0.656]  n= 18  dismiss=88.89%
- [0.656, 0.660]  n= 18  dismiss=83.33%
- [0.660, 0.663]  n= 18  dismiss=83.33%
- [0.663, 0.665]  n= 18  dismiss=94.44%
- [0.665, 0.668]  n= 18  dismiss=94.44%
- [0.668, 0.673]  n= 18  dismiss=94.44%
- [0.673, 0.688]  n= 18  dismiss=100.00%

## mminilm-l12-int8  (`mminilm-l12 (int8)`, cross-encoder, 866.6 ms/case)

- span hit@1 (movement, n=92): **58.70%**  · hit@3: 75.00%  · implicit-only hit@1 (n=88): 59.09%
- verdict AUC (dismiss vs keep_warn): **0.757**
- mean score by evidence class: movement 0.805 · presence 0.744 · alias 0.732 · none 0.538
- ch20→21 decoy case score: 0.819 (above 53% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.609 | 131 | 90.08% | 84.29% | 0.047 | 1 | 100.00% | 77.19% | 22.81% |
| 95% | 0.963 | 34 | 97.06% | 23.57% | 0.047 | 1 | 100.00% | 20.47% | 79.53% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.071 | 95 | 100.00% | 67.86% | 55.56% |
| 95% | 0.071 | 95 | 100.00% | 67.86% | 55.56% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 65.22%

calibration bins (score range → n, dismiss share):

- [0.047, 0.333]  n= 18  dismiss=55.56%
- [0.333, 0.542]  n= 18  dismiss=55.56%
- [0.542, 0.657]  n= 18  dismiss=77.78%
- [0.657, 0.753]  n= 18  dismiss=88.89%
- [0.753, 0.830]  n= 18  dismiss=83.33%
- [0.830, 0.885]  n= 18  dismiss=94.44%
- [0.885, 0.920]  n= 18  dismiss=88.89%
- [0.920, 0.961]  n= 18  dismiss=88.89%
- [0.961, 0.989]  n= 18  dismiss=88.89%
- [0.989, 0.997]  n= 18  dismiss=100.00%

## mminilm-l12-onnx  (`mminilm-l12 (onnx)`, cross-encoder, 2175.1 ms/case)

- span hit@1 (movement, n=92): **57.61%**  · hit@3: 78.26%  · implicit-only hit@1 (n=88): 57.95%
- verdict AUC (dismiss vs keep_warn): **0.755**
- mean score by evidence class: movement 0.816 · presence 0.762 · alias 0.748 · none 0.565
- ch20→21 decoy case score: 0.847 (above 50% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.673 | 122 | 90.16% | 78.57% | 0.049 | 1 | 100.00% | 71.93% | 28.07% |
| 95% | 0.946 | 45 | 95.56% | 30.71% | 0.049 | 1 | 100.00% | 26.90% | 73.10% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.065 | 92 | 100.00% | 65.71% | 53.80% |
| 95% | 0.065 | 92 | 100.00% | 65.71% | 53.80% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 73.33%

calibration bins (score range → n, dismiss share):

- [0.049, 0.359]  n= 18  dismiss=61.11%
- [0.359, 0.582]  n= 18  dismiss=44.44%
- [0.582, 0.686]  n= 18  dismiss=88.89%
- [0.686, 0.794]  n= 18  dismiss=83.33%
- [0.794, 0.847]  n= 18  dismiss=83.33%
- [0.847, 0.898]  n= 18  dismiss=88.89%
- [0.898, 0.936]  n= 18  dismiss=94.44%
- [0.936, 0.964]  n= 17  dismiss=88.24%
- [0.964, 0.991]  n= 18  dismiss=94.44%
- [0.991, 0.998]  n= 18  dismiss=100.00%

## mminilm-l12  (`cross-encoder/mmarco-mMiniLMv2-L12-H384-v1`, cross-encoder, 163.8 ms/case)

- span hit@1 (movement, n=92): **57.61%**  · hit@3: 78.26%  · implicit-only hit@1 (n=88): 57.95%
- verdict AUC (dismiss vs keep_warn): **0.755**
- mean score by evidence class: movement 0.816 · presence 0.762 · alias 0.748 · none 0.565
- ch20→21 decoy case score: 0.847 (above 50% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.673 | 122 | 90.16% | 78.57% | 0.049 | 1 | 100.00% | 71.93% | 28.07% |
| 95% | 0.946 | 45 | 95.56% | 30.71% | 0.049 | 1 | 100.00% | 26.90% | 73.10% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.065 | 92 | 100.00% | 65.71% | 53.80% |
| 95% | 0.065 | 92 | 100.00% | 65.71% | 53.80% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 73.33%

calibration bins (score range → n, dismiss share):

- [0.049, 0.359]  n= 18  dismiss=61.11%
- [0.359, 0.582]  n= 18  dismiss=44.44%
- [0.582, 0.686]  n= 18  dismiss=88.89%
- [0.686, 0.794]  n= 18  dismiss=83.33%
- [0.794, 0.847]  n= 18  dismiss=83.33%
- [0.847, 0.898]  n= 18  dismiss=88.89%
- [0.898, 0.936]  n= 18  dismiss=94.44%
- [0.936, 0.964]  n= 17  dismiss=88.24%
- [0.964, 0.991]  n= 18  dismiss=94.44%
- [0.991, 0.998]  n= 18  dismiss=100.00%

## roberta-wwm  (`hfl/chinese-roberta-wwm-ext`, bi-encoder, 305.8 ms/case)

- span hit@1 (movement, n=92): **16.30%**  · hit@3: 33.70%  · implicit-only hit@1 (n=88): 17.05%
- verdict AUC (dismiss vs keep_warn): **0.521**
- mean score by evidence class: movement 0.836 · presence 0.834 · alias 0.821 · none 0.833
- ch20→21 decoy case score: 0.849 (above 23% of all cases — lower is better)

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | τ_lo | auto-保 | 保-prec | 本地终局率 | 升级率 |
|---|---|---|---|---|---|---|---|---|---|
| 90% | 0.862 | 21 | 90.48% | 13.57% | — | 0 | — | 12.28% | 87.72% |
| 95% | 0.869 | 8 | 100.00% | 5.71% | — | 0 | — | 4.68% | 95.32% |

with destination-grounding post-filter (top-1 window must cover ≥50% of destination bigrams):

| precision target | τ_hi | auto-销 | 销-prec | 销-recall | 本地销终局率 |
|---|---|---|---|---|---|
| 90% | 0.796 | 55 | 100.00% | 39.29% | 32.16% |
| 95% | 0.796 | 55 | 100.00% | 39.29% | 32.16% |

- auditability: top-1 gold-span hit among auto-销 movement cases @95% = 0.00%

calibration bins (score range → n, dismiss share):

- [0.796, 0.812]  n= 18  dismiss=88.89%
- [0.812, 0.819]  n= 18  dismiss=83.33%
- [0.819, 0.824]  n= 18  dismiss=72.22%
- [0.824, 0.828]  n= 18  dismiss=83.33%
- [0.828, 0.833]  n= 18  dismiss=77.78%
- [0.833, 0.837]  n= 18  dismiss=83.33%
- [0.837, 0.843]  n= 18  dismiss=72.22%
- [0.843, 0.850]  n= 18  dismiss=88.89%
- [0.850, 0.863]  n= 18  dismiss=83.33%
- [0.863, 0.876]  n= 18  dismiss=88.89%

![calibration](calibration.png)

## summary

| model | span hit@1 | verdict AUC | 本地终局率@95% | ms/case |
|---|---|---|---|---|
| bce-reranker-base | 34.78% | 0.651 | 24.56% | 370.4 |
| bge-m3 | 39.13% | 0.730 | 37.43% | 349.7 |
| bge-reranker-base-int8 | 55.43% | 0.801 | 54.97% | 2539.8 |
| bge-reranker-base-onnx | 60.87% | 0.805 | 43.86% | 8292.5 |
| bge-reranker-base | 60.87% | 0.805 | 43.86% | 418.8 |
| bge-reranker-v2-m3 | 48.91% | 0.712 | 28.07% | 643.9 |
| gte-mlr-base | 46.74% | 0.782 | 41.52% | 448.8 |
| mminilm-l12-int8 | 58.70% | 0.757 | 20.47% | 866.6 |
| mminilm-l12-onnx | 57.61% | 0.755 | 26.90% | 2175.1 |
| mminilm-l12 | 57.61% | 0.755 | 26.90% | 163.8 |
| roberta-wwm | 16.30% | 0.521 | 4.68% | 305.8 |