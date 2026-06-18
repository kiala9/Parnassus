// P8-2 HR1: the declarative ownership contract for the Character/Hook
// projection. `routeDelta` (writing-core) splits a delta by this partition;
// `projectCodexToRuntimeState` reassembles by it; S3/S4 UI uses it to mark
// codex-owned fields read-only in the runtime view. Keep in lock-step with
// CharacterSchema / HookSchema (the tests assert exact key coverage).

export type FieldOwner = "codex" | "runtime";

export const CHARACTER_FIELD_OWNERSHIP = {
  id: "codex",
  name: "codex",
  role: "codex",
  aliases: "codex",
  tags: "codex",
  contrastDetail: "codex",
  currentLocation: "runtime",
  currentState: "runtime",
  knownInfo: "runtime",
  unknownInfo: "runtime",
} as const satisfies Record<string, FieldOwner>;

export const HOOK_FIELD_OWNERSHIP = {
  id: "codex",
  description: "codex",
  type: "codex",
  startChapter: "codex",
  expectedPayoff: "codex",
  payoffTiming: "codex",
  promoted: "codex",
  coreHook: "codex",
  dependsOn: "codex",
  status: "runtime",
  lastAdvancedChapter: "runtime",
  notes: "runtime",
} as const satisfies Record<string, FieldOwner>;
