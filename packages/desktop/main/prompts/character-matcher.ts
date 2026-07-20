/**
 * Editor-prompt auto-relevance: name-only substring matching of tracked
 * characters against the scan text (selection + preceding prose).
 *
 * Kept deliberately decoupled from the writing-contracts RuntimeState shape —
 * it accepts the minimal MatchableCharacter fields it actually reads, so the
 * real Character (which has these plus more) is structurally assignable at the
 * IPC boundary, and the matcher stays trivially unit-testable.
 */

export interface MatchableCharacter {
  id: string
  name: string
  role: string
  // Explicitly `| undefined`: under exactOptionalPropertyTypes the real
  // Character's optional fields are `string | undefined`, and without this the
  // structural assignability this module documents does not actually hold.
  currentState?: string | undefined
  currentLocation?: string | undefined
  knownInfo?: string[] | undefined
}

export interface MatchOptions {
  /** Max characters to return after role-priority sort. Default 6. */
  topK?: number
  /** Optional cap on total rendered length (chars). */
  tokenBudget?: number
}

const ROLE_PRIORITY: Record<string, number> = {
  protagonist: 0,
  antagonist: 1,
  ally: 2,
  minor: 3,
  mentioned: 4,
}

/**
 * Compact one-line render of a character for prompt injection — never dumps the
 * whole record. "name · role · state · location（knownInfo…）".
 */
export function renderCharacter(c: MatchableCharacter): string {
  const head = [c.name, c.role, c.currentState, c.currentLocation].filter(
    (x): x is string => typeof x === 'string' && x.length > 0,
  )
  let line = head.join(' · ')
  if (c.knownInfo && c.knownInfo.length > 0) {
    line += `（${c.knownInfo.slice(0, 2).join('；')}）`
  }
  return line
}

/**
 * Return the characters whose name appears as a substring of scanText, sorted
 * by role priority (protagonist first), capped at topK and an optional token
 * budget. Zero hits → empty array.
 */
export function matchCharacters(
  scanText: string,
  characters: readonly MatchableCharacter[] | undefined | null,
  opts: MatchOptions = {},
): MatchableCharacter[] {
  if (!characters || characters.length === 0 || !scanText) return []
  const { topK = 6, tokenBudget } = opts
  const hits = characters.filter(
    (c) => !!c.name && c.name.length > 0 && scanText.includes(c.name),
  )
  hits.sort(
    (a, b) => (ROLE_PRIORITY[a.role] ?? 99) - (ROLE_PRIORITY[b.role] ?? 99),
  )
  let picked = hits.slice(0, topK)
  if (tokenBudget && tokenBudget > 0) {
    const out: MatchableCharacter[] = []
    let used = 0
    for (const c of picked) {
      const cost = renderCharacter(c).length
      if (used + cost > tokenBudget && out.length > 0) break
      out.push(c)
      used += cost
    }
    picked = out
  }
  return picked
}
