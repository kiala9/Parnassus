/**
 * Author Codex commit kernel, kept in a leaf module.
 *
 * `book-manager.ts` transitively imports the provider store, which constructs an
 * electron-store at import time and therefore cannot be loaded in a plain test
 * process. Holding this logic here lets tests drive the real commit path — real
 * CodexStore, real manifest store, real coordinator — without booting Electron,
 * so the resume rule below is covered by an actual durable round-trip rather
 * than a mock.
 */
import {
  executeAuthorCodexTransaction,
  type BookTransactionCoordinator,
  type BookTransactionManifestStore,
  type CodexStore,
  type ExecuteAuthorCodexTransactionResult,
} from '@muses/writing-core'
import type { CodexMutationIntent } from '@muses/writing-contracts'

/** Caller-supplied half of an author Codex commit; the stores come from the manager. */
export interface AuthorCodexCommitInput {
  /** Must match the currently-open book exactly. */
  readonly bookId: string
  /** Deterministic, caller-owned; reused verbatim on retry to resume. */
  readonly transactionId: string
  /** Frozen stamp (the durable pending-assistant createdAt), never `new Date()`. */
  readonly now: string
  readonly intents: readonly CodexMutationIntent[]
}

/** Retained per-book identities an author commit runs against. */
export interface AuthorCodexCommitStores {
  readonly codexStore: CodexStore
  readonly manifestStore: Pick<BookTransactionManifestStore, 'readManifest'>
  readonly coordinator: Pick<BookTransactionCoordinator, 'execute'>
}

/**
 * Thrown when a durable transaction id is reused with different content.
 *
 * Identity is derived from the tool call, deliberately NOT from its arguments,
 * so re-approving the same call with edited text lands on the same id. That is
 * what makes an exact retry resumable — but it also means an edited retry would
 * otherwise resume the ORIGINAL transaction while the handler reports the NEW
 * text as written. Refusing is the only honest outcome.
 */
export class AuthorCodexRequestConflictError extends Error {
  readonly transactionId: string

  constructor(transactionId: string) {
    super(
      `author transaction ${transactionId} was already committed with different content; `
      + 'edited arguments cannot reuse a committed tool call',
    )
    this.name = 'AuthorCodexRequestConflictError'
    this.transactionId = transactionId
  }
}

/** Thrown when a commit names a book that is not the open one. */
export class AuthorCodexBookMismatchError extends Error {
  readonly requestedBookId: string
  readonly currentBookId: string | null

  constructor(requestedBookId: string, currentBookId: string | null) {
    super(
      `commitAuthorCodexTransaction: refusing write for book ${requestedBookId}; current book is ${
        currentBookId ?? 'none'
      }`,
    )
    this.name = 'AuthorCodexBookMismatchError'
    this.requestedBookId = requestedBookId
    this.currentBookId = currentBookId
  }
}

/**
 * Fields that legitimately drift between an original commit and a retry, and so
 * must be excluded from the identity comparison.
 *
 * `expectedVersion` / `baseVersion` advance because the first commit bumped the
 * entry; `sourceChapter` advances because the world clock moved on. Neither says
 * anything about what the author asked for.
 */
const VOLATILE_INTENT_FIELDS = new Set(['expectedVersion', 'baseVersion', 'sourceChapter'])

/** Key-order-independent serialization, so field ordering cannot fake a mismatch. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !VOLATILE_INTENT_FIELDS.has(key))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, val]) => `${JSON.stringify(key)}:${stableStringify(val)}`)
  return `{${entries.join(',')}}`
}

/**
 * What the author actually asked for, stripped of everything that moves on its
 * own. Two calls with the same fingerprint are the same operation; a different
 * fingerprint under the same transaction id is a conflict, not a retry.
 */
function authorIntentFingerprint(intents: readonly unknown[]): string {
  return stableStringify(intents)
}

/**
 * Run one author Codex commit against already-resolved stores.
 *
 * RESUME RULE — why the caller's intents are not always used: a retry of the
 * same approved tool call rebuilds its intents from the CURRENT Codex, which has
 * already moved on. An appendUnique update originally planned against version 1
 * gets rebuilt against version 2, and because the clue is already present the
 * re-planned batch collapses to an empty transition set that no longer matches
 * the stored manifest — the coordinator then sees a checksum mismatch instead of
 * a resumable transaction. The intents frozen when the transaction was first
 * prepared are the only faithful description of it, so once a manifest exists
 * for this id they are replayed verbatim (together with their original
 * timestamp) and the caller's freshly-derived intents are discarded. That is
 * what makes a committed retry idempotent.
 */
export function commitAuthorCodexTransactionWith(
  stores: AuthorCodexCommitStores,
  input: AuthorCodexCommitInput,
): ExecuteAuthorCodexTransactionResult {
  // Validate what the CALLER asked for before any replay shortcut, so a resume
  // path can never launder an empty or malformed request into a success.
  if (!Array.isArray(input.intents) || input.intents.length === 0) {
    throw new Error('commitAuthorCodexTransaction: intents must be a non-empty array')
  }

  const existing = stores.manifestStore.readManifest(input.transactionId)
  // A manifest without recorded intents cannot be replayed faithfully; fall
  // back to the caller's rather than committing an empty transaction.
  const frozen = existing?.intents
  const canReplay = existing != null && Array.isArray(frozen) && frozen.length > 0

  if (canReplay) {
    // Same durable identity MUST mean the same operation. Without this an
    // edited re-approval would resume the original transaction and the handler
    // would report the edited text as committed while disk still holds the
    // original — a phantom success.
    if (authorIntentFingerprint(input.intents) !== authorIntentFingerprint(frozen)) {
      throw new AuthorCodexRequestConflictError(input.transactionId)
    }
  }

  return executeAuthorCodexTransaction({
    bookId: input.bookId,
    transactionId: input.transactionId,
    now: canReplay ? existing.createdAt : input.now,
    intents: (canReplay
      ? frozen
      : input.intents) as Parameters<typeof executeAuthorCodexTransaction>[0]['intents'],
    codexStore: stores.codexStore,
    manifestStore: stores.manifestStore,
    coordinator: stores.coordinator,
  })
}
