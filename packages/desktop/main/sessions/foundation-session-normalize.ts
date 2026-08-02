import { createHash } from 'node:crypto'
import {
  FOUNDATION_ANCHOR_KEYS,
  FOUNDATION_FUSION_STRATEGIES,
  type FoundationBriefV1,
  type FoundationEvidenceArchiveV1,
  type FoundationEvidenceRef,
  type FoundationInterviewV1,
} from '../../shared/session'
import { foundationStructuredHash } from './foundation-evidence'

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

function record(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : null
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string'
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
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

function validOption(value: unknown): boolean {
  const option = record(value)
  return option !== null
    && nonEmptyString(option['id'])
    && nonEmptyString(option['label'])
    && typeof option['description'] === 'string'
    && optionalString(option['consequence'])
    && optionalString(option['slotId'])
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

function validEvidenceRef(value: unknown): value is FoundationEvidenceRef {
  const ref = record(value)
  return ref !== null
    && nonEmptyString(ref['artifactId'])
    && positiveInteger(ref['revision'])
    && typeof ref['contentHash'] === 'string'
    && HASH_PATTERN.test(ref['contentHash'])
    && typeof ref['excerptHash'] === 'string'
    && HASH_PATTERN.test(ref['excerptHash'])
}

function validResolution(value: unknown): boolean {
  const resolution = record(value)
  if (
    !resolution
    || !nonEmptyString(resolution['commentId'])
    || typeof resolution['commentHash'] !== 'string'
    || !HASH_PATTERN.test(resolution['commentHash'])
    || (resolution['decisionHash'] !== undefined
      && (typeof resolution['decisionHash'] !== 'string' || !HASH_PATTERN.test(resolution['decisionHash'])))
    || typeof resolution['authorCommentRaw'] !== 'string'
    || contentHash(resolution['authorCommentRaw']) !== resolution['commentHash']
    || typeof resolution['status'] !== 'string'
    || !RESOLUTION_STATUSES.has(resolution['status'])
    || !Array.isArray(resolution['evidenceRefs'])
    || !resolution['evidenceRefs'].every(validEvidenceRef)
    || !nonEmptyString(resolution['resolvedAt'])
  ) return false
  const model = record(resolution['model'])
  if (
    !model
    || !nonEmptyString(model['providerId'])
    || !nonEmptyString(model['modelSlug'])
    || !nonEmptyString(model['cacheLineageId'])
  ) return false
  if (resolution['status'] === 'self_contained') {
    return resolution['evidenceRefs'].length === 0
      && nonEmptyString(resolution['interpretation'])
      && nonEmptyString(resolution['canonicalSupplement'])
      && resolution['unresolvedReason'] === undefined
  }
  if (resolution['status'] === 'grounded') {
    return resolution['evidenceRefs'].length > 0
      && nonEmptyString(resolution['interpretation'])
      && nonEmptyString(resolution['canonicalSupplement'])
      && resolution['unresolvedReason'] === undefined
  }
  return resolution['canonicalSupplement'] === undefined
    && nonEmptyString(resolution['unresolvedReason'])
    && optionalString(resolution['interpretation'])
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

function validBrief(value: unknown): value is FoundationBriefV1 {
  if (value === undefined) return true
  const brief = record(value)
  if (!brief || (brief['version'] !== 1 && brief['version'] !== 2)) return false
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
    || !(brief['unresolved'] as string[]).every((key) => ANCHOR_KEYS.has(key))
  ) return false
  if (brief['version'] === 2) {
    if (
      !nonEmptyString(brief['briefId'])
      || !positiveInteger(brief['revision'])
      || typeof brief['basisFingerprint'] !== 'string'
      || !HASH_PATTERN.test(brief['basisFingerprint'])
      || (brief['reviewState'] !== 'ready' && brief['reviewState'] !== 'needs_review')
      || !stringArray(brief['unresolvedCommentIds'])
    ) return false
    const anchors = brief['anchors'] as unknown[]
    const supplemental = (brief['supplementalQuestions'] as unknown[] | undefined) ?? []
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
    const resolutions = [
      ...anchors,
      ...supplemental,
    ].map((entry) => record(entry)?.['commentResolution'])
      .filter((entry) => entry !== undefined)
      .map((entry) => record(entry)!)
    const unresolved = resolutions
      .filter((resolution) => resolution['status'] === 'unresolved')
      .map((resolution) => resolution['commentId'])
    const declared = brief['unresolvedCommentIds'] as string[]
    if (
      new Set(declared).size !== declared.length
      || declared.length !== unresolved.length
      || declared.some((id) => !unresolved.includes(id))
      || (declared.length > 0 && brief['reviewState'] !== 'needs_review')
    ) return false
  }
  return true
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
      'fusion', 'negativePreferences', 'model',
    ].every((key) => typeof components[key] === 'string' && components[key].length > 0)
}

function validBriefLifecycle(value: unknown): boolean {
  if (value === undefined) return true
  const lifecycle = record(value)
  if (
    !lifecycle
    || lifecycle['version'] !== 1
    || !validBasisSnapshot(lifecycle['liveBasis'])
    || !Array.isArray(lifecycle['artifacts'])
    || !Array.isArray(lifecycle['confirmations'])
    || !optionalString(lifecycle['activeConfirmationId'])
    || (lifecycle['candidateRef'] !== undefined && !validBriefRef(lifecycle['candidateRef']))
  ) return false
  const artifactIds = new Set<string>()
  for (const entry of lifecycle['artifacts']) {
    const artifact = record(entry)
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
      || artifact['brief'] === undefined
      || !validBrief(artifact['brief'])
    ) return false
    const ref = record(artifact['ref'])!
    const brief = artifact['brief'] as FoundationBriefV1
    if (
      ref['contentHash'] !== foundationStructuredHash(brief)
      || (brief.version === 2
        && (ref['briefId'] !== brief.briefId || ref['revision'] !== brief.revision))
      || (artifact['generatedAgainst'] !== undefined
        && record(artifact['generatedAgainst'])?.['fingerprint'] !== artifact['generatedAgainstFingerprint'])
    ) return false
    const id = briefRefKey(ref)!
    if (artifactIds.has(id)) return false
    artifactIds.add(id)
  }
  const confirmationIds = new Set<string>()
  for (const entry of lifecycle['confirmations']) {
    const confirmation = record(entry)
    if (
      !confirmation
      || confirmation['version'] !== 1
      || !nonEmptyString(confirmation['confirmationId'])
      || confirmationIds.has(confirmation['confirmationId'])
      || !validBriefRef(confirmation['briefRef'])
      || !artifactIds.has(briefRefKey(confirmation['briefRef'])!)
      || !validBasisSnapshot(confirmation['confirmedAgainst'])
      || !nonEmptyString(confirmation['confirmedAt'])
      || !new Set(['confirm_generated', 'carry_forward', 'legacy_import']).has(confirmation['mode'] as string)
      || !stringArray(confirmation['acknowledgedChangeIds'])
    ) return false
    confirmationIds.add(confirmation['confirmationId'])
  }
  if (
    lifecycle['candidateRef'] !== undefined
    && !artifactIds.has(briefRefKey(lifecycle['candidateRef'])!)
  ) return false
  if (
    lifecycle['activeConfirmationId'] !== undefined
    && !confirmationIds.has(lifecycle['activeConfirmationId'] as string)
  ) return false
  if (lifecycle['lastConfirmationOperation'] !== undefined) {
    const receipt = record(lifecycle['lastConfirmationOperation'])
    const confirmation = receipt && lifecycle['confirmations'].find((entry) =>
      record(entry)?.['confirmationId'] === receipt['confirmationId'])
    const confirmationRecord = record(confirmation)
    if (
      !receipt
      || !nonEmptyString(receipt['operationId'])
      || !nonEmptyString(receipt['confirmationId'])
      || !validBriefRef(receipt['briefRef'])
      || !artifactIds.has(briefRefKey(receipt['briefRef'])!)
      || !positiveInteger(receipt['basisRevision'])
      || typeof receipt['basisFingerprint'] !== 'string'
      || !HASH_PATTERN.test(receipt['basisFingerprint'])
      || (receipt['previousConfirmationId'] !== null
        && !nonEmptyString(receipt['previousConfirmationId']))
      || !confirmationRecord
      || briefRefKey(confirmationRecord['briefRef']) !== briefRefKey(receipt['briefRef'])
      || record(confirmationRecord['confirmedAgainst'])?.['revision'] !== receipt['basisRevision']
      || record(confirmationRecord['confirmedAgainst'])?.['fingerprint'] !== receipt['basisFingerprint']
    ) return false
  }
  const operation = record(lifecycle['operation'])
  const view = record(lifecycle['view'])
  return operation !== null
    && new Set(['idle', 'generating', 'failed']).has(operation['kind'] as string)
    && view !== null
    && new Set(['none', 'candidate', 'confirmed']).has(view['phase'] as string)
    && new Set(['none', 'unconfirmed', 'fresh', 'stale']).has(view['freshness'] as string)
    && new Set(['none', 'ready', 'stale']).has(view['candidateState'] as string)
    && typeof view['adoptable'] === 'boolean'
    && Array.isArray(view['staleChanges'])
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

function briefRefsExist(brief: FoundationBriefV1 | undefined, archive: FoundationEvidenceArchiveV1 | undefined): boolean {
  if (!brief || brief.version !== 2 || !archive) return true
  const byId = new Map(archive.artifacts.map((artifact) => [artifact.artifactId, artifact]))
  const items = [...brief.anchors, ...(brief.supplementalQuestions ?? [])]
  return items.every((item) => (item.commentResolution?.evidenceRefs ?? []).every((ref) => {
    const artifact = byId.get(ref.artifactId)
    return artifact?.revision === ref.revision && artifact.contentHash === ref.contentHash
  }))
}

/**
 * Runtime guard for the persisted Foundation checkpoint. It validates the
 * evidence graph and V2 confirmation gate before persisted JSON can influence
 * retrieval, Brief confirmation, or Main-side Adopt.
 */
export function normalizeFoundationInterview(
  value: unknown,
): FoundationInterviewV1 | undefined {
  if (value === undefined) return undefined
  const interview = record(value)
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
    || (interview['supplementalQuestions'] !== undefined
      && (!Array.isArray(interview['supplementalQuestions'])
        || !interview['supplementalQuestions'].every((entry) => {
          const decision = record(entry)
          return decision !== null
            && nonEmptyString(decision['id'])
            && nonEmptyString(decision['question'])
            && typeof decision['status'] === 'string'
            && SUPPLEMENTAL_STATUSES.has(decision['status'])
            && (decision['option'] === undefined || validOption(decision['option']))
            && optionalString(decision['customText'])
            && optionalString(decision['reason'])
            && validFusion(decision['fusion'])
            && nonEmptyString(decision['createdAt'])
            && nonEmptyString(decision['updatedAt'])
        })))
    || !nonEmptyString(interview['createdAt'])
    || !nonEmptyString(interview['updatedAt'])
    || !validArchive(interview['evidenceArchive'])
    || !validBrief(interview['briefDraft'])
    || !validBrief(interview['confirmedBrief'])
    || (interview['briefHistory'] !== undefined
      && (!Array.isArray(interview['briefHistory'])
        || !interview['briefHistory'].every(validBrief)))
    || !validBriefLifecycle(interview['briefLifecycle'])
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
