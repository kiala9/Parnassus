/**
 * Deterministic identity for author-originated Codex writes (recordSecret /
 * recordClue).
 *
 * The same approved tool call must produce byte-identical transaction and
 * entity ids on every retry, including after a process restart, so
 * `executeAuthorCodexTransaction` can resume the existing manifest instead of
 * writing a second transaction. Two properties make that work:
 *
 * - Identity is derived ONLY from the call's coordinates (which book, which
 *   session, which assistant message, which provider tool call). Tool ARGUMENTS
 *   are deliberately never hashed: re-approving the same call with edited args
 *   must collide with the original id so the coordinator reports a mismatch
 *   rather than silently writing a divergent second record.
 * - The variable part of every id is a hex digest, so hostile input (a provider
 *   tool-call id containing `../`, `:`, or a NUL) can never reach a path
 *   segment. The provider id is hashed, never used directly.
 *
 * Fields are length-prefixed before hashing so that no two distinct field
 * tuples can share a preimage (`("ab","c")` must not collide with `("a","bc")`).
 */
import { createHash } from 'node:crypto'

/** Distinct id spaces derived from the same call coordinates. */
export type AuthorCodexIdDomain = 'transaction' | 'secret' | 'clue'

/**
 * Human-readable, path-safe prefixes. These are fixed literals, never derived
 * from input, so they cannot carry hostile characters.
 */
const DOMAIN_PREFIX: Record<AuthorCodexIdDomain, string> = {
  transaction: 'authortx',
  secret: 'secret',
  clue: 'clue',
}

/** 128 bits of digest — collision-free in practice, still a short path segment. */
const DIGEST_CHARS = 32

/**
 * Coordinates of one approved tool call. Every field is required: a missing
 * field would silently widen the id space and let unrelated calls collide.
 */
export interface AuthorCodexCallIdentity {
  readonly bookId: string
  readonly sessionId: string
  readonly assistantMsgId: string
  readonly toolCallId: string
}

function assertNonBlank(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`authorCodexId: ${field} must be a non-empty string`)
  }
}

/**
 * Unambiguous encoding: each part contributes its UTF-8 byte length (as a
 * fixed-width decimal) then a separator then its bytes. Length-prefixing is
 * what makes the concatenation injective.
 */
function lengthPrefixed(parts: readonly string[]): string {
  return parts.map((part) => `${Buffer.byteLength(part, 'utf8')}:${part}`).join('')
}

/**
 * Derive the deterministic id for one (domain, call) pair.
 *
 * Same call + same domain → same id, forever. Different domain → different id,
 * so a secret and its transaction never share a name. Different call → different
 * id, so two separate approvals are two independent operations even when the
 * author typed identical text.
 */
export function authorCodexId(
  domain: AuthorCodexIdDomain,
  identity: AuthorCodexCallIdentity,
): string {
  assertNonBlank(identity.bookId, 'bookId')
  assertNonBlank(identity.sessionId, 'sessionId')
  assertNonBlank(identity.assistantMsgId, 'assistantMsgId')
  assertNonBlank(identity.toolCallId, 'toolCallId')

  const digest = createHash('sha256')
    .update(
      lengthPrefixed([
        domain,
        identity.bookId,
        identity.sessionId,
        identity.assistantMsgId,
        identity.toolCallId,
      ]),
      'utf8',
    )
    .digest('hex')
    .slice(0, DIGEST_CHARS)

  return `${DOMAIN_PREFIX[domain]}-${digest}`
}
