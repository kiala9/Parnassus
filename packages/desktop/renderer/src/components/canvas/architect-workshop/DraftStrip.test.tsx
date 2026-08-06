// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftIndex,
  BookBibleDraftWithDiff,
} from '../../../../../shared/ipc-contract'
import { correctListScroll, DraftStrip, type DraftStripProps } from './DraftStrip'

type DraftSummary = BookBibleDraftIndex['drafts'][number]

const draftStatuses: readonly DraftSummary['status'][] = [
  'generating',
  'pending',
  'superseded',
  'manual-edit',
  'final',
]

const scores = [undefined, 45, 58, 72, 86, 67, 79, undefined, 74, 91, 52, 83] as const

function makeDrafts(): DraftSummary[] {
  return Array.from({ length: 12 }, (_, offset) => {
    const index = offset + 1
    const score = scores[offset]
    return {
      index,
      status: draftStatuses[offset % draftStatuses.length]!,
      createdAt: `2026-07-10T${String(offset).padStart(2, '0')}:00:00.000Z`,
      activeRevision: (offset % 4) + 1,
      revisionCount: (offset % 4) + 1,
      ...(score === undefined ? {} : { auditTotalScore: score }),
      ...(index === 6 ? { hasWorkingDraft: true } : {}),
    }
  })
}

function editableContent(prefix: string): BookBibleDraftEditableContent {
  return {
    storyFrame: `${prefix} story`,
    volumeMap: `${prefix} volumes`,
    roles: `${prefix} roles`,
    bookRules: `${prefix} rules`,
    pendingHooks: `${prefix} hooks`,
  }
}

function makeAudit(totalScore: number) {
  return {
    passed: totalScore >= 60,
    totalScore,
    dimensions: [{ name: '结构', score: totalScore, feedback: 'fixture' }],
    overallFeedback: `audit ${totalScore}`,
  }
}

function makeActiveDraft(): BookBibleDraftWithDiff {
  const v1 = editableContent('v1')
  const v2 = editableContent('v2')
  const v3 = editableContent('v3')
  return {
    index: 4,
    status: 'manual-edit',
    createdAt: '2026-07-10T09:42:00.000Z',
    activeRevision: 3,
    finalRevision: 2,
    revisions: [
      {
        version: 1,
        label: '初次架构',
        content: v1,
        createdAt: '2026-07-09T20:05:00.000Z',
        source: 'architect',
        auditReport: makeAudit(54),
      },
      {
        version: 2,
        label: '大江夜涉',
        content: v2,
        createdAt: '2026-07-09T22:18:00.000Z',
        source: 'manual',
        baseRevision: 1,
        auditReport: makeAudit(86),
        diffStats: { added: 412, removed: 87 },
      },
      {
        version: 3,
        label: '角色声口修订',
        content: v3,
        createdAt: '2026-07-10T09:42:00.000Z',
        source: 'manual',
        baseRevision: 2,
        auditReport: makeAudit(72),
        diffStats: { added: 31, removed: 12 },
      },
    ],
    architectOutput: v3,
    auditReport: makeAudit(72),
  }
}

function renderStrip(overrides: Partial<DraftStripProps> = {}) {
  const props: DraftStripProps = {
    drafts: makeDrafts(),
    activeIndex: 4,
    finalIndex: 5,
    onSelect: vi.fn(),
    ...overrides,
  }
  return { ...render(<DraftStrip {...props} />), props }
}

function rect(left: number, right: number): DOMRect {
  return {
    x: left,
    y: 0,
    left,
    right,
    top: 0,
    bottom: 184,
    width: right - left,
    height: 184,
    toJSON: () => ({}),
  }
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.scrollBy = vi.fn()
  Element.prototype.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('DraftStrip card rail', () => {
  it('shows compact strip metadata and scrolls from the top controls', () => {
    const { container } = renderStrip()
    const top = container.querySelector<HTMLElement>('.aw-strip-top')!
    const strip = container.querySelector<HTMLElement>('.aw-drafts-strip')!

    expect(within(top).getByText('稿件序列')).toBeInTheDocument()
    expect(within(top).getByText('12 个稿件 · 当前 4 / 12')).toBeInTheDocument()
    expect(top.textContent).not.toContain('《')

    fireEvent.click(within(top).getByRole('button', { name: '向左滚动' }))
    fireEvent.click(within(top).getByRole('button', { name: '向右滚动' }))
    expect(strip.scrollBy).toHaveBeenNthCalledWith(1, { left: -320, behavior: 'smooth' })
    expect(strip.scrollBy).toHaveBeenNthCalledWith(2, { left: 320, behavior: 'smooth' })
  })

  it('renders twelve draft cards with one tab face and a version label each', () => {
    const { container } = renderStrip()

    const cards = Array.from(container.querySelectorAll<HTMLElement>('.aw-draft-card'))
    expect(cards).toHaveLength(12)
    expect(screen.getAllByRole('tab')).toHaveLength(12)

    cards.forEach((card, offset) => {
      const index = offset + 1
      expect(card.tagName).toBe('ARTICLE')
      expect(card).toHaveAttribute('data-index', String(index))
      expect(card).toHaveAttribute('data-version', `v${(offset % 4) + 1}`)
      expect(within(card).getAllByRole('tab')).toHaveLength(1)
      expect(within(card).getByRole('tab', { name: `草稿 ${index}` })).toHaveClass('aw-draft-face')
      expect(within(card).getByText(String(index))).toHaveClass('aw-draft-number')
      const versionLabel = index === 4
        ? 'v4 · 当前'
        : `v${(offset % 4) + 1}`
      expect(within(card).getByText(versionLabel, { exact: true })).toHaveClass('aw-draft-version')
    })
  })

  it('shows the five status chips, score bands, meters, and working marker', () => {
    const { container } = renderStrip()
    const card = (index: number) => (
      container.querySelector<HTMLElement>(`.aw-draft-card[data-index="${index}"]`)
    )!

    expect(within(card(1)).getByText('生成中')).toHaveClass('aw-draft-status-chip')
    expect(within(card(2)).getByText('待审核')).toHaveClass('aw-draft-status-chip')
    expect(within(card(3)).getByText('已替代')).toHaveClass('aw-draft-status-chip')
    expect(within(card(4)).getByText('手动编辑')).toHaveClass('aw-draft-status-chip')
    expect(within(card(5)).getByText('最终稿')).toHaveClass('aw-draft-status-chip')

    expect(card(2).querySelector('.aw-draft-score-meter')).toHaveAttribute('data-band', 'red')
    expect(card(4).querySelector('.aw-draft-score-meter')).toHaveAttribute('data-band', 'yellow')
    expect(card(5).querySelector('.aw-draft-score-meter')).toHaveAttribute('data-band', 'green')
    expect(within(card(2)).getByText('45')).toHaveClass('aw-draft-score-value')
    expect(within(card(6)).getByLabelText('有未保存编辑')).toBeInTheDocument()
  })

  it('shows no live pill on the active generating+stalled card — recovery stays in the viewer', () => {
    const stalledBody: BookBibleDraftWithDiff = {
      ...makeActiveDraft(),
      index: 1,
      status: 'generating',
      stalled: true,
      auditReport: null,
    }
    const drafts = makeDrafts()
    const { auditTotalScore: _omitScore, ...firstDraft } = drafts[0]!
    void _omitScore
    drafts[0] = { ...firstDraft, status: 'generating' }
    const { container } = renderStrip({
      drafts,
      activeIndex: 1,
      activeDraft: stalledBody,
    })
    const active = container.querySelector<HTMLElement>('.aw-draft-card[data-index="1"]')!
    expect(active).toHaveAttribute('data-status', 'stalled')
    // Cards express active state or nothing — never the terminal 生成中断
    // label, and never recovery copy (that lives in the Draft Viewer).
    expect(active.querySelector('.aw-draft-status-chip')).toBeNull()
    expect(active.textContent).not.toContain('生成中断')
    expect(active.textContent).not.toContain('待继续')
    expect(active.querySelector('.aw-spinner')).toBeNull()
  })

  it('retires the old off-screen return indicators in focus-window mode', () => {
    const { container } = renderStrip({ activeIndex: 6 })

    expect(screen.getByRole('tab', { name: '草稿 6' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(container.querySelector('.aw-drafts-anchor')).toBeNull()
    expect(screen.queryByRole('button', { name: '回到草稿 6' })).toBeNull()
  })
})

describe('DraftStrip active version drawer', () => {
  function renderDrawer(overrides: Partial<DraftStripProps> = {}) {
    return renderStrip({
      activeIndex: 4,
      activeDraft: makeActiveDraft(),
      activeRevision: 3,
      finalRevisionForActive: 2,
      hasWorkingDraftForActive: true,
      onSwitchRevision: vi.fn(),
      onCommitFork: vi.fn(),
      canFork: true,
      ...overrides,
    })
  }

  function renderDrawer12() {
    const revisions = Array.from({ length: 12 }, (_, i) => ({
      version: i + 1,
      label: `修订 ${i + 1}`,
      content: editableContent(`v${i + 1}`),
      createdAt: `2026-07-11T0${(i % 9) + 1}:00:00+08:00`,
      source: 'manual' as const,
    }))
    return renderDrawer({
      activeDraft: { ...makeActiveDraft(), revisions, activeRevision: 12 },
      activeRevision: 12,
      finalRevisionForActive: 2,
    })
  }

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'scrollIntoView')
  })

  it('mounts one drawer beside, not inside, the active card face', () => {
    const { container } = renderDrawer()
    const activeCard = container.querySelector<HTMLElement>('.aw-draft-card[data-index="4"]')!
    const inactiveCard = container.querySelector<HTMLElement>('.aw-draft-card[data-index="3"]')!
    const face = within(activeCard).getByRole('tab', { name: '草稿 4' })
    const drawer = within(activeCard).getByLabelText('当前稿子版本')

    expect(container.querySelectorAll('.aw-version-drawer')).toHaveLength(1)
    expect(inactiveCard.querySelector('.aw-version-drawer')).not.toBeInTheDocument()
    expect(face.contains(drawer)).toBe(false)
    expect(within(activeCard).getAllByRole('tab')).toHaveLength(1)
    expect(within(drawer).getAllByRole('option')).toHaveLength(3)

    const finalRow = within(drawer).getByRole('option', { name: /v2.*大江夜涉/ })
    expect(finalRow).toHaveClass('is-final')
    expect(within(finalRow).getByText('终')).toHaveClass('aw-version-final-mark')
  })

  describe('version row context menu', () => {
    it('opens a menu on right-click with rename / final / purge', () => {
      renderDrawer()

      fireEvent.contextMenu(screen.getByRole('option', { name: /v1.*初次架构/ }))

      const menu = document.querySelector('.context-menu')
      expect(menu).not.toBeNull()
      expect(within(menu as HTMLElement).getByText('重命名')).toBeInTheDocument()
      expect(within(menu as HTMLElement).getByText('设为终稿')).toBeInTheDocument()
      expect(within(menu as HTMLElement).getByText('清除')).toBeInTheDocument()
      // Reuses the shared sidebar menu skin rather than inventing a third look.
      expect(document.querySelector('.context-menu-backdrop')).not.toBeNull()
      expect(menu!.querySelector('.context-menu-item-danger')).not.toBeNull()
      // Containment regression: .aw-draft-card has contain:layout +
      // overflow:hidden — a menu rendered inside the card subtree is its
      // fixed-position prisoner and never visible in a real browser. It must
      // live under <body> (portal), outside every card.
      expect(menu!.closest('.aw-draft-card')).toBeNull()
      expect(menu!.parentElement?.closest('[class*="aw-"]') ?? null).toBeNull()
    })

    it('renames through an inline row, never window.prompt', () => {
      const onRenameRevision = vi.fn()
      renderDrawer({ onRenameRevision })

      fireEvent.contextMenu(screen.getByRole('option', { name: /v1.*初次架构/ }))
      fireEvent.click(screen.getByText('重命名'))
      const input = screen.getByLabelText('重命名版本')
      fireEvent.change(input, { target: { value: '开局版' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      expect(onRenameRevision).toHaveBeenCalledWith(1, '开局版')
    })

    it('disables 设为终稿 on the revision that already is final', () => {
      renderDrawer()

      fireEvent.contextMenu(screen.getByRole('option', { name: /v2.*大江夜涉/ }))

      const item = screen.getByText('设为终稿').closest('button')
      expect(item).toBeDisabled()
    })

    it('disables 设为终稿 while an AI revision owns the draft', () => {
      renderDrawer({ finalizationDisabled: true })

      fireEvent.contextMenu(screen.getByRole('option', { name: /v1.*初次架构/ }))

      const item = screen.getByText('设为终稿').closest('button')
      expect(item).toBeDisabled()
      expect(item).toHaveAttribute('title', '请先完成或取消当前 AI 修改')
    })

    it('purges after confirmation and names the version in the prompt', () => {
      const onPurgeRevision = vi.fn()
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
      renderDrawer({ onPurgeRevision })

      fireEvent.contextMenu(screen.getByRole('option', { name: /v1.*初次架构/ }))
      fireEvent.click(screen.getByText('清除'))

      expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('初次架构'))
      expect(onPurgeRevision).toHaveBeenCalledWith(1)
      confirmSpy.mockRestore()
    })

    it('does nothing when the purge confirmation is cancelled', () => {
      const onPurgeRevision = vi.fn()
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
      renderDrawer({ onPurgeRevision })

      fireEvent.contextMenu(screen.getByRole('option', { name: /v1.*初次架构/ }))
      fireEvent.click(screen.getByText('清除'))

      expect(onPurgeRevision).not.toHaveBeenCalled()
      confirmSpy.mockRestore()
    })

    it('offers no menu while a run owns the draft', () => {
      renderDrawer({ actionsDisabled: true })

      fireEvent.contextMenu(screen.getByRole('option', { name: /v1.*初次架构/ }))

      expect(document.querySelector('.context-menu')).toBeNull()
    })
  })

  it('switches revision rows and saves the working edit through the inline naming row', () => {
    // Regression: this used to go through window.prompt(), which is a no-op
    // in Electron renderers (returns null) — the button was silently dead in
    // the real app while the mocked test stayed green.
    const onSwitchRevision = vi.fn()
    const onCommitFork = vi.fn()
    renderDrawer({ onSwitchRevision, onCommitFork })

    fireEvent.click(screen.getByRole('option', { name: /v1.*初次架构/ }))
    expect(onSwitchRevision).toHaveBeenCalledOnce()
    expect(onSwitchRevision).toHaveBeenCalledWith(1)

    fireEvent.click(screen.getByRole('button', { name: '保存当前编辑为新版本' }))
    const input = screen.getByRole('textbox', { name: '版本名称' })
    fireEvent.change(input, { target: { value: '角色声口再修' } })
    fireEvent.click(screen.getByRole('button', { name: '确认保存新版本' }))
    expect(onCommitFork).toHaveBeenCalledOnce()
    expect(onCommitFork).toHaveBeenCalledWith('角色声口再修')
  })

  it('commits on Enter and cancels on Escape without saving', () => {
    const onCommitFork = vi.fn()
    renderDrawer({ onCommitFork })

    fireEvent.click(screen.getByRole('button', { name: '保存当前编辑为新版本' }))
    const input = screen.getByRole('textbox', { name: '版本名称' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onCommitFork).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox', { name: '版本名称' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存当前编辑为新版本' }))
    const again = screen.getByRole('textbox', { name: '版本名称' })
    fireEvent.change(again, { target: { value: '  夜修  ' } })
    fireEvent.keyDown(again, { key: 'Enter' })
    expect(onCommitFork).toHaveBeenCalledWith('夜修')
  })

  it('refuses to commit a blank version label', () => {
    const onCommitFork = vi.fn()
    renderDrawer({ onCommitFork })

    fireEvent.click(screen.getByRole('button', { name: '保存当前编辑为新版本' }))
    const input = screen.getByRole('textbox', { name: '版本名称' })
    fireEvent.change(input, { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: '确认保存新版本' })).toBeDisabled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCommitFork).not.toHaveBeenCalled()
  })

  it('suggests a unique manual revision label instead of repeating 修改版', () => {
    const baseDraft = makeActiveDraft()
    const activeDraft: BookBibleDraftWithDiff = {
      ...baseDraft,
      revisions: [
        ...(baseDraft.revisions ?? []),
        {
          version: 4,
          label: '修改版',
          content: editableContent('v4'),
          createdAt: '2026-07-11T10:00:00.000Z',
          source: 'manual',
        },
        {
          version: 5,
          label: '修改版 2',
          content: editableContent('v5'),
          createdAt: '2026-07-11T11:00:00.000Z',
          source: 'manual',
        },
      ],
    }
    renderDrawer({ activeDraft })

    fireEvent.click(screen.getByRole('button', { name: '保存当前编辑为新版本' }))

    expect(screen.getByRole('textbox', { name: '版本名称' })).toHaveValue('修改版 3')
  })

  it('keeps the save control visible but disabled when there is no forkable edit', () => {
    renderDrawer({ canFork: false })

    expect(screen.getByLabelText('当前稿子版本')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: /保存.*新版本/ })
    expect(save).toBeDisabled()
    expect(save).toHaveAttribute('title', '当前没有可保存的编辑')
  })

  it('surfaces the save pause reason on the single focus-window control', () => {
    renderDrawer({ savePausedReason: 'AI 修改进行中，保存已暂停' })

    const save = screen.getByRole('button', { name: '保存当前编辑为新版本' })
    expect(save).toBeDisabled()
    expect(save).toHaveTextContent('保存已暂停')
    expect(save).toHaveAttribute('title', 'AI 修改进行中，保存已暂停')
  })

  it('shows the in-flight state on the single focus-window save control', () => {
    renderDrawer({ saveInFlight: true })

    const save = screen.getByRole('button', { name: '保存当前编辑为新版本' })
    expect(save).toBeDisabled()
    expect(save).toHaveTextContent('保存中…')
    expect(save).toHaveAttribute('title', '正在保存新版本')
  })

  it('shows the UI-selected revision on the active card face', () => {
    const { container } = renderDrawer({ activeRevision: 3 })
    const activeCard = container.querySelector<HTMLElement>('.aw-draft-card[data-index="4"]')!

    expect(within(activeCard).getByText('v3 · 当前', { exact: true })).toHaveClass('aw-draft-version')
    expect(activeCard).toHaveAttribute('data-version', 'v3')
  })

  it('disables both revision rows and save while the workshop is running', () => {
    const onSwitchRevision = vi.fn()
    const onCommitFork = vi.fn()
    renderDrawer({
      onSwitchRevision,
      onCommitFork,
      actionsDisabled: true,
    })

    screen.getAllByRole('option').forEach((row) => expect(row).toBeDisabled())
    const save = screen.getByRole('button', { name: /保存.*新版本/ })
    expect(save).toBeDisabled()

    fireEvent.click(screen.getByRole('option', { name: /v1.*初次架构/ }))
    fireEvent.click(save)
    expect(onSwitchRevision).not.toHaveBeenCalled()
    expect(onCommitFork).not.toHaveBeenCalled()
  })

  it('drawer traversal uses focus({preventScroll:true}) and never scrollIntoView', () => {
    renderDrawer12()
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    const rows = screen.getAllByRole('option')
    rows[0]!.focus()
    focusSpy.mockClear()
    for (let i = 0; i < 11; i++) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    }
    expect(document.activeElement).toBe(rows[11])
    for (const call of focusSpy.mock.calls) {
      expect(call[0]).toEqual({ preventScroll: true })
    }
    expect(focusSpy).toHaveBeenCalledTimes(11)
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    focusSpy.mockRestore()
  })

  it('face ArrowDown entry also passes preventScroll:true', () => {
    renderDrawer12()
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    const face = screen.getByRole('tab', { name: '草稿 4' })
    face.focus()
    focusSpy.mockClear()
    fireEvent.keyDown(face, { key: 'ArrowDown' })
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    focusSpy.mockRestore()
  })

  it('ArrowUp/Home/End clamp without wrap', () => {
    renderDrawer12()
    const rows = screen.getAllByRole('option')
    rows[0]!.focus()
    fireEvent.keyDown(rows[0]!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(rows[0])
    fireEvent.keyDown(rows[0]!, { key: 'End' })
    expect(document.activeElement).toBe(rows[11])
    fireEvent.keyDown(rows[11]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows[11])
    fireEvent.keyDown(rows[11]!, { key: 'Home' })
    expect(document.activeElement).toBe(rows[0])
  })

  it('corrects list scrollTop per the rect formula, clamped', () => {
    const list = document.createElement('ul')
    const row = document.createElement('button')
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect)
    Object.defineProperty(list, 'clientHeight', { value: 120, configurable: true })
    Object.defineProperty(list, 'scrollHeight', { value: 408, configurable: true })
    list.scrollTop = 0
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 260, height: 34 } as DOMRect)
    correctListScroll(list, row)
    expect(list.scrollTop).toBe(74)
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 100 - 74 + 40, height: 34 } as DOMRect)
    correctListScroll(list, row)
    expect(list.scrollTop).toBe(40)
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 100 - 40 + 500, height: 34 } as DOMRect)
    correctListScroll(list, row)
    expect(list.scrollTop).toBe(288)
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 100 - 288 - 50, height: 34 } as DOMRect)
    correctListScroll(list, row)
    expect(list.scrollTop).toBe(0)
  })
})

describe('DraftStrip embedded drawer keyboard contract', () => {
  it('keeps inactive hover, focus, and ArrowDown inert', () => {
    vi.useFakeTimers()
    const inactiveDraft: BookBibleDraftWithDiff = {
      ...makeActiveDraft(),
      index: 3,
    }
    renderStrip({
      activeIndex: 4,
      activeDraft: inactiveDraft,
    })

    const inactiveFace = screen.getByRole('tab', { name: '草稿 3' })
    inactiveFace.focus()
    fireEvent.mouseEnter(inactiveFace)
    act(() => vi.advanceTimersByTime(300))
    fireEvent.keyDown(inactiveFace, { key: 'ArrowDown' })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(inactiveFace).toHaveFocus()
  })

  it('moves ArrowDown from the active face to the first enabled drawer option', () => {
    renderStrip({
      activeIndex: 4,
      activeDraft: makeActiveDraft(),
      activeRevision: 3,
    })

    const activeFace = screen.getByRole('tab', { name: '草稿 4' })
    activeFace.focus()
    fireEvent.keyDown(activeFace, { key: 'ArrowDown' })

    expect(screen.getAllByRole('option')[0]).toHaveFocus()
  })
})

describe('DraftStrip FLIP motion', () => {
  it('keeps one drawer shell mounted while cold draft data resolves', () => {
    const { rerender, props } = renderStrip({
      activeIndex: 4,
      activeDraft: null,
    })
    const loadingDrawer = screen.getByLabelText('当前稿子版本')

    expect(loadingDrawer).toHaveAttribute('aria-busy', 'true')
    expect(within(loadingDrawer).getByText('载入版本…')).toBeInTheDocument()

    rerender(<DraftStrip {...props} activeDraft={makeActiveDraft()} />)
    const readyDrawer = screen.getByLabelText('当前稿子版本')

    expect(readyDrawer).toBe(loadingDrawer)
    expect(readyDrawer).toHaveAttribute('aria-busy', 'false')
    expect(within(readyDrawer).getAllByRole('option')).toHaveLength(3)
  })

  it('moves unchanged sibling cards with FLIP transforms, then centers the active card', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    }))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.classList.contains('aw-draft-card')) return rect(0, 0)
      const index = Number(this.dataset.index)
      let left = 0
      for (let cursor = 1; cursor < index; cursor += 1) {
        const previous = document.querySelector<HTMLElement>(
          `.aw-draft-card[data-index="${cursor}"]`,
        )
        left += (previous?.classList.contains('is-active') ? 376 : 104) + 8
      }
      const width = this.classList.contains('is-active') ? 376 : 104
      return rect(left, left + width)
    })

    const { container, rerender, props } = renderStrip({
      activeIndex: 4,
      activeDraft: makeActiveDraft(),
    })
    fireEvent.click(screen.getByRole('tab', { name: '草稿 7' }))
    rerender(
      <DraftStrip
        {...props}
        activeIndex={7}
        activeDraft={makeActiveDraft()}
      />,
    )

    const card = (index: number) => (
      container.querySelector<HTMLElement>(`.aw-draft-card[data-index="${index}"]`)
    )!
    const strip = container.querySelector<HTMLElement>('.aw-drafts-strip')!
    Object.defineProperties(strip, {
      clientWidth: { configurable: true, value: 600 },
      scrollWidth: { configurable: true, value: 1600 },
    })
    Object.defineProperties(card(7), {
      offsetLeft: { configurable: true, value: 900 },
      offsetWidth: { configurable: true, value: 376 },
    })
    expect(card(5)).toHaveStyle({ transform: 'translateX(272px)' })
    expect(card(6)).toHaveStyle({ transform: 'translateX(272px)' })
    expect(card(4)).not.toHaveClass('is-flip-moving')
    expect(card(7)).not.toHaveClass('is-flip-moving')

    act(() => frames.shift()?.(16))
    expect(card(5)).toHaveClass('is-flip-moving')
    expect(card(5)).toHaveStyle({ transform: 'translateX(0px)' })

    fireEvent.transitionEnd(card(5), { propertyName: 'transform' })
    expect(strip.scrollTo).toHaveBeenCalledWith({
      left: 788,
      behavior: 'smooth',
    })
    expect(screen.getByRole('tab', { name: '草稿 7' }).scrollIntoView).not.toHaveBeenCalled()
  })

  it('clamps rightmost centering inside the strip without moving outer ancestors', () => {
    const requestFrame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', requestFrame)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    const { container, rerender, props } = renderStrip({
      activeIndex: 4,
      activeDraft: makeActiveDraft(),
    })
    const strip = container.querySelector<HTMLElement>('.aw-drafts-strip')!
    const rightmostCard = container.querySelector<HTMLElement>('.aw-draft-card[data-index="12"]')!
    Object.defineProperties(strip, {
      clientWidth: { configurable: true, value: 600 },
      scrollWidth: { configurable: true, value: 1400 },
    })
    Object.defineProperties(rightmostCard, {
      offsetLeft: { configurable: true, value: 1120 },
      offsetWidth: { configurable: true, value: 376 },
    })

    fireEvent.click(screen.getByRole('tab', { name: '草稿 12' }))
    rerender(
      <DraftStrip
        {...props}
        activeIndex={12}
        activeDraft={{ ...makeActiveDraft(), index: 12 }}
      />,
    )

    expect(requestFrame).not.toHaveBeenCalled()
    expect(strip.scrollTo).toHaveBeenCalledWith({
      left: 800,
      behavior: 'auto',
    })
    expect(screen.getByRole('tab', { name: '草稿 12' }).scrollIntoView).not.toHaveBeenCalled()
  })

})
