import {
  ArchitectCodexEntriesSchema,
  FoundationDraftV1Schema,
  FoundationDraftV2Schema,
  type ArchitectCodexEntries,
  type FoundationDraft,
  type FoundationDraftV1,
  type FoundationDraftV2,
} from '@muses/writing-contracts'

/** Renderer-facing section ids. Persisted V2 keys remain snake_case. */
export type WorkshopSectionId =
  | 'synopsis'
  | 'storyFrame'
  | 'volumeMap'
  | 'roles'
  | 'bookRules'
  | 'codexEntries'
  | 'pendingHooks'

export type V1WorkshopSectionId = Exclude<
  WorkshopSectionId,
  'codexEntries' | 'synopsis'
>
export type V2WorkshopSectionId = Exclude<
  WorkshopSectionId,
  'roles' | 'bookRules'
>
export type WorkshopTextSectionId = Exclude<
  WorkshopSectionId,
  'codexEntries'
>
export type V2WorkshopTextSectionId = Exclude<
  V2WorkshopSectionId,
  'codexEntries'
>

export const V1_WORKSHOP_SECTION_ORDER = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
] as const satisfies readonly V1WorkshopSectionId[]

export const V2_WORKSHOP_SECTION_ORDER = [
  'storyFrame',
  'volumeMap',
  'codexEntries',
  'pendingHooks',
] as const satisfies readonly V2WorkshopSectionId[]

function hasOwnSchemaVersion(value: unknown): value is {
  schemaVersion: unknown
} {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.prototype.hasOwnProperty.call(value, 'schemaVersion')
  )
}

/**
 * Parse a canonical foundation payload without guessing its version.
 *
 * V1 intentionally has no discriminator. Any discriminator other than the
 * exact V2 literal is rejected instead of being treated as a legacy draft.
 * Both schemas are strict, so cross-version and unknown fields fail closed.
 */
export function parseFoundationContent(raw: unknown): FoundationDraft {
  if (hasOwnSchemaVersion(raw)) {
    if (raw.schemaVersion !== 2) {
      throw new Error(
        `Unsupported foundation schemaVersion: ${String(raw.schemaVersion)}`,
      )
    }
    return FoundationDraftV2Schema.parse(raw)
  }
  return FoundationDraftV1Schema.parse(raw)
}

/**
 * Parse renderer/main draft content into the editable Foundation union.
 * Legacy V1 may carry rawResponse in its outer persisted payload; it is never
 * part of editable truth. V2 remains exact and rejects rawResponse.
 */
export function parseEditableFoundationContent(raw: unknown): FoundationDraft {
  if (
    typeof raw === 'object'
    && raw !== null
    && !hasOwnSchemaVersion(raw)
    && Object.prototype.hasOwnProperty.call(raw, 'rawResponse')
  ) {
    const { rawResponse, ...content } = raw as Record<string, unknown>
    if (rawResponse !== undefined && typeof rawResponse !== 'string') {
      throw new Error('Foundation V1 rawResponse must be a string')
    }
    return parseFoundationContent(content)
  }
  return parseFoundationContent(raw)
}

/** Discriminate content after it has crossed parseFoundationContent. */
export function isFoundationV2Content(
  content: FoundationDraft,
): content is FoundationDraftV2 {
  return 'schemaVersion' in content && content.schemaVersion === 2
}

export function workshopSectionsFor(
  content: FoundationDraftV1,
): typeof V1_WORKSHOP_SECTION_ORDER
export function workshopSectionsFor(
  content: FoundationDraftV2,
): typeof V2_WORKSHOP_SECTION_ORDER
export function workshopSectionsFor(
  content: FoundationDraft,
): typeof V1_WORKSHOP_SECTION_ORDER | typeof V2_WORKSHOP_SECTION_ORDER
export function workshopSectionsFor(
  content: FoundationDraft,
): typeof V1_WORKSHOP_SECTION_ORDER | typeof V2_WORKSHOP_SECTION_ORDER {
  const parsed = parseFoundationContent(content)
  return isFoundationV2Content(parsed)
    ? V2_WORKSHOP_SECTION_ORDER
    : V1_WORKSHOP_SECTION_ORDER
}

/**
 * Editable fields include the V2 synopsis without turning it into a fifth
 * structural Workshop tab or Architect progress section.
 */
export function editableWorkshopFieldsFor(
  content: FoundationDraftV1,
): typeof V1_WORKSHOP_SECTION_ORDER
export function editableWorkshopFieldsFor(
  content: FoundationDraftV2,
): readonly ['synopsis', ...typeof V2_WORKSHOP_SECTION_ORDER]
export function editableWorkshopFieldsFor(
  content: FoundationDraft,
): typeof V1_WORKSHOP_SECTION_ORDER | readonly ['synopsis', ...typeof V2_WORKSHOP_SECTION_ORDER]
export function editableWorkshopFieldsFor(
  content: FoundationDraft,
): typeof V1_WORKSHOP_SECTION_ORDER | readonly ['synopsis', ...typeof V2_WORKSHOP_SECTION_ORDER] {
  const parsed = parseFoundationContent(content)
  return isFoundationV2Content(parsed)
    ? ['synopsis', ...V2_WORKSHOP_SECTION_ORDER]
    : V1_WORKSHOP_SECTION_ORDER
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortJsonKeys(value), null, 2)
}

/** Canonical serialized form shared by the format gate, diffing, and UI. */
export function canonicalArchitectCodexJson(entries: unknown): string {
  return canonicalJson(ArchitectCodexEntriesSchema.parse(entries))
}

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonKeys)
  }
  if (typeof value !== 'object' || value === null) {
    return value
  }

  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, child]) => [key, sortJsonKeys(child)]),
  )
}

/** Read a section as canonical text; V2 Codex is stable, pretty JSON. */
export function readWorkshopSection(
  content: FoundationDraft,
  section: WorkshopSectionId,
): string {
  const parsed = parseFoundationContent(content)
  if (isFoundationV2Content(parsed)) {
    switch (section) {
      case 'synopsis':
        return parsed.synopsis ?? ''
      case 'storyFrame':
        return parsed.story_frame
      case 'volumeMap':
        return parsed.volume_map
      case 'codexEntries':
        return canonicalArchitectCodexJson(parsed.codex_entries)
      case 'pendingHooks':
        return parsed.pending_hooks
      case 'roles':
      case 'bookRules':
        throw new Error(`Section ${section} is not available in Foundation V2`)
    }
  }

  switch (section) {
    case 'synopsis':
      throw new Error('Section synopsis is not available in Foundation V1')
    case 'storyFrame':
      return parsed.storyFrame
    case 'volumeMap':
      return parsed.volumeMap
    case 'roles':
      return parsed.roles
    case 'bookRules':
      return parsed.bookRules
    case 'pendingHooks':
      return parsed.pendingHooks
    case 'codexEntries':
      throw new Error('Section codexEntries is not available in Foundation V1')
  }
}

export function replaceWorkshopTextSection(
  content: FoundationDraftV1,
  section: V1WorkshopSectionId,
  value: string,
): FoundationDraftV1
export function replaceWorkshopTextSection(
  content: FoundationDraftV2,
  section: V2WorkshopTextSectionId,
  value: string,
): FoundationDraftV2
export function replaceWorkshopTextSection(
  content: FoundationDraft,
  section: WorkshopTextSectionId,
  value: string,
): FoundationDraft
export function replaceWorkshopTextSection(
  content: FoundationDraft,
  section: WorkshopTextSectionId,
  value: string,
): FoundationDraft {
  if (typeof value !== 'string') {
    throw new TypeError('Workshop text section value must be a string')
  }

  const parsed = parseFoundationContent(content)
  if (isFoundationV2Content(parsed)) {
    switch (section) {
      case 'synopsis':
        return FoundationDraftV2Schema.parse({ ...parsed, synopsis: value })
      case 'storyFrame':
        return FoundationDraftV2Schema.parse({ ...parsed, story_frame: value })
      case 'volumeMap':
        return FoundationDraftV2Schema.parse({ ...parsed, volume_map: value })
      case 'pendingHooks':
        return FoundationDraftV2Schema.parse({ ...parsed, pending_hooks: value })
      case 'roles':
      case 'bookRules':
        throw new Error(`Section ${section} is not available in Foundation V2`)
    }
  }

  switch (section) {
    case 'synopsis':
      throw new Error('Section synopsis is not available in Foundation V1')
    case 'storyFrame':
      return FoundationDraftV1Schema.parse({ ...parsed, storyFrame: value })
    case 'volumeMap':
      return FoundationDraftV1Schema.parse({ ...parsed, volumeMap: value })
    case 'roles':
      return FoundationDraftV1Schema.parse({ ...parsed, roles: value })
    case 'bookRules':
      return FoundationDraftV1Schema.parse({ ...parsed, bookRules: value })
    case 'pendingHooks':
      return FoundationDraftV1Schema.parse({ ...parsed, pendingHooks: value })
  }
}

/** Codex replacement is V2-only and always validates the complete strict array. */
export function replaceArchitectCodexEntries(
  content: FoundationDraft,
  entries: unknown,
): FoundationDraftV2 {
  const parsed = parseFoundationContent(content)
  if (!isFoundationV2Content(parsed)) {
    throw new Error('Architect Codex entries are not available in Foundation V1')
  }

  const codexEntries: ArchitectCodexEntries =
    ArchitectCodexEntriesSchema.parse(entries)
  return FoundationDraftV2Schema.parse({
    ...parsed,
    codex_entries: codexEntries,
  })
}

/** Throw before applying a revision from one foundation generation to another. */
export function assertSameFoundationVersion(
  current: FoundationDraft,
  next: FoundationDraft,
): void {
  const currentParsed = parseFoundationContent(current)
  const nextParsed = parseFoundationContent(next)
  const currentVersion = isFoundationV2Content(currentParsed) ? 2 : 1
  const nextVersion = isFoundationV2Content(nextParsed) ? 2 : 1
  if (currentVersion !== nextVersion) {
    throw new Error(
      `Foundation version mismatch: current V${currentVersion}, next V${nextVersion}`,
    )
  }
}

function fnv1a32(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** Stable compact fingerprint for dirty checks and section revision guards. */
export function sectionFingerprint(
  content: FoundationDraft,
  section: WorkshopSectionId,
): string {
  const parsed = parseFoundationContent(content)
  const version = isFoundationV2Content(parsed) ? 2 : 1
  const canonical = readWorkshopSection(parsed, section)
  return `foundation-v${version}:${section}:${canonical.length}:${fnv1a32(canonical)}`
}

export function canonicalSectionCharLength(
  content: FoundationDraft,
  section: WorkshopSectionId,
): number {
  return readWorkshopSection(content, section).length
}
