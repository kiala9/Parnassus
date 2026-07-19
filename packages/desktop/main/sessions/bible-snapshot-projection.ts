import type { BibleSnapshotRecord } from '@muses/writing-contracts'
import type { BibleSnapshotRef, BookBibleDraftEditableContent, DraftRevision } from '../../shared/ipc-contract.js'
import { parseFoundationContent } from '../../shared/bookbible-draft-content.js'

export function serializeBibleContent(content: BookBibleDraftEditableContent): string {
  return JSON.stringify(content)
}

export function parseBibleContent(serialized: string): BookBibleDraftEditableContent {
  return parseFoundationContent(JSON.parse(serialized))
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
