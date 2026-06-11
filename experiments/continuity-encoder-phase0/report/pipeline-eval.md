# Phase 0 — pipeline eval: lexical prefilter -> int8 rerank

## mminilm-l12-int8 · 词法预筛 → rerank

- 候选窗：mean 12.5 / median 9 / max 62（全章 mean 189 窗，预筛压缩 15×）
- 零候选直接保/升级的 case：30/171
- span hit@1（movement, n=92）：管线 68.48% vs 全扫 58.70%
- span hit@3：89.13%
- 天花板：gold span 不含目的地 token、词法预筛永远够不到的 movement case：1/92（1.1%）
- AUC（有候选的 case）：0.757
- 锚定 + 95% 精度档：auto-销 116 例 · 销-prec 99.14% · 销-recall 82.14%
- 单 claim 延迟：mean 62 ms / p95 193 ms（全扫 int8 对照 867 ms）

  unreachable 明细：
  - pos-ch22-01: 搜捕人员 从 位于废窑外（第22章） 变为 位于废窑内（第22章），缺少过渡桥段。 | gold: 两个人进了窑。

## bge-reranker-base-int8 · 词法预筛 → rerank

- 候选窗：mean 12.5 / median 9 / max 62（全章 mean 189 窗，预筛压缩 15×）
- 零候选直接保/升级的 case：30/171
- span hit@1（movement, n=92）：管线 68.48% vs 全扫 55.43%
- span hit@3：84.78%
- 天花板：gold span 不含目的地 token、词法预筛永远够不到的 movement case：1/92（1.1%）
- AUC（有候选的 case）：0.686
- 锚定 + 95% 精度档：auto-销 117 例 · 销-prec 99.15% · 销-recall 82.86%
- 单 claim 延迟：mean 181 ms / p95 611 ms（全扫 int8 对照 2540 ms）

  unreachable 明细：
  - pos-ch22-01: 搜捕人员 从 位于废窑外（第22章） 变为 位于废窑内（第22章），缺少过渡桥段。 | gold: 两个人进了窑。
