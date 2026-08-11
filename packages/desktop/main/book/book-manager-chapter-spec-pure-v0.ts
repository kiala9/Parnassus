import {
  ChapterSpecV0Error,
  sha256CanonicalJson,
  type JsonValue,
} from '@muses/writing-core'
import {
  PLANNING_CATALOG_MAX_UTF8_BYTES_V0,
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0,
  PlanningCatalogNormalizationLimitV0Error,
  PlanningCatalogStableIdV0Schema,
  PlanningCatalogSurfaceTextV0Schema,
  normalizePlanningCatalogSurfaceV0,
  planningCatalogRawAliasesLimitV0,
  planningCatalogUtf8BytesV0,
  type ChapterSpecCandidateV0,
  type CodexKind,
  type CodexUseProfile,
  type PlannerMemoArtifactV0,
  type PlanningCatalogSnapshotV0,
  type RevisionRef,
  type Sha256,
  type UnboundMentionV0,
} from '@muses/writing-contracts'

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function runtimeHash(value: unknown): Sha256 {
  return sha256CanonicalJson(JSON.parse(JSON.stringify(value)) as JsonValue)
}

function normalizeSurface(value: string): string {
  if (new TextEncoder().encode(value).byteLength > PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0) {
    throw new ChapterSpecV0Error(
      'CONTEXT_WORK_LIMIT',
      `BookManager ChapterSpec catalog surface exceeds ${PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0} raw UTF-8 bytes`,
    )
  }
  if (!PlanningCatalogSurfaceTextV0Schema.safeParse(value).success) {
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

function assertStableId(value: string, label: string): void {
  if (PlanningCatalogStableIdV0Schema.safeParse(value).success) return
  const code = new TextEncoder().encode(value).byteLength > PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0
    ? 'CONTEXT_WORK_LIMIT'
    : 'INCOMPLETE_CONTEXT_CONTRACT'
  throw new ChapterSpecV0Error(code, `BookManager ChapterSpec ${label} is not a stable ID`)
}

function normalizeAliases(canonicalName: string, aliases: readonly string[]): string[] {
  const rawLimit = planningCatalogRawAliasesLimitV0(aliases)
  if (rawLimit !== null) {
    throw new ChapterSpecV0Error(
      'CONTEXT_WORK_LIMIT',
      `BookManager ChapterSpec raw aliases exceed the ${rawLimit.toLowerCase()} work limit`,
    )
  }
  return [...new Set(aliases
    .map(normalizeSurface)
    .filter((alias) => alias !== canonicalName))]
    .sort(compareText)
}

export interface BookManagerChapterSpecCatalogEntityInputV0 {
  readonly entityId: string
  readonly canonicalName: string
  readonly aliases: readonly string[]
  readonly kind: CodexKind
  readonly supportedProfiles: readonly CodexUseProfile[]
}

/**
 * Pure catalog projection. It returns immutable data only and owns no store,
 * accepted head, revision issuer, or Pipeline capability.
 */
export function buildBookManagerChapterSpecCatalogV0(input: {
  readonly bookId: string
  readonly authorityPrefix: string
  readonly entities: readonly BookManagerChapterSpecCatalogEntityInputV0[]
  readonly openingContracts?: PlanningCatalogSnapshotV0['openingContracts']
}): PlanningCatalogSnapshotV0 {
  const seenIds = new Set<string>()
  const surfaceOwners = new Map<string, string>()
  const entities = [...input.entities]
    .sort((left, right) => compareText(left.entityId, right.entityId))
    .map((entry) => {
      assertStableId(entry.entityId, 'entity ID')
      if (seenIds.has(entry.entityId)) {
        throw new ChapterSpecV0Error('INCOMPLETE_CONTEXT_CONTRACT', 'BookManager ChapterSpec entity IDs must be unique')
      }
      seenIds.add(entry.entityId)
      const canonicalName = normalizeSurface(entry.canonicalName)
      const aliases = normalizeAliases(canonicalName, entry.aliases)
      for (const surface of [canonicalName, ...aliases]) {
        const owner = surfaceOwners.get(surface)
        if (owner !== undefined && owner !== entry.entityId) {
          throw new ChapterSpecV0Error('AMBIGUOUS_FACT', 'BookManager ChapterSpec normalized catalog surfaces must identify one entity')
        }
        surfaceOwners.set(surface, entry.entityId)
      }
      return {
        entityId: entry.entityId,
        canonicalName,
        aliases,
        kind: entry.kind,
        supportedProfiles: [...entry.supportedProfiles].sort(compareText),
      }
    })
  const openingIds = new Set<string>()
  const openingContracts = [...(input.openingContracts ?? [])]
    .sort((left, right) => compareText(left.openingContractId, right.openingContractId))
    .map((opening) => {
      assertStableId(opening.openingContractId, 'opening contract ID')
      if (openingIds.has(opening.openingContractId)) {
        throw new ChapterSpecV0Error('INCOMPLETE_CONTEXT_CONTRACT', 'BookManager ChapterSpec opening contract IDs must be unique')
      }
      openingIds.add(opening.openingContractId)
      return opening
    })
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
  const catalogHash = runtimeHash(payload)
  const revision: RevisionRef = {
    authority: `${input.authorityPrefix}:planning-catalog`,
    artifactId: `planning-catalog:${input.bookId}`,
    revision: catalogHash,
    contentHash: runtimeHash(payload),
  }
  return {
    planningCatalogSnapshotId: `planning-catalog:${catalogHash}`,
    revision,
    ...payload,
  }
}

/** Pure, bounded detector over one already-frozen catalog attempt. */
export function detectBookManagerUnboundMentionsV0(input: {
  readonly candidate: Pick<ChapterSpecCandidateV0, 'codexUses'>
  readonly plannerMemoArtifact: Pick<PlannerMemoArtifactV0, 'memoText' | 'memoUtf8Hash'>
  readonly planningCatalog: Pick<PlanningCatalogSnapshotV0, 'entities'>
}): readonly UnboundMentionV0[] {
  const boundEntityIds = new Set(input.candidate.codexUses.map((use) => use.entityId))
  let normalizedMemo: string
  try {
    normalizedMemo = normalizePlanningCatalogSurfaceV0(input.plannerMemoArtifact.memoText)
  } catch (error) {
    if (!(error instanceof PlanningCatalogNormalizationLimitV0Error)) throw error
    throw new ChapterSpecV0Error('CONTEXT_WORK_LIMIT', error.message)
  }
  const mentions: UnboundMentionV0[] = []
  for (const entity of input.planningCatalog.entities) {
    if (boundEntityIds.has(entity.entityId)) continue
    const surface = [entity.canonicalName, ...entity.aliases]
      .filter((value) => value.trim().length >= 2)
      .find((value) => normalizedMemo.includes(value))
    if (surface === undefined) continue
    mentions.push({
      mentionId: `codex:${entity.entityId}`,
      detectedSurfaceHash: runtimeHash({
        entityId: entity.entityId,
        kind: entity.kind,
        surface,
        memoUtf8Hash: input.plannerMemoArtifact.memoUtf8Hash,
      }),
    })
  }
  return mentions
}
