import type {
  SynopsisCandidateV3,
  SynopsisCoverageBasis,
  SynopsisWorkset,
  SynopsisWorksetItem,
} from '@muses/writing-contracts'

export interface SynopsisEvidencePresentation {
  readonly ref: string
  readonly label: string
  readonly typeLabel: string
  readonly sourceLabel: string
  readonly text: string
}

const TYPE_LABELS: Readonly<Record<SynopsisWorksetItem['kind'], string>> = {
  'book-title': '书名',
  'title-rationale': '书名依据',
  'opening-promise': '开篇承诺',
  'story-frame': 'Story Frame',
  'opening-volume': '首卷结构',
  codex: 'Codex',
  'pending-hook': '伏笔',
  'current-synopsis': '旧简介',
  'author-instruction': '作者指令',
}

const SOURCE_LABELS: Readonly<Record<SynopsisWorksetItem['source'], string>> = {
  'book-metadata': '书籍元数据',
  'opening-contract': '开篇合同',
  'story-frame': 'Story Frame',
  'opening-volume': '卷纲',
  codex: 'Codex',
  'pending-hooks': '伏笔表',
  synopsis: '当前简介',
  instruction: '本次指令',
}

const STORY_FRAME_LABELS: Readonly<Record<string, string>> = {
  theme_tone: '主题与情绪承诺',
  conflict_stakes: '核心冲突与代价',
  stage_layers: '前台与暗线',
  ending_objective: '终局与目标',
}

const COVERAGE_LABELS: Readonly<Record<SynopsisCoverageBasis, string>> = {
  titleExplanation: '解释书名',
  crisis: '核心危机',
  cheatMechanism: '机制 / 外挂',
  hook: '追读钩子',
}

function readableJsonText(raw: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return raw
  }
  const parts: string[] = []
  const visit = (value: unknown, key = ''): void => {
    if (typeof value === 'string') {
      const text = value.trim()
      if (text && key !== 'id' && key !== 'kind') parts.push(text)
      return
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, key)
      return
    }
    if (!value || typeof value !== 'object') return
    for (const [childKey, child] of Object.entries(value)) visit(child, childKey)
  }
  visit(parsed)
  return [...new Set(parts)].join(' · ') || raw
}

function compactLabel(item: SynopsisWorksetItem): string {
  if (item.kind === 'story-frame') {
    const match = item.label.match(/Story Frame:\s*(.+)$/i)
    const id = match?.[1]?.trim() ?? ''
    return STORY_FRAME_LABELS[id] ?? 'Story Frame'
  }
  return item.label
    .replace(/^Codex:\s*/i, '')
    .replace(/^开篇卷:\s*/, '')
    .replace(/^开篇承诺:\s*/, '')
    .replace(/^伏笔:\s*/, '')
}

export function presentSynopsisWorksetItem(
  item: SynopsisWorksetItem,
): SynopsisEvidencePresentation {
  return {
    ref: item.ref,
    label: compactLabel(item),
    typeLabel: TYPE_LABELS[item.kind],
    sourceLabel: SOURCE_LABELS[item.source],
    text: readableJsonText(item.text),
  }
}

export function synopsisFocusLabels(
  candidate: SynopsisCandidateV3,
  workset: SynopsisWorkset | null | undefined,
): readonly string[] {
  if (!workset) return []
  const byRef = new Map(workset.items.map((item) => [item.ref, item] as const))
  return candidate.focusOrder.flatMap((ref) => {
    const item = byRef.get(ref)
    return item ? [compactLabel(item)] : []
  })
}

export function synopsisCoverageSources(
  candidate: SynopsisCandidateV3,
  basis: SynopsisCoverageBasis,
  workset: SynopsisWorkset | null | undefined,
): readonly SynopsisEvidencePresentation[] {
  if (!workset) return []
  const byRef = new Map(workset.items.map((item) => [item.ref, item] as const))
  return candidate.coverage[basis].itemRefs.flatMap((ref) => {
    const item = byRef.get(ref)
    return item ? [presentSynopsisWorksetItem(item)] : []
  })
}

export function synopsisCoverageLabel(basis: SynopsisCoverageBasis): string {
  return COVERAGE_LABELS[basis]
}
