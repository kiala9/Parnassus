export type PredicateFamily = "possession" | "location" | "alive_state";

const FAMILY_KEYWORDS: ReadonlyArray<{
  readonly family: PredicateFamily;
  readonly keywords: readonly string[];
}> = [
  { family: "possession", keywords: ["拥有", "持有", "握有", "握着", "拿着", "佩戴"] },
  { family: "location", keywords: ["在", "位于", "身处", "到达", "停留"] },
  { family: "alive_state", keywords: ["死", "死亡", "丧生", "活着", "存活"] },
];

export function classifyPredicateFamily(predicate: string): PredicateFamily | undefined {
  for (const { family, keywords } of FAMILY_KEYWORDS) {
    if (keywords.some((keyword) => predicate.includes(keyword))) {
      return family;
    }
  }
  return undefined;
}
