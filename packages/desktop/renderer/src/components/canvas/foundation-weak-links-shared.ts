import type {
  FoundationAnchorKey,
  FoundationBriefRefV1,
  FoundationInterviewV1,
  FoundationWeakLinkDispositionV1,
} from '../../../../shared/session'

/**
 * Shared weak-link surface for the Foundation Brief panel (compact summary)
 * and the Transcript peer-tab disposition panel. Feature-detected just like
 * the original panel-local helpers: persisted sessions may predate fields.
 */

export type FoundationDecisionRef =
  | { readonly kind: 'anchor'; readonly key: FoundationAnchorKey }
  | { readonly kind: 'supplemental'; readonly id: string }

export interface FoundationDerivedClaim {
  readonly text: string
  readonly decisionRefs: FoundationDecisionRef[]
}

export type FoundationWeakLinkDispositionKind = 'revise' | 'accept_risk' | 'mark_non_blocking'

export interface FoundationWeakLink {
  readonly id: string
  readonly kind: string
  readonly statement: string
  readonly decisionRefs: FoundationDecisionRef[]
  readonly severity: string
  readonly missingInformation?: string
}

/**
 * Kept local until older persisted Briefs have fully migrated. This gives the
 * renderer a strictly feature-detected V3 surface rather than assuming a
 * versioned session has every new field present.
 */
export interface FoundationBriefSynthesisV3 {
  readonly projectDefinition?: FoundationDerivedClaim
  readonly coherenceClaims: FoundationDerivedClaim[]
  readonly serializationLogic: {
    readonly repeatableLoop?: FoundationDerivedClaim
    readonly escalationPath?: FoundationDerivedClaim
    readonly oppositionPressure?: FoundationDerivedClaim
    readonly costPropagation?: FoundationDerivedClaim
  }
  readonly terminalPromise?: FoundationDerivedClaim
  readonly weakLinks: FoundationWeakLink[]
}

export const FOUNDATION_WEAK_LINK_OPTIONS: ReadonlyArray<{
  readonly kind: FoundationWeakLinkDispositionKind
  readonly label: string
  readonly hint: string
  readonly title: string
}> = [{
  kind: 'revise',
  label: '转回改',
  hint: '返回关联决定重新回答',
  title: '保存处置后回到首个关联决定',
}, {
  kind: 'accept_risk',
  label: '接受风险',
  hint: '保留风险并写入 Brief',
  title: '保留这一风险，并写入处置记录',
}, {
  kind: 'mark_non_blocking',
  label: '标记不阻塞',
  hint: '不阻止确认，交给 Architect 自由处理',
  title: '不阻止确认；该缺口交给 Architect 自由处理',
}]

export type FoundationBriefLifecycle = NonNullable<FoundationInterviewV1['briefLifecycle']>
export type FoundationBriefLifecycleView = FoundationBriefLifecycle['view']

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readDecisionRefs(value: unknown): FoundationDecisionRef[] {
  if (!Array.isArray(value)) return []
  const decisionRefs: FoundationDecisionRef[] = []
  for (const candidate of value as unknown[]) {
    if (!isPlainRecord(candidate) || typeof candidate.kind !== 'string') continue
    if (candidate.kind === 'anchor' && typeof candidate.key === 'string') {
      decisionRefs.push({ kind: 'anchor', key: candidate.key as FoundationAnchorKey })
      continue
    }
    if (candidate.kind === 'supplemental' && typeof candidate.id === 'string') {
      decisionRefs.push({ kind: 'supplemental', id: candidate.id })
    }
  }
  return decisionRefs
}

function readDerivedClaim(value: unknown): FoundationDerivedClaim | undefined {
  if (!isPlainRecord(value) || typeof value.text !== 'string') return undefined
  const text = value.text.trim()
  if (!text) return undefined
  return {
    text,
    decisionRefs: readDecisionRefs(value.decisionRefs),
  }
}

function readWeakLink(value: unknown): FoundationWeakLink | undefined {
  if (
    !isPlainRecord(value)
    || typeof value.id !== 'string'
    || typeof value.kind !== 'string'
    || typeof value.statement !== 'string'
    || typeof value.severity !== 'string'
  ) return undefined

  const statement = value.statement.trim()
  if (!statement) return undefined
  return {
    id: value.id,
    kind: value.kind,
    statement,
    decisionRefs: readDecisionRefs(value.decisionRefs),
    severity: value.severity,
    ...(typeof value.missingInformation === 'string' && value.missingInformation.trim()
      ? { missingInformation: value.missingInformation.trim() }
      : {}),
  }
}

export function readFoundationBriefSynthesisV3(brief: unknown): FoundationBriefSynthesisV3 | undefined {
  if (!isPlainRecord(brief) || brief.version !== 3 || !isPlainRecord(brief.synthesis)) return undefined
  const synthesis = brief.synthesis
  const serialization = isPlainRecord(synthesis.serializationLogic)
    ? synthesis.serializationLogic
    : {}
  const projectDefinition = readDerivedClaim(synthesis.projectDefinition)
  const coherenceClaims = Array.isArray(synthesis.coherenceClaims)
    ? synthesis.coherenceClaims.flatMap((claim) => {
        const parsed = readDerivedClaim(claim)
        return parsed ? [parsed] : []
      })
    : []
  const repeatableLoop = readDerivedClaim(serialization.repeatableLoop)
  const escalationPath = readDerivedClaim(serialization.escalationPath)
  const oppositionPressure = readDerivedClaim(serialization.oppositionPressure)
  const costPropagation = readDerivedClaim(serialization.costPropagation)
  const terminalPromise = readDerivedClaim(synthesis.terminalPromise)
  const weakLinks = Array.isArray(synthesis.weakLinks)
    ? synthesis.weakLinks.flatMap((weakLink) => {
        const parsed = readWeakLink(weakLink)
        return parsed ? [parsed] : []
      })
    : []

  if (
    !projectDefinition
    && coherenceClaims.length === 0
    && !repeatableLoop
    && !escalationPath
    && !oppositionPressure
    && !costPropagation
    && !terminalPromise
    && weakLinks.length === 0
  ) return undefined

  return {
    ...(projectDefinition ? { projectDefinition } : {}),
    coherenceClaims,
    serializationLogic: {
      ...(repeatableLoop ? { repeatableLoop } : {}),
      ...(escalationPath ? { escalationPath } : {}),
      ...(oppositionPressure ? { oppositionPressure } : {}),
      ...(costPropagation ? { costPropagation } : {}),
    },
    ...(terminalPromise ? { terminalPromise } : {}),
    weakLinks,
  }
}

export function sameBriefRef(
  left: FoundationBriefRefV1 | undefined,
  right: FoundationBriefRefV1 | undefined,
): boolean {
  return Boolean(
    left
    && right
    && left.briefId === right.briefId
    && left.revision === right.revision
    && left.contentHash === right.contentHash,
  )
}

export function weakLinkKindLabel(kind: string): string | undefined {
  switch (kind) {
    case 'contradiction':
      return '前后矛盾'
    case 'unsupported_bridge':
      return '支撑跳跃'
    case 'serialization_gap':
      return '连载缺口'
    case 'terminal_gap':
      return '终局缺口'
    default:
      return undefined
  }
}

export function weakLinkSeverityLabel(severity: string): string {
  switch (severity.toLowerCase()) {
    case 'blocking':
    case 'blocker':
    case 'critical':
      return '阻断'
    case 'warning':
    case 'high':
      return '需处理'
    case 'low':
    case 'info':
      return '提示'
    default:
      return severity
  }
}

export function weakLinkDispositionLabel(kind: FoundationWeakLinkDispositionKind): string {
  switch (kind) {
    case 'revise': return '已转回改'
    case 'accept_risk': return '已接受风险'
    case 'mark_non_blocking': return '已交给 Architect'
  }
}

/** Weak link ids the lifecycle gate still waits on (empty when clear). */
export function weakLinkPendingIds(view: FoundationBriefLifecycleView | undefined): readonly string[] {
  const gate = view?.weakLinkGate
  return gate?.kind === 'needs_disposition' ? gate.weakLinkIds : []
}

/** Latest disposition recorded against one specific Brief artifact. */
export function weakLinkDispositionFor(
  lifecycle: FoundationBriefLifecycle | undefined,
  briefRef: FoundationBriefRefV1 | undefined,
  weakLinkId: string,
): FoundationWeakLinkDispositionV1 | undefined {
  if (!briefRef) return undefined
  return [...(lifecycle?.weakLinkDispositions ?? [])]
    .reverse()
    .find((entry) => sameBriefRef(entry.briefRef, briefRef) && entry.weakLinkId === weakLinkId)
}

/**
 * Disposition commands only ever target the lifecycle's display Brief. The
 * peer-tab panel renders exactly that artifact, so alignment is structural;
 * what remains to check is lifecycle presence, the gate, and generation.
 */
export function canDisposeWeakLink(
  lifecycle: FoundationBriefLifecycle | undefined,
  weakLinkId: string,
  isGenerating: boolean,
): boolean {
  return Boolean(
    lifecycle
    && lifecycle.view.displayBriefRef
    && weakLinkPendingIds(lifecycle.view).includes(weakLinkId)
    && !isGenerating,
  )
}

export function foundationOperationId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `foundation-operation-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

/**
 * Idempotency expectation attached to every lifecycle-mutating command. The
 * Brief panel wraps this with its displayBriefRef default; the peer-tab panel
 * always passes the display artifact ref explicitly.
 */
export function makeFoundationLifecycleExpectation(
  lifecycle: FoundationBriefLifecycle | undefined,
  expectedBriefRef: FoundationBriefRefV1 | undefined,
) {
  return {
    expectedBasisRevision: lifecycle?.liveBasis.revision ?? 0,
    expectedBasisFingerprint: lifecycle?.liveBasis.fingerprint ?? '',
    expectedBriefRef: expectedBriefRef!,
    expectedConfirmationId: lifecycle?.view.activeConfirmation?.confirmationId ?? null,
    operationId: foundationOperationId(),
  }
}
