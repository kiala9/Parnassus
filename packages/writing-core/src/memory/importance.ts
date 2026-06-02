/**
 * PM-2: derive importance prior + recency decay constants from a fact's
 * predicate category and provenance. Pure. predicate stays free-text;
 * classify() is a soft keyword heuristic with a `default` catch-all.
 */

import type { TemporalFact } from "@muses/writing-contracts";

export type FactCategory =
  | "world_rule"
  | "character_core"
  | "plot_arc"
  | "relationship_state"
  | "item_state"
  | "knowledge_state"
  | "belief_state"
  | "scene_detail"
  | "temporary_state"
  | "default";

/** Substring keyword table; first matching category wins. Order matters:
 *  more specific buckets first. */
const CATEGORY_KEYWORDS: ReadonlyArray<[FactCategory, readonly string[]]> = [
  ["belief_state", ["误以为", "以为", "相信", "怀疑"]],
  ["knowledge_state", ["知道", "得知", "不知", "察觉", "发现真相"]],
  ["item_state", ["拥有", "拿着", "随身", "失去", "丢", "交给", "藏", "夺", "持有", "佩戴"]],
  ["world_rule", ["规则", "定律", "法则", "禁忌", "体系"]],
  ["character_core", ["讨厌", "喜欢", "性格", "信念", "出身", "天赋"]],
  ["plot_arc", ["承诺", "立誓", "计划", "伏笔", "目标", "复仇"]],
  ["relationship_state", ["结识", "敌对", "结盟", "师从", "爱上", "决裂"]],
  ["scene_detail", ["在场", "位于", "身处", "穿着", "天气"]],
  ["temporary_state", ["受伤", "昏迷", "醉", "疲惫", "中毒"]],
];

export function classify(predicate: string): FactCategory {
  for (const [cat, kws] of CATEGORY_KEYWORDS) {
    if (kws.some((k) => predicate.includes(k))) return cat;
  }
  return "default";
}

const CATEGORY_WEIGHT: Record<FactCategory, number> = {
  world_rule: 1.0,
  character_core: 0.95,
  plot_arc: 0.9,
  knowledge_state: 0.85,
  belief_state: 0.8,
  relationship_state: 0.75,
  item_state: 0.7,
  temporary_state: 0.45,
  scene_detail: 0.35,
  default: 0.5,
};

/** Slow-decay categories barely fade; transient ones fade fast. Units: chapters. */
const CATEGORY_TAU: Record<FactCategory, number> = {
  world_rule: Infinity,
  character_core: Infinity,
  plot_arc: 60,
  knowledge_state: 40,
  belief_state: 40,
  relationship_state: 30,
  item_state: 25,
  temporary_state: 6,
  scene_detail: 4,
  default: 20,
};

function provenanceWeight(p: TemporalFact["provenance"]): number {
  return p === "authored" ? 1.0 : 0.7;
}

export interface DerivedFactMeta {
  category: FactCategory;
  importancePrior: number; // 0..1
  recencyTau: number; // chapters; Infinity = effectively no decay
}

export function deriveFactMeta(fact: TemporalFact): DerivedFactMeta {
  const category = classify(fact.predicate);
  return {
    category,
    importancePrior: CATEGORY_WEIGHT[category] * provenanceWeight(fact.provenance),
    recencyTau: CATEGORY_TAU[category],
  };
}

/**
 * Typed exponential recency decay in [0,1]. Distance anchor depends on
 * category: long-lived facts (world_rule/character_core) never decay;
 * stateful facts (item/relationship) decay from lastEvidenceChapter (a stale
 * fact re-evidenced recently stays warm); scene/temporary decay from source.
 */
export function recencyScore(fact: TemporalFact, atChapter: number): number {
  const { category, recencyTau } = deriveFactMeta(fact);
  if (recencyTau === Infinity) return 1.0;
  const anchorChapter =
    category === "item_state" ||
    category === "relationship_state" ||
    category === "knowledge_state" ||
    category === "belief_state"
      ? fact.lastEvidenceChapter ?? fact.sourceChapter
      : fact.sourceChapter;
  const distance = Math.max(0, atChapter - anchorChapter);
  return Math.exp(-distance / recencyTau);
}
