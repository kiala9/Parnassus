# Parnassus Chapter Card ONCLICK — 三态合一形变抽屉设计自述 (toto)

本项目提案聚焦于解决章节卡在 **NODE (Idle 状态)**、**HOVER (悬停长出梗概状态)** 与 **CLICK (单击展示详情状态)** 三态转化中的**视觉连贯性与交互触感缺陷**。

我们深刻吸纳了 `chapter-card-interaction-v4.html` 的视觉遗产，设计了一套 **卡片原位形变弹性放大 (Morphing Card-to-Panel Zoom Transition)** 的高保真交互手势。

全量高保真代码、动态交互脚本、与多章节（已完成、已起纲、待起纲）的数据注入逻辑已 100% 落地于 `designs/picker-codesign/cards/toto-chapter-onclick.html`。

---

## 1. 深度对齐 v4 规范 ── 卡片美学无缝守卫

为了达成「绝对不违背 Card 已有风格」的至高纪律，ONCLICK 详情面板在视觉上实现了对 v4 规范的像素级继承：
1. **背景纹理与线性渐变大统一**：
   - 放大后的详情卡头部（Header Banner）完全克制继承了 v4 的 `repeating-linear-gradient` (115deg) 物理刻线与 `radial-gradient` 的 salmon-pink 氛围光圈，与未点击前的 card banner **在呼吸感上实现了 100% 像素缝合**。
2. **色相变量死锁**：
   - 背景使用 `--color-panel` 暖石深综，Tabs 控制区使用 `#1d1816` 底板，文字层级（`--text-1` 至 `--text-4`）严格锁定，高亮描边一律收缩至 `--brand`。
3. **圆角梯队重合**：
   - 大详情卡边缘圆角严格采用 v4 的大卡片圆角：`--r-lg` (12px)；内联的 beat 卡圆角采用 `--r-md` (8px)，实现和谐的嵌套圆角比例。

---

## 2. 三态流式手势与弹性形变形变交互 (Interaction Design)

我们摒弃了“左侧触发器、右侧大看板”这种割裂的、欠缺卡片一致性的传统控制面板，首创了 **「原位形态编织」** 交互：
- **Idle 状态**：展示为 v4 规范的 16:9 banner，状态芯片亮起。
- **Hover 状态**：banner 纹理与高度不变，下方平滑长出梗概、字数、IMDb audit 评星与前往看板按钮。
- **Click 状态**：
  - 点击卡片瞬间，当前被点击的 card 容器以 **`cubic-bezier(0.34, 1.56, 0.64, 1)` (带有 Q 弹回弹的手势磁头)** 比例，平滑而优雅地放大并撑宽（从 `340px` 拓宽至 `820px` 宽，高度延展至 `580px`），背景无缝叠加 `backdrop-filter: blur(8px)` 的暗色大剧院毛玻璃。
  - 关闭卡片时，大卡原路塌陷回 timeline 原位，完成一次完美的“Stream Handshake”（流式握手交互）。

---

## 3. 功能架构与 Tabs 深度承载 (Outline / Pipeline / Write)

大详情卡内嵌三个生产选项卡，并根据被点击的章节状态，进行**实时的数据与状态树注入**：

### ① Outline (分镜大纲 Tab) ── 100% 交互高保真
- **认证锁状态机**：
  - **已起纲/已完成（Chapter 2 & 3）**：上方印出绿色拟真「已认证印章（✓ APPROVED OUTLINE）」，Beat 卡采用绿色左轨（`border-left-color: var(--accent-green)`），极具杀青神圣感。
  - **待起纲（Chapter 4）**：上方自动切换为橙色「待认证盖印（⚠ OUTLINE PENDING）」，大纲 Beat 卡轨同步呈现琥珀色警戒（`border-left-color: var(--accent-amber)`），点击重开编辑可以重新激活可读写骨架。
- **网文大纲分镜行 (Beat Cards)**：
  - 精确应用我们统一的 `c-selectable-item` 列表骨架，将 PREMISE（蓝色）、CONFLICT（琥珀色）、TURN（品牌粉色）、REVEAL（电影金）、HOOK（红色）五大核心网文 Beat 进行精致的段落配对。

### ② Pipeline (运行流 Tab) ── 轻量示意设计
- 具有真实的 Chemical Develop 胶片冲印进度条与 done 态亮绿、active 态呼吸品牌粉等状态变化，底部终端实时输入该章节的编译日志。

### ③ Write (实机创作 Tab) ── 轻量示意设计
- 左侧外挂大纲的 active Beat 便签，右侧为高对比度的正文书写纸。右上角跳动着 **「● REC / ENGINE PROSE」** 红色录音呼吸灯，表明心流正在录制刻盘中。

---

## 4. 提交 cherry-pick 的最核心交互亮点

- **【卡片原位形变 Q 弹缩放 (Card-to-Panel Morphing)】**：点击哪张卡，哪张卡就原位扩宽生长，伴随轻微阻尼回弹，交互极致流畅愉悦。
- **【已认证/待认证（Green stamp vs Amber stamp）自动变色机制】**：点击 Chapter 2/3 (已认证) 获得全套绿轨剧本；点击 Chapter 4 (待认证) 获得警戒黄轨和 Pending 盖印，为写作协作系统提供高容错性反馈。
