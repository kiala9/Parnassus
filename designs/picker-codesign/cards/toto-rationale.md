# Parnassus Card Overhaul — 「触感暖石玻璃」统一卡片设计语言 (toto)

本项目提案聚焦于解决 Parnassus 目前在渲染层存在的约 30 种卡片组件、共创了「触感暖石玻璃 (Tactile Stone & Glass)」的卡片设计语言体系。旨在通过严密的底层原子 token 约束，在不改变已有业务色相（绿色、红色、琥珀、珊瑚红）的前提下，实现像素级的视觉收敛与一致性。

---

## 1. 现状与碎片化诊断 (Facts & Fragmentation)

经过对 codebase 中约 30 个卡片组件的审阅，Parnassus 存在三大顽固的视觉不一致：
1. **「四流绿」硬编码**：`#3aa66f` (ReviseGate / EditOpCard)、`#65a30d` (Pipeline / Diff)、`#10b981` (MarkerIssue)、`#6cae8f` (ToolCallCard)。同是表达“成功/已应用/通过”的绿，却有至少 4 种硬编码变体，造成极大的暗色泥泞感。
2. **卡壳背景发散**：`--color-panel`、`--color-panel-muted`、`--surface-1`、`--color-app`、`--surface-hover` 被随意当作卡片背景，没有依据「物理海拔高度（Elevation）」来进行层次分级。
3. **圆角与描边混乱**：8px、10px、12px、14px、16px 充斥硬编码，卡片左边缘的语义彩边（Accent Rail）宽度更是 1px、2px、3px 混用，导致布局节奏极度不协调。

---

## 2. Toto 的「触感暖石玻璃」设计哲学

我们提出了一套将卡片按照**「层级海拔 (Elevation)」**进行物理化、触感化统一的设计框架。将 Parnassus 的卡壳收敛为 3 个海拔梯队：

- **第一海拔：嵌套卡槽 (`--card-bg-inset`)**：
  - 坐在面板内部。例如表单卡（`BeatEditor` 必填行）。
  - **视觉手法**：使用 `box-shadow: inset 0 1px 2px rgba(0,0,0,0.35);`。具有物理下沉卡槽感。
- **第二海拔：标准硬卡 (`--card-bg-raised`)**：
  - 静态卡壳。例如章节卡（`ChapterCard`）、提议卡（`ProposalCard`）、修改卡（`ReviseGate`）。
  - **视觉手法**：12px 标准圆角（`--card-radius-std`）、1px 极细微高光描边（`--border`）、`--shadow-sm`。干净利落，不失优雅。
- **第三海拔：悬浮玻璃 (`--card-bg-glass`)**：
  - 浮层卡。例如看板、评论卡、版本选择。
  - **视觉手法**：使用 `backdrop-filter: blur(20px) saturate(135%);` 统一一档玻璃虚化，背景色采用 82% 的 `--color-panel` mix 比例。

---

## 3. 典型卡片与特型卡片落地

1. **ChapterCard（章节卡）**：
   - 使用标准 12px 圆角和标准实色底。左边缘首创 **Green-to-Coral (绿到珊瑚红) 线性渐变轨**，展现章节在引擎生命周期中从「审稿通过(绿)」走向「主线创作(珊瑚)」的流转历程。
2. **Form-Field Card（表单行）**：
   - 采用 Inset 海拔底色（凹槽），输入框外边框使用极细的 `--border`，获焦时优雅闪烁出 `--card-brand` 边框，其必填红点高度统一为 `--card-fail` (即红 token #ef4444)。
3. **Revise-Editop Card（修稿比对卡）**：
   - 彻底终结 `#3aa66f` 绿。左翼 del 框统一绑定 `--card-fail`（红阴影），右翼 add 框统一绑定 `--card-success`（绿阴影，#4ade80）。
4. **ProseBoard 竹简历史稿（特型保留）**：
   - **完全保留** 其暖色 color-mix 渐变木质纹理、独特的 14px 典雅圆角（`--r-xl` 变体）以及串联绑线（`--bamboo-cord`），将其内部的“活结点”状态指示灯与边框完全合并入统一的 `--card-success` 和 `--card-brand` token 轴，实现了「特型保留、色彩归口」。
5. **Kanban Glass Card（特型保留）**：
   - 维持看板专属的 28px 超大玻璃柔化特性，但卡壳底色收敛为 `--card-bg-glass` 混合计算值，左指标轨收敛为标准 3px 珊瑚红轨。

---

## 4. 提交 cherry-pick 的 3 处最独特设计决策

- **【绿色彩调大一统 (The Green SSOT)】**：在坚守“不改已定色相”的用户约束下，我们将 ReviseGate, DiffDivision, EditOpCard, ToolCallCard 的 4 种硬编码绿色无缝合并为统一状态色：`--card-success: var(--accent-green);`。
- **【全功能通用徽标微型框架 (c-badge)】**：设计了一套内置于卡片的统一 `c-badge` 类，具有 `success`、`fail`、`warn`、`info`、`neutral` 五色胶囊。所有状态归口至此。
- **【视图状态基线切换台 (Mode Switcher)】**：在 `toto.html` Spec 小样中，内置了一个「Overhauled ↔ Baseline」热切换开关。这可以让审阅者（或用户）在同一张画布上，通过 100% 纯 CSS 的无缝过渡，瞬时体验「分裂碎片化」到「完全收敛统一」带来的颠覆性视觉舒适感。
