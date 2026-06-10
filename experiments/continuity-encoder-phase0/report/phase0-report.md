# Phase 0 — zero-shot encoder calibration report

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
| bge-m3 | 39.13% | 0.730 | 37.43% | 349.7 |
| bge-reranker-v2-m3 | 48.91% | 0.712 | 28.07% | 643.9 |
| roberta-wwm | 16.30% | 0.521 | 4.68% | 305.8 |