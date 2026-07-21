// P8-2 HR1: the declarative ownership contract for the Character/Hook
// projection. `projectCodexToRuntimeState` reassembles by this partition; S3/S4
// UI uses it to mark codex-owned fields read-only in the runtime view. Keep in
// lock-step with CharacterSchema / HookSchema (the tests assert exact key
// coverage).
//
// The legacy delta-routing bridge (writing-core) used to split a delta by this
// same partition; it was retired in RETIRE-b T9, and approve now asserts those
// buckets are absent rather than translating them.

export type FieldOwner = "codex" | "runtime";

export const CHARACTER_FIELD_OWNERSHIP = {
  id: "codex",
  name: "codex",
  role: "codex",
  aliases: "codex",
  tags: "codex",
  contrastDetail: "codex",
  currentLocation: "codex",
  currentState: "codex",
  knownInfo: "codex",
  unknownInfo: "codex",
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
  status: "codex",
  lastAdvancedChapter: "codex",
  notes: "codex",
} as const satisfies Record<string, FieldOwner>;
