/**
 * Renderer helpers for MarkerIssue semantic location (Task 6).
 * Optional contract fields may lag shared typings — read them here fail-closed.
 */
import {
  isCodexCharacterSemanticTarget,
  parseArchitectCodexEntries,
  parseHookDocument,
  parseStoryFrameDocumentV2,
  repairHookDocument,
  repairVolumeMapDocument,
  type BookBibleSemanticTarget,
  type HookDocumentField,
  type HookDocumentV1,
  type VolumeMapDocumentV1,
  type VolumeMapField,
} from '@muses/writing-formats'
import {
  StoryFrameSemanticTargetSchema,
} from '@muses/writing-contracts'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  LIVE_REANCHOR_CONTENT_CHANGED,
  LIVE_REANCHOR_UNAVAILABLE,
  reanchorSemanticMarkerIssue,
} from '../../../../../shared/semantic-marker-live-reanchor'

/** Optional contract fields (Grok / shared may land incrementally). */
export type MarkerIssueSemanticFields = {
  readonly semanticTarget?: BookBibleSemanticTarget | null
  readonly semanticTargetAvailable?: boolean
  /**
   * Exact section source-map content hash at Marker time.
   * Required for Hook/volume location; mismatch or absent → 位置不可用.
   */
  readonly semanticSourceHash?: string | null
}

export type MarkerIssueWithSemantic = MarkerIssue & MarkerIssueSemanticFields

export const SEMANTIC_LOCATION_UNAVAILABLE = LIVE_REANCHOR_UNAVAILABLE
/** Live section text drifted and could not be uniquely re-anchored. */
export const SEMANTIC_LOCATION_CONTENT_CHANGED = LIVE_REANCHOR_CONTENT_CHANGED

export type SemanticLocationUnavailableReason =
  | typeof SEMANTIC_LOCATION_UNAVAILABLE
  | typeof SEMANTIC_LOCATION_CONTENT_CHANGED

const HOOK_FIELDS = [
  'description',
  'type',
  'status',
  'startChapter',
  'lastAdvancedChapter',
  'expectedPayoff',
  'payoffTiming',
  'coreHook',
  'notes',
] as const satisfies readonly HookDocumentField[]

const VOLUME_FIELDS = [
  'title',
  'theme',
  'emotionalArc',
  'objective',
  'bridgePromise',
  'irreversibleEvent',
] as const satisfies readonly VolumeMapField[]

const HOOK_FIELD_SET: ReadonlySet<string> = new Set(HOOK_FIELDS)
const VOLUME_FIELD_SET: ReadonlySet<string> = new Set(VOLUME_FIELDS)

export function isStructuredSemanticSection(
  section: MarkerIssue['section'],
): section is 'pendingHooks' | 'volumeMap' | 'codexEntries' {
  return (
    section === 'pendingHooks'
    || section === 'volumeMap'
    || section === 'codexEntries'
  )
}

/**
 * V2 foundation drafts have no roles/bookRules workshop slides. Marker issues
 * that still claim those sections are anomalous orphans (must not locate /
 * batch-check / revise from AuditPanel compact cards). V1 always returns false
 * so roles/bookRules keep their normal locate path.
 */
export function isV2AnomalousMarkerIssue(
  issue: Pick<MarkerIssue, 'section'>,
  isV2: boolean,
): boolean {
  if (!isV2) return false
  return issue.section === 'roles' || issue.section === 'bookRules'
}

/**
 * V1 Story Frame remains range-anchored. A Story Frame issue is semantic only
 * when the V2 enrichment fields are present (including an explicit
 * semanticTargetAvailable=false fail-closed result).
 * Codex / Hook / volume are always structured (fail-closed without provenance).
 */
export function isStructuredSemanticIssue(issue: MarkerIssue): boolean {
  if (isStructuredSemanticSection(issue.section)) return true
  if (issue.section !== 'storyFrame') return false
  return (
    issue.semanticTargetAvailable !== undefined
    || issue.semanticTarget?.section === 'story_frame'
    || typeof issue.semanticSourceHash === 'string'
  )
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isHookField(value: unknown): value is HookDocumentField {
  return typeof value === 'string' && HOOK_FIELD_SET.has(value)
}

function isVolumeField(value: unknown): value is VolumeMapField {
  return typeof value === 'string' && VOLUME_FIELD_SET.has(value)
}

/**
 * Strict shape validation for persisted/legacy JSON.
 * Rejects Hook field `id`, volume field `keyResults`, fractional indexes, etc.
 */
export function parseSemanticTarget(
  value: unknown,
): BookBibleSemanticTarget | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>

  if (raw.section === 'pending_hooks') {
    if (typeof raw.recordId !== 'string' || raw.recordId.length === 0) return null
    if (!isHookField(raw.field)) return null
    return {
      section: 'pending_hooks',
      recordId: raw.recordId,
      field: raw.field,
    }
  }

  if (raw.section === 'story_frame') {
    const parsed = StoryFrameSemanticTargetSchema.safeParse(raw)
    return parsed.success ? parsed.data : null
  }

  if (raw.section === 'codex_entries') {
    return isCodexCharacterSemanticTarget(raw) ? raw : null
  }

  if (raw.section !== 'volume_map') return null

  if (raw.list === 'pacingPrinciples') {
    if ('volumeId' in raw && raw.volumeId !== undefined) return null
    if (!isNonNegativeInteger(raw.index)) return null
    return {
      section: 'volume_map',
      list: 'pacingPrinciples',
      index: raw.index,
    }
  }

  if (raw.list === 'keyResults') {
    if (typeof raw.volumeId !== 'string' || raw.volumeId.length === 0) return null
    if (!isNonNegativeInteger(raw.index)) return null
    if ('field' in raw && raw.field !== undefined) return null
    return {
      section: 'volume_map',
      volumeId: raw.volumeId,
      list: 'keyResults',
      index: raw.index,
    }
  }

  if (typeof raw.volumeId !== 'string' || raw.volumeId.length === 0) return null
  if (!isVolumeField(raw.field)) return null
  if ('list' in raw && raw.list !== undefined) return null
  if ('index' in raw && raw.index !== undefined) return null
  return {
    section: 'volume_map',
    volumeId: raw.volumeId,
    field: raw.field,
  }
}

export function readSemanticTarget(
  issue: MarkerIssue,
): BookBibleSemanticTarget | null {
  const extended = issue as MarkerIssueWithSemantic
  if (extended.semanticTargetAvailable === false) return null
  return parseSemanticTarget(extended.semanticTarget)
}

export function readSemanticSourceHash(issue: MarkerIssue): string | null {
  const extended = issue as MarkerIssueWithSemantic
  const hash = extended.semanticSourceHash
  return typeof hash === 'string' && hash.length > 0 ? hash : null
}

export type SemanticLocationResolution =
  | { readonly status: 'available'; readonly target: BookBibleSemanticTarget }
  | {
      readonly status: 'unavailable'
      readonly reason: SemanticLocationUnavailableReason
    }

function projectHooks(raw: string): readonly HookDocumentV1[] {
  try {
    return parseHookDocument(raw).document
  } catch {
    const repaired = repairHookDocument(raw)
    return repaired.document ?? []
  }
}

function projectVolumeMap(raw: string): VolumeMapDocumentV1 | null {
  const repaired = repairVolumeMapDocument(raw)
  return repaired.document ?? null
}

function targetResolvesInDocument(
  target: BookBibleSemanticTarget,
  raw: string,
): boolean {
  if (target.section === 'pending_hooks') {
    if (!isHookField(target.field)) return false
    const hooks = projectHooks(raw)
    return hooks.some((hook) => hook.id === target.recordId)
  }

  if (target.section === 'story_frame') {
    try {
      const parsed = parseStoryFrameDocumentV2(raw)
      return parsed.sourceMap.entries.some((entry) => (
        entry.target.section === 'story_frame'
        && entry.target.cardId === target.cardId
        && entry.target.field === target.field
      ))
    } catch {
      return false
    }
  }

  if (target.section === 'codex_entries') {
    if (!isCodexCharacterSemanticTarget(target)) return false
    try {
      const parsed = parseArchitectCodexEntries(raw)
      return parsed.sourceMap.entries.some((entry) => (
        entry.target.section === 'codex_entries'
        && entry.target.entryId === target.entryId
        && entry.target.kind === target.kind
        && entry.target.field === target.field
      ))
    } catch {
      return false
    }
  }

  const document = projectVolumeMap(raw)
  if (!document) return false

  if ('list' in target && target.list === 'pacingPrinciples') {
    if (!isNonNegativeInteger(target.index)) return false
    return target.index < document.pacingPrinciples.length
  }

  if (!('volumeId' in target)) return false
  const volume = document.volumes.find((entry) => entry.id === target.volumeId)
  if (!volume) return false

  if ('list' in target && target.list === 'keyResults') {
    if (!isNonNegativeInteger(target.index)) return false
    return target.index < volume.keyResults.length
  }

  if ('field' in target) {
    return isVolumeField(target.field)
  }

  return false
}

/**
 * Hook/volume: fail-closed without unique resolvable semantic target.
 * Live hash drift uses shared owner-compatible re-anchor (StoryFrame-style).
 */
export function resolveSemanticIssueLocation(
  issue: MarkerIssue,
  sectionRaw: string,
  markerSourceText?: string,
): SemanticLocationResolution {
  if (!isStructuredSemanticIssue(issue)) {
    return { status: 'unavailable', reason: SEMANTIC_LOCATION_UNAVAILABLE }
  }

  const live = reanchorSemanticMarkerIssue({
    issue,
    sectionText: sectionRaw,
    ...(markerSourceText !== undefined ? { markerSourceText } : {}),
  })
  if (live.status === 'unavailable') {
    return { status: 'unavailable', reason: live.reason }
  }

  if (issue.section === 'pendingHooks' && live.target.section !== 'pending_hooks') {
    return { status: 'unavailable', reason: SEMANTIC_LOCATION_UNAVAILABLE }
  }
  if (issue.section === 'volumeMap' && live.target.section !== 'volume_map') {
    return { status: 'unavailable', reason: SEMANTIC_LOCATION_UNAVAILABLE }
  }
  if (issue.section === 'storyFrame' && live.target.section !== 'story_frame') {
    return { status: 'unavailable', reason: SEMANTIC_LOCATION_UNAVAILABLE }
  }
  if (issue.section === 'codexEntries' && live.target.section !== 'codex_entries') {
    return { status: 'unavailable', reason: SEMANTIC_LOCATION_UNAVAILABLE }
  }

  if (!targetResolvesInDocument(live.target, sectionRaw)) {
    return { status: 'unavailable', reason: SEMANTIC_LOCATION_UNAVAILABLE }
  }

  return { status: 'available', target: live.target }
}

/** CSS / DOM selectors for structured semantic highlight. */
export function semanticTargetSelector(
  target: BookBibleSemanticTarget,
): string {
  if (target.section === 'pending_hooks') {
    const id = cssEscape(target.recordId)
    const field = cssEscape(target.field)
    return `[data-hook-id="${id}"] [data-semantic-field="${field}"]`
  }
  if (target.section === 'story_frame') {
    const cardId = cssEscape(target.cardId)
    const field = cssEscape(target.field)
    return `[data-sf-card="${cardId}"][data-sf-field="${field}"]`
  }
  if (target.section === 'codex_entries') {
    const id = cssEscape(target.entryId)
    const field = cssEscape(target.field)
    return `[data-codex-entry-id="${id}"] [data-semantic-field="${field}"]`
  }
  if ('list' in target && target.list === 'pacingPrinciples') {
    return `[data-semantic-list="pacingPrinciples"][data-semantic-index="${target.index}"]`
  }
  if ('volumeId' in target) {
    const id = cssEscape(target.volumeId)
    if ('list' in target && target.list === 'keyResults') {
      return `[data-volume-id="${id}"] [data-semantic-list="keyResults"][data-semantic-index="${target.index}"]`
    }
    if ('field' in target) {
      const field = cssEscape(target.field)
      return `[data-volume-id="${id}"] [data-semantic-field="${field}"]`
    }
  }
  return ''
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return value.replace(/["\\]/gu, '\\$&')
}
