// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../../../../shared/ipc-contract'
import { Composer } from './Composer'

const providers: ProviderProfile[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'preset',
    presetId: 'openai',
    baseURL: 'https://api.openai.com/v1',
    apiKeySource: 'env',
    apiKeyEnv: 'OPENAI_API_KEY',
    apiKey: '***',
    models: [
      {
        slug: 'gpt-5',
        name: 'GPT-5',
        enabled: true,
        capabilities: ['CTX:400K', '推理'],
        profile: {
          contextTokens: 400000,
          reasoningEfforts: ['minimal', 'low', 'medium', 'high'],
        },
      },
      {
        slug: 'gpt-5-mini',
        name: 'GPT-5 mini',
        enabled: true,
        capabilities: ['CTX:400K'],
        profile: { contextTokens: 400000 },
      },
    ],
    temperature: 0.7,
    isEnabled: true,
  },
  {
    id: 'opencode-go',
    label: 'OpenCode Go',
    kind: 'preset',
    presetId: 'opencode-go',
    baseURL: 'https://api.opencode.go/v1',
    apiKeySource: 'env',
    apiKeyEnv: 'OPENCODE_API_KEY',
    apiKey: '***',
    models: [
      {
        slug: 'opencode-go/deepseek-flash',
        name: 'DeepSeek V4 Flash',
        enabled: true,
        capabilities: ['CTX:1000K', '推理'],
        profile: {
          contextTokens: 1000000,
          reasoningEfforts: ['default', 'low', 'medium', 'high', 'max'],
        },
      },
    ],
    temperature: 0.7,
    isEnabled: true,
  },
]

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: providers,
    loading: false,
    error: null,
    hasActive: true,
  }),
}))

afterEach(cleanup)

describe('Composer', () => {
  it('shows current model, lets user choose reasoning, then sends metadata', async () => {
    const onSend = vi.fn(async () => {})
    render(
      <Composer
        onSend={onSend}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )

    expect(screen.getByText('GPT-5')).toBeInTheDocument()
    fireEvent.click(screen.getByTitle('推理调度 (reasoning effort)'))
    fireEvent.click(screen.getByText('High'))
    fireEvent.change(screen.getByLabelText('消息编辑器'), { target: { value: 'hello' } })
    fireEvent.click(screen.getByLabelText('发送'))

    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend).toHaveBeenCalledWith('hello', {
      modelOverride: 'openai::gpt-5',
      reasoningLevel: 'high',
    })
  })

  it('lets user choose a model and sends that model override', async () => {
    const onSend = vi.fn(async () => {})
    render(
      <Composer
        onSend={onSend}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )

    fireEvent.click(screen.getByText('GPT-5'))
    fireEvent.click(screen.getByText('GPT-5 mini'))
    fireEvent.change(screen.getByLabelText('消息编辑器'), { target: { value: 'hello mini' } })
    fireEvent.click(screen.getByLabelText('发送'))

    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend).toHaveBeenCalledWith('hello mini', {
      modelOverride: 'openai::gpt-5-mini',
    })
  })

  it('shows OpenCode DeepSeek V4 default effort as a selectable reasoning level', async () => {
    const onSend = vi.fn(async () => {})
    render(
      <Composer
        onSend={onSend}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )

    fireEvent.click(screen.getByText('GPT-5'))
    fireEvent.click(screen.getByText('DeepSeek V4 Flash'))
    fireEvent.click(screen.getByTitle('推理调度 (reasoning effort)'))

    expect(screen.getByText('Default')).toBeInTheDocument()
    expect(screen.getByText('Low')).toBeInTheDocument()
    expect(screen.getByText('Medium')).toBeInTheDocument()
    expect(screen.getByText('High')).toBeInTheDocument()
    expect(screen.getByText('Max')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Default'))
    fireEvent.change(screen.getByLabelText('消息编辑器'), { target: { value: 'hello dsv4' } })
    fireEvent.click(screen.getByLabelText('发送'))

    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend).toHaveBeenCalledWith('hello dsv4', {
      modelOverride: 'opencode-go::opencode-go/deepseek-flash',
      reasoningLevel: 'default',
    })
  })
})
