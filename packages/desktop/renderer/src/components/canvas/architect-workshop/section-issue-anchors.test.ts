import { describe, expect, it } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { reanchorSectionIssues } from './section-issue-anchors'

function issue(
  id: string,
  evidence: string,
  source: string,
): MarkerIssue {
  const charStart = source.indexOf(evidence)
  return {
    id,
    section: 'volumeMap',
    dimension: '开篇节奏',
    severity: 'block',
    evidence,
    description: `${id} description`,
    suggestion: `${id} suggestion`,
    anchor: {
      matchQuality: 'exact',
      line: 1,
      charStart,
      charEnd: charStart + evidence.length,
    },
  }
}

describe('reanchorSectionIssues', () => {
  it('moves a nearby second comment after the first rewrite changes text length', () => {
    const original = '开场。第一处问题。第二处问题。收束。'
    const issues = [
      issue('first', '第一处问题', original),
      issue('second', '第二处问题', original),
    ]
    const rewritten = '开场。第一处问题已经改写成更长的事件链。第二处问题。收束。'

    const anchored = reanchorSectionIssues(issues, rewritten, 'volumeMap')

    expect(anchored[1]?.anchor).toEqual({
      matchQuality: 'exact',
      line: 1,
      charStart: rewritten.indexOf('第二处问题'),
      charEnd: rewritten.indexOf('第二处问题') + '第二处问题'.length,
    })
  })

  it('unplaces a nearby second comment when the first rewrite also replaces its evidence', () => {
    const original = '开场。第一处问题。第二处问题。收束。'
    const issues = [
      issue('first', '第一处问题', original),
      issue('second', '第二处问题', original),
    ]
    const rewritten = '开场。两处问题已合并成新的事件链。收束。'

    const anchored = reanchorSectionIssues(issues, rewritten, 'volumeMap')

    expect(anchored[1]?.anchor).toEqual({ matchQuality: 'none' })
  })

  it('preserves an explicitly unresolved anchor instead of guessing from matching evidence', () => {
    const source = '开场。仍然存在的证据。收束。'
    const unresolved = {
      ...issue('unresolved', '仍然存在的证据', source),
      anchor: { matchQuality: 'none' as const },
    }

    const [anchored] = reanchorSectionIssues([unresolved], source, 'volumeMap')

    expect(anchored?.anchor).toEqual({ matchQuality: 'none' })
  })
})
