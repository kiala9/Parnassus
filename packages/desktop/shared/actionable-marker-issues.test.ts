import { describe, expect, it } from 'vitest'
import {
  filterActionableMarkerIssues,
  hasExactUsableAnchor,
} from './actionable-marker-issues'
import type { MarkerIssue } from './ipc-contract'

function volumeIssue(
  overrides: Partial<MarkerIssue> = {},
): MarkerIssue {
  return {
    id: 'mk-vol',
    dimension: '卷纲',
    severity: 'warn',
    section: 'volumeMap',
    evidence: '主题正文',
    description: 'x',
    suggestion: 'y',
    anchor: { matchQuality: 'exact', charStart: 10, charEnd: 14 },
    ...overrides,
  }
}

describe('actionable-marker-issues', () => {
  it('keeps exact Volume Map / Hook issues', () => {
    const issues = [
      volumeIssue({ id: 'mk-keep' }),
      volumeIssue({
        id: 'mk-hook',
        section: 'pendingHooks',
        evidence: '父亲名字旁的红点',
      }),
    ]
    expect(filterActionableMarkerIssues(issues).map((row) => row.id)).toEqual([
      'mk-keep',
      'mk-hook',
    ])
  })

  it('drops Draft #7-style feedback-only Volume Map cards (matchQuality none)', () => {
    const bogus = volumeIssue({
      id: 'mk-704c0fb5fb5c',
      evidence: 'V001实验期、V004大学研究期、V005迷宫决策陷阱期',
      description: '反馈里的 paraphrasing，不在卷纲正文',
      anchor: { matchQuality: 'none' },
      semanticTargetAvailable: false,
    })
    expect(hasExactUsableAnchor(bogus)).toBe(false)
    expect(filterActionableMarkerIssues([bogus])).toEqual([])
  })

  it('leaves range-tool sections untouched even when unanchored', () => {
    const role: MarkerIssue = {
      id: 'mk-role',
      dimension: '角色',
      severity: 'info',
      section: 'roles',
      evidence: 'x',
      description: 'y',
      suggestion: 'z',
      anchor: { matchQuality: 'none' },
    }
    expect(filterActionableMarkerIssues([role])).toEqual([role])
  })
})
