import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, dirname, relative, sep } from 'node:path'
import type {
  ArchitectOpeningContract,
  BookBibleFormatReport,
  FoundationDraft,
  StoryFrameSemanticTarget,
  SynopsisCandidateSetRead,
  SynopsisCandidateSetV3,
  SynopsisSubmission,
  SynopsisWorkset,
  SynopsisWorksetBinding,
} from '@muses/writing-contracts'
import {
  ArchitectOpeningContractSchema,
  FoundationDraftV2Schema,
  StoryFrameSemanticTargetSchema,
  SynopsisCandidateSetReadSchema,
  SynopsisCandidateSetV3Schema,
  SynopsisSubmissionSchema,
  SynopsisWorksetSchema,
} from '@muses/writing-contracts'
import type {
  BookBibleDraft,
  BookBibleDraftContent,
  BookBibleDraftEditableContent,
  BookBibleDraftIndex,
  BookBibleReviewResult,
  DraftRevision,
  DraftStatus,
  EditableField,
  MarkerIssueStates,
  MarkerResult,
  SectionStatus,
  SynopsisCandidateDiscardGuard,
  SynopsisGenerationState,
  WorkingSidecar,
  WorkshopSectionId,
} from '../../shared/ipc-contract.js'
import {
  V1_WORKSHOP_SECTION_ORDER,
  V2_WORKSHOP_SECTION_ORDER,
  assertSameFoundationVersion,
  canonicalSectionCharLength,
  editableWorkshopFieldsFor,
  isFoundationV2Content,
  parseFoundationContent,
  readWorkshopSection,
  workshopSectionsFor,
} from '../../shared/bookbible-draft-content.js'
import { filterActionableMarkerResult } from '../../shared/actionable-marker-issues.js'
import { reanchorSemanticMarkerIssue } from '../../shared/semantic-marker-live-reanchor.js'

export type {
  BookBibleDraft,
  BookBibleDraftContent,
  BookBibleDraftIndex,
  BookBibleReviewResult,
  DraftRevision,
  DraftStatus,
  EditableField,
  MarkerResult,
  MarkerIssueStates,
  SectionStatus,
  WorkingSidecar,
} from '../../shared/ipc-contract.js'

export interface DraftProgressSection {
  status: SectionStatus
  content: string
  completedAt?: string
}

interface DraftProgressBase {
  runId: string
  draftIndex: number
  startedAt: string
  updatedAt: string
  rawPartial: string
  trimmedPartial: string
  stalled?: boolean
}

export interface DraftProgressV1 extends DraftProgressBase {
  sections: Record<EditableField, DraftProgressSection>
  activeField: EditableField | null
}

export interface DraftProgressV2 extends DraftProgressBase {
  schemaVersion: 2
  /** Legacy one-candidate checkpoint; read-only compatibility. */
  synopsisSubmission?: SynopsisSubmission
  synopsisCandidateSet?: SynopsisCandidateSetRead
  synopsisWorkset?: SynopsisWorkset
  openingContract?: ArchitectOpeningContract
  sections: Record<
    'storyFrame' | 'volumeMap' | 'codexEntries' | 'pendingHooks',
    DraftProgressSection
  >
  activeField: 'storyFrame' | 'volumeMap' | 'codexEntries' | 'pendingHooks' | null
  semanticCheckpoints?: Array<{
    target: StoryFrameSemanticTarget
    value: string
    sectionBuffer: string
    completedAt: string
  }>
}

export type DraftProgress = DraftProgressV1 | DraftProgressV2

/**
 * Durable file plan for an explicit V1 → V2 Architect upgrade.
 *
 * The source V1 draft stays readable as a superseded historical draft. The
 * new V2 draft deliberately starts as a stalled blank checkpoint: resuming it
 * asks Architect for a fresh strict V2 foundation instead of pretending that
 * five free-form V1 strings were losslessly converted to typed Codex entries.
 */
export interface FoundationV2UpgradeDraftPlan {
  readonly sourceDraftIndex: number
  readonly draftIndex: number
  readonly files: ReadonlyArray<{
    readonly path: string
    readonly content: string
  }>
}

type DraftProgressPatch = Partial<Omit<DraftProgressBase, 'runId' | 'draftIndex'>> & {
  sections?: DraftProgressV1['sections'] | DraftProgressV2['sections']
  activeField?: WorkshopSectionId | null
  semanticCheckpoints?: DraftProgressV2['semanticCheckpoints']
  synopsisSubmission?: DraftProgressV2['synopsisSubmission']
  synopsisCandidateSet?: DraftProgressV2['synopsisCandidateSet']
  synopsisWorkset?: DraftProgressV2['synopsisWorkset']
  openingContract?: DraftProgressV2['openingContract']
}

function emptyProgressSectionsV1(): Record<EditableField, DraftProgressSection> {
  return {
    storyFrame: { status: 'empty', content: '' },
    volumeMap: { status: 'empty', content: '' },
    roles: { status: 'empty', content: '' },
    bookRules: { status: 'empty', content: '' },
    pendingHooks: { status: 'empty', content: '' },
  }
}

function emptyProgressSectionsV2(): DraftProgressV2['sections'] {
  return {
    storyFrame: { status: 'empty', content: '' },
    volumeMap: { status: 'empty', content: '' },
    codexEntries: { status: 'empty', content: '' },
    pendingHooks: { status: 'empty', content: '' },
  }
}

function editableContent(content: BookBibleDraftContent): FoundationDraft {
  if (isFoundationV2Content(content)) return parseFoundationContent(content)
  const { rawResponse: _rawResponse, ...v1 } = content
  return parseFoundationContent(v1)
}

function attachRawResponse(
  content: FoundationDraft,
  rawResponse: string | undefined,
): BookBibleDraftContent {
  if (isFoundationV2Content(content) || rawResponse === undefined) return content
  return { ...content, rawResponse }
}

function parseDraftContent(raw: unknown): BookBibleDraftContent {
  if (
    typeof raw === 'object'
    && raw !== null
    && !('schemaVersion' in raw)
    && 'rawResponse' in raw
  ) {
    const { rawResponse, ...content } = raw as Record<string, unknown>
    const parsed = parseFoundationContent(content)
    if (isFoundationV2Content(parsed)) return parsed
    if (rawResponse !== undefined && typeof rawResponse !== 'string') {
      throw new Error('BookBible V1 rawResponse must be a string')
    }
    return rawResponse === undefined ? parsed : { ...parsed, rawResponse }
  }
  return parseFoundationContent(raw)
}

function computeCharDiffStats(
  base: BookBibleDraftContent,
  next: BookBibleDraftContent,
): { added: number; removed: number } {
  const baseEditable = editableContent(base)
  const nextEditable = editableContent(next)
  assertSameFoundationVersion(baseEditable, nextEditable)
  const fields = isFoundationV2Content(baseEditable)
    ? V2_WORKSHOP_SECTION_ORDER
    : V1_WORKSHOP_SECTION_ORDER
  const baseLength = fields.reduce(
    (sum, field) => sum + canonicalSectionCharLength(baseEditable, field),
    0,
  )
  const nextLength = fields.reduce(
    (sum, field) => sum + canonicalSectionCharLength(nextEditable, field),
    0,
  )
  return {
    added: Math.max(0, nextLength - baseLength),
    removed: Math.max(0, baseLength - nextLength),
  }
}

interface InheritedMarkerState {
  markerResult: MarkerResult
  markerIssueStates: MarkerIssueStates
}

/**
 * Carry only marker issues that still have an unambiguous semantic owner in
 * `nextContent`. This is deliberately stricter than a range/text fallback:
 * old comments must disappear rather than become actionable against the wrong
 * field after a manual revision.
 */
function carryForwardMarkerResult(
  sourceRevision: DraftRevision,
  nextContent: BookBibleDraftEditableContent,
  sourceStates: MarkerIssueStates,
  nextStates: MarkerIssueStates,
): InheritedMarkerState | null {
  const markerResult = sourceRevision.markerResult
  if (!markerResult || markerResult.markerStatus !== 'complete') return null

  const issues = markerResult.issues.flatMap((issue) => {
    try {
      const result = reanchorSemanticMarkerIssue({
        issue,
        sectionText: readWorkshopSection(nextContent, issue.section),
        markerSourceText: readWorkshopSection(sourceRevision.content, issue.section),
      })
      return result.status === 'unavailable' ? [] : [result.issue]
    } catch {
      // A legacy/malformed section has no trustworthy structured owner. Never
      // revive it by falling back to a textual nearest match.
      return []
    }
  })
  if (issues.length === 0) return null

  const issueIds = new Set(issues.map((issue) => issue.id))
  const markerIssueStates: MarkerIssueStates = {}
  for (const [issueId, state] of Object.entries({ ...sourceStates, ...nextStates })) {
    if (issueIds.has(issueId)) markerIssueStates[issueId] = state
  }

  return {
    markerResult: { ...markerResult, issues },
    markerIssueStates,
  }
}

/**
 * Historic drafts created before marker inheritance was introduced can leave
 * a perfectly valid comment stranded on their base revision. Project safe
 * carries on read so the active revision becomes actionable immediately; the
 * next normal state write persists that projection. No write occurs merely by
 * opening a book.
 */
function hydrateInheritedMarkerResults(draft: BookBibleDraft): BookBibleDraft {
  const revisions = draft.revisions
  if (!revisions || revisions.length === 0) return draft

  const byVersion = new Map(revisions.map((revision) => [revision.version, revision]))
  const effective = new Map<number, InheritedMarkerState | null>()
  let changed = false
  let revisionStates = draft.revisionStates
  const hydratedRevisions = revisions.map((revision) => {
    const ownStates = draft.revisionStates?.[revision.version]?.markerIssueStates ?? {}
    let current = revision
    let effectiveState: InheritedMarkerState | null = current.markerResult
      ? { markerResult: current.markerResult, markerIssueStates: ownStates }
      : null

    if (!current.markerResult && current.baseRevision !== undefined) {
      const baseRevision = byVersion.get(current.baseRevision)
      const baseState = effective.get(current.baseRevision)
      if (baseRevision && baseState) {
        const carried = carryForwardMarkerResult(
          { ...baseRevision, markerResult: baseState.markerResult },
          current.content,
          baseState.markerIssueStates,
          ownStates,
        )
        if (carried) {
          current = { ...current, markerResult: carried.markerResult }
          effectiveState = carried
          changed = true
          if (Object.keys(carried.markerIssueStates).length > 0) {
            revisionStates = {
              ...(revisionStates ?? {}),
              [current.version]: { markerIssueStates: carried.markerIssueStates },
            }
          }
        }
      }
    }

    effective.set(current.version, effectiveState)
    return current
  })

  return changed
    ? {
      ...draft,
      revisions: hydratedRevisions,
      ...(revisionStates ? { revisionStates } : {}),
    }
    : draft
}

const EMPTY_INDEX: BookBibleDraftIndex = {
  drafts: [],
  finalIndex: null,
  nextIndex: 1,
}

interface StatusSource {
  revisions: DraftRevision[] | undefined
  activeRevision: number | undefined
  finalRevision: number | undefined
  status: DraftStatus
}

export function normalizeSynopsisGenerationState(raw: unknown): SynopsisGenerationState {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Synopsis generation state must be an object')
  }
  const candidate = raw as {
    status?: unknown
    message?: unknown
    code?: unknown
    missingBases?: unknown
  }
  switch (candidate.status) {
    case 'pending':
    case 'generating':
    case 'ready':
      return { status: candidate.status }
    case 'error': {
      if (typeof candidate.message !== 'string') {
        throw new Error('Synopsis generation error requires a message')
      }
      const message = candidate.message.trim()
      if (message.length === 0 || message.length > 300) {
        throw new Error('Synopsis generation error message must contain 1-300 characters')
      }
      const code = candidate.code === 'generation-failed'
        || candidate.code === 'preflight-missing-bases'
        ? candidate.code
        : undefined
      const missingBases = Array.isArray(candidate.missingBases)
        ? candidate.missingBases.filter((basis): basis is import('@muses/writing-contracts').SynopsisCoverageBasis =>
            basis === 'titleExplanation'
            || basis === 'crisis'
            || basis === 'cheatMechanism'
            || basis === 'hook')
        : undefined
      if (code === 'preflight-missing-bases' && (!missingBases || missingBases.length === 0)) {
        throw new Error('Synopsis preflight error requires missingBases')
      }
      return {
        status: 'error',
        message,
        ...(code ? { code } : {}),
        ...(missingBases && missingBases.length > 0 ? { missingBases } : {}),
      }
    }
    default:
      throw new Error('Synopsis generation status is invalid')
  }
}

export function normalizeBookBibleDraft(raw: unknown): BookBibleDraft {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('BookBible draft must be an object')
  }
  const candidate = raw as BookBibleDraft
  const architectOutput = parseDraftContent(candidate.architectOutput)
  const synopsisCandidates = candidate.synopsisCandidates === undefined
    ? undefined
    : SynopsisCandidateSetReadSchema.parse(candidate.synopsisCandidates)
  const synopsisWorkset = candidate.synopsisWorkset === undefined
    ? undefined
    : SynopsisWorksetSchema.parse(candidate.synopsisWorkset)
  const parsedSynopsisGeneration = candidate.synopsisGeneration === undefined
    ? undefined
    : normalizeSynopsisGenerationState(candidate.synopsisGeneration)
  // A durable candidate set is the strongest lifecycle fact. Conversely,
  // ready/generating without candidates is an orphaned attempt after restart.
  const synopsisGeneration = synopsisCandidates
    ? { status: 'ready' } as const
    : parsedSynopsisGeneration?.status === 'ready'
      || parsedSynopsisGeneration?.status === 'generating'
      ? { status: 'pending' } as const
      : parsedSynopsisGeneration
  const baseContent = editableContent(architectOutput)
  const rawResponse = candidate.rawResponse
    ?? (!isFoundationV2Content(architectOutput) ? architectOutput.rawResponse : undefined)
  const revisions = Array.isArray(candidate.revisions)
    ? candidate.revisions.map((revision) => {
        // Legacy V1 revisions may embed rawResponse inside content (same shape
        // as top-level architectOutput). Strip/validate via parseDraftContent
        // rather than strict FoundationDraft parse, which rejects rawResponse.
        const parsed = parseDraftContent(revision.content)
        const content = editableContent(parsed)
        assertSameFoundationVersion(baseContent, content)
        const markerResult = revision.markerResult
          ? filterActionableMarkerResult(revision.markerResult)
          : undefined
        return {
          ...revision,
          content,
          ...(markerResult ? { markerResult } : {}),
        }
      })
    : undefined

  if (revisions && revisions.length > 0) {
    const requestedVersion = candidate.activeRevision ?? revisions[0]!.version
    const activeRev = revisions.find((revision) => revision.version === requestedVersion)
      ?? revisions[revisions.length - 1]!

    return {
      ...candidate,
      revisions,
      activeRevision: activeRev.version,
      architectOutput: attachRawResponse(activeRev.content, rawResponse),
      ...(synopsisCandidates ? { synopsisCandidates } : {}),
      ...(synopsisWorkset ? { synopsisWorkset } : {}),
      ...(synopsisGeneration ? { synopsisGeneration } : {}),
      ...(rawResponse !== undefined ? { rawResponse } : {}),
      auditReport: activeRev.auditReport ?? null,
      status: deriveStatus({
        revisions,
        activeRevision: activeRev.version,
        finalRevision: candidate.finalRevision,
        status: candidate.status,
      }),
    }
  }

  const source = candidate.status === 'manual-edit' ? 'manual' : 'architect'
  const revision: DraftRevision = {
    version: 1,
    label: '初稿',
    content: baseContent,
    createdAt: candidate.createdAt,
    source,
    ...(candidate.auditReport ? { auditReport: candidate.auditReport } : {}),
  }

  return {
    ...candidate,
    architectOutput,
    ...(synopsisCandidates ? { synopsisCandidates } : {}),
    ...(synopsisWorkset ? { synopsisWorkset } : {}),
    ...(synopsisGeneration ? { synopsisGeneration } : {}),
    ...(rawResponse !== undefined ? { rawResponse } : {}),
    revisions: [revision],
    activeRevision: 1,
  }
}

function deriveStatus(draft: StatusSource): DraftStatus {
  if (draft.finalRevision != null) return 'final'
  if (draft.status === 'final' || draft.status === 'superseded' || draft.status === 'generating') {
    return draft.status
  }
  const activeRevision = draft.activeRevision ?? 1
  const activeRev = draft.revisions?.find((revision) => revision.version === activeRevision)
  if (activeRev?.auditReport) return 'audited'
  // Preserve workshop manual-edit status across formatReport-only patches
  // (e.g. fail-closed format gate before re-review).
  if (draft.status === 'manual-edit') return 'manual-edit'
  return 'pending'
}

function parseProgressSection(raw: unknown): DraftProgressSection {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Draft progress section must be an object')
  }
  const section = raw as Record<string, unknown>
  if (
    section.status !== 'empty'
    && section.status !== 'partial'
    && section.status !== 'complete'
  ) {
    throw new Error('Draft progress section has invalid status')
  }
  if (typeof section.content !== 'string') {
    throw new Error('Draft progress section content must be a string')
  }
  if (section.completedAt !== undefined && typeof section.completedAt !== 'string') {
    throw new Error('Draft progress completedAt must be a string')
  }
  return {
    status: section.status,
    content: section.content,
    ...(typeof section.completedAt === 'string'
      ? { completedAt: section.completedAt }
      : {}),
  }
}

function parseProgressSections<TField extends WorkshopSectionId>(
  raw: unknown,
  fields: readonly TField[],
): Record<TField, DraftProgressSection> {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Draft progress sections must be an object')
  }
  const record = raw as Record<string, unknown>
  const expected = new Set<string>(fields)
  if (Object.keys(record).some((field) => !expected.has(field))) {
    throw new Error('Draft progress contains a section from another foundation version')
  }
  return Object.fromEntries(
    fields.map((field) => [field, parseProgressSection(record[field])]),
  ) as Record<TField, DraftProgressSection>
}

function parseSemanticCheckpoints(
  raw: unknown,
): NonNullable<DraftProgressV2['semanticCheckpoints']> {
  if (!Array.isArray(raw)) {
    throw new Error('V2 semantic checkpoints must be an array')
  }
  return raw.map((checkpoint) => {
    if (typeof checkpoint !== 'object' || checkpoint === null) {
      throw new Error('V2 semantic checkpoint must be an object')
    }
    const record = checkpoint as Record<string, unknown>
    if (
      typeof record.value !== 'string'
      || typeof record.sectionBuffer !== 'string'
      || typeof record.completedAt !== 'string'
    ) {
      throw new Error('V2 semantic checkpoint envelope is invalid')
    }
    return {
      target: StoryFrameSemanticTargetSchema.parse(record.target),
      value: record.value,
      sectionBuffer: record.sectionBuffer,
      completedAt: record.completedAt,
    }
  })
}

function parseDirtyFields(
  raw: unknown,
  content: FoundationDraft,
): WorkshopSectionId[] {
  if (!Array.isArray(raw)) {
    throw new Error('Working sidecar dirtyFields must be an array')
  }
  const allowed = new Set<WorkshopSectionId>(editableWorkshopFieldsFor(content))
  const fields = raw.map((field) => {
    if (typeof field !== 'string' || !allowed.has(field as WorkshopSectionId)) {
      throw new Error('Working sidecar contains a field from another foundation version')
    }
    return field as WorkshopSectionId
  })
  if (new Set(fields).size !== fields.length) {
    throw new Error('Working sidecar dirtyFields must be unique')
  }
  return fields
}

function synopsisWorksetBindingsEqual(
  left: SynopsisWorksetBinding,
  right: SynopsisWorksetBinding,
): boolean {
  return left.compilerVersion === right.compilerVersion
    && left.worksetDigest === right.worksetDigest
    && left.sourceRevisionRefs.length === right.sourceRevisionRefs.length
    && left.sourceRevisionRefs.every((ref, index) => ref === right.sourceRevisionRefs[index])
}

function parseWorkingSynopsisLane(
  raw: unknown,
): WorkingSidecar['synopsisLane'] | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Working sidecar synopsisLane must be an object')
  }
  const lane = raw as Record<string, unknown>
  if (
    !Number.isInteger(lane.checkpointVersion)
    || (lane.checkpointVersion as number) < 0
    || typeof lane.checkpointText !== 'string'
    || typeof lane.workingText !== 'string'
    || (lane.generationOriginText !== undefined && typeof lane.generationOriginText !== 'string')
  ) {
    throw new Error('Working sidecar synopsisLane is invalid')
  }
  return {
    checkpointVersion: lane.checkpointVersion as number,
    checkpointText: lane.checkpointText,
    workingText: lane.workingText,
    ...(typeof lane.generationOriginText === 'string'
      ? { generationOriginText: lane.generationOriginText }
      : {}),
  }
}

function parseDraftProgress(raw: unknown): DraftProgress {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Draft progress must be an object')
  }
  const progress = raw as Record<string, unknown>
  if (
    typeof progress.runId !== 'string'
    || typeof progress.draftIndex !== 'number'
    || typeof progress.startedAt !== 'string'
    || typeof progress.updatedAt !== 'string'
    || typeof progress.rawPartial !== 'string'
    || typeof progress.trimmedPartial !== 'string'
  ) {
    throw new Error('Draft progress envelope is invalid')
  }
  const base = {
    runId: progress.runId,
    draftIndex: progress.draftIndex,
    startedAt: progress.startedAt,
    updatedAt: progress.updatedAt,
    rawPartial: progress.rawPartial,
    trimmedPartial: progress.trimmedPartial,
    ...(progress.stalled === true ? { stalled: true } : {}),
  }
  if (progress.schemaVersion === 2) {
    const sections = parseProgressSections(
      progress.sections,
      V2_WORKSHOP_SECTION_ORDER,
    )
    if (
      progress.activeField !== null
      && !V2_WORKSHOP_SECTION_ORDER.includes(
        progress.activeField as (typeof V2_WORKSHOP_SECTION_ORDER)[number],
      )
    ) {
      throw new Error('V2 progress activeField is invalid')
    }
    const semanticCheckpoints = progress.semanticCheckpoints === undefined
      ? undefined
      : parseSemanticCheckpoints(progress.semanticCheckpoints)
    const synopsisSubmission = progress.synopsisSubmission === undefined
      ? undefined
      : SynopsisSubmissionSchema.parse(progress.synopsisSubmission)
    const synopsisCandidateSet = progress.synopsisCandidateSet === undefined
      ? undefined
      : SynopsisCandidateSetReadSchema.parse(progress.synopsisCandidateSet)
    const synopsisWorkset = progress.synopsisWorkset === undefined
      ? undefined
      : SynopsisWorksetSchema.parse(progress.synopsisWorkset)
    const openingContract = progress.openingContract === undefined
      ? undefined
      : ArchitectOpeningContractSchema.parse(progress.openingContract)
    return {
      ...base,
      schemaVersion: 2,
      sections,
      activeField: progress.activeField as DraftProgressV2['activeField'],
      ...(synopsisSubmission !== undefined ? { synopsisSubmission } : {}),
      ...(synopsisCandidateSet !== undefined ? { synopsisCandidateSet } : {}),
      ...(synopsisWorkset !== undefined ? { synopsisWorkset } : {}),
      ...(openingContract !== undefined ? { openingContract } : {}),
      ...(semanticCheckpoints !== undefined
        ? { semanticCheckpoints }
        : {}),
    }
  }
  if (progress.schemaVersion !== undefined) {
    throw new Error('Unsupported draft progress schemaVersion')
  }
  const sections = parseProgressSections(progress.sections, V1_WORKSHOP_SECTION_ORDER)
  if (
    progress.activeField !== null
    && !V1_WORKSHOP_SECTION_ORDER.includes(
      progress.activeField as (typeof V1_WORKSHOP_SECTION_ORDER)[number],
    )
  ) {
    throw new Error('V1 progress activeField is invalid')
  }
  return {
    ...base,
    sections,
    activeField: progress.activeField as DraftProgressV1['activeField'],
  }
}

export class BookBibleDraftStore {
  /** List all drafts under a book's .swarm/bookbible-drafts/index.json. */
  list(bookRoot: string): BookBibleDraftIndex {
    return this.readIndex(bookRoot, { strict: false })
  }

  /**
   * Fail-loud index read for cache-hit disk refresh.
   * Missing index → legal empty. Present but unreadable / invalid JSON /
   * wrong schema shape → throw. Does not coerce corrupt files to EMPTY_INDEX.
   */
  listStrict(bookRoot: string): BookBibleDraftIndex {
    return this.readIndex(bookRoot, { strict: true })
  }

  private readIndex(
    bookRoot: string,
    options: { readonly strict: boolean },
  ): BookBibleDraftIndex {
    const indexPath = this.indexPathFor(bookRoot)
    if (!existsSync(indexPath)) {
      return { ...EMPTY_INDEX, drafts: [...EMPTY_INDEX.drafts] }
    }

    let raw: string
    try {
      raw = readFileSync(indexPath, 'utf-8')
    } catch (error) {
      if (!options.strict) {
        return { ...EMPTY_INDEX, drafts: [...EMPTY_INDEX.drafts] }
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `BookBibleDraftStore: index unreadable at ${indexPath}: ${message}`,
      )
    }

    let parsedUnknown: unknown
    try {
      parsedUnknown = JSON.parse(raw)
    } catch (error) {
      if (!options.strict) {
        return { ...EMPTY_INDEX, drafts: [...EMPTY_INDEX.drafts] }
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `BookBibleDraftStore: index JSON invalid at ${indexPath}: ${message}`,
      )
    }

    if (
      typeof parsedUnknown !== 'object'
      || parsedUnknown === null
      || Array.isArray(parsedUnknown)
    ) {
      if (!options.strict) {
        return { ...EMPTY_INDEX, drafts: [...EMPTY_INDEX.drafts] }
      }
      throw new Error(
        `BookBibleDraftStore: index schema invalid at ${indexPath}: root must be an object`,
      )
    }
    const parsed = parsedUnknown as Record<string, unknown>

    if (options.strict) {
      if (!Array.isArray(parsed.drafts)) {
        throw new Error(
          `BookBibleDraftStore: index schema invalid at ${indexPath}: drafts must be an array`,
        )
      }
      if (
        parsed.finalIndex !== null
        && parsed.finalIndex !== undefined
        && typeof parsed.finalIndex !== 'number'
      ) {
        throw new Error(
          `BookBibleDraftStore: index schema invalid at ${indexPath}: finalIndex must be number|null`,
        )
      }
      if (
        parsed.nextIndex !== undefined
        && (typeof parsed.nextIndex !== 'number'
          || !Number.isSafeInteger(parsed.nextIndex)
          || parsed.nextIndex <= 0)
      ) {
        throw new Error(
          `BookBibleDraftStore: index schema invalid at ${indexPath}: nextIndex must be a positive integer`,
        )
      }
    }

    const drafts = Array.isArray(parsed.drafts)
      ? (parsed.drafts as BookBibleDraftIndex['drafts'])
      : []

    try {
      return {
        drafts: drafts.map((entry) => {
          const draft = this.read(bookRoot, entry.index)
          if (!draft) return entry
          const activeVersion = draft.activeRevision ?? 1
          const activeRevision = draft.revisions?.find(
            (revision) => revision.version === activeVersion,
          )
          const activeContent = activeRevision?.content
            ?? editableContent(parseDraftContent(draft.architectOutput))
          const synopsis = isFoundationV2Content(activeContent)
            ? activeContent.synopsis?.trim()
            : undefined
          return {
            ...entry,
            status: draft.status,
            ...(draft.auditReport ? {
              auditPassed: draft.auditReport.passed,
              auditTotalScore: draft.auditReport.totalScore,
            } : {}),
            ...(draft.activeRevision != null ? { activeRevision: draft.activeRevision } : {}),
            revisionCount: draft.revisions?.length ?? 0,
            ...(draft.finalRevision != null ? { finalRevision: draft.finalRevision } : {}),
            hasWorkingDraft: this.readWorkingSidecar(bookRoot, draft.index) != null,
            openMarkerCount: countOpenMarkers(draft),
            ...(synopsis ? { synopsisPreview: synopsis.slice(0, 96) } : {}),
            ...(activeRevision ? { synopsisSource: activeRevision.source } : {}),
          }
        }),
        finalIndex: typeof parsed.finalIndex === 'number' ? parsed.finalIndex : null,
        nextIndex:
          typeof parsed.nextIndex === 'number' && parsed.nextIndex > 0
            ? parsed.nextIndex
            : 1,
      }
    } catch (error) {
      if (!options.strict) {
        return { ...EMPTY_INDEX, drafts: [...EMPTY_INDEX.drafts] }
      }
      throw error
    }
  }

  read(bookRoot: string, index: number): BookBibleDraft | null {
    let draft = this.readStoredDraft(bookRoot, index)
    if (!draft) return null
    draft = hydrateInheritedMarkerResults(draft)
    try {
      const progress = this.readProgress(bookRoot, index)
      if (progress && draft.status === 'generating') {
        const sectionProgress: Partial<Record<WorkshopSectionId, SectionStatus>> = {}
        const sectionBuffers: Partial<Record<WorkshopSectionId, string>> = {}
        if ('schemaVersion' in progress) {
          if (!isFoundationV2Content(draft.architectOutput)) {
            throw new Error('V2 progress cannot hydrate a V1 draft')
          }
          for (const field of V2_WORKSHOP_SECTION_ORDER) {
            const section = progress.sections[field]
            sectionProgress[field] = section.status
            if (section.content) sectionBuffers[field] = section.content
          }
          return {
            ...draft,
            sectionProgress,
            sectionBuffers,
            ...(progress.stalled === true ? { stalled: true } : {}),
          }
        }
        if (isFoundationV2Content(draft.architectOutput)) {
          throw new Error('V1 progress cannot hydrate a V2 draft')
        }
        const output: BookBibleDraftContent = { ...draft.architectOutput }
        for (const field of V1_WORKSHOP_SECTION_ORDER) {
          const section = progress.sections[field]
          sectionProgress[field] = section.status
          if (section.content) output[field] = section.content
        }
        // Workshop sync prefers active revision content over architectOutput.
        // Progress hydration must project into the in-memory active revision too
        // (read-only — never rewrite the durable draft file).
        const hydratedEditable = editableContent(output)
        const activeRevision = draft.activeRevision ?? 1
        const revisions = draft.revisions?.map((revision) => (
          revision.version === activeRevision
            ? { ...revision, content: hydratedEditable }
            : revision
        ))
        return {
          ...draft,
          architectOutput: output,
          ...(revisions !== undefined ? { revisions } : {}),
          sectionProgress,
          ...(progress.stalled === true ? { stalled: true } : {}),
        }
      }
      return draft
    } catch (error) {
      // Never disguise a live generating draft as "missing": openDraft(null) leaves
      // the renderer on a stale empty activeDraft while section badges already show
      // complete (ArchitectWorkshop section-completed handler).
      if (draft.status === 'generating') {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(
          `BookBibleDraftStore.read: progress hydration failed for generating draft ${index}: ${detail}`,
        )
      }
      return null
    }
  }

  /**
   * Create a new draft. Caller MUST set `index` to `list().nextIndex` first;
   * this method writes the draft + updates index atomically (rename).
   */
  write(bookRoot: string, draft: BookBibleDraft): BookBibleDraft {
    const baseContent = editableContent(parseDraftContent(draft.architectOutput))
    for (const revision of draft.revisions ?? []) {
      // Same legacy V1 rawResponse envelope tolerance as normalizeBookBibleDraft.
      assertSameFoundationVersion(
        baseContent,
        editableContent(parseDraftContent(revision.content)),
      )
    }
    const draftPath = this.draftPathFor(bookRoot, draft.index)
    this.atomicWriteJson(draftPath, draft)

    const idx = this.list(bookRoot)
    const summary = {
      index: draft.index,
      status: draft.status,
      createdAt: draft.createdAt,
      ...(draft.auditReport ? {
        auditPassed: draft.auditReport.passed,
        auditTotalScore: draft.auditReport.totalScore,
      } : {}),
    }
    // Remove existing entry for this index (in case of overwrite) + append.
    const filtered = idx.drafts.filter((d) => d.index !== draft.index)
    filtered.push(summary)
    filtered.sort((a, b) => a.index - b.index)
    const nextIndex = Math.max(idx.nextIndex, draft.index + 1)
    this.atomicWriteJson(this.indexPathFor(bookRoot), {
      drafts: filtered,
      finalIndex: idx.finalIndex,
      nextIndex,
    } satisfies BookBibleDraftIndex)
    return draft
  }

  update(
    bookRoot: string,
    index: number,
    patch: Partial<BookBibleDraft>,
  ): BookBibleDraft {
    const existing = this.read(bookRoot, index)
    if (!existing) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    const updated: BookBibleDraft = this.withActiveRevisionPatch({ ...existing, ...patch, index }, patch)
    return this.write(bookRoot, updated)
  }

  updateSynopsisGeneration(
    bookRoot: string,
    index: number,
    state: SynopsisGenerationState,
  ): BookBibleDraft {
    const normalized = normalizeSynopsisGenerationState(state)
    const existing = this.readStoredDraft(bookRoot, index)
    if (!existing) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    return this.write(bookRoot, { ...existing, synopsisGeneration: normalized })
  }

  /**
   * Register a freshly generated V3 candidate set for the exact active Bible
   * revision and frozen Workset. All guards run before the canonical draft is
   * written, so a stale or mismatched response cannot replace an older set.
   */
  registerSynopsisCandidates(
    bookRoot: string,
    index: number,
    input: {
      readonly expectedRevision: number
      readonly expectedBinding: SynopsisWorksetBinding
      readonly candidateSet: SynopsisCandidateSetV3
      readonly workset: SynopsisWorkset
    },
  ): BookBibleDraft {
    const candidateSet = SynopsisCandidateSetV3Schema.parse(input.candidateSet)
    const workset = SynopsisWorksetSchema.parse(input.workset)
    const bindingsMatch =
      candidateSet.worksetBinding.compilerVersion === input.expectedBinding.compilerVersion
      && candidateSet.worksetBinding.worksetDigest === input.expectedBinding.worksetDigest
      && candidateSet.worksetBinding.sourceRevisionRefs.length
        === input.expectedBinding.sourceRevisionRefs.length
      && candidateSet.worksetBinding.sourceRevisionRefs.every(
        (ref, refIndex) => ref === input.expectedBinding.sourceRevisionRefs[refIndex],
      )
    if (!bindingsMatch) {
      throw new Error('Synopsis candidate registration rejected: Workset binding mismatch')
    }
    const worksetBindingMatches =
      workset.compilerVersion === input.expectedBinding.compilerVersion
      && workset.worksetDigest === input.expectedBinding.worksetDigest
      && workset.sourceRevisionRefs.length === input.expectedBinding.sourceRevisionRefs.length
      && workset.sourceRevisionRefs.every(
        (ref, refIndex) => ref === input.expectedBinding.sourceRevisionRefs[refIndex],
      )
    if (!worksetBindingMatches) {
      throw new Error('Synopsis candidate registration rejected: Workset snapshot mismatch')
    }

    const draft = this.readStoredDraft(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    const activeRevision = draft.activeRevision
      ?? draft.revisions?.reduce(
        (latest, revision) => Math.max(latest, revision.version),
        1,
      )
      ?? 1
    if (activeRevision !== input.expectedRevision) {
      throw new Error(
        `Synopsis candidate registration stale: expected draft revision ${input.expectedRevision}, current ${activeRevision}`,
      )
    }

    return this.write(bookRoot, {
      ...draft,
      synopsisCandidates: candidateSet,
      synopsisWorkset: workset,
    })
  }

  /**
   * Consume a transient Synopsis review artifact after the independent synopsis
   * OCC append has succeeded. The revision/text guards prevent a late accept
   * from deleting a newer candidate set for the same draft.
   */
  consumeSynopsisCandidates(
    bookRoot: string,
    index: number,
    input: {
      readonly draftRevision: number
      readonly acceptedText: string
    },
  ): 'absent' | 'consumed' | 'retained' {
    const stored = this.readStoredDraft(bookRoot, index)
    if (!stored) return 'absent'
    const progress = this.readProgress(bookRoot, index)
    const progressCandidates = progress && 'schemaVersion' in progress
      ? progress.synopsisCandidateSet
      : undefined
    const draftCandidates = stored.synopsisCandidates
    if (!draftCandidates && !progressCandidates) return 'absent'

    const activeRevision = stored.activeRevision
      ?? stored.revisions?.reduce(
        (latest, revision) => Math.max(latest, revision.version),
        1,
      )
      ?? 1
    const matchesAcceptedText = (set: SynopsisCandidateSetRead): boolean =>
      set.candidates.some((candidate) => candidate.text === input.acceptedText)
    if (
      activeRevision !== input.draftRevision
      || (draftCandidates && !matchesAcceptedText(draftCandidates))
      || (progressCandidates && !matchesAcceptedText(progressCandidates))
    ) {
      return 'retained'
    }

    if (progress && 'schemaVersion' in progress && progressCandidates) {
      const {
        synopsisCandidateSet: _consumed,
        synopsisWorkset: _consumedWorkset,
        ...rest
      } = progress
      this.atomicWriteJson(
        this.progressPathFor(bookRoot, index),
        parseDraftProgress({
          ...rest,
          updatedAt: new Date().toISOString(),
        }),
      )
    }
    if (draftCandidates) {
      const {
        synopsisCandidates: _consumed,
        synopsisWorkset: _consumedWorkset,
        ...rest
      } = stored
      this.write(bookRoot, rest)
    }
    return 'consumed'
  }

  /** Discard exactly the candidate artifact the renderer is reviewing. */
  discardSynopsisCandidates(
    bookRoot: string,
    index: number,
    input: {
      readonly draftRevision: number
      readonly guard: SynopsisCandidateDiscardGuard
    },
  ): 'absent' | 'discarded' | 'retained' {
    const stored = this.readStoredDraft(bookRoot, index)
    if (!stored) return 'absent'
    const activeRevision = stored.activeRevision
      ?? stored.revisions?.reduce(
        (latest, revision) => Math.max(latest, revision.version),
        1,
      )
      ?? 1
    if (activeRevision !== input.draftRevision) return 'retained'

    const progress = this.readProgress(bookRoot, index)
    const progressCandidates = progress && 'schemaVersion' in progress
      ? progress.synopsisCandidateSet
      : undefined
    const sets = [stored.synopsisCandidates, progressCandidates].filter(
      (set): set is SynopsisCandidateSetRead => set !== undefined,
    )
    if (sets.length === 0) return 'absent'
    if (sets.some((set) => {
      if (set.schemaVersion !== input.guard.schemaVersion) return true
      return set.schemaVersion === 3
        && input.guard.schemaVersion === 3
        && !synopsisWorksetBindingsEqual(set.worksetBinding, input.guard.worksetBinding)
    })) {
      return 'retained'
    }

    if (progress && 'schemaVersion' in progress && progressCandidates) {
      const {
        synopsisCandidateSet: _discarded,
        synopsisWorkset: _discardedWorkset,
        ...rest
      } = progress
      this.atomicWriteJson(
        this.progressPathFor(bookRoot, index),
        parseDraftProgress({
          ...rest,
          updatedAt: new Date().toISOString(),
        }),
      )
    }
    const {
      synopsisCandidates: _discarded,
      synopsisWorkset: _discardedWorkset,
      ...rest
    } = stored
    this.write(bookRoot, { ...rest, synopsisGeneration: { status: 'pending' } })
    return 'discarded'
  }

  /**
   * Plan, but do not write, the draft-side half of an explicit foundation
   * upgrade. The caller must put these records in the same BookTransaction as
   * the book.json foundationVersion update.
   */
  planFoundationV2Upgrade(
    bookRoot: string,
    sourceDraftIndex: number,
    options: {
      readonly createdAt: string
      readonly runId: string
    },
  ): FoundationV2UpgradeDraftPlan {
    const tracker = this.listStrict(bookRoot)
    const source = this.readStoredDraft(bookRoot, sourceDraftIndex)
    if (!source) {
      throw new Error(
        `BookBibleDraftStore.planFoundationV2Upgrade: draft ${sourceDraftIndex} not found`,
      )
    }
    if (!tracker.drafts.some((draft) => draft.index === sourceDraftIndex)) {
      throw new Error(
        `BookBibleDraftStore.planFoundationV2Upgrade: draft ${sourceDraftIndex} is not indexed`,
      )
    }
    if (isFoundationV2Content(source.architectOutput)) {
      throw new Error(
        `BookBibleDraftStore.planFoundationV2Upgrade: draft ${sourceDraftIndex} is already V2`,
      )
    }
    const sourceProgress = this.readProgress(bookRoot, sourceDraftIndex)
    if (source.status === 'generating' && sourceProgress?.stalled !== true) {
      throw new Error(
        'BookBibleDraftStore.planFoundationV2Upgrade: discard or finish the generating V1 draft first',
      )
    }
    if (source.status === 'final' || source.finalRevision !== undefined) {
      throw new Error(
        'BookBibleDraftStore.planFoundationV2Upgrade: cannot archive the current final draft',
      )
    }
    if (source.status === 'superseded') {
      throw new Error(
        `BookBibleDraftStore.planFoundationV2Upgrade: draft ${sourceDraftIndex} is already superseded`,
      )
    }
    if (this.readWorkingSidecar(bookRoot, sourceDraftIndex)) {
      throw new Error(
        'BookBibleDraftStore.planFoundationV2Upgrade: save or discard the working sidecar first',
      )
    }

    const draftIndex = tracker.nextIndex
    const v2Draft: BookBibleDraft = {
      index: draftIndex,
      architectOutput: {
        schemaVersion: 2,
        story_frame: '',
        volume_map: '',
        codex_entries: [],
        pending_hooks: '',
      },
      auditReport: null,
      status: 'generating',
      createdAt: options.createdAt,
    }
    const progress: DraftProgressV2 = {
      schemaVersion: 2,
      runId: options.runId,
      draftIndex,
      startedAt: options.createdAt,
      updatedAt: options.createdAt,
      sections: emptyProgressSectionsV2(),
      activeField: null,
      rawPartial: '',
      trimmedPartial: '',
      stalled: true,
    }
    const superseded: BookBibleDraft = {
      ...source,
      status: 'superseded',
    }
    delete superseded.finalRevision
    const drafts = tracker.drafts
      .map((draft) => (
        draft.index === sourceDraftIndex
          ? { ...draft, status: 'superseded' as DraftStatus }
          : draft
      ))
      .concat({
        index: draftIndex,
        status: 'generating' as DraftStatus,
        createdAt: options.createdAt,
      })
      .sort((left, right) => left.index - right.index)
    const rel = (absolutePath: string): string =>
      relative(bookRoot, absolutePath).split(sep).join('/')

    return {
      sourceDraftIndex,
      draftIndex,
      files: [
        {
          path: rel(this.draftPathFor(bookRoot, sourceDraftIndex)),
          content: `${JSON.stringify(superseded, null, 2)}\n`,
        },
        {
          path: rel(this.draftPathFor(bookRoot, draftIndex)),
          content: `${JSON.stringify(v2Draft, null, 2)}\n`,
        },
        {
          path: rel(this.progressPathFor(bookRoot, draftIndex)),
          content: `${JSON.stringify(progress, null, 2)}\n`,
        },
        {
          path: rel(this.indexPathFor(bookRoot)),
          content: `${JSON.stringify({
            drafts,
            finalIndex: tracker.finalIndex,
            nextIndex: draftIndex + 1,
          } satisfies BookBibleDraftIndex, null, 2)}\n`,
        },
      ],
    }
  }

  appendRevision(bookRoot: string, index: number, revision: DraftRevision): void {
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    const {
      synopsisCandidates: _droppedCandidates,
      synopsisWorkset: _droppedWorkset,
      ...draftWithoutCandidates
    } = draft
    const content = editableContent(parseDraftContent(revision.content))
    assertSameFoundationVersion(editableContent(draft.architectOutput), content)
    const nextRevision = { ...revision, content }
    const updated: BookBibleDraft = {
      ...draftWithoutCandidates,
      revisions: [...(draft.revisions ?? []), nextRevision],
      activeRevision: nextRevision.version,
      architectOutput: attachRawResponse(content, draft.rawResponse),
      auditReport: nextRevision.auditReport ?? null,
      status: deriveStatus({
        revisions: [...(draft.revisions ?? []), nextRevision],
        activeRevision: nextRevision.version,
        finalRevision: draft.finalRevision,
        status: draft.status,
      }),
    }
    const progress = this.readProgress(bookRoot, index)
    if (progress && 'schemaVersion' in progress && progress.synopsisCandidateSet) {
      const {
        synopsisCandidateSet: _droppedProgressCandidates,
        synopsisWorkset: _droppedProgressWorkset,
        ...rest
      } = progress
      this.atomicWriteJson(
        this.progressPathFor(bookRoot, index),
        parseDraftProgress({
          ...rest,
          updatedAt: new Date().toISOString(),
        }),
      )
    }
    this.write(bookRoot, updated)
  }

  readWorkingSidecar(bookRoot: string, index: number): WorkingSidecar | null {
    const path = this.workingSidecarPathFor(bookRoot, index)
    if (!existsSync(path)) return null
    try {
      const raw = JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>
      const content = parseFoundationContent(raw.content)
      if (
        typeof raw.baseRevision !== 'number'
        || typeof raw.updatedAt !== 'string'
        || typeof raw.clientSessionId !== 'string'
        || typeof raw.saveSeq !== 'number'
        || !Array.isArray(raw.dirtyFields)
      ) {
        return null
      }
      const draft = this.readStoredDraft(bookRoot, index)
      if (!draft) return null
      const baseRevision = draft.revisions?.find(
        (revision) => revision.version === raw.baseRevision,
      )
      if (!baseRevision) return null
      assertSameFoundationVersion(baseRevision.content, content)
      const dirtyFields = parseDirtyFields(raw.dirtyFields, content)
      const synopsisLane = parseWorkingSynopsisLane(raw.synopsisLane)
      return {
        ...(raw as unknown as WorkingSidecar),
        schemaVersion: 2,
        content,
        dirtyFields,
        ...(synopsisLane ? { synopsisLane } : {}),
      }
    } catch {
      return null
    }
  }

  writeWorkingSidecar(bookRoot: string, index: number, sidecar: WorkingSidecar): void {
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    if (sidecar.baseRevision !== draft.activeRevision) {
      throw new Error('Stale write: baseRevision mismatch')
    }
    const activeRevision = draft.revisions?.find(
      (revision) => revision.version === sidecar.baseRevision,
    )
    const baseContent = activeRevision?.content ?? editableContent(draft.architectOutput)
    const content = parseFoundationContent(sidecar.content)
    assertSameFoundationVersion(baseContent, content)
    const dirtyFields = parseDirtyFields(sidecar.dirtyFields, content)
    if (draft.committedSeq !== undefined && sidecar.saveSeq <= draft.committedSeq) {
      throw new Error('Stale write: saveSeq must exceed committedSeq')
    }
    const existing = this.readWorkingSidecar(bookRoot, index)
    if (existing && sidecar.saveSeq <= existing.saveSeq) {
      throw new Error('Stale write: saveSeq must increase')
    }

    const path = this.workingSidecarPathFor(bookRoot, index)
    const tmp = `${path}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(
      tmp,
      `${JSON.stringify({ ...sidecar, schemaVersion: 2, content, dirtyFields }, null, 2)}\n`,
      'utf-8',
    )
    renameSync(tmp, path)
  }

  deleteWorkingSidecar(bookRoot: string, index: number): void {
    const path = this.workingSidecarPathFor(bookRoot, index)
    if (existsSync(path)) unlinkSync(path)
  }

  commitSidecar(bookRoot: string, index: number, label: string, source: 'manual' | 'ai-revise' | 'user-live-edit'): number {
    const sidecar = this.readWorkingSidecar(bookRoot, index)
    if (!sidecar) throw new Error('No working sidecar to commit')
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    const newVersion = Math.max(0, ...(draft.revisions ?? []).map((revision) => revision.version)) + 1
    const baseRevision = draft.revisions?.find((revision) => revision.version === sidecar.baseRevision)
    const diffStats = baseRevision
      ? computeCharDiffStats(baseRevision.content, sidecar.content)
      : undefined
    const inheritedMarkers = baseRevision
      ? carryForwardMarkerResult(
        baseRevision,
        sidecar.content,
        draft.revisionStates?.[baseRevision.version]?.markerIssueStates ?? {},
        {},
      )
      : null
    this.appendRevision(bookRoot, index, {
      version: newVersion,
      label,
      content: sidecar.content,
      createdAt: new Date().toISOString(),
      source,
      baseRevision: sidecar.baseRevision,
      ...(diffStats ? { diffStats } : {}),
      ...(sidecar.formatReport ? { formatReport: sidecar.formatReport } : {}),
      ...(inheritedMarkers ? { markerResult: inheritedMarkers.markerResult } : {}),
    })
    this.update(bookRoot, index, {
      committedSeq: sidecar.saveSeq,
      ...(inheritedMarkers && Object.keys(inheritedMarkers.markerIssueStates).length > 0
        ? {
          revisionStates: {
            ...(this.read(bookRoot, index)?.revisionStates ?? {}),
            [newVersion]: { markerIssueStates: inheritedMarkers.markerIssueStates },
          },
        }
        : {}),
    })
    this.deleteWorkingSidecar(bookRoot, index)
    return newVersion
  }

  markRevisionFinal(bookRoot: string, index: number, revision: number): void {
    const sidecar = this.readWorkingSidecar(bookRoot, index)
    if (sidecar) throw new Error('Cannot finalize while working sidecar exists')
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    if (!draft.revisions?.some((candidate) => candidate.version === revision)) {
      throw new Error(`Revision ${revision} not found`)
    }
    this.promoteFinalRevision(bookRoot, index, revision)
  }

  /**
   * Pure plan of draft-store final-marker file payloads (book-root-relative).
   * Zero writes — used by Chapter-0 Architect BookTransaction UoW.
   */
  planMarkRevisionFinalFileRecords(
    bookRoot: string,
    index: number,
    revision: number,
    patch?: {
      readonly content?: BookBibleDraftEditableContent
      readonly formatReport?: BookBibleFormatReport
    },
  ): Array<{ path: string; content: string }> {
    if (this.readWorkingSidecar(bookRoot, index)) {
      throw new Error('Cannot finalize while working sidecar exists')
    }
    const tracker = this.list(bookRoot)
    const target = this.readStoredDraft(bookRoot, index)
    if (!target) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    if (!target.revisions?.some((candidate) => candidate.version === revision)) {
      throw new Error(`Revision ${revision} not found`)
    }

    let nextTarget: BookBibleDraft = target
    if (patch) {
      nextTarget = {
        ...target,
        revisions: (target.revisions ?? []).map((rev) =>
          rev.version === revision
            ? {
                ...rev,
                ...(patch.content ? { content: patch.content } : {}),
                ...(patch.formatReport ? { formatReport: patch.formatReport } : {}),
              }
            : rev,
        ),
      }
    }

    const files: Array<{ path: string; content: string }> = []
    const rel = (abs: string): string =>
      relative(bookRoot, abs).split(sep).join('/')

    if (tracker.finalIndex !== null && tracker.finalIndex !== index) {
      const prior = this.readStoredDraft(bookRoot, tracker.finalIndex)
      if (prior) {
        const superseded = { ...prior, status: 'superseded' as DraftStatus }
        delete superseded.finalRevision
        files.push({
          path: rel(this.draftPathFor(bookRoot, tracker.finalIndex)),
          content: `${JSON.stringify(superseded, null, 2)}\n`,
        })
      }
    }

    const finalized: BookBibleDraft = {
      ...nextTarget,
      finalRevision: revision,
      status: 'final',
    }
    files.push({
      path: rel(this.draftPathFor(bookRoot, index)),
      content: `${JSON.stringify(finalized, null, 2)}\n`,
    })

    const updatedDrafts = tracker.drafts.map((d) => ({
      ...d,
      status:
        d.index === index
          ? ('final' as DraftStatus)
          : d.index === tracker.finalIndex && tracker.finalIndex !== index
            ? ('superseded' as DraftStatus)
            : d.status,
    }))
    files.push({
      path: rel(this.indexPathFor(bookRoot)),
      content: `${JSON.stringify(
        {
          drafts: updatedDrafts,
          finalIndex: index,
          nextIndex: tracker.nextIndex,
        } satisfies BookBibleDraftIndex,
        null,
        2,
      )}\n`,
    })

    return files
  }

  /**
   * Reversible final-marker write for the Architect Chapter 0 transaction.
   * Captures the tracker, target, and prior-final bytes before the first
   * mutation; partial promote failures restore every captured file.
   *
   * @deprecated Prefer durable BookTransaction file records via
   * {@link planMarkRevisionFinalFileRecords} for Chapter-0 finalization.
   */
  markRevisionFinalTransaction(
    bookRoot: string,
    index: number,
    revision: number,
    patch?: {
      readonly content?: BookBibleDraftEditableContent
      readonly formatReport?: BookBibleFormatReport
    },
  ): { undo: () => void } {
    const tracker = this.list(bookRoot)
    const paths = [
      this.indexPathFor(bookRoot),
      this.draftPathFor(bookRoot, index),
      ...(tracker.finalIndex !== null && tracker.finalIndex !== index
        ? [this.draftPathFor(bookRoot, tracker.finalIndex)]
        : []),
    ]
    const snapshots = [...new Set(paths)].map((path) => ({
      path,
      bytes: existsSync(path) ? readFileSync(path) : null,
    }))
    const restore = (): void => {
      for (const snapshot of [...snapshots].reverse()) {
        if (snapshot.bytes === null) {
          if (existsSync(snapshot.path)) unlinkSync(snapshot.path)
        } else {
          mkdirSync(dirname(snapshot.path), { recursive: true })
          writeFileSync(snapshot.path, snapshot.bytes)
        }
      }
    }

    try {
      if (patch) {
        this.patchRevision(bookRoot, index, revision, patch)
      }
      this.markRevisionFinal(bookRoot, index, revision)
    } catch (error) {
      restore()
      throw error
    }

    let undone = false
    return {
      undo: () => {
        if (undone) return
        restore()
        undone = true
      },
    }
  }

  updateRevisionMarkerResult(
    bookRoot: string,
    index: number,
    revision: number,
    markerResult: MarkerResult,
  ): void {
    const actionable = filterActionableMarkerResult(markerResult)
    const issueIds = new Set(actionable.issues.map((issue) => issue.id))
    const draft = this.read(bookRoot, index)
    const existingStates = draft?.revisionStates?.[revision]?.markerIssueStates ?? {}
    const markerIssueStates: MarkerIssueStates = {}
    for (const [issueId, state] of Object.entries(existingStates)) {
      if (issueIds.has(issueId)) markerIssueStates[issueId] = state
    }
    this.updateRevision(bookRoot, index, revision, (current) => ({
      ...current,
      markerResult: actionable,
    }))
    this.update(bookRoot, index, {
      revisionStates: {
        ...(this.read(bookRoot, index)?.revisionStates ?? {}),
        [revision]: { markerIssueStates },
      },
    })
  }

  updateRevisionAuditReport(
    bookRoot: string,
    index: number,
    revision: number,
    auditReport: BookBibleReviewResult,
  ): void {
    this.updateRevision(bookRoot, index, revision, (current) => ({ ...current, auditReport }))
  }

  updateRevisionFormatReport(
    bookRoot: string,
    index: number,
    revision: number,
    formatReport: BookBibleFormatReport,
  ): void {
    this.updateRevision(bookRoot, index, revision, (current) => ({ ...current, formatReport }))
  }

  /**
   * Patch an existing revision's content and/or formatReport (e.g. after a
   * persistence-boundary format repair). Syncs architectOutput when the
   * patched revision is active.
   */
  patchRevision(
    bookRoot: string,
    index: number,
    revision: number,
    patch: {
      readonly content?: BookBibleDraftEditableContent
      readonly formatReport?: BookBibleFormatReport
    },
  ): void {
    this.updateRevision(bookRoot, index, revision, (current) => ({
      ...current,
      ...(patch.content ? { content: patch.content } : {}),
      ...(patch.formatReport ? { formatReport: patch.formatReport } : {}),
    }))
  }

  /**
   * Mark `index` as the new final. If a prior final existed, demote it to
   * 'superseded'. Both writes update their JSON files + the tracker.
   */
  /** Rename one revision. Labels are how the author finds a version again,
   *  so a blank one is rejected rather than stored. */
  renameRevision(bookRoot: string, index: number, revision: number, label: string): void {
    const trimmed = label.trim()
    if (trimmed.length === 0) {
      throw new Error('BookBibleDraftStore: 版本名不能为空')
    }
    this.updateRevision(bookRoot, index, revision, (current) => ({
      ...current,
      label: trimmed,
    }))
  }

  /**
   * Delete one revision permanently.
   *
   * Version numbers are identities, not positions: survivors keep their
   * numbers and the sequence is allowed to have holes. Every guard here exists
   * to stop a purge from destroying something the author cannot get back.
   */
  purgeRevision(bookRoot: string, index: number, revision: number): void {
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    const revisions = draft.revisions ?? []
    const target = revisions.find((current) => current.version === revision)
    if (!target) throw new Error(`BookBibleDraftStore: revision ${revision} not found`)

    if (revisions.length <= 1) {
      throw new Error('BookBibleDraftStore: 这是最后一版，无法清除')
    }
    if (draft.finalRevision === revision) {
      throw new Error('BookBibleDraftStore: 终稿版本无法清除，请先取消终稿再试')
    }
    // Unsaved edits live in the sidecar and are keyed to a base revision.
    // Purging that base would silently take them with it.
    const sidecar = this.readWorkingSidecar(bookRoot, index)
    if (sidecar && sidecar.baseRevision === revision) {
      throw new Error(
        'BookBibleDraftStore: 该版本上有未保存的草稿编辑，请先保存或放弃后再清除',
      )
    }

    const survivors = revisions.filter((current) => current.version !== revision)
    const newest = survivors[survivors.length - 1]!
    const activeRevision = draft.activeRevision === revision
      ? newest.version
      : draft.activeRevision ?? newest.version
    const activeRev = survivors.find((current) => current.version === activeRevision) ?? newest

    const revisionStates = { ...(draft.revisionStates ?? {}) }
    delete revisionStates[revision]

    const { revisionStates: _dropped, ...rest } = draft
    this.write(bookRoot, {
      ...rest,
      revisions: survivors,
      activeRevision: activeRev.version,
      architectOutput: attachRawResponse(
        editableContent(parseDraftContent(activeRev.content)),
        draft.rawResponse,
      ),
      auditReport: activeRev.auditReport ?? null,
      // Omit the key entirely when empty — exactOptionalPropertyTypes rejects
      // an explicit undefined here.
      ...(Object.keys(revisionStates).length > 0 ? { revisionStates } : {}),
    })
  }

  markFinal(bookRoot: string, index: number): void {
    const target = this.read(bookRoot, index)
    if (!target) throw new Error(`BookBibleDraftStore: draft ${index} not readable`)
    this.markRevisionFinal(bookRoot, index, target.activeRevision ?? 1)
  }

  /**
   * Delete a pending-status draft. Used by the bootstrap cycle rollback path
   * when cancel fires between Architect-write and Reviewer-call.
   * Strict status guard prevents accidental loss of audited / manual-edit /
   * final drafts.
   */
  deletePending(bookRoot: string, index: number): void {
    const draft = this.read(bookRoot, index)
    if (!draft) {
      throw new Error(`BookBibleDraftStore.deletePending: draft ${index} not found`)
    }
    if (draft.status !== 'pending') {
      throw new Error(
        `BookBibleDraftStore.deletePending: refuse to delete non-pending draft ${index} (status=${draft.status})`,
      )
    }

    // Remove the draft file (unlink, ignore if already gone).
    const draftPath = this.draftPathFor(bookRoot, index)
    if (existsSync(draftPath)) {
      // node:fs unlinkSync — import alongside existing imports
      unlinkSync(draftPath)
    }

    // Update the index: drop the entry. Rewind nextIndex only if `index === nextIndex - 1`
    // (the just-written latest); otherwise leave nextIndex alone to preserve monotonic invariant.
    const idx = this.list(bookRoot)
    const filtered = idx.drafts.filter((d) => d.index !== index)
    const newNextIndex = (index === idx.nextIndex - 1)
      ? index  // rewind: deleted entry was the latest
      : idx.nextIndex
    this.atomicWriteJson(this.indexPathFor(bookRoot), {
      drafts: filtered,
      finalIndex: idx.finalIndex,
      nextIndex: newNextIndex,
    } satisfies BookBibleDraftIndex)
  }

  // ─── Sidecar (streaming progress) ────────────────────────────────────

  createProgress(
    bookRoot: string,
    draftIndex: number,
    runId: string,
    foundationVersion: 1 | 2 = 1,
  ): DraftProgress {
    const now = new Date().toISOString()
    const progress: DraftProgress = foundationVersion === 2
      ? {
          schemaVersion: 2,
          runId,
          draftIndex,
          startedAt: now,
          updatedAt: now,
          sections: emptyProgressSectionsV2(),
          activeField: null,
          rawPartial: '',
          trimmedPartial: '',
        }
      : {
          runId,
          draftIndex,
          startedAt: now,
          updatedAt: now,
          sections: emptyProgressSectionsV1(),
          activeField: null,
          rawPartial: '',
          trimmedPartial: '',
        }
    this.atomicWriteJson(this.progressPathFor(bookRoot, draftIndex), progress)
    return progress
  }

  readProgress(bookRoot: string, draftIndex: number): DraftProgress | null {
    const path = this.progressPathFor(bookRoot, draftIndex)
    if (!existsSync(path)) return null
    try {
      return parseDraftProgress(JSON.parse(readFileSync(path, 'utf-8')))
    } catch {
      return null
    }
  }

  updateProgress(bookRoot: string, draftIndex: number, patch: DraftProgressPatch): void {
    const existing = this.readProgress(bookRoot, draftIndex)
    if (!existing) return
    const updated = parseDraftProgress({
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    })
    const path = this.progressPathFor(bookRoot, draftIndex)
    const tmp = `${path}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(tmp, `${JSON.stringify(updated, null, 2)}\n`, 'utf-8')
    renameSync(tmp, path)
  }

  foldProgress(bookRoot: string, draftIndex: number): void {
    const progress = this.readProgress(bookRoot, draftIndex)
    if (!progress) return
    const draft = this.read(bookRoot, draftIndex)
    if (!draft) return

    const incomplete: WorkshopSectionId[] = 'schemaVersion' in progress
      ? V2_WORKSHOP_SECTION_ORDER.filter(
          (field) => progress.sections[field].status !== 'complete',
        )
      : V1_WORKSHOP_SECTION_ORDER.filter(
          (field) => progress.sections[field].status !== 'complete',
        )
    if (incomplete.length > 0) {
      throw new Error(
        `foldProgress: refusing to fold - sections not complete: ${incomplete.join(', ')}`,
      )
    }

    if ('schemaVersion' in progress) {
      if (!progress.openingContract) {
        throw new Error('foldProgress: refusing to fold - opening contract is not complete')
      }
      const codexRaw = progress.sections.codexEntries.content
      let codexEntries: unknown
      try {
        codexEntries = JSON.parse(codexRaw)
      } catch {
        throw new Error('foldProgress: codexEntries is not valid JSON')
      }
      const architectOutput = FoundationDraftV2Schema.parse({
        schemaVersion: 2,
        ...(progress.synopsisCandidateSet
          ? { synopsis: progress.synopsisCandidateSet.candidates[0].text.trim() }
          : progress.synopsisSubmission
            ? { synopsis: progress.synopsisSubmission.text.trim() }
            : {}),
        opening_contract: progress.openingContract,
        story_frame: progress.sections.storyFrame.content,
        volume_map: progress.sections.volumeMap.content,
        codex_entries: codexEntries,
        pending_hooks: progress.sections.pendingHooks.content,
      })
      if (!isFoundationV2Content(draft.architectOutput)) {
        throw new Error('foldProgress: V2 progress cannot replace a V1 draft')
      }
      this.update(bookRoot, draftIndex, {
        architectOutput,
        ...(progress.synopsisCandidateSet
          ? { synopsisCandidates: progress.synopsisCandidateSet }
          : {}),
        ...(progress.synopsisWorkset
          ? { synopsisWorkset: progress.synopsisWorkset }
          : {}),
        status: 'pending',
      })
    } else {
      if (isFoundationV2Content(draft.architectOutput)) {
        throw new Error('foldProgress: V1 progress cannot replace a V2 draft')
      }
      this.update(bookRoot, draftIndex, {
        architectOutput: {
          storyFrame: progress.sections.storyFrame.content,
          volumeMap: progress.sections.volumeMap.content,
          roles: progress.sections.roles.content,
          bookRules: progress.sections.bookRules.content,
          pendingHooks: progress.sections.pendingHooks.content,
          ...(draft.architectOutput.rawResponse !== undefined
            ? { rawResponse: draft.architectOutput.rawResponse }
            : {}),
        },
        status: 'pending',
      })
    }

    this.deleteProgress(bookRoot, draftIndex)
  }

  reconcileOnStartup(bookRoot: string): number[] {
    const dir = join(bookRoot, '.swarm', 'bookbible-drafts')
    if (!existsSync(dir)) return []
    const stalled: number[] = []
    for (const file of readdirSync(dir)) {
      const match = file.match(/^draft-(\d+)\.progress\.json$/)
      if (!match) continue
      const index = parseInt(match[1]!, 10)
      stalled.push(index)
      this.updateProgress(bookRoot, index, { stalled: true })
    }
    return stalled.sort((a, b) => a - b)
  }

  deleteProgress(bookRoot: string, draftIndex: number): void {
    const path = this.progressPathFor(bookRoot, draftIndex)
    if (existsSync(path)) unlinkSync(path)
  }

  deleteGenerating(bookRoot: string, index: number): void {
    const draft = this.read(bookRoot, index)
    if (!draft) {
      throw new Error(`BookBibleDraftStore.deleteGenerating: draft ${index} not found`)
    }
    if (draft.status !== 'generating') {
      throw new Error(
        `BookBibleDraftStore.deleteGenerating: refuse to delete non-generating draft ${index} (status=${draft.status})`,
      )
    }

    this.deleteProgress(bookRoot, index)
    const draftPath = this.draftPathFor(bookRoot, index)
    if (existsSync(draftPath)) unlinkSync(draftPath)

    const idx = this.list(bookRoot)
    const filtered = idx.drafts.filter((d) => d.index !== index)
    const newNextIndex = (index === idx.nextIndex - 1) ? index : idx.nextIndex
    this.atomicWriteJson(this.indexPathFor(bookRoot), {
      drafts: filtered,
      finalIndex: idx.finalIndex,
      nextIndex: newNextIndex,
    } satisfies BookBibleDraftIndex)
  }

  // ─── Internals ────────────────────────────────────────────────────────

  private promoteFinalRevision(bookRoot: string, index: number, revision: number): void {
    const idx = this.list(bookRoot)
    if (!idx.drafts.some((d) => d.index === index)) {
      throw new Error(`BookBibleDraftStore: cannot markFinal - draft ${index} does not exist`)
    }

    if (idx.finalIndex !== null && idx.finalIndex !== index) {
      const prior = this.read(bookRoot, idx.finalIndex)
      if (prior) {
        const superseded = { ...prior }
        delete superseded.finalRevision
        this.atomicWriteJson(
          this.draftPathFor(bookRoot, idx.finalIndex),
          { ...superseded, status: 'superseded' as DraftStatus },
        )
      }
    }

    const target = this.read(bookRoot, index)
    if (!target) throw new Error(`BookBibleDraftStore: draft ${index} not readable`)
    this.atomicWriteJson(
      this.draftPathFor(bookRoot, index),
      { ...target, finalRevision: revision, status: 'final' as DraftStatus },
    )

    const updatedDrafts = idx.drafts.map((d) => ({
      ...d,
      status:
        d.index === index
          ? ('final' as DraftStatus)
          : d.index === idx.finalIndex && idx.finalIndex !== index
            ? ('superseded' as DraftStatus)
            : d.status,
    }))
    this.atomicWriteJson(this.indexPathFor(bookRoot), {
      drafts: updatedDrafts,
      finalIndex: index,
      nextIndex: idx.nextIndex,
    } satisfies BookBibleDraftIndex)
  }

  private progressPathFor(bookRoot: string, index: number): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', `draft-${index}.progress.json`)
  }

  private workingSidecarPathFor(bookRoot: string, index: number): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', `draft-${index}.working.json`)
  }

  private draftPathFor(bookRoot: string, index: number): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', `draft-${index}.json`)
  }

  /** Read canonical persisted draft state without progress or sidecar hydration. */
  private readStoredDraft(bookRoot: string, index: number): BookBibleDraft | null {
    const path = this.draftPathFor(bookRoot, index)
    if (!existsSync(path)) return null
    try {
      return normalizeBookBibleDraft(JSON.parse(readFileSync(path, 'utf-8')))
    } catch {
      return null
    }
  }

  private indexPathFor(bookRoot: string): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', 'index.json')
  }

  private atomicWriteJson(path: string, data: unknown): void {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
    renameSync(tmp, path)
  }

  private updateRevision(
    bookRoot: string,
    index: number,
    revision: number,
    updateRevision: (current: DraftRevision) => DraftRevision,
  ): void {
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    let found = false
    const revisions = (draft.revisions ?? []).map((current) => {
      if (current.version !== revision) return current
      found = true
      const next = updateRevision(current)
      const content = editableContent(parseDraftContent(next.content))
      assertSameFoundationVersion(editableContent(draft.architectOutput), content)
      return { ...next, content }
    })
    if (!found) throw new Error(`Revision ${revision} not found`)
    const activeRevision = draft.activeRevision ?? revision
    const activeRev = revisions.find((current) => current.version === activeRevision)
    this.write(bookRoot, {
      ...draft,
      revisions,
      ...(activeRev ? {
        architectOutput: attachRawResponse(activeRev.content, draft.rawResponse),
        auditReport: activeRev.auditReport ?? null,
        status: deriveStatus({
          revisions,
          activeRevision,
          finalRevision: draft.finalRevision,
          status: draft.status,
        }),
      } : {}),
    })
  }

  private withActiveRevisionPatch(
    draft: BookBibleDraft,
    patch: Partial<BookBibleDraft>,
  ): BookBibleDraft {
    const activeRevision = draft.activeRevision ?? 1
    const revisions = draft.revisions
    if (!revisions || revisions.length === 0) return draft
    if (patch.architectOutput == null && patch.auditReport === undefined) return draft

    const updatedRevisions = revisions.map((revision) => {
      if (revision.version !== activeRevision) return revision
      const patchedContent = patch.architectOutput
        ? editableContent(parseDraftContent(patch.architectOutput))
        : revision.content
      assertSameFoundationVersion(revision.content, patchedContent)
      const nextRevision: DraftRevision = {
        ...revision,
        content: patchedContent,
      }
      if (patch.auditReport !== undefined) {
        if (patch.auditReport) {
          nextRevision.auditReport = patch.auditReport
        } else {
          delete nextRevision.auditReport
        }
      }
      return nextRevision
    })

    return {
      ...draft,
      revisions: updatedRevisions,
      status: patch.status ?? deriveStatus({
        revisions: updatedRevisions,
        activeRevision,
        finalRevision: draft.finalRevision,
        status: draft.status,
      }),
    }
  }
}

// Module-level instance — mirrors existing SessionStore/UiStateStore pattern
export const bookBibleDraftStore = new BookBibleDraftStore()

function countOpenMarkers(draft: BookBibleDraft): number {
  const activeRevision = draft.activeRevision ?? 1
  const activeRev = draft.revisions?.find((revision) => revision.version === activeRevision)
  const issues = activeRev?.markerResult?.issues ?? []
  const states = draft.revisionStates?.[activeRevision]?.markerIssueStates ?? {}
  return issues.filter((issue) => states[issue.id] == null || states[issue.id] === 'open').length
}
