// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import type { AuditReport } from '@muses/writing-contracts'
import { useChapterAudit, type VisibleSeverities } from './use-chapter-audit'

const ALL_VISIBLE: VisibleSeverities = { block: true, warn: true, info: true }

function issue(
  id: string,
  severity: 'block' | 'warn' | 'info',
  evidence?: string,
): AuditReport['issues'][number] {
  return {
    id,
    severity,
    dimension: `dim-${id}`,
    description: `desc-${id}`,
    evidence,
  }
}

function report(chapter: number, issues: AuditReport['issues']): AuditReport {
  return {
    reportId: `audit-${chapter}`,
    generatedAt: '2026-06-08T00:00:00.000Z',
    chapter,
    passed: issues.every((i) => i.severity !== 'block'),
    issues,
    summary: 'summary',
    generatedBy: {
      agent: { name: 'auditor', version: '0.0.1' },
      promptRef: { agent: 'auditor', version: '1.0.0', language: 'zh', domain: 'webnovel' },
      model: 'm',
      provider: 'p',
    },
  }
}

describe('useChapterAudit', () => {
  const readChapter = vi.fn()

  beforeEach(() => {
    readChapter.mockReset()
    ;(window as unknown as { muses: { audit: { readChapter: typeof readChapter } } }).muses = {
      audit: { readChapter },
    }
  })

  afterEach(() => {
    delete (window as unknown as { muses?: unknown }).muses
  })

  it('returns empty state when bookId or chapter is null', async () => {
    const { result } = renderHook(() =>
      useChapterAudit(null, null, 'text', ALL_VISIBLE),
    )
    expect(result.current.hasReport).toBe(false)
    expect(result.current.loading).toBe(false)
    expect(readChapter).not.toHaveBeenCalled()
  })

  it('loads report and splits exact/fuzzy anchors from none', async () => {
    const prose = '第一行\n他笑着说：“走吧。”\n第三行'
    readChapter.mockResolvedValue({
      report: report(1, [
        issue('a', 'block', '他笑着说：“走吧。”'),
        issue('b', 'warn', '完全不存在的句子'),
      ]),
      resolvedIds: [],
    })

    const { result } = renderHook(() =>
      useChapterAudit('bk1', 1, prose, ALL_VISIBLE),
    )

    await waitFor(() => expect(result.current.hasReport).toBe(true))
    expect(result.current.anchored).toEqual([
      { line: 2, issues: [expect.objectContaining({ id: 'a' })] },
    ])
    expect(result.current.unplaced).toEqual([expect.objectContaining({ id: 'b' })])
    expect(result.current.unresolvedCount).toBe(2)
  })

  it('filters resolved issues and severity visibility', async () => {
    readChapter.mockResolvedValue({
      report: report(1, [
        issue('a', 'block', '第一行'),
        issue('b', 'info', '第一行'),
      ]),
      resolvedIds: ['a'],
    })

    const { result } = renderHook(() =>
      useChapterAudit('bk1', 1, '第一行\n第二行', { block: true, warn: true, info: false }),
    )

    await waitFor(() => expect(result.current.unresolvedCount).toBe(1))
    expect(result.current.anchored).toHaveLength(0)
    expect(result.current.unplaced).toHaveLength(0)
  })

  it('aggregates multiple issues on the same line', async () => {
    readChapter.mockResolvedValue({
      report: report(1, [
        issue('a', 'warn', '第一行'),
        issue('b', 'info', '第一行'),
      ]),
      resolvedIds: [],
    })

    const { result } = renderHook(() =>
      useChapterAudit('bk1', 1, '第一行\n第二行', ALL_VISIBLE),
    )

    await waitFor(() => expect(result.current.anchored).toHaveLength(1))
    expect(result.current.anchored[0]!.line).toBe(1)
    expect(result.current.anchored[0]!.issues).toHaveLength(2)
  })

  it('markResolved reduces unresolvedCount optimistically', async () => {
    readChapter.mockResolvedValue({
      report: report(1, [issue('a', 'warn', '第一行'), issue('b', 'info', '第二行')]),
      resolvedIds: [],
    })

    const { result } = renderHook(() =>
      useChapterAudit('bk1', 1, '第一行\n第二行', ALL_VISIBLE),
    )

    await waitFor(() => expect(result.current.unresolvedCount).toBe(2))
    act(() => result.current.markResolved('a'))
    expect(result.current.unresolvedCount).toBe(1)
    expect(result.current.anchored).toHaveLength(1)
    expect(result.current.anchored[0]!.issues).toHaveLength(1)
  })

  it('debounces localContent before recomputing anchors', async () => {
    readChapter.mockResolvedValue({
      report: report(1, [issue('a', 'warn', '目标句')]),
      resolvedIds: [],
    })

    const { result, rerender } = renderHook(
      ({ content }: { content: string }) => useChapterAudit('bk1', 1, content, ALL_VISIBLE),
      { initialProps: { content: '无关内容' } },
    )

    await waitFor(() => expect(result.current.hasReport).toBe(true))
    expect(result.current.unplaced).toHaveLength(1)

    rerender({ content: '前缀\n目标句\n后缀' })
    expect(result.current.unplaced).toHaveLength(1)

    await waitFor(() => expect(result.current.anchored).toHaveLength(1), { timeout: 600 })
  })

  it('does not recompute anchors on unrelated parent re-renders', async () => {
    readChapter.mockResolvedValue({
      report: report(1, [issue('a', 'warn', '锚点句')]),
      resolvedIds: [],
    })

    let renderCount = 0
    const { result, rerender } = renderHook(
      ({ tick }: { tick: number }) => {
        renderCount += 1
        void tick
        return useChapterAudit('bk1', 1, '锚点句', ALL_VISIBLE)
      },
      { initialProps: { tick: 0 } },
    )

    await waitFor(() => expect(result.current.hasReport).toBe(true))
    await waitFor(() => expect(result.current.anchored).toHaveLength(1))
    const anchoredBefore = result.current.anchored
    const countBefore = renderCount

    rerender({ tick: 1 })
    expect(renderCount).toBeGreaterThan(countBefore)
    expect(result.current.anchored).toBe(anchoredBefore)
  })
})
