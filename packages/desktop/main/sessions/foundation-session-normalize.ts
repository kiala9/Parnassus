import { createHash } from 'node:crypto'
import {
  FOUNDATION_ANCHOR_KEYS,
  FOUNDATION_BASIS_HASH_UNKNOWN,
  FOUNDATION_FUSION_STRATEGIES,
  type FoundationEvidenceArchiveV1,
  type FoundationEvidenceRef,
  type FoundationInterviewV1,
} from '../../shared/session'
import {
  foundationStructuredHash,
  isExternalFoundationCommentEvidence,
} from './foundation-evidence'

type JsonRecord = Record<string, unknown>

const HASH_PATTERN = /^[a-f0-9]{64}$/
const ANCHOR_KEYS = new Set<string>(FOUNDATION_ANCHOR_KEYS)
const INTERVIEW_STATUSES = new Set(['active', 'paused', 'ready', 'confirmed', 'error'])
const ANCHOR_STATUSES = new Set([
  'unanswered', 'answered', 'custom', 'skipped', 'na', 'needs_review',
])
const SUPPLEMENTAL_STATUSES = new Set(['answered', 'custom', 'skipped'])
const EVIDENCE_KINDS = new Set([
  'source_message', 'question', 'card', 'fusion_recipe', 'fusion_card',
  'decision', 'comment', 'brief',
])
const EVIDENCE_AUTHORITIES = new Set([
  'author', 'author_confirmed', 'model_proposal', 'derived',
])
const RESOLUTION_STATUSES = new Set(['self_contained', 'grounded', 'unresolved'])
const V3_WEAK_LINK_KINDS = new Set([
  'contradiction', 'unsupported_bridge', 'serialization_gap', 'terminal_gap',
])
const V3_WEAK_LINK_SEVERITIES = new Set(['watch', 'blocking'])
const WEAK_LINK_DISPOSITIONS = new Set([
  'revise', 'accept_risk', 'mark_non_blocking',
])
const COMMENT_GATE_KINDS = new Set(['clear', 'needs_resolution', 'unresolved'])
const WEAK_LINK_GATE_KINDS = new Set(['clear', 'needs_disposition'])
const BASIS_CHANGE_COMPONENTS = new Set([
  'messages', 'activeVersions', 'anchors', 'supplemental', 'comments',
  'fusion', 'negativePreferences', 'readinessConflicts', 'model', 'legacy',
])
const MAX_V3_TEXT_LENGTH = 64 * 1024
const UNSAFE_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/

function record(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : null
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/**
 * V3 text is model-originated or shown directly in the review surface. Keep
 * legacy V1/V2 strings permissive for migration, while refusing blank/control
 * payloads and accidentally enormous persisted V3 fields.
 */
function safeText(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= MAX_V3_TEXT_LENGTH
    && value.trim().length > 0
    && !UNSAFE_TEXT.test(value)
}

/**
 * Reuse the persisted V3 text boundary at every Main-side mutation point.
 * Without this, an IPC write could create a value that this module later
 * rejects during reload and quarantine the complete Foundation subtree.
 */
export function isSafeFoundationV3Text(value: unknown): value is string {
  return safeText(value)
}

function optionalSafeText(value: unknown): value is string | undefined {
  return value === undefined || safeText(value)
}

function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string'
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function safeStringArray(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.every(safeText)
    && new Set(value).size === value.length
}

function hasOwn(value: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function nonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function contentHash(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

function validBasisComponentHash(value: unknown): value is string {
  return value === FOUNDATION_BASIS_HASH_UNKNOWN
    || (typeof value === 'string' && HASH_PATTERN.test(value))
}

function validOption(value: unknown): boolean {
  const option = record(value)
  return option !== null
    && nonEmptyString(option['id'])
    && nonEmptyString(option['label'])
    && typeof option['description'] === 'string'
    && optionalString(option['consequence'])
    && optionalString(option['slotId'])
}

function validStructuredOption(value: unknown): boolean {
  const option = record(value)
  return option !== null
    && safeText(option['id'])
    && safeText(option['label'])
    && safeText(option['description'])
    && optionalSafeText(option['consequence'])
    && optionalSafeText(option['slotId'])
}

function validFusion(value: unknown): boolean {
  if (value === undefined) return true
  const fusion = record(value)
  return fusion !== null
    && positiveInteger(fusion['generation'])
    && Array.isArray(fusion['sourceOptions'])
    && fusion['sourceOptions'].length >= 2
    && fusion['sourceOptions'].length <= 3
    && fusion['sourceOptions'].every(validOption)
    && typeof fusion['strategy'] === 'string'
    && fusion['strategy'] in FOUNDATION_FUSION_STRATEGIES
    && optionalString(fusion['instruction'])
}

function evidenceRefKey(value: unknown): string | undefined {
  const ref = record(value)
  if (!ref || !nonEmptyString(ref['artifactId']) || !positiveInteger(ref['revision'])) {
    return undefined
  }
  if (
    typeof ref['contentHash'] !== 'string'
    || typeof ref['excerptHash'] !== 'string'
  ) return undefined
  return `${ref['artifactId']}:${ref['revision']}:${ref['contentHash']}:${ref['excerptHash']}`
}

function validEvidenceRef(
  value: unknown,
  options: { readonly requireExcerptSnapshot?: boolean } = {},
): value is FoundationEvidenceRef {
  const ref = record(value)
  if (
    ref === null
    || !nonEmptyString(ref['artifactId'])
    || !positiveInteger(ref['revision'])
    || typeof ref['contentHash'] !== 'string'
    || !HASH_PATTERN.test(ref['contentHash'])
    || typeof ref['excerptHash'] !== 'string'
    || !HASH_PATTERN.test(ref['excerptHash'])
  ) return false
  const snapshot = ref['excerptSnapshot']
  if (snapshot === undefined) return !options.requireExcerptSnapshot
  return safeText(snapshot)
    && contentHash(snapshot) === ref['excerptHash']
}

function validResolution(
  value: unknown,
  options: {
    readonly requireExcerptSnapshot?: boolean
    readonly strictText?: boolean
  } = {},
): boolean {
  const resolution = record(value)
  const requiredText = options.strictText ? safeText : nonEmptyString
  const authorCommentRaw = resolution?.['authorCommentRaw']
  if (
    !resolution
    || !requiredText(resolution['commentId'])
    || typeof resolution['commentHash'] !== 'string'
    || !HASH_PATTERN.test(resolution['commentHash'])
    || (resolution['decisionHash'] !== undefined
      && (typeof resolution['decisionHash'] !== 'string' || !HASH_PATTERN.test(resolution['decisionHash'])))
    || !requiredText(authorCommentRaw)
    || typeof authorCommentRaw !== 'string'
    || contentHash(authorCommentRaw) !== resolution['commentHash']
    || typeof resolution['status'] !== 'string'
    || !RESOLUTION_STATUSES.has(resolution['status'])
    || !Array.isArray(resolution['evidenceRefs'])
    || !resolution['evidenceRefs'].every((ref) => validEvidenceRef(ref, options))
    || !requiredText(resolution['resolvedAt'])
  ) return false
  const evidenceRefs = resolution['evidenceRefs']
  if (options.strictText && new Set(evidenceRefs.map(evidenceRefKey)).size !== evidenceRefs.length) {
    return false
  }
  const model = record(resolution['model'])
  if (
    !model
    || !requiredText(model['providerId'])
    || !requiredText(model['modelSlug'])
    || !requiredText(model['cacheLineageId'])
  ) return false
  if (resolution['status'] === 'self_contained') {
    return evidenceRefs.length === 0
      && requiredText(resolution['interpretation'])
      && requiredText(resolution['canonicalSupplement'])
      && resolution['unresolvedReason'] === undefined
  }
  if (resolution['status'] === 'grounded') {
    return evidenceRefs.length > 0
      && requiredText(resolution['interpretation'])
      && requiredText(resolution['canonicalSupplement'])
      && resolution['unresolvedReason'] === undefined
  }
  return resolution['canonicalSupplement'] === undefined
    && requiredText(resolution['unresolvedReason'])
    && (resolution['interpretation'] === undefined || requiredText(resolution['interpretation']))
}

function validBriefItem(value: unknown, supplemental: boolean): boolean {
  const item = record(value)
  if (!item || !nonEmptyString(item['label'] ?? item['question'])) return false
  if (
    !nonEmptyString(item[supplemental ? 'id' : 'key'])
    || !nonEmptyString(item['status'])
    || typeof item['value'] !== 'string'
    || !optionalString(item['reason'])
    || !validFusion(item['fusion'])
    || (item['commentResolution'] !== undefined && !validResolution(item['commentResolution']))
  ) return false
  return supplemental
    ? SUPPLEMENTAL_STATUSES.has(item['status'] as string)
    : ANCHOR_KEYS.has(item['key'] as string)
      && new Set(['answered', 'custom', 'na']).has(item['status'] as string)
}

function validBoundBriefResolution(
  itemValue: unknown,
  expectedCommentId: string,
): boolean {
  const item = record(itemValue)
  if (!item) return false
  const reason = typeof item['reason'] === 'string' ? item['reason'].trim() : ''
  const resolution = item['commentResolution']
  if (!reason) return resolution === undefined
  if (!validResolution(resolution)) return false
  const parsed = record(resolution)!
  return parsed['commentId'] === expectedCommentId
    && parsed['authorCommentRaw'] === reason
    && parsed['commentHash'] === contentHash(reason)
}

function decisionRefKey(value: unknown): string | undefined {
  const ref = record(value)
  if (!ref || typeof ref['kind'] !== 'string') return undefined
  if (ref['kind'] === 'anchor') {
    return typeof ref['key'] === 'string' && ANCHOR_KEYS.has(ref['key'])
      ? `anchor:${ref['key']}`
      : undefined
  }
  if (ref['kind'] === 'supplemental') {
    return safeText(ref['id']) ? `supplemental:${ref['id']}` : undefined
  }
  return undefined
}

function validDecisionRefs(
  value: unknown,
  canonicalDecisionIds: ReadonlySet<string>,
): boolean {
  if (!Array.isArray(value) || value.length === 0 || value.length > 12) return false
  const ids = value.map(decisionRefKey)
  return ids.every((id): id is string => id !== undefined && canonicalDecisionIds.has(id))
    && new Set(ids).size === ids.length
}

function validDerivedClaim(
  value: unknown,
  canonicalDecisionIds: ReadonlySet<string>,
): boolean {
  const claim = record(value)
  return claim !== null
    && safeText(claim['text'])
    && validDecisionRefs(claim['decisionRefs'], canonicalDecisionIds)
}

function validV3CommentResolution(
  value: unknown,
  expectedCommentId: string,
): boolean {
  if (!validResolution(value, { requireExcerptSnapshot: true, strictText: true })) return false
  return record(value)?.['commentId'] === expectedCommentId
}

function validV3Anchor(value: unknown): boolean {
  const item = record(value)
  if (
    !item
    || !safeText(item['key'])
    || !ANCHOR_KEYS.has(item['key'])
    || !safeText(item['label'])
    || typeof item['status'] !== 'string'
    || hasOwn(item, 'value')
    || hasOwn(item, 'reason')
    || (item['fusion'] !== undefined && !validFusion(item['fusion']))
    || (item['commentResolution'] !== undefined
      && !validV3CommentResolution(item['commentResolution'], `anchor:${item['key']}`))
  ) return false
  if (item['status'] === 'answered') {
    return validStructuredOption(item['option']) && !hasOwn(item, 'customText')
  }
  if (item['status'] === 'custom') {
    return safeText(item['customText']) && !hasOwn(item, 'option')
  }
  return item['status'] === 'na'
    && !hasOwn(item, 'option')
    && !hasOwn(item, 'customText')
}

function validV3Supplemental(value: unknown): boolean {
  const item = record(value)
  if (
    !item
    || !safeText(item['id'])
    || !safeText(item['question'])
    || typeof item['status'] !== 'string'
    || hasOwn(item, 'value')
    || hasOwn(item, 'reason')
    || (item['fusion'] !== undefined && !validFusion(item['fusion']))
    || (item['commentResolution'] !== undefined
      && !validV3CommentResolution(item['commentResolution'], `supplemental:${item['id']}`))
  ) return false
  if (item['status'] === 'answered') {
    return validStructuredOption(item['option']) && !hasOwn(item, 'customText')
  }
  if (item['status'] === 'custom') {
    return safeText(item['customText']) && !hasOwn(item, 'option')
  }
  return item['status'] === 'skipped'
    && !hasOwn(item, 'option')
    && !hasOwn(item, 'customText')
}

function validWeakLink(
  value: unknown,
  canonicalDecisionIds: ReadonlySet<string>,
): boolean {
  const weakLink = record(value)
  return weakLink !== null
    && safeText(weakLink['id'])
    && typeof weakLink['kind'] === 'string'
    && V3_WEAK_LINK_KINDS.has(weakLink['kind'])
    && safeText(weakLink['statement'])
    && validDecisionRefs(weakLink['decisionRefs'], canonicalDecisionIds)
    && typeof weakLink['severity'] === 'string'
    && V3_WEAK_LINK_SEVERITIES.has(weakLink['severity'])
    && optionalSafeText(weakLink['missingInformation'])
    // Dispositions are author-owned lifecycle attestations. A model cannot
    // clear its own review gate by embedding one in generated synthesis.
    && !hasOwn(weakLink, 'disposition')
}

function validSynthesis(
  value: unknown,
  canonicalDecisionIds: ReadonlySet<string>,
): boolean {
  const synthesis = record(value)
  const serialization = record(synthesis?.['serializationLogic'])
  if (
    !synthesis
    || !validDerivedClaim(synthesis['projectDefinition'], canonicalDecisionIds)
    || !Array.isArray(synthesis['coherenceClaims'])
    || synthesis['coherenceClaims'].length > 12
    || !synthesis['coherenceClaims'].every((claim) => validDerivedClaim(claim, canonicalDecisionIds))
    || !serialization
    || !validDerivedClaim(serialization['repeatableLoop'], canonicalDecisionIds)
    || !validDerivedClaim(serialization['escalationPath'], canonicalDecisionIds)
    || (serialization['oppositionPressure'] !== undefined
      && !validDerivedClaim(serialization['oppositionPressure'], canonicalDecisionIds))
    || (serialization['costPropagation'] !== undefined
      && !validDerivedClaim(serialization['costPropagation'], canonicalDecisionIds))
    || !validDerivedClaim(synthesis['terminalPromise'], canonicalDecisionIds)
    || !Array.isArray(synthesis['weakLinks'])
    || synthesis['weakLinks'].length > 12
    || !synthesis['weakLinks'].every((weakLink) => validWeakLink(weakLink, canonicalDecisionIds))
  ) return false
  const weakLinkIds = synthesis['weakLinks'].map((weakLink) => record(weakLink)?.['id'])
  return weakLinkIds.every((id): id is string => typeof id === 'string')
    && new Set(weakLinkIds).size === weakLinkIds.length
}

function briefResolutionRecords(
  anchors: readonly unknown[],
  supplemental: readonly unknown[],
): JsonRecord[] {
  return [...anchors, ...supplemental]
    .map((entry) => record(entry)?.['commentResolution'])
    .flatMap((resolution) => {
      const parsed = record(resolution)
      return parsed ? [parsed] : []
    })
}

/**
 * The cards are immutable snapshots, so they may describe an older decision
 * value after a Brief goes stale. Their identities still must belong to the
 * live ledger; claims can reference only cards that are canonical in that
 * snapshot, preventing invented or skipped decision references.
 */
function validV3Brief(
  brief: JsonRecord,
  currentDecisionIds?: ReadonlySet<string>,
): boolean {
  if (
    hasOwn(brief, 'sourceSummary')
    || hasOwn(brief, 'narrativeSummary')
    || !safeText(brief['createdAt'])
    || !safeText(brief['briefId'])
    || !positiveInteger(brief['revision'])
    || typeof brief['basisFingerprint'] !== 'string'
    || !HASH_PATTERN.test(brief['basisFingerprint'])
    || (brief['reviewState'] !== 'ready' && brief['reviewState'] !== 'needs_review')
    || !safeStringArray(brief['unresolvedCommentIds'])
    || !Array.isArray(brief['anchors'])
    || brief['anchors'].length > FOUNDATION_ANCHOR_KEYS.length
    || !brief['anchors'].every(validV3Anchor)
    || (brief['supplementalQuestions'] !== undefined
      && (!Array.isArray(brief['supplementalQuestions'])
        || !brief['supplementalQuestions'].every(validV3Supplemental)))
    || !safeStringArray(brief['negativePreferences'])
    || !safeStringArray(brief['unresolved'])
    || !brief['unresolved'].every((key) => ANCHOR_KEYS.has(key))
  ) return false
  const anchors = brief['anchors']
  const supplemental = brief['supplementalQuestions'] ?? []
  const canonicalDecisionIds = new Set<string>()
  const structuredDecisionIds = new Set<string>()
  for (const entry of anchors) {
    const item = record(entry)!
    const key = item['key']
    if (typeof key !== 'string') return false
    const id = `anchor:${key}`
    if ((currentDecisionIds !== undefined && !currentDecisionIds.has(id))
      || structuredDecisionIds.has(id)) return false
    structuredDecisionIds.add(id)
    canonicalDecisionIds.add(id)
  }
  for (const entry of supplemental) {
    const item = record(entry)!
    const supplementalId = item['id']
    if (typeof supplementalId !== 'string') return false
    const id = `supplemental:${supplementalId}`
    if ((currentDecisionIds !== undefined && !currentDecisionIds.has(id))
      || structuredDecisionIds.has(id)) return false
    structuredDecisionIds.add(id)
    if (item['status'] !== 'skipped') canonicalDecisionIds.add(id)
  }
  const resolutions = briefResolutionRecords(anchors, supplemental)
  const unresolved = resolutions
    .filter((resolution) => resolution['status'] === 'unresolved')
    .map((resolution) => resolution['commentId'])
  const declared = brief['unresolvedCommentIds']
  if (
    declared.length !== unresolved.length
    || declared.some((id) => !unresolved.includes(id))
    || (declared.length > 0 && brief['reviewState'] !== 'needs_review')
    || !validSynthesis(brief['synthesis'], canonicalDecisionIds)
  ) return false
  return true
}

function validBrief(
  value: unknown,
  currentDecisionIds?: ReadonlySet<string>,
): boolean {
  if (value === undefined) return true
  const brief = record(value)
  if (!brief) return false
  if (brief['version'] === 3) return validV3Brief(brief, currentDecisionIds)
  if (brief['version'] !== 1 && brief['version'] !== 2) return false
  if (
    !nonEmptyString(brief['createdAt'])
    || typeof brief['sourceSummary'] !== 'string'
    || typeof brief['narrativeSummary'] !== 'string'
    || !Array.isArray(brief['anchors'])
    || !brief['anchors'].every((entry) => validBriefItem(entry, false))
    || (brief['supplementalQuestions'] !== undefined
      && (!Array.isArray(brief['supplementalQuestions'])
        || !brief['supplementalQuestions'].every((entry) => validBriefItem(entry, true))))
    || !stringArray(brief['negativePreferences'])
    || !stringArray(brief['unresolved'])
    || !brief['unresolved'].every((key) => ANCHOR_KEYS.has(key))
  ) return false
  if (brief['version'] !== 2) return true
  if (
    !nonEmptyString(brief['briefId'])
    || !positiveInteger(brief['revision'])
    || typeof brief['basisFingerprint'] !== 'string'
    || !HASH_PATTERN.test(brief['basisFingerprint'])
    || (brief['reviewState'] !== 'ready' && brief['reviewState'] !== 'needs_review')
    || !stringArray(brief['unresolvedCommentIds'])
  ) return false
  const anchors = brief['anchors']
  const supplemental = brief['supplementalQuestions'] ?? []
  if (!anchors.every((entry) => {
    const item = record(entry)
    return item !== null
      && typeof item['key'] === 'string'
      && validBoundBriefResolution(entry, `anchor:${item['key']}`)
  })) return false
  if (!supplemental.every((entry) => {
    const item = record(entry)
    return item !== null
      && typeof item['id'] === 'string'
      && validBoundBriefResolution(entry, `supplemental:${item['id']}`)
  })) return false
  const unresolved = briefResolutionRecords(anchors, supplemental)
    .filter((resolution) => resolution['status'] === 'unresolved')
    .map((resolution) => resolution['commentId'])
  const declared = brief['unresolvedCommentIds']
  return new Set(declared).size === declared.length
    && declared.length === unresolved.length
    && !declared.some((id) => !unresolved.includes(id))
    && (declared.length === 0 || brief['reviewState'] === 'needs_review')
}

function validBriefRef(value: unknown): boolean {
  const ref = record(value)
  return ref !== null
    && nonEmptyString(ref['briefId'])
    && positiveInteger(ref['revision'])
    && typeof ref['contentHash'] === 'string'
    && HASH_PATTERN.test(ref['contentHash'])
}

function briefRefKey(value: unknown): string | undefined {
  if (!validBriefRef(value)) return undefined
  const ref = record(value)!
  return `${ref['briefId']}:${ref['revision']}:${ref['contentHash']}`
}

function validBasisSnapshot(value: unknown): boolean {
  const basis = record(value)
  const components = record(basis?.['components'])
  return basis !== null
    && basis['version'] === 1
    && positiveInteger(basis['revision'])
    && typeof basis['fingerprint'] === 'string'
    && HASH_PATTERN.test(basis['fingerprint'])
    && nonEmptyString(basis['capturedAt'])
    && components !== null
    && [
      'messages', 'activeVersions', 'anchors', 'supplemental', 'comments',
      'fusion', 'negativePreferences', 'readinessConflicts', 'model',
    ].every((key) => validBasisComponentHash(components[key]))
}

function validLifecycleOperation(value: unknown): boolean {
  const operation = record(value)
  if (!operation || typeof operation['kind'] !== 'string') return false
  if (operation['kind'] === 'idle') return true
  if (operation['kind'] === 'generating') {
    return safeText(operation['operationId'])
      && typeof operation['expectedBasisFingerprint'] === 'string'
      && HASH_PATTERN.test(operation['expectedBasisFingerprint'])
      && safeText(operation['startedAt'])
  }
  return operation['kind'] === 'failed'
    && safeText(operation['message'])
    && safeText(operation['failedAt'])
}

function validGate(value: unknown, kinds: ReadonlySet<string>, idKey: string): boolean {
  const gate = record(value)
  return gate !== null
    && typeof gate['kind'] === 'string'
    && kinds.has(gate['kind'])
    && safeStringArray(gate[idKey])
}

function validStaleChanges(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry) => {
    const change = record(entry)
    return change !== null
      && safeText(change['id'])
      && typeof change['component'] === 'string'
      && BASIS_CHANGE_COMPONENTS.has(change['component'])
      && safeText(change['label'])
      && typeof change['currentHash'] === 'string'
      && HASH_PATTERN.test(change['currentHash'])
      && (change['previousHash'] === undefined
        || validBasisComponentHash(change['previousHash']))
  })
}

function validLifecycleView(
  value: unknown,
  artifactIds: ReadonlySet<string>,
  confirmations: ReadonlyMap<string, JsonRecord>,
  requireV3Additions: boolean,
): boolean {
  const view = record(value)
  const phase = typeof view?.['phase'] === 'string' ? view['phase'] : ''
  const freshness = typeof view?.['freshness'] === 'string' ? view['freshness'] : ''
  const candidateState = typeof view?.['candidateState'] === 'string' ? view['candidateState'] : ''
  if (
    !view
    || !new Set(['none', 'candidate', 'confirmed']).has(phase)
    || !new Set(['none', 'unconfirmed', 'fresh', 'stale']).has(freshness)
    || !new Set(['none', 'ready', 'stale']).has(candidateState)
    || typeof view['adoptable'] !== 'boolean'
    || !validStaleChanges(view['staleChanges'])
  ) return false
  if (view['commentGate'] !== undefined
    && !validGate(view['commentGate'], COMMENT_GATE_KINDS, 'commentIds')) return false
  if (view['weakLinkGate'] !== undefined
    && !validGate(view['weakLinkGate'], WEAK_LINK_GATE_KINDS, 'weakLinkIds')) return false
  if (
    requireV3Additions
    && (!validGate(view['commentGate'], COMMENT_GATE_KINDS, 'commentIds')
      || !validGate(view['weakLinkGate'], WEAK_LINK_GATE_KINDS, 'weakLinkIds'))
  ) return false
  for (const key of ['confirmedBriefRef', 'candidateBriefRef', 'displayBriefRef']) {
    const ref = view[key]
    if (ref !== undefined && (!validBriefRef(ref) || !artifactIds.has(briefRefKey(ref)!))) {
      return false
    }
  }
  if (view['activeConfirmation'] === undefined) return true
  const activeConfirmation = record(view['activeConfirmation'])
  if (!activeConfirmation || !nonEmptyString(activeConfirmation['confirmationId'])) return false
  const persisted = confirmations.get(activeConfirmation['confirmationId'])
  return persisted !== undefined
    && briefRefKey(activeConfirmation['briefRef']) === briefRefKey(persisted['briefRef'])
}

function validBriefLifecycle(
  value: unknown,
  archiveValue: unknown,
  requireV3Additions: boolean,
): boolean {
  if (value === undefined) return !requireV3Additions
  const lifecycle = record(value)
  if (
    !lifecycle
    || lifecycle['version'] !== 1
    || !validBasisSnapshot(lifecycle['liveBasis'])
    || !Array.isArray(lifecycle['artifacts'])
    || !Array.isArray(lifecycle['confirmations'])
    || !optionalString(lifecycle['activeConfirmationId'])
    || (lifecycle['candidateRef'] !== undefined && !validBriefRef(lifecycle['candidateRef']))
    || !Array.isArray(lifecycle['weakLinkDispositions'])
  ) return false
  const artifactIds = new Set<string>()
  const weakLinkIdsByArtifact = new Map<string, Set<string>>()
  for (const entry of lifecycle['artifacts']) {
    const artifact = record(entry)
    const brief = artifact?.['brief']
    if (
      !artifact
      || artifact['version'] !== 1
      || !validBriefRef(artifact['ref'])
      || !nonEmptyString(artifact['createdAt'])
      || typeof artifact['generatedAgainstFingerprint'] !== 'string'
      || !HASH_PATTERN.test(artifact['generatedAgainstFingerprint'])
      || (artifact['generatedAgainst'] !== undefined && !validBasisSnapshot(artifact['generatedAgainst']))
      || (artifact['legacyVerification'] !== undefined
        && artifact['legacyVerification'] !== 'verified'
        && artifact['legacyVerification'] !== 'unverified')
      || brief === undefined
      || !validBrief(brief)
      || !briefRefsExist(brief, archiveValue)
    ) return false
    const ref = record(artifact['ref'])!
    const briefRecord = record(brief)!
    const revisionBrief = briefRecord['version'] === 2 || briefRecord['version'] === 3
    if (
      ref['contentHash'] !== foundationStructuredHash(brief)
      || (revisionBrief
        && (ref['briefId'] !== briefRecord['briefId'] || ref['revision'] !== briefRecord['revision']))
      || (artifact['generatedAgainst'] !== undefined
        && record(artifact['generatedAgainst'])?.['fingerprint'] !== artifact['generatedAgainstFingerprint'])
    ) return false
    const id = briefRefKey(ref)!
    if (artifactIds.has(id)) return false
    artifactIds.add(id)
    if (briefRecord['version'] === 3) {
      const synthesis = record(briefRecord['synthesis'])
      const weakLinks = synthesis?.['weakLinks']
      if (!Array.isArray(weakLinks)) return false
      const weakLinkIds = new Set<string>()
      for (const weakLink of weakLinks) {
        const weakLinkId = record(weakLink)?.['id']
        if (!safeText(weakLinkId) || weakLinkIds.has(weakLinkId)) return false
        weakLinkIds.add(weakLinkId)
      }
      weakLinkIdsByArtifact.set(id, weakLinkIds)
    }
  }
  const confirmationIds = new Set<string>()
  const confirmations = new Map<string, JsonRecord>()
  for (const entry of lifecycle['confirmations']) {
    const confirmation = record(entry)
    const confirmationId = confirmation?.['confirmationId']
    if (
      !confirmation
      || confirmation['version'] !== 1
      || !nonEmptyString(confirmationId)
      || confirmationIds.has(confirmationId)
      || !validBriefRef(confirmation['briefRef'])
      || !artifactIds.has(briefRefKey(confirmation['briefRef'])!)
      || !validBasisSnapshot(confirmation['confirmedAgainst'])
      || !nonEmptyString(confirmation['confirmedAt'])
      || typeof confirmation['mode'] !== 'string'
      || !new Set(['confirm_generated', 'carry_forward', 'legacy_import']).has(confirmation['mode'])
      || !stringArray(confirmation['acknowledgedChangeIds'])
    ) return false
    confirmationIds.add(confirmationId)
    confirmations.set(confirmationId, confirmation)
  }
  if (
    lifecycle['candidateRef'] !== undefined
    && !artifactIds.has(briefRefKey(lifecycle['candidateRef'])!)
  ) return false
  const activeConfirmationId = lifecycle['activeConfirmationId']
  if (activeConfirmationId !== undefined
    && (!nonEmptyString(activeConfirmationId) || !confirmationIds.has(activeConfirmationId))) return false
  if (lifecycle['lastConfirmationOperation'] !== undefined) {
    const receipt = record(lifecycle['lastConfirmationOperation'])
    const confirmationId = receipt?.['confirmationId']
    const confirmation = typeof confirmationId === 'string'
      ? confirmations.get(confirmationId)
      : undefined
    if (
      !receipt
      || !nonEmptyString(receipt['operationId'])
      || !nonEmptyString(confirmationId)
      || !validBriefRef(receipt['briefRef'])
      || !artifactIds.has(briefRefKey(receipt['briefRef'])!)
      || !positiveInteger(receipt['basisRevision'])
      || typeof receipt['basisFingerprint'] !== 'string'
      || !HASH_PATTERN.test(receipt['basisFingerprint'])
      || (receipt['previousConfirmationId'] !== null
        && !nonEmptyString(receipt['previousConfirmationId']))
      || !confirmation
      || briefRefKey(confirmation['briefRef']) !== briefRefKey(receipt['briefRef'])
      || record(confirmation['confirmedAgainst'])?.['revision'] !== receipt['basisRevision']
      || record(confirmation['confirmedAgainst'])?.['fingerprint'] !== receipt['basisFingerprint']
    ) return false
  }
  for (const entry of lifecycle['weakLinkDispositions']) {
    const disposition = record(entry)
    const refKey = disposition ? briefRefKey(disposition['briefRef']) : undefined
    const weakLinkId = disposition?.['weakLinkId']
    if (
      !disposition
      || disposition['version'] !== 1
      || !refKey
      || !weakLinkIdsByArtifact.get(refKey)?.has(typeof weakLinkId === 'string' ? weakLinkId : '')
      || !safeText(weakLinkId)
      || typeof disposition['disposition'] !== 'string'
      || !WEAK_LINK_DISPOSITIONS.has(disposition['disposition'])
      || !optionalSafeText(disposition['note'])
      || !safeText(disposition['disposedAt'])
    ) return false
  }
  return validLifecycleOperation(lifecycle['operation'])
    && validLifecycleView(lifecycle['view'], artifactIds, confirmations, requireV3Additions)
}

function validArchive(value: unknown): value is FoundationEvidenceArchiveV1 {
  if (value === undefined) return true
  const archive = record(value)
  if (
    !archive
    || archive['version'] !== 1
    || (archive['completeness'] !== 'complete' && archive['completeness'] !== 'legacy_partial')
    || !Array.isArray(archive['artifacts'])
    || !positiveInteger(archive['nextSequence'])
  ) return false
  const ids = new Set<string>()
  const sequences = new Set<number>()
  for (const entry of archive['artifacts']) {
    const artifact = record(entry)
    if (
      !artifact
      || !nonEmptyString(artifact['artifactId'])
      || ids.has(artifact['artifactId'])
      || !positiveInteger(artifact['sequence'])
      || sequences.has(artifact['sequence'])
      || !positiveInteger(artifact['revision'])
      || typeof artifact['contentHash'] !== 'string'
      || !HASH_PATTERN.test(artifact['contentHash'])
      || typeof artifact['content'] !== 'string'
      || contentHash(artifact['content']) !== artifact['contentHash']
      || !nonEmptyString(artifact['capturedAt'])
      || typeof artifact['kind'] !== 'string'
      || !EVIDENCE_KINDS.has(artifact['kind'])
      || typeof artifact['authority'] !== 'string'
      || !EVIDENCE_AUTHORITIES.has(artifact['authority'])
      || !stringArray(artifact['parentRefs'])
      || !optionalString(artifact['title'])
      || !optionalString(artifact['questionId'])
      || !optionalString(artifact['optionId'])
      || !optionalString(artifact['sourceMessageId'])
      || !optionalString(artifact['supersedes'])
      || (artifact['anchorKey'] !== undefined
        && (typeof artifact['anchorKey'] !== 'string' || !ANCHOR_KEYS.has(artifact['anchorKey'])))
    ) return false
    ids.add(artifact['artifactId'])
    sequences.add(artifact['sequence'])
  }
  if ([...sequences].some((sequence) => sequence >= (archive['nextSequence'] as number))) return false
  return archive['artifacts'].every((entry) => {
    const artifact = entry as JsonRecord
    return (artifact['parentRefs'] as string[]).every((id) => ids.has(id))
      && (artifact['supersedes'] === undefined || ids.has(artifact['supersedes'] as string))
  })
}

/**
 * A legacy archive can contain prose or an older serialized Brief, so it is
 * deliberately not reparsed. A V3 archive entry is structured host data,
 * however; reject it when its declared V3 payload no longer satisfies the
 * same guard as a live artifact instead of letting it influence retrieval.
 */
function validArchivedV3Briefs(
  value: unknown,
): boolean {
  const archive = record(value)
  if (!archive) return value === undefined
  const artifacts = archive['artifacts']
  if (!Array.isArray(artifacts)) return false
  for (const entry of artifacts) {
    const artifact = record(entry)
    if (!artifact || artifact['kind'] !== 'brief' || typeof artifact['content'] !== 'string') continue
    try {
      const stored: unknown = JSON.parse(artifact['content'])
      if (record(stored)?.['version'] === 3
        && (!validBrief(stored) || !briefRefsExist(stored, value))) {
        return false
      }
    } catch {
      // Old `brief` archive records can be prose; their content hash remains
      // the durable integrity proof and they must stay readable.
    }
  }
  return true
}

function validUsage(value: unknown): boolean {
  const usage = record(value)
  return usage !== null
    && nonNegativeNumber(usage['calls'])
    && nonNegativeNumber(usage['promptTokens'])
    && nonNegativeNumber(usage['completionTokens'])
    && nonNegativeNumber(usage['costReportedCalls'])
    && nonNegativeNumber(usage['cacheReadReportedCalls'])
    && nonNegativeNumber(usage['cacheWriteReportedCalls'])
    && (usage['costUsd'] === undefined || nonNegativeNumber(usage['costUsd']))
    && (usage['cacheReadTokens'] === undefined || nonNegativeNumber(usage['cacheReadTokens']))
    && (usage['cacheWriteTokens'] === undefined || nonNegativeNumber(usage['cacheWriteTokens']))
}

function validAnchor(value: unknown, key: string): boolean {
  const anchor = record(value)
  return anchor !== null
    && anchor['key'] === key
    && nonEmptyString(anchor['label'])
    && typeof anchor['status'] === 'string'
    && ANCHOR_STATUSES.has(anchor['status'])
    && (anchor['option'] === undefined || validOption(anchor['option']))
    && optionalString(anchor['customText'])
    && optionalString(anchor['reason'])
    && optionalString(anchor['reviewReason'])
    && optionalString(anchor['updatedAt'])
    && validFusion(anchor['fusion'])
}

function evidenceRefExists(
  ref: FoundationEvidenceRef,
  archiveValue: unknown,
  requireExcerptSnapshot: boolean,
): boolean {
  const archive = record(archiveValue)
  const artifacts = archive?.['artifacts']
  if (!Array.isArray(artifacts)) return false
  const artifact = artifacts
    .map(record)
    .find((candidate) => candidate?.['artifactId'] === ref.artifactId)
  if (
    !artifact
    || artifact['revision'] !== ref.revision
    || artifact['contentHash'] !== ref.contentHash
    || typeof artifact['content'] !== 'string'
  ) {
    return false
  }
  if (ref.excerptSnapshot === undefined) return !requireExcerptSnapshot
  return safeText(ref.excerptSnapshot)
    && contentHash(ref.excerptSnapshot) === ref.excerptHash
    && artifact.content.includes(ref.excerptSnapshot)
}

/**
 * V3 grounded resolutions are only allowed to clear a comment when at least
 * one retained snapshot is outside that comment's current decision context.
 * The generation path applies the same rule before saving; reload repeats it
 * because persisted JSON is untrusted.
 */
function hasExternalV3GroundedEvidence(
  resolution: JsonRecord,
  archive: FoundationEvidenceArchiveV1,
): boolean {
  if (resolution['status'] !== 'grounded') return true
  const commentId = resolution['commentId']
  const commentHash = resolution['commentHash']
  const refs = resolution['evidenceRefs']
  if (!nonEmptyString(commentId) || typeof commentHash !== 'string' || !Array.isArray(refs)) {
    return false
  }
  return refs.some((value) => {
    if (!validEvidenceRef(value, { requireExcerptSnapshot: true })) return false
    const ref = value as FoundationEvidenceRef
    const artifact = archive.artifacts.find((candidate) => candidate.artifactId === ref.artifactId)
    return artifact !== undefined
      && artifact.revision === ref.revision
      && artifact.contentHash === ref.contentHash
      && isExternalFoundationCommentEvidence(artifact, { commentId, commentHash }, archive)
  })
}

function briefRefsExist(briefValue: unknown, archiveValue: unknown): boolean {
  if (briefValue === undefined) return true
  const brief = record(briefValue)
  if (!brief || (brief['version'] !== 1 && brief['version'] !== 2 && brief['version'] !== 3)) {
    return false
  }
  if (brief['version'] === 1) return true
  const archive = validArchive(archiveValue) ? archiveValue : undefined
  if (!archive) return brief['version'] === 2
  const anchors = brief['anchors']
  const supplemental = brief['supplementalQuestions']
  if (!Array.isArray(anchors) || (supplemental !== undefined && !Array.isArray(supplemental))) {
    return false
  }
  const items = [...anchors, ...(supplemental ?? [])]
  for (const itemValue of items) {
    const resolution = record(record(itemValue)?.['commentResolution'])
    if (!resolution) continue
    const refs = resolution['evidenceRefs']
    if (!Array.isArray(refs)) return false
    for (const ref of refs) {
      if (!validEvidenceRef(ref, { requireExcerptSnapshot: brief['version'] === 3 })) {
        return false
      }
      if (!evidenceRefExists(ref, archiveValue, brief['version'] === 3)) return false
    }
    if (brief['version'] === 3 && !hasExternalV3GroundedEvidence(resolution, archive)) {
      return false
    }
  }
  return true
}

function currentFoundationDecisionIds(interview: JsonRecord): Set<string> {
  const ids = new Set(FOUNDATION_ANCHOR_KEYS.map((key) => `anchor:${key}`))
  const supplemental = interview['supplementalQuestions']
  if (!Array.isArray(supplemental)) return ids
  for (const entry of supplemental) {
    const decisionId = record(entry)?.['id']
    if (safeText(decisionId)) ids.add(`supplemental:${decisionId}`)
  }
  return ids
}

function withLegacyWeakLinkDispositions(interview: JsonRecord): JsonRecord {
  const lifecycle = record(interview['briefLifecycle'])
  if (!lifecycle || hasOwn(lifecycle, 'weakLinkDispositions')) return interview
  return {
    ...interview,
    briefLifecycle: {
      ...lifecycle,
      weakLinkDispositions: [],
    },
  }
}

/**
 * `readinessConflicts` joined the semantic basis after V1 snapshots were
 * already on disk. Preserve those checkpoints rather than rejecting them, but
 * mark the unavailable historical component as unknown so the next
 * reconciliation safely treats it as stale instead of silently fresh.
 */
function withLegacyReadinessConflictBasis(interview: JsonRecord): JsonRecord {
  const lifecycle = record(interview['briefLifecycle'])
  if (!lifecycle) return interview
  let changed = false
  const repairSnapshot = (value: unknown): unknown => {
    const snapshot = record(value)
    const components = record(snapshot?.['components'])
    if (!snapshot || !components || hasOwn(components, 'readinessConflicts')) return value
    changed = true
    return {
      ...snapshot,
      components: {
        ...components,
        readinessConflicts: FOUNDATION_BASIS_HASH_UNKNOWN,
      },
    }
  }
  const liveBasis = repairSnapshot(lifecycle['liveBasis'])
  const artifacts = Array.isArray(lifecycle['artifacts'])
    ? lifecycle['artifacts'].map((entry) => {
      const artifact = record(entry)
      if (!artifact || artifact['generatedAgainst'] === undefined) return entry
      const generatedAgainst = repairSnapshot(artifact['generatedAgainst'])
      return generatedAgainst === artifact['generatedAgainst']
        ? entry
        : { ...artifact, generatedAgainst }
    })
    : lifecycle['artifacts']
  const confirmations = Array.isArray(lifecycle['confirmations'])
    ? lifecycle['confirmations'].map((entry) => {
      const confirmation = record(entry)
      if (!confirmation) return entry
      const confirmedAgainst = repairSnapshot(confirmation['confirmedAgainst'])
      return confirmedAgainst === confirmation['confirmedAgainst']
        ? entry
        : { ...confirmation, confirmedAgainst }
    })
    : lifecycle['confirmations']
  if (!changed) return interview
  return {
    ...interview,
    briefLifecycle: {
      ...lifecycle,
      liveBasis,
      artifacts,
      confirmations,
    },
  }
}

function validReadinessConflicts(value: unknown): boolean {
  return value === undefined || safeStringArray(value)
}

function validReadinessConflictsBasis(value: unknown): boolean {
  return value === undefined || value === 'canonical_ledger'
}

/**
 * Supplemental IDs are model-authored transport identifiers. They still need
 * to be unique in persisted state: otherwise the V3 host-alias boundary would
 * collapse two distinct decisions onto one identity before the next reload.
 */
function validSupplementalQuestions(value: unknown): boolean {
  if (value === undefined) return true
  if (!Array.isArray(value)) return false
  const ids = new Set<string>()
  return value.every((entry) => {
    const decision = record(entry)
    const id = decision?.['id']
    if (!decision || !nonEmptyString(id) || ids.has(id)) return false
    ids.add(id)
    return nonEmptyString(decision['question'])
      && typeof decision['status'] === 'string'
      && SUPPLEMENTAL_STATUSES.has(decision['status'])
      && (decision['option'] === undefined || validOption(decision['option']))
      && optionalString(decision['customText'])
      && optionalString(decision['reason'])
      && validFusion(decision['fusion'])
      && nonEmptyString(decision['createdAt'])
      && nonEmptyString(decision['updatedAt'])
  })
}

/**
 * Runtime guard for the persisted Foundation checkpoint. It validates the
 * evidence graph and V2/V3 confirmation gates before persisted JSON can influence
 * retrieval, Brief confirmation, or Main-side Adopt.
 */
export function normalizeFoundationInterview(
  value: unknown,
): FoundationInterviewV1 | undefined {
  if (value === undefined) return undefined
  const parsedInterview = record(value)
  const interview = parsedInterview
    ? withLegacyReadinessConflictBasis(withLegacyWeakLinkDispositions(parsedInterview))
    : null
  const model = record(interview?.['model'])
  const anchors = record(interview?.['anchors'])
  if (
    !interview
    || (interview['version'] !== 1 && interview['version'] !== 2 && interview['version'] !== 3)
    || !nonEmptyString(interview['id'])
    || typeof interview['status'] !== 'string'
    || !INTERVIEW_STATUSES.has(interview['status'])
    || typeof interview['sourceSnapshot'] !== 'string'
    || !nonEmptyString(interview['sourceHash'])
    || !stringArray(interview['sourceMessageIds'])
    || !model
    || !nonEmptyString(model['providerId'])
    || !nonEmptyString(model['modelSlug'])
    || !nonEmptyString(interview['cacheLineageId'])
    || !anchors
    || !FOUNDATION_ANCHOR_KEYS.every((key) => validAnchor(anchors[key], key))
    || !stringArray(interview['negativePreferences'])
    || !validReadinessConflicts(interview['readinessConflicts'])
    || !validReadinessConflictsBasis(interview['readinessConflictsBasis'])
    || !validUsage(interview['usage'])
    || !Array.isArray(interview['usageLineages'])
    || !interview['usageLineages'].every((entry) => {
      const lineage = record(entry)
      return lineage !== null
        && nonEmptyString(lineage['id'])
        && nonEmptyString(lineage['providerId'])
        && nonEmptyString(lineage['modelSlug'])
        && validUsage(lineage['usage'])
        && nonEmptyString(lineage['createdAt'])
    })
    || !validSupplementalQuestions(interview['supplementalQuestions'])
    || !nonEmptyString(interview['createdAt'])
    || !nonEmptyString(interview['updatedAt'])
  ) return undefined
  const currentDecisionIds = currentFoundationDecisionIds(interview)
  if (
    !validArchive(interview['evidenceArchive'])
    || !validArchivedV3Briefs(interview['evidenceArchive'])
    || !validBrief(interview['briefDraft'], currentDecisionIds)
    || !validBrief(interview['confirmedBrief'])
    || (interview['briefHistory'] !== undefined
      && (!Array.isArray(interview['briefHistory'])
        || !interview['briefHistory'].every((brief) => validBrief(brief))))
    || !validBriefLifecycle(
      interview['briefLifecycle'],
      interview['evidenceArchive'],
      interview['version'] === 3,
    )
  ) return undefined
  if (
    (interview['version'] === 2 || interview['version'] === 3)
    && (interview['evidenceArchive'] === undefined || !Array.isArray(interview['briefHistory']))
  ) return undefined
  if (interview['version'] === 3 && interview['briefLifecycle'] === undefined) return undefined
  const parsed = interview as unknown as FoundationInterviewV1
  if (
    !briefRefsExist(parsed.briefDraft, parsed.evidenceArchive)
    || !briefRefsExist(parsed.confirmedBrief, parsed.evidenceArchive)
    || !(parsed.briefHistory ?? []).every((brief) => briefRefsExist(brief, parsed.evidenceArchive))
  ) return undefined
  return parsed
}
