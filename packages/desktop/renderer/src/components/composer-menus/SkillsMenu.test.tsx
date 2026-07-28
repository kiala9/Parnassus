// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { SkillsContext, type SkillsContextValue } from '../../contexts/SkillsContext'
import { SkillsMenu } from './SkillsMenu'

const openSettings = vi.fn()
vi.mock('../../contexts/SettingsContext', () => ({
  useSettings: () => ({ openSettings, closeSettings: vi.fn() }),
}))

function makeCtx(overrides: Partial<SkillsContextValue> = {}): SkillsContextValue {
  return {
    list: [],
    loading: false,
    error: null,
    refresh: async () => {},
    get: async () => null,
    update: async () => { throw new Error('not mocked') },
    addCustom: async () => { throw new Error('not mocked') },
    deleteCustom: async () => {},
    setEnabled: vi.fn().mockResolvedValue({}),
    revealInFolder: async () => {},
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  openSettings.mockReset()
})

describe('SkillsMenu', () => {
  it('renders skills from context (including disabled)', () => {
    const ctx = makeCtx({
      list: [
        { name: 'a', label: 'a', short: 'A', description: 'A skill', triggers: [], tools: [], enabled: true, filePath: 'builtin/a.md', builtin: true, lastUpdated: '2026-05-26T00:00:00Z' },
        { name: 'b', label: 'b', short: 'B', description: 'B skill', triggers: [], tools: [], enabled: false, filePath: 'builtin/b.md', builtin: true, lastUpdated: '2026-05-26T00:00:00Z' },
      ],
    })
    const { container } = render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu />
      </SkillsContext.Provider>,
    )
    expect(screen.getByText('a')).toBeInTheDocument()
    expect(screen.getByText('b')).toBeInTheDocument()
    expect(screen.getByText('打开')).toBeInTheDocument()
    expect(screen.getByText('关闭')).toBeInTheDocument()
    expect(container.querySelector('button button')).toBeNull()
  })

  it('clicking pill calls setEnabled with toggle value', () => {
    const setEnabled = vi.fn().mockResolvedValue({})
    const ctx = makeCtx({
      list: [{ name: 'a', label: 'a', short: 'A', description: 'x', triggers: [], tools: [], enabled: true, filePath: 'builtin/a.md', builtin: true, lastUpdated: '2026-05-26T00:00:00Z' }],
      setEnabled,
    })
    render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu />
      </SkillsContext.Provider>,
    )
    fireEvent.click(screen.getByText('打开'))
    expect(setEnabled).toHaveBeenCalledWith('a', false)
  })

  it('enabled oracle skill exposes run control that fires onRunOracle (#98946 B)', () => {
    const onRunOracle = vi.fn()
    const ctx = makeCtx({
      list: [
        {
          name: 'oracle',
          label: '市场神谕',
          short: 'OR',
          description: '扫榜',
          triggers: ['/扫榜', '/oracle'],
          tools: [],
          enabled: true,
          filePath: 'builtin/oracle.md',
          builtin: true,
          lastUpdated: '2026-05-26T00:00:00Z',
        },
      ],
    })
    render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu onRunOracle={onRunOracle} />
      </SkillsContext.Provider>,
    )
    expect(screen.getByText('市场神谕')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('skill-run-oracle'))
    expect(onRunOracle).toHaveBeenCalledWith('/扫榜')
  })

  it('footer button calls openSettings({ page: "skills" })', () => {
    const ctx = makeCtx()
    render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu />
      </SkillsContext.Provider>,
    )
    fireEvent.click(screen.getByText('管理 Skills →'))
    expect(openSettings).toHaveBeenCalledWith({ page: 'skills' })
  })

  it('empty state shows hint', () => {
    const ctx = makeCtx({ list: [] })
    render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu />
      </SkillsContext.Provider>,
    )
    expect(screen.getByText(/暂无 skill/)).toBeInTheDocument()
  })
})
