// prose-viewport.test.ts — TBO Ship1 B4 banner matrix (attempt type × cause).
import { describe, it, expect } from 'vitest'
import type { BoardsView, AttemptNode } from './boards-view'
import { resolveViewport } from './prose-viewport'

function proseWith(attempts: AttemptNode[]): BoardsView['prose'] {
  return {
    attempts,
    attemptText: {},
    editOps: {},
    headAttemptId: null,
    streamingAttemptId: null,
    legacy: false,
  } as unknown as BoardsView['prose']
}

function node(over: Partial<AttemptNode>): AttemptNode {
  return {
    attemptId: 'a2',
    seq: 2,
    agent: 'reviser',
    stage: 'revising',
    status: 'failed',
    label: '稿 2',
    issueIds: [],
    parentAttemptId: 'a1',
    reason: 'boom',
    ...over,
  } as AttemptNode
}

function bannerFor(n: AttemptNode): string | undefined {
  return resolveViewport(proseWith([n]), n.attemptId).banner
}

describe('prose-viewport banner: type × cause (TBO Ship1 B4)', () => {
  it('cancelled WRITING attempt says 写作尝试已取消, not 修订失败', () => {
    const banner = bannerFor(node({
      agent: 'writer', stage: 'writing', status: 'aborted',
      reason: 'user-cancelled', causeCategory: 'cancelled',
    }))
    expect(banner).toContain('本次写作尝试已取消')
    expect(banner).not.toContain('修订失败')
  })

  it('reviser tool-fail says 修订失败（工具连败）', () => {
    const banner = bannerFor(node({
      status: 'failed', reason: 'max_tool_errors', causeCategory: 'tool-fail',
    }))
    expect(banner).toContain('本稿修订失败（工具连败）')
  })

  it('reviser provider-error says 修订失败（模型服务出错）', () => {
    const banner = bannerFor(node({
      status: 'failed', reason: 'PiAiProviderError: 500', causeCategory: 'provider-error',
    }))
    expect(banner).toContain('本稿修订失败（模型服务出错）')
  })

  it('old archive (no causeCategory): failed revising falls back to status wording with raw reason', () => {
    const banner = bannerFor(node({ status: 'failed', reason: '401 auth failed' }))
    expect(banner).toContain('本稿修订失败')
    expect(banner).toContain('401 auth failed')
    expect(banner).not.toContain('（')
  })

  it('old archive (no causeCategory): aborted writing attempt is typed honestly as 写作尝试', () => {
    const banner = bannerFor(node({
      agent: 'writer', stage: 'writing', status: 'aborted', reason: 'aborted',
    }))
    expect(banner).toContain('本次写作尝试已中止')
  })
})

describe('prose-viewport unkept flag (TBO Ship1 B3)', () => {
  it('failed/aborted selection sets unkept and counts applied ops in the banner', () => {
    const failedNode = node({ status: 'failed', reason: 'guard_failed' })
    const prose = proseWith([failedNode])
    ;(prose as { editOps: Record<string, unknown[]> }).editOps = {
      a2: [
        { opId: 'op-1', seq: 1, attemptId: 'a2', state: 'applied', tool: 'replace_range', issueIds: [], summary: 's1' },
        { opId: 'op-2', seq: 2, attemptId: 'a2', state: 'applied', tool: 'insert', issueIds: [], summary: 's2' },
        { opId: 'op-3', seq: 3, attemptId: 'a2', state: 'failed', tool: 'replace_range', issueIds: [], summary: 's3' },
      ],
    }
    const res = resolveViewport(prose, 'a2')
    expect(res.unkept).toBe(true)
    expect(res.banner).toContain('该稿 2 处改动未保留')
  })

  it('working reviser selection does NOT set unkept (its edits are being kept)', () => {
    const working = node({ status: 'working' })
    const res = resolveViewport(proseWith([working]), 'a2')
    expect(res.unkept).toBeUndefined()
    expect(res.banner).toBeUndefined()
  })

  it('committed selection does NOT set unkept', () => {
    const committed = node({ status: 'committed', revision: 'sha256:x' })
    const res = resolveViewport(proseWith([committed]), 'a2')
    expect(res.unkept).toBeUndefined()
  })
})
