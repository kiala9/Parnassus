import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  AgentRegistry,
  AgentBundleStoreBoundaryV0,
  BookTransactionCoordinator,
  BookTransactionManifestStore,
  ChapterSpecV0Error,
  ChapterContentVersionStore,
  CodexStore,
  CodexProposalStore,
  CodexAutoJournalStore,
  DecisionsLog,
  EventBus,
  EditProposalStore,
  ensureLegacyCodexMigration,
  executeAuthorCodexTransaction,
  FileSystemArchiveStore,
  FileSystemSnapshotStore,
  FsDraftStore,
  FsRunArchiveStore,
  hydrateRuntimeState,
  OutlineSnapshotStore,
  Pipeline,
  Router,
  buildValidationSupportRegistryEnvelopeV0,
  buildMinimalWriterContextInputV0,
  ContentCasStoreBoundaryV0,
  ExecutionManifestStoreBoundaryV0,
  FileSystemAgentBundleStoreBackendV0,
  FileSystemContentCasBackendV0,
  FileSystemExecutionManifestStoreBackendV0,
  FileSystemChapterSpecAuthorityReaderV0,
  frozenResolvedRouteTokenV0,
  validationContextStoreCodecV0,
  validationPlanStoreCodecV0,
  verifyValidationContextEnvelopeV0,
  verifyValidationPlanEnvelopeV0,
  sha256CanonicalJson,
  surfaceProjectionRegistrySnapshotV0,
  type AgentHandler,
  type EnsureLegacyCodexMigrationResult,
  type ExecuteAuthorCodexTransactionResult,
  type JsonValue,
  type PipelineChapterSpecRuntimeDependenciesV0,
  type PipelineAcceptedChapterSpecAuthorityRecordV0,
  type PipelineWriterContextRuntimeFactoryV0,
  type PipelineWriterContextMaterializerDependenciesV0,
  type FrozenWriterContextMaterializationInputV0,
  type VerifiedReadyWriterContextV0,
  type RuntimeOwnedAuditorVerifierCapabilityV0,
  type RuntimeOwnedReviserVerifierCapabilityV0,
  type RunArchiveStore,
} from '@muses/writing-core'
import {
  SynopsisStateSchema,
  ChapterSpecArtifactV2Schema,
  PLANNING_CATALOG_MAX_UTF8_BYTES_V0,
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0,
  PlanningCatalogSurfaceTextV0Schema,
  PlanningCatalogStableIdV0Schema,
  PlanningCatalogNormalizationLimitV0Error,
  ValidationContextEnvelopeV0Schema,
  ValidationPlanEnvelopeSchema,
  activeSynopsisVersion,
  isBlankBook,
  emptyRuntimeState,
  normalizePlanningCatalogSurfaceV0,
  planningCatalogRawAliasesLimitV0,
  planningCatalogUtf8BytesV0,
  type CodexUseProfile,
  type CodexKind,
  type CodexEntry,
  type RevisionRef,
  type RuntimeState,
  type Sha256,
  type SynopsisPhase,
  type SynopsisState,
  type ValidationSupportRegistryEnvelopeV0,
} from '@muses/writing-contracts'
import {
  AuthorCodexBookMismatchError,
  commitAuthorCodexTransactionWith,
  type AuthorCodexCommitInput,
  type AuthorCodexCommitStores,
} from './author-codex-commit'
import * as writingAgents from '@muses/writing-agents'
import type { FoundationContractV1 } from '@muses/writing-agents'
import { bookBibleDraftStore, type BookBibleDraftContent } from '../sessions/bookbible-draft-store'
import {
  ArchitectAgent,
  AuditorAgent,
  ComposerAgent,
  ConsolidatorAgent,
  ExtractorAgent,
  MarkerAgent,
  PlannerAgent,
  ReconcilerAgent,
  ReviserAgent,
  SynopsisAgent,
  WriterAgent,
} from '@muses/writing-agents'
import type {
  BookSummary,
  FoundationBriefBookRef,
  IpcRequest,
} from '../../shared/ipc-contract'
import { providerStore } from '../providers/provider-store'
import { setLogsTailRoot } from '../ipc/logs-tail'
import {
  PipelineHost,
  type BookGenerationReadiness,
} from '../pipeline-host'
import { isFoundationV2Content } from '../../shared/bookbible-draft-content.js'
import { FOUNDATION_ANCHOR_KEYS } from '../../shared/session'
import { SynopsisStore } from './synopsis-store'

/** Host readiness while cache-hit ensure has not yet finished. */
const MIGRATION_PENDING_READINESS: BookGenerationReadiness = {
  status: 'blocked',
  blockers: [
    {
      code: 'migration_pending',
      message: 'Legacy Codex migration ensure is pending',
    },
  ],
}

const CHAPTER_SPEC_CODEX_PROFILES: Readonly<Record<CodexKind, readonly CodexUseProfile[]>> = {
  character: ['MENTION', 'PARTICIPATE', 'OPERATE', 'CONSTRAIN', 'FORESHADOW', 'REVEAL'],
  hook: ['MENTION', 'CONSTRAIN', 'FORESHADOW', 'REVEAL'],
  secret: ['MENTION', 'CONSTRAIN', 'FORESHADOW', 'REVEAL'],
  world_rule: ['CONSTRAIN'],
  cheat: ['MENTION', 'OPERATE', 'CONSTRAIN', 'REVEAL'],
  glossary: ['MENTION', 'CONSTRAIN'],
}

function compareChapterSpecCatalogText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function normalizeChapterSpecCatalogSurface(value: string): string {
  if (new TextEncoder().encode(value).byteLength > PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0) {
    throw new ChapterSpecV0Error(
      'CONTEXT_WORK_LIMIT',
      `BookManager ChapterSpec catalog surface exceeds ${PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0} raw UTF-8 bytes`,
    )
  }
  const raw = PlanningCatalogSurfaceTextV0Schema.safeParse(value)
  if (!raw.success) {
    throw new ChapterSpecV0Error(
      'INCOMPLETE_CONTEXT_CONTRACT',
      'BookManager ChapterSpec catalog surface is not safe canonical source text',
    )
  }
  let normalized: string
  try {
    normalized = normalizePlanningCatalogSurfaceV0(value, {
      maxInputCodePoints: PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0,
      maxOutputUtf8Bytes: PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0,
    })
  } catch (error) {
    if (!(error instanceof PlanningCatalogNormalizationLimitV0Error)) throw error
    throw new ChapterSpecV0Error('CONTEXT_WORK_LIMIT', error.message)
  }
  if (normalized.length === 0) {
    throw new ChapterSpecV0Error(
      'INCOMPLETE_CONTEXT_CONTRACT',
      'BookManager ChapterSpec catalog surfaces must not normalize to empty text',
    )
  }
  if (new TextEncoder().encode(normalized).byteLength > PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0) {
    throw new ChapterSpecV0Error(
      'CONTEXT_WORK_LIMIT',
      `BookManager normalized ChapterSpec catalog surface exceeds ${PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0} UTF-8 bytes`,
    )
  }
  return normalized
}

function assertChapterSpecCatalogStableId(value: string, label: string): void {
  if (PlanningCatalogStableIdV0Schema.safeParse(value).success) return
  const code = new TextEncoder().encode(value).byteLength > PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0
    ? 'CONTEXT_WORK_LIMIT'
    : 'INCOMPLETE_CONTEXT_CONTRACT'
  throw new ChapterSpecV0Error(code, `BookManager ChapterSpec ${label} is not a stable ID`)
}

function chapterSpecCatalogAliases(canonicalName: string, aliases: readonly string[]): string[] {
  const rawLimit = planningCatalogRawAliasesLimitV0(aliases)
  if (rawLimit !== null) {
    throw new ChapterSpecV0Error(
      'CONTEXT_WORK_LIMIT',
      `BookManager ChapterSpec raw aliases exceed the ${rawLimit.toLowerCase()} work limit`,
    )
  }
  return [...new Set(aliases
    .map(normalizeChapterSpecCatalogSurface)
    .filter((alias) => alias !== canonicalName))]
    .sort(compareChapterSpecCatalogText)
}

function chapterSpecRuntimeHash(value: unknown): Sha256 {
  return sha256CanonicalJson(
    JSON.parse(JSON.stringify(value)) as JsonValue,
  )
}

function chapterSpecRevision(input: {
  readonly authority: string
  readonly artifactId: string
  readonly revision: string
  readonly payload: unknown
}): RevisionRef {
  return {
    authority: input.authority,
    artifactId: input.artifactId,
    revision: input.revision,
    contentHash: chapterSpecRuntimeHash(input.payload),
  }
}

/**
 * BookManager-owned ChapterSpec authorities. Every pin is derived from the
 * retained stores used by this exact Pipeline instance; Planner output supplies
 * only selectors and candidate data, never hashes, revisions, or authority roots.
 */
function createChapterSpecRuntimeDependencies(input: {
  readonly rootDir: string
  readonly bookId: string
  readonly codexStore: CodexStore
  readonly snapshotStore: FileSystemSnapshotStore
  readonly initialState: RuntimeState
}): PipelineChapterSpecRuntimeDependenciesV0 {
  const authorityPrefix = `book-manager:${input.bookId}:chapter-spec`
  const synopsisStore = new SynopsisStore(input.rootDir)
  const writerRuntimeRoot = path.join(input.rootDir, '.muses', 'runtime', 'writer-context-v0')
  const authorityReader = new FileSystemChapterSpecAuthorityReaderV0(writerRuntimeRoot)
  const loadAcceptedAuthorityRecords = (): PipelineAcceptedChapterSpecAuthorityRecordV0[] => {
    const records: PipelineAcceptedChapterSpecAuthorityRecordV0[] = []
    for (const head of authorityReader.listHeads(input.bookId)) {
      const result = authorityReader.readAcceptedAuthority(head.operationKey) as { state: 'ABSENT' } | { state: 'PRESENT'; value: unknown }
      if (result.state !== 'PRESENT') throw Object.assign(new Error('CONTEXT_HASH_MISMATCH: accepted ChapterSpec head record is missing'), { code: 'CONTEXT_HASH_MISMATCH' })
      const rawRecord = result.value !== null && typeof result.value === 'object'
        ? result.value as Partial<PipelineAcceptedChapterSpecAuthorityRecordV0>
        : undefined
      const parsedArtifact = ChapterSpecArtifactV2Schema.safeParse(rawRecord?.artifact)
      if (rawRecord === undefined || typeof rawRecord.operationKey !== 'string' || !parsedArtifact.success) {
        throw Object.assign(new Error('CONTEXT_HASH_MISMATCH: accepted ChapterSpec head record is malformed'), { code: 'CONTEXT_HASH_MISMATCH' })
      }
      const record = { ...rawRecord, artifact: parsedArtifact.data } as PipelineAcceptedChapterSpecAuthorityRecordV0
      if (record.operationKey !== head.operationKey || record.artifact.spec.chapterId !== head.chapterId || record.artifact.revision.revision !== `r${head.revisionNumber}`) {
        throw Object.assign(new Error('CONTRACT_EDGE_MISMATCH: accepted ChapterSpec head targets the wrong authority record'), { code: 'CONTRACT_EDGE_MISMATCH' })
      }
      records.push(record)
    }
    return records
  }
  const issued = new Map<string, {
    readonly artifactId: string
    readonly authority: string
    readonly revisionNumber: number
    readonly contentHash: Sha256
  }>()
  const prepared = new Map<string, {
    readonly chapterId: string
    readonly artifactId: string
    readonly authority: string
    readonly revisionNumber: number
    readonly expectedHeadRevision: RevisionRef | null
  }>()
  const hydrateIssued = (): void => {
    for (const record of loadAcceptedAuthorityRecords()) {
      const artifact = record !== null && typeof record === 'object'
        ? (record as { readonly artifact?: unknown }).artifact
        : undefined
      if (artifact === null || typeof artifact !== 'object') {
        throw Object.assign(new Error('CONTEXT_HASH_MISMATCH: persisted ChapterSpec authority is malformed'), { code: 'CONTEXT_HASH_MISMATCH' })
      }
      const parsedArtifact = ChapterSpecArtifactV2Schema.safeParse(artifact)
      if (!parsedArtifact.success) {
        throw Object.assign(new Error('CONTEXT_HASH_MISMATCH: persisted ChapterSpec artifact is invalid'), { code: 'CONTEXT_HASH_MISMATCH' })
      }
      const typedArtifact = parsedArtifact.data
      const match = /^r([1-9][0-9]*)$/.exec(typedArtifact.revision?.revision ?? '')
      if (match === null) throw Object.assign(new Error('CONTEXT_HASH_MISMATCH: persisted ChapterSpec revision is invalid'), { code: 'CONTEXT_HASH_MISMATCH' })
      const revisionNumber = Number.parseInt(match[1]!, 10)
      const current = issued.get(typedArtifact.spec.chapterId)
      if (current !== undefined && (
        current.artifactId !== typedArtifact.artifactId
        || current.authority !== typedArtifact.revision.authority
      )) throw Object.assign(new Error('CONTEXT_HASH_MISMATCH: persisted ChapterSpec revision chain crossed authority'), { code: 'CONTEXT_HASH_MISMATCH' })
      if (current === undefined || revisionNumber > current.revisionNumber) {
        issued.set(typedArtifact.spec.chapterId, {
          artifactId: typedArtifact.artifactId,
          authority: typedArtifact.revision.authority,
          revisionNumber,
          contentHash: typedArtifact.revision.contentHash,
        })
      }
    }
  }
  hydrateIssued()
  const executableRegistry = surfaceProjectionRegistrySnapshotV0()
  const supportRegistry = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: executableRegistry.registryVersion,
    claimSchemas: executableRegistry.entries.map((entry) => ({
      claimSchemaId: entry.claimSchemaId,
      claimSchemaVersion: entry.claimSchemaVersion,
    })),
    claimMatchers: executableRegistry.entries.map((entry) => ({
      claimSchemaId: entry.claimSchemaId,
      claimSchemaVersion: entry.claimSchemaVersion,
      matcherVersion: entry.matcherVersion,
      matcherKinds: [entry.matcherKind],
    })),
    expectedStateDeltaSchemas: executableRegistry.entries.map((entry) => ({
      schemaId: entry.deltaSchemaId,
      schemaVersion: entry.deltaSchemaVersion,
    })),
  })

  function activeCodexEntries(): CodexEntry[] {
    return input.codexStore.list()
      .filter((entry) => entry.status === 'active')
      .sort((left, right) => compareChapterSpecCatalogText(left.id, right.id))
  }

  const dependencies: PipelineChapterSpecRuntimeDependenciesV0 = {
    detectorId: 'book-manager-codex-surface-detector',
    detectorVersion: 'v2',
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    pinPlanningCatalog: (request) => {
      const entities = activeCodexEntries().map((entry) => {
        assertChapterSpecCatalogStableId(entry.id, 'entity ID')
        const canonicalName = normalizeChapterSpecCatalogSurface(entry.name)
        return {
          entityId: entry.id,
          canonicalName,
          aliases: chapterSpecCatalogAliases(canonicalName, entry.aliases),
          kind: entry.kind,
          supportedProfiles: [...CHAPTER_SPEC_CODEX_PROFILES[entry.kind]].sort(compareChapterSpecCatalogText),
        }
      })
      const synopsis = synopsisStore.read(request.chapterNumber >= 1 ? 'canonical' : 'pre-chapter-one')
      const opening = synopsis.state.openingContract
      const openingContracts = (opening?.definition.promises ?? [])
        .map((promise) => {
          assertChapterSpecCatalogStableId(promise.id, 'opening contract ID')
          return {
            openingContractId: promise.id,
            revision: chapterSpecRevision({
              authority: `${authorityPrefix}:opening-contract`,
              artifactId: promise.id,
              revision: `architect:${opening!.architectRevision}`,
              payload: {
                architectDraftIndex: opening!.architectDraftIndex,
                architectRevision: opening!.architectRevision,
                publishedWithSynopsisVersion: opening!.publishedWithSynopsisVersion,
                promise,
              },
            }),
          }
        })
        .sort((left, right) => compareChapterSpecCatalogText(left.openingContractId, right.openingContractId))
      const payload = {
        normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
        entities,
        openingContracts,
      }
      if (planningCatalogUtf8BytesV0(payload) > PLANNING_CATALOG_MAX_UTF8_BYTES_V0) {
        throw new ChapterSpecV0Error(
          'CONTEXT_WORK_LIMIT',
          `BookManager ChapterSpec catalog exceeds ${PLANNING_CATALOG_MAX_UTF8_BYTES_V0} aggregate UTF-8 bytes`,
        )
      }
      const catalogHash = chapterSpecRuntimeHash(payload)
      return {
        planningCatalogSnapshotId: `planning-catalog:${catalogHash}`,
        revision: chapterSpecRevision({
          authority: `${authorityPrefix}:planning-catalog`,
          artifactId: `planning-catalog:${input.bookId}`,
          revision: catalogHash,
          payload,
        }),
        ...payload,
      }
    },
    pinPlanningInputSnapshot: (request) => {
      const latest = input.snapshotStore.list().at(-1)
      const payload = latest === undefined
        ? { chapter: 0, truth: input.initialState, codex: activeCodexEntries() }
        : { chapter: latest.chapter, truth: latest.truth, codex: activeCodexEntries() }
      const contentHash = chapterSpecRuntimeHash(payload)
      return {
        authority: `${authorityPrefix}:planning-input`,
        artifactId: `planning-input:${input.bookId}`,
        revision: `chapter:${latest?.chapter ?? 0}:${contentHash}`,
        contentHash,
      }
    },
    pinValidationSupportRegistry: () =>
      structuredClone(supportRegistry) as ValidationSupportRegistryEnvelopeV0,
    detectUnboundMentions: ({ candidate, plannerMemoArtifact, planningCatalog }) => {
      const boundEntityIds = new Set(candidate.codexUses.map((use) => use.entityId))
      const mentions: Array<{ mentionId: string; detectedSurfaceHash: Sha256 }> = []
      let normalizedMemo: string
      try {
        normalizedMemo = normalizePlanningCatalogSurfaceV0(plannerMemoArtifact.memoText)
      } catch (error) {
        if (!(error instanceof PlanningCatalogNormalizationLimitV0Error)) throw error
        throw new ChapterSpecV0Error('CONTEXT_WORK_LIMIT', error.message)
      }
      for (const entity of planningCatalog.entities) {
        if (boundEntityIds.has(entity.entityId)) continue
        const surface = [entity.canonicalName, ...entity.aliases]
          .filter((value) => value.trim().length >= 2)
          .find((value) => normalizedMemo.includes(value))
        if (surface === undefined) continue
        mentions.push({
          mentionId: `codex:${entity.entityId}`,
          detectedSurfaceHash: chapterSpecRuntimeHash({
            entityId: entity.entityId,
            kind: entity.kind,
            surface,
            memoUtf8Hash: plannerMemoArtifact.memoUtf8Hash,
          }),
        })
      }
      return mentions
    },
    prepareRevision: (request) => {
      hydrateIssued()
      const current = issued.get(request.chapterId)
      const expected = request.expectedHeadRevision
      if (
        (current === undefined && expected !== null)
        || (current !== undefined && (
          expected === null
          || expected.authority !== current.authority
          || expected.artifactId !== current.artifactId
          || expected.revision !== `r${current.revisionNumber}`
          || expected.contentHash !== current.contentHash
        ))
      ) {
        throw new Error(`BookManager ChapterSpec OCC conflict for ${request.chapterId}`)
      }
      const authority = `${authorityPrefix}:revision`
      const artifactId = current?.artifactId ?? `chapter-spec:${input.bookId}:${request.chapterId}`
      const revisionNumber = (current?.revisionNumber ?? 0) + 1
      const commitToken = randomUUID()
      prepared.set(commitToken, {
        chapterId: request.chapterId,
        artifactId,
        authority,
        revisionNumber,
        expectedHeadRevision: structuredClone(expected),
      })
      return {
        commitToken,
        runtimeArtifactId: artifactId,
        runtimeStampedAt: new Date().toISOString(),
        authority,
        revision: `r${revisionNumber}`,
      }
    },
    commitRevision: () => {
      throw Object.assign(new Error('CONTRACT_EDGE_MISMATCH: production ChapterSpec commits require atomic accepted authority publication'), { code: 'CONTRACT_EDGE_MISMATCH' })
    },
    loadAcceptedAuthorityRecords,
    persistenceRoot: writerRuntimeRoot,
    prepareAcceptedRevisionCommit: (request) => {
      const pending = prepared.get(request.commitToken)
      if (pending === undefined) {
        throw new Error('BookManager ChapterSpec commit token is missing or already consumed')
      }
      const record = request.authorityRecord
      const intendedHead = {
        bookId: input.bookId,
        chapterId: pending.chapterId,
        revisionNumber: pending.revisionNumber,
        operationKey: record.operationKey,
        expectedHeadRevision: pending.expectedHeadRevision,
        committedRevision: request.committedRevision,
      }
      hydrateIssued()
      const current = issued.get(pending.chapterId)
      const currentRevision = current === undefined
        ? null
        : {
            authority: current.authority,
            artifactId: current.artifactId,
            revision: `r${current.revisionNumber}`,
            contentHash: current.contentHash,
          }
      const expected = pending.expectedHeadRevision
      if (
        (expected === null && currentRevision !== null)
        || (expected !== null && (
          currentRevision === null
          || currentRevision.authority !== expected.authority
          || currentRevision.artifactId !== expected.artifactId
          || currentRevision.revision !== expected.revision
          || currentRevision.contentHash !== expected.contentHash
        ))
        || request.expectedHeadRevision?.authority !== expected?.authority
        || request.expectedHeadRevision?.artifactId !== expected?.artifactId
        || request.expectedHeadRevision?.revision !== expected?.revision
        || request.expectedHeadRevision?.contentHash !== expected?.contentHash
        || request.committedRevision.authority !== pending.authority
        || request.committedRevision.artifactId !== pending.artifactId
        || request.committedRevision.revision !== `r${pending.revisionNumber}`
      ) {
        throw new Error(`BookManager ChapterSpec commit conflict for ${pending.chapterId}`)
      }
      return intendedHead
    },
    completeAcceptedRevisionCommit: (request) => {
      const pending = prepared.get(request.commitToken)
      if (pending === undefined) throw new Error('BookManager ChapterSpec commit token is missing or already consumed')
      issued.set(pending.chapterId, {
        artifactId: pending.artifactId,
        authority: pending.authority,
        revisionNumber: pending.revisionNumber,
        contentHash: request.committedRevision.contentHash,
      })
      prepared.delete(request.commitToken)
    },
  }
  return Object.freeze(dependencies)
}

function createWriterContextRuntimeFactory(input: {
  readonly rootDir: string
  readonly bookId: string
  readonly codexStore: CodexStore
  readonly bindFormalWriterVerifier: (
    capability: import('@muses/writing-core').RuntimeOwnedWriterVerifierCapabilityV0,
  ) => void
  readonly bindFormalAuditorVerifier: (capability: RuntimeOwnedAuditorVerifierCapabilityV0) => void
  readonly bindFormalReviserVerifier: (capability: RuntimeOwnedReviserVerifierCapabilityV0) => void
}): PipelineWriterContextRuntimeFactoryV0 {
  const runtimeRoot = path.join(input.rootDir, '.muses', 'runtime', 'writer-context-v0')
  return ({ loadAcceptedChapterSpec, snapshotWriterRoutes, loadReaderDisclosureState }) => {
    const bundleStore = new AgentBundleStoreBoundaryV0(
      new FileSystemAgentBundleStoreBackendV0(runtimeRoot),
    )
    const contextBackend = new FileSystemContentCasBackendV0(runtimeRoot, 'validation-contexts')
    const planBackend = new FileSystemContentCasBackendV0(runtimeRoot, 'validation-plans')
    const contextStore = new ContentCasStoreBoundaryV0(
      contextBackend,
      validationContextStoreCodecV0((candidate) => {
        const envelope = ValidationContextEnvelopeV0Schema.parse(candidate)
        if (envelope.validationSubjectHash !== sha256CanonicalJson(envelope.payload as unknown as JsonValue)) {
          throw Object.assign(new Error('CONTEXT_HASH_MISMATCH: validation context content hash is stale'), { code: 'CONTEXT_HASH_MISMATCH' })
        }
        return envelope
      }),
    )
    const planStore = new ContentCasStoreBoundaryV0(
      planBackend,
      validationPlanStoreCodecV0((candidate) => {
        const envelope = ValidationPlanEnvelopeSchema.parse(candidate)
        if (envelope.validationPlanHash !== sha256CanonicalJson(envelope.payload as unknown as JsonValue)) {
          throw Object.assign(new Error('CONTEXT_HASH_MISMATCH: validation plan content hash is stale'), { code: 'CONTEXT_HASH_MISMATCH' })
        }
        return envelope
      }),
    )
    const manifestStore = new ExecutionManifestStoreBoundaryV0(
      new FileSystemExecutionManifestStoreBackendV0(runtimeRoot),
    )
    const initialLedgerBase = (kind: 'disclosure-ledger' | 'character-knowledge'): RevisionRef => {
      const payload = { schemaVersion: `${kind}-base-v0`, bookId: input.bookId, entries: [] }
      return {
        authority: `book-manager:${input.bookId}:writer-context`,
        artifactId: `${kind}:${input.bookId}`,
        revision: '0',
        contentHash: chapterSpecRuntimeHash(payload),
      }
    }
    const initialLedgerBases = Object.freeze({
      disclosureLedgerBaseRevision: initialLedgerBase('disclosure-ledger'),
      characterKnowledgeBaseRevision: initialLedgerBase('character-knowledge'),
    })
    const dependencies: PipelineWriterContextMaterializerDependenciesV0 = {
      loadFrozenInput: ({ runId, chapterSpecId }) => {
        const accepted = loadAcceptedChapterSpec(chapterSpecId)
        const chapterNumber = accepted.artifact.spec.chapterNumber
        const routeAuthority = snapshotWriterRoutes(chapterNumber)
        const routingPolicyVersion = routeAuthority.routingPolicyVersion
        const writerRoute = frozenResolvedRouteTokenV0(routeAuthority.routes.writer)
        const auditorRoute = frozenResolvedRouteTokenV0(routeAuthority.routes.auditor)
        const reviserRoute = frozenResolvedRouteTokenV0(routeAuthority.routes.reviser)
        const codexEntry = accepted.artifact.spec.codexUses.length === 1
          ? input.codexStore.get(accepted.artifact.spec.codexUses[0]!.entityId)
          : undefined
        const readerState = codexEntry === undefined || codexEntry === null
          ? undefined
          : loadReaderDisclosureState(`fact:${codexEntry.id}:data.maxLevel`)
        const built = buildMinimalWriterContextInputV0({
          ...accepted,
          bundleId: `writer-bundle:${accepted.artifact.revision.contentHash}`,
          promptTemplateVersion: 'writer-template-v0',
          modelRoute: writerRoute,
          auditorBundleId: `auditor-bundle:${accepted.artifact.revision.contentHash}`,
          reviserBundleId: `reviser-bundle:${accepted.artifact.revision.contentHash}`,
          auditorPromptTemplateVersion: 'auditor-template-v0',
          reviserPromptTemplateVersion: 'reviser-template-v0',
          auditorModelRoute: auditorRoute,
          reviserModelRoute: reviserRoute,
          codexEntry,
          ...(readerState?.state === 'PRESENT'
            ? { readerDisclosureState: { readerStateRevision: readerState.revision, payload: readerState.value } }
            : {}),
        })
        const repeatableReadBases = Object.freeze({
          ...initialLedgerBases,
          manuscriptSnapshotRevision: accepted.artifact.planningInputSnapshot,
        })
        const fence = {
          contextContractVersion: 'writer-context-v0',
          routingPolicyVersion,
          validationPolicyVersion: accepted.validationSupportRegistry.payload.registryVersion,
          persistenceProtocolVersion: 'writer-context-cas-v0',
        }
        const planningRoutePlan = {
          stage: 'PLANNING' as const,
          ruleSetVersion: routingPolicyVersion,
          decisions: [{ agent: 'planner' as const, route: frozenResolvedRouteTokenV0(routeAuthority.routes.planner), reasons: ['runtime-owned-route'] }],
        }
        return Object.freeze({
          runProtocolFence: fence,
          planningRoutePlan,
          repeatableReadBases,
          compileInput: built.compileInput,
          frozenCandidateSet: built.frozenCandidateSet,
          writerBundleId: `writer-bundle:${accepted.artifact.revision.contentHash}`,
          auditorBundleId: `auditor-bundle:${accepted.artifact.revision.contentHash}`,
          reviserBundleId: `reviser-bundle:${accepted.artifact.revision.contentHash}`,
          projectionAuditSnapshot: built.projectionAuditSnapshot,
          machineTokenAuthorityHash: built.machineTokenAuthorityHash,
          promptTemplateVersion: 'writer-template-v0',
          auditorPromptTemplateVersion: 'auditor-template-v0',
          reviserPromptTemplateVersion: 'reviser-template-v0',
          validators: built.validators,
          ...(built.codexEntryPin === undefined ? {} : { codexEntryPin: built.codexEntryPin }),
        })
      },
      assertPinsCurrent: (snapshot) => {
        const accepted = loadAcceptedChapterSpec(snapshot.compileInput.chapterSpec.artifactId)
        const routeAuthority = snapshotWriterRoutes(accepted.artifact.spec.chapterNumber)
        const writerRoute = frozenResolvedRouteTokenV0(routeAuthority.routes.writer)
        const auditorRoute = frozenResolvedRouteTokenV0(routeAuthority.routes.auditor)
        const reviserRoute = frozenResolvedRouteTokenV0(routeAuthority.routes.reviser)
        let rebuilt
        try {
          const currentCodexEntry = snapshot.codexEntryPin === undefined
            ? undefined
            : input.codexStore.assertEntryCurrent({
                id: snapshot.codexEntryPin.entryId,
                version: snapshot.codexEntryPin.version,
                contentHash: snapshot.codexEntryPin.entryHash,
              })
          rebuilt = buildMinimalWriterContextInputV0({
            ...accepted,
            bundleId: `writer-bundle:${accepted.artifact.revision.contentHash}`,
            promptTemplateVersion: 'writer-template-v0',
            modelRoute: writerRoute,
            auditorBundleId: `auditor-bundle:${accepted.artifact.revision.contentHash}`,
            reviserBundleId: `reviser-bundle:${accepted.artifact.revision.contentHash}`,
            auditorPromptTemplateVersion: 'auditor-template-v0',
            reviserPromptTemplateVersion: 'reviser-template-v0',
            auditorModelRoute: auditorRoute,
            reviserModelRoute: reviserRoute,
            codexEntry: currentCodexEntry,
            ...(currentCodexEntry === undefined ? {} : (() => {
              const readerState = loadReaderDisclosureState(`fact:${currentCodexEntry.id}:data.maxLevel`)
              return readerState.state === 'PRESENT'
                ? { readerDisclosureState: { readerStateRevision: readerState.revision, payload: readerState.value } }
                : {}
            })()),
          })
        } catch (error) {
          const code = error !== null && typeof error === 'object'
            ? (error as { readonly code?: unknown }).code
            : undefined
          if (code === 'CONTEXT_HASH_MISMATCH') {
            throw error
          }
          throw Object.assign(new Error('STALE_CONTEXT: pinned Codex scalar is no longer executable'), { code: 'STALE_CONTEXT' })
        }
        if (
          accepted.artifact.revision.contentHash !== snapshot.compileInput.expectedChapterSpecRevision.contentHash
          || routeAuthority.routingPolicyVersion !== snapshot.runProtocolFence.routingPolicyVersion
          || chapterSpecRuntimeHash(snapshot.repeatableReadBases) !== chapterSpecRuntimeHash({
            ...initialLedgerBases,
            manuscriptSnapshotRevision: accepted.artifact.planningInputSnapshot,
          })
          || chapterSpecRuntimeHash(snapshot.compileInput) !== chapterSpecRuntimeHash(rebuilt.compileInput)
          || chapterSpecRuntimeHash(snapshot.frozenCandidateSet) !== chapterSpecRuntimeHash(rebuilt.frozenCandidateSet)
          || snapshot.machineTokenAuthorityHash !== rebuilt.machineTokenAuthorityHash
          || chapterSpecRuntimeHash(snapshot.validators) !== chapterSpecRuntimeHash(rebuilt.validators)
        ) throw Object.assign(new Error('STALE_CONTEXT: Writer materialization pins changed'), { code: 'STALE_CONTEXT' })
      },
      commitUnderSourcePublicationFence: (snapshot, publish) => {
        if (snapshot.codexEntryPin === undefined) return publish()
        return input.codexStore.publishIfEntryCurrent({
          id: snapshot.codexEntryPin.entryId,
          version: snapshot.codexEntryPin.version,
          contentHash: snapshot.codexEntryPin.entryHash,
        }, publish)
      },
      derivePostPlanRoutePlan: (signals, fence) => {
        const routeAuthority = snapshotWriterRoutes(signals.chapterNumber)
        if (routeAuthority.routingPolicyVersion !== fence.routingPolicyVersion) {
          throw Object.assign(new Error('STALE_CONTEXT: route authority changed during Writer materialization'), { code: 'STALE_CONTEXT' })
        }
        return {
          stage: 'POST_PLAN' as const,
          ruleSetVersion: fence.routingPolicyVersion,
          decisions: (['writer', 'reviser', 'auditor'] as const).map((agent) => ({
            agent,
            route: frozenResolvedRouteTokenV0(routeAuthority.routes[agent]),
            reasons: ['typed-compiler-signals'],
          })),
        }
      },
      bundleStore,
      validationContextStore: contextStore,
      validationPlanStore: planStore,
      executionManifestStore: manifestStore,
    }
    return Object.freeze({
      dependencies,
      bindFormalWriterVerifier: input.bindFormalWriterVerifier,
      bindFormalAuditorVerifier: input.bindFormalAuditorVerifier,
      bindFormalReviserVerifier: input.bindFormalReviserVerifier,
    })
  }
}

export type BookCreateInput = IpcRequest['book:create']

/**
 * SP-K T1: a materialized book — everything open() constructs for a root.
 * Lives in the instance cache; `current` is a pointer into it. The bus
 * bridge + decisions log stay attached for the lifetime of the instance
 * (T1 keeps evict-on-switch parity; T2 relaxes it for books with live runs).
 */
export interface BookInstance {
  readonly rootDir: string
  readonly metadata: { readonly bookId: string }
  readonly pipeline: Pipeline
  readonly codexStore: CodexStore
  readonly codexProposalStore: CodexProposalStore
  readonly outlineSnapshotStore: OutlineSnapshotStore
  readonly chapterContentVersionStore: ChapterContentVersionStore
  readonly editProposalStore: EditProposalStore
  readonly snapshotStore: FileSystemSnapshotStore
  readonly runArchiveStore: RunArchiveStore
}

/** The getCurrent()-shaped view of a materialized book. */
export interface BookView {
  summary: BookSummary
  pipeline: Pipeline
  codexStore: CodexStore
  codexProposalStore: CodexProposalStore
  outlineSnapshotStore: OutlineSnapshotStore
  chapterContentVersionStore: ChapterContentVersionStore
  editProposalStore: EditProposalStore
}

export {
  AuthorCodexBookMismatchError,
  commitAuthorCodexTransactionWith,
  type AuthorCodexCommitInput,
  type AuthorCodexCommitStores,
} from './author-codex-commit'
export interface BookManager {
  getCurrent(): BookView | null
  open(path: string): Promise<BookSummary>
  create(input: BookCreateInput): Promise<BookSummary>
  /**
   * SP-K T4: materialize a book WITHOUT touching UI focus — cache hit reuses
   * the live instance; miss constructs one in the background. Used by the
   * locator / recovery launches so cross-book commands never steal focus.
   */
  materializeBackground(path: string): Promise<BookView>
  close(): void
  /** Refresh cached book.json metadata after an external atomic transaction. */
  refreshMetadataFromDisk(bookId: string): BookSummary
  markRunInFlight(inFlight: boolean): void
  isRunInFlight(): boolean
  instanceForRoot(rootDir: string): BookInstance | null
  instanceForBookId(bookId: string): BookInstance | null
  /**
   * Manager-owned seam for author-originated canonical Codex writes
   * (recordSecret / recordClue).
   *
   * The manager — not the caller — supplies the codexStore, manifest store and
   * transaction coordinator, and they are guaranteed to be the SAME retained
   * identities the rest of this book's lifecycle uses. None of those internals
   * are reachable through BookView, so a renderer-facing surface can never
   * drive a raw transaction.
   *
   * Refuses unless `bookId` names the currently-open book exactly. A tool call
   * approved against one book must never land in another because focus moved
   * between approval and execution; the write is rejected, not redirected.
   */
  commitAuthorCodexTransaction(input: AuthorCodexCommitInput): ExecuteAuthorCodexTransactionResult
  /**
   * Manager-owned retained BookTransaction handles for Chapter-0 Architect
   * finalization. Same ManifestStore/Coordinator as cold recoverAll. Not on
   * BookView — handlers must request this seam rather than constructing a
   * second coordinator.
   */
  architectFinalizationTransaction(bookId: string): {
    readonly coordinator: BookTransactionCoordinator
    readonly manifestStore: BookTransactionManifestStore
    readonly reloadSnapshotFromDisk: () => void
    readonly reloadMetadataFromDisk: () => void
  }
  /**
   * Explicitly move a pre-chapter legacy book onto the strict V2 Architect
   * foundation. The selected V1 draft is preserved as superseded history and
   * a stalled V2 checkpoint is created for an intentional fresh Architect run.
   */
  upgradeFoundationToV2(input: {
    readonly bookId: string
    readonly sourceDraftIndex: number
  }): Promise<{
    readonly draftIndex: number
    readonly summary: BookSummary
  }>
  /**
   * SP-K T2: inject the live-run registry probe. On switching away from a
   * book, its instance is retained iff the probe reports live pipeline
   * bindings for it (chapter/recovery runs bind synchronously in the same
   * tick they take the run-in-flight lock). Default probe: none → always evict.
   */
  setRunBindingsProbe(probe: (bookId: string) => boolean): void
  /**
   * SP-K T3: evict a BACKGROUND instance once its book has no pipeline
   * bindings left (called from run terminal paths). The current book and
   * still-bound books are never touched.
   */
  releaseIfUnbound(bookId: string): void
}

export class RunInFlightError extends Error {
  constructor(message = 'BookManager: run in flight') {
    super(message)
    this.name = 'RunInFlightError'
    Object.setPrototypeOf(this, RunInFlightError.prototype)
  }
}

interface BookMetadata {
  bookId: string
  bookTitle: string
  foundationVersion: 1 | 2
  genre: string
  platform: string
  targetChapters: number
  chapterWordCount: number
  synopsis?: string
  synopsisState?: SynopsisState
  brief?: string
  foundationContract?: FoundationContractV1
  foundationBriefRef?: FoundationBriefBookRef
  createdAt?: string
}

type JsonRecord = Record<string, unknown>
type AgentConstructor = new (options?: Record<string, never>) => AgentHandler

/** Internal instance bundle — BookInstance plus the manager-only lifecycle handles. */
interface ManagedBookInstance {
  rootDir: string
  metadata: BookMetadata
  pipeline: Pipeline
  /** Same ManifestStore identity used for cold recoverAll + coordinator. */
  transactionManifestStore: BookTransactionManifestStore
  /**
   * Same BookTransactionCoordinator injected into Pipeline context at cold
   * construct — retained for later cache-hit ensure/migration (not on BookView).
   */
  transactionCoordinator: BookTransactionCoordinator
  codexStore: CodexStore
  codexProposalStore: CodexProposalStore
  outlineSnapshotStore: OutlineSnapshotStore
  chapterContentVersionStore: ChapterContentVersionStore
  editProposalStore: EditProposalStore
  snapshotStore: FileSystemSnapshotStore
  runArchiveStore: RunArchiveStore
  decisionsLog: DecisionsLog
  busBridge: () => void
  lastOpenedAt: string
}

const agentConstructors: readonly AgentConstructor[] = [
  ArchitectAgent,
  SynopsisAgent,
  PlannerAgent,
  ComposerAgent,
  ExtractorAgent,
  ReconcilerAgent,
  ...continuityAuditorAgentConstructors(),
  ConsolidatorAgent,
  MarkerAgent,
  ...foundationReviewerAgentConstructors(),
  ...revisionRelevanceReviewerAgentConstructors(),
]

function foundationReviewerAgentConstructors(): readonly AgentConstructor[] {
  return 'FoundationReviewerAgent' in writingAgents
    ? [writingAgents.FoundationReviewerAgent]
    : []
}

function continuityAuditorAgentConstructors(): readonly AgentConstructor[] {
  const agents = writingAgents as typeof writingAgents & {
    readonly ContinuityAuditorAgent?: AgentConstructor
  }
  if (agents.ContinuityAuditorAgent) return [agents.ContinuityAuditorAgent]
  // p7-2-ad: a fail-closed continuity gate with no auditor handler blocks every
  // due chapter as a provider_failure. That is loud (never a silent pass), but a
  // stale @muses/writing-agents dist is the usual cause — warn so it is
  // diagnosable from logs rather than inferred from per-chapter parking.
  console.warn(
    '[book-manager] ContinuityAuditorAgent missing from @muses/writing-agents ' +
      '(stale dist?). The continuity audit gate (auditor-consistency) is NOT ' +
      'registered; due chapters will fail closed. Rebuild writing-agents.',
  )
  return []
}

function revisionRelevanceReviewerAgentConstructors(): readonly AgentConstructor[] {
  return 'RevisionRelevanceReviewerAgent' in writingAgents
    ? [writingAgents.RevisionRelevanceReviewerAgent]
    : []
}

class DefaultBookManager implements BookManager {
  // BC8 hotfix: keep the refs needed to rebuild BookSummary so getCurrent()
  // can return live pipeline-derived fields (currentChapter, currentPhase,
  // totalChapters, hasBookBible). The previous design cached `summary` at
  // open() time and never refreshed it, so the begin-chapter button and
  // breadcrumb stuck at the open-time chapter count even though the
  // pipeline + snapshotStore had advanced. useBook event subscriptions
  // (run-completed, chapter-saved, bookbible-final-set) all called
  // book.getCurrent() but got back the stale cached summary — the
  // subscriptions fired, the IPC returned the same values, no UI update.
  //
  // Static fields (bookId, bookTitle, genre, platform, targetChapters,
  // chapterWordCount, brief, path, lastOpenedAt) come from metadata + the
  // open-time timestamp; dynamic fields come from pipeline + snapshotStore
  // on each call. buildSummary is microseconds (in-memory lookups + an
  // O(n log n) snapshot sort) so calling it per getCurrent() is fine.
  private current: ManagedBookInstance | null = null
  // SP-K T1: materialized books keyed by rootDir. T1 keeps evict-on-switch
  // parity (map holds at most the current book); T2 retains instances with
  // live run bindings across switches.
  private readonly instances = new Map<string, ManagedBookInstance>()
  private runInFlight = false
  private runBindingsProbe: (bookId: string) => boolean = () => false

  constructor() {
    providerStore.onRoutingChanged((cfg) => {
      if (this.current) {
        const nextRouter = new Router(cfg, {
          bus: this.current.pipeline.eventBus,
          bookId: this.current.metadata.bookId,
        })
        this.current.pipeline.setRouter(nextRouter)
      }
    })
  }

  getCurrent(): BookView | null {
    if (!this.current) return null
    return this.viewOf(this.current)
  }

  refreshMetadataFromDisk(bookId: string): BookSummary {
    const instance = this.instanceForBookId(bookId) as ManagedBookInstance | null
    if (!instance) {
      throw new Error(`BookManager: book is not materialized: ${bookId}`)
    }
    const bookJsonPath = path.join(instance.rootDir, '.swarm', 'book.json')
    const metadata = parseBookMetadata(
      readFileSync(bookJsonPath, 'utf-8'),
      bookJsonPath,
    )
    if (metadata.bookId !== bookId) {
      throw new Error(
        `BookManager: bookId identity mismatch under ${instance.rootDir}: `
          + `retained=${bookId} fresh=${metadata.bookId}`,
      )
    }
    instance.metadata = metadata
    return this.viewOf(instance).summary
  }

  private viewOf(instance: ManagedBookInstance): BookView {
    const summary = buildSummary({
      rootDir: instance.rootDir,
      metadata: instance.metadata,
      pipeline: instance.pipeline,
      snapshotStore: instance.snapshotStore,
      lastOpenedAt: instance.lastOpenedAt,
    })
    return {
      summary,
      pipeline: instance.pipeline,
      codexStore: instance.codexStore,
      codexProposalStore: instance.codexProposalStore,
      outlineSnapshotStore: instance.outlineSnapshotStore,
      chapterContentVersionStore: instance.chapterContentVersionStore,
      editProposalStore: instance.editProposalStore,
    }
  }

  async materializeBackground(rawPath: string): Promise<BookView> {
    const rootDir = resolveSafeBookPath(rawPath)
    let instance = this.instances.get(rootDir)
    if (!instance) {
      const bookJsonPath = path.join(rootDir, '.swarm', 'book.json')
      if (!existsSync(bookJsonPath)) {
        throw new Error(`BookManager: no book.json found at ${rootDir}`)
      }
      const metadata = parseBookMetadata(
        await readFile(bookJsonPath, 'utf-8'),
        bookJsonPath,
      )
      instance = this.constructInstance(rootDir, metadata)
      this.instances.set(rootDir, instance)
    } else {
      // Cache hit: align with open — live/staged bindings soft-skip before phase
      // gate so an in-flight `writing` pipeline can still be reused (SP-K T2).
      // Soft-skip is zero-IO and MUST NOT change host readiness.
      if (this.runBindingsProbe(instance.metadata.bookId)) {
        return this.viewOf(instance)
      }
      instance.pipeline.assertCanRefreshAfterBookDiskReload()
      // Block generation before recover / any further await (RETIRE-a).
      PipelineHost.get().setBookGenerationReadiness(
        instance.metadata.bookId,
        MIGRATION_PENDING_READINESS,
      )
      this.refreshCachedInstance(instance)
    }
    // No `current` assignment, no setLogsTailRoot — focus is untouched.
    return this.viewOf(instance)
  }

  async open(rawPath: string): Promise<BookSummary> {
    // SP-K T2 (boss 2026-07-03): book switching is always free — the
    // run-in-flight lock only prevents STARTING a second pipeline (guarded at
    // every begin/resume/retry/takeover launch site), not changing UI focus.
    const rootDir = resolveSafeBookPath(rawPath)

    const departing =
      this.current && this.current.rootDir !== rootDir ? this.current : null

    // Cache-hit: zero-IO gates BEFORE any book.json existsSync/readFile.
    const cached = this.instances.get(rootDir)
    if (cached) {
      // Live/staged bindings: soft-skip refresh + metadata IO; switch focus to
      // the same live Pipeline even if book.json is missing/corrupt on disk.
      if (this.runBindingsProbe(cached.metadata.bookId)) {
        if (departing) {
          if (!this.runBindingsProbe(departing.metadata.bookId)) {
            this.evictInstance(departing.rootDir)
          }
        }
        this.current = cached
        setLogsTailRoot(rootDir)
        return buildSummary({
          rootDir,
          metadata: cached.metadata,
          pipeline: cached.pipeline,
          snapshotStore: cached.snapshotStore,
          lastOpenedAt: cached.lastOpenedAt,
        })
      }

      // Idle cache-hit (P9 recovery-first + RETIRE-a): zero-IO gate →
      // migration_pending → recoverAll → provider/book.json → identity check →
      // reload/hydrate/ensure/Pipeline refresh → update readiness →
      // metadata/focus/evict. Failures leave readiness blocked and must not
      // mutate Pipeline memory / current / focus / eviction / metadata.
      cached.pipeline.assertCanRefreshAfterBookDiskReload()
      PipelineHost.get().setBookGenerationReadiness(
        cached.metadata.bookId,
        MIGRATION_PENDING_READINESS,
      )
      this.recoverCachedInstance(cached)

      if (!providerStore.getDefaultLLM()) {
        throw new Error('BookManager: no active provider')
      }

      const bookJsonPath = path.join(rootDir, '.swarm', 'book.json')
      if (!existsSync(bookJsonPath)) {
        throw new Error(`BookManager: no book.json found at ${rootDir}`)
      }
      const metadata = parseBookMetadata(
        await readFile(bookJsonPath, 'utf-8'),
        bookJsonPath,
      )

      // Reject identity drift before reload/ensure (retained bookId is authoritative).
      if (metadata.bookId !== cached.metadata.bookId) {
        throw new Error(
          `BookManager: bookId identity mismatch under ${rootDir}: `
            + `retained=${cached.metadata.bookId} fresh=${metadata.bookId}`,
        )
      }

      // May throw on reload/hydrate/ensure — keep prior instance/current/metadata.
      this.reloadCachedInstance(cached, {
        bookId: metadata.bookId,
        foundationVersion: metadata.foundationVersion,
      })
      cached.metadata = metadata
      cached.lastOpenedAt = new Date().toISOString()

      if (departing) {
        if (!this.runBindingsProbe(departing.metadata.bookId)) {
          this.evictInstance(departing.rootDir)
        }
      }

      this.current = cached
      setLogsTailRoot(rootDir)
      return buildSummary({
        rootDir,
        metadata: cached.metadata,
        pipeline: cached.pipeline,
        snapshotStore: cached.snapshotStore,
        lastOpenedAt: cached.lastOpenedAt,
      })
    }

    // Cold path: read book.json then construct.
    const bookJsonPath = path.join(rootDir, '.swarm', 'book.json')

    if (!existsSync(bookJsonPath)) {
      throw new Error(`BookManager: no book.json found at ${rootDir}`)
    }

    const metadata = parseBookMetadata(
      await readFile(bookJsonPath, 'utf-8'),
      bookJsonPath,
    )

    if (!providerStore.getDefaultLLM()) {
      throw new Error('BookManager: no active provider')
    }

    // May throw on recoverAll / construct — departing stays current.
    const instance = this.constructInstance(rootDir, metadata)
    this.instances.set(rootDir, instance)

    if (departing) {
      if (!this.runBindingsProbe(departing.metadata.bookId)) {
        this.evictInstance(departing.rootDir)
      }
    }

    this.current = instance
    setLogsTailRoot(rootDir)
    return buildSummary({
      rootDir,
      metadata: instance.metadata,
      pipeline: instance.pipeline,
      snapshotStore: instance.snapshotStore,
      lastOpenedAt: instance.lastOpenedAt,
    })
  }

  /**
   * P9 cache-hit recover stage only — durable transaction roll-forward before
   * any provider/book.json IO or Pipeline memory mutation.
   */
  private recoverCachedInstance(instance: ManagedBookInstance): void {
    let recovery: {
      recovered: readonly string[]
      failed: readonly { txId: string; error: string }[]
    }
    try {
      recovery = instance.transactionManifestStore.recoverAll()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `BookManager: transaction recovery threw under ${instance.rootDir}: ${message}`,
      )
    }
    if (recovery.failed.length > 0) {
      const detail = recovery.failed
        .map((item) => `${item.txId}: ${item.error}`)
        .join('; ')
      throw new Error(
        `BookManager: transaction recovery failed under ${instance.rootDir}: ${detail}`,
      )
    }
  }

  /**
   * P9 cache-hit reload stage — snapshot/Codex/proposals → strict draft →
   * pure hydrateRuntimeState → ensureLegacyCodexMigration (same retained
   * coordinator) → single Pipeline refresh with already-effective truth →
   * update host readiness from `readyForGeneration`. Does not run recoverAll.
   */
  private reloadCachedInstance(
    instance: ManagedBookInstance,
    options: {
      readonly bookId: string
      readonly foundationVersion: 1 | 2
    },
  ): void {
    instance.snapshotStore.reloadFromDisk()
    instance.codexStore.reloadFromDisk()
    instance.codexProposalStore.reloadFromDisk()

    const finalDraft = this.loadFinalBookBibleDraftStrict(instance.rootDir)
    const latestSnapshot = instance.snapshotStore.list().at(-1)
    const chapter = latestSnapshot?.chapter ?? 0
    const snapshotTruth = latestSnapshot?.truth ?? emptyRuntimeState()
    const effective = hydrateRuntimeState({
      truth: snapshotTruth,
      chapter,
      foundationVersion: options.foundationVersion,
      ...(finalDraft !== undefined
        ? {
            bookBibleDraft: finalDraft.content,
            bookBibleCreatedAt: finalDraft.createdAt,
          }
        : {}),
      context: 'BookManager.reloadCachedInstance',
    })
    const now = new Date().toISOString()
    const ensureResult = ensureLegacyCodexMigration({
      bookRoot: instance.rootDir,
      bookId: options.bookId,
      foundationVersion: options.foundationVersion,
      state: effective,
      codexStore: instance.codexStore,
      coordinator: instance.transactionCoordinator,
      now,
    })
    // Already-effective truth — no second draft synthesis inside Pipeline.
    instance.pipeline.refreshAfterBookDiskReload({
      truth: effective,
      chapter,
      foundationVersion: options.foundationVersion,
    })
    this.applyHostReadinessFromEnsure(options.bookId, ensureResult)
  }

  /**
   * Caller-gated recover → reload for materializeBackground idle cache-hit.
   * Caller owns live soft-skip + phase gate + migration_pending; this helper
   * must not re-probe or re-assert (a second probe could flip false→true and
   * leave readiness stuck at migration_pending).
   */
  private refreshCachedInstance(instance: ManagedBookInstance): void {
    this.recoverCachedInstance(instance)
    this.reloadCachedInstance(instance, {
      bookId: instance.metadata.bookId,
      foundationVersion: instance.metadata.foundationVersion,
    })
  }

  /**
   * Cache-refresh / cold construct: if a final draft is declared, it must be
   * readable and projectable. Throws (does not swallow) so Pipeline is never
   * half-updated. Returns undefined when no final draft is marked.
   * Preserves the draft envelope `createdAt` for hydrate provenance.
   */
  private loadFinalBookBibleDraftStrict(rootDir: string): {
    content: {
      storyFrame: string
      volumeMap: string
      roles: string
      bookRules: string
      pendingHooks: string
    }
    createdAt: string
  } | undefined {
    let draftIndex: ReturnType<typeof bookBibleDraftStore.listStrict>
    try {
      draftIndex = bookBibleDraftStore.listStrict(rootDir)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `BookManager: final bookBible draft index unreadable under ${rootDir}: ${message}`,
      )
    }
    if (draftIndex.finalIndex === null) return undefined

    let finalDraft: ReturnType<typeof bookBibleDraftStore.read>
    try {
      finalDraft = bookBibleDraftStore.read(rootDir, draftIndex.finalIndex)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `BookManager: final bookBible draft read failed under ${rootDir} `
          + `index ${draftIndex.finalIndex}: ${message}`,
      )
    }
    if (!finalDraft) {
      throw new Error(
        `BookManager: final bookBible draft missing under ${rootDir} `
          + `index ${draftIndex.finalIndex}`,
      )
    }
    let content: {
      storyFrame: string
      volumeMap: string
      roles: string
      bookRules: string
      pendingHooks: string
    }
    try {
      content = projectBookBibleContent(finalDraft.architectOutput)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `BookManager: final bookBible draft invalid under ${rootDir}: ${message}`,
      )
    }
    // Fail-loud on durable envelope timestamp — never invent nowIso().
    const createdAt = requireCanonicalIsoUtcTimestamp(
      finalDraft.createdAt,
      `BookManager: final bookBible draft createdAt under ${rootDir}`,
    )
    return { content, createdAt }
  }

  /** Map ensure result → host readiness (authoritative readyForGeneration only). */
  private applyHostReadinessFromEnsure(
    bookId: string,
    result: EnsureLegacyCodexMigrationResult,
  ): void {
    PipelineHost.get().updateBookGenerationReadiness(
      bookId,
      mapEnsureToHostReadiness(result),
    )
  }

  /**
   * SP-K T1 (luga minor 7): everything open() used to construct inline —
   * EventBus, stores, Router seeding, Pipeline, the runArchiveStore
   * monkey-patch, decisionsLog + bus bridge. Shared by open() and
   * materializeBackground. Deliberately excludes setLogsTailRoot and the
   * `current` assignment — those are focus concerns.
   *
   * P9 / RETIRE-a cold construct:
   * recoverAll first → stores + retained coordinator → strict draft →
   * hydrateRuntimeState (one effective truth) → ensureLegacyCodexMigration →
   * register host readiness → buildAgentRuntime / Pipeline (with guard +
   * effective initialState). `needs_input` ensure is success (book still
   * builds, readiness blocked). Failure after provisional registration
   * clears readiness (no cache entry).
   */
  private constructInstance(rootDir: string, metadata: BookMetadata): ManagedBookInstance {
    // One ManifestStore per cold construct: recoverAll first, then the same
    // store backs BookTransactionCoordinator injected into Pipeline context.
    // recoverAll may throw (kernel error) or return failed[] — both fail closed
    // with zero EventBus/store/Pipeline/Coordinator construction.
    const transactionManifestStore = new BookTransactionManifestStore({
      bookRoot: rootDir,
      expectedBookId: metadata.bookId,
    })
    let recovery: { recovered: readonly string[]; failed: readonly { txId: string; error: string }[] }
    try {
      recovery = transactionManifestStore.recoverAll()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `BookManager: transaction recovery threw under ${rootDir}: ${message}`,
      )
    }
    if (recovery.failed.length > 0) {
      const detail = recovery.failed
        .map((item) => `${item.txId}: ${item.error}`)
        .join('; ')
      throw new Error(
        `BookManager: transaction recovery failed under ${rootDir}: ${detail}`,
      )
    }

    const bus = new EventBus()
    const chapterContentVersionStore = new ChapterContentVersionStore({ rootDir })
    const snapshotStore = new FileSystemSnapshotStore({ rootDir, chapterSeam: chapterContentVersionStore })
    const archiveStore = new FileSystemArchiveStore({ rootDir })
    const runArchiveStore = new FsRunArchiveStore({ rootDir })
    const draftStore = new FsDraftStore({ rootDir })
    const codexStore = CodexStore.load(rootDir)
    const codexProposalStore = CodexProposalStore.load(rootDir)
    const outlineSnapshotStore = OutlineSnapshotStore.load(rootDir)
    const editProposalStore = EditProposalStore.load(rootDir)
    // Seed the Router from the persisted routing config so per-agent muse-card
    // selections, fallback defaults, and the class-mixing toggle take effect
    // on the FIRST run after open — not only after an in-session routing edit
    // (the onRoutingChanged listener in the constructor).
    const routingConfig = providerStore.getRoutingConfig()
    const router = new Router(
      {
        schemaVersion: 2,
        agents: routingConfig.agents,
        defaults: routingConfig.defaults,
        allowStyleClassMixing: routingConfig.allowStyleClassMixing,
      },
      {
        bus,
        bookId: metadata.bookId,
      },
    )
    const registryAssembly = buildRegistry()
    const registry = registryAssembly.registry

    const continuityConfig = providerStore.getContinuityConfig()
    const latestSnapshot = snapshotStore.list().at(-1)
    // Same ManifestStore identity as recoverAll — not a second store.
    const transactionCoordinator = new BookTransactionCoordinator(
      transactionManifestStore,
    )
    // Read-through AUTO journal store for transaction-rewind (after recoverAll,
    // before Pipeline). Not exposed on BookView.
    const codexAutoJournalStore = new CodexAutoJournalStore({
      bookRoot: rootDir,
      bookId: metadata.bookId,
    })

    const finalDraft = this.loadFinalBookBibleDraftStrict(rootDir)
    const chapter = latestSnapshot?.chapter ?? 0
    const snapshotTruth = latestSnapshot?.truth ?? emptyRuntimeState()
    const effective = hydrateRuntimeState({
      truth: snapshotTruth,
      chapter,
      foundationVersion: metadata.foundationVersion,
      ...(finalDraft !== undefined
        ? {
            bookBibleDraft: finalDraft.content,
            bookBibleCreatedAt: finalDraft.createdAt,
          }
        : {}),
      context: 'BookManager.constructInstance',
    })
    const now = new Date().toISOString()
    // needs_input is a successful ensure outcome — still build the book, but
    // readiness stays blocked from readyForGeneration === false.
    const ensureResult = ensureLegacyCodexMigration({
      bookRoot: rootDir,
      bookId: metadata.bookId,
      foundationVersion: metadata.foundationVersion,
      state: effective,
      codexStore,
      coordinator: transactionCoordinator,
      now,
    })

    // Register BEFORE buildAgentRuntime / Pipeline so the live guard sees it.
    PipelineHost.get().setBookGenerationReadiness(
      metadata.bookId,
      mapEnsureToHostReadiness(ensureResult),
    )
    let readinessRegistered = true
    try {
      const runtime = PipelineHost.get().buildAgentRuntime(bus)
      const pipeline = new Pipeline({
        bus,
        router,
        snapshotStore,
        registry,
        bookId: metadata.bookId,
        archiveStore,
        runtime,
        draftStore,
        codexStore,
        codexProposalStore,
        continuityAuditIntervalChapters: continuityConfig.intervalChapters,
        bookTransactionContext: {
          coordinator: transactionCoordinator,
          chapterContentVersionStore,
          rewind: {
            bookRoot: rootDir,
            codexAutoJournalStore,
          },
        },
        generationReadinessGuard: () => {
          PipelineHost.get().assertBookGenerationReady(metadata.bookId)
        },
        chapterSpecRuntimeDependencies: createChapterSpecRuntimeDependencies({
          rootDir,
          bookId: metadata.bookId,
          codexStore,
          snapshotStore,
          initialState: effective,
        }),
        writerContextRuntimeFactory: createWriterContextRuntimeFactory({
          rootDir,
          bookId: metadata.bookId,
          codexStore,
          bindFormalWriterVerifier: registryAssembly.bindFormalWriterVerifier,
          bindFormalAuditorVerifier: registryAssembly.bindFormalAuditorVerifier,
          bindFormalReviserVerifier: registryAssembly.bindFormalReviserVerifier,
        }),
        writerContextRuntimeRootDir: path.join(rootDir, '.muses', 'runtime', 'writer-context-v0'),
        initialState: effective,
        initialChapter: chapter,
      })
      ;(pipeline as Pipeline & { runArchiveStore: RunArchiveStore }).runArchiveStore = runArchiveStore

      try {
        bookBibleDraftStore.reconcileOnStartup(rootDir)
      } catch (e) {
        console.warn(
          '[BookManager.open] failed to reconcile BookBible draft progress:',
          e,
        )
      }

      const decisionsLog = new DecisionsLog({ rootDir })
      decisionsLog.attach(bus)
      const busBridge = bus.onAny((event) => {
        PipelineHost.get().bus.emit(event)
      })

      return {
        rootDir,
        metadata,
        pipeline,
        transactionManifestStore,
        transactionCoordinator,
        codexStore,
        codexProposalStore,
        outlineSnapshotStore,
        chapterContentVersionStore,
        editProposalStore,
        snapshotStore,
        runArchiveStore,
        decisionsLog,
        busBridge,
        lastOpenedAt: new Date().toISOString(),
      }
    } catch (error) {
      if (readinessRegistered) {
        PipelineHost.get().clearBookGenerationReadiness(metadata.bookId)
      }
      throw error
    }
  }

  async create(input: BookCreateInput): Promise<BookSummary> {
    // `input.path` is the PARENT folder the user picked; the actual book root
    // lives at `<parent>/<sanitized-book-title>/`. This way the picked folder
    // can contain many books side-by-side and the user doesn't need to manually
    // mkdir a per-book subfolder before creating.
    const parentDir = resolveSafeBookPath(input.path)
    const safeTitle = sanitizeBookTitle(input.bookTitle)
    if (safeTitle.length === 0) {
      throw new Error(
        'BookManager: book title contains no filesystem-safe characters',
      )
    }
    const rootDir = path.join(parentDir, safeTitle)

    const swarmDir = path.join(rootDir, '.swarm')
    const bookJsonPath = path.join(swarmDir, 'book.json')
    if (existsSync(bookJsonPath)) {
      throw new Error(`BookManager: book already exists at ${rootDir}`)
    }

    await Promise.all([
      mkdir(path.join(swarmDir, 'chapters'), { recursive: true }),
      mkdir(path.join(swarmDir, 'archive'), { recursive: true }),
      mkdir(path.join(swarmDir, 'truth'), { recursive: true }),
    ])

    const createdAt = new Date().toISOString()
    const synopsis = input.synopsis?.trim() ?? ''
    const synopsisState = SynopsisStateSchema.parse({
      schemaVersion: 1,
      phase: 'pre-bible',
      activeVersion: synopsis.length > 0 ? 1 : 0,
      versions: synopsis.length > 0
        ? [{
            version: 1,
            text: synopsis,
            source: 'author',
            createdAt,
          }]
        : [],
      pendingProposals: [],
    })
    const foundationBriefRef = input.foundationBriefRef === undefined
      ? undefined
      : parseFoundationBriefBookRef(input.foundationBriefRef, bookJsonPath)
    const foundationContract = input.foundationContract === undefined
      ? undefined
      : parseFoundationContractV1(input.foundationContract, bookJsonPath)
    if (foundationContract !== undefined) {
      validateFoundationContractIntegrity(
        foundationContract,
        foundationBriefRef,
        bookJsonPath,
      )
    }
    const bookJson = {
      path: rootDir,
      bookId: randomUUID(),
      bookTitle: input.bookTitle,
      foundationVersion: 2 as const,
      genre: input.genre,
      platform: input.platform,
      targetChapters: input.targetChapters,
      chapterWordCount: input.chapterWordCount,
      synopsis,
      synopsisState,
      ...(input.brief !== undefined ? { brief: input.brief } : {}),
      ...(foundationContract !== undefined ? { foundationContract } : {}),
      ...(foundationBriefRef !== undefined
        ? { foundationBriefRef }
        : {}),
      createdAt,
    }

    await writeFile(
      bookJsonPath,
      `${JSON.stringify(bookJson, null, 2)}\n`,
      'utf-8',
    )

    return this.open(rootDir)
  }

  close(): void {
    // SP-K T2 NEW guard: closing tears down every instance — forbidden while
    // a run is executing (free switching is fine, but close would kill the
    // running pipeline's bridge and stores).
    if (this.runInFlight) {
      throw new RunInFlightError()
    }
    for (const rootDir of [...this.instances.keys()]) {
      this.evictInstance(rootDir)
    }
    setLogsTailRoot(null)
    this.current = null
    this.runInFlight = false
  }

  markRunInFlight(inFlight: boolean): void {
    this.runInFlight = inFlight
  }

  isRunInFlight(): boolean {
    return this.runInFlight
  }

  instanceForRoot(rootDir: string): BookInstance | null {
    return this.instances.get(path.resolve(rootDir)) ?? null
  }

  instanceForBookId(bookId: string): BookInstance | null {
    for (const instance of this.instances.values()) {
      if (instance.metadata.bookId === bookId) return instance
    }
    return null
  }

  commitAuthorCodexTransaction(
    input: AuthorCodexCommitInput,
  ): ExecuteAuthorCodexTransactionResult {
    const current = this.current
    const currentBookId = current?.metadata.bookId ?? null
    // Exact-match against the OPEN book. Resolving by id across all retained
    // instances would let a background book be mutated by a call the author
    // approved while looking at something else.
    if (current === null || currentBookId !== input.bookId) {
      throw new AuthorCodexBookMismatchError(input.bookId, currentBookId)
    }
    return commitAuthorCodexTransactionWith(this.authorCodexStores(current), input)
  }

  architectFinalizationTransaction(bookId: string): {
    readonly coordinator: BookTransactionCoordinator
    readonly manifestStore: BookTransactionManifestStore
    readonly reloadSnapshotFromDisk: () => void
    readonly reloadMetadataFromDisk: () => void
  } {
    const current = this.current
    const currentBookId = current?.metadata.bookId ?? null
    if (current === null || currentBookId !== bookId) {
      throw new AuthorCodexBookMismatchError(bookId, currentBookId)
    }
    return {
      coordinator: current.transactionCoordinator,
      manifestStore: current.transactionManifestStore,
      reloadSnapshotFromDisk: () => {
        current.snapshotStore.reloadFromDisk()
      },
      reloadMetadataFromDisk: () => {
        this.refreshMetadataFromDisk(bookId)
      },
    }
  }

  async upgradeFoundationToV2(input: {
    readonly bookId: string
    readonly sourceDraftIndex: number
  }): Promise<{
    readonly draftIndex: number
    readonly summary: BookSummary
  }> {
    const current = this.current
    const currentBookId = current?.metadata.bookId ?? null
    if (current === null || currentBookId !== input.bookId) {
      throw new AuthorCodexBookMismatchError(input.bookId, currentBookId)
    }
    if (this.runInFlight || this.runBindingsProbe(input.bookId)) {
      throw new RunInFlightError('BookManager: cannot upgrade foundation while a run is active')
    }
    if (current.metadata.foundationVersion === 2) {
      throw new Error('BookManager: book foundation is already V2')
    }
    if (
      current.snapshotStore.list().some(
        (snapshot) => (snapshot.text ?? '').trim().length > 0,
      )
    ) {
      throw new Error(
        'BookManager: foundation upgrade is only allowed before Chapter 1 has authored text',
      )
    }

    const bookJsonPath = path.join(current.rootDir, '.swarm', 'book.json')
    const rawBookJson = await readFile(bookJsonPath, 'utf-8')
    const persistedBookJson = parseJsonRecord(rawBookJson, bookJsonPath)
    // Re-validate against the currently materialized identity before preparing
    // any durable mutation. A replaced book.json must not be upgraded by id.
    const persistedMetadata = parseBookMetadata(rawBookJson, bookJsonPath)
    if (persistedMetadata.bookId !== current.metadata.bookId) {
      throw new Error(
        `BookManager: bookId identity mismatch under ${current.rootDir}: `
          + `retained=${current.metadata.bookId} fresh=${persistedMetadata.bookId}`,
      )
    }
    if (persistedMetadata.foundationVersion !== 1) {
      throw new Error('BookManager: persisted foundation is not V1')
    }

    const now = new Date().toISOString()
    const draftPlan = bookBibleDraftStore.planFoundationV2Upgrade(
      current.rootDir,
      input.sourceDraftIndex,
      {
        createdAt: now,
        runId: `foundation-v2-upgrade-${randomUUID()}`,
      },
    )
    const nextBookJson = {
      ...persistedBookJson,
      foundationVersion: 2,
    }
    current.transactionCoordinator.execute({
      id: `foundation-v2-upgrade-${randomUUID()}`,
      bookId: input.bookId,
      createdAt: now,
      files: [
        {
          path: '.swarm/book.json',
          content: `${JSON.stringify(nextBookJson, null, 2)}\n`,
        },
        ...draftPlan.files,
      ],
    })

    // Only replace in-memory metadata after the durable transaction has
    // completed and the new V2 truth can be hydrated in the retained Pipeline.
    this.reloadCachedInstance(current, {
      bookId: input.bookId,
      foundationVersion: 2,
    })
    current.metadata = {
      ...current.metadata,
      foundationVersion: 2,
    }
    current.lastOpenedAt = now
    return {
      draftIndex: draftPlan.draftIndex,
      summary: this.viewOf(current).summary,
    }
  }

  /** The retained per-book identities every Codex commit must run against. */
  private authorCodexStores(instance: ManagedBookInstance): AuthorCodexCommitStores {
    return {
      codexStore: instance.codexStore,
      manifestStore: instance.transactionManifestStore,
      coordinator: instance.transactionCoordinator,
    }
  }

  setRunBindingsProbe(probe: (bookId: string) => boolean): void {
    this.runBindingsProbe = probe
  }

  releaseIfUnbound(bookId: string): void {
    const instance = this.instanceForBookId(bookId)
    if (!instance) return
    if (this.current?.rootDir === instance.rootDir) return // focus never evicted
    if (this.runBindingsProbe(bookId)) return // still has live/staged bindings
    this.evictInstance(instance.rootDir)
  }

  /** Detach the instance's lifecycle handles and drop it from the cache. */
  private evictInstance(rootDir: string): void {
    const instance = this.instances.get(rootDir)
    if (!instance) return
    instance.decisionsLog.detach()
    instance.busBridge()
    instance.pipeline.disposeWriterContextRuntime?.()
    PipelineHost.get().clearBookGenerationReadiness(instance.metadata.bookId)
    this.instances.delete(rootDir)
  }
}

function resolveSafeBookPath(rawPath: string): string {
  if (rawPath.trim().length === 0) {
    throw new Error('BookManager: path must be non-empty')
  }
  if (rawPath.includes('..')) {
    throw new Error('BookManager: path must not contain ..')
  }
  return path.resolve(rawPath)
}

/**
 * Reserved device names on Windows. Creating a directory whose basename
 * (case-insensitive, ignoring extension) matches one of these fails at the
 * filesystem level with a low-level error. Source: MS-DOS device names,
 * inherited by Win32.
 *
 * See: https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file#naming-conventions
 */
const WINDOWS_RESERVED_BASENAMES = new Set<string>([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM0', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT0', 'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
])

function isWindowsReservedName(name: string): boolean {
  const dotIdx = name.indexOf('.')
  const basename = dotIdx === -1 ? name : name.slice(0, dotIdx)
  return WINDOWS_RESERVED_BASENAMES.has(basename.toUpperCase())
}

/**
 * Strip filesystem-unsafe characters from a book title so it can be used as a
 * directory name. Removes Windows-forbidden chars (< > : " / \ | ? *), control
 * characters, and trailing dots/spaces (which Windows silently strips). If the
 * cleaned name collides with a Windows reserved device basename (CON, PRN,
 * AUX, NUL, COM0-9, LPT0-9, with or without extension), prepends `_` to make
 * it safe.
 */
function sanitizeBookTitle(title: string): string {
  let result = title
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '')
    .trim()
  if (result.length > 0 && isWindowsReservedName(result)) {
    result = `_${result}`
  }
  return result
}

function parseBookMetadata(raw: string, bookJsonPath: string): BookMetadata {
  const parsed = parseJsonRecord(raw, bookJsonPath)
  const bookId = requireString(parsed, 'bookId', bookJsonPath)
  const bookTitle = requireString(parsed, 'bookTitle', bookJsonPath)
  const rawFoundationVersion = parsed['foundationVersion']
  const foundationVersion = rawFoundationVersion === undefined
    ? 1
    : rawFoundationVersion === 1 || rawFoundationVersion === 2
      ? rawFoundationVersion
      : null
  if (foundationVersion === null) {
    throw invalidBookJson(bookJsonPath)
  }
  const genre = requireString(parsed, 'genre', bookJsonPath)
  const platform = requireString(parsed, 'platform', bookJsonPath)
  const targetChapters = requireNumber(parsed, 'targetChapters', bookJsonPath)
  const chapterWordCount = requireNumber(
    parsed,
    'chapterWordCount',
    bookJsonPath,
  )
  const metadata: BookMetadata = {
    bookId,
    bookTitle,
    foundationVersion,
    genre,
    platform,
    targetChapters,
    chapterWordCount,
  }

  if (parsed['brief'] !== undefined) {
    if (typeof parsed['brief'] !== 'string') {
      throw invalidBookJson(bookJsonPath)
    }
    metadata.brief = parsed['brief']
  }
  const foundationContract = parsed['foundationContract'] === undefined
    ? undefined
    : parseFoundationContractV1(parsed['foundationContract'], bookJsonPath)
  const foundationBriefRef = parsed['foundationBriefRef'] === undefined
    ? undefined
    : parseFoundationBriefBookRef(parsed['foundationBriefRef'], bookJsonPath)
  if (foundationContract !== undefined) {
    validateFoundationContractIntegrity(
      foundationContract,
      foundationBriefRef,
      bookJsonPath,
    )
    metadata.foundationContract = foundationContract
  }
  if (foundationBriefRef !== undefined) {
    metadata.foundationBriefRef = foundationBriefRef
  }
  if (parsed['synopsis'] !== undefined) {
    if (typeof parsed['synopsis'] !== 'string') {
      throw invalidBookJson(bookJsonPath)
    }
    metadata.synopsis = parsed['synopsis']
  }
  if (parsed['synopsisState'] !== undefined) {
    const synopsisState = SynopsisStateSchema.parse(parsed['synopsisState'])
    const activeText = activeSynopsisVersion(synopsisState)?.text ?? ''
    if (activeText !== (metadata.synopsis ?? '')) {
      throw invalidBookJson(bookJsonPath)
    }
    metadata.synopsisState = synopsisState
  }
  if (parsed['createdAt'] !== undefined) {
    if (typeof parsed['createdAt'] !== 'string') {
      throw invalidBookJson(bookJsonPath)
    }
    metadata.createdAt = parsed['createdAt']
  }

  return metadata
}

function parseFoundationBriefBookRef(
  value: unknown,
  bookJsonPath: string,
): FoundationBriefBookRef {
  const record = requireContractRecord(value, bookJsonPath)
  if (
    typeof record['sessionId'] !== 'string'
    || typeof record['interviewId'] !== 'string'
    || typeof record['briefId'] !== 'string'
    || typeof record['revision'] !== 'number'
    || !Number.isInteger(record['revision'])
    || typeof record['basisFingerprint'] !== 'string'
  ) {
    throw invalidBookJson(bookJsonPath)
  }
  return {
    sessionId: record['sessionId'],
    interviewId: record['interviewId'],
    briefId: record['briefId'],
    revision: record['revision'],
    basisFingerprint: record['basisFingerprint'],
    ...(typeof record['contentHash'] === 'string'
      ? { contentHash: record['contentHash'] }
      : {}),
    ...(typeof record['generatedAgainstFingerprint'] === 'string'
      ? { generatedAgainstFingerprint: record['generatedAgainstFingerprint'] }
      : {}),
    ...(typeof record['confirmationId'] === 'string'
      ? { confirmationId: record['confirmationId'] }
      : {}),
    ...(typeof record['confirmedAgainstFingerprint'] === 'string'
      ? { confirmedAgainstFingerprint: record['confirmedAgainstFingerprint'] }
      : {}),
    ...(record['confirmationMode'] === 'confirm_generated'
      || record['confirmationMode'] === 'carry_forward'
      || record['confirmationMode'] === 'legacy_import'
      ? { confirmationMode: record['confirmationMode'] }
      : {}),
  }
}

type FoundationContractDecision = FoundationContractV1['canonicalDecisions'][number]
type FoundationContractCard = NonNullable<FoundationContractDecision['option']>
type FoundationContractDecisionRef = FoundationContractDecision['ref']
type FoundationContractSupplement = FoundationContractV1['groundedSupplements'][number]
type FoundationContractDerivedClaim = FoundationContractV1['derivedSynthesis']['projectDefinition']
type FoundationContractAcceptedRisk = FoundationContractV1['acceptedRisks'][number]
type FoundationContractDeferredDecision = NonNullable<
  FoundationContractV1['deferredCreativeDecisions']
>[number]

const FOUNDATION_CONTRACT_ANCHOR_KEYS = new Set<string>(FOUNDATION_ANCHOR_KEYS)

/**
 * A V3 contract is a projection of one confirmed Brief, not an independent
 * blob of loosely related JSON. Keep that durable edge explicit: provenance
 * must name the same immutable Brief artifact, and every downstream claim
 * must resolve to a decision actually carried by this contract.
 */
function validateFoundationContractIntegrity(
  contract: FoundationContractV1,
  briefRef: FoundationBriefBookRef | undefined,
  bookJsonPath: string,
): void {
  const provenance = contract.provenance
  if (
    briefRef === undefined
    || !isNonEmptyString(provenance.briefId)
    || !isFoundationContentHash(provenance.basisFingerprint)
    || !isFoundationContentHash(provenance.contentHash)
    || !isNonEmptyString(briefRef.briefId)
    || !isFoundationContentHash(briefRef.basisFingerprint)
    || !isFoundationContentHash(briefRef.generatedAgainstFingerprint)
    || !isFoundationContentHash(briefRef.contentHash)
    || provenance.briefId !== briefRef.briefId
    || provenance.revision !== briefRef.revision
    || provenance.basisFingerprint !== briefRef.generatedAgainstFingerprint
    || provenance.contentHash !== briefRef.contentHash
  ) {
    throw invalidBookJson(bookJsonPath)
  }

  const canonicalDecisionRefs = new Set<string>()
  for (const decision of contract.canonicalDecisions) {
    const identity = foundationContractDecisionRefIdentity(decision.ref, bookJsonPath)
    if (canonicalDecisionRefs.has(identity)) throw invalidBookJson(bookJsonPath)
    canonicalDecisionRefs.add(identity)
  }

  const assertCanonicalRefs = (refs: readonly FoundationContractDecisionRef[]): void => {
    for (const ref of refs) {
      if (!canonicalDecisionRefs.has(
        foundationContractDecisionRefIdentity(ref, bookJsonPath),
      )) {
        throw invalidBookJson(bookJsonPath)
      }
    }
  }

  for (const supplement of contract.groundedSupplements) {
    assertCanonicalRefs([supplement.decisionRef])
  }
  for (const claim of foundationContractDerivedClaims(contract)) {
    assertCanonicalRefs(claim.decisionRefs)
  }
  for (const acceptedRisk of contract.acceptedRisks) {
    assertCanonicalRefs(acceptedRisk.decisionRefs)
  }
  for (const deferredDecision of contract.deferredCreativeDecisions ?? []) {
    assertCanonicalRefs(deferredDecision.decisionRefs)
  }
}

function foundationContractDecisionRefIdentity(
  ref: FoundationContractDecisionRef,
  bookJsonPath: string,
): string {
  if (ref.kind === 'anchor') {
    if (!FOUNDATION_CONTRACT_ANCHOR_KEYS.has(ref.key)) {
      throw invalidBookJson(bookJsonPath)
    }
    return `anchor:${ref.key}`
  }
  if (ref.kind === 'supplemental' && isNonEmptyString(ref.id)) {
    return `supplemental:${ref.id}`
  }
  throw invalidBookJson(bookJsonPath)
}

function foundationContractDerivedClaims(
  contract: FoundationContractV1,
): readonly FoundationContractDerivedClaim[] {
  const synthesis = contract.derivedSynthesis
  return [
    synthesis.projectDefinition,
    ...synthesis.coherenceClaims,
    synthesis.serializationLogic.repeatableLoop,
    synthesis.serializationLogic.escalationPath,
    ...(synthesis.serializationLogic.oppositionPressure
      ? [synthesis.serializationLogic.oppositionPressure]
      : []),
    ...(synthesis.serializationLogic.costPropagation
      ? [synthesis.serializationLogic.costPropagation]
      : []),
    synthesis.terminalPromise,
  ]
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isFoundationContentHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

/**
 * Book metadata crosses a durable JSON boundary, so restore the V3 handoff as
 * a checked transport object rather than trusting an `as FoundationContractV1`
 * cast. This deliberately copies only the Architect contract's declared data:
 * no interview state, raw comments, or model-only artifacts are admitted here.
 */
function parseFoundationContractV1(
  value: unknown,
  bookJsonPath: string,
): FoundationContractV1 {
  const record = requireContractRecord(value, bookJsonPath)
  if (record['version'] !== 1) throw invalidBookJson(bookJsonPath)

  const derivedSynthesis = requireContractRecord(
    record['derivedSynthesis'],
    bookJsonPath,
  )
  const serializationLogic = requireContractRecord(
    derivedSynthesis['serializationLogic'],
    bookJsonPath,
  )
  const provenance = requireContractRecord(record['provenance'], bookJsonPath)

  return {
    version: 1,
    canonicalDecisions: requireContractArray(
      record,
      'canonicalDecisions',
      bookJsonPath,
    ).map((entry) => parseFoundationContractDecision(entry, bookJsonPath)),
    groundedSupplements: requireContractArray(
      record,
      'groundedSupplements',
      bookJsonPath,
    ).map((entry) => parseFoundationContractSupplement(entry, bookJsonPath)),
    derivedSynthesis: {
      projectDefinition: parseFoundationContractDerivedClaim(
        derivedSynthesis['projectDefinition'],
        bookJsonPath,
      ),
      coherenceClaims: requireContractArray(
        derivedSynthesis,
        'coherenceClaims',
        bookJsonPath,
      ).map((entry) => parseFoundationContractDerivedClaim(entry, bookJsonPath)),
      serializationLogic: {
        repeatableLoop: parseFoundationContractDerivedClaim(
          serializationLogic['repeatableLoop'],
          bookJsonPath,
        ),
        escalationPath: parseFoundationContractDerivedClaim(
          serializationLogic['escalationPath'],
          bookJsonPath,
        ),
        ...(serializationLogic['oppositionPressure'] !== undefined
          ? {
              oppositionPressure: parseFoundationContractDerivedClaim(
                serializationLogic['oppositionPressure'],
                bookJsonPath,
              ),
            }
          : {}),
        ...(serializationLogic['costPropagation'] !== undefined
          ? {
              costPropagation: parseFoundationContractDerivedClaim(
                serializationLogic['costPropagation'],
                bookJsonPath,
              ),
            }
          : {}),
      },
      terminalPromise: parseFoundationContractDerivedClaim(
        derivedSynthesis['terminalPromise'],
        bookJsonPath,
      ),
    },
    acceptedRisks: requireContractArray(record, 'acceptedRisks', bookJsonPath)
      .map((entry) => parseFoundationContractAcceptedRisk(entry, bookJsonPath)),
    ...(record['deferredCreativeDecisions'] !== undefined
      ? {
          deferredCreativeDecisions: requireContractArray(
            record,
            'deferredCreativeDecisions',
            bookJsonPath,
          ).map((entry) => parseFoundationContractDeferredDecision(entry, bookJsonPath)),
        }
      : {}),
    negativePreferences: parseFoundationContractStringArray(
      record,
      'negativePreferences',
      bookJsonPath,
    ),
    unresolved: parseFoundationContractStringArray(record, 'unresolved', bookJsonPath),
    provenance: {
      briefId: requireContractString(provenance, 'briefId', bookJsonPath),
      revision: requireContractNumber(provenance, 'revision', bookJsonPath),
      basisFingerprint: requireContractString(
        provenance,
        'basisFingerprint',
        bookJsonPath,
      ),
      contentHash: requireContractString(provenance, 'contentHash', bookJsonPath),
      createdAt: requireContractString(provenance, 'createdAt', bookJsonPath),
    },
  }
}

function parseFoundationContractDecision(
  value: unknown,
  bookJsonPath: string,
): FoundationContractDecision {
  const record = requireContractRecord(value, bookJsonPath)
  const status = record['status']
  if (
    status !== 'answered'
    && status !== 'custom'
    && status !== 'na'
    && status !== 'skipped'
  ) {
    throw invalidBookJson(bookJsonPath)
  }
  const option = record['option'] === undefined
    ? undefined
    : parseFoundationContractCard(record['option'], bookJsonPath)
  const customText = optionalContractString(record, 'customText', bookJsonPath)
  const fusion = record['fusion'] === undefined
    ? undefined
    : parseFoundationContractFusion(record['fusion'], bookJsonPath)

  return {
    ref: parseFoundationContractDecisionRef(record['ref'], bookJsonPath),
    label: requireContractString(record, 'label', bookJsonPath),
    status,
    ...(option !== undefined ? { option } : {}),
    ...(customText !== undefined ? { customText } : {}),
    ...(fusion !== undefined ? { fusion } : {}),
  }
}

function parseFoundationContractDecisionRef(
  value: unknown,
  bookJsonPath: string,
): FoundationContractDecisionRef {
  const record = requireContractRecord(value, bookJsonPath)
  if (record['kind'] === 'anchor') {
    if (record['id'] !== undefined) throw invalidBookJson(bookJsonPath)
    return {
      kind: 'anchor',
      key: requireContractString(record, 'key', bookJsonPath),
    }
  }
  if (record['kind'] === 'supplemental') {
    if (record['key'] !== undefined) throw invalidBookJson(bookJsonPath)
    return {
      kind: 'supplemental',
      id: requireContractString(record, 'id', bookJsonPath),
    }
  }
  throw invalidBookJson(bookJsonPath)
}

function parseFoundationContractCard(
  value: unknown,
  bookJsonPath: string,
): FoundationContractCard {
  const record = requireContractRecord(value, bookJsonPath)
  const consequence = optionalContractString(record, 'consequence', bookJsonPath)
  const slotId = optionalContractString(record, 'slotId', bookJsonPath)
  return {
    id: requireContractString(record, 'id', bookJsonPath),
    label: requireContractString(record, 'label', bookJsonPath),
    description: requireContractString(record, 'description', bookJsonPath),
    ...(consequence !== undefined ? { consequence } : {}),
    ...(slotId !== undefined ? { slotId } : {}),
  }
}

function parseFoundationContractFusion(
  value: unknown,
  bookJsonPath: string,
): NonNullable<FoundationContractDecision['fusion']> {
  const record = requireContractRecord(value, bookJsonPath)
  const instruction = optionalContractString(record, 'instruction', bookJsonPath)
  return {
    generation: requireContractNumber(record, 'generation', bookJsonPath),
    sourceOptions: requireContractArray(record, 'sourceOptions', bookJsonPath)
      .map((entry) => parseFoundationContractCard(entry, bookJsonPath)),
    strategy: requireContractString(record, 'strategy', bookJsonPath),
    ...(instruction !== undefined ? { instruction } : {}),
  }
}

function parseFoundationContractSupplement(
  value: unknown,
  bookJsonPath: string,
): FoundationContractSupplement {
  const record = requireContractRecord(value, bookJsonPath)
  const status = record['status']
  if (status !== 'self_contained' && status !== 'grounded') {
    throw invalidBookJson(bookJsonPath)
  }
  return {
    decisionRef: parseFoundationContractDecisionRef(record['decisionRef'], bookJsonPath),
    text: requireContractString(record, 'text', bookJsonPath),
    status,
    evidenceRefs: requireContractArray(record, 'evidenceRefs', bookJsonPath)
      .map((entry) => parseFoundationContractEvidenceRef(entry, bookJsonPath)),
  }
}

function parseFoundationContractEvidenceRef(
  value: unknown,
  bookJsonPath: string,
): FoundationContractSupplement['evidenceRefs'][number] {
  const record = requireContractRecord(value, bookJsonPath)
  const contentHash = requireContractString(record, 'contentHash', bookJsonPath)
  const excerptHash = requireContractString(record, 'excerptHash', bookJsonPath)
  if (!isFoundationContentHash(contentHash) || !isFoundationContentHash(excerptHash)) {
    throw invalidBookJson(bookJsonPath)
  }
  return {
    artifactId: requireContractString(record, 'artifactId', bookJsonPath),
    revision: requireContractNumber(record, 'revision', bookJsonPath),
    contentHash,
    excerptHash,
  }
}

function parseFoundationContractDerivedClaim(
  value: unknown,
  bookJsonPath: string,
): FoundationContractDerivedClaim {
  const record = requireContractRecord(value, bookJsonPath)
  return {
    text: requireContractString(record, 'text', bookJsonPath),
    decisionRefs: requireContractArray(record, 'decisionRefs', bookJsonPath)
      .map((entry) => parseFoundationContractDecisionRef(entry, bookJsonPath)),
  }
}

function parseFoundationContractAcceptedRisk(
  value: unknown,
  bookJsonPath: string,
): FoundationContractAcceptedRisk {
  const record = requireContractRecord(value, bookJsonPath)
  const kind = record['kind']
  const severity = record['severity']
  if (
    (kind !== 'contradiction'
      && kind !== 'unsupported_bridge'
      && kind !== 'serialization_gap'
      && kind !== 'terminal_gap')
    || (severity !== 'watch' && severity !== 'blocking')
  ) {
    throw invalidBookJson(bookJsonPath)
  }
  const disposition = requireContractRecord(record['disposition'], bookJsonPath)
  if (disposition['kind'] !== 'accept_risk') throw invalidBookJson(bookJsonPath)
  const missingInformation = optionalContractString(
    record,
    'missingInformation',
    bookJsonPath,
  )
  const note = optionalContractString(disposition, 'note', bookJsonPath)

  return {
    id: requireContractString(record, 'id', bookJsonPath),
    kind,
    statement: requireContractString(record, 'statement', bookJsonPath),
    decisionRefs: requireContractArray(record, 'decisionRefs', bookJsonPath)
      .map((entry) => parseFoundationContractDecisionRef(entry, bookJsonPath)),
    severity,
    ...(missingInformation !== undefined ? { missingInformation } : {}),
    disposition: {
      kind: 'accept_risk',
      ...(note !== undefined ? { note } : {}),
      disposedAt: requireContractString(disposition, 'disposedAt', bookJsonPath),
    },
  }
}

function parseFoundationContractDeferredDecision(
  value: unknown,
  bookJsonPath: string,
): FoundationContractDeferredDecision {
  const record = requireContractRecord(value, bookJsonPath)
  const kind = record['kind']
  if (
    kind !== 'contradiction'
    && kind !== 'unsupported_bridge'
    && kind !== 'serialization_gap'
    && kind !== 'terminal_gap'
  ) {
    throw invalidBookJson(bookJsonPath)
  }
  const disposition = requireContractRecord(record['disposition'], bookJsonPath)
  if (disposition['kind'] !== 'mark_non_blocking') throw invalidBookJson(bookJsonPath)
  const missingInformation = optionalContractString(
    record,
    'missingInformation',
    bookJsonPath,
  )
  const note = optionalContractString(disposition, 'note', bookJsonPath)

  return {
    id: requireContractString(record, 'id', bookJsonPath),
    kind,
    statement: requireContractString(record, 'statement', bookJsonPath),
    decisionRefs: requireContractArray(record, 'decisionRefs', bookJsonPath)
      .map((entry) => parseFoundationContractDecisionRef(entry, bookJsonPath)),
    ...(missingInformation !== undefined ? { missingInformation } : {}),
    disposition: {
      kind: 'mark_non_blocking',
      ...(note !== undefined ? { note } : {}),
      disposedAt: requireContractString(disposition, 'disposedAt', bookJsonPath),
    },
  }
}

function requireContractRecord(value: unknown, bookJsonPath: string): JsonRecord {
  if (!isJsonRecord(value)) throw invalidBookJson(bookJsonPath)
  return value
}

function requireContractArray(
  record: JsonRecord,
  key: string,
  bookJsonPath: string,
): readonly unknown[] {
  const value = record[key]
  if (!Array.isArray(value)) throw invalidBookJson(bookJsonPath)
  return value
}

function parseFoundationContractStringArray(
  record: JsonRecord,
  key: string,
  bookJsonPath: string,
): string[] {
  return requireContractArray(record, key, bookJsonPath)
    .map((value) => {
      if (typeof value !== 'string') throw invalidBookJson(bookJsonPath)
      return value
    })
}

function requireContractString(
  record: JsonRecord,
  key: string,
  bookJsonPath: string,
): string {
  const value = record[key]
  if (typeof value !== 'string') throw invalidBookJson(bookJsonPath)
  return value
}

function optionalContractString(
  record: JsonRecord,
  key: string,
  bookJsonPath: string,
): string | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw invalidBookJson(bookJsonPath)
  return value
}

function requireContractNumber(
  record: JsonRecord,
  key: string,
  bookJsonPath: string,
): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidBookJson(bookJsonPath)
  }
  return value
}

function parseJsonRecord(raw: string, bookJsonPath: string): JsonRecord {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isJsonRecord(parsed)) return parsed
  } catch {
    throw invalidBookJson(bookJsonPath)
  }
  throw invalidBookJson(bookJsonPath)
}

function requireString(
  record: JsonRecord,
  key: keyof BookMetadata,
  bookJsonPath: string,
): string {
  const value = record[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw invalidBookJson(bookJsonPath)
  }
  return value
}

function requireNumber(
  record: JsonRecord,
  key: keyof BookMetadata,
  bookJsonPath: string,
): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidBookJson(bookJsonPath)
  }
  return value
}

function invalidBookJson(bookJsonPath: string): Error {
  return new Error(`BookManager: invalid book.json at ${bookJsonPath}`)
}

/**
 * Fail-closed canonical ISO-8601 UTC (…Z), matching writing-core journal
 * `parseJournalAppliedAtMs` style — non-empty, no outer whitespace, real calendar.
 */
function requireCanonicalIsoUtcTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${field} must be a non-empty ISO-8601 timestamp string`)
  }
  if (value.trim() !== value) {
    throw new Error(`${field} must not have leading/trailing whitespace`)
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) {
    throw new Error(`${field} is not a canonical ISO-8601 UTC timestamp: ${value}`)
  }
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) {
    throw new Error(`${field} failed Date.parse: ${value}`)
  }
  const canonical = new Date(ms).toISOString()
  const match = value.match(
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/,
  )
  const frac = (match?.[2] ?? '').padEnd(3, '0').slice(0, 3)
  const normalized = match ? `${match[1]}.${frac}Z` : value
  if (normalized !== canonical) {
    throw new Error(
      `${field} is not a real calendar instant (got ${value}, normalizes to ${canonical})`,
    )
  }
  return value
}

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function buildRegistry(): {
  readonly registry: AgentRegistry
  readonly bindFormalWriterVerifier: (
    capability: import('@muses/writing-core').RuntimeOwnedWriterVerifierCapabilityV0,
  ) => void
  readonly bindFormalAuditorVerifier: (capability: RuntimeOwnedAuditorVerifierCapabilityV0) => void
  readonly bindFormalReviserVerifier: (capability: RuntimeOwnedReviserVerifierCapabilityV0) => void
} {
  const registry = new AgentRegistry()
  for (const AgentCtor of agentConstructors) {
    registry.register(new AgentCtor({}))
  }
  let verifierInstalled = false
  let auditorVerifierInstalled = false
  let reviserVerifierInstalled = false
  return {
    registry,
    bindFormalWriterVerifier(capability) {
      if (verifierInstalled) throw new Error('CONTRACT_EDGE_MISMATCH: production Writer verifier is already installed')
      verifierInstalled = true
      registry.register(new WriterAgent(capability))
    },
    bindFormalAuditorVerifier(capability) {
      if (auditorVerifierInstalled) throw new Error('CONTRACT_EDGE_MISMATCH: production Auditor verifier is already installed')
      auditorVerifierInstalled = true
      registry.register(new AuditorAgent(capability))
    },
    bindFormalReviserVerifier(capability) {
      if (reviserVerifierInstalled) throw new Error('CONTRACT_EDGE_MISMATCH: production Reviser verifier is already installed')
      reviserVerifierInstalled = true
      registry.register(new ReviserAgent(capability))
    },
  }
}

function buildSummary(input: {
  rootDir: string
  metadata: BookMetadata
  pipeline: Pipeline
  snapshotStore: FileSystemSnapshotStore
  lastOpenedAt: string
}): BookSummary {
  const savedSnapshots = input.snapshotStore.list()
  // A staged (never-approved) chapter leaves a truth-only "ghost" snapshot
  // with empty text (Pipeline.persistRuntimeState / apply*Delta commit
  // { text: existing?.text ?? "" } for the in-progress chapter). Only count
  // chapters that carry authored prose as completed — otherwise the ghost
  // inflates currentChapter (e.g. parked ch4 → "开始第 5 章" instead of
  // "继续第 4 章").
  const completedSnapshots = savedSnapshots.filter(
    (snapshot) => (snapshot.text ?? '').trim().length > 0,
  )
  const maxSavedChapter = completedSnapshots.reduce(
    (max, snapshot) => (snapshot.chapter > max ? snapshot.chapter : max),
    0,
  )
  const runtimeState = input.pipeline.runtimeState()
  const hasBookBible = !isBlankBook(runtimeState)
  const lifecyclePhase: SynopsisPhase = maxSavedChapter > 0
    ? 'canonical'
    : hasBookBible
      ? 'pre-chapter-one'
      : 'pre-bible'
  const state = input.metadata.synopsisState
  const synopsisPhase = state
    ? laterSynopsisPhase(state.phase, lifecyclePhase)
    : lifecyclePhase
  const activeSynopsis = state ? activeSynopsisVersion(state) : undefined

  return {
    path: input.rootDir,
    bookId: input.metadata.bookId,
    bookTitle: input.metadata.bookTitle,
    foundationVersion: input.metadata.foundationVersion,
    genre: input.metadata.genre,
    platform: input.metadata.platform,
    targetChapters: input.metadata.targetChapters,
    chapterWordCount: input.metadata.chapterWordCount,
    ...(input.metadata.synopsis !== undefined
      ? { synopsis: input.metadata.synopsis }
      : {}),
    synopsisPhase,
    synopsisVersion: state?.activeVersion
      ?? (input.metadata.synopsis?.length ? 1 : 0),
    ...(activeSynopsis?.source
      ? { synopsisSource: activeSynopsis.source }
      : input.metadata.synopsis?.length
        ? { synopsisSource: 'legacy' as const }
        : {}),
    pendingSynopsisProposals: state?.pendingProposals.length ?? 0,
    ...(input.metadata.brief !== undefined
      ? { brief: input.metadata.brief }
      : {}),
    ...(input.metadata.foundationContract !== undefined
      ? { foundationContract: input.metadata.foundationContract }
      : {}),
    lastOpenedAt: input.lastOpenedAt,
    currentChapter: maxSavedChapter > 0 ? maxSavedChapter : null,
    currentPhase: input.pipeline.phase(),
    totalChapters: completedSnapshots.length,
    hasBookBible,
  }
}

function laterSynopsisPhase(
  left: SynopsisPhase,
  right: SynopsisPhase,
): SynopsisPhase {
  const rank: Readonly<Record<SynopsisPhase, number>> = {
    'pre-bible': 0,
    'pre-chapter-one': 1,
    canonical: 2,
  }
  return rank[left] >= rank[right] ? left : right
}

function mapEnsureToHostReadiness(
  result: EnsureLegacyCodexMigrationResult,
): BookGenerationReadiness {
  if (result.readyForGeneration) {
    return { status: 'complete' }
  }
  return {
    status: 'blocked',
    blockers: result.readinessBlockers.map((blocker) => ({
      code: blocker.code,
      message: blocker.message,
    })),
  }
}

function projectBookBibleContent(content: BookBibleDraftContent): {
  storyFrame: string
  volumeMap: string
  roles: string
  bookRules: string
  pendingHooks: string
} {
  if (isFoundationV2Content(content)) {
    return {
      storyFrame: content.story_frame,
      volumeMap: content.volume_map,
      roles: writingAgents.projectArchitectRolesFromCodex(content.codex_entries),
      bookRules: writingAgents.projectArchitectBookRulesFromCodex(content.codex_entries),
      pendingHooks: content.pending_hooks,
    }
  }
  return {
    storyFrame: content.storyFrame,
    volumeMap: content.volumeMap,
    roles: content.roles,
    bookRules: content.bookRules,
    pendingHooks: content.pendingHooks,
  }
}

export const bookManager: BookManager = new DefaultBookManager()
