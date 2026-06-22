# Parnassus Chapter Card ONCLICK — 极简在轨原位向下拉伸抽屉自述 (toto)

基于用户的最新高质感视觉指示（向下的黄色框与箭头），我们彻底颠覆了“弹窗/蒙版”的传统思路，将 CLICK 状态升级为 **「在轨原位垂直下拉抽屉」 (In-Place Timeline Vertical Extension)**。

详情面板完全包裹在 `350px` 的卡片内部，点击直接向下方平滑拉伸长出。这一交互设计彻底消除了弹窗遮罩对心流的割裂，保持了最极致的沉浸感与时间线视觉流。

全量高保真代码、动态交互脚本、与多章节（已完成、已起纲、待起纲）的数据注入逻辑已 100% 落地于 `designs/picker-codesign/cards/toto-chapter-onclick.html`。

---

## 1. 100% 贴合 v4 视觉遗产 ── 原位垂直拉伸美学

为捍卫卡片的固有风格，我们实现了彻底的在轨融合：
1. **在轨原位延伸 (No Screen Takeover)**：
   - 彻底剪除 `.modal-overlay` 蒙版，详情工作台 `.onclick-drawer` 直接嵌套在 `.card` 容器内部。
   - 点击时，卡片获得 `.clicked` 状态，触发 `max-height: 1000px` 极其顺滑的物理向下展开拉伸（完全匹配 Image 1 中的黄色下垂框与剪头指示）。
2. **像素级一致性继承**：
   - 采用 v4 规范中 `#171312` 极暗温暖石质灰板底作为详情抽屉的背景。
   - 完美适配 Timeline flex 布局，利用 `align-items: flex-start` 确保单个卡片垂直拉伸时不会破坏或抢占其他相邻卡片的排版空间。

---

## 2. 详情选项卡 (Tabs) 在 350px 极窄视口内的极致微调

要在 `350px` 宽度的卡壳内塞下 Outline、Pipeline 和 Write 三大功能区，排版必须进行极致的高凝聚力微缩：

### ① Outline (分镜大纲 Tab)
- **极简大纲认证标 (Cert-strip)**：
  - **已起纲/已完成（Chapter 2 & 3）**：绿色的「已认证盖章（✓ APPROVED）」，配以极窄的重开编辑小钮。
  - **待起纲（Chapter 4）**：琥珀色的「待认证盖章（⚠ PENDING）」，点击触发起草大纲循环。
  - 骨架全量继承 `c-selectable-item`，beat 轨（`PREMISE` / `CONFLICT` / `TURN` 等）在 300px 宽度内进行微缩：标签与标题排成一排，描述文字折行，极易阅读。

### ② Pipeline (冲印流程 Tab)
- 冲洗进度轨道微缩为 `PL → AD → RC → WT` 紧凑圆形节点，配备微型的 done 态亮绿、active 态呼吸品牌粉等状态变化，底部打印极简冲印日志。

### ③ Write (正文录制 Tab)
- 在卡壳底部拉开黑色正文刻录带，跳动着 **「● RECORDING」** 红色录音呼吸灯，可直接预览或撰写 prose 文本。

---

## 3. 提交 cherry-pick 的最核心交互亮点

- **【在轨下拉交互 (In-Place Extension)】**：点击任何节点，原卡底座原地直接往下流式滑出工作详情。卡片逻辑、高度、圆角和阴影与悬停状态浑然一体。
- **【关闭回弹 (Drawer Collapse)】**：点击头部右侧 `✕` 按钮，详情抽屉向上极速滑回，卡片流畅退回 Hover 状态，操作体验极其解压。
- **【多卡排他保护 (Exclusive Mutual Exclusion)】**：当点击新卡片时，其余已展开卡片会自动向上平滑塌陷关闭，时刻保持排版界面的整洁度。
