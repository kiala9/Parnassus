import type { AgentName } from "./agent.js";
import type { ChapterTag } from "./routing.js";

// NOTE: `composer` is intentionally NOT here. The composer agent is a
// deterministic context-assembly step (NO LLM CALL — see writing-agents/
// composer.ts), so binding a model/reasoning to it would be a no-op. It stays
// in AgentNameSchema (the pipeline still invokes it internally) but is not a
// routable card. planner + consolidator ARE real LLM agents and remain routable.
export const ROUTABLE_AGENTS = [
  "writer",
  "architect",
  "synopsis",
  "reviser",
  "extractor",
  "reconciler",
  "auditor",
  "auditor-consistency",
  "planner",
  "consolidator",
  "marker",
  "foundation-reviewer",
  "outliner",
  "oracle",
] as const satisfies readonly AgentName[];

export interface AgentMeta {
  muse: string;
  role: string;
  desc: string;
  tone: string;
  defaultTier?: "standard" | "high";
}

export const AGENT_META: Record<(typeof ROUTABLE_AGENTS)[number], AgentMeta> = {
  writer: {
    muse: "厄拉托",
    role: "Writer",
    desc: "负责正文创作与续写",
    tone: "oklch(0.64 0.15 25)",
  },
  architect: {
    muse: "卡利俄佩",
    role: "Architect",
    desc: "章节结构与故事架构规划",
    tone: "oklch(0.60 0.13 250)",
  },
  synopsis: {
    muse: "塔利亚",
    role: "Synopsis",
    desc: "面向读者的作品简介与卖点文案",
    tone: "oklch(0.64 0.15 35)",
  },
  reviser: {
    muse: "波吕许谟尼亚",
    role: "Reviser",
    desc: "对草稿进行润色与风格修订",
    tone: "oklch(0.60 0.13 300)",
  },
  extractor: {
    muse: "克利俄",
    role: "Extractor",
    desc: "从文本中抽取实体与关系",
    tone: "oklch(0.62 0.13 165)",
  },
  reconciler: {
    muse: "墨尔波墨涅",
    role: "Reconciler",
    desc: "检查前后文设定与连贯性",
    tone: "oklch(0.62 0.14 60)",
  },
  auditor: {
    muse: "忒耳普西科瑞",
    role: "Auditor",
    desc: "审校最终版本质量与节奏",
    tone: "oklch(0.60 0.13 200)",
  },
  "auditor-consistency": {
    muse: "摩涅莫绪涅", // Mnemosyne — memory / continuity
    role: "Continuity",
    desc: "周期性长程连续性安全门（阻塞）",
    tone: "oklch(0.58 0.13 285)",
  },
  planner: {
    muse: "欧忒耳佩",
    role: "Planner",
    desc: "章节规划与节奏铺排",
    tone: "oklch(0.61 0.13 130)",
  },
  consolidator: {
    muse: "乌拉尼亚",
    role: "Consolidator",
    desc: "整合状态与归并真相",
    tone: "oklch(0.60 0.13 330)",
  },
  // Flash-tier models miss marker evidence extraction; use a capable default.
  marker: {
    muse: "",
    role: "BookBible issue marker",
    desc: "Extracts per-issue annotations with evidence quotes from reviewer feedback; requires a capable model",
    tone: "",
    defaultTier: "high",
  },
  "foundation-reviewer": {
    muse: "",
    role: "BookBible reviewer",
    desc: "Scores BookBible drafts across quality dimensions",
    tone: "",
  },
  outliner: {
    muse: "",
    role: "Outliner",
    desc: "Proposes outline changes for human review",
    tone: "",
  },
  oracle: {
    muse: "皮媞亚",
    role: "Oracle",
    desc: "市场与榜单情报：扫榜、题材趋势、对标书与开书切入点",
    tone: "oklch(0.62 0.14 45)",
    defaultTier: "high",
  },
};

export const CHAPTER_TAG_LABELS: Record<ChapterTag, string> = {
  opening: "开场",
  buildup: "铺垫",
  climax: "高潮",
  aftermath: "余韵",
  transit: "过渡",
  filler: "日常",
};
