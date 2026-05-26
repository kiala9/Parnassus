// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { ProviderModelsCard } from './ProviderModelsCard'

const addModelSpy = vi.fn(async () => undefined)
const updateModelSpy = vi.fn(async () => undefined)
const removeModelSpy = vi.fn(async () => undefined)

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    addModel: addModelSpy,
    updateModel: updateModelSpy,
    removeModel: removeModelSpy,
  }),
}))

afterEach(() => {
  cleanup()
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
})
