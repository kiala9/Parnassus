# Parnassus Card Overhaul — 「电影放映 / 剧场美学」卡片语言提案 (toto)

本项目提案旨在探索一种感性、具备强烈物理质感与仪式感的全新 Parnassus 卡片视觉流 —— **「电影胶片 / 剧场放映 (Cinema & Celluloid)」**。

该隐喻将“小说写作/修改/审计”视作“编剧、胶片剪辑、导演打板、影评放映”的动态流转历程，让 AI 协作流程产生强烈的戏剧仪式感，同时高度贴合 Parnassus 已有的暗色石质 (Warm-stone) 的底座 Token。

---

## 1. 电影剧场隐喻体系：五大代表卡片重塑

我们选取了五类最核心的卡片进行像素级电影重塑，全量代码已落地于 `designs/picker-codesign/cards/toto-cinema.html`：

### ① Chapter Card (章节卡) ── 电影标题画面 & 卡司墙 (Title Frame & Billing Block)
- **电影意象**：章节是作品上映的经典片头。
- **设计落地**：
  - 采用 **16:9 电影级宽幅底座** 渲染章节主图（利用径向渐变混色表现放映机投射的光束晕染）。
  - 卡片下半部首创 **「电影署名墙」 (Billing Block)** 风格，使用高凝聚力、极小字重 Mono 字体展现写作卡司（如 `A PARNASSUS ORIGINAL PRODUCTION &bull; WRITTEN BY WRITER AGENT`）。
  - 右下角配备拟真 **媒体播控台 (Media Player Controls)**：Rewind (回溯历史)、Play (语音叙事朗读)、Fast-Forward (快进剧情线)，使静态卡片动态化。

### ② Transcript-Completion Card (完成卡 / 任务卡) ── 啪嗒打板场记板 (The Interactive Clapperboard)
- **电影意象**：章节规划或大纲产出完结（对应真实的 `ToolCallCard`）是剪辑杀青、打板落地的瞬间。
- **设计落地**：
  - **100% 映射真实功能数据（图1对齐）**：摒弃无实际业务关联的 Scene/Take 臆测元数据。完美复刻真实 `ToolCallCard` 的 done 态渲染层。
  - **打板标题与绿彩条轨**：卡片左侧具有真实的绿色指标轨道（`border-left: 3px solid var(--accent-green)`），顶部保留打板器的黑白斜条，标题完全复现真实业务：`✓ planner 完成 • 出第21-22章细纲`，右侧配备高对比度 `已存档` 状态徽章。
  - **剧照卡式交付物清单 (Celluloid Deliverables)**：以高质感的内联行排列生成的 deliverables。左侧为红粉色微透圆角 Check 框（完全对齐图1截图），右侧配有极其点睛的 `查看 ›` 珊瑚红文本动作链（对应 dispatcher 触发的 `parnassus:open-run`）。
  - **清脆的打板交互**：当鼠标 Hover 悬停在卡片上时，打板条将产生 `rotate(-4deg)` 优雅弹起与落下的物理回弹效果。
  - **存档脚标（Done Foot）**：底部融入真实脚注 `细纲已存档 &bull; 之后跑到这几章自动认领（直进 composer）`，以导演手记的形式进行电影化包装。

### ③ Revise-EditOp Card (修稿比对) ── 胶片拼接剪辑台 (Director's Cut Splice Joint)
- **电影意象**：修稿是导演剪辑台上的胶片物理拼接与缝合。
- **设计落地**：
  - 引入垂直的 **「胶片拼接缝」 (Splice Join Line)**，采用黑白相间的虚线，左右分别标示为 `ORIGINAL PRINT` (老胶片，Del 框) 与 `FINAL CUT` (新母带，Add 框)。
  - **物理底片滤镜**：左半屏 Del 底色透出极淡的 `--accent-red` 胶片红滤镜，右半屏 Add 底色透出极淡的 `--accent-green` 胶片绿滤镜，实现极致优雅的视觉差。
  - 底部缝合轨显示胶片缝合状态（`Applied to Main Reel &bull; MATCH: 92%`）。

### ④ Audit-Score Card (审计评分) ── IMDb 影评评星 & 调音台滑轨 (IMDb Critic & Sound Board)
- **电影意象**：AI 审计是对原稿品质的专业院线影评。
- **设计落地**：
  - 引入了被高度授权的唯一亮色 Accent ── **IMDb 黄金星徽标 (`--cinema-gold`)**，大号显示评分（如 `8.8 / 10`）。
  - **调音台轨道 (Sound-mixing Board)**：将极其枯燥的雷达图或数值百分比，重构为胶片电影调音台上的 **动态推子滑轨**（Pacing, Tension, Logic 对应调音轨道），色彩从 `--brand` 向 `--cinema-gold` 线性渐变渐宽，兼顾极高可读性与专业质感。

### ⑤ Proposal Card (情节提议) ── 连绵不绝的 35mm 胶片流 (Sprocket Hole Belt & Film Frames)
- **电影意象**：多重剧情提案是整盘胶片里并列的胶片格。
- **设计落地**：
  - 在卡片顶部和底部拉出两条黑色的 **「齿孔皮带」 (Sprocket-hole Belt)**，内置均匀的 Kodak 矩形齿孔（通过内阴影与极淡高光呈现 punched hole 物理打孔感）。
  - 各剧情方案以 **横向胶片格 (Film Frame Nodes)** 排开。
  - 悬停于单个草稿帧时，该胶片格后方会亮起如“投影机透射光束”般的柔和 brand 荧光阴影，将该帧内容“高亮投射”出来。

---

## 2. Parnassus 底座规范与色彩纪律守卫

尽管整体隐喻极具颠覆性与艺术张力，但我们在底盘工程约束上做到了 **严丝合缝的规整**：

1. **零硬编码色相坚守**：
   - 牢牢锁死在 Parnassus 的原有色轴之上。面板底色采用 `--color-panel` 配合超暗剧院背景；文字采用 `--text-1` 至 `--text-4` 的层级分配；Del/Add 严格复用 `--accent-red` 和 `--accent-green`。
   - **黄金 Accent 绝对控制**：评分组件唯一增加了 `--cinema-gold: #ffc107`，该颜色在 IMDb 金标和调音台端点发挥点睛之笔，绝不溢出或干扰其他业务颜色。
2. **圆角梯队收敛**：
   - 标准卡片采用标准的 `--r-lg` (12px)；内联情节帧采用 `--r-md` (8px)；场记徽标采用 `--r-pill` 和 `--r-xs`。
3. **事实清单（Inventory）完美闭环**：
   - 彻底在 Revise-EditOp 中剪除了 `#3aa66f` 等不规则绿，统一由规范的 `--accent-green` 渲染 Final Cut 轨道。
   - Chapter Card 完全摒弃了混乱的 rail 宽度，使用 16:9 banner frame + dasher 缝隙线完美替代，规避了边框宽度混杂。

---

## 3. 供 Romi / 用户 cherry-pick 的三处最独特决策

1. **【场记打板物理悬停动画】**：极其解压。每一次鼠标滑过 Transcript Card，场记板都会高频弹动打板。这是一个可以瞬间提升桌面 App 情感化和愉悦感（Wow Moment）的设计。
2. **【调音台推子轨道】**：以高对比度的滑动条代替普通的进度条，不仅完美对应了 Sound Matrix 这一写作术语，也提供了前所未有的数据美学。
3. **【播控投影仪控制器 (Projection Deck)】**：
   - 在 Spec 界面顶部集成了三个真实的纯 CSS 放映级开关：
     - **35mm Projector Flicker**：打开时，全屏呈现极其微弱的复古 35mm 胶片放映机灯泡的高频呼吸微光；
     - **Golden-Era Sepia**：在卡壳上方附加一层高质感暖色底色与滤镜；
     - **Draft Specs**：将卡片高亮标注为金黄色虚线，透出圆角、投影、长宽比等设计说明 callout。
