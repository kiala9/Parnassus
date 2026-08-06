// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { PromptsContext, type PromptsContextValue } from '../../contexts/PromptsContext'
import { SettingsPromptsPage } from './SettingsPromptsPage'

afterEach(() => {
  cleanup()
})

const makeCtx = (overrides: Partial<PromptsContextValue> = {}): PromptsContextValue => ({
  prompts: [
    { id: 'system-default', label: 'System Prompt', kind: 'bundled', role: 'system', filePath: 'bundled/system-default.md', body: 'sys body' },
    { id: 'plan-mode', label: 'Plan Mode Prompt', kind: 'bundled', role: 'plan', filePath: 'bundled/plan-mode.md', body: 'plan body' },
    { id: 'expand', label: 'Expand', kind: 'editor-preset', desc: '扩写', group: '改长改短', filePath: 'editor-presets/expand.md', body: 'expand body' },
    { id: 'custom-1', label: 'My Custom', kind: 'custom', filePath: 'custom/custom-1.md', body: 'my body' },
  ],
  roleBindings: { system: 'system-default', plan: 'plan-mode', sideChat: 'side-chat' },
  loading: false,
  error: null,
  refresh: vi.fn(),
  update: vi.fn(async () => ({} as any)),
  addCustom: vi.fn(async () => ({} as any)),
  deleteCustom: vi.fn(async () => undefined),
  reset: vi.fn(async () => ({} as any)),
  setRoleBinding: vi.fn(async () => ({} as any)),
  revealInFolder: vi.fn(async () => undefined),
  ...overrides,
})

const wrap = (ctx: PromptsContextValue) => (
  <PromptsContext.Provider value={ctx}>
    <SettingsPromptsPage />
  </PromptsContext.Provider>
)

describe('SettingsPromptsPage', () => {
  it('renders Chapter, Synopsis, and Role prompt groups', () => {
    render(wrap(makeCtx()))
    const sidebar = document.querySelector('.prom-list')
    expect(sidebar?.textContent).toContain('Chapter Presets')
    expect(sidebar?.textContent).toContain('Synopsis Presets')
    expect(sidebar?.textContent).toContain('Role Prompts')
  })

  it('lists prompts grouped by kind', () => {
    render(wrap(makeCtx()))
    const sidebar = document.querySelector('.prom-list')
    expect(sidebar?.textContent).toContain('System Prompt')
    expect(sidebar?.textContent).toContain('Plan Mode Prompt')
    expect(sidebar?.textContent).toContain('Expand')
    expect(sidebar?.textContent).toContain('My Custom')
  })

  it('search filters by label across all groups', () => {
    render(wrap(makeCtx()))
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Expand' } })
    
    const sidebar = document.querySelector('.prom-list')
    expect(sidebar?.textContent).toContain('Expand')
    expect(sidebar?.textContent).not.toContain('System Prompt')
  })

  it('selecting a role prompt shows the role-variant detail editor', () => {
    render(wrap(makeCtx()))
    const items = screen.getAllByText('System Prompt')
    fireEvent.click(items[0]!) // The sidebar item is the first one
    expect(screen.getByText(/BUNDLED/)).toBeInTheDocument()
    // No label/desc/group input boxes for role prompts (those are editor-preset only)
    expect(screen.queryByText(/Description/i)).toBeNull()
  })

  it('selecting an editor preset shows label / desc / group fields', () => {
    render(wrap(makeCtx()))
    const items = screen.getAllByText('Expand')
    fireEvent.click(items[0]!)
    // Editor preset has Label / Description / Group fields above body
    expect(screen.getByDisplayValue('Expand')).toBeInTheDocument()
    expect(screen.getByDisplayValue('扩写')).toBeInTheDocument()
  })

  it('role binding bar shows 3 dropdowns with current bindings', () => {
    render(wrap(makeCtx()))
    const roles = document.querySelector('.prom-roles')
    expect(roles?.textContent).toContain('跟随系统')
    expect(roles?.textContent).toContain('Plan')
    expect(roles?.textContent).toContain('Side chat')
  })

  it('changing role binding dropdown calls setRoleBinding', () => {
    const ctx = makeCtx()
    render(wrap(ctx))
    // Find the system binding dropdown by its label-adjacent select.
    const selects = document.querySelectorAll('.prom-role select')
    fireEvent.change(selects[0]!, { target: { value: 'plan-mode' } })
    expect(ctx.setRoleBinding).toHaveBeenCalledWith('system', 'plan-mode')
  })

  it('reset button is disabled for custom prompts', () => {
    render(wrap(makeCtx()))
    const items = screen.getAllByText('My Custom')
    fireEvent.click(items[0]!)
    const resetBtn = screen.getByRole('button', { name: /重置/ }) as HTMLButtonElement
    expect(resetBtn.disabled).toBe(true)
  })

  it('save button calls update with current draft body', async () => {
    const ctx = makeCtx()
    render(wrap(ctx))
    const items = screen.getAllByText('System Prompt')
    fireEvent.click(items[0]!)
    const textarea = screen.getByDisplayValue(/sys body/) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'modified body' } })
    fireEvent.click(screen.getByRole('button', { name: /保存/ }))
    // wait microtask
    await Promise.resolve()
    expect(ctx.update).toHaveBeenCalled()
    const args = (ctx.update as any).mock.calls[0]
    expect(args[0]).toBe('system-default')
    expect(args[1]).toBe('modified body')
  })

  it('reveal button calls revealInFolder', () => {
    const ctx = makeCtx()
    render(wrap(ctx))
    const items = screen.getAllByText('System Prompt')
    fireEvent.click(items[0]!)
    const revealBtn = screen.getByRole('button', { name: /reveal|在文件管理器/ })
    fireEvent.click(revealBtn)
    expect(ctx.revealInFolder).toHaveBeenCalledWith('system-default')
  })
})
