import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
  ArchitectOpeningContractSchema,
  OpeningContractAssessmentSchema,
  SynopsisStateSchema,
  activeSynopsisVersion,
  openingContractTasksForChapter,
  openingPromiseStatusAtLeast,
  type ArchitectOpeningContract,
  type OpeningContractAssessment,
  type OpeningContractTask,
  type SynopsisPhase,
  type SynopsisProposal,
  type SynopsisState,
  type SynopsisVersion,
  type SynopsisVersionSource,
} from '@muses/writing-contracts'

type JsonRecord = Record<string, unknown>

const PHASE_RANK: Readonly<Record<SynopsisPhase, number>> = {
  'pre-bible': 0,
  'pre-chapter-one': 1,
  canonical: 2,
}

export class SynopsisVersionConflictError extends Error {
  readonly expectedVersion: number
  readonly actualVersion: number

  constructor(expectedVersion: number, actualVersion: number) {
    super(
      `Synopsis version conflict: expected ${expectedVersion}, current ${actualVersion}`,
    )
    this.name = 'SynopsisVersionConflictError'
    this.expectedVersion = expectedVersion
    this.actualVersion = actualVersion
    Object.setPrototypeOf(this, SynopsisVersionConflictError.prototype)
  }
}

export class StaleSynopsisProposalError extends Error {
  readonly proposal: SynopsisProposal
  readonly currentVersion: number

  constructor(proposal: SynopsisProposal, currentVersion: number) {
    super(
      `Synopsis proposal ${proposal.id} is stale: based on ${proposal.baseVersion}, current ${currentVersion}`,
    )
    this.name = 'StaleSynopsisProposalError'
    this.proposal = proposal
    this.currentVersion = currentVersion
    Object.setPrototypeOf(this, StaleSynopsisProposalError.prototype)
  }
}

export interface SynopsisSnapshot {
  readonly text: string
  readonly state: SynopsisState
}

export interface SynopsisFilePlan extends SynopsisSnapshot {
  readonly path: '.swarm/book.json'
  readonly content: string
}

export interface AppendSynopsisVersionInput {
  readonly text: string
  readonly expectedVersion: number
  readonly source: Exclude<SynopsisVersionSource, 'restore'>
  readonly phase?: SynopsisPhase
  readonly createdAt?: string
  readonly draftIndex?: number
  readonly draftRevision?: number
}

export interface PublishSynopsisInput {
  readonly text: string
  readonly expectedVersion: number
  readonly source: 'author' | 'synopsis' | 'architect'
  readonly draftIndex: number
  readonly draftRevision: number
  readonly createdAt: string
  readonly openingContract: ArchitectOpeningContract
}

export interface FinalizeSynopsisInput {
  /** Used only when the independent version chain is truly empty (v0). */
  readonly fallbackText: string
  readonly expectedVersion: number
  readonly fallbackSource: 'author' | 'synopsis' | 'architect'
  readonly draftIndex: number
  readonly draftRevision: number
  readonly createdAt: string
  readonly openingContract: ArchitectOpeningContract
}

/**
 * Owns the compatibility invariant between `.swarm/book.json.synopsis` and
 * `synopsisState.activeVersion`. All mutations are OCC guarded.
 */
export class SynopsisStore {
  private readonly bookJsonPath: string

  constructor(private readonly bookRoot: string) {
    this.bookJsonPath = join(bookRoot, '.swarm', 'book.json')
  }

  read(fallbackPhase: SynopsisPhase = 'pre-bible'): SynopsisSnapshot {
    const bookJson = this.readBookJson()
    return snapshotFromBookJson(bookJson, fallbackPhase)
  }

  appendVersion(input: AppendSynopsisVersionInput): SynopsisSnapshot {
    const plan = this.planAppendVersion(input)
    this.writePlan(plan)
    return { text: plan.text, state: plan.state }
  }

  planPublish(input: PublishSynopsisInput): SynopsisFilePlan {
    if (input.text.trim().length === 0) {
      throw new Error('A non-empty synopsis is required to finalize BookBible')
    }
    const plan = this.planAppendVersion({
      text: input.text.trim(),
      expectedVersion: input.expectedVersion,
      source: input.source,
      phase: 'pre-chapter-one',
      createdAt: input.createdAt,
      draftIndex: input.draftIndex,
      draftRevision: input.draftRevision,
    })
    const definition = ArchitectOpeningContractSchema.parse(input.openingContract)
    const state = SynopsisStateSchema.parse({
      ...plan.state,
      openingContract: {
        schemaVersion: 1,
        architectDraftIndex: input.draftIndex,
        architectRevision: input.draftRevision,
        publishedWithSynopsisVersion: plan.state.activeVersion,
        definition,
        progress: definition.promises.map((promise) => ({
          promiseId: promise.id,
          status: 'pending' as const,
        })),
        deviations: [],
      },
    })
    const plannedBookJson = JSON.parse(plan.content) as JsonRecord
    const nextBookJson = withSynopsisState(plannedBookJson, plan.text, state)
    return {
      path: plan.path,
      content: `${JSON.stringify(nextBookJson, null, 2)}\n`,
      text: plan.text,
      state,
    }
  }

  /**
   * Bind Book Bible finalization to the current independent synopsis. The
   * draft text is only a compatibility fallback for an empty store; an author
   * version already saved through OCC remains byte-for-byte authoritative.
   */
  planFinalize(input: FinalizeSynopsisInput): SynopsisFilePlan {
    const bookJson = this.readBookJson()
    const current = snapshotFromBookJson(bookJson, 'pre-bible')
    assertExpectedVersion(current.state, input.expectedVersion)

    const hasIndependentVersion = current.state.activeVersion !== 0
    const fallbackText = input.fallbackText.trim()
    if (hasIndependentVersion && current.text.trim().length === 0) {
      throw new Error('A non-empty synopsis is required to finalize BookBible')
    }
    if (!hasIndependentVersion && fallbackText.length === 0) {
      throw new Error('A non-empty synopsis is required to finalize BookBible')
    }

    const text = hasIndependentVersion ? current.text : fallbackText
    const versionedState = hasIndependentVersion
      ? current.state
      : appendVersionToState(current.state, {
          text,
          source: input.fallbackSource,
          createdAt: input.createdAt,
          baseVersion: current.state.activeVersion,
          draftIndex: input.draftIndex,
          draftRevision: input.draftRevision,
        })
    const synopsisState = withMinimumPhase(versionedState, 'pre-chapter-one')
    const definition = ArchitectOpeningContractSchema.parse(input.openingContract)
    const state = SynopsisStateSchema.parse({
      ...synopsisState,
      openingContract: {
        schemaVersion: 1,
        architectDraftIndex: input.draftIndex,
        architectRevision: input.draftRevision,
        publishedWithSynopsisVersion: synopsisState.activeVersion,
        definition,
        progress: definition.promises.map((promise) => ({
          promiseId: promise.id,
          status: 'pending' as const,
        })),
        deviations: [],
      },
    })
    const nextBookJson = withSynopsisState(bookJson, text, state)
    return {
      path: '.swarm/book.json',
      content: `${JSON.stringify(nextBookJson, null, 2)}\n`,
      text,
      state,
    }
  }

  openingTasksForChapter(chapter: number): readonly OpeningContractTask[] {
    return openingContractTasksForChapter(
      this.read(chapter >= 1 ? 'canonical' : 'pre-chapter-one').state.openingContract,
      chapter,
    )
  }

  /**
   * Persist cumulative proof only after a chapter is accepted. Status never
   * moves backwards; forced acceptance records a deviation but deliberately
   * leaves unfulfilled promises pending so they remain overdue next chapter.
   */
  recordOpeningContractChapter(input: {
    readonly chapter: number
    readonly expectedSynopsisVersion: number
    readonly assessments: readonly OpeningContractAssessment[]
    readonly forcedAcceptPromiseIds?: readonly string[]
    readonly createdAt?: string
  }): SynopsisSnapshot {
    const bookJson = this.readBookJson()
    const current = snapshotFromBookJson(bookJson, 'canonical')
    assertExpectedVersion(current.state, input.expectedSynopsisVersion)
    const contract = current.state.openingContract
    if (!contract) return current

    const assessments = input.assessments.map((assessment) =>
      OpeningContractAssessmentSchema.parse(assessment),
    )
    const byId = new Map(assessments.map((assessment) => [assessment.promiseId, assessment]))
    const promiseIds = new Set(contract.definition.promises.map((promise) => promise.id))
    for (const assessment of assessments) {
      if (!promiseIds.has(assessment.promiseId)) {
        throw new Error(
          `Opening contract assessment references unknown promise ${assessment.promiseId}`,
        )
      }
    }

    const progress = contract.progress.map((item) => {
      const assessment = byId.get(item.promiseId)
      if (!assessment || !openingPromiseStatusAtLeast(assessment.status, item.status)) {
        return item
      }
      return {
        promiseId: item.promiseId,
        status: assessment.status,
        lastUpdatedChapter: input.chapter,
        ...(assessment.evidence
          ? { evidence: assessment.evidence }
          : item.evidence
            ? { evidence: item.evidence }
            : {}),
      }
    })
    const forced = [...new Set(input.forcedAcceptPromiseIds ?? [])].filter((id) =>
      promiseIds.has(id),
    )
    const normalizedForced = [...forced].sort()
    const deviationAlreadyRecorded = contract.deviations.some((deviation) =>
      deviation.chapter === input.chapter
      && [...deviation.promiseIds].sort().join('\u0000')
        === normalizedForced.join('\u0000'),
    )
    const state = SynopsisStateSchema.parse({
      ...current.state,
      openingContract: {
        ...contract,
        progress,
        deviations: forced.length > 0 && !deviationAlreadyRecorded
          ? [
              ...contract.deviations,
              {
                chapter: input.chapter,
                promiseIds: forced,
                reason: 'forced-accept' as const,
                createdAt: input.createdAt ?? new Date().toISOString(),
              },
            ]
          : contract.deviations,
      },
    })
    this.writeBookJson(withSynopsisState(bookJson, current.text, state))
    return { text: current.text, state }
  }

  createProposal(input: {
    readonly id?: string
    readonly text: string
    readonly baseVersion: number
    readonly draftIndex: number
    readonly draftRevision: number
    readonly createdAt?: string
  }): SynopsisProposal {
    const text = input.text.trim()
    if (text.length === 0) {
      throw new Error('Synopsis proposal text must not be empty')
    }
    const bookJson = this.readBookJson()
    const current = snapshotFromBookJson(bookJson, 'canonical')
    if (current.state.phase !== 'canonical') {
      throw new Error('Synopsis proposals are only available in canonical phase')
    }
    if (input.baseVersion !== current.state.activeVersion) {
      throw new SynopsisVersionConflictError(
        input.baseVersion,
        current.state.activeVersion,
      )
    }
    const proposal: SynopsisProposal = {
      id: input.id ?? randomUUID(),
      text,
      baseVersion: input.baseVersion,
      createdAt: input.createdAt ?? new Date().toISOString(),
      draftIndex: input.draftIndex,
      draftRevision: input.draftRevision,
      coverageValidated: true,
    }
    const existing = current.state.pendingProposals.find(
      (candidate) => candidate.id === proposal.id,
    )
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(proposal)) {
        throw new Error(`Synopsis proposal id collision: ${proposal.id}`)
      }
      return existing
    }
    const state = SynopsisStateSchema.parse({
      ...current.state,
      pendingProposals: [...current.state.pendingProposals, proposal],
    })
    this.writeBookJson(withSynopsisState(bookJson, current.text, state))
    return proposal
  }

  acceptProposal(input: {
    readonly proposalId: string
    readonly expectedVersion: number
    readonly allowRebase?: boolean
    readonly createdAt?: string
  }): SynopsisSnapshot {
    const bookJson = this.readBookJson()
    const current = snapshotFromBookJson(bookJson, 'canonical')
    assertExpectedVersion(current.state, input.expectedVersion)
    const proposal = current.state.pendingProposals.find(
      (candidate) => candidate.id === input.proposalId,
    )
    if (!proposal) {
      throw new Error(`Synopsis proposal not found: ${input.proposalId}`)
    }
    if (
      proposal.baseVersion !== current.state.activeVersion
      && input.allowRebase !== true
    ) {
      throw new StaleSynopsisProposalError(proposal, current.state.activeVersion)
    }
    const next = appendVersionToState(current.state, {
      text: proposal.text,
      source: 'synopsis',
      createdAt: input.createdAt ?? new Date().toISOString(),
      baseVersion: current.state.activeVersion,
      draftIndex: proposal.draftIndex,
      draftRevision: proposal.draftRevision,
    })
    const state = SynopsisStateSchema.parse({
      ...next,
      pendingProposals: next.pendingProposals.filter(
        (candidate) => candidate.id !== proposal.id,
      ),
    })
    this.writeBookJson(withSynopsisState(bookJson, proposal.text, state))
    return { text: proposal.text, state }
  }

  restoreVersion(input: {
    readonly version: number
    readonly expectedVersion: number
    readonly createdAt?: string
  }): SynopsisSnapshot {
    const bookJson = this.readBookJson()
    const current = snapshotFromBookJson(bookJson, 'pre-bible')
    assertExpectedVersion(current.state, input.expectedVersion)
    const restored = current.state.versions.find(
      (version) => version.version === input.version,
    )
    if (!restored) {
      throw new Error(`Synopsis version not found: ${input.version}`)
    }
    const state = appendVersionToState(current.state, {
      text: restored.text,
      source: 'restore',
      createdAt: input.createdAt ?? new Date().toISOString(),
      baseVersion: current.state.activeVersion,
      restoredFromVersion: restored.version,
    })
    this.writeBookJson(withSynopsisState(bookJson, restored.text, state))
    return { text: restored.text, state }
  }

  advanceToCanonical(input: {
    readonly expectedVersion: number
    readonly createdAt?: string
  }): SynopsisSnapshot {
    const bookJson = this.readBookJson()
    const current = snapshotFromBookJson(bookJson, 'pre-chapter-one')
    assertExpectedVersion(current.state, input.expectedVersion)
    if (current.text.trim().length === 0) {
      throw new Error('A non-empty finalized synopsis is required before Chapter 1')
    }
    const state = SynopsisStateSchema.parse({
      ...current.state,
      phase: 'canonical',
    })
    this.writeBookJson(withSynopsisState(bookJson, current.text, state))
    return { text: current.text, state }
  }

  private planAppendVersion(input: AppendSynopsisVersionInput): SynopsisFilePlan {
    const bookJson = this.readBookJson()
    const current = snapshotFromBookJson(bookJson, input.phase ?? 'pre-bible')
    assertExpectedVersion(current.state, input.expectedVersion)
    const phasedState = withMinimumPhase(
      current.state,
      input.phase ?? current.state.phase,
    )
    if (phasedState.phase !== 'pre-bible' && input.text.trim().length === 0) {
      throw new Error('A non-empty synopsis is required after BookBible finalization')
    }
    const state = appendVersionToState(
      phasedState,
      {
        text: input.text,
        source: input.source,
        createdAt: input.createdAt ?? new Date().toISOString(),
        baseVersion: current.state.activeVersion,
        ...(input.draftIndex !== undefined ? { draftIndex: input.draftIndex } : {}),
        ...(input.draftRevision !== undefined
          ? { draftRevision: input.draftRevision }
          : {}),
      },
    )
    const nextBookJson = withSynopsisState(bookJson, input.text, state)
    return {
      path: '.swarm/book.json',
      content: `${JSON.stringify(nextBookJson, null, 2)}\n`,
      text: input.text,
      state,
    }
  }

  private readBookJson(): JsonRecord {
    const parsed = JSON.parse(readFileSync(this.bookJsonPath, 'utf-8')) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(`Invalid book.json at ${this.bookJsonPath}`)
    }
    return parsed as JsonRecord
  }

  private writePlan(plan: SynopsisFilePlan): void {
    this.writeRaw(plan.content)
  }

  private writeBookJson(bookJson: JsonRecord): void {
    this.writeRaw(`${JSON.stringify(bookJson, null, 2)}\n`)
  }

  private writeRaw(content: string): void {
    mkdirSync(dirname(this.bookJsonPath), { recursive: true })
    const tmp = `${this.bookJsonPath}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, content, 'utf-8')
    renameSync(tmp, this.bookJsonPath)
  }
}

function snapshotFromBookJson(
  bookJson: JsonRecord,
  fallbackPhase: SynopsisPhase,
): SynopsisSnapshot {
  const rawSynopsis = bookJson.synopsis
  if (rawSynopsis !== undefined && typeof rawSynopsis !== 'string') {
    throw new Error('book.json synopsis must be a string')
  }
  const synopsis = rawSynopsis ?? ''
  let state: SynopsisState
  if (bookJson.synopsisState === undefined) {
    const createdAt = typeof bookJson.createdAt === 'string'
      ? bookJson.createdAt
      : '1970-01-01T00:00:00.000Z'
    state = SynopsisStateSchema.parse({
      schemaVersion: 1,
      phase: fallbackPhase,
      activeVersion: synopsis.length > 0 ? 1 : 0,
      versions: synopsis.length > 0
        ? [{
            version: 1,
            text: synopsis,
            source: 'legacy',
            createdAt,
          }]
        : [],
      pendingProposals: [],
    })
  } else {
    state = withMinimumPhase(
      SynopsisStateSchema.parse(bookJson.synopsisState),
      fallbackPhase,
    )
    const active = activeSynopsisVersion(state)
    const activeText = active?.text ?? ''
    if (activeText !== synopsis) {
      throw new Error(
        'book.json synopsis and synopsisState.activeVersion disagree',
      )
    }
  }
  return { text: synopsis, state }
}

function appendVersionToState(
  state: SynopsisState,
  version: Omit<SynopsisVersion, 'version'>,
): SynopsisState {
  const nextVersion = state.versions.reduce(
    (highest, item) => Math.max(highest, item.version),
    0,
  ) + 1
  return SynopsisStateSchema.parse({
    ...state,
    activeVersion: nextVersion,
    versions: [...state.versions, { version: nextVersion, ...version }],
  })
}

function assertExpectedVersion(
  state: SynopsisState,
  expectedVersion: number,
): void {
  if (state.activeVersion !== expectedVersion) {
    throw new SynopsisVersionConflictError(
      expectedVersion,
      state.activeVersion,
    )
  }
}

function withMinimumPhase(
  state: SynopsisState,
  minimum: SynopsisPhase,
): SynopsisState {
  return PHASE_RANK[state.phase] >= PHASE_RANK[minimum]
    ? state
    : SynopsisStateSchema.parse({ ...state, phase: minimum })
}

function withSynopsisState(
  bookJson: JsonRecord,
  synopsis: string,
  state: SynopsisState,
): JsonRecord {
  return {
    ...bookJson,
    synopsis,
    synopsisState: SynopsisStateSchema.parse(state),
  }
}
