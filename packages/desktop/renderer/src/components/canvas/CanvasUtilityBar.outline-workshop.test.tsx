// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { CanvasUtilityBar } from './CanvasUtilityBar.js'

// Mock the hooks the bar consumes via composition. We only care about
// the outline-workshop entry contract here, not Pipeline / Routing
// wiring, so a minimal stub keeps the test focused.
vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({
    current: { bookId: 'b1', bookTitle: 'Test Book', currentChapter: 7 },
  }),
}))
vi.mock('../status/PipelinePhaseChip', () => ({
  PipelinePhaseChip: () => null,
}))
vi.mock('./BeginChapterButton', () => ({
  BeginChapterButton: () => null,
}))
vi.mock('./RoutingButton', () => ({
  RoutingButton: () => null,
}))
// PipelineConsoleButton calls useNotificationFeed (OutlinerRunCtx + seed
// provider). This suite is entry-contract only — stub unreadCount.
vi.mock('./notifications/use-notification-feed.js', () => ({
  useNotificationFeed: () => ({
    items: [],
    unreadCount: 0,
    actionContext: {},
    message: null,
    setMessage: vi.fn(),
    onActionError: vi.fn(),
  }),
}))

const noop = () => {}
const baseProps = {
  onToggleRightSidebar: noop,
  isRightSidebarVisible: false,
  onTogglePipeline: noop,
  isPipelineOpen: false,
  isRoutingOpen: false,
  onToggleRouting: noop,
  onBeginChapter: noop,
  runInFlight: false,
  hasBookBible: true,
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('CanvasUtilityBar — outline-workshop entry', () => {
  it('renders 大纲工坊 button when onOpenOutlineWorkshop is provided and bookBible is final', () => {
    const onOpen = vi.fn()
    const { getByTitle } = render(
      <CanvasUtilityBar {...baseProps} onOpenOutlineWorkshop={onOpen} />,
    )
    const btn = getByTitle('大纲工坊 — Timeline / Kanban')
    fireEvent.click(btn)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('hides 大纲工坊 button when onOpenOutlineWorkshop is undefined', () => {
    const { queryByTitle } = render(<CanvasUtilityBar {...baseProps} />)
    expect(queryByTitle('大纲工坊 — Timeline / Kanban')).toBeNull()
  })

  it('keeps 大纲工坊 navigation visible before bookBible is final', () => {
    const onOpen = vi.fn()
    const { getByTitle } = render(
      <CanvasUtilityBar
        {...baseProps}
        hasBookBible={false}
        onOpenOutlineWorkshop={onOpen}
      />,
    )
    fireEvent.click(getByTitle('大纲工坊 — Timeline / Kanban'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})

describe('CanvasUtilityBar — post-Chapter-1 workshop entry', () => {
  it('keeps the final BookBible workshop reachable for independent synopsis edits', () => {
    const onReopenWorkshop = vi.fn()
    const { getByTitle } = render(
      <CanvasUtilityBar
        {...baseProps}
        onReopenWorkshop={onReopenWorkshop}
      />,
    )

    const button = getByTitle('查看设定稿；已开始写作时仍可独立修改作品简介')
    fireEvent.click(button)
    expect(onReopenWorkshop).toHaveBeenCalledTimes(1)
  })

  it('keeps Workshop navigation visible for an audited pre-final draft', () => {
    const onReopenWorkshop = vi.fn()
    const { getByTitle } = render(
      <CanvasUtilityBar
        {...baseProps}
        hasBookBible={false}
        onReopenWorkshop={onReopenWorkshop}
      />,
    )

    fireEvent.click(getByTitle('查看设定稿；已开始写作时仍可独立修改作品简介'))
    expect(onReopenWorkshop).toHaveBeenCalledTimes(1)
  })
})

describe('CanvasUtilityBar — Codex management entry', () => {
  it('renders 秘典 button when handler is provided and bookBible is final', () => {
    const onOpen = vi.fn()
    const { getByTitle } = render(
      <CanvasUtilityBar {...baseProps} onOpenCodex={onOpen} />,
    )
    const btn = getByTitle('管理秘典')
    fireEvent.click(btn)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('hides 秘典 button when handler is undefined', () => {
    const { queryByTitle } = render(<CanvasUtilityBar {...baseProps} />)
    expect(queryByTitle('管理秘典')).toBeNull()
  })

  it('keeps 秘典 navigation visible before bookBible is final', () => {
    const onOpen = vi.fn()
    const { getByTitle } = render(
      <CanvasUtilityBar
        {...baseProps}
        hasBookBible={false}
        onOpenCodex={onOpen}
      />,
    )
    fireEvent.click(getByTitle('管理秘典'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
