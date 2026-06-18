import type { BibleSnapshotRecord } from '@muses/writing-contracts'
import type { BookBibleDraftEditableContent, DraftRevision } from '../../shared/ipc-contract.js'

export interface BibleSnapshotRef {
  revision: number
  label: string
  source: DraftRevision['source']
  createdAt: string
  trigger: 'auto' | 'manual'
  diffStats?: { added: number; removed: number }
}

const BIBLE_FIELDS = ['storyFrame', 'volumeMap', 'roles', 'bookRules', 'pendingHooks'] as const

export function serializeBibleContent(content: BookBibleDraftEditableContent): string {
  return JSON.stringify(content)
}

export function parseBibleContent(serialized: string): BookBibleDraftEditableContent {
  const parsed: unknown = JSON.parse(serialized)
  if (!isBibleContent(parsed)) {
    throw new Error('Invalid serialized bible content')
  }
  return parsed
}

export function toBibleSnapshotRecord(revision: DraftRevision, ownerId: string): BibleSnapshotRecord {
  const payload: BibleSnapshotRecord['payload'] = {
    content: serializeBibleContent(revision.content),
    source: revision.source,
    ...(revision.baseRevision !== undefined ? { baseRevision: revision.baseRevision } : {}),
    ...(revision.diffStats !== undefined ? { diffStats: revision.diffStats } : {}),
  }
  return {
    id: `${ownerId}:${revision.version}`,
    ownerKind: 'bible',
    ownerId,
    version: revision.version,
    label: revision.label,
    trigger: revisionTrigger(revision.source),
    protected: false,
    takenAt: revision.createdAt,
    payload,
  }
}

export function toBibleSnapshotRef(revision: DraftRevision): BibleSnapshotRef {
  return {
    revision: revision.version,
    label: revision.label,
    source: revision.source,
    createdAt: revision.createdAt,
    trigger: revisionTrigger(revision.source),
    ...(revision.diffStats !== undefined ? { diffStats: revision.diffStats } : {}),
  }
}

function revisionTrigger(source: DraftRevision['source']): 'auto' | 'manual' {
  return source === 'manual' || source === 'user-live-edit' ? 'manual' : 'auto'
}

function isBibleContent(value: unknown): value is BookBibleDraftEditableContent {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return BIBLE_FIELDS.every((field) => typeof record[field] === 'string')
}
