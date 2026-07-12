// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { mergeAcceptedStreamCandidate } from './section-rewrite-merge'

function issue(overrides: Partial<MarkerIssue>): MarkerIssue {
  return {
    id: 'issue-1',
    dimension: '角色区分度',
    severity: 'warn',
    section: 'roles',
    evidence: '低信任，观察癖，证据洁癖，冷幽默，抗压型善意',
    description: '标记内容在角色正文中',
    suggestion: '改写正文标签',
    anchor: { matchQuality: 'exact' },
    ...overrides,
  }
}

describe('mergeAcceptedStreamCandidate', () => {
  it('replaces the roles CONTENT occurrence when the issue anchor points at matching metadata', () => {
    const evidence = '低信任，观察癖，证据洁癖，冷幽默，抗压型善意'
    const raw = [
      '---ROLE---',
      'name: 米可',
      `traits: ${evidence}`,
      '---CONTENT---',
      `核心标签：${evidence}。`,
    ].join('\n')
    const metaStart = raw.indexOf(evidence)

    const merged = mergeAcceptedStreamCandidate({
      field: 'roles',
      sectionText: raw,
      issue: issue({
        evidence,
        anchor: {
          matchQuality: 'exact',
          charStart: metaStart,
          charEnd: metaStart + evidence.length,
        },
      }),
      candidate: '低信任但愿意校准证据链',
    })

    expect(merged).toContain(`traits: ${evidence}`)
    expect(merged).toContain('---ROLE---\nname: 米可')
    expect(merged).toContain('---CONTENT---')
    expect(merged).toContain('核心标签：低信任但愿意校准证据链。')
    expect(merged).not.toContain(`核心标签：${evidence}。`)
  })
})
