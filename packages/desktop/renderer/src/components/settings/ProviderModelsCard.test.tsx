// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { ProviderModelsCard } from './ProviderModelsCard'

const addModelSpy = vi.fn(async () => undefined)
const updateModelSpy = vi.fn(async () => undefined)
const removeModelSpy = vi.fn(async () => undefined)
const testModelSpy = vi.fn(async () => ({ ok: true, latencyMs: 42 }))
const fetchModelsSpy = vi.fn(async () => ({ ok: true, models: [], latencyMs: 10 }))

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    addModel: addModelSpy,
    updateModel: updateModelSpy,
    removeModel: removeModelSpy,
    testModel: testModelSpy,
    fetchModels: fetchModelsSpy,
  }),
}))

// FetchModelsModal opens and calls fetchModels internally; stub it to avoid IPC in these tests
vi.mock('./FetchModelsModal', () => ({
  FetchModelsModal: ({ open }: { open: boolean }) =>
    open ? <div data-testid="fetch-modal">fetch-modal</div> : null,
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ProviderModelsCard', () => {
  it('renders empty state when no models', () => {
    render(<ProviderModelsCard providerId="p1" models={[]} />)
    expect(screen.getByText(/未加载到模型/)).toBeInTheDocument()
  })

  it('renders model rows with name + slug + capabilities chips', () => {
    render(
      <ProviderModelsCard
        providerId="p1"
        models={[{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: ['CTX:400K', '推理'] }]}
      />,
    )
    expect(screen.getByText('GPT-5')).toBeInTheDocument()
    expect(screen.getByText('gpt-5')).toBeInTheDocument()
    expect(screen.getByText('CTX:400K')).toBeInTheDocument()
    expect(screen.getByText('推理')).toBeInTheDocument()
  })

  it('toggling enabled calls updateModel', () => {
    render(
      <ProviderModelsCard
        providerId="p1"
        models={[{ slug: 'gpt-5', name: 'GPT-5', enabled: false, capabilities: [] }]}
      />,
    )
    const toggle = document.querySelector('.skill-toggle')! as HTMLElement
    fireEvent.click(toggle)
    expect(updateModelSpy).toHaveBeenCalledWith('p1', 'gpt-5', { enabled: true })
  })

  it('⚡ button calls testModel with providerId and slug', async () => {
    render(
      <ProviderModelsCard
        providerId="p1"
        models={[{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }]}
      />,
    )
    const btn = screen.getByTitle('测试此模型')
    fireEvent.click(btn)
    await waitFor(() => expect(testModelSpy).toHaveBeenCalledWith('p1', 'gpt-5'))
  })

  it('⚡ shows ok result inline after success', async () => {
    render(
      <ProviderModelsCard
        providerId="p1"
        models={[{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }]}
      />,
    )
    fireEvent.click(screen.getByTitle('测试此模型'))
    await waitFor(() => expect(screen.getByText(/✓.*42ms/)).toBeInTheDocument())
  })

  it('↻ button opens FetchModelsModal', async () => {
    render(<ProviderModelsCard providerId="p1" models={[]} />)
    expect(screen.queryByTestId('fetch-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTitle('从远端拉取模型列表'))
    await waitFor(() => expect(screen.getByTestId('fetch-modal')).toBeInTheDocument())
  })
})
