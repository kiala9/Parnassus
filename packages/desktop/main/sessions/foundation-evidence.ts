import { createHash } from 'node:crypto'
import { genId, nowIso } from '@muses/writing-core'
import type {
  AskQuestionResponse,
  AskQuestionSegment,
  ChatMessage,
  FoundationEvidenceArchiveV1,
  FoundationEvidenceArtifact,
  FoundationEvidenceAuthority,
  FoundationEvidenceKind,
  FoundationEvidenceRef,
  FoundationBasisComponentKey,
  FoundationBasisSnapshotV1,
  FoundationInterviewV1,
} from '../../shared/session'
import { FOUNDATION_BASIS_COMPONENT_KEYS } from '../../shared/session'
import { messageContentForModel } from '../oracle/oracle-context'
import { foldEditorAttachments } from './fold-attachments'

/** Keep retrieval turns useful without letting a single tool call consume the prompt. */
export const FOUNDATION_EVIDENCE_QUERY_MAX_HITS = 8
export const FOUNDATION_EVIDENCE_READ_MAX_ARTIFACTS = 8
export const FOUNDATION_EVIDENCE_QUERY_EXCERPT_CHARS = 480
export const FOUNDATION_EVIDENCE_READ_EXCERPT_CHARS = 1_200

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export function foundationContentHash(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

export function foundationExcerptHash(content: string): string {
  return foundationContentHash(content)
}

export function emptyFoundationEvidenceArchive(
  completeness: FoundationEvidenceArchiveV1['completeness'],
): FoundationEvidenceArchiveV1 {
  return {
    version: 1,
    completeness,
    artifacts: [],
    nextSequence: 1,
  }
}

function artifactMatches(
  artifact: FoundationEvidenceArtifact,
  candidate: Omit<FoundationEvidenceArtifact, 'artifactId' | 'sequence' | 'capturedAt' | 'contentHash'> & {
    contentHash: string
  },
): boolean {
  return artifact.kind === candidate.kind
    && artifact.revision === candidate.revision
    && artifact.contentHash === candidate.contentHash
    && artifact.questionId === candidate.questionId
    && artifact.optionId === candidate.optionId
    && artifact.sourceMessageId === candidate.sourceMessageId
}

function semanticPredecessor(
  artifacts: readonly FoundationEvidenceArtifact[],
  candidate: {
    kind: FoundationEvidenceKind
    questionId?: string
    optionId?: string
    sourceMessageId?: string
    anchorKey?: FoundationEvidenceArtifact['anchorKey']
    title?: string
  },
): FoundationEvidenceArtifact | undefined {
  return [...artifacts].reverse().find((artifact) => {
    if (artifact.kind !== candidate.kind) return false
    if (candidate.sourceMessageId) return artifact.sourceMessageId === candidate.sourceMessageId
    if (candidate.kind === 'brief') return true
    if (candidate.kind === 'decision' || candidate.kind === 'comment' || candidate.kind === 'question') {
      return artifact.questionId === candidate.questionId && artifact.anchorKey === candidate.anchorKey
    }
    if (candidate.optionId && artifact.optionId === candidate.optionId) return true
    if (candidate.kind === 'fusion_recipe') return artifact.questionId === candidate.questionId
    if (candidate.kind === 'fusion_card') {
      const ordinal = candidate.title?.split('·', 1)[0]?.trim()
      return artifact.questionId === candidate.questionId
        && artifact.title?.split('·', 1)[0]?.trim() === ordinal
    }
    return false
  })
}

export function appendFoundationEvidence(
  archive: FoundationEvidenceArchiveV1,
  input: {
    kind: FoundationEvidenceKind
    revision: number
    content: string
    parentRefs?: string[]
    authority: FoundationEvidenceAuthority
    title?: string
    anchorKey?: FoundationEvidenceArtifact['anchorKey']
    questionId?: string
    optionId?: string
    sourceMessageId?: string
    supersedes?: string
    capturedAt?: string
  },
): { archive: FoundationEvidenceArchiveV1; artifact: FoundationEvidenceArtifact } {
  const contentHash = foundationContentHash(input.content)
  const predecessor = semanticPredecessor(archive.artifacts, input)
  const candidate = {
    kind: input.kind,
    revision: input.revision,
    contentHash,
    parentRefs: input.parentRefs ?? [],
    authority: input.authority,
    content: input.content,
    ...(input.title ? { title: input.title } : {}),
    ...(input.anchorKey ? { anchorKey: input.anchorKey } : {}),
    ...(input.questionId ? { questionId: input.questionId } : {}),
    ...(input.optionId ? { optionId: input.optionId } : {}),
    ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
    ...(input.supersedes ?? predecessor?.artifactId
      ? { supersedes: input.supersedes ?? predecessor!.artifactId }
      : {}),
  }
  const existing = archive.artifacts.find((artifact) => artifactMatches(artifact, candidate))
  if (existing) return { archive, artifact: existing }
  const artifact: FoundationEvidenceArtifact = {
    artifactId: genId('foundation-artifact'),
    sequence: archive.nextSequence,
    capturedAt: input.capturedAt ?? nowIso(),
    ...candidate,
  }
  return {
    artifact,
    archive: {
      ...archive,
      artifacts: [...archive.artifacts, artifact],
      nextSequence: archive.nextSequence + 1,
    },
  }
}

function sourceContent(message: ChatMessage): string {
  if (message.role === 'user') {
    return foldEditorAttachments(message.content, message.metadata?.attachments)
  }
  return messageContentForModel(message)
}

export function archiveFoundationSourceMessages(
  archive: FoundationEvidenceArchiveV1,
  messages: readonly ChatMessage[],
): FoundationEvidenceArchiveV1 {
  let next = archive
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const content = sourceContent(message).trim()
    if (!content) continue
    const appended = appendFoundationEvidence(next, {
      kind: 'source_message',
      revision: 1,
      authority: message.role === 'user' ? 'author' : 'model_proposal',
      sourceMessageId: message.id,
      title: message.role === 'user' ? '作者消息' : '助理消息',
      content,
      capturedAt: message.createdAt,
    })
    next = appended.archive
  }
  return next
}

export function archiveFoundationQuestion(
  archive: FoundationEvidenceArchiveV1,
  segment: AskQuestionSegment,
): FoundationEvidenceArchiveV1 {
  const questionContent = stableJson({
    question: segment.question,
    anchorKey: segment.anchorKey,
    progress: segment.progress,
  })
  const question = appendFoundationEvidence(archive, {
    kind: 'question',
    revision: segment.revision,
    authority: 'model_proposal',
    questionId: segment.questionId,
    anchorKey: segment.anchorKey,
    title: segment.question,
    content: questionContent,
  })
  let next = question.archive
  for (const [index, option] of segment.options.entries()) {
    const card = appendFoundationEvidence(next, {
      kind: 'card',
      revision: segment.revision,
      authority: 'model_proposal',
      questionId: segment.questionId,
      optionId: option.id,
      anchorKey: segment.anchorKey,
      parentRefs: [question.artifact.artifactId],
      title: `${index + 1}号 · ${option.label}`,
      content: stableJson({
        ordinal: index + 1,
        label: option.label,
        description: option.description,
        consequence: option.consequence,
        slotId: option.slotId,
      }),
    })
    next = card.archive
  }
  const fusion = segment.foundationFusion
  if (fusion) {
    const recipe = appendFoundationEvidence(next, {
      kind: 'fusion_recipe',
      revision: segment.revision,
      authority: 'author',
      questionId: segment.questionId,
      anchorKey: segment.anchorKey,
      parentRefs: [question.artifact.artifactId],
      title: '融合方案',
      content: stableJson(fusion.draft),
    })
    next = recipe.archive
    const generation = fusion.generation
    if (generation) {
      for (const [index, candidate] of generation.candidates.entries()) {
        // A pinned card can originate from a previous generation while the
        // current draft has moved on. Archive the provenance attached to this
        // exact candidate, never the current generation as a blanket proxy.
        const provenance = generation.candidateProvenance?.[candidate.id] ?? {
          generation: generation.generation,
          sourceOptions: generation.sourceOptions,
          strategy: generation.strategy,
          ...(generation.instruction ? { instruction: generation.instruction } : {}),
        }
        const card = appendFoundationEvidence(next, {
          kind: 'fusion_card',
          revision: generation.generation,
          authority: 'model_proposal',
          questionId: segment.questionId,
          optionId: candidate.id,
          anchorKey: segment.anchorKey,
          parentRefs: [recipe.artifact.artifactId],
          title: `融合候选 ${index + 1} · ${candidate.label}`,
          content: stableJson({
            label: candidate.label,
            description: candidate.description,
            consequence: candidate.consequence,
            structureLabel: candidate.structureLabel,
            fusionProvenance: provenance,
          }),
        })
        next = card.archive
      }
    }
  }
  return next
}

export function archiveFoundationDecision(
  archive: FoundationEvidenceArchiveV1,
  input: {
    segment: AskQuestionSegment
    response: AskQuestionResponse
    decisionId: string
    reason?: string
  },
): FoundationEvidenceArchiveV1 {
  const questionRef = [...archive.artifacts].reverse().find((artifact) =>
    artifact.kind === 'question'
    && artifact.questionId === input.segment.questionId)
  const selectedOptionId = input.response.kind === 'option' ? input.response.optionId : undefined
  const optionRef = selectedOptionId
    ? [...archive.artifacts].reverse().find((artifact) =>
        (artifact.kind === 'card' || artifact.kind === 'fusion_card')
        && artifact.questionId === input.segment.questionId
        && artifact.optionId === selectedOptionId)
    : undefined
  const decision = appendFoundationEvidence(archive, {
    kind: 'decision',
    revision: input.segment.revision,
    authority: 'author_confirmed',
    questionId: input.segment.questionId,
    anchorKey: input.segment.anchorKey,
    parentRefs: [questionRef?.artifactId, optionRef?.artifactId]
      .filter((ref): ref is string => Boolean(ref)),
    title: input.decisionId,
    content: stableJson({ response: input.response, reason: input.reason }),
  })
  if (!input.reason?.trim()) return decision.archive
  return appendFoundationEvidence(decision.archive, {
    kind: 'comment',
    revision: input.segment.revision,
    authority: 'author',
    questionId: input.segment.questionId,
    anchorKey: input.segment.anchorKey,
    parentRefs: [decision.artifact.artifactId],
    title: input.decisionId,
    content: input.reason.trim(),
  }).archive
}

export function archiveFoundationBrief(
  archive: FoundationEvidenceArchiveV1,
  brief: NonNullable<FoundationInterviewV1['briefDraft']>,
): FoundationEvidenceArchiveV1 {
  return appendFoundationEvidence(archive, {
    kind: 'brief',
    revision: brief.revision ?? 1,
    authority: 'derived',
    title: brief.briefId ?? `Foundation Brief ${brief.createdAt}`,
    content: stableJson(brief),
  }).archive
}

export function ensureFoundationEvidenceArchive(
  interview: FoundationInterviewV1,
  messages: readonly ChatMessage[],
): FoundationInterviewV1 {
  let archive = interview.evidenceArchive
    ?? emptyFoundationEvidenceArchive(interview.version === 1 ? 'legacy_partial' : 'complete')
  archive = archiveFoundationSourceMessages(archive, messages)
  for (const message of messages) {
    for (const segment of message.segments ?? []) {
      if (segment.kind !== 'askQuestion' || segment.interviewId !== interview.id) continue
      archive = archiveFoundationQuestion(archive, segment)
      if (!segment.response || segment.response.kind === 'cancelled') continue
      archive = archiveFoundationDecision(archive, {
        segment,
        response: segment.response,
        decisionId: segment.anchorKey
          ? `anchor:${segment.anchorKey}`
          : `supplemental:${segment.questionId}`,
        ...(segment.response.kind === 'option' && segment.response.note?.trim()
          ? { reason: segment.response.note.trim() }
          : {}),
      })
    }
  }
  if (interview.briefDraft) archive = archiveFoundationBrief(archive, interview.briefDraft)
  return {
    ...interview,
    version: 2,
    evidenceArchive: archive,
    briefHistory: interview.briefHistory ?? [],
  }
}

export function foundationBriefBasisFingerprint(
  interview: FoundationInterviewV1,
  messages: readonly ChatMessage[],
  activeVersionByGroup: Readonly<Record<string, number>> = {},
): string {
  return foundationBriefBasisSnapshot(
    interview,
    messages,
    activeVersionByGroup,
  ).fingerprint
}

function basisHash(value: unknown): string {
  return foundationContentHash(stableJson(value))
}

export function foundationStructuredHash(value: unknown): string {
  return basisHash(value)
}

export function foundationBriefBasisSnapshot(
  interview: FoundationInterviewV1,
  messages: readonly ChatMessage[],
  activeVersionByGroup: Readonly<Record<string, number>> = {},
  previous?: FoundationBasisSnapshotV1,
): FoundationBasisSnapshotV1 {
  const source = messages
    .filter((message) =>
      !message.versionGroupId
      || message.versionIndex === activeVersionByGroup[message.versionGroupId])
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => ({
      id: message.id,
      role: message.role,
      content: sourceContent(message),
      versionGroupId: message.versionGroupId,
      versionIndex: message.versionIndex,
    }))
  const anchors = Object.values(interview.anchors).map((anchor) => ({
    key: anchor.key,
    label: anchor.label,
    status: anchor.status,
    option: anchor.option,
    customText: anchor.customText,
  }))
  const supplemental = (interview.supplementalQuestions ?? []).map((decision) => ({
    id: decision.id,
    question: decision.question,
    status: decision.status,
    option: decision.option,
    customText: decision.customText,
  }))
  const comments = [
    ...Object.values(interview.anchors).flatMap((anchor) => anchor.reason?.trim()
      ? [{
          id: `anchor:${anchor.key}`,
          commentHash: basisHash(anchor.reason.trim()),
          decisionHash: basisHash({
            label: anchor.label,
            status: anchor.status,
            option: anchor.option,
            customText: anchor.customText,
            fusion: anchor.fusion,
          }),
        }]
      : []),
    ...(interview.supplementalQuestions ?? []).flatMap((decision) => decision.reason?.trim()
      ? [{
          id: `supplemental:${decision.id}`,
          commentHash: basisHash(decision.reason.trim()),
          decisionHash: basisHash({
            question: decision.question,
            status: decision.status,
            option: decision.option,
            customText: decision.customText,
            fusion: decision.fusion,
          }),
        }]
      : []),
  ]
  const fusion = {
    anchors: Object.values(interview.anchors).map((anchor) => ({ key: anchor.key, fusion: anchor.fusion })),
    supplemental: (interview.supplementalQuestions ?? []).map((decision) => ({
      id: decision.id,
      fusion: decision.fusion,
    })),
  }
  const components: Record<FoundationBasisComponentKey, string> = {
    messages: basisHash(source),
    activeVersions: basisHash(activeVersionByGroup),
    anchors: basisHash(anchors),
    supplemental: basisHash(supplemental),
    comments: basisHash(comments),
    fusion: basisHash(fusion),
    negativePreferences: basisHash(interview.negativePreferences),
    readinessConflicts: basisHash({
      conflicts: interview.readinessConflicts ?? [],
      basis: interview.readinessConflictsBasis ?? 'legacy-untrusted',
    }),
    model: basisHash({ model: interview.model, cacheLineageId: interview.cacheLineageId }),
  }
  const fingerprint = basisHash({ interviewId: interview.id, components })
  const unchanged = previous?.fingerprint === fingerprint
  return {
    version: 1,
    revision: unchanged ? previous.revision : (previous?.revision ?? 0) + 1,
    fingerprint,
    capturedAt: unchanged ? previous.capturedAt : new Date().toISOString(),
    components: Object.fromEntries(
      FOUNDATION_BASIS_COMPONENT_KEYS.map((key) => [key, components[key]]),
    ) as Record<FoundationBasisComponentKey, string>,
  }
}

export interface FoundationEvidenceHit {
  readonly artifactId: string
  readonly sequence: number
  readonly kind: FoundationEvidenceKind
  readonly revision: number
  readonly authority: FoundationEvidenceAuthority
  readonly capturedAt: string
  readonly title?: string
  readonly anchorKey?: FoundationEvidenceArtifact['anchorKey']
  readonly excerpt: string
  /** The returned excerpt was clipped to the evidence-tool budget. */
  readonly truncated?: boolean
  readonly ref: FoundationEvidenceRef
}

/**
 * A grounded comment must point outside the comment/current-decision context
 * already supplied to the model. Historical cards and author/source artifacts
 * remain valid: authors intentionally use shorthand such as “1号” to refer to
 * an unselected proposal, but a comment cannot cite itself to legalize a guess.
 */
export function isExternalFoundationCommentEvidence(
  artifact: FoundationEvidenceArtifact,
  comment: { commentId: string; commentHash: string },
  archive: FoundationEvidenceArchiveV1,
): boolean {
  if (artifact.authority === 'derived') return false
  const currentComment = [...archive.artifacts].reverse().find((candidate) =>
    candidate.kind === 'comment'
    && candidate.title === comment.commentId
    && candidate.contentHash === comment.commentHash)
  const currentDecisionId = currentComment?.parentRefs[0]
  const currentDecision = currentDecisionId
    ? archive.artifacts.find((candidate) => candidate.artifactId === currentDecisionId)
    : undefined
  const currentContextIds = new Set([
    currentComment?.artifactId,
    currentDecision?.artifactId,
    ...(currentDecision?.parentRefs ?? []),
  ].filter((artifactId): artifactId is string => Boolean(artifactId)))
  if (currentContextIds.has(artifact.artifactId)) return false
  return true
}

function evidenceHit(
  artifact: FoundationEvidenceArtifact,
  excerpt: string,
  truncated = false,
): FoundationEvidenceHit {
  return {
    artifactId: artifact.artifactId,
    sequence: artifact.sequence,
    kind: artifact.kind,
    revision: artifact.revision,
    authority: artifact.authority,
    capturedAt: artifact.capturedAt,
    ...(artifact.title ? { title: artifact.title } : {}),
    ...(artifact.anchorKey ? { anchorKey: artifact.anchorKey } : {}),
    excerpt,
    ...(truncated ? { truncated: true } : {}),
    ref: {
      artifactId: artifact.artifactId,
      revision: artifact.revision,
      contentHash: artifact.contentHash,
      excerptHash: foundationExcerptHash(excerpt),
      excerptSnapshot: excerpt,
    },
  }
}

function matchingExcerpt(
  content: string,
  query: string,
): { excerpt: string; truncated: boolean } {
  const normalized = content.toLocaleLowerCase()
  const index = normalized.indexOf(query.toLocaleLowerCase())
  if (index < 0) {
    return {
      excerpt: content.slice(0, FOUNDATION_EVIDENCE_QUERY_EXCERPT_CHARS),
      truncated: content.length > FOUNDATION_EVIDENCE_QUERY_EXCERPT_CHARS,
    }
  }
  const start = Math.max(0, index - 160)
  const excerpt = content.slice(start, start + FOUNDATION_EVIDENCE_QUERY_EXCERPT_CHARS)
  return { excerpt, truncated: start + excerpt.length < content.length }
}

export function queryFoundationEvidence(
  archive: FoundationEvidenceArchiveV1,
  input: {
    query?: string | undefined
    kinds?: FoundationEvidenceKind[] | undefined
    anchorKey?: FoundationEvidenceArtifact['anchorKey'] | undefined
    capturedAfter?: string | undefined
    capturedBefore?: string | undefined
    cursor?: number | undefined
    limit?: number | undefined
  },
): { hits: FoundationEvidenceHit[]; nextCursor?: number } {
  const query = input.query?.trim() ?? ''
  const limit = Math.max(1, Math.min(input.limit ?? FOUNDATION_EVIDENCE_QUERY_MAX_HITS, FOUNDATION_EVIDENCE_QUERY_MAX_HITS))
  const cursor = Math.max(0, input.cursor ?? 0)
  const filtered = archive.artifacts
    .filter((artifact) => !input.kinds?.length || input.kinds.includes(artifact.kind))
    .filter((artifact) => !input.anchorKey || artifact.anchorKey === input.anchorKey)
    .filter((artifact) => !input.capturedAfter || artifact.capturedAt >= input.capturedAfter)
    .filter((artifact) => !input.capturedBefore || artifact.capturedAt <= input.capturedBefore)
    .filter((artifact) => !query || `${artifact.title ?? ''}\n${artifact.content}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    .sort((left, right) => query ? right.sequence - left.sequence : left.sequence - right.sequence)
  const page = filtered.slice(cursor, cursor + limit)
  return {
    hits: page.map((artifact) => {
      const excerpt = matchingExcerpt(artifact.content, query)
      return evidenceHit(artifact, excerpt.excerpt, excerpt.truncated)
    }),
    ...(cursor + page.length < filtered.length ? { nextCursor: cursor + page.length } : {}),
  }
}

export function readFoundationEvidence(
  archive: FoundationEvidenceArchiveV1,
  artifactIds: readonly string[],
): FoundationEvidenceHit[] {
  const requested = new Set(artifactIds.slice(0, FOUNDATION_EVIDENCE_READ_MAX_ARTIFACTS))
  return archive.artifacts
    .filter((artifact) => requested.has(artifact.artifactId))
    .map((artifact) => evidenceHit(
      artifact,
      artifact.content.slice(0, FOUNDATION_EVIDENCE_READ_EXCERPT_CHARS),
      artifact.content.length > FOUNDATION_EVIDENCE_READ_EXCERPT_CHARS,
    ))
}

export function validateFoundationEvidenceRef(
  archive: FoundationEvidenceArchiveV1,
  ref: FoundationEvidenceRef,
  disclosedRefs: ReadonlySet<string>,
  options: { requireExcerptSnapshot?: boolean } = {},
): boolean {
  if (!disclosedRefs.has(`${ref.artifactId}:${ref.excerptHash}`)) return false
  const artifact = archive.artifacts.find((candidate) => candidate.artifactId === ref.artifactId)
  if (!artifact || artifact.revision !== ref.revision || artifact.contentHash !== ref.contentHash) {
    return false
  }
  if (options.requireExcerptSnapshot && !ref.excerptSnapshot) return false
  if (ref.excerptSnapshot !== undefined) {
    if (
      foundationExcerptHash(ref.excerptSnapshot) !== ref.excerptHash
      || !artifact.content.includes(ref.excerptSnapshot)
    ) return false
  }
  return true
}
