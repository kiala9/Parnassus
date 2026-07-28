// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { SettingsModal } from './SettingsModal'
import { AddCustomProviderModal } from './AddCustomProviderModal'

const mockUseLiveRuns = vi.hoisted(() => vi.fn())

vi.mock('./ProviderList', () => ({
  ProviderList: () => <div data-testid="provider-list">list</div>
}))
vi.mock('./ProviderDetail', () => ({
  ProviderDetail: () => <div data-testid="provider-detail">detail</div>
}))
vi.mock('./SettingsLogsPage', () => ({
  SettingsLogsPage: () => <div data-testid="settings-logs">logs</div>
}))
vi.mock('./SettingsPromptsPage', () => ({
  SettingsPromptsPage: ({ initialSelectedId }: any) => <div data-testid="settings-prompts" data-selected-id={initialSelectedId}>prompts</div>
}))
vi.mock('./SettingsSkillsPage', () => ({
  SettingsSkillsPage: ({ initialSelectedId }: any) => <div data-testid="settings-skills" data-selected-id={initialSelectedId}>skills</div>
}))
vi.mock('./SettingsTemplateManagerPage', () => ({
  SettingsTemplateManagerPage: () => <div data-testid="settings-template-manager">template-manager</div>
}))
vi.mock('./SettingsRoutingPage', () => ({
  SettingsRoutingPage: () => <div data-testid="settings-routing">routing</div>
}))
vi.mock('./SettingsContinuityAuditPage', () => ({
  SettingsContinuityAuditPage: () => <div data-testid="settings-continuity">continuity</div>
}))
vi.mock('./RunsKanbanPage', () => ({
  RunsKanbanPage: () => <div data-testid="settings-live-runs">live-runs</div>
}))
vi.mock('../../hooks/use-live-runs', () => ({
  useLiveRuns: mockUseLiveRuns,
}))
vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: [],
    presets: [],
    add: vi.fn(async (p: { id: string }) => p),
  }),
}))

beforeEach(() => {
  mockUseLiveRuns.mockReturnValue({ runs: [], loading: false })
})

afterEach(() => {
  cleanup()
})

describe('SettingsModal shell', () => {
  it('renders nav with all items including 运行中 and 模板管理 (P4-4 + P8-4 S4)', () => {
    const { container } = render(<SettingsModal onClose={() => {}} />)
    const navItems = container.querySelectorAll('.settings-nav-label')
    expect(navItems).toHaveLength(8)
    expect(navItems[0]?.textContent).toBe('运行中')
    expect(navItems[1]?.textContent).toBe('Providers')
    expect(navItems[2]?.textContent).toBe('Routing')
    expect(navItems[3]?.textContent).toBe('连续性审计')
    expect(navItems[4]?.textContent).toBe('提示词')
    expect(navItems[5]?.textContent).toBe('Skills')
    expect(navItems[6]?.textContent).toBe('日志')
    expect(navItems[7]?.textContent).toBe('模板管理')

    expect(screen.getAllByText('运行中')[0]).toBeInTheDocument()
    expect(screen.queryByText('提示词')).toBeInTheDocument()
    expect(screen.queryByText('Skills')).toBeInTheDocument()
  })

  it('switching to live-runs nav renders RunsKanbanPage', () => {
    render(<SettingsModal onClose={() => {}} />)
    fireEvent.click(screen.getAllByText('运行中')[0]!)
    expect(screen.getByTestId('settings-live-runs')).toBeInTheDocument()
  })

  it('switching to template-manager nav renders SettingsTemplateManagerPage (P8-4 S4)', () => {
    render(<SettingsModal onClose={() => {}} />)
    fireEvent.click(screen.getByText('模板管理'))
    expect(screen.getByTestId('settings-template-manager')).toBeInTheDocument()
  })

  it('old prompts page still works (no regression)', () => {
    render(<SettingsModal onClose={() => {}} />)
    fireEvent.click(screen.getByText('提示词'))
    expect(screen.getByTestId('settings-prompts')).toBeInTheDocument()
  })

  it('renders version footer', () => {
    render(<SettingsModal onClose={() => {}} />)
    expect(screen.getByText(/Parnassus · v0.4 · preview/)).toBeInTheDocument()
  })

  it('summarizes mixed running and paused agent states in the sidebar', () => {
    mockUseLiveRuns.mockReturnValue({
      loading: false,
      runs: [
        {
          type: 'chapter-write',
          bookId: 'book-1',
          chapter: 1,
          id: 'run-1',
          status: 'running',
          startedAt: 1,
        },
        {
          type: 'chapter-write',
          bookId: 'book-1',
          chapter: 2,
          id: 'run-2',
          status: 'blocked',
          blockReason: 'awaiting-gate',
          startedAt: 1,
        },
      ],
    })

    const { container } = render(
      <SettingsModal onClose={() => {}} initialPage="live-runs" />,
    )

    const badge = container.querySelector('.settings-run-status')
    expect(badge).toHaveAttribute('data-status-cycle', 'live,pause')
    expect(badge).toHaveAttribute('aria-label', '智能体状态：1 个运行中，1 个暂停')
    expect(screen.getByText('2 个在飞')).toBeInTheDocument()
    expect(screen.getByText('1 个待处理')).toBeInTheDocument()
  })

  it('calls onClose on Escape key', () => {
    const onClose = vi.fn()
    render(<SettingsModal onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('calls onClose on backdrop mousedown', () => {
    const onClose = vi.fn()
    const { container } = render(<SettingsModal onClose={onClose} />)
    const backdrop = container.querySelector('.modal-backdrop')!
    fireEvent.mouseDown(backdrop)
    expect(onClose).toHaveBeenCalled()
  })

  it('renders ProviderList + ProviderDetail in body', () => {
    render(<SettingsModal onClose={() => {}} initialPage="providers" />)
    expect(screen.getByTestId('provider-list')).toBeInTheDocument()
    expect(screen.getByTestId('provider-detail')).toBeInTheDocument()
  })

  it('renders both Providers and Logs nav items (P4-2)', () => {
    render(<SettingsModal onClose={() => {}} />)
    expect(screen.getAllByText('Providers')[0]).toBeInTheDocument()
    expect(screen.getByText('日志')).toBeInTheDocument()
  })

  it('switching to logs nav renders SettingsLogsPage', () => {
    render(<SettingsModal onClose={() => {}} />)
    fireEvent.click(screen.getByText('日志'))
    expect(screen.getByTestId('settings-logs')).toBeInTheDocument()
  })

  it('switching to prompts nav renders SettingsPromptsPage (P4-3)', () => {
    render(<SettingsModal onClose={() => {}} />)
    fireEvent.click(screen.getByText('提示词'))
    expect(screen.getByTestId('settings-prompts')).toBeInTheDocument()
  })

  it('respects initialPage=prompts (P4-3)', () => {
    render(<SettingsModal onClose={() => {}} initialPage="prompts" initialSelectedId="expand" />)
    const promptsPage = screen.getByTestId('settings-prompts')
    expect(promptsPage).toBeInTheDocument()
    expect(promptsPage.getAttribute('data-selected-id')).toBe('expand')
  })

  it('switching to skills nav renders SettingsSkillsPage (P4-4)', () => {
    render(<SettingsModal onClose={() => {}} />)
    fireEvent.click(screen.getByText('Skills'))
    expect(screen.getByTestId('settings-skills')).toBeInTheDocument()
  })

  it('respects initialPage=skills (P4-4)', () => {
    render(<SettingsModal onClose={() => {}} initialPage="skills" initialSelectedId="rhythm-analyst" />)
    const skillsPage = screen.getByTestId('settings-skills')
    expect(skillsPage).toBeInTheDocument()
    expect(skillsPage.getAttribute('data-selected-id')).toBe('rhythm-analyst')
  })
})

describe('Nested modal isolation (P4-1 T9.6)', () => {
  it('AddCustomProviderModal Escape does not bubble to outer SettingsModal', async () => {
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    render(
      <>
        <SettingsModal onClose={outerClose} />
        <AddCustomProviderModal open onClose={innerClose} />
      </>,
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(innerClose).toHaveBeenCalled()
    expect(outerClose).not.toHaveBeenCalled()
  })

  it('AddCustomProviderModal backdrop click does not bubble to outer SettingsModal', () => {
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    render(
      <>
        <SettingsModal onClose={outerClose} />
        <AddCustomProviderModal open onClose={innerClose} />
      </>,
    )
    const innerBackdrop = document.querySelectorAll('.modal-backdrop')[1] as HTMLElement
    fireEvent.mouseDown(innerBackdrop)
    expect(innerClose).toHaveBeenCalled()
    expect(outerClose).not.toHaveBeenCalled()
  })
})
