// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import { ChapterPanel } from './ChapterPanel.js'
import { WorkshopProvider } from '../workshop-context.js'
import type {
  OutlineDocument,
  OutlineNode,
  OutlineNodePlan,
} from '@muses/writing-contracts'

// T5: ChapterPanel derives generate-plan busy/book-singleton from useLiveRuns.
// Mock it so existing tests see no live runs and the book-singleton test can
// inject a generate-plan run on a different node.
let mockLiveRuns: Array<Record<string, unknown>> = []
vi.mock('../../../../hooks/use-live-runs.js', () => ({
  useLiveRuns: () => ({
    runs: mockLiveRuns,
    snapshotVersion: 0,
    loading: false,
    refresh: vi.fn(),
    command: vi.fn(),
  }),
}))

type SynopsisShape = OutlineNode['synopsis']

// T6 — execution-plan generation entry in the Pipeline tab:
// generate / regenerate(抽卡), stale badge, and the version-conflict
// (stale-base) 用这份/重抽 prompt. Plan generation goes through the
// new outline.generatePlan IPC bridge (lulu T1-5 data layer).

const now = '2026-01-01T00:00:00Z'

function synopsis(reviewState: SynopsisShape['reviewState']): SynopsisShape {
  return {
    synopsisTemplate: 'chapter-default',
    summary: '',
    beats: [],
    constraints: { mustInclude: [], mustAvoid: [] },
    reviewState,
  } as SynopsisShape
}

function makeChapter(overrides: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id: 'ch-1',
    type: 'chapter',
    version: 0,
    title: 'Chapter One',
    synopsis: synopsis('certified'),
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    pipelineChapter: 2,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as OutlineNode
}

function makePlan(overrides: Partial<OutlineNodePlan> = {}): OutlineNodePlan {
  return {
    id: 'plan-1',
    nodeId: 'ch-1',
    memo: '冷开场→系统弹窗→现场勘查',
    goal: '排查系统误报',
    threadRefs: [],
    status: 'approved',
    derivedFromNodeVersion: 0,
    resolvedCodexSnapshot: {},
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    source: 'planner',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as OutlineNodePlan
}

function makeDoc(node: OutlineNode, plans: Record<string, OutlineNodePlan>): OutlineDocument {
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version: 7,
    rootId: 'root',
    nodes: {
      root: {
        id: 'root',
        type: 'book',
        version: 0,
        title: 'Book',
        synopsis: synopsis('human_draft'),
        contentStatus: 'planned',
        provenance: { source: 'human' },
        children: [node.id],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      } as OutlineNode,
      [node.id]: node,
    },
    plans,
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

let generatePlan: ReturnType<typeof vi.fn>
let abortGeneratePlan: ReturnType<typeof vi.fn>

beforeEach(() => {
  mockLiveRuns = []
  generatePlan = vi.fn().mockResolvedValue({ outcome: 'applied', doc: {} })
  abortGeneratePlan = vi.fn().mockResolvedValue({ ok: true })
  ;(window as unknown as { muses: unknown }).muses = {
    outline: {
      updateSynopsis: vi.fn().mockResolvedValue(undefined),
      certify: vi.fn().mockResolvedValue(undefined),
      markStale: vi.fn().mockResolvedValue(undefined),
      generatePlan,
      abortGeneratePlan,
    },
  }
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

function renderPanel(node: OutlineNode, plans: Record<string, OutlineNodePlan> = {}) {
  const doc = makeDoc(node, plans)
  const utils = render(
    <WorkshopProvider>
      <ChapterPanel
        node={node}
        doc={doc}
        bookId="b1"
        x={400}
        top={100}
        cardHeight={110}
        stageWidth={2000}
        onClose={() => {}}
      />
    </WorkshopProvider>,
  )
  // switch to the Pipeline tab
  const pipelineTab = Array.from(utils.container.querySelectorAll('button[role="tab"]')).find(
    (b) => b.textContent?.includes('Pipeline'),
  ) as HTMLButtonElement
  act(() => {
    fireEvent.click(pipelineTab)
  })
  return utils
}

function findButton(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  )
}

// SP-F T3 (B1): a real activePlan.memo on disk is body-only — no
// frontmatter, first line is a `## ` heading (= out.body from the
// planner). A fixture WITH a leading `---` block would not exercise the
// frontmatter-reconstruction path this suite is here to guard.
const BODY_ONLY_MEMO = [
  '## 当前任务',
  '林秋潜入档案室，找到烧毁信件的存根副本。',
  '',
  '## 读者此刻在等什么',
  '1) 信件内容是否证实旧案',
  '2) 访客的真实身份',
].join('\n')

describe('ChapterPanel — Pipeline tab plan generation (T6)', () => {
  it('shows the 生成执行计划 button when certified and no plan', () => {
    const { container } = renderPanel(makeChapter())
    expect(findButton(container, '生成执行计划')).toBeDefined()
  })

  it('shows a certify-first hint (no generate button) when uncertified and no plan', () => {
    const { container } = renderPanel(makeChapter({ synopsis: synopsis('human_draft') }))
    expect(findButton(container, '生成执行计划')).toBeUndefined()
    expect(container.textContent).toContain('需先认证大纲')
  })

  it('calls generatePlan with doc.version as baseVersion and disables the button while busy', () => {
    generatePlan.mockReturnValue(new Promise(() => {})) // never resolves -> stays busy
    const { container } = renderPanel(makeChapter())
    const btn = findButton(container, '生成执行计划')!
    act(() => {
      fireEvent.click(btn)
    })
    expect(generatePlan).toHaveBeenCalledWith(
      expect.objectContaining({ bookId: 'b1', chapter: 2, baseVersion: 7 }),
    )
    expect(findButton(container, '生成执行计划')!.disabled).toBe(true)
  })

  it('offers 用这份 / 重抽 on a stale-base outcome', async () => {
    generatePlan.mockResolvedValue({
      outcome: 'stale-base',
      plan: { nodeId: 'ch-1', goal: 'g' },
      currentVersion: 9,
    })
    const { container } = renderPanel(makeChapter())
    await act(async () => {
      fireEvent.click(findButton(container, '生成执行计划')!)
    })
    await waitFor(() => expect(container.textContent).toContain('大纲在生成期间变了'))
    expect(findButton(container, '用这份')).toBeDefined()
    expect(findButton(container, '重抽')).toBeDefined()
  })

  it('marks the plan 纲已过时 when derivedFromNodeVersion < node.version', () => {
    const node = makeChapter({ version: 8, activePlanId: 'plan-1' })
    const { container } = renderPanel(node, {
      'plan-1': makePlan({ derivedFromNodeVersion: 5, status: 'approved' }),
    })
    expect(container.textContent).toContain('纲已过时')
  })
})

describe('ChapterPanel — Pipeline tab plan generation v2 (T5 keep-alive + T7 nodeId wiring)', () => {
  function toPipeline(container: HTMLElement) {
    const tab = Array.from(container.querySelectorAll('button[role="tab"]')).find(
      (b) => b.textContent?.includes('Pipeline'),
    ) as HTMLButtonElement
    act(() => {
      fireEvent.click(tab)
    })
  }

  it('generates for a certified chapter that has no pipelineChapter (sends nodeId, omits chapter)', () => {
    generatePlan.mockReturnValue(new Promise(() => {})) // stay busy
    const { container } = renderPanel(makeChapter({ pipelineChapter: undefined }))
    const btn = findButton(container, '生成执行计划')
    expect(btn).toBeDefined() // certified ⇒ button renders even without a chapter number
    act(() => {
      fireEvent.click(btn!)
    })
    expect(generatePlan).toHaveBeenCalledWith(
      expect.objectContaining({ bookId: 'b1', nodeId: 'ch-1', baseVersion: 7 }),
    )
    const arg = generatePlan.mock.calls[0]![0] as Record<string, unknown>
    expect('chapter' in arg).toBe(false) // no pipelineChapter ⇒ backend probes/backfills
  })

  it('surfaces the 缺少章节号 copy on a needs-pipeline-chapter outcome', async () => {
    generatePlan.mockResolvedValue({ outcome: 'needs-pipeline-chapter' })
    const { container } = renderPanel(makeChapter({ pipelineChapter: undefined }))
    await act(async () => {
      fireEvent.click(findButton(container, '生成执行计划')!)
    })
    await waitFor(() => expect(container.textContent).toContain('缺少章节号'))
  })

  it('surfaces the 章节号冲突 copy on a chapter-conflict outcome', async () => {
    generatePlan.mockResolvedValue({ outcome: 'chapter-conflict' })
    const { container } = renderPanel(makeChapter({ pipelineChapter: undefined }))
    await act(async () => {
      fireEvent.click(findButton(container, '生成执行计划')!)
    })
    await waitFor(() => expect(container.textContent).toContain('章节号冲突'))
  })

  it('keeps the busy state across a panel unmount + remount (reducer-owned, not local state)', () => {
    generatePlan.mockReturnValue(new Promise(() => {})) // never resolves -> stays busy
    const node = makeChapter()
    const doc = makeDoc(node, {})
    const panel = (
      <ChapterPanel
        node={node}
        doc={doc}
        bookId="b1"
        x={400}
        top={100}
        cardHeight={110}
        stageWidth={2000}
        onClose={() => {}}
      />
    )
    const { container, rerender } = render(<WorkshopProvider>{panel}</WorkshopProvider>)
    toPipeline(container)
    act(() => {
      fireEvent.click(findButton(container, '生成执行计划')!)
    })
    expect(findButton(container, '生成执行计划')!.disabled).toBe(true)

    rerender(<WorkshopProvider>{null}</WorkshopProvider>)
    rerender(<WorkshopProvider>{panel}</WorkshopProvider>)
    toPipeline(container)
    expect(findButton(container, '生成执行计划')!.disabled).toBe(true)
  })

  it('shows a spinner + 取消 while busy and calls abortGeneratePlan on 取消', () => {
    generatePlan.mockReturnValue(new Promise(() => {})) // stay busy
    const { container } = renderPanel(makeChapter())
    act(() => {
      fireEvent.click(findButton(container, '生成执行计划')!)
    })
    expect(container.querySelector('.ow-plan-busy')).not.toBeNull()
    const cancel = findButton(container, '取消')
    expect(cancel).toBeDefined()
    act(() => {
      fireEvent.click(cancel!)
    })
    expect(abortGeneratePlan).toHaveBeenCalledWith({ bookId: 'b1' })
    expect(container.querySelector('.ow-plan-busy')).toBeNull() // GEN_CLEAR cleared busy
  })
})

describe('ChapterPanel — generate-plan book singleton (T5 / 验收②)', () => {
  it('disables the generate button + shows a reason when another chapter in the book is generating', () => {
    mockLiveRuns = [
      { type: 'generate-plan', id: 'gp-b1', bookId: 'b1', runningNodeId: 'ch-OTHER', status: 'running', startedAt: 1 },
    ]
    const { container } = renderPanel(makeChapter())
    const btn = findButton(container, '生成执行计划')!
    expect(btn.disabled).toBe(true)
    expect(btn.title).toContain('正在生成执行计划')
  })

  it('leaves the generate button enabled when the book has no generate-plan run', () => {
    mockLiveRuns = []
    const { container } = renderPanel(makeChapter())
    expect(findButton(container, '生成执行计划')!.disabled).toBe(false)
  })
})

describe('ChapterPanel — Pipeline tab plan reconstruction + PlanCards (SP-F T3)', () => {
  it('B1: reconstructs frontmatter from OutlineNodePlan fields and renders PlanCards for a body-only memo', () => {
    const node = makeChapter({ activePlanId: 'plan-1', pipelineChapter: 5 })
    const { container } = renderPanel(node, {
      'plan-1': makePlan({
        goal: '让林秋确认信件真伪',
        threadRefs: ['旧案', '烧信'],
        memo: BODY_ONLY_MEMO,
        status: 'approved',
      }),
    })
    // PlanCards rendered (not the flat memo-wall dump) — .tx-plan-card is
    // PlanCards' own root, only present when parsePlanMemo succeeded.
    expect(container.querySelector('.tx-plan-card')).not.toBeNull()
    expect(container.textContent).toContain('让林秋确认信件真伪')
    expect(container.textContent).toContain('当前任务')
    expect(container.textContent).toContain('读者此刻在等什么')
  })

  it('B4: planState (纲已过时) + wordBudget render outside PlanCards when reconstruction succeeds and the plan is stale', () => {
    const node = makeChapter({ activePlanId: 'plan-1', version: 8 })
    const { container } = renderPanel(node, {
      'plan-1': makePlan({
        goal: '让林秋确认信件真伪',
        memo: BODY_ONLY_MEMO,
        wordBudget: 2800,
        derivedFromNodeVersion: 5,
        status: 'approved',
      }),
    })
    expect(container.querySelector('.tx-plan-card')).not.toBeNull()
    expect(container.textContent).toContain('纲已过时')
    expect(container.textContent).toContain('2800')
  })

  it('B3: a staleBase conflict outranks activePlan — only the conflict UI renders, PlanCards does not', async () => {
    generatePlan.mockResolvedValue({
      outcome: 'stale-base',
      plan: { nodeId: 'ch-1', goal: 'g' },
      currentVersion: 9,
    })
    const node = makeChapter({ activePlanId: 'plan-1' })
    const { container } = renderPanel(node, {
      'plan-1': makePlan({ goal: '既有计划', memo: BODY_ONLY_MEMO }),
    })
    expect(container.querySelector('.tx-plan-card')).not.toBeNull() // plan renders before reroll
    await act(async () => {
      fireEvent.click(findButton(container, '重新抽卡')!)
    })
    await waitFor(() => expect(container.textContent).toContain('大纲在生成期间变了'))
    expect(container.querySelector('.tx-plan-card')).toBeNull()
    expect(findButton(container, '用这份')).toBeDefined()
    expect(findButton(container, '重抽')).toBeDefined()
  })

  it('parse-null fallback: empty goal falls back to the flat memo dump without crashing', () => {
    const node = makeChapter({ activePlanId: 'plan-1' })
    const { container } = renderPanel(node, {
      'plan-1': makePlan({ goal: '', memo: BODY_ONLY_MEMO }),
    })
    expect(container.querySelector('.tx-plan-card')).toBeNull()
    expect(container.querySelector('.ow-plan-card')).not.toBeNull()
    expect(container.textContent).toContain('林秋潜入档案室')
    expect(findButton(container, '重新抽卡')).toBeDefined()
  })
})
