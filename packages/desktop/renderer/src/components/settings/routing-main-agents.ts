import { ROUTABLE_AGENTS } from "@muses/writing-contracts";

/**
 * Agents shown in the routing UI (Settings page + composer chip). Sourced
 * from the shared ROUTABLE_AGENTS constant — writer / architect / synopsis / reviser /
 * extractor / reconciler / auditor / auditor-consistency (the continuity gate,
 * muse 摩涅莫绪涅) / planner / consolidator. `composer` is excluded because it
 * is a deterministic context-assembly step with no LLM call (see
 * routing-agents.ts). An agent left unconfigured here falls back to the global
 * default route until the user binds a model on its card.
 */
export const MAIN_AGENTS = ROUTABLE_AGENTS;

export type MainAgent = (typeof ROUTABLE_AGENTS)[number];
