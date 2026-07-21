/**
 * Live re-anchor for modern Hook/volume MarkerIssues when section text drifts.
 * Main + renderer must share this — no first-match computeAnchor authorization.
 */
import {
  parseArchitectCodexEntries,
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  resolveBookBibleSemanticTarget,
  stableContentHash,
} from '@muses/writing-formats'
import type {
  AuditAnchor,
  BookBibleFormatSourceMap,
  BookBibleSemanticTarget,
  HookDocumentV1,
  StoryFrameDocumentV2,
  VolumeMapDocumentV1,
  VolumeMapVolumeV1,
} from '@muses/writing-contracts'
import type { MarkerIssue } from './ipc-contract'

export const LIVE_REANCHOR_UNAVAILABLE = '位置不可用'
export const LIVE_REANCHOR_CONTENT_CHANGED =
  '内容已变更，请保存并重审后重新定位'

export type LiveReanchorReason =
  | typeof LIVE_REANCHOR_UNAVAILABLE
  | typeof LIVE_REANCHOR_CONTENT_CHANGED

export type LiveReanchorResult =
  | {
      readonly status: 'aligned' | 'reanchored'
      readonly issue: MarkerIssue
      readonly target: BookBibleSemanticTarget
    }
  | {
      readonly status: 'unavailable'
      readonly reason: LiveReanchorReason
      readonly issue: MarkerIssue
    }

export type ReanchorSemanticMarkerIssueInput = {
  readonly issue: MarkerIssue
  readonly sectionText: string
  /**
   * Marker-time section text. Trusted only when
   * stableContentHash(markerSourceText) === issue.semanticSourceHash.
   */
  readonly markerSourceText?: string
}

const HOOK_TARGET_FIELDS = new Set([
  'description',
  'type',
  'status',
  'startChapter',
  'lastAdvancedChapter',
  'expectedPayoff',
  'payoffTiming',
  'coreHook',
  'notes',
])

const VOLUME_TARGET_FIELDS = new Set([
  'title',
  'theme',
  'emotionalArc',
  'objective',
  'bridgePromise',
  'irreversibleEvent',
])

const CODEX_CHARACTER_TARGET_FIELDS = new Set([
  'name',
  'description',
  'notes',
  'data.role',
  'data.currentLocation',
  'data.currentState',
  'data.contrastDetail',
  'data.legacyRoleContent',
])

type NormalizedSemanticTarget =
  | { readonly kind: 'hook_field'; readonly recordId: string; readonly field: string }
  | { readonly kind: 'volume_field'; readonly volumeId: string; readonly field: string }
  | { readonly kind: 'key_results'; readonly volumeId: string; readonly index: number }
  | { readonly kind: 'pacing_principles'; readonly index: number }
  | { readonly kind: 'story_field'; readonly cardId: string; readonly field: string }
  | {
      readonly kind: 'codex_character_field'
      readonly entryId: string
      readonly field: string
    }

/**
 * Persisted Marker issues are loaded from JSON, so the TypeScript union is not
 * a runtime boundary. Normalize only mutually-exclusive, complete variants;
 * mixed field/list shapes must fail closed before authorization comparisons.
 */
function normalizeSemanticTarget(
  target: BookBibleSemanticTarget,
): NormalizedSemanticTarget | null {
  const raw = target as unknown as Record<string, unknown>
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(raw, key)

  if (raw.section === 'pending_hooks') {
    if (has('list') || has('index') || has('volumeId')) return null
    if (
      typeof raw.recordId !== 'string'
      || raw.recordId.length === 0
      || typeof raw.field !== 'string'
      || !HOOK_TARGET_FIELDS.has(raw.field)
    ) return null
    return { kind: 'hook_field', recordId: raw.recordId, field: raw.field }
  }

  if (raw.section === 'story_frame') {
    if (has('list') || has('index') || has('volumeId') || has('recordId')) return null
    if (
      typeof raw.cardId !== 'string'
      || raw.cardId.length === 0
      || typeof raw.field !== 'string'
      || raw.field.length === 0
    ) return null
    return { kind: 'story_field', cardId: raw.cardId, field: raw.field }
  }

  if (raw.section === 'codex_entries') {
    if (has('list') || has('index') || has('volumeId') || has('recordId') || has('cardId')) {
      return null
    }
    if (
      raw.kind !== 'character'
      || typeof raw.entryId !== 'string'
      || raw.entryId.length === 0
      || typeof raw.field !== 'string'
      || !CODEX_CHARACTER_TARGET_FIELDS.has(raw.field)
    ) {
      return null
    }
    return { kind: 'codex_character_field', entryId: raw.entryId, field: raw.field }
  }

  if (raw.section !== 'volume_map' || has('recordId')) return null

  if (has('field')) {
    if (has('list') || has('index')) return null
    if (
      typeof raw.volumeId !== 'string'
      || raw.volumeId.length === 0
      || typeof raw.field !== 'string'
      || !VOLUME_TARGET_FIELDS.has(raw.field)
    ) return null
    return { kind: 'volume_field', volumeId: raw.volumeId, field: raw.field }
  }

  if (raw.list === 'keyResults') {
    if (
      typeof raw.volumeId !== 'string'
      || raw.volumeId.length === 0
      || typeof raw.index !== 'number'
      || !Number.isSafeInteger(raw.index)
      || raw.index < 0
    ) return null
    return { kind: 'key_results', volumeId: raw.volumeId, index: raw.index }
  }

  if (raw.list === 'pacingPrinciples') {
    if (
      has('volumeId')
      || typeof raw.index !== 'number'
      || !Number.isSafeInteger(raw.index)
      || raw.index < 0
    ) {
      return null
    }
    return { kind: 'pacing_principles', index: raw.index }
  }

  return null
}

function lineOfOffset(text: string, idx: number): number {
  let line = 1
  for (let i = 0; i < idx && i < text.length; i++) {
    if (text[i] === '\n') line++
  }
  return line
}

function isModernSemanticIssue(issue: MarkerIssue): boolean {
  return (
    (
      issue.section === 'pendingHooks'
      || issue.section === 'volumeMap'
      || issue.section === 'storyFrame'
      || issue.section === 'codexEntries'
    )
    && issue.semanticTargetAvailable === true
    && issue.semanticTarget != null
    && typeof issue.semanticSourceHash === 'string'
    && issue.semanticSourceHash.length > 0
  )
}

/** Owner-compatible: field identity immutable; list targets allow index shift only. */
export function isSemanticOwnerCompatible(
  previous: BookBibleSemanticTarget,
  candidate: BookBibleSemanticTarget,
): boolean {
  const left = normalizeSemanticTarget(previous)
  const right = normalizeSemanticTarget(candidate)
  if (!left || !right || left.kind !== right.kind) return false

  if (left.kind === 'hook_field' && right.kind === 'hook_field') {
    return left.recordId === right.recordId && left.field === right.field
  }
  if (left.kind === 'volume_field' && right.kind === 'volume_field') {
    return left.volumeId === right.volumeId && left.field === right.field
  }
  if (left.kind === 'key_results' && right.kind === 'key_results') {
    return left.volumeId === right.volumeId
  }
  if (left.kind === 'story_field' && right.kind === 'story_field') {
    return left.cardId === right.cardId && left.field === right.field
  }
  if (left.kind === 'codex_character_field' && right.kind === 'codex_character_field') {
    return left.entryId === right.entryId && left.field === right.field
  }
  return left.kind === 'pacing_principles' && right.kind === 'pacing_principles'
}

export function semanticTargetsEqual(
  left: BookBibleSemanticTarget,
  right: BookBibleSemanticTarget,
): boolean {
  const normalizedLeft = normalizeSemanticTarget(left)
  const normalizedRight = normalizeSemanticTarget(right)
  if (!normalizedLeft || !normalizedRight || normalizedLeft.kind !== normalizedRight.kind) {
    return false
  }
  if (normalizedLeft.kind === 'hook_field' && normalizedRight.kind === 'hook_field') {
    return (
      normalizedLeft.recordId === normalizedRight.recordId
      && normalizedLeft.field === normalizedRight.field
    )
  }
  if (normalizedLeft.kind === 'volume_field' && normalizedRight.kind === 'volume_field') {
    return (
      normalizedLeft.volumeId === normalizedRight.volumeId
      && normalizedLeft.field === normalizedRight.field
    )
  }
  if (normalizedLeft.kind === 'key_results' && normalizedRight.kind === 'key_results') {
    return (
      normalizedLeft.volumeId === normalizedRight.volumeId
      && normalizedLeft.index === normalizedRight.index
    )
  }
  if (
    normalizedLeft.kind === 'story_field'
    && normalizedRight.kind === 'story_field'
  ) {
    return (
      normalizedLeft.cardId === normalizedRight.cardId
      && normalizedLeft.field === normalizedRight.field
    )
  }
  if (
    normalizedLeft.kind === 'codex_character_field'
    && normalizedRight.kind === 'codex_character_field'
  ) {
    return (
      normalizedLeft.entryId === normalizedRight.entryId
      && normalizedLeft.field === normalizedRight.field
    )
  }
  return (
    normalizedLeft.kind === 'pacing_principles'
    && normalizedRight.kind === 'pacing_principles'
    && normalizedLeft.index === normalizedRight.index
  )
}

function isListTarget(target: BookBibleSemanticTarget): boolean {
  return 'list' in target && (target.list === 'keyResults' || target.list === 'pacingPrinciples')
}

function isFieldTarget(target: BookBibleSemanticTarget): boolean {
  return !isListTarget(target)
}

function parseLiveSourceMap(
  section: 'pendingHooks' | 'volumeMap' | 'storyFrame' | 'codexEntries',
  sectionText: string,
): BookBibleFormatSourceMap | null {
  try {
    if (section === 'pendingHooks') return parseHookDocument(sectionText).sourceMap
    if (section === 'volumeMap') return parseVolumeMapDocument(sectionText).sourceMap
    if (section === 'codexEntries') return parseArchitectCodexEntries(sectionText).sourceMap
    return parseStoryFrameDocumentV2(sectionText).sourceMap
  } catch {
    return null
  }
}

function parseStoryFrameDocument(sectionText: string): StoryFrameDocumentV2 | null {
  try {
    const parsed = parseStoryFrameDocumentV2(sectionText).document
    if ('incomplete' in parsed && parsed.incomplete) return null
    return parsed as StoryFrameDocumentV2
  } catch {
    return null
  }
}

function parseVolumeDocument(sectionText: string): VolumeMapDocumentV1 | null {
  try {
    return parseVolumeMapDocument(sectionText).document
  } catch {
    return null
  }
}

function parseHookRecords(sectionText: string): readonly HookDocumentV1[] | null {
  try {
    return parseHookDocument(sectionText).document
  } catch {
    return null
  }
}

const HOOK_RECORD_FIELDS = [
  'description',
  'type',
  'status',
  'startChapter',
  'lastAdvancedChapter',
  'expectedPayoff',
  'payoffTiming',
  'coreHook',
  'notes',
] as const satisfies readonly Exclude<keyof HookDocumentV1, 'id'>[]

function canTrustedHookFieldRemint(
  previousTarget: BookBibleSemanticTarget,
  markerSourceText: string,
  sectionText: string,
): boolean {
  if (previousTarget.section !== 'pending_hooks') return false
  const markerRecords = parseHookRecords(markerSourceText)
  const liveRecords = parseHookRecords(sectionText)
  if (!markerRecords || !liveRecords) return false
  const markerRecord = markerRecords.find((row) => row.id === previousTarget.recordId)
  const liveRecord = liveRecords.find((row) => row.id === previousTarget.recordId)
  if (!markerRecord || !liveRecord) return false

  const field = previousTarget.field
  return HOOK_RECORD_FIELDS.every((candidate) => (
    candidate === field || markerRecord[candidate] === liveRecord[candidate]
  ))
}

const VOLUME_RECORD_FIELDS = [
  'title',
  'theme',
  'emotionalArc',
  'objective',
  'keyResults',
  'bridgePromise',
  'irreversibleEvent',
] as const satisfies readonly Exclude<keyof VolumeMapVolumeV1, 'id'>[]

function volumeRecordValuesEqual(
  left: VolumeMapVolumeV1[Exclude<keyof VolumeMapVolumeV1, 'id'>],
  right: VolumeMapVolumeV1[Exclude<keyof VolumeMapVolumeV1, 'id'>],
): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => item === right[index])
  }
  return left === right
}

function canTrustedVolumeFieldRemint(
  previousTarget: BookBibleSemanticTarget,
  markerSourceText: string,
  sectionText: string,
): boolean {
  if (previousTarget.section !== 'volume_map' || !('field' in previousTarget)) return false
  const markerDoc = parseVolumeDocument(markerSourceText)
  const liveDoc = parseVolumeDocument(sectionText)
  if (!markerDoc || !liveDoc) return false
  const markerRecord = markerDoc.volumes.find((row) => row.id === previousTarget.volumeId)
  const liveRecord = liveDoc.volumes.find((row) => row.id === previousTarget.volumeId)
  if (!markerRecord || !liveRecord) return false

  const field = previousTarget.field
  return VOLUME_RECORD_FIELDS.every((candidate) => (
    candidate === field
    || volumeRecordValuesEqual(markerRecord[candidate], liveRecord[candidate])
  ))
}

function canTrustedStoryFrameFieldRemint(
  previousTarget: BookBibleSemanticTarget,
  markerSourceText: string,
  sectionText: string,
): boolean {
  if (previousTarget.section !== 'story_frame') return false
  const markerDoc = parseStoryFrameDocument(markerSourceText)
  const liveDoc = parseStoryFrameDocument(sectionText)
  if (!markerDoc || !liveDoc) return false
  const markerCard = markerDoc.cards.find((card) => card.id === previousTarget.cardId)
  const liveCard = liveDoc.cards.find((card) => card.id === previousTarget.cardId)
  if (!markerCard || !liveCard) return false

  const omitTargetField = (card: object): Record<string, unknown> => {
    const record = { ...card } as Record<string, unknown>
    delete record[previousTarget.field]
    return record
  }
  return JSON.stringify(omitTargetField(markerCard)) === JSON.stringify(omitTargetField(liveCard))
}

/**
 * Fail closed for corrupt persisted codex issues: the marked exact anchor must
 * resolve to `target` on the given section text (via source map), not merely
 * share an entryId while pointing at another field (e.g. name anchor + data.role).
 */
function codexIssueAnchorResolvesToTarget(
  issue: MarkerIssue,
  sectionText: string,
  target: BookBibleSemanticTarget,
  knownMap?: BookBibleFormatSourceMap,
): boolean {
  if (target.section !== 'codex_entries' || target.kind !== 'character') return false
  const { anchor } = issue
  if (
    anchor.matchQuality !== 'exact'
    || typeof anchor.charStart !== 'number'
    || typeof anchor.charEnd !== 'number'
    || anchor.charEnd < anchor.charStart
  ) {
    return false
  }
  const resolved = resolveBookBibleSemanticTarget({
    section: 'codexEntries',
    sectionText,
    anchor,
    ...(knownMap ? { knownMap } : {}),
  })
  return !!(
    resolved.available
    && resolved.target
    && semanticTargetsEqual(resolved.target, target)
  )
}

/**
 * Trusted remint for V2 character field targets when JSON key order/spacing
 * drifts but the same entryId+field value token is unchanged — and only when
 * the issue's exact anchor still resolves to previousTarget on the marker text.
 */
function canTrustedCodexCharacterFieldRemint(
  issue: MarkerIssue,
  previousTarget: BookBibleSemanticTarget,
  markerSourceText: string,
  sectionText: string,
): boolean {
  if (previousTarget.section !== 'codex_entries' || previousTarget.kind !== 'character') {
    return false
  }
  try {
    const markerMap = parseArchitectCodexEntries(markerSourceText).sourceMap
    // Persist boundary: corrupt JSON may claim data.role while the marked
    // range is still the name token. Token equality alone is insufficient.
    if (!codexIssueAnchorResolvesToTarget(issue, markerSourceText, previousTarget, markerMap)) {
      return false
    }
    const liveMap = parseArchitectCodexEntries(sectionText).sourceMap
    const markerEntry = findSourceMapEntry(markerMap, previousTarget)
    const liveEntry = findSourceMapEntry(liveMap, previousTarget)
    if (!markerEntry || !liveEntry) return false
    const markerVal = markerSourceText.slice(markerEntry.range.from, markerEntry.range.to)
    const liveVal = sectionText.slice(liveEntry.range.from, liveEntry.range.to)
    return markerVal === liveVal
  } catch {
    return false
  }
}

function findSourceMapEntry(
  sourceMap: BookBibleFormatSourceMap,
  target: BookBibleSemanticTarget,
): BookBibleFormatSourceMap['entries'][number] | null {
  return sourceMap.entries.find((entry) => semanticTargetsEqual(entry.target, target)) ?? null
}

function exactEvidenceHitsInEntry(
  sectionText: string,
  entry: BookBibleFormatSourceMap['entries'][number],
  evidence: string,
): Array<{ readonly from: number; readonly to: number }> {
  const slice = sectionText.slice(entry.range.from, entry.range.to)
  const hits: Array<{ from: number; to: number }> = []
  let from = 0
  while (from <= slice.length) {
    const idx = slice.indexOf(evidence, from)
    if (idx < 0) break
    hits.push({
      from: entry.range.from + idx,
      to: entry.range.from + idx + evidence.length,
    })
    from = idx + Math.max(1, evidence.length)
  }
  return hits
}

function targetStillPresent(
  sourceMap: BookBibleFormatSourceMap,
  target: BookBibleSemanticTarget,
): boolean {
  return sourceMap.entries.some((entry) => semanticTargetsEqual(entry.target, target))
}

function readListItems(
  doc: VolumeMapDocumentV1,
  target: BookBibleSemanticTarget,
): readonly string[] | null {
  if (target.section !== 'volume_map' || !('list' in target)) return null
  if (target.list === 'pacingPrinciples') return doc.pacingPrinciples
  if (target.list === 'keyResults' && 'volumeId' in target) {
    const volume = doc.volumes.find((row) => row.id === target.volumeId)
    return volume?.keyResults ?? null
  }
  return null
}

/**
 * Compare marker-time vs live list topology via parsed documents (not raw ranges).
 * Returns true when same-index remint is safe for the previous list target.
 *
 * A) same length + target item text unchanged + that text unique in both lists
 *    at the same index → unchanged sibling safe
 * Replacing the target at the same index is not safe without operation
 * provenance: an in-place write and delete+insert are observationally equal.
 * Duplicate target text never uses A (fail closed toward evidence migration).
 */
export function canSameIndexRemintListTarget(input: {
  readonly previousTarget: BookBibleSemanticTarget
  readonly markerDoc: VolumeMapDocumentV1
  readonly liveDoc: VolumeMapDocumentV1
}): boolean {
  const { previousTarget, markerDoc, liveDoc } = input
  if (!isListTarget(previousTarget) || previousTarget.section !== 'volume_map') return false
  if (!('index' in previousTarget)) return false

  const markerItems = readListItems(markerDoc, previousTarget)
  const liveItems = readListItems(liveDoc, previousTarget)
  if (!markerItems || !liveItems) return false
  if (previousTarget.index < 0 || previousTarget.index >= markerItems.length) return false
  if (previousTarget.index >= liveItems.length) return false
  if (markerItems.length !== liveItems.length) return false

  const index = previousTarget.index
  const markerItem = markerItems[index]!
  const liveItem = liveItems[index]!

  // A) Unchanged unique sibling text still at the same index.
  if (markerItem === liveItem) {
    const markerUnique = markerItems.filter((item) => item === markerItem).length === 1
    const liveUnique = liveItems.filter((item) => item === liveItem).length === 1
    if (markerUnique && liveUnique) return true
  }

  return false
}

function remintIssue(
  issue: MarkerIssue,
  sectionText: string,
  liveHash: string,
  target: BookBibleSemanticTarget,
  sourceMap: BookBibleFormatSourceMap,
): LiveReanchorResult | null {
  const entry = findSourceMapEntry(sourceMap, target)
  if (!entry) return null
  const anchor: AuditAnchor = {
    matchQuality: 'exact',
    line: lineOfOffset(sectionText, entry.range.from),
    charStart: entry.range.from,
    charEnd: entry.range.to,
  }
  const resolved = resolveBookBibleSemanticTarget({
    section: issue.section as 'pendingHooks' | 'volumeMap' | 'storyFrame' | 'codexEntries',
    sectionText,
    anchor,
    knownMap: sourceMap,
  })
  if (!resolved.available || !resolved.target) return null
  if (!semanticTargetsEqual(resolved.target, target)) return null
  if (!isSemanticOwnerCompatible(issue.semanticTarget!, resolved.target)) return null

  const nextIssue: MarkerIssue = {
    ...issue,
    anchor,
    semanticTarget: resolved.target,
    semanticTargetAvailable: true,
    semanticSourceHash: liveHash,
  }
  return { status: 'reanchored', issue: nextIssue, target: resolved.target }
}

function tryExactEvidenceMigration(
  issue: MarkerIssue,
  sectionText: string,
  liveHash: string,
  previousTarget: BookBibleSemanticTarget,
  sourceMap: BookBibleFormatSourceMap,
  markerSourceText?: string,
): LiveReanchorResult | null {
  const evidence = issue.evidence.trim()
  if (evidence.length === 0) return null

  if (
    typeof markerSourceText === 'string'
    && stableContentHash(markerSourceText) === issue.semanticSourceHash
  ) {
    const markerSourceMap = parseLiveSourceMap(
      issue.section as 'pendingHooks' | 'volumeMap' | 'storyFrame' | 'codexEntries',
      markerSourceText,
    )
    if (!markerSourceMap) return null
    const markerHitEntries = markerSourceMap.entries.filter((entry) => (
      isSemanticOwnerCompatible(previousTarget, entry.target)
      && exactEvidenceHitsInEntry(markerSourceText, entry, evidence).length > 0
    ))
    if (
      markerHitEntries.length !== 1
      || !semanticTargetsEqual(markerHitEntries[0]!.target, previousTarget)
    ) {
      return null
    }
  }

  type Hit = {
    readonly entry: BookBibleFormatSourceMap['entries'][number]
    readonly from: number
    readonly to: number
  }
  const hits: Hit[] = []
  for (const entry of sourceMap.entries) {
    if (!isSemanticOwnerCompatible(previousTarget, entry.target)) continue
    for (const span of exactEvidenceHitsInEntry(sectionText, entry, evidence)) {
      hits.push({ entry, from: span.from, to: span.to })
    }
  }

  const hitEntries: BookBibleFormatSourceMap['entries'][number][] = []
  for (const hit of hits) {
    if (!hitEntries.some((entry) => (
      entry.range.from === hit.entry.range.from
      && entry.range.to === hit.entry.range.to
      && semanticTargetsEqual(entry.target, hit.entry.target)
    ))) {
      hitEntries.push(hit.entry)
    }
  }
  if (hitEntries.length !== 1) return null

  const chosenEntry = hitEntries[0]!
  const chosenHit = hits.find((hit) => (
    hit.entry.range.from === chosenEntry.range.from
    && hit.entry.range.to === chosenEntry.range.to
    && semanticTargetsEqual(hit.entry.target, chosenEntry.target)
  ))!
  const anchor: AuditAnchor = {
    matchQuality: 'exact',
    line: lineOfOffset(sectionText, chosenHit.from),
    charStart: chosenHit.from,
    charEnd: chosenHit.to,
  }
  const resolved = resolveBookBibleSemanticTarget({
    section: issue.section as 'pendingHooks' | 'volumeMap' | 'storyFrame' | 'codexEntries',
    sectionText,
    anchor,
    knownMap: sourceMap,
  })
  if (!resolved.available || !resolved.target) return null
  if (!semanticTargetsEqual(resolved.target, chosenEntry.target)) return null
  if (!isSemanticOwnerCompatible(previousTarget, resolved.target)) return null

  const nextIssue: MarkerIssue = {
    ...issue,
    anchor,
    semanticTarget: resolved.target,
    semanticTargetAvailable: true,
    semanticSourceHash: liveHash,
  }
  return { status: 'reanchored', issue: nextIssue, target: resolved.target }
}

function tryTrustedMarkerSourceRemint(
  issue: MarkerIssue,
  sectionText: string,
  liveHash: string,
  previousTarget: BookBibleSemanticTarget,
  liveSourceMap: BookBibleFormatSourceMap,
  markerSourceText: string,
): LiveReanchorResult | null {
  if (stableContentHash(markerSourceText) !== issue.semanticSourceHash) return null

  // Field: exact same target still in live map → remint without evidence.
  if (isFieldTarget(previousTarget)) {
    if (!targetStillPresent(liveSourceMap, previousTarget)) return null
    const identitySupported = previousTarget.section === 'pending_hooks'
      ? canTrustedHookFieldRemint(previousTarget, markerSourceText, sectionText)
      : previousTarget.section === 'story_frame'
        ? canTrustedStoryFrameFieldRemint(previousTarget, markerSourceText, sectionText)
        : previousTarget.section === 'codex_entries'
          ? canTrustedCodexCharacterFieldRemint(
            issue,
            previousTarget,
            markerSourceText,
            sectionText,
          )
          : canTrustedVolumeFieldRemint(previousTarget, markerSourceText, sectionText)
    if (!identitySupported) return null
    return remintIssue(issue, sectionText, liveHash, previousTarget, liveSourceMap)
  }

  // List: document-level same-index safety (topology / in-place rewrite).
  if (issue.section !== 'volumeMap') return null
  const markerDoc = parseVolumeDocument(markerSourceText)
  const liveDoc = parseVolumeDocument(sectionText)
  if (!markerDoc || !liveDoc) return null
  if (!canSameIndexRemintListTarget({
    previousTarget,
    markerDoc,
    liveDoc,
  })) {
    return null
  }
  if (!targetStillPresent(liveSourceMap, previousTarget)) return null
  return remintIssue(issue, sectionText, liveHash, previousTarget, liveSourceMap)
}

/**
 * Align a modern structured issue to live section text.
 * Hash match → keep when target still present.
 * Hash drift → exact-evidence owner migration, then field/list remint helpers.
 * Legacy / incomplete provenance never revives.
 */
export function reanchorSemanticMarkerIssue(
  issueOrInput: MarkerIssue | ReanchorSemanticMarkerIssueInput,
  sectionTextArg?: string,
): LiveReanchorResult {
  // Back-compat: (issue, sectionText) or ({ issue, sectionText, markerSourceText? })
  const input: ReanchorSemanticMarkerIssueInput = typeof sectionTextArg === 'string'
    ? { issue: issueOrInput as MarkerIssue, sectionText: sectionTextArg }
    : issueOrInput as ReanchorSemanticMarkerIssueInput
  const { issue, sectionText, markerSourceText } = input

  if (
    issue.section !== 'pendingHooks'
    && issue.section !== 'volumeMap'
    && issue.section !== 'storyFrame'
    && issue.section !== 'codexEntries'
  ) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
  }

  if (issue.semanticTargetAvailable === false) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
  }

  if (!isModernSemanticIssue(issue)) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
  }

  const previousTarget = issue.semanticTarget!
  const liveHash = stableContentHash(sectionText)
  const liveSourceMap = parseLiveSourceMap(issue.section, sectionText)
  if (!liveSourceMap) {
    return {
      status: 'unavailable',
      reason: issue.semanticSourceHash === liveHash
        ? LIVE_REANCHOR_UNAVAILABLE
        : LIVE_REANCHOR_CONTENT_CHANGED,
      issue,
    }
  }

  if (issue.semanticSourceHash === liveHash) {
    if (!targetStillPresent(liveSourceMap, previousTarget)) {
      return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
    }
    // codex_entries: also fail closed when anchor range is not the claimed field
    // (persisted corruption: name span + data.role target).
    if (
      issue.section === 'codexEntries'
      && !codexIssueAnchorResolvesToTarget(issue, sectionText, previousTarget, liveSourceMap)
    ) {
      return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
    }
    return { status: 'aligned', issue, target: previousTarget }
  }

  // 1) Owner-compatible unique exact-evidence migration (covers KR prepend).
  const evidenceMigrated = tryExactEvidenceMigration(
    issue,
    sectionText,
    liveHash,
    previousTarget,
    liveSourceMap,
    markerSourceText,
  )
  if (evidenceMigrated) return evidenceMigrated

  // 2) Trusted marker source → record continuity / list same-index remint.
  if (typeof markerSourceText === 'string' && markerSourceText.length > 0) {
    const trusted = tryTrustedMarkerSourceRemint(
      issue,
      sectionText,
      liveHash,
      previousTarget,
      liveSourceMap,
      markerSourceText,
    )
    if (trusted) return trusted
  }

  return { status: 'unavailable', reason: LIVE_REANCHOR_CONTENT_CHANGED, issue }
}
