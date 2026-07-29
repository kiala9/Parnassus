import {
  buildCodexEntriesSourceMap,
  repairHookDocument,
  repairStoryFrameSection,
  repairVolumeMapDocument,
  stableContentHash,
  type BookBibleFormatReport,
  type BookBibleSectionFormatReport,
  type DeepPartial,
  type FormatDiagnostic,
  type HookDocumentV1,
  type SectionRepairResult,
  type VolumeMapDocumentV1,
} from '@muses/writing-formats'
import {
  ArchitectCodexEntriesSchema,
  FoundationDraftV1Schema,
  FoundationDraftV2Schema,
  type ArchitectCodexEntries,
  type StoryFrameDocumentV2,
  type StoryFramePartialDocument,
} from '@muses/writing-contracts'
import type {
  BookBibleDraftContent,
  BookBibleDraftContentV1,
  BookBibleDraftContentV2,
  BookBibleDraftEditableContent,
} from '../../shared/ipc-contract.js'
import {
  canonicalArchitectCodexJson,
  parseFoundationContent,
} from '../../shared/bookbible-draft-content.js'

export interface ArchitectBookBibleGateResult {
  readonly status: BookBibleFormatReport['status']
  readonly content: BookBibleDraftContent
  readonly formatReport: BookBibleFormatReport
}

export type WorkshopBookBibleGateResult = {
  readonly status: BookBibleFormatReport['status']
  readonly content: BookBibleDraftEditableContent
  readonly formatReport: BookBibleFormatReport
}

export class BookBibleFormatGateError extends Error {
  readonly status: 'needs_input' | 'invalid'
  readonly formatReport: BookBibleFormatReport

  constructor(status: 'needs_input' | 'invalid', formatReport: BookBibleFormatReport) {
    super(`BookBible format ${status}`)
    this.name = 'BookBibleFormatGateError'
    this.status = status
    this.formatReport = formatReport
  }
}

/** Typed accept-IPC failure payload (only BookBibleFormatGateError maps here). */
export type AcceptBookBibleFormatFailure = {
  readonly ok: false
  readonly code: 'format_needs_input' | 'format_invalid'
  readonly message: string
  readonly formatReport: BookBibleFormatReport
}

/** IPC boundary: only BookBibleFormatGateError becomes a typed accept failure. */
export function serializeAcceptBookBibleFormatFailure(
  error: unknown,
): AcceptBookBibleFormatFailure | null {
  if (!(error instanceof BookBibleFormatGateError)) return null
  return {
    ok: false,
    code: error.status === 'needs_input' ? 'format_needs_input' : 'format_invalid',
    message: error.message,
    formatReport: error.formatReport,
  }
}

const STATUS_PRIORITY: Readonly<Record<BookBibleFormatReport['status'], number>> = {
  valid: 0,
  repaired: 1,
  needs_input: 2,
  invalid: 3,
}

function generationNeedsInput<T>(
  source: string,
  result: Extract<SectionRepairResult<T>, { status: 'valid' | 'repaired' }>,
  diagnostics: readonly FormatDiagnostic[],
): SectionRepairResult<T> {
  if (diagnostics.length === 0) return result
  return {
    status: 'needs_input',
    diagnostics: [...result.diagnostics, ...diagnostics],
    sourceMap: result.sourceMap,
    operations: result.operations,
    beforeHash: result.beforeHash,
    afterHash: result.afterHash,
    partialDocument: result.document as DeepPartial<T>,
    originalSource: source,
  }
}

function isSuccessfulRepair<T>(
  result: SectionRepairResult<T>,
): result is Extract<SectionRepairResult<T>, { status: 'valid' | 'repaired' }> {
  return result.status === 'valid' || result.status === 'repaired'
}

function enforceHookGenerationCounts(
  source: string,
  result: SectionRepairResult<readonly HookDocumentV1[]>,
): SectionRepairResult<readonly HookDocumentV1[]> {
  if (!isSuccessfulRepair(result)) return result
  const diagnostics: FormatDiagnostic[] = []
  if (result.document.length < 3) {
    diagnostics.push({
      code: 'generation.hook_count',
      message: `Architect must generate at least 3 Hooks; received ${result.document.length}.`,
    })
  }
  return generationNeedsInput(source, result, diagnostics)
}

function enforceVolumeGenerationCounts(
  source: string,
  result: SectionRepairResult<VolumeMapDocumentV1>,
): SectionRepairResult<VolumeMapDocumentV1> {
  if (!isSuccessfulRepair(result)) return result
  const diagnostics: FormatDiagnostic[] = []
  if (result.document.volumes.length !== 5) {
    diagnostics.push({
      code: 'generation.volume_count',
      message: `Architect must generate 5 volumes; received ${result.document.volumes.length}.`,
    })
  }
  result.document.volumes.forEach((volume) => {
    if (volume.keyResults.length !== 3) {
      diagnostics.push({
        code: 'generation.key_result_count',
        message: `Architect volume ${volume.id} must contain 3 key results; received ${volume.keyResults.length}.`,
        volumeId: volume.id,
        field: 'keyResults',
      })
    }
  })
  if (result.document.pacingPrinciples.length !== 6) {
    diagnostics.push({
      code: 'generation.pacing_count',
      message: `Architect must generate 6 pacing principles; received ${result.document.pacingPrinciples.length}.`,
      field: 'pacingPrinciples',
    })
  }
  return generationNeedsInput(source, result, diagnostics)
}

function withSection<T>(
  section: BookBibleSectionFormatReport<T>['section'],
  result: SectionRepairResult<T>,
): BookBibleSectionFormatReport<T> {
  return { ...result, section }
}

function aggregateStatus(
  statuses: readonly BookBibleFormatReport['status'][],
): BookBibleFormatReport['status'] {
  return statuses.reduce((highest, status) => (
    STATUS_PRIORITY[status] > STATUS_PRIORITY[highest] ? status : highest
  ), 'valid')
}

function gateEditableContent(
  input: BookBibleDraftContentV1,
  pendingHooksResult: SectionRepairResult<readonly HookDocumentV1[]>,
  volumeMapResult: SectionRepairResult<VolumeMapDocumentV1>,
): WorkshopBookBibleGateResult {
  const pendingHooks = withSection('pending_hooks', pendingHooksResult)
  const volumeMap = withSection('volume_map', volumeMapResult)
  const status = aggregateStatus([pendingHooks.status, volumeMap.status])
  const formatReport: BookBibleFormatReport = { status, pendingHooks, volumeMap }

  if (
    (status === 'valid' || status === 'repaired')
    && isSuccessfulRepair(pendingHooksResult)
    && isSuccessfulRepair(volumeMapResult)
  ) {
    return {
      status,
      content: {
        ...input,
        pendingHooks: pendingHooksResult.canonical,
        volumeMap: volumeMapResult.canonical,
      },
      formatReport,
    }
  }
  return { status, content: input, formatReport }
}

function isV2Content(
  input: BookBibleDraftContent | BookBibleDraftEditableContent,
): input is BookBibleDraftContentV2 {
  return 'schemaVersion' in input && input.schemaVersion === 2
}

/**
 * Validate the exact Foundation envelope before section repair. Invalid
 * codex_entries remain owned by codexEntriesResult so callers still receive
 * its structured section diagnostics; every other V2 issue fails immediately.
 */
function parseGateFoundationContent(
  input: unknown,
): BookBibleDraftEditableContent {
  if (
    typeof input === 'object'
    && input !== null
    && (input as { schemaVersion?: unknown }).schemaVersion === 2
  ) {
    const parsed = FoundationDraftV2Schema.safeParse(input)
    if (parsed.success) return parsed.data

    const record = input as Record<string, unknown>
    if (
      !Object.prototype.hasOwnProperty.call(record, 'codex_entries')
      || parsed.error.issues.some((issue) => issue.path[0] !== 'codex_entries')
    ) {
      throw parsed.error
    }

    // Re-parse with only the section body substituted. This proves the full
    // outer key set and every non-Codex field are canonical before restoring
    // the raw body for codexEntriesResult to diagnose.
    FoundationDraftV2Schema.parse({
      ...record,
      codex_entries: [],
    })
    return input as unknown as BookBibleDraftContentV2
  }

  return parseFoundationContent(input)
}

/**
 * Parse the complete Architect payload before section repair. V1 alone may
 * carry the compatibility rawResponse envelope; the remaining Foundation
 * body is still parsed strictly so unknown and V2 keys cannot be discarded.
 */
function parseArchitectGateInput(
  input: BookBibleDraftContent,
): BookBibleDraftContent {
  const raw: unknown = input
  if (
    typeof raw === 'object'
    && raw !== null
    && !Object.prototype.hasOwnProperty.call(raw, 'schemaVersion')
    && Object.prototype.hasOwnProperty.call(raw, 'rawResponse')
  ) {
    const { rawResponse, ...foundation } = raw as Record<string, unknown>
    if (rawResponse !== undefined && typeof rawResponse !== 'string') {
      throw new Error('BookBible V1 rawResponse must be a string')
    }
    const parsed = FoundationDraftV1Schema.parse(foundation)
    return rawResponse === undefined ? parsed : { ...parsed, rawResponse }
  }
  return parseGateFoundationContent(raw)
}

/** Workshop revisions persist only the strict canonical Foundation payload. */
function parseWorkshopGateInput(
  input: BookBibleDraftEditableContent,
): BookBibleDraftEditableContent {
  return parseGateFoundationContent(input)
}

function codexEntriesResult(
  input: unknown,
): SectionRepairResult<ArchitectCodexEntries> {
  const source = JSON.stringify(input, null, 2)
  const hash = stableContentHash(source)
  const parsed = ArchitectCodexEntriesSchema.safeParse(input)
  if (!parsed.success) {
    return {
      status: 'invalid',
      diagnostics: parsed.error.issues.map((issue) => ({
        code: 'codex_entries.invalid',
        message: issue.message,
        field: issue.path.join('.'),
      })),
      sourceMap: { contentHash: hash, entries: [] },
      operations: [],
      beforeHash: hash,
      afterHash: hash,
      originalSource: source,
    }
  }
  const canonical = canonicalArchitectCodexJson(parsed.data)
  return {
    status: 'valid',
    diagnostics: [],
    sourceMap: buildCodexEntriesSourceMap(parsed.data),
    operations: [],
    beforeHash: hash,
    afterHash: stableContentHash(canonical),
    document: parsed.data,
    canonical,
  }
}

function gateV2Content(
  input: BookBibleDraftContentV2,
  options: { generation: boolean },
): WorkshopBookBibleGateResult {
  const storyResult = repairStoryFrameSection(input.story_frame)
  const pendingResult = options.generation
    ? enforceHookGenerationCounts(input.pending_hooks, repairHookDocument(input.pending_hooks))
    : repairHookDocument(input.pending_hooks)
  const volumeResult = options.generation
    ? enforceVolumeGenerationCounts(input.volume_map, repairVolumeMapDocument(input.volume_map))
    : repairVolumeMapDocument(input.volume_map)
  const codexResult = codexEntriesResult(input.codex_entries)
  const storyFrame = withSection<StoryFrameDocumentV2 | StoryFramePartialDocument>(
    'story_frame',
    storyResult,
  )
  const pendingHooks = withSection('pending_hooks', pendingResult)
  const volumeMap = withSection('volume_map', volumeResult)
  const codexEntries = withSection<ArchitectCodexEntries>('codex_entries', codexResult)
  const status = aggregateStatus([
    storyFrame.status,
    pendingHooks.status,
    volumeMap.status,
    codexEntries.status,
  ])
  const formatReport: BookBibleFormatReport = {
    status,
    pendingHooks,
    volumeMap,
    storyFrame,
    codexEntries,
  }

  if (
    (status === 'valid' || status === 'repaired')
    && isSuccessfulRepair(storyResult)
    && isSuccessfulRepair(pendingResult)
    && isSuccessfulRepair(volumeResult)
    && isSuccessfulRepair(codexResult)
  ) {
    const content = FoundationDraftV2Schema.parse({
      schemaVersion: 2,
      ...(input.synopsis !== undefined ? { synopsis: input.synopsis } : {}),
      ...(input.opening_contract !== undefined
        ? { opening_contract: input.opening_contract }
        : {}),
      story_frame: storyResult.canonical,
      volume_map: volumeResult.canonical,
      codex_entries: codexResult.document,
      pending_hooks: pendingResult.canonical,
    })
    return { status, content, formatReport }
  }
  return { status, content: input, formatReport }
}

/**
 * Deterministic gate for a completed Architect document. Callers must pass
 * section bodies (not `=== SECTION: ... ===` wrappers) and must never invoke
 * this for partial stream buffers.
 *
 * Enforces Architect generation counts (hooks ≥3, volumes=5, KR=3, pacing=6).
 */
export function gateArchitectBookBible(
  input: BookBibleDraftContent,
): ArchitectBookBibleGateResult {
  const parsedInput = parseArchitectGateInput(input)
  if (isV2Content(parsedInput)) {
    return gateV2Content(parsedInput, { generation: true })
  }
  const pendingHooksResult = enforceHookGenerationCounts(
    parsedInput.pendingHooks,
    repairHookDocument(parsedInput.pendingHooks),
  )
  const volumeMapResult = enforceVolumeGenerationCounts(
    parsedInput.volumeMap,
    repairVolumeMapDocument(parsedInput.volumeMap),
  )
  const gated = gateEditableContent(parsedInput, pendingHooksResult, volumeMapResult)
  return {
    status: gated.status,
    content: gated.content,
    formatReport: gated.formatReport,
  }
}

/**
 * Workshop / persistence gate: format-only (no generation-count quotas).
 * Use at manual save, re-review, AI revision accept, and set-bookbible-final.
 */
export function gateWorkshopBookBible(
  input: BookBibleDraftEditableContent,
): WorkshopBookBibleGateResult {
  const parsedInput = parseWorkshopGateInput(input)
  if (isV2Content(parsedInput)) {
    return gateV2Content(parsedInput, { generation: false })
  }
  return gateEditableContent(
    parsedInput,
    repairHookDocument(parsedInput.pendingHooks),
    repairVolumeMapDocument(parsedInput.volumeMap),
  )
}

/** Fail-closed helper: throw when gate cannot produce persistable canonical content. */
export function requireWorkshopBookBible(
  input: BookBibleDraftEditableContent,
): {
  readonly status: 'valid' | 'repaired'
  readonly content: BookBibleDraftEditableContent
  readonly formatReport: BookBibleFormatReport
} {
  const gate = gateWorkshopBookBible(input)
  if (gate.status === 'needs_input' || gate.status === 'invalid') {
    throw new BookBibleFormatGateError(gate.status, gate.formatReport)
  }
  return {
    status: gate.status,
    content: gate.content,
    formatReport: gate.formatReport,
  }
}
