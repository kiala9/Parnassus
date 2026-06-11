# Phase 0 — 中文 encoder 零训练选型（本地连续性判别层）

> 立项依据：cadence/discussions/2026-06-10-boards-ui-and-revise-architecture.md 决策第 6 点。
> 执行：2026-06-11，Opus 亲自实施。测试语料 = test-fixtures/.swarm 归档（boss 真实书目录，23 章）。

## 任务定义

转场判别（transition adjudication）：给定 preflight 形态的 claim
「X 从 A（第 M 章）变为 B（第 N 章），缺少过渡桥段」+ 第 N 章正文，
找出叙述该转场的证据 span（销 warn），或确认缺失（保 warn）。

## 测试集（data/cases.jsonl，171 案）

| 维度 | 分布 |
|---|---|
| evidence_label | movement_narrated 92 · presence_only 43 · alias_same_place 6 · none 30 |
| verdict_label | dismiss 140 · keep_warn 31 |
| 案源 | 章内 locationChanges 正例 · 跨章 truth 快照 · 合成错目的地负例 30 · boss 判决硬案 1（ch20→21 废柴窑） |

标注 = Opus 全量人工复审（兼作 Phase 2 蒸馏标注 pilot）。

## 结果（report/phase0-report.md 全表）

| 配置 | 参数 | span hit@1 | AUC | 销-prec | 销-recall | 本地销终局率 | top-3 CPU* |
|---|---|---|---|---|---|---|---|
| **bge-reranker-base + 锚定滤** | 278M | **60.9%** | **0.805** | 100% | 69.3% | 56.7% | **226ms** |
| bge-reranker-v2-m3 + 锚定滤 | 568M | 48.9% | 0.712 | 100% | 70.0% | 57.3% | 754ms |
| **mminilm-l12 + 锚定滤** | 118M | 57.6% | 0.755 | 100% | 65.7% | 53.8% | **70ms** |
| gte-mlr-base + 锚定滤 | 306M | 46.7% | 0.782 | 98.8%⚠️ | 57.9% | 48.0% | 286ms |
| bce-reranker-base + 锚定滤 | 278M | 34.8% | 0.651 | 100% | 52.9% | 43.3% | 220ms |
| bge-m3 + 锚定滤 | 568M | 39.1% | 0.730 | 100% | 57.9% | 47.4% | （dense 底座） |
| roberta-wwm + 锚定滤 | 102M | 16.3% | 0.521 | 100% | 39.3% | 32.2% | — |
| （任一模型，纯分数无锚定滤） | | — | — | ≤95.3% | ≤43.6% | | 且必假销诱饵案 |

*4 线程 fp32 实测；int8 预估再除 2-3。⚠️ gte 是唯一在锚定滤下仍有 1 例假销的模型。

**小模型反超**：278M 的 bge-reranker-base 零训练全面优于 568M 的 v2-m3
（AUC +0.09、hit@1 +12pt、3.4× 快）；118M 的 mminilm-l12 以 70ms fp32（int8 ~25-40ms）
直接落进「10ms 量级」设计包络的边缘，零蒸馏先验证了 ~100M 档体格可用。

锚定滤 = 确定性后滤：top-1 证据窗口必须覆盖 claim 目的地 ≥50% bigram
（= 拍板设计 ③「裁决必带 span 引文可审计」的可执行化）。

## 五条核心发现

1. **L0 词表对真实行文近乎全盲**：92 条真转场叙述里 88 条（96%）不含
   TRANSITION_PREDICATE_GROUPS 任何关键词（滑进/钻入/挤出去/翻上/摸到…全是词表外动词）。
   规则层无法自销自己的 warn，证实判别层必要性。
2. **纯 embedding 分数会被碎片回闪骗销**：ch20→21 诱饵案（boss accepted 真缺口）
   bge-m3 打 0.710（高于 95% 档阈值）、reranker 打 0.973 —— 拍板时预判的失效模式实锤。
3. **确定性目的地锚定是胜负手**：加滤后两个 bge 模型在本集 0 假销，
   95% 精度档销-recall 从 33-44% 跳到 58-70%。分数沦为证据排序器（审计性 reranker 62% vs roberta 0%）。
4. **roberta-wwm zero-shot 出局**（AUC 0.521 ≈ 抛硬币），只配当蒸馏底座；
   且蒸馏底座 bge-reranker 架构可能更优。
5. **auto-保 = 0**：zero-shot 在低分区无法高精度确认「真缺失」，保/不确定必须升级
   （或按不对称阈值接受低精度保——保 warn 成本只是一次 approve 点击）。

## int8 量化对账（2026-06-11，quantize_and_eval.py → report/quant-drift.md）

| 指标 | bge-reranker-base | 同 int8 | mminilm-l12 | 同 int8 |
|---|---|---|---|---|
| AUC | 0.805 | 0.801 | 0.755 | 0.757 |
| span hit@1 | 60.9% | 55.4% (-5.4pt) | 57.6% | 58.7% |
| 锚定滤@95 销-recall | 69.3% | 65.7% | 65.7% | **67.9%** |
| 销-precision | 100% | 100% | 100% | 100% |
| top-1 引文与 fp32 一致 | — | 71.3% | — | 83.6% |
| top-3 CPU (4t) | 179ms (onnx) | **51ms** | 49ms (onnx) | **21ms** |
| 体积 | 1112MB | 279MB | 471MB | **119MB** |

- 导出无损（minilm torch→onnx Δ=0.0000；bge 的表观 torch→onnx 漂移是 ST sigmoid 单位差，排序 100% 一致）。
- 量化漂移：prob 空间 mean Δ 0.015-0.025 / max 0.13-0.31 → **阈值必须按部署形态（int8 轨）重校准**，
  fp32 校准的 τ 直接搬会漂（bge τ_hi 0.682→0.773）。headroom 的教训照搬成立。
- **int8 后两模型政策数字打平**：bge 量化掉肉（hit@1 -5.4pt）、minilm 几乎无感——
  **mminilm-l12-int8 成为性价比首选**（21ms / 119MB / 67.9% recall @ 100% prec / 引文一致率更高）。
- 生产再省一步：锚定滤要求证据窗含目的地 token → 候选窗可以先用词法滤（目的地/主语 token 命中）
  再 rerank（通常 <20 窗），dense 预筛底座（bge-m3 2.2GB）可整个砍掉。

## 管线形态实测（2026-06-11，pipeline_eval.py → report/pipeline-eval.md）

> 此前所有评测都是单模型全章扫描，dense→rerank 链没实测过。本轮实测
> 「词法预筛（候选窗 = 含目的地任一 bigram）→ int8 rerank」，回答 reranker-only 是否足够。

mminilm-l12-int8 + 词法预筛（vs 全扫 int8）：

- 候选窗 mean 12.5（压缩 15×）；**单 claim mean 62ms / p95 193ms**（全扫 867ms）
- span hit@1 **68.5%**（全扫 58.7% —— 预筛剪掉干扰窗反而更准）· hit@3 89.1%
- 锚定 + 阈值双门：grounded 116 案中 keep_warn 仅 1 例 = ch20→21 诱饵案，
  且 minilm 只给它 0.138 分（排 91/116）——**锚定滤抓错目的地、分数门抓"仅在场"，互补成立**
- 政策档位：**τ@100% 销-prec → 销-recall 64.3%**；放到 99.1% prec → 82.1%（多收的恰是诱饵案）
- 词法预筛天花板：92 个 movement case 仅 1 例 gold span 完全不含目的地 token（1.1%），
  且该案锚定滤本来就不许销 → **dense 预筛对 auto-销通道增益为零，正式裁掉**。
  reranker-only（词法预筛 + 119MB int8 单模型）= Phase 1 生产形态。

## 诚实声明（限制）

- 合成负例被锚定滤「按构造排除」（构造时即剔除含目的地 token 的章节），
  真实假阳性负例只有 1 例（诱饵案），且它被拦是因为 claim 写「废柴窑」、正文写「废窑」——
  命名变体一换就漏。**锚定滤的真实世界鲁棒性证据不足，是本集最大缺口。**
- 负例需要管线运行回收：boss 的 approve/dismiss 记录就是天然标注流。
- ms/case 数字是全章离线打分（GPU）。CPU 实测（4 线程 fp32，.tmp-archive/phase0_cpu_bench.py）：
  query encode 122ms + top-3 rerank 758ms ≈ **0.9s/claim**，与 API micro（1-2s）同量级——
  零训练栈的优势是零 token 成本/离线/确定性，不是延迟量级。全章 windows 重嵌 16.7s（fp32），
  靠增量嵌入（revise 只动少数 span）+ int8 onnx（预估 2-4×）压到亚秒级。
  「10ms 量级」目标只有 Phase 2 蒸馏小头（~100M params + int8，参照 headroom Kompress 261MB 先例）可达。

## Phase 0 结论与建议

- **选型（2026-06-11 小模型轮更新）**：bge-m3（dense 检索底座）+ **bge-reranker-base 278M**（证据复核，
  零训练即最优且 226ms）+ 确定性锚定滤；mminilm-l12 118M 作低延迟备选与 Phase 2 学生体格参照。
  v2-m3 568M 退役——更大更慢且零训练质量反而更差。
- **定位**：zero-shot 不足以独立升格「置信门控终局裁决层」（发现 2/限制条），
  但已够格进 Phase 1 的 fail-closed L0 预筛位：grounded 销通道本地终局，
  其余升级 API micro。
- **Phase 2 蒸馏价值已量化**：目标 = AUC 0.71→0.9+、span hit@1 49%→80%+；
  标注流 = 本测试集方法论 + 管线运行期回收的 boss 判决。

## 补测：gte vs Qwen3-Reranker 三问法（2026-06-11，Codex 执行 / Opus review，GPU fp32）

> 案源仍是同一套 171 案，三种**问法**（transition 原版 / fact_probe 风格 / verify_proxy 风格）——
> 是 probe/verify 任务的**问法 proxy**，不是从 L1 锚点 / edit-op 挖的真分布。
> GPU 跑分数有效（fp32 数值 GPU≈CPU）；ms/case 与 τ 均非部署数字（int8+预筛轨另校准）。
> 结果：results-gte-qwen3/ + eval_gte_qwen3.py。

| 模型 | 问法 | hit@1 | AUC | 锚定@100% 销-recall | 诱饵分 |
|---|---|---|---|---|---|
| gte-mlr-base 306M/8192ctx | transition | 46.7% | 0.782 | 45.0% | 0.660 |
| | fact_probe | 45.7% | 0.790 | **68.6%** | 0.649 |
| | verify_proxy | 25.0% | 0.627 | 42.1% | 0.623 |
| Qwen3-Reranker-0.6B/32k | transition | 66.3% | 0.872 | **75.7%** | ⚠️0.996 |
| | fact_probe | 60.9% | 0.773 | 70.0% | ⚠️0.997 |
| | verify_proxy | 71.7% | **0.958** | **86.4%** | ⚠️0.976 |

- **Qwen3 三轨全面压 gte**（gte 最好成绩 68.6% < Qwen3 最差 70%），transition 销-recall 75.7%
  还反超 minilm 生产档（64.3%）。e8 的「主押 gte / Plan B Qwen3」排序受此挑战，待 boss 重权衡。
- **Qwen3 校准红旗**：yes/no 概率饱和（诱饵案 0.976-0.997，全超 τ）——分数门对"仅在场"类
  完全失效，只剩锚定滤独木撑。裁决头场景缺乏目的地式确定性锚 → 饱和是真风险；
  恰好强化 e8 ④腐蚀监督的必要性（"无证据"校准侧必须训）。
- **gte 问法敏感**：fact_probe 问法把销-recall 从 45%→68.6%，verify_proxy 问法则崩到 0.627 AUC——
  query 工程对 gte 是一阶变量。
- gte「内存异常」部分澄清：CUDA peak 1.3-1.9GiB ≈ fp32 权重常驻，非泄漏；int8 行为仍待核。
- 未做（仍挂待办）：真 probe 集（L1 exact 锚点 79 条）/ 真 verify 集（edit-op issueIds）挖掘；
  tokenizer 字/token 实测；Qwen3 continuity-prompt 变体（脚本里有配置未跑）。

## 复现

```
python build_testset.py      # 归档挖案 → data/candidates.jsonl
python finalize_testset.py   # 人工复审处置 → data/cases.jsonl
python eval_encoders.py      # 三模型打分 → results/*.json（需 GPU/HF 下载）
python analyze_results.py    # 校准/政策分析 → report/phase0-report.md
python eval_gte_qwen3.py     # 补测：gte/Qwen3 三问法 → results-gte-qwen3/
```
