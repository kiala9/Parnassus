// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import React from 'react'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { ConsoleCredit } from './ConsoleCredit'
import type { RouterConfig } from '@muses/writing-contracts'

afterEach(() => cleanup())

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: [
      {
        id: 'openai',
        label: 'OpenAI',
        isEnabled: true,
        models: [
          { slug: 'gpt-5.5', name: 'GPT-5.5 Pro', enabled: true, capabilities: [] },
        ],
      },
      {
        id: 'anthropic',
        label: 'Anthropic',
        isEnabled: true,
        models: [
          { slug: 'claude-sonnet-4', name: 'Claude Sonnet 4', enabled: true, capabilities: [] },
        ],
      },
    ],
  }),
}))

vi.mock('../../utils/model-icon', () => ({
  resolveModelIcon: () => <span data-testid="mock-icon" />,
  isMonochromeModelIcon: () => false,
}))

const DEFAULTS = { provider: 'anthropic', model: 'claude-sonnet-4', temperature: 0.7 }

function stubWindow(c: RouterConfig) {
  ;(globalThis.window as any).muses = {
    routing: {
      get: vi.fn(async () => c),
      set: vi.fn(),
      onUpdated: vi.fn(() => () => undefined),
    },
  }
}

describe('ConsoleCredit', () => {
  it('renders default model with 预设 label when modelOverride is not provided', async () => {
    stubWindow({
      schemaVersion: 2,
      agents: {},
      defaults: DEFAULTS,
      allowStyleClassMixing: false,
    })

    const onOpenRouting = vi.fn()
    render(<ConsoleCredit onOpenRouting={onOpenRouting} />)

    // Wait for the hook to refresh and read from stubWindow
    await waitFor(() => expect(screen.getByText('Claude Sonnet 4')).toBeInTheDocument())
    expect(screen.getByText('Directed by · 预设')).toBeInTheDocument()
    expect(screen.queryByText('GPT-5.5 Pro')).toBeNull()

    // Clicking credit calls onOpenRouting
    fireEvent.click(screen.getByText('Claude Sonnet 4'))
    expect(onOpenRouting).toHaveBeenCalledTimes(1)
  })

  it('renders modelOverride name without 预设 label when modelOverride is provided', async () => {
    stubWindow({
      schemaVersion: 2,
      agents: {},
      defaults: DEFAULTS,
      allowStyleClassMixing: false,
    })

    const onOpenRouting = vi.fn()
    render(<ConsoleCredit modelOverride="openai::gpt-5.5" onOpenRouting={onOpenRouting} />)

    await waitFor(() => expect(screen.getByText('GPT-5.5 Pro')).toBeInTheDocument())
    expect(screen.getByText('Directed by')).toBeInTheDocument()
    expect(screen.queryByText('Claude Sonnet 4')).toBeNull()
    expect(screen.queryByText('预设')).toBeNull()

    fireEvent.click(screen.getByText('GPT-5.5 Pro'))
    expect(onOpenRouting).toHaveBeenCalledTimes(1)
  })
})
