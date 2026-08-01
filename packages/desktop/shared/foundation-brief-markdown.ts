import type {
  FoundationBriefAnchor,
  FoundationBriefSupplemental,
  FoundationBriefV1,
  FoundationCommentResolution,
  FoundationFusionProvenance,
} from './session'
import { FOUNDATION_FUSION_STRATEGIES } from './session'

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

/**
 * Canonical Foundation handoff consumed by book creation and Architect.
 * V2 deliberately excludes raw unresolved comments and model interpretations:
 * only the selected decision plus an author supplement that passed the Main
 * evidence gate is allowed to enter book canon.
 */
export function renderFoundationBriefMarkdown(brief: FoundationBriefV1): string {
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
