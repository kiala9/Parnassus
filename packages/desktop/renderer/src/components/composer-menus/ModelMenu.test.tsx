// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComposerModelOption } from '../../utils/model-selection'
import { ModelMenu } from './ModelMenu'

const models: ComposerModelOption[] = [
  {
    key: 'openai::gpt-5',
    provider: {
      id: 'openai',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'env',
      apiKeyEnv: 'OPENAI_API_KEY',
      apiKey: '***',
      models: [],
      temperature: 0.7,
      isEnabled: true,
    },
    model: {
      slug: 'gpt-5',
      name: 'GPT-5',
      enabled: true,
      capabilities: ['CTX:400K'],
      profile: { contextTokens: 400000 },
    },
  },
  {
    key: 'deepseek::deepseek-chat',
    provider: {
      id: 'deepseek',
      label: 'DeepSeek',
      kind: 'preset',
      presetId: 'deepseek',
      baseURL: 'https://api.deepseek.com/v1',
      apiKeySource: 'env',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      apiKey: '***',
      models: [],
      temperature: 0.7,
      isEnabled: true,
    },
    model: {
      slug: 'deepseek-chat',
      name: 'DeepSeek V3',
      enabled: true,
      capabilities: ['CTX:64K'],
      profile: { contextTokens: 64000 },
    },
  },
]

afterEach(cleanup)

describe('ModelMenu', () => {
  const focusRef = { current: document.createElement('button') }

  it('uses the Composer upward popup surface', () => {
    render(
      <ModelMenu
        models={models}
        selectedKey="openai::gpt-5"
        defaultKey="openai::gpt-5"
        onSelect={vi.fn()}
        onDismiss={vi.fn()}
        returnFocusRef={focusRef}
      />,
    )

    expect(screen.getByTestId('model-picker').parentElement).toHaveClass(
      'chip-menu',
      'chip-menu-left',
      'composer-model-menu',
    )
  })

  it('renders real models with selected and default markers', () => {
    render(
      <ModelMenu
        models={models}
        selectedKey="openai::gpt-5"
        defaultKey="openai::gpt-5"
        onSelect={vi.fn()}
        onDismiss={vi.fn()}
        returnFocusRef={focusRef}
      />,
    )

    expect(screen.getByText('GPT-5')).toBeInTheDocument()
    expect(screen.getByText('OpenAI · 400K ctx')).toBeInTheDocument()
    expect(screen.getByText('当前默认')).toBeInTheDocument()
  })

  it('filters by provider/model text and selects a model', () => {
    const onSelect = vi.fn()
    const onDismiss = vi.fn()
    render(
      <ModelMenu
        models={models}
        selectedKey="openai::gpt-5"
        defaultKey="openai::gpt-5"
        onSelect={onSelect}
        onDismiss={onDismiss}
        returnFocusRef={focusRef}
      />,
    )

    fireEvent.change(screen.getByLabelText('搜索模型'), { target: { value: 'deepseek' } })
    expect(screen.queryByText('GPT-5')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('DeepSeek V3'))
    expect(onSelect).toHaveBeenCalledWith('deepseek::deepseek-chat')
    expect(onDismiss).toHaveBeenCalled()
  })

  it('Escape dismisses parent menu and restores trigger focus', async () => {
    const onDismiss = vi.fn()
    const btn = document.createElement('button')
    document.body.appendChild(btn)
    const ref = { current: btn }
    render(
      <ModelMenu
        models={models}
        selectedKey="openai::gpt-5"
        defaultKey="openai::gpt-5"
        onSelect={vi.fn()}
        onDismiss={onDismiss}
        returnFocusRef={ref}
      />,
    )
    fireEvent.keyDown(screen.getByLabelText('搜索模型'), { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalled()
    await Promise.resolve()
    expect(btn).toHaveFocus()
  })

  it('renders selected and partial-metadata badges', () => {
    const modelsWithPartial: ComposerModelOption[] = [
      {
        ...models[0]!,
        model: {
          slug: 'gpt-5',
          name: 'GPT-5',
          enabled: true,
          // no profile → partial metadata
        },
      },
      models[1]!,
    ]
    render(
      <ModelMenu
        models={modelsWithPartial}
        selectedKey="openai::gpt-5"
        defaultKey="deepseek::deepseek-chat"
        onSelect={vi.fn()}
        onDismiss={vi.fn()}
        returnFocusRef={focusRef}
      />,
    )
    expect(screen.getByText('已选')).toBeInTheDocument()
    expect(screen.getByText('部分元数据')).toBeInTheDocument()
    expect(screen.getByText('当前默认')).toBeInTheDocument()
  })
})
