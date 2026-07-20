import {
  CodexMutationIntentSchema,
  SecretClueSchema,
  type CodexEntry,
  type CodexMutationIntent,
  type SecretClue,
} from "@muses/writing-contracts";
import type { RecordClueArgs, RecordSecretArgs } from "../memory/secrets.js";
import { runtimeIdForEntry, SECRET_LEGACY_PREFIX } from "./project.js";

type CreateIntent = Extract<CodexMutationIntent, { action: "create" }>;
type UpdateIntent = Extract<CodexMutationIntent, { action: "update" }>;
type SecretEntry = Extract<CodexEntry, { kind: "secret" }>;

export interface BuildAuthorSecretCreateIntentContext {
  readonly secretId: string;
  readonly sourceChapter: number;
}

export interface BuildAuthorSecretCreateIntentResult {
  readonly secretId: string;
  readonly intent: CreateIntent;
}

export interface BuildAuthorClueAppendIntentContext {
  readonly clueId: string;
  readonly sourceChapter: number;
  readonly entries: readonly CodexEntry[];
}

export interface BuildAuthorClueAppendIntentResult {
  readonly clue: SecretClue;
  /** Canonical Codex id, distinct from the runtime-facing recordClue secretId. */
  readonly targetEntryId: string;
  readonly intent: UpdateIntent;
}

/** Stable typed failure for a caller attempting to reuse a clue id with new content. */
export class AuthorClueIdentityConflictError extends Error {
  readonly code = "clue_id_conflict" as const;
  readonly clueId: string;
  readonly targetEntryId: string;

  constructor(clueId: string, targetEntryId: string) {
    super(`clue id conflict: ${clueId} on secret ${targetEntryId}`);
    this.name = "AuthorClueIdentityConflictError";
    this.clueId = clueId;
    this.targetEntryId = targetEntryId;
  }
}

const SECRET_NAME_MAX_CHARS = 40;

function assertNonBlankText(value: unknown, builder: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${builder}: text must be non-blank`);
  }
}

function secretName(text: string, secretId: string): string {
  return text.trim().slice(0, SECRET_NAME_MAX_CHARS) || secretId;
}

/** Match appendUnique's structural equality for the strict SecretClue shape. */
function cluesAreExactlyEqual(left: SecretClue, right: SecretClue): boolean {
  return left.id === right.id
    && left.text === right.text
    && left.plantedChapter === right.plantedChapter
    && left.misleading === right.misleading
    && Object.prototype.hasOwnProperty.call(left, "misleading")
      === Object.prototype.hasOwnProperty.call(right, "misleading");
}

/** Build the side-effect-free canonical create intent for consented recordSecret. */
export function buildAuthorSecretCreateIntent(
  args: RecordSecretArgs,
  ctx: BuildAuthorSecretCreateIntentContext,
): BuildAuthorSecretCreateIntentResult {
  assertNonBlankText(args.text, "buildAuthorSecretCreateIntent");

  const parsed = CodexMutationIntentSchema.parse({
    action: "create",
    expectedVersion: null,
    entry: {
      id: ctx.secretId,
      kind: "secret",
      name: secretName(args.text, ctx.secretId),
      source: "manual",
      sourceChapter: ctx.sourceChapter,
      revealChapter: args.revealChapter,
      data: {
        text: args.text,
        secretKind: args.kind ?? "other",
        status: "hidden",
        clues: [],
        revealChapter: args.revealChapter,
        authorApproved: true,
        revealSchedule: `第${args.revealChapter}章揭晓`,
      },
    },
    evidence: {
      note: "author-approved recordSecret",
    },
    sourceChapter: ctx.sourceChapter,
  });

  if (parsed.action !== "create") {
    throw new Error("buildAuthorSecretCreateIntent: schema returned a non-create intent");
  }
  return { secretId: ctx.secretId, intent: parsed };
}

/** Build the side-effect-free canonical appendUnique intent for consented recordClue. */
export function buildAuthorClueAppendIntent(
  args: RecordClueArgs,
  ctx: BuildAuthorClueAppendIntentContext,
): BuildAuthorClueAppendIntentResult {
  assertNonBlankText(args.text, "buildAuthorClueAppendIntent");

  const clue = SecretClueSchema.parse({
    id: ctx.clueId,
    text: args.text,
    plantedChapter: args.plantedChapter,
    ...(args.misleading === true ? { misleading: true } : {}),
  });
  const matches = ctx.entries.filter(
    (entry): entry is SecretEntry =>
      entry.kind === "secret"
      && entry.status !== "archived"
      && runtimeIdForEntry(entry, SECRET_LEGACY_PREFIX) === args.secretId,
  );

  if (matches.length === 0) {
    throw new Error(`unknown secretId: ${args.secretId}`);
  }
  if (matches.length > 1) {
    throw new Error(`ambiguous secretId: ${args.secretId}`);
  }

  const target = matches[0]!;
  const sameIdClues = target.data.clues.filter((existing) => existing.id === clue.id);
  if (sameIdClues.some((existing) => !cluesAreExactlyEqual(existing, clue))) {
    throw new AuthorClueIdentityConflictError(clue.id, target.id);
  }

  const parsed = CodexMutationIntentSchema.parse({
    action: "update",
    id: target.id,
    kind: "secret",
    expectedVersion: target.version,
    baseVersion: target.version,
    patch: {
      kind: "secret",
      ops: [
        {
          op: "appendUnique",
          field: "data.clues",
          value: clue,
        },
      ],
    },
    evidence: {
      note: "author-approved recordClue",
      field: "data.clues",
    },
    sourceChapter: ctx.sourceChapter,
  });

  if (parsed.action !== "update") {
    throw new Error("buildAuthorClueAppendIntent: schema returned a non-update intent");
  }
  return { clue, targetEntryId: target.id, intent: parsed };
}
