import { genId, nowIso } from '@muses/writing-core'
import type {
  FoundationBasisChangeV1,
  FoundationBasisComponentKey,
  FoundationBasisSnapshotV1,
  FoundationBriefArtifactV1,
  FoundationBrief,
  FoundationBriefConfirmationV1,
  FoundationCommentResolution,
  FoundationEvidenceArchiveV1,
  FoundationBriefLifecycleV1,
  FoundationBriefRefV1,
  FoundationCommentGateV1,
  FoundationInterviewV1,
  FoundationInterviewV3,
  FoundationWeakLinkDispositionV1,
  Session,
} from '../../shared/session'
import {
  FOUNDATION_BASIS_COMPONENT_KEYS,
  FOUNDATION_BASIS_HASH_UNKNOWN,
} from '../../shared/session'
import {
  foundationBriefBasisSnapshot,
  foundationContentHash,
  isExternalFoundationCommentEvidence,
} from './foundation-evidence'
import { foundationCommentWorkItems } from './foundation-interview'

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

function hash(value: unknown): string {
  return foundationContentHash(stableJson(value))
}

export function foundationBasisSnapshot(
  interview: FoundationInterviewV1,
  session: Pick<Session, 'messages' | 'activeVersionByGroup'>,
  previous?: FoundationBasisSnapshotV1,
): FoundationBasisSnapshotV1 {
  return foundationBriefBasisSnapshot(
    interview,
    session.messages,
    session.activeVersionByGroup ?? {},
    previous,
  )
}

export function foundationBriefArtifact(brief: FoundationBrief): FoundationBriefArtifactV1 {
  const contentHash = hash(brief)
  const isRevision = (brief.version === 2 || brief.version === 3)
    && Boolean(brief.briefId && brief.basisFingerprint)
  return {
    version: 1,
    ref: {
      briefId: isRevision ? brief.briefId! : `legacy-${contentHash.slice(0, 20)}`,
      revision: isRevision ? brief.revision ?? 1 : 1,
      contentHash,
    },
    createdAt: brief.createdAt,
    generatedAgainstFingerprint: isRevision
      ? brief.basisFingerprint!
      : foundationContentHash(`legacy-unverified:${contentHash}`),
    legacyVerification: isRevision ? 'verified' : 'unverified',
    brief,
  }
}

function sameRef(left: FoundationBriefRefV1 | undefined, right: FoundationBriefRefV1 | undefined): boolean {
  return Boolean(left && right
    && left.briefId === right.briefId
    && left.revision === right.revision
    && left.contentHash === right.contentHash)
}

function upsertArtifact(
  artifacts: readonly FoundationBriefArtifactV1[],
  artifact: FoundationBriefArtifactV1,
): FoundationBriefArtifactV1[] {
  return artifacts.some((candidate) => sameRef(candidate.ref, artifact.ref))
    ? artifacts.map((candidate) => sameRef(candidate.ref, artifact.ref) ? artifact : candidate)
    : [...artifacts, artifact]
}

function legacyBasis(fingerprint: string, live: FoundationBasisSnapshotV1): FoundationBasisSnapshotV1 {
  if (fingerprint === live.fingerprint) return live
  return {
    version: 1,
    revision: 1,
    fingerprint,
    capturedAt: live.capturedAt,
    components: Object.fromEntries(
      FOUNDATION_BASIS_COMPONENT_KEYS.map((key) => [key, FOUNDATION_BASIS_HASH_UNKNOWN]),
    ) as Record<FoundationBasisComponentKey, string>,
  }
}

function artifactForRef(
  artifacts: readonly FoundationBriefArtifactV1[],
  ref: FoundationBriefRefV1 | undefined,
): FoundationBriefArtifactV1 | undefined {
  return artifacts.find((artifact) => sameRef(artifact.ref, ref))
}

function legacyResolutionMatchesSelectedDecision(
  selectedDecision: unknown,
  briefItem: {
    readonly label?: string
    readonly question?: string
    readonly status: string
    readonly value?: string
    readonly option?: unknown
    readonly customText?: unknown
    readonly fusion?: unknown
  },
): boolean {
  if (!selectedDecision || typeof selectedDecision !== 'object' || Array.isArray(selectedDecision)) {
    return false
  }
  const selected = selectedDecision as Record<string, unknown>
  const option = selected['option'] && typeof selected['option'] === 'object'
    && !Array.isArray(selected['option'])
    ? selected['option'] as Record<string, unknown>
    : undefined
  const status = typeof selected['status'] === 'string' ? selected['status'] : ''
  const value = status === 'answered'
    && typeof option?.['label'] === 'string'
    && typeof option['description'] === 'string'
    ? [
        option['label'],
        `方案正文：${option['description']}`,
        ...(typeof option['consequence'] === 'string' && option['consequence'].length > 0
          ? [`长期影响/代价：${option['consequence']}`]
          : []),
      ].join('\n')
    : typeof selected['customText'] === 'string'
      ? selected['customText']
      : status === 'na'
        ? '不适用'
        : status === 'skipped' ? '暂时跳过' : ''
  const identityMatches = briefItem.label !== undefined
    ? selected['label'] === briefItem.label
    : selected['question'] === briefItem.question
  const briefValue = typeof briefItem.value === 'string'
    ? briefItem.value
    : (() => {
      const briefOption = briefItem.option && typeof briefItem.option === 'object'
        && !Array.isArray(briefItem.option)
        ? briefItem.option as Record<string, unknown>
        : undefined
      if (
        briefItem.status === 'answered'
        && typeof briefOption?.['label'] === 'string'
        && typeof briefOption['description'] === 'string'
      ) {
        return [
          briefOption['label'],
          `方案正文：${briefOption['description']}`,
          ...(typeof briefOption['consequence'] === 'string' && briefOption['consequence'].length > 0
            ? [`长期影响/代价：${briefOption['consequence']}`]
            : []),
        ].join('\n')
      }
      if (typeof briefItem.customText === 'string') return briefItem.customText
      return briefItem.status === 'na' ? '不适用' : ''
    })()
  return identityMatches
    && briefItem.status === status
    && briefValue === value
    && hash(briefItem.fusion ?? null) === hash(selected['fusion'] ?? null)
}

/**
 * V3's grounded branch is valid only when it points outside the current
 * comment and selected-decision context. Reconciliation also checks the
 * referenced immutable snapshot so a hand-crafted in-memory session cannot
 * turn a self-reference into an adoptable Brief between persistence checks.
 */
function hasExternalV3CommentEvidence(
  resolution: FoundationCommentResolution,
  comment: { readonly commentId: string; readonly commentHash: string },
  archive: FoundationEvidenceArchiveV1 | undefined,
): boolean {
  if (resolution.status !== 'grounded') return true
  if (!archive) return false
  return resolution.evidenceRefs.some((ref) => {
    const artifact = archive.artifacts.find((candidate) => candidate.artifactId === ref.artifactId)
    return artifact !== undefined
      && artifact.revision === ref.revision
      && artifact.contentHash === ref.contentHash
      && typeof ref.excerptSnapshot === 'string'
      && foundationContentHash(ref.excerptSnapshot) === ref.excerptHash
      && artifact.content.includes(ref.excerptSnapshot)
      && isExternalFoundationCommentEvidence(artifact, comment, archive)
  })
}

function currentCommentGate(
  interview: FoundationInterviewV1,
  artifact: FoundationBriefArtifactV1 | undefined,
): FoundationCommentGateV1 {
  const workItems = foundationCommentWorkItems(interview)
  if (workItems.length === 0) return { kind: 'clear', commentIds: [] }
  if (!artifact) return { kind: 'needs_resolution', commentIds: workItems.map((item) => item.commentId) }
  const missing: string[] = []
  const unresolved: string[] = []
  for (const item of workItems) {
    const owner = item.owner
    let briefItem
    if (owner.kind === 'anchor') {
      briefItem = artifact.brief.anchors.find((candidate) => candidate.key === owner.key)
    } else {
      briefItem = artifact.brief.supplementalQuestions?.find((candidate) => candidate.id === owner.id)
    }
    const resolution = briefItem?.commentResolution
    const decisionHash = hash(item.selectedDecision)
    const decisionMatches = resolution?.decisionHash
      ? resolution.decisionHash === decisionHash
      : Boolean(briefItem && legacyResolutionMatchesSelectedDecision(item.selectedDecision, briefItem))
    const v3EvidenceMatches = artifact.brief.version !== 3
      || (resolution !== undefined
        && hasExternalV3CommentEvidence(resolution, item, interview.evidenceArchive))
    if (
      !resolution
      || resolution.commentId !== item.commentId
      || resolution.commentHash !== item.commentHash
      || !decisionMatches
      || !v3EvidenceMatches
    ) {
      missing.push(item.commentId)
      continue
    }
    if (resolution.status === 'unresolved') unresolved.push(item.commentId)
  }
  if (missing.length > 0) return { kind: 'needs_resolution', commentIds: missing }
  if (unresolved.length > 0) return { kind: 'unresolved', commentIds: unresolved }
  return { kind: 'clear', commentIds: workItems.map((item) => item.commentId) }
}

function sameWeakLinkDisposition(
  disposition: FoundationWeakLinkDispositionV1,
  ref: FoundationBriefRefV1,
  weakLinkId: string,
): boolean {
  return sameRef(disposition.briefRef, ref) && disposition.weakLinkId === weakLinkId
}

function currentWeakLinkGate(
  artifact: FoundationBriefArtifactV1 | undefined,
  dispositions: readonly FoundationWeakLinkDispositionV1[],
): FoundationBriefLifecycleV1['view']['weakLinkGate'] {
  if (!artifact || artifact.brief.version !== 3) {
    return { kind: 'clear', weakLinkIds: [] }
  }
  const pending = artifact.brief.synthesis.weakLinks
    .filter((weakLink) => !dispositions.some((disposition) =>
      sameWeakLinkDisposition(disposition, artifact.ref, weakLink.id)
      // “回改”本身不是绕过门禁；只有产生新 Brief 或明确接受风险/非阻断
      // 才能让当前候选离开 review gate。
      && disposition.disposition !== 'revise'))
    .map((weakLink) => weakLink.id)
  return pending.length > 0
    ? { kind: 'needs_disposition', weakLinkIds: pending }
    : { kind: 'clear', weakLinkIds: [] }
}

function hasUnresolvedV3Decisions(artifact: FoundationBriefArtifactV1 | undefined): boolean {
  return artifact?.brief.version === 3 && artifact.brief.unresolved.length > 0
}

const CHANGE_LABELS: Record<FoundationBasisComponentKey, string> = {
  messages: 'Scratch 对话或附件已变化',
  activeVersions: '当前对话版本已切换',
  anchors: '锚点决定已变化',
  supplemental: '补充追问已变化',
  comments: '作者补充 Comment 已变化',
  fusion: '融合决定已变化',
  negativePreferences: '否定偏好已变化',
  readinessConflicts: '立项冲突已变化',
  model: '访谈模型或缓存 lineage 已变化',
}

function basisChanges(
  previous: FoundationBasisSnapshotV1,
  current: FoundationBasisSnapshotV1,
): FoundationBasisChangeV1[] {
  if (previous.fingerprint === current.fingerprint) return []
  const changes = FOUNDATION_BASIS_COMPONENT_KEYS.flatMap((component) => {
    const previousHash = previous.components[component] ?? FOUNDATION_BASIS_HASH_UNKNOWN
    const currentHash = current.components[component] ?? FOUNDATION_BASIS_HASH_UNKNOWN
    if (previousHash === currentHash) return []
    return [{
      id: `${component}:${currentHash.slice(0, 16)}`,
      component,
      label: CHANGE_LABELS[component],
      previousHash,
      currentHash,
    } satisfies FoundationBasisChangeV1]
  })
  return changes.length > 0 ? changes : [{
    id: `legacy:${current.fingerprint.slice(0, 16)}`,
    component: 'legacy',
    label: 'Foundation Brief 的历史依据与当前材料不同',
    currentHash: current.fingerprint,
  }]
}

export function reconcileFoundationBriefLifecycle(session: Session): FoundationInterviewV3 | undefined {
  const interview = session.foundationInterview
  if (!interview) return undefined
  const previousLifecycle = interview.briefLifecycle
  const liveBasis = foundationBasisSnapshot(interview, session, previousLifecycle?.liveBasis)
  let artifacts = [...(previousLifecycle?.artifacts ?? [])]
  for (const brief of [
    ...(interview.briefHistory ?? []),
    interview.confirmedBrief,
    interview.briefDraft,
  ]) {
    if (!brief) continue
    artifacts = upsertArtifact(artifacts, foundationBriefArtifact(brief))
  }
  const candidateRef = interview.briefDraft
    ? foundationBriefArtifact(interview.briefDraft).ref
    : previousLifecycle?.candidateRef
  let confirmations = [...(previousLifecycle?.confirmations ?? [])]
  let activeConfirmationId = previousLifecycle?.activeConfirmationId
  if (confirmations.length === 0 && interview.confirmedBrief) {
    const artifact = foundationBriefArtifact(interview.confirmedBrief)
    const confirmedAgainst = legacyBasis(artifact.generatedAgainstFingerprint, liveBasis)
    const confirmation: FoundationBriefConfirmationV1 = {
      version: 1,
      confirmationId: `legacy-confirmation-${artifact.ref.contentHash.slice(0, 20)}`,
      briefRef: artifact.ref,
      confirmedAgainst,
      confirmedAt: interview.updatedAt,
      mode: 'legacy_import',
      acknowledgedChangeIds: [],
    }
    confirmations = [confirmation]
    activeConfirmationId = confirmation.confirmationId
  }
  const activeConfirmation = confirmations.find((candidate) =>
    candidate.confirmationId === activeConfirmationId)
  const activeArtifact = artifactForRef(artifacts, activeConfirmation?.briefRef)
  const candidateArtifact = artifactForRef(artifacts, candidateRef)
  const candidateState = candidateArtifact
    ? candidateArtifact.generatedAgainstFingerprint === liveBasis.fingerprint
      ? 'ready' as const
      : 'stale' as const
    : 'none' as const
  const hasDistinctCandidate = Boolean(
    candidateArtifact && (!activeArtifact || !sameRef(candidateArtifact.ref, activeArtifact.ref)),
  )
  const hasReadyDistinctCandidate = hasDistinctCandidate && candidateState === 'ready'
  const displayArtifact = hasReadyDistinctCandidate
    ? candidateArtifact
    : activeArtifact ?? candidateArtifact
  const legacyNeedsReview = activeArtifact?.legacyVerification === 'unverified'
    && activeConfirmation?.mode !== 'carry_forward'
  const freshness = activeConfirmation
    ? !legacyNeedsReview && activeConfirmation.confirmedAgainst.fingerprint === liveBasis.fingerprint
      ? 'fresh' as const
      : 'stale' as const
    : candidateArtifact
      ? 'unconfirmed' as const
      : 'none' as const
  const staleChanges = activeConfirmation && freshness === 'stale'
    ? basisChanges(activeConfirmation.confirmedAgainst, liveBasis)
    : []
  const commentGate = currentCommentGate(interview, displayArtifact)
  const weakLinkDispositions = [...(previousLifecycle?.weakLinkDispositions ?? [])]
  const weakLinkGate = currentWeakLinkGate(displayArtifact, weakLinkDispositions)
  const operation = previousLifecycle?.operation ?? { kind: 'idle' as const }
  const adoptable = freshness === 'fresh'
    && commentGate.kind === 'clear'
    && weakLinkGate.kind === 'clear'
    // A force-generated V3 Brief can still be useful as a preview, but it
    // cannot become canonical until all required decisions are resolved.
    && !hasUnresolvedV3Decisions(displayArtifact)
    && operation.kind !== 'generating'
    && !hasReadyDistinctCandidate
  const lifecycle: FoundationBriefLifecycleV1 = {
    version: 1,
    liveBasis,
    artifacts,
    ...(candidateRef ? { candidateRef } : {}),
    confirmations,
    weakLinkDispositions,
    ...(activeConfirmationId ? { activeConfirmationId } : {}),
    ...(previousLifecycle?.lastConfirmationOperation
      ? { lastConfirmationOperation: previousLifecycle.lastConfirmationOperation }
      : {}),
    operation,
    view: {
      phase: hasReadyDistinctCandidate || (!activeConfirmation && candidateArtifact)
        ? 'candidate'
        : activeConfirmation ? 'confirmed' : 'none',
      freshness,
      candidateState,
      adoptable,
      commentGate,
      weakLinkGate,
      staleChanges,
      ...(activeArtifact ? { confirmedBriefRef: activeArtifact.ref } : {}),
      ...(candidateArtifact ? { candidateBriefRef: candidateArtifact.ref } : {}),
      ...(displayArtifact ? { displayBriefRef: displayArtifact.ref } : {}),
      ...(activeConfirmation ? { activeConfirmation } : {}),
    },
  }
  return {
    ...interview,
    version: 3,
    evidenceArchive: interview.evidenceArchive ?? {
      version: 1,
      completeness: 'legacy_partial',
      artifacts: [],
      nextSequence: 1,
    },
    briefHistory: interview.briefHistory ?? [],
    briefLifecycle: lifecycle,
  }
}

export function withFoundationBriefLifecycle(session: Session): Session {
  const foundationInterview = reconcileFoundationBriefLifecycle(session)
  return foundationInterview ? { ...session, foundationInterview } : session
}

export function addFoundationBriefConfirmation(
  interview: FoundationInterviewV3,
  input: {
    briefRef: FoundationBriefRefV1
    mode: FoundationBriefConfirmationV1['mode']
    acknowledgedChangeIds?: string[]
    operationId: string
    previousConfirmationId: string | null
  },
): FoundationInterviewV3 {
  const confirmedArtifact = artifactForRef(interview.briefLifecycle.artifacts, input.briefRef)
  const commentGate = currentCommentGate(interview, confirmedArtifact)
  const weakLinkGate = currentWeakLinkGate(
    confirmedArtifact,
    interview.briefLifecycle.weakLinkDispositions,
  )
  const confirmation: FoundationBriefConfirmationV1 = {
    version: 1,
    confirmationId: genId('foundation-confirmation'),
    briefRef: input.briefRef,
    confirmedAgainst: interview.briefLifecycle.liveBasis,
    confirmedAt: nowIso(),
    mode: input.mode,
    acknowledgedChangeIds: input.acknowledgedChangeIds ?? [],
  }
  return {
    ...interview,
    briefLifecycle: {
      ...interview.briefLifecycle,
      confirmations: [...interview.briefLifecycle.confirmations, confirmation],
      activeConfirmationId: confirmation.confirmationId,
      lastConfirmationOperation: {
        operationId: input.operationId,
        confirmationId: confirmation.confirmationId,
        briefRef: input.briefRef,
        basisRevision: interview.briefLifecycle.liveBasis.revision,
        basisFingerprint: interview.briefLifecycle.liveBasis.fingerprint,
        previousConfirmationId: input.previousConfirmationId,
      },
      operation: { kind: 'idle' },
      view: {
        ...interview.briefLifecycle.view,
        phase: 'confirmed',
        freshness: 'fresh',
        adoptable: commentGate.kind === 'clear'
          && weakLinkGate.kind === 'clear'
          && !hasUnresolvedV3Decisions(confirmedArtifact),
        commentGate,
        weakLinkGate,
        staleChanges: [],
        activeConfirmation: confirmation,
        displayBriefRef: input.briefRef,
      },
    },
  }
}

/**
 * Weak-link review is intentionally stored beside the immutable Brief artifact,
 * rather than rewriting model-derived synthesis. Revisions remain audit-visible
 * but only an explicit risk/non-blocking disposition clears the gate.
 */
export function addFoundationWeakLinkDisposition(
  interview: FoundationInterviewV3,
  input: {
    briefRef: FoundationBriefRefV1
    weakLinkId: string
    disposition: FoundationWeakLinkDispositionV1['disposition']
    note?: string
  },
): FoundationInterviewV3 {
  const entry: FoundationWeakLinkDispositionV1 = {
    version: 1,
    briefRef: input.briefRef,
    weakLinkId: input.weakLinkId,
    disposition: input.disposition,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    disposedAt: nowIso(),
  }
  return {
    ...interview,
    briefLifecycle: {
      ...interview.briefLifecycle,
      weakLinkDispositions: [
        ...interview.briefLifecycle.weakLinkDispositions,
        entry,
      ],
    },
  }
}
