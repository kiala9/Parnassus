# Parnassus Card Overhaul — 章节卡 ONCLICK 抽屉面板提案 (toto)

章节卡在 Parnassus 的生命周期中拥有三大维度：
1. **NODE 状态**：16:9 电影标题海报卡（已落地）。
2. **HOVER 状态**：海报卡下坠展开，增加梗概、字数与 audit-score。
3. **CLICK 状态**（本项目提案聚焦）：点击章节卡展开的 **章节工作详情抽屉面板 (The Director's Production Ledger)**。

本项目提案在坚守 Parnassus 真实 dark 变量底座的前提下，完美融合了电影编剧与剪辑台的拟物美学。

全量交互式 Spec 与代码验证已落地于 `designs/picker-codesign/cards/toto-chapter-onclick.html`。

---

## 1. 界面隐喻与布局构想：导演工作台账本 (The Ledger Drawer)

点击章节卡，工作区右侧以顺滑动画展开一个重金属材质的 **「导演制作台账本 (Director's Production Ledger)」** 面板。
面板顶部的金属控制条内嵌三大生产选项卡 (Tabs)：
- **Outline (分镜大纲)**：核对与重设拍摄剧本。
- **Pipeline (冲印运行流)**：监控大纲/正文在引擎流水线中的化学冲印状态。
- **Write (拍摄监视器)**：对照大纲，实机拍摄录制小说正文。

---

## 2. 三大 Tabs 的电影隐喻与功能对齐

### ① Outline (分镜大纲 Tab) ── 全功能高保真设计
- **大纲认证金印 (The Certified Stamp)**：
  - 头部完美实现 `'第23章 · 林中雪战 ✕'`。
  - 核心状态指示 `'✓ 本章大纲已认证'` 变体为一记 **「绿色胶片杀青戳」 (Wax Seal Certification Stamp)**，高亮衬托出绿色的认证文字。
  - 旁边放置 `'重开编辑'` 功能钮（styled as a slate-gray industrial button）。
- **共享大纲行组件的 read-only 变体**：
  - 此处的 Beat 列表在数据上是已锁定的认证剧本，无需复选框，但完美继承了 `c-selectable-item` 的底层 padding (14px 18px) 与圆角节奏。
  - **红粉 check 绿色化**：由于大纲已通关认证，左翼原有的红粉 check 框统一转化为绿色小胶片圆徽章，并带有真实的绿色左边指标条（`border-left: 3px solid var(--accent-green)`）。
  - **五维网文金句 Beat 落地**：
    - **PREMISE (核心前提)**：蓝色芯片 tag ── 主角雪夜斩杀刺客，完成过往恩怨的第一步物理切割。
    - **CONFLICT (核心冲突)**：琥珀色芯片 tag ── 刺客欲以灭门秘密换取生路，主角面临生死拉扯。
    - **TURN (剧情转折)**：品牌粉芯片 tag ── 主角重伤濒死下，豁然领悟剑意第三重「逆水寒」反杀。
    - **REVEAL (线索揭露)**：黄金色芯片 tag ── 刺客临死前透露祸首疑似当朝枢密院巨擘，悬念极度扩张。
    - **HOOK (断章钩子)**：红色芯片 tag ── 冰面断裂，白骨灯笼舟无声漂来，卡点断章。

### ② Pipeline (冲印流程 Tab) ── 轻量示意设计
- **胶片化学冲印条 (The Chemical Develop Ribbon)**：
  - 将冷冰冰的状态机节点（Planner, Auditor, Reconciler, Writer）重塑为 **正在冲洗液中拉伸的 35mm 底片轨道**。
  - 进行中的节点（Reconciler 缝合器）边缘闪烁着动态打转的虚线旋转光圈 (Spin-dot)，表达物理处理感。
  - 底部配有暗色 Moviola 打印机终端日志（`[PLANNER] Certified outline loaded...`）。

### ③ Write (正文录制 Tab) ── 轻量示意设计
- **拍摄录制监视器 (Shooting Monitor)**：
  - 左翼为分镜大纲大纲快捷便签栏，当前撰写的 Beat 高亮显示；
  - 右翼为黑色正文输入框。右上角跳动着极其夺目的 **「红点录制中 (● REC / PROSE ENGRAVING)」** 呼吸指示灯，暗示正文正在将文本一字一句像刻录母带一般镌刻进主胶片。

---

## 3. 供 Romi / 用户 cherry-pick 的三处最独特决策

1. **【认证杀青金印 (Certified Wax Seal Stamp)】**：用极其直观、带有点阵物理边框的戳记表达“大纲已认证”，赋予创作者神圣而放心的交付安全感，完美对齐用户“✓ 本章大纲已认证”的功能逻辑。
2. **【分镜属性卡片体系 (c-beat-card)】**：将大纲五维要素（PREMISE, CONFLICT, TURN, REVEAL, HOOK）分别匹配 Parnassus 的语义色彩，将原本散乱的段落描述提炼为高内聚、易于阅读的编剧剧本。
3. **【金属播控控制页签 (Ledger metallic tabs)】**：三大页签搭配细腻的高光阴影，当在三者间进行切换时，滑动条（Slide head）如同编辑机磁头一般划过，产生微弱的 brand 荧光呼吸。
