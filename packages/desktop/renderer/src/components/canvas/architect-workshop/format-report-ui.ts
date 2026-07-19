import {
  stableContentHash,
  type BookBibleFormatReport,
  type BookBibleSectionFormatReport,
  type DeepPartial,
  type FormatDiagnostic,
  type HookDocumentV1,
  type SectionRepairResult,
  type VolumeMapDocumentV1,
  type VolumeMapVolumeV1,
} from '@muses/writing-formats'
import type {
  BookBibleDraftEditableContent,
  WorkingSidecar,
} from '../../../../../shared/ipc-contract'
import {
  parseFoundationContent,
  readWorkshopSection,
  replaceWorkshopTextSection,
  type WorkshopSectionId,
} from '../../../../../shared/bookbible-draft-content'

export type FormatRepairField = Extract<
  WorkshopSectionId,
  'storyFrame' | 'volumeMap' | 'codexEntries' | 'pendingHooks'
>

/** Local structured-editor state that may not yet reach parent draft content. */
export interface StructuredLocalEditorState {
  /** True when the editor has local mutations or open create drafts not in parent. */
  readonly unpersisted: boolean
  /** True when the current local document/hooks can serialize to canonical raw. */
  readonly serializable: boolean
}

/** True when parent must not audit-only / save stale parent raw over visible local form. */
export function isStructuredLocalBlocking(
  state: StructuredLocalEditorState | undefined | null,
): boolean {
  if (!state) return false
  return state.unpersisted || !state.serializable
}

export function isFormatBlocked(
  status: BookBibleFormatReport['status'] | undefined | null,
): boolean {
  return status === 'needs_input' || status === 'invalid'
}

export function isSectionFormatBlocked(
  section: BookBibleSectionFormatReport | undefined | null,
): boolean {
  return isFormatBlocked(section?.status)
}

/** Prefer sidecar report (content-aligned working draft), else revision report. */
export function resolveFormatReport(input: {
  readonly revisionReport?: BookBibleFormatReport
  readonly sidecar?: WorkingSidecar | null
}): BookBibleFormatReport | undefined {
  if (input.sidecar?.formatReport) return input.sidecar.formatReport
  return input.revisionReport
}

export function sectionOriginalSource(
  section: SectionRepairResult<unknown> | BookBibleSectionFormatReport | undefined | null,
): string | null {
  if (!section) return null
  if ('originalSource' in section && typeof section.originalSource === 'string') {
    return section.originalSource
  }
  return null
}

export function sectionPartialDocument<T>(
  section: SectionRepairResult<T> | BookBibleSectionFormatReport<T> | undefined | null,
): DeepPartial<T> | undefined {
  if (!section) return undefined
  if ('partialDocument' in section) return section.partialDocument as DeepPartial<T> | undefined
  return undefined
}

export function sectionFormatMatchesContent(
  section: BookBibleSectionFormatReport | undefined | null,
  content: string,
  alternateContent: readonly string[] = [],
): boolean {
  if (!section) return false
  return [content, ...alternateContent].some((candidate) => {
    const hash = stableContentHash(candidate)
    return (
      hash === section.beforeHash
      || hash === section.afterHash
      || hash === section.sourceMap.contentHash
    )
  })
}

function contentCandidates(
  content: BookBibleDraftEditableContent,
  section: FormatRepairField,
): readonly string[] {
  const parsed = parseFoundationContent(content)
  const primary = readWorkshopSection(parsed, section)
  return [primary]
}

function tryContentCandidates(
  content: BookBibleDraftEditableContent,
  section: FormatRepairField,
): readonly string[] | null {
  try {
    return contentCandidates(content, section)
  } catch {
    return null
  }
}

function reportForField(
  report: BookBibleFormatReport,
  field: FormatRepairField,
): BookBibleSectionFormatReport | undefined {
  switch (field) {
    case 'storyFrame': return report.storyFrame
    case 'volumeMap': return report.volumeMap
    case 'codexEntries': return report.codexEntries
    case 'pendingHooks': return report.pendingHooks
  }
}

function reportedFields(report: BookBibleFormatReport): readonly FormatRepairField[] {
  return [
    ...(report.storyFrame ? ['storyFrame' as const] : []),
    'volumeMap' as const,
    ...(report.codexEntries ? ['codexEntries' as const] : []),
    'pendingHooks' as const,
  ]
}

function reportFieldMatchesContent(
  report: BookBibleFormatReport,
  content: BookBibleDraftEditableContent,
  field: FormatRepairField,
): boolean {
  const candidates = tryContentCandidates(content, field)
  if (!candidates) return false
  const [primary = '', ...alternate] = candidates
  return sectionFormatMatchesContent(
    reportForField(report, field),
    primary,
    alternate,
  )
}

/**
 * Prefer a working section report when it still describes this section raw;
 * otherwise fall back to the revision section report when it matches.
 * Independent per section — editing volume must not drop a still-valid Hook report.
 */
export function selectMatchingSectionReport<T>(
  workingSection: BookBibleSectionFormatReport<T> | undefined,
  revisionSection: BookBibleSectionFormatReport<T> | undefined,
  content: string,
): BookBibleSectionFormatReport<T> | undefined {
  if (sectionFormatMatchesContent(workingSection, content)) return workingSection
  if (sectionFormatMatchesContent(revisionSection, content)) return revisionSection
  return undefined
}

/** True when at least one gated section still describes the given content. */
export function formatReportTouchesContent(
  report: BookBibleFormatReport | undefined | null,
  content: BookBibleDraftEditableContent,
): boolean {
  if (!report) return false
  return reportedFields(report).some((field) => (
    reportFieldMatchesContent(report, content, field)
  ))
}

/**
 * @deprecated Prefer section-local selectMatchingSectionReport.
 * Kept for callers that need a whole-report AND match.
 */
export function formatReportMatchesContent(
  report: BookBibleFormatReport | undefined | null,
  content: BookBibleDraftEditableContent,
): boolean {
  if (!report) return false
  return reportedFields(report).every((field) => (
    reportFieldMatchesContent(report, content, field)
  ))
}

export function describeFormatGateError(error: unknown): string {
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : ''
  const message = error instanceof Error ? error.message : String(error)
  const blob = `${name} ${message}`
  if (/BookBibleFormatGateError|BookBible format needs_input/i.test(blob)) {
    return '格式待补全：请先补全伏笔/卷纲后再继续（长按定稿不能绕过格式门禁）'
  }
  if (/BookBible format invalid/i.test(blob)) {
    return '格式无效：请修复伏笔/卷纲格式后再继续（长按定稿不能绕过格式门禁）'
  }
  return message
}

export function pickAcceptFormatRepairField(
  report: BookBibleFormatReport,
): FormatRepairField | null {
  if (isSectionFormatBlocked(report.storyFrame)) return 'storyFrame'
  if (isSectionFormatBlocked(report.volumeMap)) return 'volumeMap'
  if (isSectionFormatBlocked(report.codexEntries)) return 'codexEntries'
  if (isSectionFormatBlocked(report.pendingHooks)) return 'pendingHooks'
  return null
}

/**
 * When accept fails because the *proposed* structured raw is blocked, report
 * hashes describe that proposed text (via originalSource), not the live draft.
 * Seed the blocked field so selectMatchingSectionReport / formatBlocked stick.
 * No-op when the live raw already matches the report (other-section path).
 */
export function seedEditableFromAcceptFormatReport(
  content: BookBibleDraftEditableContent,
  report: BookBibleFormatReport,
  target: FormatRepairField,
): BookBibleDraftEditableContent {
  const section = reportForField(report, target)
  if (!isSectionFormatBlocked(section)) return content
  const candidates = tryContentCandidates(content, target)
  if (!candidates) return content
  const [current = '', ...alternate] = candidates
  if (sectionFormatMatchesContent(section, current, alternate)) return content
  // Codex entries are structured strict JSON. Never coerce an invalid report
  // source into canonical content; the Codex draft panel owns manual repair.
  if (target === 'codexEntries') return content
  const seed = sectionOriginalSource(section)
  if (!seed || seed === current) return content
  return replaceWorkshopTextSection(content, target, seed) as BookBibleDraftEditableContent
}

/**
 * Visible accept-surface copy for typed format-gate failures.
 * Prefer the section being accepted when that section is blocked.
 * `needs_input` → 待补全; `invalid` → 格式无效.
 */
function sectionAcceptFailureCopy(
  status: BookBibleSectionFormatReport['status'] | undefined,
  kind: 'story' | 'volume' | 'codex' | 'hooks',
): string | null {
  if (status !== 'needs_input' && status !== 'invalid') return null
  if (kind === 'story') {
    return status === 'invalid' ? '故事框架格式无效' : '故事框架格式待补全'
  }
  if (kind === 'volume') {
    return status === 'invalid' ? '卷纲格式无效' : '卷纲格式待补全'
  }
  if (kind === 'codex') {
    return status === 'invalid' ? 'Codex 草稿格式无效' : 'Codex 草稿格式待补全'
  }
  return status === 'invalid' ? '伏笔格式无效' : '伏笔格式待补全'
}

export function describeAcceptFormatFailure(
  report: BookBibleFormatReport,
  section?: WorkshopSectionId,
): string {
  const storyStatus = report.storyFrame?.status
  const hooksStatus = report.pendingHooks?.status
  const volumeStatus = report.volumeMap?.status
  const codexStatus = report.codexEntries?.status
  const storyBlocked = isSectionFormatBlocked(report.storyFrame)
  const hooksBlocked = isSectionFormatBlocked(report.pendingHooks)
  const volumeBlocked = isSectionFormatBlocked(report.volumeMap)
  const codexBlocked = isSectionFormatBlocked(report.codexEntries)

  if (section === 'storyFrame') {
    const copy = sectionAcceptFailureCopy(storyStatus, 'story')
    if (copy) return copy
  }

  if (section === 'volumeMap') {
    const copy = sectionAcceptFailureCopy(volumeStatus, 'volume')
    if (copy) return copy
  }
  if (section === 'pendingHooks') {
    const copy = sectionAcceptFailureCopy(hooksStatus, 'hooks')
    if (copy) return copy
  }
  if (section === 'codexEntries') {
    const copy = sectionAcceptFailureCopy(codexStatus, 'codex')
    if (copy) return copy
  }
  if (storyBlocked) {
    return sectionAcceptFailureCopy(storyStatus, 'story') ?? '故事框架格式待补全'
  }
  if (volumeBlocked && !hooksBlocked) {
    return sectionAcceptFailureCopy(volumeStatus, 'volume') ?? '卷纲格式待补全'
  }
  if (hooksBlocked && !volumeBlocked) {
    return sectionAcceptFailureCopy(hooksStatus, 'hooks') ?? '伏笔格式待补全'
  }
  if (volumeBlocked && hooksBlocked) {
    if (section === 'pendingHooks') {
      return sectionAcceptFailureCopy(hooksStatus, 'hooks') ?? '伏笔格式待补全'
    }
    return sectionAcceptFailureCopy(volumeStatus, 'volume') ?? '卷纲格式待补全'
  }
  if (codexBlocked) {
    return sectionAcceptFailureCopy(codexStatus, 'codex') ?? 'Codex 草稿格式待补全'
  }
  return report.status === 'invalid' ? '格式无效，无法接受改写' : '格式待补全，无法接受改写'
}

export function diagnosticMessages(
  diagnostics: readonly FormatDiagnostic[] | undefined,
): string[] {
  if (!diagnostics || diagnostics.length === 0) return []
  return diagnostics.map((item) => item.message).filter(Boolean)
}

const HOOK_DEFAULTS: Omit<HookDocumentV1, 'id' | 'description' | 'type' | 'expectedPayoff'> = {
  status: 'planted',
  startChapter: 0,
  lastAdvancedChapter: 0,
  payoffTiming: 'mid-arc',
  coreHook: false,
  notes: '',
}

export function hydratePartialHooks(
  partial: DeepPartial<readonly HookDocumentV1[]> | undefined,
  allocateId: (hooks: readonly Pick<HookDocumentV1, 'id'>[]) => string,
): HookDocumentV1[] {
  if (!partial || partial.length === 0) return []
  const hooks: HookDocumentV1[] = []
  for (const row of partial) {
    if (!row || typeof row !== 'object') continue
    const id = typeof row.id === 'string' && row.id.trim()
      ? row.id.trim()
      : allocateId(hooks)
    hooks.push({
      id,
      description: typeof row.description === 'string' ? row.description : '',
      type: typeof row.type === 'string' && row.type.trim() ? row.type : 'mystery',
      status: row.status ?? HOOK_DEFAULTS.status,
      startChapter: typeof row.startChapter === 'number' ? row.startChapter : 0,
      lastAdvancedChapter:
        typeof row.lastAdvancedChapter === 'number' ? row.lastAdvancedChapter : 0,
      expectedPayoff: typeof row.expectedPayoff === 'string' ? row.expectedPayoff : '',
      payoffTiming: row.payoffTiming ?? HOOK_DEFAULTS.payoffTiming,
      coreHook: typeof row.coreHook === 'boolean' ? row.coreHook : false,
      notes: typeof row.notes === 'string' ? row.notes : '',
    })
  }
  return hooks
}

function emptyVolume(): VolumeMapVolumeV1 {
  return {
    id: 'V001',
    title: '',
    theme: '',
    emotionalArc: '',
    objective: '',
    keyResults: [],
    bridgePromise: '',
    irreversibleEvent: '',
  }
}

export function hydratePartialVolumeMap(
  partial: DeepPartial<VolumeMapDocumentV1> | undefined,
  allocateVolumeId: (volumes: readonly Pick<VolumeMapVolumeV1, 'id'>[]) => string,
): VolumeMapDocumentV1 | null {
  if (!partial) return null
  const volumes: VolumeMapVolumeV1[] = []
  for (const row of partial.volumes ?? []) {
    if (!row || typeof row !== 'object') continue
    const id = typeof row.id === 'string' && row.id.trim()
      ? row.id.trim()
      : allocateVolumeId(volumes)
    const keyResults = Array.isArray(row.keyResults)
      ? row.keyResults.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : []
    volumes.push({
      id,
      title: typeof row.title === 'string' ? row.title : '',
      theme: typeof row.theme === 'string' ? row.theme : '',
      emotionalArc: typeof row.emotionalArc === 'string' ? row.emotionalArc : '',
      objective: typeof row.objective === 'string' ? row.objective : '',
      keyResults,
      bridgePromise: typeof row.bridgePromise === 'string' ? row.bridgePromise : '',
      irreversibleEvent: typeof row.irreversibleEvent === 'string' ? row.irreversibleEvent : '',
    })
  }
  const pacingPrinciples = Array.isArray(partial.pacingPrinciples)
    ? partial.pacingPrinciples.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0,
    )
    : []
  if (volumes.length === 0 && pacingPrinciples.length === 0) return null
  if (volumes.length === 0) {
    return { volumes: [{ ...emptyVolume(), id: allocateVolumeId([]) }], pacingPrinciples }
  }
  return { volumes, pacingPrinciples }
}
