/**
 * @muses/writing-agents
 *
 * Concrete agent implementations. Each agent class is constructible
 * directly and registered with the Pipeline's AgentRegistry:
 *
 *   const registry = new AgentRegistry();
 *   registry.register(new ArchitectAgent());
 *   registry.register(new PlannerAgent());
 *   // ...
 *
 * BaseAgent provides shared invoke flow (prompt load + LLM call +
 * parse). ComposerAgent does not use BaseAgent — it has no LLM call.
 */

export const MUSES_AGENTS_VERSION = "0.0.1";

export * from "./base.js";
export * from "./section-boundary-detector.js";
export * from "./architect-resume.js";
export * from "./architect-tool-capability.js";
export * from "./architect-section-complete.js";
export * from "./architect.js";
export * from "./synopsis.js";
export * from "./synopsis-workset.js";
export * from "./architect-v2-validation.js";
export * from "./planner.js";
export * from "./planner-chapter-spec-v2.js";
export * from "./composer.js";
export * from "./writer.js";
export * from "./extractor.js";
export * from "./reconciler.js";
export * from "./reconciler-watchdog.js";
export * from "./auditor.js";
export * from "./continuity-auditor.js";
export * from "./reviser.js";
export * from "./reviser-tool-loop.js";
export * from "./consolidator.js";
export * from "./foundation-reviewer.js";
export * from "./marker-agent.js";
export * from "./revision-relevance-reviewer.js";
export * from "./outliner.js";
export * from "./oracle.js";
export * from "./oracle-parse.js";
