import { genId, nowIso } from '@muses/writing-core'
import type {
  FoundationBasisChangeV1,
  FoundationBasisComponentKey,
  FoundationBasisSnapshotV1,
  FoundationBriefArtifactV1,
  FoundationBriefConfirmationV1,
  FoundationBriefLifecycleV1,
  FoundationBriefRefV1,
  FoundationBriefV1,
  FoundationCommentGateV1,
  FoundationInterviewV1,
  FoundationInterviewV3,
  Session,
} from '../../shared/session'
import { FOUNDATION_BASIS_COMPONENT_KEYS } from '../../shared/session'
import {
  foundationBriefBasisSnapshot,
  foundationContentHash,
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

export function foundationBriefArtifact(brief: FoundationBriefV1): FoundationBriefArtifactV1 {
  const contentHash = hash(brief)
  const isV2 = brief.version === 2 && Boolean(brief.briefId && brief.basisFingerprint)
  return {
    version: 1,
    ref: {
      briefId: isV2 ? brief.briefId! : `legacy-${contentHash.slice(0, 20)}`,
      revision: isV2 ? brief.revision ?? 1 : 1,
      contentHash,
    },
    createdAt: brief.createdAt,
    generatedAgainstFingerprint: isV2
      ? brief.basisFingerprint!
      : foundationContentHash(`legacy-unverified:${contentHash}`),
    legacyVerification: isV2 ? 'verified' : 'unverified',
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
      FOUNDATION_BASIS_COMPONENT_KEYS.map((key) => [key, 'legacy-unknown']),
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
    readonly value: string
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
  return identityMatches
    && briefItem.status === status
    && briefItem.value === value
    && hash(briefItem.fusion ?? null) === hash(selected['fusion'] ?? null)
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
    if (
      !resolution
      || resolution.commentId !== item.commentId
      || resolution.commentHash !== item.commentHash
      || !decisionMatches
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

const CHANGE_LABELS: Record<FoundationBasisComponentKey, string> = {
  messages: 'Scratch 对话或附件已变化',
  activeVersions: '当前对话版本已切换',
  anchors: '锚点决定已变化',
  supplemental: '补充追问已变化',
  comments: '作者补充 Comment 已变化',
  fusion: '融合决定已变化',
  negativePreferences: '否定偏好已变化',
  model: '访谈模型或缓存 lineage 已变化',
}

function basisChanges(
  previous: FoundationBasisSnapshotV1,
  current: FoundationBasisSnapshotV1,
): FoundationBasisChangeV1[] {
  if (previous.fingerprint === current.fingerprint) return []
  const changes = FOUNDATION_BASIS_COMPONENT_KEYS.flatMap((component) => {
    const previousHash = previous.components[component]
    const currentHash = current.components[component]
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
  const operation = previousLifecycle?.operation ?? { kind: 'idle' as const }
  const adoptable = freshness === 'fresh'
    && commentGate.kind === 'clear'
    && operation.kind !== 'generating'
    && !hasReadyDistinctCandidate
  const lifecycle: FoundationBriefLifecycleV1 = {
    version: 1,
    liveBasis,
    artifacts,
    ...(candidateRef ? { candidateRef } : {}),
    confirmations,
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
      staleChanges,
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
        adoptable: interview.briefLifecycle.view.commentGate.kind === 'clear',
        staleChanges: [],
        activeConfirmation: confirmation,
        displayBriefRef: input.briefRef,
      },
    },
  }
}
