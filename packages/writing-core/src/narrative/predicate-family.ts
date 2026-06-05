export type PredicateFamily = "possession" | "location" | "alive_state" | "relationship_stance";

const FAMILY_KEYWORDS: ReadonlyArray<{
  readonly family: PredicateFamily;
  readonly keywords: readonly string[];
}> = [
  { family: "possession", keywords: ["拥有", "持有", "握有", "握着", "拿着", "佩戴"] },
  { family: "location", keywords: ["位于", "身处", "到达", "停留"] },
  { family: "alive_state", keywords: ["死亡", "丧生", "活着", "存活"] },
  { family: "relationship_stance", keywords: ["忠于", "敌视"] },
];

const EXACT_TRANSITION_PREDICATES = ["死"] as const;

const TRANSITION_PREDICATE_KEYWORDS = [
  "背叛",
  "得知",
  "知道",
  "发现",
  "揭露",
  "告知",
  "夺走",
  "抢走",
  "夺去",
  "失去",
  "丢失",
  "交出",
  "告别",
  "离开",
  "重伤",
  "受伤",
  "和解",
  "结盟",
  "反目",
  "决裂",
  "觉醒",
  "学会",
  "继承",
] as const;

export function classifyPredicateFamily(predicate: string): PredicateFamily | undefined {
  if (isTransitionPredicate(predicate)) return undefined;
  for (const { family, keywords } of FAMILY_KEYWORDS) {
    if (keywords.some((keyword) => predicate.includes(keyword))) {
      return family;
    }
  }
  return undefined;
}

export function isTransitionPredicate(predicate: string): boolean {
  return EXACT_TRANSITION_PREDICATES.some((keyword) => predicate === keyword)
    || TRANSITION_PREDICATE_KEYWORDS.some((keyword) => predicate.includes(keyword));
}
