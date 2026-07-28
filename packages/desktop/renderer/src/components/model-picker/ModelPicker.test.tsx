// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import type { ComposerModelOption } from '../../utils/model-selection'
import { ModelPicker } from './ModelPicker'

afterEach(cleanup)

function opt(
  providerId: string,
  slug: string,
  name: string,
  providerLabel?: string,
): ComposerModelOption {
  return {
    key: `${providerId}::${slug}`,
    provider: {
      id: providerId,
      label: providerLabel ?? providerId,
      kind: 'preset',
      baseURL: 'https://example.test',
      apiKeySource: 'manual',
      apiKey: '',
      models: [],
      temperature: 0.7,
      isEnabled: true,
    },
    model: { slug, name, enabled: true },
  }
}

const models: ComposerModelOption[] = [
  opt('openai', 'gpt-5', 'GPT-5', 'OpenAI'),
  opt('openai', 'gpt-mini', 'GPT Mini', 'OpenAI'),
  opt('anthropic', 'claude', 'Claude', 'Anthropic'),
]

describe('ModelPicker keyboard/focus', () => {
  it('opens with search autofocus', () => {
    render(
      <ModelPicker
        models={models}
        open
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('搜索模型')).toHaveFocus()
  })

  it('renders the non-embedded panel in a fixed body portal', () => {
    const { container } = render(
      <ModelPicker
        models={models}
        open
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    )
    const panel = screen.getByRole('listbox', { name: '选择模型' })
    const trigger = screen.getByRole('button', { name: '选择模型' })
    expect(container.contains(panel)).toBe(false)
    expect(panel.parentElement).toHaveClass('anchored-menu-layer')
    expect(panel.parentElement).toHaveStyle({ position: 'fixed' })
    expect(trigger.querySelector('.model-picker-trigger-chevron')).toBeInTheDocument()
  })

  it('dismisses on an outside pointer-down even when the modal canvas stops bubbling', () => {
    const onOpenChange = vi.fn()
    render(
      <>
        <button type="button" onPointerDown={(event) => event.stopPropagation()}>
          modal canvas
        </button>
        <ModelPicker
          models={models}
          open
          onOpenChange={onOpenChange}
          onSelect={vi.fn()}
        />
      </>,
    )

    fireEvent.pointerDown(screen.getByRole('button', { name: 'modal canvas' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('accepts a real click-and-type search interaction and filters the list', async () => {
    const user = userEvent.setup()
    render(
      <ModelPicker
        models={models}
        open
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    )
    const search = screen.getByRole('textbox', { name: '搜索模型' })
    await user.click(search)
    await user.type(search, 'claude')

    expect(search).toHaveValue('claude')
    expect(screen.getByText('Claude')).toBeInTheDocument()
    expect(screen.queryByText('GPT-5')).not.toBeInTheDocument()

    await user.clear(search)
    await user.type(search, 'not-a-model')
    expect(screen.getByText('没有匹配的模型')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '清除搜索' }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(screen.getByText('GPT-5')).toBeInTheDocument()
  })

  it('ArrowDown/Up cross provider groups; Home/End; Enter selects', () => {
    const onSelect = vi.fn()
    render(
      <ModelPicker
        models={models}
        open
        onOpenChange={vi.fn()}
        onSelect={onSelect}
      />,
    )
    const search = screen.getByLabelText('搜索模型')
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'End' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('anthropic::claude')

    onSelect.mockClear()
    fireEvent.keyDown(search, { key: 'Home' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('openai::gpt-5')
  })

  it('Escape closes and restores trigger focus (non-embedded)', () => {
    const onOpenChange = vi.fn()
    render(
      <ModelPicker
        models={models}
        open
        onOpenChange={onOpenChange}
        onSelect={vi.fn()}
        ariaLabel="模型"
      />,
    )
    const trigger = screen.getByRole('button', { name: '模型' })
    fireEvent.keyDown(screen.getByLabelText('搜索模型'), { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    // microtask restore
    return Promise.resolve().then(() => {
      expect(trigger).toHaveFocus()
    })
  })

  it('embedded Escape calls onDismiss and restores returnFocusRef', async () => {
    const onDismiss = vi.fn()
    function Host() {
      const ref = useRef<HTMLButtonElement | null>(null)
      return (
        <>
          <button ref={ref} type="button">
            chip
          </button>
          <ModelPicker
            embedded
            models={models}
            open
            onOpenChange={vi.fn()}
            onDismiss={onDismiss}
            returnFocusRef={ref}
            onSelect={vi.fn()}
          />
        </>
      )
    }
    render(<Host />)
    fireEvent.keyDown(screen.getByLabelText('搜索模型'), { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalled()
    await Promise.resolve()
    expect(screen.getByRole('button', { name: 'chip' })).toHaveFocus()
  })

  it('Tab leaves search normally without dismissing', () => {
    const onDismiss = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <ModelPicker
        models={models}
        open
        onOpenChange={onOpenChange}
        onDismiss={onDismiss}
        onSelect={vi.fn()}
      />,
    )
    fireEvent.keyDown(screen.getByLabelText('搜索模型'), { key: 'Tab' })
    expect(onDismiss).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('300-item open/filter/navigate/select interaction stays ≤100ms', () => {
    const big: ComposerModelOption[] = []
    for (let i = 0; i < 300; i++) {
      big.push(opt(`p${i % 12}`, `m${i}`, `Model ${i}`, `Provider ${i % 12}`))
    }
    const onSelect = vi.fn()
    render(
      <ModelPicker models={big} open onOpenChange={vi.fn()} onSelect={onSelect} />,
    )
    const search = screen.getByLabelText('搜索模型')
    const t0 = performance.now()
    fireEvent.change(search, { target: { value: 'Provider 1 Model' } })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    const ms = performance.now() - t0
    expect(ms).toBeLessThanOrEqual(100)
    expect(onSelect).toHaveBeenCalled()
  })

  it('shows selected and partial-metadata states', () => {
    const partial = opt('openai', 'bare', 'Bare Model', 'OpenAI')
    const complete = {
      ...opt('anthropic', 'claude', 'Claude', 'Anthropic'),
      model: {
        slug: 'claude',
        name: 'Claude',
        enabled: true,
        profile: { reasoningEfforts: ['high' as const], inputModalities: ['text' as const] },
      },
    }
    render(
      <ModelPicker
        models={[partial, complete]}
        selectedKey="openai::bare"
        defaultKey="anthropic::claude"
        open
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('已选')).toBeInTheDocument()
    expect(screen.getAllByText('部分元数据')).toHaveLength(1)
    expect(screen.getByText('当前默认')).toBeInTheDocument()
  })

  it('badge follows explicit metadataStatus over the profile heuristic', () => {
    const explicitComplete = {
      ...opt('openai', 'bare', 'Bare Model', 'OpenAI'),
      model: {
        slug: 'bare',
        name: 'Bare Model',
        enabled: true,
        metadataStatus: 'complete' as const,
      },
    }
    const explicitPartial = {
      ...opt('anthropic', 'claude', 'Claude', 'Anthropic'),
      model: {
        slug: 'claude',
        name: 'Claude',
        enabled: true,
        metadataStatus: 'partial' as const,
        profile: { reasoningEfforts: ['high' as const], inputModalities: ['text' as const] },
      },
    }
    render(
      <ModelPicker
        models={[explicitComplete, explicitPartial]}
        open
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    )
    // Only the explicit-partial entry earns the badge — explicit complete
    // suppresses it despite the absent profile.
    const partialItems = document.querySelectorAll('.model-picker-item.is-partial')
    expect(partialItems).toHaveLength(1)
    expect(partialItems[0]).toHaveTextContent('Claude')
    expect(screen.getAllByText('部分元数据')).toHaveLength(1)
  })
})

describe('ModelPicker document Escape', () => {
  it('innermost Escape closes picker only', () => {
    // Covered by EditModelModal.test.tsx real entry — keep a lightweight
    // non-embedded unit check that document Escape dismisses an open picker.
    const onOpenChange = vi.fn()
    render(
      <ModelPicker
        models={models}
        open
        onOpenChange={onOpenChange}
        onSelect={vi.fn()}
        ariaLabel="模型"
      />,
    )
    fireEvent.keyDown(document, { key: 'Escape', bubbles: true })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
