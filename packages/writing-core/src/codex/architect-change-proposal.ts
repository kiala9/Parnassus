/**
 * P9·Architect-c — pure chapter≥1 change-proposal builder.
 * desired CodexEntryInput[] + current store + optional prior managed ids
 * → pending CodexChangeProposal | null. No filesystem writes.
 */
import {
  CodexChangeProposalSchema,
  CodexEntryPatchSchema,
  CodexMutationIntentSchema,
  type CodexChangeProposal,
  type CodexEntry,
  type CodexEntryInput,
  type CodexEntryPatch,
  type CodexKind,
  type CodexMutationIntent,
} from "@muses/writing-contracts";

export class ArchitectChangeProposalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ArchitectChangeProposalError";
    this.code = code;
  }
}

export interface BuildArchitectChangeProposalArgs {
  readonly bookId: string;
  readonly proposalId: string;
  /** Chapter that authored this proposal; must be ≥ 1. */
  readonly sourceChapter: number;
  readonly desired: readonly CodexEntryInput[];
  readonly current: readonly CodexEntry[];
  /** Prior architect-managed ids; removed ids become archive intents. */
  readonly priorManagedIds?: readonly string[] | null;
  readonly createdAt?: string;
  readonly rationale?: string;
  readonly evidenceNote?: string;
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a as object).sort();
  const bk = Object.keys(b as object).sort();
  if (ak.length !== bk.length) return false;
  return ak.every(
    (k, i) =>
      k === bk[i] &&
      deepEqual(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
      ),
  );
}

function asJson(value: unknown): Json {
  return value === undefined ? null : (JSON.parse(JSON.stringify(value)) as Json);
}

/** Mutable envelope fields compared / patched (never id/kind/version/source/timestamps). */
interface MutableView {
  name: string;
  status: string;
  aliases: string[];
  tags: string[];
  links: unknown[];
  legacyKeys: string[];
  description?: string;
  notes?: string;
  revealChapter?: number;
  visibilityRange?: [number, number];
  data: Record<string, unknown>;
}

function baseArrays(input: {
  aliases?: string[] | undefined;
  tags?: string[] | undefined;
  links?: unknown[] | undefined;
  legacyKeys?: string[] | undefined;
}): Pick<MutableView, "aliases" | "tags" | "links" | "legacyKeys"> {
  return {
    aliases: input.aliases ?? [],
    tags: input.tags ?? [],
    links: input.links ?? [],
    legacyKeys: input.legacyKeys ?? [],
  };
}

function normalizeCharacterData(data: Record<string, unknown>): Record<string, unknown> {
  return {
    role: data.role,
    ...(data.contrastDetail !== undefined ? { contrastDetail: data.contrastDetail } : {}),
    ...(data.motivation !== undefined ? { motivation: data.motivation } : {}),
    ...(data.weaknesses !== undefined ? { weaknesses: data.weaknesses } : {}),
    ...(data.blindSpots !== undefined ? { blindSpots: data.blindSpots } : {}),
    ...(data.quirkAllowlist !== undefined ? { quirkAllowlist: data.quirkAllowlist } : {}),
    ...(data.signatureTics !== undefined ? { signatureTics: data.signatureTics } : {}),
    ...(data.voice !== undefined ? { voice: data.voice } : {}),
    ...(data.growthArc !== undefined ? { growthArc: data.growthArc } : {}),
    behavioralConstraints: (data.behavioralConstraints as string[] | undefined) ?? [],
    ...(data.legacyRoleContent !== undefined
      ? { legacyRoleContent: data.legacyRoleContent }
      : {}),
    ...(data.currentLocation !== undefined ? { currentLocation: data.currentLocation } : {}),
    ...(data.currentState !== undefined ? { currentState: data.currentState } : {}),
    knownInfo: (data.knownInfo as string[] | undefined) ?? [],
    unknownInfo: (data.unknownInfo as string[] | undefined) ?? [],
  };
}

function normalizeHookData(data: Record<string, unknown>): Record<string, unknown> {
  return {
    description: data.description,
    type: data.type ?? "mystery",
    startChapter: data.startChapter,
    ...(data.expectedPayoff !== undefined ? { expectedPayoff: data.expectedPayoff } : {}),
    ...(data.payoffTiming !== undefined ? { payoffTiming: data.payoffTiming } : {}),
    ...(data.promoted !== undefined ? { promoted: data.promoted } : {}),
    ...(data.coreHook !== undefined ? { coreHook: data.coreHook } : {}),
    ...(data.dependsOn !== undefined ? { dependsOn: data.dependsOn } : {}),
    ...(data.lastAdvancedChapter !== undefined
      ? { lastAdvancedChapter: data.lastAdvancedChapter }
      : {}),
    ...(data.notes !== undefined ? { notes: data.notes } : {}),
    ...(data.hookStatus !== undefined ? { hookStatus: data.hookStatus } : {}),
  };
}

function normalizeSecretData(data: Record<string, unknown>): Record<string, unknown> {
  return {
    text: data.text,
    secretKind: data.secretKind,
    status: data.status,
    clues: (data.clues as unknown[] | undefined) ?? [],
    ...(data.revealChapter !== undefined ? { revealChapter: data.revealChapter } : {}),
    authorApproved: data.authorApproved ?? false,
    ...(data.revealSchedule !== undefined ? { revealSchedule: data.revealSchedule } : {}),
  };
}

function normalizeWorldRuleData(data: Record<string, unknown>): Record<string, unknown> {
  return {
    ruleType: data.ruleType,
    scope: data.scope,
    constraints: (data.constraints as string[] | undefined) ?? [],
    ...(data.forbiddenAbilities !== undefined
      ? { forbiddenAbilities: data.forbiddenAbilities }
      : {}),
    ...(data.raw !== undefined ? { raw: data.raw } : {}),
  };
}

function normalizeCheatData(data: Record<string, unknown>): Record<string, unknown> {
  return {
    cheatType: data.cheatType,
    maxLevel: data.maxLevel,
    ...(data.currentLevel !== undefined ? { currentLevel: data.currentLevel } : {}),
    ...(data.progress !== undefined ? { progress: data.progress } : {}),
    abilities: (data.abilities as string[] | undefined) ?? [],
    usageConstraints: (data.usageConstraints as string[] | undefined) ?? [],
    ...(data.sideEffects !== undefined ? { sideEffects: data.sideEffects } : {}),
  };
}

function normalizeGlossaryData(data: Record<string, unknown>): Record<string, unknown> {
  return {
    fields: (data.fields as Record<string, string> | undefined) ?? {},
  };
}

function normalizeData(kind: CodexKind, data: unknown): Record<string, unknown> {
  const d = (data ?? {}) as Record<string, unknown>;
  switch (kind) {
    case "character":
      return normalizeCharacterData(d);
    case "hook":
      return normalizeHookData(d);
    case "secret":
      return normalizeSecretData(d);
    case "world_rule":
      return normalizeWorldRuleData(d);
    case "cheat":
      return normalizeCheatData(d);
    case "glossary":
      return normalizeGlossaryData(d);
  }
}

function mutableFromEntry(entry: CodexEntry): MutableView {
  return {
    name: entry.name,
    status: entry.status,
    ...baseArrays(entry),
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    ...(entry.notes !== undefined ? { notes: entry.notes } : {}),
    ...(entry.revealChapter !== undefined ? { revealChapter: entry.revealChapter } : {}),
    ...(entry.visibilityRange !== undefined
      ? { visibilityRange: entry.visibilityRange }
      : {}),
    data: normalizeData(entry.kind, entry.data),
  };
}

function mutableFromDesired(desired: CodexEntryInput): MutableView {
  return {
    name: desired.name,
    status: desired.status ?? "active",
    ...baseArrays(desired),
    ...(desired.description !== undefined ? { description: desired.description } : {}),
    ...(desired.notes !== undefined ? { notes: desired.notes } : {}),
    ...(desired.revealChapter !== undefined
      ? { revealChapter: desired.revealChapter }
      : {}),
    ...(desired.visibilityRange !== undefined
      ? { visibilityRange: desired.visibilityRange }
      : {}),
    data: normalizeData(desired.kind, desired.data),
  };
}

function copyContinuityField(
  current: MutableView,
  desired: MutableView,
  field: string,
): void {
  if (Object.prototype.hasOwnProperty.call(current.data, field)) {
    desired.data[field] = structuredClone(current.data[field]);
  } else {
    delete desired.data[field];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Architect regeneration owns definitions, not chapter-evolved continuity.
 * Keep AUTO/AUTHOR_LOCK fields at their current values so omission/defaults
 * in a regenerated foundation cannot propose destructive resets.
 */
function preserveContinuityOwnedFields(
  kind: CodexKind,
  current: MutableView,
  desired: MutableView,
): MutableView {
  const preserved: MutableView = {
    ...desired,
    data: structuredClone(desired.data),
  };

  if (kind === "character") {
    for (const field of [
      "currentLocation",
      "currentState",
      "knownInfo",
      "unknownInfo",
    ]) {
      copyContinuityField(current, preserved, field);
    }

    const currentGrowth = current.data.growthArc;
    const desiredGrowth = preserved.data.growthArc;
    if (
      isRecord(currentGrowth)
      && typeof currentGrowth.currentStage === "string"
    ) {
      preserved.data.growthArc = isRecord(desiredGrowth)
        ? { ...desiredGrowth, currentStage: currentGrowth.currentStage }
        : structuredClone(currentGrowth);
    }
  } else if (kind === "hook") {
    for (const field of ["lastAdvancedChapter", "hookStatus", "notes"]) {
      copyContinuityField(current, preserved, field);
    }
    if (current.notes !== undefined) {
      preserved.notes = current.notes;
    } else {
      delete preserved.notes;
    }
  } else if (kind === "cheat") {
    for (const field of ["currentLevel", "progress"]) {
      copyContinuityField(current, preserved, field);
    }
  }

  return preserved;
}

type FieldSpec = {
  readonly path: string;
  /** When desired lacks the field, emit unset if current has it. */
  readonly unsettable?: boolean;
};

const BASE_FIELDS: readonly FieldSpec[] = [
  { path: "name" },
  { path: "status" },
  { path: "aliases" },
  { path: "tags" },
  { path: "links" },
  { path: "legacyKeys" },
  { path: "description", unsettable: true },
  { path: "notes", unsettable: true },
  { path: "revealChapter", unsettable: true },
  { path: "visibilityRange", unsettable: true },
];

const DATA_FIELDS: Record<CodexKind, readonly FieldSpec[]> = {
  character: [
    { path: "data.role" },
    { path: "data.contrastDetail", unsettable: true },
    { path: "data.motivation", unsettable: true },
    { path: "data.weaknesses", unsettable: true },
    { path: "data.blindSpots", unsettable: true },
    { path: "data.quirkAllowlist", unsettable: true },
    { path: "data.signatureTics", unsettable: true },
    { path: "data.voice", unsettable: true },
    { path: "data.growthArc", unsettable: true },
    { path: "data.behavioralConstraints" },
    { path: "data.legacyRoleContent", unsettable: true },
    { path: "data.currentLocation", unsettable: true },
    { path: "data.currentState", unsettable: true },
    { path: "data.knownInfo" },
    { path: "data.unknownInfo" },
  ],
  hook: [
    { path: "data.description" },
    { path: "data.type" },
    { path: "data.startChapter" },
    { path: "data.expectedPayoff", unsettable: true },
    { path: "data.payoffTiming", unsettable: true },
    { path: "data.promoted", unsettable: true },
    { path: "data.coreHook", unsettable: true },
    { path: "data.dependsOn", unsettable: true },
    { path: "data.lastAdvancedChapter", unsettable: true },
    { path: "data.notes", unsettable: true },
    { path: "data.hookStatus", unsettable: true },
  ],
  secret: [
    { path: "data.text" },
    { path: "data.secretKind" },
    { path: "data.status" },
    { path: "data.clues" },
    { path: "data.revealChapter", unsettable: true },
    { path: "data.authorApproved" },
    { path: "data.revealSchedule", unsettable: true },
  ],
  world_rule: [
    { path: "data.ruleType" },
    { path: "data.scope" },
    { path: "data.constraints" },
    { path: "data.forbiddenAbilities", unsettable: true },
    { path: "data.raw", unsettable: true },
  ],
  cheat: [
    { path: "data.cheatType" },
    { path: "data.maxLevel" },
    { path: "data.currentLevel", unsettable: true },
    { path: "data.progress", unsettable: true },
    { path: "data.abilities" },
    { path: "data.usageConstraints" },
    { path: "data.sideEffects", unsettable: true },
  ],
  glossary: [{ path: "data.fields" }],
};

function getPath(view: MutableView, path: string): unknown {
  if (!path.startsWith("data.")) {
    return (view as unknown as Record<string, unknown>)[path];
  }
  return view.data[path.slice("data.".length)];
}

function buildPatch(
  kind: CodexKind,
  current: MutableView,
  desired: MutableView,
): CodexEntryPatch | null {
  const ops: Array<{ op: "set"; field: string; value: unknown } | { op: "unset"; field: string }> =
    [];

  for (const spec of [...BASE_FIELDS, ...DATA_FIELDS[kind]]) {
    const curVal = getPath(current, spec.path);
    const desVal = getPath(desired, spec.path);
    if (deepEqual(curVal, desVal)) continue;

    if (desVal === undefined && spec.unsettable) {
      if (curVal !== undefined) {
        ops.push({ op: "unset", field: spec.path });
      }
      continue;
    }

    ops.push({ op: "set", field: spec.path, value: desVal });
  }

  if (ops.length === 0) return null;
  return CodexEntryPatchSchema.parse({ kind, ops });
}

function defaultEvidence(note: string, sourceChapter: number) {
  return {
    note,
    refs: [`chapter:${sourceChapter}`],
  };
}

/**
 * Build a pending CodexChangeProposal from desired vs current.
 * Returns null when there are no create/update/archive intents.
 */
export function buildArchitectChangeProposal(
  args: BuildArchitectChangeProposalArgs,
): CodexChangeProposal | null {
  if (!Number.isInteger(args.sourceChapter) || args.sourceChapter < 1) {
    throw new ArchitectChangeProposalError(
      "invalid_source_chapter",
      `sourceChapter must be an integer ≥ 1, got ${args.sourceChapter}`,
    );
  }

  const byId = new Map(args.current.map((e) => [e.id, e]));
  const desiredIds = new Set<string>();
  const intents: CodexMutationIntent[] = [];
  const evidenceNote =
    args.evidenceNote?.trim() ||
    `architect chapter ${args.sourceChapter} change proposal`;

  for (const desired of args.desired) {
    const id = desired.id;
    if (!id) {
      throw new ArchitectChangeProposalError(
        "missing_id",
        `desired ${desired.kind} entry "${desired.name}" is missing required id`,
      );
    }
    if (desiredIds.has(id)) {
      throw new ArchitectChangeProposalError(
        "duplicate_desired_id",
        `duplicate desired id ${id}`,
      );
    }
    desiredIds.add(id);

    const current = byId.get(id);
    if (!current) {
      intents.push(
        CodexMutationIntentSchema.parse({
          action: "create",
          entry: {
            ...desired,
            source: "architect",
            sourceChapter: args.sourceChapter,
          },
          expectedVersion: null,
          evidence: defaultEvidence(evidenceNote, args.sourceChapter),
          sourceChapter: args.sourceChapter,
        }),
      );
      continue;
    }

    if (current.kind !== desired.kind) {
      throw new ArchitectChangeProposalError(
        "kind_mismatch",
        `kind mismatch for ${id}: desired ${desired.kind}, current ${current.kind}`,
      );
    }

    const curView = mutableFromEntry(current);
    const desView = preserveContinuityOwnedFields(
      current.kind,
      curView,
      mutableFromDesired(desired),
    );
    if (deepEqual(curView, desView)) continue;

    const patch = buildPatch(current.kind, curView, desView);
    if (!patch) continue;

    intents.push(
      CodexMutationIntentSchema.parse({
        action: "update",
        id,
        kind: current.kind,
        expectedVersion: current.version,
        baseVersion: current.version,
        patch,
        evidence: defaultEvidence(evidenceNote, args.sourceChapter),
        sourceChapter: args.sourceChapter,
      }),
    );
  }

  for (const managedId of args.priorManagedIds ?? []) {
    if (desiredIds.has(managedId)) continue;
    const current = byId.get(managedId);
    if (!current) {
      throw new ArchitectChangeProposalError(
        "missing_current",
        `prior managed id ${managedId} missing from current store; cannot archive`,
      );
    }
    intents.push(
      CodexMutationIntentSchema.parse({
        action: "archive",
        id: managedId,
        kind: current.kind,
        expectedVersion: current.version,
        baseVersion: current.version,
        evidence: defaultEvidence(evidenceNote, args.sourceChapter),
        sourceChapter: args.sourceChapter,
      }),
    );
  }

  if (intents.length === 0) return null;

  return CodexChangeProposalSchema.parse({
    id: args.proposalId,
    bookId: args.bookId,
    intents,
    ...(args.rationale !== undefined ? { rationale: args.rationale } : {}),
    status: "pending",
    fieldDeltas: [],
    createdAt: args.createdAt ?? new Date().toISOString(),
    generatedBy: { agent: "architect" },
  });
}
