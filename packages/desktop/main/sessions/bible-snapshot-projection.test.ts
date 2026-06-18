import { describe, expect, it } from 'vitest'
import { BibleSnapshotRecordSchema } from '@muses/writing-contracts'
import type { BookBibleDraftEditableContent, DraftRevision } from '../../shared/ipc-contract.js'
import {
  parseBibleContent,
  serializeBibleContent,
  toBibleSnapshotRecord,
  toBibleSnapshotRef,
} from './bible-snapshot-projection.js'

const collisionContent: BookBibleDraftEditableContent = {
  storyFrame: '第一行\n<<volumeMap>>\n伪标题不应切段',
  volumeMap: '<<storyFrame>> starts this section\n结尾无换行',
  roles: '',
  bookRules: '  \n\t',
  pendingHooks: 'hook one\nhook two',
}

function revision(source: DraftRevision['source']): DraftRevision {
  return {
    version: 4,
    label: '实时编辑',
    content: collisionContent,
    createdAt: '2026-06-18T00:00:00.000Z',
    source,
    baseRevision: 3,
    diffStats: { added: 12, removed: 5 },
  }
}

describe('bible snapshot projection', () => {
  it('serializes editable bible content with marker collisions losslessly', () => {
    const encoded = serializeBibleContent(collisionContent)

    expect(parseBibleContent(encoded)).toEqual(collisionContent)
    expect(JSON.parse(encoded)).toEqual(collisionContent)
  })

  it('projects a DraftRevision into a schema-valid BibleSnapshotRecord', () => {
    const record = toBibleSnapshotRecord(revision('user-live-edit'), 'bible')

    expect(BibleSnapshotRecordSchema.parse(record)).toMatchObject({
      id: 'bible:4',
      ownerKind: 'bible',
      ownerId: 'bible',
      version: 4,
      trigger: 'manual',
      protected: false,
      payload: {
        source: 'user-live-edit',
        baseRevision: 3,
        diffStats: { added: 12, removed: 5 },
      },
    })
    expect(parseBibleContent(record.payload.content)).toEqual(collisionContent)
  })

  it('maps manual-like revision sources to manual trigger and generated sources to auto', () => {
    expect(toBibleSnapshotRecord(revision('manual'), 'bible').trigger).toBe('manual')
    expect(toBibleSnapshotRecord(revision('user-live-edit'), 'bible').trigger).toBe('manual')
    expect(toBibleSnapshotRecord(revision('architect'), 'bible').trigger).toBe('auto')
    expect(toBibleSnapshotRecord(revision('ai-revise'), 'bible').trigger).toBe('auto')
  })

  it('projects a renderer-safe bible snapshot ref', () => {
    expect(toBibleSnapshotRef(revision('user-live-edit'))).toEqual({
      revision: 4,
      label: '实时编辑',
      source: 'user-live-edit',
      createdAt: '2026-06-18T00:00:00.000Z',
      trigger: 'manual',
      diffStats: { added: 12, removed: 5 },
    })
  })
})
