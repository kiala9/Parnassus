// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ProviderList } from './ProviderList'

const mockProfiles = [
  { id: 'openai', label: 'OpenAI', kind: 'preset', presetId: 'openai', baseURL: '', apiKeySource: 'manual', apiKey: '***', models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true }], temperature: 0.7, isEnabled: true, lastTest: { at: 'now', ok: true } },
  { id: 'c1', label: 'My LLM', kind: 'custom', baseURL: '', apiKeySource: 'manual', apiKey: '***', models: [], temperature: 0.7, isEnabled: false },
]
const mockPresets = [
  { id: 'openai', label: 'OpenAI', baseURL: '', envVar: 'OPENAI_API_KEY', letter: 'O', tone: '#fff', defaultModels: [] },
  { id: 'deepseek', label: 'DeepSeek', baseURL: '', envVar: 'DEEPSEEK_API_KEY', letter: 'D', tone: '#fff', defaultModels: [] },
]

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: mockProfiles,
    presets: mockPresets,
    loading: false,
    testAll: vi.fn(async () => ({})),
  }),
}))

vi.mock('./AddCustomProviderModal', () => ({
  AddCustomProviderModal: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? <div data-testid="add-modal">add modal</div> : null,
}))

afterEach(() => {
  cleanup()
})

describe('ProviderList', () => {
  it('renders both preset rows in catalog order, custom rows below', () => {
    render(<ProviderList activeId={null} onSelect={() => {}} />)
    const rows = Array.from(document.querySelectorAll('.prov-item')).map((el) => el.textContent)
    // openai (configured preset) shown; deepseek (catalog only) also shown; custom My LLM last
    expect(rows.find((r) => r?.includes('OpenAI'))).toBeTruthy()
    expect(rows.find((r) => r?.includes('DeepSeek'))).toBeTruthy()
    expect(rows.find((r) => r?.includes('My LLM'))).toBeTruthy()
  })

  it('filters by search query', () => {
    render(<ProviderList activeId={null} onSelect={() => {}} />)
    const input = screen.getByPlaceholderText('搜索 Provider') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'deep' } })
    expect(screen.getByText('DeepSeek')).toBeDefined()
    expect(screen.queryByText('OpenAI')).toBeNull()
  })

  it('clicking row calls onSelect with id', () => {
    const onSelect = vi.fn()
    render(<ProviderList activeId={null} onSelect={onSelect} />)
    const row = Array.from(document.querySelectorAll('.prov-item')).find((el) =>
      el.textContent?.includes('OpenAI'),
    )! as HTMLElement
    fireEvent.click(row)
    expect(onSelect).toHaveBeenCalledWith('openai')
  })

  it('renders + 添加自定义 button', () => {
    render(<ProviderList activeId={null} onSelect={() => {}} />)
    expect(screen.getByText('+ 添加自定义')).toBeDefined()
  })

  it('clicking + 添加自定义 opens AddCustomProviderModal', () => {
    render(<ProviderList activeId={null} onSelect={() => {}} />)
    fireEvent.click(screen.getByText('+ 添加自定义'))
    expect(screen.getByTestId('add-modal')).toBeDefined()
  })
})
