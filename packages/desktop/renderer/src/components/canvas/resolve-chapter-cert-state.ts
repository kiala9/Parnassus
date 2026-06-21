import type { OutlineDocument } from '@muses/writing-contracts'
export type ChapterCertState =
  | { kind: 'none' }
  | { kind: 'certified' }
  | { kind: 'uncertified'; nodeId: string; version: number }
export function resolveChapterCertState(doc: OutlineDocument, chapter: number): ChapterCertState {
  const node = Object.values(doc.nodes).find(
    (n) => n.type === 'chapter' && n.pipelineChapter === chapter,
  )
  if (!node) return { kind: 'none' }
  if (node.synopsis.reviewState === 'certified') return { kind: 'certified' }
  return { kind: 'uncertified', nodeId: node.id, version: node.version }
}
