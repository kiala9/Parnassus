import { describe, expect, it } from 'vitest'
import { __testing } from './WorkshopScreen.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const { computeNavTargets } = __testing

const now = '2026-01-01T00:00:00Z'

function makeChapter(
  id: string,
  pipelineChapter: number | undefined,
  overrides: Partial<OutlineNode> = {},
): OutlineNode {
  return {
    id,
    type: 'chapter',
    version: 0,
    title: `Chapter ${pipelineChapter ?? id}`,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    ...(pipelineChapter !== undefined ? { pipelineChapter } : {}),
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as OutlineNode
}

function makeVolume(id: string, childIds: string[], title = id): OutlineNode {
  return {
    id,
    type: 'volume',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'volume-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: childIds,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
}

function makeDoc(
  rootChildren: string[],
  rest: Record<string, OutlineNode>,
): OutlineDocument {
  const nodes: Record<string, OutlineNode> = {
    root: {
      id: 'root',
      type: 'book',
      version: 0,
      title: 'Book',
      synopsis: {
        synopsisTemplate: 'volume-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      contentStatus: 'planned',
      provenance: { source: 'human' },
      children: rootChildren,
      wordCount: 0,
      createdAt: now,
      updatedAt: now,
    } as OutlineNode,
    ...rest,
  }
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version: 0,
    rootId: 'root',
    nodes,
    plans: {},
    certifications: {},
    proposals: {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  } as OutlineDocument
}

describe('computeNavTargets — chip navigation anchor derivation', () => {
  it('returns all-null targets when doc is null', () => {
    const t = computeNavTargets(null)
    expect(t.firstVolumeId).toBeNull()
    expect(t.firstChapterId).toBeNull()
    expect(t.firstCertifiedChapterId).toBeNull()
    expect(t.nextEligibleChapterId).toBeNull()
  })

  it('returns all-null when the root has no children', () => {
    const doc = makeDoc([], {})
    const t = computeNavTargets(doc)
    expect(t.firstVolumeId).toBeNull()
    expect(t.firstChapterId).toBeNull()
  })

  it('walks root.children for volumes — not Object.values iteration order', () => {
    // Intentionally insert "vol-z" first in the nodes record but
    // list "vol-a" first in root.children. The structural traversal
    // should follow root.children, not the insertion order.
    const doc = makeDoc(['vol-a', 'vol-z'], {
      'vol-z': makeVolume('vol-z', []),
      'vol-a': makeVolume('vol-a', []),
    })
    expect(computeNavTargets(doc).firstVolumeId).toBe('vol-a')
  })

  it('finds firstChapter by pipelineChapter ascending across volumes', () => {
    const doc = makeDoc(['vol-1', 'vol-2'], {
      'vol-1': makeVolume('vol-1', ['ch-5', 'ch-2']),
      'vol-2': makeVolume('vol-2', ['ch-1']),
      'ch-5': makeChapter('ch-5', 5),
      'ch-2': makeChapter('ch-2', 2),
      'ch-1': makeChapter('ch-1', 1),
    })
    const t = computeNavTargets(doc)
    expect(t.firstChapterId).toBe('ch-1')
  })

  it('handles chapters directly under root (no volume wrapper)', () => {
    const doc = makeDoc(['ch-1', 'ch-2'], {
      'ch-1': makeChapter('ch-1', 1),
      'ch-2': makeChapter('ch-2', 2),
    })
    const t = computeNavTargets(doc)
    expect(t.firstChapterId).toBe('ch-1')
    expect(t.firstVolumeId).toBeNull()
  })

  it('chapters with undefined pipelineChapter sort last so seeded ones win', () => {
    const doc = makeDoc(['vol-1'], {
      'vol-1': makeVolume('vol-1', ['ch-new', 'ch-1']),
      'ch-new': makeChapter('ch-new', undefined),
      'ch-1': makeChapter('ch-1', 1),
    })
    expect(computeNavTargets(doc).firstChapterId).toBe('ch-1')
  })

  it('firstCertifiedChapterId is null when no chapter is certified', () => {
    const doc = makeDoc(['vol-1'], {
      'vol-1': makeVolume('vol-1', ['ch-1']),
      'ch-1': makeChapter('ch-1', 1),
    })
    expect(computeNavTargets(doc).firstCertifiedChapterId).toBeNull()
  })

  it('firstCertifiedChapterId picks the earliest certified chapter', () => {
    const doc = makeDoc(['vol-1'], {
      'vol-1': makeVolume('vol-1', ['ch-1', 'ch-2', 'ch-3']),
      'ch-1': makeChapter('ch-1', 1),
      'ch-2': makeChapter('ch-2', 2, {
        synopsis: {
          synopsisTemplate: 'chapter-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'certified',
        },
      } as Partial<OutlineNode>),
      'ch-3': makeChapter('ch-3', 3, {
        synopsis: {
          synopsisTemplate: 'chapter-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'certified',
        },
      } as Partial<OutlineNode>),
    })
    expect(computeNavTargets(doc).firstCertifiedChapterId).toBe('ch-2')
  })

  it('nextEligibleChapterId requires certified AND planned status', () => {
    const certifiedDrafted = makeChapter('ch-1', 1, {
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
      contentStatus: 'drafted',
      wordCount: 2400,
    } as Partial<OutlineNode>)
    const certifiedPlanned = makeChapter('ch-2', 2, {
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    } as Partial<OutlineNode>)

    const doc = makeDoc(['vol-1'], {
      'vol-1': makeVolume('vol-1', ['ch-1', 'ch-2']),
      'ch-1': certifiedDrafted,
      'ch-2': certifiedPlanned,
    })
    const t = computeNavTargets(doc)
    expect(t.firstCertifiedChapterId).toBe('ch-1')
    // ch-1 is certified but drafted, so the next eligible target is ch-2.
    expect(t.nextEligibleChapterId).toBe('ch-2')
  })

  it('nextEligibleChapterId is null when no chapter is both certified and planned', () => {
    const doc = makeDoc(['vol-1'], {
      'vol-1': makeVolume('vol-1', ['ch-1']),
      'ch-1': makeChapter('ch-1', 1),
    })
    expect(computeNavTargets(doc).nextEligibleChapterId).toBeNull()
  })
})
