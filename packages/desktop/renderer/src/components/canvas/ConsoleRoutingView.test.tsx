// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import React from 'react'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { ConsoleRoutingView } from './ConsoleRoutingView'
import { ROUTABLE_AGENTS } from '@muses/writing-contracts'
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
  resolveModelIcon: () => 'mock-icon.svg',
  isMonochromeModelIcon: () => false,
}))

const openSettings = vi.fn()
vi.mock('../../contexts/SettingsContext', () => ({
  useSettings: () => ({ openSettings, closeSettings: vi.fn() }),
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

describe('ConsoleRoutingView', () => {
  it('renders FilmGrid correctly with custom and inherited agents', async () => {
    // Let's set up a custom route for the first agent 'writer'
    const customAgentsConfig = {
      writer: {
        models: [
          { id: '1', provider: 'openai', model: 'gpt-5.5', temperature: 0.7, primary: true, tags: [] },
        ],
      },
    }

    stubWindow({
      schemaVersion: 2,
      agents: customAgentsConfig,
      defaults: DEFAULTS,
      allowStyleClassMixing: false,
    })

    const onBack = vi.fn()
    render(<ConsoleRoutingView onBack={onBack} />)

    // Wait for the hook to refresh
    await waitFor(() => expect(screen.getByText('ROUTING')).toBeInTheDocument())

    // 1. Should render all routable agents
    const frames = document.querySelectorAll('.cc-frame')
    expect(frames.length).toBe(ROUTABLE_AGENTS.length)

    // 2. writer is custom (is-custom class, custom model name GPT-5.5 Pro)
    const writerFrame = frames[0]
    expect(writerFrame).toHaveClass('is-custom')
    expect(screen.getByText('GPT-5.5 Pro')).toBeInTheDocument()

    // 3. other frames (e.g. index 1) are inherited (is-inherited class, HOUSE tag)
    const inheritedFrame = frames[1]
    expect(inheritedFrame).toHaveClass('is-inherited')
    expect(screen.getAllByText('HOUSE').length).toBeGreaterThanOrEqual(1)

    // 4. Back button click
    const backBtn = screen.getByLabelText('返回放映')
    fireEvent.click(backBtn)
    expect(onBack).toHaveBeenCalledTimes(1)

    // 5. Footer edit routing button click
    const footBtn = screen.getByText('在设置中编辑路由')
    fireEvent.click(footBtn)
    expect(openSettings).toHaveBeenCalledWith({ page: 'routing' })
  })
})
