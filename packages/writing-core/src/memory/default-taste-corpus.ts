import type { TasteCategory, TasteSeverity } from "@muses/writing-contracts";

/**
 * One default taste-rule spec. `seedDefaultTasteRules()` (taste.ts) maps these
 * to full TasteRule[] (assigning id/createdAt/status:"active"/source:"seeded").
 */
export interface TasteCorpusEntry {
  readonly text: string;
  readonly category: TasteCategory;
  readonly severity: TasteSeverity;
  readonly bannedTokens?: readonly string[];
  readonly group?: string;
}

/**
 * Default 去AI味 taste corpus — transcribed from the user's《通用消色咒语》PDF
 * (text layer broken; transcribed from page renders, blacklist verbatim).
 *
 * A. bannedTokens groups (category "ai-tell") — checkable banned words/phrases.
 * B. 句式模板 / 禁描写特征 (structure / show-tell) — templated patterns w/ placeholders.
 * C. 16 qualitative rules (diction/rhythm/dialogue/structure) — directives.
 *
 * Conflict priority (encoded in the auditor prompt, not per-rule): 原意锁死 > 黑名单 > 句式节奏 > 其他.
 * Caution: over-applying (硬堆细节躲黑名单) makes prose worse — taste is guidance, not mechanical substitution.
 */
export const DEFAULT_TASTE_CORPUS: readonly TasteCorpusEntry[] = [
  // ---- A. 黑名单（bannedTokens） ----
  {
    text: "禁用 AI 腔单字",
    category: "ai-tell",
    severity: "hard",
    group: "单字",
    bannedTokens: ["涌"],
  },
  {
    text: "禁用 AI 腔词汇",
    category: "ai-tell",
    severity: "hard",
    group: "词汇",
    bannedTokens: [
      "穹顶", "琉璃", "烫金", "鎏金", "氤氲", "生命密码", "动态密码", "数据流",
      "数据板", "细密", "嗡鸣", "寂静", "炸响", "抓手", "风口", "闭环", "交响曲",
      "量子纠缠", "钢铁洪流", "微不可察", "摩斯电码", "敦煌壁画", "范式", "微电流",
      "风中残烛", "呜咽", "颔首", "图景", "声纹", "闷哼", "死死", "硬是",
    ],
  },
  {
    text: "禁用 AI 腔陈词（沉默类）",
    category: "ai-tell",
    severity: "hard",
    group: "沉默类",
    bannedTokens: ["没说话", "没接话", "没有人回答", "安静了一瞬", "沉默了片刻", "仍是不说话"],
  },
  {
    text: "禁用 AI 腔陈词（手指类）",
    category: "ai-tell",
    severity: "hard",
    group: "手指类",
    bannedTokens: [
      "指尖轻叩", "无意识摩挲", "指尖掠过", "指尖在虚空中划过", "无意识捻着",
      "无意识攥紧衣角", "指节泛白", "指甲掐入掌心",
    ],
  },
  {
    text: "禁用 AI 腔陈词（嘴唇类）",
    category: "ai-tell",
    severity: "hard",
    group: "嘴唇类",
    bannedTokens: ["嘴唇微动却无声", "嘴唇动了动没出声", "抿紧唇", "咬下唇", "唇瓣微颤"],
  },
  {
    text: "禁用 AI 腔陈词（语气声音类）",
    category: "ai-tell",
    severity: "hard",
    group: "语气声音类",
    bannedTokens: [
      "语气平静得像在陈述天气", "语气轻得像在聊家常", "像在读报告",
      "声音比预想的要平稳", "喉结滚了滚", "声音像从水底传上来",
    ],
  },
  {
    text: "禁用 AI 腔陈词（眼神类）",
    category: "ai-tell",
    severity: "hard",
    group: "眼神类",
    bannedTokens: ["目光钉在", "眼睛没笑", "目光很静像一盏不晃的灯"],
  },
  {
    text: "禁用 AI 腔陈词（神态类）",
    category: "ai-tell",
    severity: "hard",
    group: "神态类",
    bannedTokens: [
      "瞳孔剧烈收缩", "眼神热切", "目光里毫不遮掩", "死死盯着",
      "脸上带着笑意", "显得有些兴奋", "脸上的笑意", "一脸震惊",
    ],
  },
  {
    text: "禁用 AI 腔陈词（动作类）",
    category: "ai-tell",
    severity: "hard",
    group: "动作类",
    bannedTokens: [
      "深吸一口气缓缓地", "缓缓地深吸一口气", "嘴角勾起一抹弧度",
      "嘴角勾起一抹冷笑", "嘴角勾起一抹玩味", "脸上堆满了笑",
      "指节因用力而发白", "摸紧了拳头", "身子一僵", "身体一僵",
    ],
  },
  {
    text: "禁用 AI 腔堆砌形容词",
    category: "ai-tell",
    severity: "hard",
    group: "形容词类",
    bannedTokens: [
      "锐利的", "不容置疑", "不易察觉", "彻骨的冰寒", "淬毒",
      "轮廓分明的下颌", "难以置信的", "恐怖如斯", "彻骨的",
      "冰冷", "深邃", "森然", "死寂", "纯粹",
    ],
  },
  {
    text: "禁用陈腐比喻（扩充自 wuhang-complete 黑名单）",
    category: "ai-tell",
    severity: "hard",
    group: "陈腐比喻",
    bannedTokens: [
      "如潮水般退去", "像滴入水面的墨水般扩散", "每个字都像钉子一样钉进",
      "像一盆冰水", "像一把精准的刻刀", "像千年寒冰", "像一根滚烫的钢针",
      "像一记重锤", "像被一盆冷水", "仿佛被一记",
    ],
  },
  {
    text: "禁用 AI 腔陈词（其他）",
    category: "ai-tell",
    severity: "hard",
    group: "其他陈词",
    bannedTokens: [
      "在风中凌乱", "在舌尖炸开", "刻在DNA里", "肉眼可见", "肉香藏不住",
      "把所有波澜都藏在水面以下", "按下暂停键", "未来不必是寒冬", "从水底浮上来",
      "动作精准而无效", "将死未死的呼吸", "一个人碎了",
    ],
  },
  {
    text: "禁用 AI 腔陈词（温度触感类）",
    category: "ai-tell",
    severity: "hard",
    group: "温度触感类",
    bannedTokens: ["温热的", "稳定的暖黄色光芒", "掌心是温的", "手心是干的"],
  },
  {
    text: "禁用 AI 腔逻辑废话（用行为展示，不要直接陈述角色知道/相信/觉得什么）",
    category: "ai-tell",
    severity: "hard",
    group: "逻辑废话类",
    bannedTokens: [
      "他知道", "他明白了", "他相信", "他意识到", "他忽然想到",
      "不得不说", "毋庸置疑", "这意味着", "值得注意的是", "不难发现",
      "总而言之", "电光火石之间", "说时迟那时快",
      "心中一动", "心中一凛", "心里一沉", "心里一惊", "心里咯噔一下",
      "一股暖流涌上心头", "一股无名火", "心里莫名涌起",
      "眼神中闪过一丝", "眼神中闪过一抹", "眼中闪过一丝",
      "他的眼神说明了一切", "他的表情说明了一切", "他的语气说明了一切",
      "带着某种", "一丝难以掩饰", "声音很轻却带着",
    ],
  },
  {
    text: "缓冲区观察词（疑似 AI 高频，尽量避免）；「羁绊」必须取原始含义、禁用异化含义；「比喻」慎用",
    category: "ai-tell",
    severity: "soft",
    group: "缓冲区",
    bannedTokens: ["刺目", "闷响", "层层叠叠", "猛地", "硬生生", "锁孔", "听诊器", "琴弦", "瞬间", "忽然间", "陡然"],
  },

  // ---- B. 句式模板 / 禁描写特征 ----
  {
    text:
      "避免模板化套路句式（带 XX 占位）：XX没有看XX；目光快速扫过XX；重复这个数字；一拳打在XX，震下簌簌灰尘；手指在XX边缘来回踏着；手指在XX敲了XX；微微一X；骤然一X；那就XX；下意识地XX；翻了个面扣在XX；钉在XX；XX写得很死；手覆上XX；XX到如果不是一直XX，根本不会注意到；是在XX时XX的；砂纸刮过XX；看了XX很长时间。",
    category: "structure",
    severity: "soft",
    group: "套路句式",
  },
  {
    text:
      "禁用模板化表情表达情绪（手部/眉毛/嘴唇局部小动作），改用整体姿态或行为体现心情。",
    category: "show-tell",
    severity: "soft",
    group: "禁描写特征",
    bannedTokens: [
      "拍掌心", "攥紧拳头", "指尖泛白", "绞衣角", "手指蜷缩", "摩挲指节",
      "眉峰微蹙", "挑眉", "眉梢一挑", "眉头紧锁",
      "抿紧唇", "咬下唇", "唇瓣微颤", "唇角下压",
    ],
  },

  // ---- C. 定性规则（text） ----
  {
    text: "节奏：主动用「动作打断对话」或「环境介入叙述」打破单调；让读者气息不畅、需回读的句子都是坏句子，重塑节奏优先于复杂意象。",
    category: "rhythm",
    severity: "soft",
  },
  {
    text: "过渡短语禁令：严格限制「他开始……」「他试图……」这类过滤短语，直接描写动作本身。",
    category: "diction",
    severity: "hard",
  },
  {
    text: "修饰名词时优先用顿号或减词，替代「的」字链。",
    category: "diction",
    severity: "soft",
  },
  {
    text: "设定优先：禁止为了简洁牺牲设定，人物设定一致性优先。",
    category: "structure",
    severity: "hard",
  },
  {
    text: "删去所有不贡献新信息、仅增「文艺感」的形容词或副词。",
    category: "diction",
    severity: "soft",
  },
  {
    text: "破除固态句式：绝对禁止「不是…而是…」及其变体（并不是…而是…／并非…实为…／不是…是…／这无关…与…有关）；改为直接陈述、直供体验。",
    category: "structure",
    severity: "hard",
  },
  {
    text: "对话语气词保留：禁止删/替/加任何语气词（啦/啊/吧/嘛）；不确定就保留原文。",
    category: "dialogue",
    severity: "hard",
  },
  {
    text: "减少直接情绪描述（如「他愤怒地说」），转用动作/中断/用词变化体现；尽量让角色说完整段、减少不必要分段；灵活用提示语前/中/后/无四摆法。",
    category: "dialogue",
    severity: "soft",
  },
  {
    text: "处理孤立终止短句：禁止孤立短句，改写为带场景/感受的自然完整句。",
    category: "structure",
    severity: "soft",
  },
  {
    text: "原型锁死：核心词/场景感觉不变，禁无意义同义替换；禁把具体概括为抽象（「简单的菜」→「简餐」丢情感）；禁删「应该/好像/似乎」等推测词。",
    category: "diction",
    severity: "hard",
  },
  {
    text: "破碎倒装与割裂短句：倒装/拆分成分归位（主体+位置+动作）；换掉干瘪动词；能一句话说清的不拆两句。",
    category: "structure",
    severity: "soft",
  },
  {
    text: "禁重复感知描写：禁「反复/又看了一眼/再三确认」等同一信息源多次感知；优先删除，或改为一次性行为+后果。",
    category: "structure",
    severity: "hard",
  },
  {
    text: "语气等级 L1/L2/L3：L3 庄重/文学词（搏斗/凝视/蹒跚等）严禁改动；L2 中性可微调语序、不改词义；L1 日常可微口语化。禁把庄重词口语化（搏斗→打、凝视→看）。",
    category: "diction",
    severity: "hard",
  },
  {
    text: "提升流畅、去英文直译腔；至少拆掉「是……的」结构。",
    category: "diction",
    severity: "soft",
  },
  {
    text: "呈现代替注释：用画面/具体细节代替解释；读者能从画面得出的不再写一遍；禁替读者数数、禁刻意标注情感节点。",
    category: "structure",
    severity: "soft",
  },
  {
    text: "禁用「死」形容电子设备/机器/系统失灵（屏幕死了/系统死了/机器死了等）；除非原文明确拟人化。",
    category: "diction",
    severity: "hard",
  },
];
