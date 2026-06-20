import { describe, expect, it } from 'vitest'
import { resolveChapterCertState } from './resolve-chapter-cert-state'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'
const now = '2026-01-01T00:00:00Z'
function node(id: string, ch: number, reviewState: string): OutlineNode {
  return { id, type: 'chapter', version: 3, title: id,
    synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState },
    contentStatus: 'planned', provenance: { source: 'human' }, children: [], pipelineChapter: ch, wordCount: 0, createdAt: now, updatedAt: now } as OutlineNode
}
function doc(nodes: OutlineNode[]): OutlineDocument {
  return { schemaVersion: 1, bookId: 'b', version: 0, rootId: 'root',
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), plans: {}, certifications: {}, proposals: {},
    transactionJournals: {}, proposalImpacts: {}, codexLinks: {}, synopsisTemplates: {}, createdAt: now, updatedAt: now } as OutlineDocument
}
describe('resolveChapterCertState', () => {
  it('returns none when no node has that pipelineChapter', () => {
    expect(resolveChapterCertState(doc([node('a', 1, 'human_draft')]), 2)).toEqual({ kind: 'none' })
  })
  it('returns certified when the chapter node is certified', () => {
    expect(resolveChapterCertState(doc([node('a', 2, 'certified')]), 2)).toEqual({ kind: 'certified' })
  })
  it('returns uncertified with nodeId+version otherwise', () => {
    expect(resolveChapterCertState(doc([node('a', 2, 'human_draft')]), 2)).toEqual({ kind: 'uncertified', nodeId: 'a', version: 3 })
  })
})
