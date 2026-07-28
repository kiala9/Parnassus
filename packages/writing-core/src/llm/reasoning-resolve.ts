/**
 * resolveEffectiveReasoning — turn a route's stored reasoning effort into the
 * pi-ai effort actually sent at dispatch.
 *
 * Precedence:
 *   1. An explicit request effort (the chat/session path already resolved one).
 *   2. Otherwise the route's stored effort:
 *        'none'              → undefined (explicit off)
 *        undefined/'default' → lowest supported level (auto-on)
 *        'max'               → 'xhigh', then clamp to supported
 *        concrete level      → clamp to supported (unsupported → lowest)
 *
 * pi-ai is the single source of truth for which levels a model supports.
 */
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type { Model } from "@earendil-works/pi-ai";
import type { ReasoningEffort } from "@muses/writing-contracts";
import type { AgentReasoningEffort } from "./agent-runtime.js";

const looseSupported = getSupportedThinkingLevels as unknown as (
  model: Model<string>,
) => string[];

type ModelWithLiveReasoning = Model<string> & {
  readonly reasoningEfforts?: readonly string[];
};

const NATIVE_REASONING_EFFORTS = new Set<AgentReasoningEffort>([
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

/** pi-ai supported levels minus 'off', as our AgentReasoningEffort vocab (lowest first). */
function supportedEfforts(model: Model<string> | undefined): AgentReasoningEffort[] {
  if (!model) return [];
  const live = (model as ModelWithLiveReasoning).reasoningEfforts?.filter(
    (level): level is AgentReasoningEffort =>
      NATIVE_REASONING_EFFORTS.has(level as AgentReasoningEffort),
  );
  if (live && live.length > 0) return [...live];
  return looseSupported(model).filter(
    (l): l is AgentReasoningEffort => l !== "off",
  );
}

export function resolveEffectiveReasoning(
  explicit: AgentReasoningEffort | undefined,
  routeEffort: ReasoningEffort | undefined,
  model: Model<string> | undefined,
): AgentReasoningEffort | undefined {
  if (explicit !== undefined) return explicit;
  if (routeEffort === "none") return undefined;
  const supported = supportedEfforts(model);
  if (routeEffort === undefined || routeEffort === "default") return supported[0];
  const wanted: AgentReasoningEffort =
    routeEffort === "max" && !supported.includes("max") ? "xhigh" : routeEffort;
  return supported.includes(wanted) ? wanted : supported[0];
}
