import { ROUTABLE_AGENTS } from "@muses/writing-contracts";

/**
 * Agents shown in the routing UI (Settings page + composer chip). Sourced
 * from the shared ROUTABLE_AGENTS constant — the 9 top-level routable agents
 * (writer / architect / reviser / extractor / reconciler / auditor / planner /
 * composer / consolidator). The auditor sub-modules + reviewers are
 * intentionally excluded; they route via global defaults.
 */
export const MAIN_AGENTS = ROUTABLE_AGENTS;

export type MainAgent = (typeof ROUTABLE_AGENTS)[number];
