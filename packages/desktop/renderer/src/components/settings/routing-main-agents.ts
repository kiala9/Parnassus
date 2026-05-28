import type { AgentName } from "@muses/writing-contracts";

/**
 * Agents listed in the Simple view of Settings.Routing. New agents added to
 * AgentNameSchema are NOT automatically surfaced here — extend this list
 * explicitly when a new agent becomes user-relevant.
 */
export const MAIN_AGENTS = [
  "writer",
  "reviser",
  "planner",
  "extractor",
  "reconciler",
  "auditor",
] as const satisfies readonly AgentName[];

export type MainAgent = (typeof MAIN_AGENTS)[number];
