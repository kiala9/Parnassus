export type PredicateFamily = "possession" | "location" | "alive_state" | "relationship_stance";

const FAMILY_KEYWORDS: ReadonlyArray<{
  readonly family: PredicateFamily;
  readonly keywords: readonly string[];
}> = [
  {
    family: "possession",
    keywords: [
      "拥有", "持有", "握有", "握着", "拿着", "佩戴",
      "握", "攥", "揣", "抱着", "背着", "挎着",
      "提着", "戴着", "穿着", "收着", "藏着", "带着",
    ],
  },
  {
    family: "location",
    keywords: [
      "位于", "身处", "到达", "停留",
      "身在", "站在", "坐在", "躺在", "蹲在",
      "躲在", "藏在", "困在", "留在", "守在",
      // NOTE: 裸"在"未加入——.includes() 子串匹配会导致"存在/现在/正在"误判为 location。
      // 待 TODO[P7-2-#1] 前缀/分词匹配重构后再启用。
      // NOTE: "处于"亦移除——泛义状态系动词（处于昏迷/劣势/巅峰），几乎不接地点，易误判。
    ],
  },
  {
    family: "alive_state",
    keywords: [
      "死亡", "丧生", "活着", "存活",
      "身亡", "丧命", "毙命", "咽气", "苟活", "复活", "还活着",
      // NOTE: "重伤濒死"含子串"重伤"（transition 关键词），会被 isTransitionPredicate 优先拦截。
      // 待 TODO[P7-2-#1] family-aware transition 重构后重新归族。
    ],
  },
  {
    family: "relationship_stance",
    keywords: ["忠于", "敌视"],
  },
];

// P7-2-#1 resolved: the multi-meaning movement verbs 进入/来到/前往/抵达 now live in
// the location TRANSITION group below (bridge recognition), NOT the state keyword
// list. classifyPredicateFamily returns undefined for any isTransitionPredicate(),
// so they read as moves that bridge a location change, never as a competing 位于 state.

const TRANSITION_PREDICATE_GROUPS: ReadonlyArray<{
  readonly family: PredicateFamily | undefined;
  readonly exact?: readonly string[];
  readonly keywords?: readonly string[];
}> = [
  {
    family: "alive_state",
    exact: ["死"],
  },
  {
    family: "relationship_stance",
    keywords: ["背叛", "和解", "结盟", "反目", "决裂"],
  },
  {
    family: "location",
    keywords: [
      // departures
      "告别",
      "离开",
      "离去",
      "走了",
      "赶往",
      "奔向",
      "转移",
      "撤离",
      // arrivals / entries (P7-2-#1 resolved): an on-page move INTO a place is a
      // location transition that bridges a state change. Transition-only —
      // classifyPredicateFamily returns undefined for any isTransitionPredicate(),
      // so these never double as a 位于-style state. Multi-char + specific to avoid
      // the .includes() substring trap (cf. the 在/存在/现在 note above).
      "跨进",
      "跨入",
      "走进",
      "迈入",
      "步入",
      "踏入",
      "闯入",
      "进去",
      "进入",
      "来到",
      "前往",
      "抵达",
    ],
  },
  {
    family: "possession",
    keywords: [
      "夺走",
      "抢走",
      "夺去",
      "失去",
      "丢失",
      "交出",
      "夺取",
      "缴获",
      "没收",
      "赠",
      "赠予",
      "转交",
      "遗失",
      "掉了",
      "遗落",
      "典当",
    ],
  },
  {
    family: undefined,
    keywords: [
      "得知",
      "知道",
      "发现",
      "揭露",
      "告知",
      "重伤",
      "受伤",
      "觉醒",
      "学会",
      "继承",
    ],
  },
];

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
  return TRANSITION_PREDICATE_GROUPS.some(({ exact = [], keywords = [] }) =>
    exact.some((keyword) => predicate === keyword)
    || keywords.some((keyword) => predicate.includes(keyword))
  );
}

export function transitionFamilyOf(predicate: string): PredicateFamily | undefined {
  for (const { family, exact = [], keywords = [] } of TRANSITION_PREDICATE_GROUPS) {
    if (
      exact.some((keyword) => predicate === keyword)
      || keywords.some((keyword) => predicate.includes(keyword))
    ) {
      return family;
    }
  }
  return undefined;
}
