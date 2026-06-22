# Parnassus Card Overhaul — 「共享可勾选行」统一设计模式 (toto)

本项目提案聚焦于解决 Parnassus 中三种共享相同排版骨架、却被各自重复绘制的碎片化列表组件。通过严格遵守 **DRY (Don't Repeat Yourself)** 规范，我们将它们提炼并归纳为单一的 **「共享可勾选行 (Unified Selectable List-Item Component)」** 模式：`c-selectable-item`。

全量交互式 Spec 与代码验证已落地于 `designs/picker-codesign/cards/toto-shared-list.html`。

---

## 1. 业务碎片与底层架构合并 (The DRY Merging)

经过 codebase 审计，我们发现以下三个卡片/列表组件拥有相同的底层语义结构：
> **[左翼勾选/状态指示] + [分类标签 Tag] + [行标题 Title] + [右翼偏好/元数据 Meta] + [主体详情 Description]**

1. **StagedReviewPanel 候选章节卡**：勾选章节合并入 pipeline。
2. **BeatEditor / SeedPanel 细纲属性表单**：勾选/激活特定属性，配置必填选项。
3. **ReviseGate 审计问题筛选器**（重要修正：即问题多选修复器，不与 IMDb 主评分混淆）：多选需打包修复的问题。

以前，这三个组件由不同的子包各自编写，带来了圆角无法归口、选中高亮背景各异、表单行红点标记大小不一、点击手势区域不协调的致命问题。
我们通过构建统一的 `c-selectable-item` CSS 框架，用 **同一份 HTML DOM 结构 + 同一套圆角阴影规则**，实现了全仓 100% 收敛。

---

## 2. 统一骨架与属性变体设计

我们通过简洁而极具弹性的 CSS 修饰类 (Modifiers)，完美覆盖了这三项迥异的业务诉求：

```html
<!-- 统一结构 HTML 骨架 -->
<div class="c-selectable-item [c-selectable-item--cinema] [is-selected]">
  <div class="c-selectable-item-left">
    <input type="checkbox" class="c-selectable-checkbox" />
  </div>
  <div class="c-selectable-item-content">
    <div class="c-selectable-item-header">
      <span class="c-selectable-tag [tag-modifier]">TAG</span>
      <span class="c-selectable-title">Title</span>
      <span class="c-selectable-meta [meta-modifier]">Meta</span>
    </div>
    <p class="c-selectable-desc">Description text...</p>
  </div>
</div>
```

### ① StagedReviewPanel (提案卡变体)
- **标签表达**：应用 `c-selectable-tag--brand`（Parnassus 经典珊瑚粉）。
- **元数据 meta**：右侧展示预估字数（如 `EST. 3,500 字`），字体大小统一收拢为 11px，采用半透 `--text-4` 灰，保持极佳的辅助可读性。

### ② BeatEditor (表单域变体)
- **标签表达**：应用无色相极简灰色（`color: var(--text-2); background: var(--color-app)`），完美展现 PREMISE, CONFLICT, PAYOFF 等经典表单插槽类型。
- **元数据 meta 必填机制**：首创统一的 `c-selectable-meta--required`。当字段必填时，右侧亮起极细的必填红点（使用 `--accent-red`），替代以往各异的 `*` 星号，排版呼吸感拉满。
- **主体内容**：描述区展示用户配置的代码大纲属性或提示词正文。

### ③ ReviseGate (问题筛选器变体 ── 轻电影金边融入)
- **用户决策**：ReviseGate 是修稿循环的 **问题过滤器 (Issue Picker)**，用于勾选要打包修复的问题（IMDb 大评分卡则安置在主 Reviewer Panel 审阅面，此处不混淆）。
- **标签表达**：应用严格的状态严重度标签修饰类：`c-selectable-tag--danger` (BLOCK 红色)、`c-selectable-tag--warning` (WARN 琥珀色)、`c-selectable-tag--info` (INFO 蓝色)，全色相来自标准 `--accent-*` 变量。
- **轻电影金边融入 (`c-selectable-item--cinema`)**：
  - 勾选要修复的问题时，该行除了拥有标准左边高光轨外，在选中（`is-selected`）时还会触发 **极淡的电影级金光外阴影**（`--cinema-gold: #ffc107`），以亮眼的金边外框提示用户“此问题正被纳入本次修稿计划”，仪式感极强。

---

## 3. Cherry-pick 最独特设计决策

1. **【100% DRY 无冗余 DOM】**：三个业务界面用完全相同的 class 体系渲染，实现了前所未有的全包一致性。新包导入只需无脑复用 `c-selectable-item`。
2. **【必填标记点 c-selectable-meta--required】**：消除了“表单行必填红点”的绘制不一致，用一个精简的 CSS class 完成语义、位置和色相（`--accent-red`）的归一。
3. **【电影金边高光反馈】**：在 ReviseGate 问题过滤器中，轻量而克制地利用了 IMDb 金色 Accent，在多选审计问题时给用户强烈的视觉抓取反馈，帮助其在混杂的问题列表中一眼锁定决策目标。
