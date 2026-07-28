// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
    baseURL: 'https://opencode.ai/zen/go/v1',
    apiKeySource: 'env',
    apiKeyEnv: 'OPENCODE_API_KEY',
    apiKey: '***',
    models: [
      {
        slug: 'deepseek-v4-flash',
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

const originalMuses = window.muses

beforeEach(() => {
  window.muses = {
    ...(window.muses ?? {}),
    routing: {
      get: vi.fn(async () => ({
        defaults: { provider: 'anthropic', model: 'claude-sonnet-4', temperature: 0.7 },
        routes: [],
        allowStyleClassMixing: false,
      })),
      set: vi.fn(async () => ({ ok: true })),
      onUpdated: vi.fn(() => () => undefined),
    },
  } as any
})

function installStopChat(stopChat: (sessionId: string) => Promise<{ ok: boolean }>) {
  window.muses = {
    ...(window.muses ?? {}),
    session: {
      ...(window.muses?.session ?? {}),
      stopChat,
    },
  } as Window['muses']
}

afterEach(() => {
  window.muses = originalMuses
})

describe('Composer', () => {
  it('shows current model, lets user choose reasoning, then sends metadata', async () => {
    const onSend = vi.fn(async () => {})
    render(
      <Composer
        sessionId="s"
        onSend={onSend}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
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
        sessionId="s"
        onSend={onSend}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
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
        sessionId="s"
        onSend={onSend}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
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
      modelOverride: 'opencode-go::deepseek-v4-flash',
      reasoningLevel: 'default',
    })
  })

  it('lets IME Enter confirm composition without sending the draft', () => {
    const onSend = vi.fn(async () => {})
    render(
      <Composer
        sessionId="s"
        onSend={onSend}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )

    const editor = screen.getByLabelText('消息编辑器')
    fireEvent.change(editor, { target: { value: '中文候选' } })

    const defaultAllowed = fireEvent.keyDown(editor, {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
    })

    expect(defaultAllowed).toBe(true)
    expect(editor).toHaveValue('中文候选')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('still sends the draft on an ordinary Enter', async () => {
    const onSend = vi.fn(async () => {})
    render(
      <Composer
        sessionId="s"
        onSend={onSend}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )

    const editor = screen.getByLabelText('消息编辑器')
    fireEvent.change(editor, { target: { value: '正常发送' } })
    const defaultAllowed = fireEvent.keyDown(editor, { key: 'Enter', code: 'Enter' })

    expect(defaultAllowed).toBe(false)
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('正常发送', {
      modelOverride: 'openai::gpt-5',
    }))
  })

  it('shows Oracle and its Chinese alias in the slash command menu', async () => {
    render(
      <Composer
        sessionId="s"
        onSend={vi.fn()}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )

    fireEvent.change(screen.getByLabelText('消息编辑器'), { target: { value: '/' } })

    expect(await screen.findByText('/oracle')).toBeInTheDocument()
    expect(screen.getByText('/扫榜')).toBeInTheDocument()
  })
})

describe('Composer stop button', () => {
  it('shows 发送 label when not sending', () => {
    render(
      <Composer
        sessionId="s"
        onSend={vi.fn()}
        sending={false}
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )
    expect(screen.getByRole('button', { name: /发送/ })).toBeInTheDocument()
  })

  it('shows 停止 label when sending=true', () => {
    render(
      <Composer
        sessionId="s"
        onSend={vi.fn()}
        sending
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )
    expect(screen.getByRole('button', { name: /停止/ })).toBeInTheDocument()
  })

  it('calls window.muses.session.stopChat with sessionId on stop click', async () => {
    const stopSpy = vi.fn(async () => ({ ok: true }))
    installStopChat(stopSpy)
    render(
      <Composer
        sessionId="abc"
        onSend={vi.fn()}
        sending
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /停止/ }))
    expect(stopSpy).toHaveBeenCalledWith('abc')
  })

  it('flips aria-label to 停止中... after stop click until sending toggles off', async () => {
    // After P5-3 smoke fix 2 the button is icon-only (IconSquare while sending,
    // IconArrowUp while idle). The stopping state is now expressed through the
    // aria-label so the assertion targets that instead of visible text.
    const stopSpy = vi.fn(async () => ({ ok: true }))
    installStopChat(stopSpy)
    render(
      <Composer
        sessionId="s"
        onSend={vi.fn()}
        sending
        error={null}
        onClearError={vi.fn()}
        onClearMessages={vi.fn().mockResolvedValue(undefined)}
        onOpenSettings={vi.fn()}
        hasActiveProvider
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /停止/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /停止中/ })).toBeInTheDocument())
  })
})
