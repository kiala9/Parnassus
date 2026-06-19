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

  it('hides 大纲工坊 button when bookBible is not yet final', () => {
    const { queryByTitle } = render(
      <CanvasUtilityBar
        {...baseProps}
        hasBookBible={false}
        onOpenOutlineWorkshop={noop}
      />,
    )
    expect(queryByTitle('大纲工坊 — Timeline / Kanban')).toBeNull()
  })
})

describe('CanvasUtilityBar — live bible edit entry', () => {
  it('renders 编辑设定稿 button when handler is provided and bookBible is final', () => {
    const onOpen = vi.fn()
    const { getByTitle } = render(
      <CanvasUtilityBar {...baseProps} onOpenLiveBibleEdit={onOpen} />,
    )
    const btn = getByTitle('编辑设定稿')
    fireEvent.click(btn)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('hides 编辑设定稿 button when handler is undefined', () => {
    const { queryByTitle } = render(<CanvasUtilityBar {...baseProps} />)
    expect(queryByTitle('编辑设定稿')).toBeNull()
  })

  it('hides 编辑设定稿 button when bookBible is not final', () => {
    const { queryByTitle } = render(
      <CanvasUtilityBar
        {...baseProps}
        hasBookBible={false}
        onOpenLiveBibleEdit={noop}
      />,
    )
    expect(queryByTitle('编辑设定稿')).toBeNull()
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

  it('hides 秘典 button when bookBible is not final', () => {
    const { queryByTitle } = render(
      <CanvasUtilityBar
        {...baseProps}
        hasBookBible={false}
        onOpenCodex={noop}
      />,
    )
    expect(queryByTitle('管理秘典')).toBeNull()
  })
})
