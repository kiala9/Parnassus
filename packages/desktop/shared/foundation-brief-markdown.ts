import type {
  FoundationBrief,
  FoundationBriefAnchor,
  FoundationBriefAnchorV3,
  FoundationBriefSupplemental,
  FoundationBriefSupplementalV3,
  FoundationBriefV1,
  FoundationBriefV3,
  FoundationCommentResolution,
  FoundationDecisionRef,
  FoundationFusionProvenance,
  FoundationWeakLinkDispositionV1,
} from './session'
import {
  FOUNDATION_FUSION_STRATEGIES,
  isFoundationBriefV3,
} from './session'
import type {
  FoundationContractCard,
  FoundationContractDecisionRef,
  FoundationContractDerivedClaim,
  FoundationContractFusionProvenance,
  FoundationContractV1,
} from '@muses/writing-agents'

function fusionLines(fusion: FoundationFusionProvenance | undefined): string[] {
  return fusion
    ? [
        `融合来源：${fusion.sourceOptions.map((source, index) => {
          const order = String.fromCharCode(65 + index)
          const detail = [
            source.description,
            source.consequence ? `代价：${source.consequence}` : '',
          ].filter(Boolean).join('；')
          return `${order}「${source.label}」${detail ? `（${detail}）` : ''}`
        }).join(' → ')}`,
        `融合关系：${FOUNDATION_FUSION_STRATEGIES[fusion.strategy].label}`,
        ...(fusion.instruction ? [`融合说明：${fusion.instruction}`] : []),
      ]
    : []
}

function supplementLines(resolution: FoundationCommentResolution | undefined): string[] {
  if (!resolution || resolution.status === 'unresolved') return []
  const supplement = resolution.canonicalSupplement?.trim()
  if (!supplement) return []
  return [
    `作者补充决定：${supplement}`,
    `补充决定状态：${resolution.status === 'grounded' ? '已检索落证' : '本地理解'}`,
  ]
}

function anchorMarkdown(anchor: FoundationBriefAnchor, includeLegacyReason: boolean): string {
  return [
    `### ${anchor.label}`,
    '选中决定：',
    anchor.value,
    ...fusionLines(anchor.fusion),
    ...(anchor.commentResolution
      ? supplementLines(anchor.commentResolution)
      : includeLegacyReason && anchor.reason ? [`选择理由：${anchor.reason}`] : []),
  ].join('\n')
}

function supplementalMarkdown(
  question: FoundationBriefSupplemental,
  index: number,
  includeLegacyReason: boolean,
): string {
  return [
    `### 补充追问 ${String(index + 9).padStart(2, '0')}`,
    `问题：${question.question}`,
    '选中决定：',
    question.value,
    ...fusionLines(question.fusion),
    ...(question.commentResolution
      ? supplementLines(question.commentResolution)
      : includeLegacyReason && question.reason ? [`选择理由：${question.reason}`] : []),
  ].join('\n')
}

function optionLines(option: FoundationBriefAnchorV3['option']): string[] {
  if (!option) return []
  return [
    `方案：${option.label}`,
    `方案正文：${option.description}`,
    ...(option.consequence ? [`Tradeoff：${option.consequence}`] : []),
  ]
}

function v3AnchorMarkdown(anchor: FoundationBriefAnchorV3): string {
  return [
    `### ${anchor.label}`,
    ...(anchor.status === 'na'
      ? ['选中决定：不适用']
      : [
          '选中决定：',
          ...(anchor.status === 'custom'
            ? [anchor.customText ?? '（缺少自定义原文）']
            : optionLines(anchor.option)),
        ]),
    ...fusionLines(anchor.fusion),
    ...supplementLines(anchor.commentResolution),
  ].join('\n')
}

function v3SupplementalMarkdown(
  question: FoundationBriefSupplementalV3,
  index: number,
): string {
  return [
    `### 补充追问 ${String(index + 9).padStart(2, '0')}`,
    `问题：${question.question}`,
    ...(question.status === 'skipped'
      ? ['选中决定：暂时跳过']
      : [
          '选中决定：',
          ...(question.status === 'custom'
            ? [question.customText ?? '（缺少自定义原文）']
            : optionLines(question.option)),
        ]),
    ...fusionLines(question.fusion),
    ...supplementLines(question.commentResolution),
  ].join('\n')
}

function claimMarkdown(claim: FoundationBriefV3['synthesis']['projectDefinition']): string {
  return `${claim.text}\n依据：${claim.decisionRefs.map((ref) => ref.kind === 'anchor'
    ? `锚点:${ref.key}`
    : `补充:${ref.id}`).join('、')}`
}

/**
 * Human-readable V3 handoff. The structured contract below remains the
 * authoritative input for Architect; Markdown exists for book metadata and
 * backwards-compatible surfaces that still expose a textual brief.
 */
export function renderFoundationBriefV3Markdown(brief: FoundationBriefV3): string {
  const anchors = brief.anchors.map(v3AnchorMarkdown).join('\n\n')
  const supplemental = (brief.supplementalQuestions ?? [])
    .map(v3SupplementalMarkdown)
    .join('\n\n')
  const synthesis = brief.synthesis
  const coherence = synthesis.coherenceClaims.length > 0
    ? synthesis.coherenceClaims.map(claimMarkdown).join('\n\n')
    : '无额外连贯性判断。'
  const weakLinks = synthesis.weakLinks.length > 0
    ? synthesis.weakLinks.map((weakLink) => [
        `- [${weakLink.severity}] ${weakLink.statement}`,
        `  关联：${weakLink.decisionRefs.map((ref) => ref.kind === 'anchor'
          ? `锚点:${ref.key}`
          : `补充:${ref.id}`).join('、')}`,
        ...(weakLink.missingInformation ? [`  缺口：${weakLink.missingInformation}`] : []),
      ].join('\n')).join('\n')
    : '无。'
  return [
    '# Foundation Brief',
    `## 项目定义\n${claimMarkdown(synthesis.projectDefinition)}`,
    `## 连贯性判断\n${coherence}`,
    `## 连载机制\n### 可重复循环\n${claimMarkdown(synthesis.serializationLogic.repeatableLoop)}\n\n### 升级路径\n${claimMarkdown(synthesis.serializationLogic.escalationPath)}${synthesis.serializationLogic.oppositionPressure ? `\n\n### 对手压力\n${claimMarkdown(synthesis.serializationLogic.oppositionPressure)}` : ''}${synthesis.serializationLogic.costPropagation ? `\n\n### 代价传导\n${claimMarkdown(synthesis.serializationLogic.costPropagation)}` : ''}`,
    `## 终局承诺\n${claimMarkdown(synthesis.terminalPromise)}`,
    `## 待处置薄弱环节\n${weakLinks}`,
    `## 锚点决定\n${anchors}`,
    ...(supplemental ? [`## 补充追问\n${supplemental}`] : []),
    `## 否定偏好\n${brief.negativePreferences.length > 0 ? brief.negativePreferences.join('、') : '无'}`,
    `## 未决项\n${brief.unresolved.length > 0 ? brief.unresolved.join('、') : '无'}`,
  ].join('\n\n')
}

/**
 * Card IDs and slot IDs originate in model-generated question cards. The
 * persisted contract still needs a card identity for legacy parsing, so write
 * a deterministic host alias and deliberately omit slotId.
 */
function contractOption(
  option: FoundationBriefAnchorV3['option'],
  hostCardAlias: string,
): FoundationContractCard | undefined {
  return option
    ? {
        id: hostCardAlias,
        label: option.label,
        description: option.description,
        ...(option.consequence ? { consequence: option.consequence } : {}),
      }
    : undefined
}

/**
 * Evidence snapshots remain in the interview archive for audit/staleness, but
 * Architect receives only immutable identifiers and hashes that prove which
 * evidence was checked. Never spread an evidence ref across this boundary.
 */
function contractEvidenceRef(
  evidence: FoundationCommentResolution['evidenceRefs'][number],
): {
  artifactId: string
  revision: number
  contentHash: string
  excerptHash: string
} {
  return {
    artifactId: evidence.artifactId,
    revision: evidence.revision,
    contentHash: evidence.contentHash,
    excerptHash: evidence.excerptHash,
  }
}

function contractFusion(
  fusion: FoundationFusionProvenance | undefined,
  hostCardAliasPrefix: string,
): FoundationContractFusionProvenance | undefined {
  if (!fusion) return undefined
  return {
    generation: fusion.generation,
    sourceOptions: fusion.sourceOptions.map((option, index) => contractOption(
      option,
      hostCardAliasPrefix + '-source-' + String(index + 1).padStart(2, '0'),
    )!),
    strategy: fusion.strategy,
    ...(fusion.instruction ? { instruction: fusion.instruction } : {}),
  }
}

function hostSupplementalAliases(
  questions: readonly FoundationBriefSupplementalV3[],
): ReadonlyMap<string, string> {
  return new Map(questions.map((question, index) => [
    question.id,
    'supplemental-' + String(index + 1).padStart(2, '0'),
  ]))
}

function contractDecisionRef(
  ref: FoundationDecisionRef,
  supplementalAliases: ReadonlyMap<string, string>,
): FoundationContractDecisionRef {
  if (ref.kind === 'anchor') return { kind: 'anchor', key: ref.key }
  const alias = supplementalAliases.get(ref.id)
  if (!alias) {
    throw new Error('Foundation Contract cannot route an unknown supplemental decision')
  }
  return { kind: 'supplemental', id: alias }
}

function contractClaim(
  claim: FoundationBriefV3['synthesis']['projectDefinition'],
  supplementalAliases: ReadonlyMap<string, string>,
): FoundationContractDerivedClaim {
  return {
    text: claim.text,
    decisionRefs: claim.decisionRefs.map((ref) =>
      contractDecisionRef(ref, supplementalAliases)),
  }
}

function contractCardAlias(
  ref: FoundationContractDecisionRef,
  suffix: string,
): string {
  return ref.kind === 'anchor'
    ? 'anchor-' + ref.key + '-' + suffix
    : ref.id + '-' + suffix
}

function contractUnresolved(
  values: readonly string[],
  supplementalAliases: ReadonlyMap<string, string>,
  supplementalIds: ReadonlySet<string>,
): string[] {
  const anonymousSupplementalAliases = new Map<string, string>()
  const anonymousSupplementalAlias = (rawId: string): string => {
    const existing = anonymousSupplementalAliases.get(rawId)
    if (existing) return existing
    const alias = 'supplemental-unresolved-'
      + String(anonymousSupplementalAliases.size + 1).padStart(2, '0')
    anonymousSupplementalAliases.set(rawId, alias)
    return alias
  }
  return values.map((value) => {
    const isSupplementalComment = value.startsWith('supplemental:')
    const rawId = isSupplementalComment
      ? value.slice('supplemental:'.length)
      : value
    const alias = supplementalAliases.get(rawId)
    if (alias) return isSupplementalComment ? 'supplemental:' + alias : alias
    // A skipped supplemental question is intentionally absent from Canon, but
    // its unresolved comment identifier still has to stay non-source-bearing.
    if (isSupplementalComment || supplementalIds.has(rawId)) {
      return anonymousSupplementalAlias(rawId)
    }
    return value
  })
}

function isCanonicalSupplementalDecision(
  question: FoundationBriefSupplementalV3,
): question is FoundationBriefSupplementalV3 & {
  readonly status: 'answered' | 'custom'
} {
  return question.status === 'answered' || question.status === 'custom'
}

/**
 * Main-owned V3 Architect handoff. It intentionally derives Canon only from
 * selected cards and comment resolutions that passed the evidence gate.
 */
export function createFoundationContract(
  brief: FoundationBrief,
  weakLinkDispositions: readonly FoundationWeakLinkDispositionV1[],
  provenanceContentHash: string,
): FoundationContractV1 | undefined {
  if (!isFoundationBriefV3(brief)) return undefined
  if (!/^[a-f0-9]{64}$/.test(provenanceContentHash)) {
    throw new Error('Foundation Contract requires the exact V3 Brief artifact contentHash')
  }
  // Skipped supplemental questions remain visible in the Brief review/UI, but
  // their model-authored wording is not an author-confirmed decision and may
  // never cross into the Architect contract.
  const canonicalAnchors = brief.anchors
  const canonicalSupplementalQuestions = (brief.supplementalQuestions ?? [])
    .filter(isCanonicalSupplementalDecision)
  const supplementalAliases = hostSupplementalAliases(canonicalSupplementalQuestions)
  const supplementalIds = new Set((brief.supplementalQuestions ?? []).map((question) => question.id))
  const canonicalDecisions: FoundationContractV1['canonicalDecisions'] = [
    ...canonicalAnchors.map((anchor) => {
      const isAnswered = anchor.status === 'answered'
      const isCustom = anchor.status === 'custom'
      const ref = contractDecisionRef({ kind: 'anchor', key: anchor.key }, supplementalAliases)
      const option = isAnswered
        ? contractOption(anchor.option, contractCardAlias(ref, 'selected'))
        : undefined
      const fusion = isAnswered
        ? contractFusion(anchor.fusion, contractCardAlias(ref, 'fusion'))
        : undefined
      return {
        ref,
        label: anchor.label,
        status: anchor.status,
        ...(option ? { option } : {}),
        ...(isCustom && anchor.customText ? { customText: anchor.customText } : {}),
        ...(fusion ? { fusion } : {}),
      }
    }),
    ...canonicalSupplementalQuestions.map((question, index) => {
      const isAnswered = question.status === 'answered'
      const ref = contractDecisionRef(
        { kind: 'supplemental', id: question.id },
        supplementalAliases,
      )
      const option = isAnswered
        ? contractOption(question.option, contractCardAlias(ref, 'selected'))
        : undefined
      const fusion = isAnswered
        ? contractFusion(question.fusion, contractCardAlias(ref, 'fusion'))
        : undefined
      return {
        ref,
        // The question was model-authored workflow text. Architect only needs
        // the selected supplemental decision and stable reference, not the
        // potentially source-bearing question wording.
        label: `补充决定 ${String(index + 1).padStart(2, '0')}`,
        status: question.status,
        ...(option ? { option } : {}),
        ...(question.status === 'custom' && question.customText
          ? { customText: question.customText }
          : {}),
        ...(fusion ? { fusion } : {}),
      }
    }),
  ]
  const resolutionEntries = [
    // N/A is a canonical state, but any retained comment belongs to a prior
    // answer and cannot become a standalone supplement.
    ...canonicalAnchors
      .filter((anchor) => anchor.status !== 'na')
      .map((anchor) => ({
      ref: contractDecisionRef({ kind: 'anchor', key: anchor.key }, supplementalAliases),
      resolution: anchor.commentResolution,
    })),
    ...canonicalSupplementalQuestions.map((question) => ({
      ref: contractDecisionRef(
        { kind: 'supplemental', id: question.id },
        supplementalAliases,
      ),
      resolution: question.commentResolution,
    })),
  ]
  const groundedSupplements: FoundationContractV1['groundedSupplements'] = resolutionEntries.flatMap(({ ref, resolution }) => {
    if (
      !resolution
      || resolution.status === 'unresolved'
      || !resolution.canonicalSupplement?.trim()
    ) return []
    return [{
      decisionRef: ref,
      text: resolution.canonicalSupplement.trim(),
      status: resolution.status,
      evidenceRefs: resolution.evidenceRefs.map(contractEvidenceRef),
    }]
  })
  const acceptedRisks = brief.synthesis.weakLinks.flatMap((weakLink) => {
    const disposition = weakLinkDispositions.find((entry) =>
      entry.briefRef.briefId === brief.briefId
      && entry.briefRef.revision === brief.revision
      && entry.briefRef.contentHash === provenanceContentHash
      && entry.weakLinkId === weakLink.id
      && entry.disposition === 'accept_risk')
    if (!disposition) return []
    return [{
      id: weakLink.id,
      kind: weakLink.kind,
      statement: weakLink.statement,
      decisionRefs: weakLink.decisionRefs.map((ref) =>
        contractDecisionRef(ref, supplementalAliases)),
      severity: weakLink.severity,
      ...(weakLink.missingInformation ? { missingInformation: weakLink.missingInformation } : {}),
      disposition: {
        kind: 'accept_risk' as const,
        ...(disposition.note ? { note: disposition.note } : {}),
        disposedAt: disposition.disposedAt,
      },
    }]
  })
  // `mark_non_blocking` is a delegation, not an accepted risk: the gap leaves
  // the confirmation gate, and the Architect may fill it freely — but it must
  // never be read as author-confirmed canon.
  const deferredCreativeDecisions = brief.synthesis.weakLinks.flatMap((weakLink) => {
    const disposition = weakLinkDispositions.find((entry) =>
      entry.briefRef.briefId === brief.briefId
      && entry.briefRef.revision === brief.revision
      && entry.briefRef.contentHash === provenanceContentHash
      && entry.weakLinkId === weakLink.id
      && entry.disposition === 'mark_non_blocking')
    if (!disposition) return []
    return [{
      id: weakLink.id,
      kind: weakLink.kind,
      statement: weakLink.statement,
      decisionRefs: weakLink.decisionRefs.map((ref) =>
        contractDecisionRef(ref, supplementalAliases)),
      ...(weakLink.missingInformation ? { missingInformation: weakLink.missingInformation } : {}),
      disposition: {
        kind: 'mark_non_blocking' as const,
        ...(disposition.note ? { note: disposition.note } : {}),
        disposedAt: disposition.disposedAt,
      },
    }]
  })
  return {
    version: 1,
    canonicalDecisions,
    groundedSupplements,
    derivedSynthesis: {
      projectDefinition: contractClaim(brief.synthesis.projectDefinition, supplementalAliases),
      coherenceClaims: brief.synthesis.coherenceClaims.map((claim) =>
        contractClaim(claim, supplementalAliases)),
      serializationLogic: {
        repeatableLoop: contractClaim(
          brief.synthesis.serializationLogic.repeatableLoop,
          supplementalAliases,
        ),
        escalationPath: contractClaim(
          brief.synthesis.serializationLogic.escalationPath,
          supplementalAliases,
        ),
        ...(brief.synthesis.serializationLogic.oppositionPressure
          ? {
              oppositionPressure: contractClaim(
                brief.synthesis.serializationLogic.oppositionPressure,
                supplementalAliases,
              ),
            }
          : {}),
        ...(brief.synthesis.serializationLogic.costPropagation
          ? {
              costPropagation: contractClaim(
                brief.synthesis.serializationLogic.costPropagation,
                supplementalAliases,
              ),
            }
          : {}),
      },
      terminalPromise: contractClaim(brief.synthesis.terminalPromise, supplementalAliases),
    },
    acceptedRisks,
    ...(deferredCreativeDecisions.length > 0 ? { deferredCreativeDecisions } : {}),
    negativePreferences: [...brief.negativePreferences],
    unresolved: contractUnresolved(
      [...brief.unresolved, ...brief.unresolvedCommentIds],
      supplementalAliases,
      supplementalIds,
    ),
    provenance: {
      briefId: brief.briefId,
      revision: brief.revision,
      contentHash: provenanceContentHash,
      basisFingerprint: brief.basisFingerprint,
      createdAt: brief.createdAt,
    },
  }
}

/**
 * Canonical Foundation handoff consumed by book creation and Architect.
 * V2 deliberately excludes raw unresolved comments and model interpretations:
 * only the selected decision plus an author supplement that passed the Main
 * evidence gate is allowed to enter book canon.
 */
export function renderFoundationBriefMarkdown(brief: FoundationBrief): string {
  if (isFoundationBriefV3(brief)) return renderFoundationBriefV3Markdown(brief)
  const includeLegacyReason = brief.version === 1
  const anchors = brief.anchors
    .map((anchor) => anchorMarkdown(anchor, includeLegacyReason))
    .join('\n\n')
  const supplemental = (brief.supplementalQuestions ?? [])
    .map((question, index) => supplementalMarkdown(question, index, includeLegacyReason))
    .join('\n\n')
  return [
    '# Foundation Brief',
    `## 来源摘要\n${brief.sourceSummary}`,
    `## 连贯立项摘要\n${brief.narrativeSummary}`,
    `## 八轴决定\n${anchors}`,
    ...(supplemental ? [`## 补充追问\n${supplemental}`] : []),
    `## 否定偏好\n${brief.negativePreferences.length > 0 ? brief.negativePreferences.join('、') : '无'}`,
    `## 未决项\n${brief.unresolved.length > 0 ? brief.unresolved.join('、') : '无'}`,
  ].join('\n\n')
}
