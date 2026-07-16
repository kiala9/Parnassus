import {
  repairHookDocument,
  repairVolumeMapDocument,
  type BookBibleFormatReport,
  type BookBibleSectionFormatReport,
  type DeepPartial,
  type FormatDiagnostic,
  type HookDocumentV1,
  type SectionRepairResult,
  type VolumeMapDocumentV1,
} from '@muses/writing-formats'
import type {
  BookBibleDraftContent,
  BookBibleDraftEditableContent,
} from '../../shared/ipc-contract.js'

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
  input: BookBibleDraftEditableContent,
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
  const pendingHooksResult = enforceHookGenerationCounts(
    input.pendingHooks,
    repairHookDocument(input.pendingHooks),
  )
  const volumeMapResult = enforceVolumeGenerationCounts(
    input.volumeMap,
    repairVolumeMapDocument(input.volumeMap),
  )
  const gated = gateEditableContent(input, pendingHooksResult, volumeMapResult)
  return {
    status: gated.status,
    content: {
      ...input,
      ...gated.content,
    },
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
  return gateEditableContent(
    input,
    repairHookDocument(input.pendingHooks),
    repairVolumeMapDocument(input.volumeMap),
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
