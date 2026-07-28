// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { FetchModelsModal } from './FetchModelsModal'

const addModelSpy = vi.fn(async () => undefined)
const fetchModelsSpy = vi.fn(async () => ({
  ok: true,
  status: 'live' as const,
  models: [{ slug: 'gpt-5.6-sol', alreadyAdded: false }],
  descriptors: [
    {
      provider: 'openai',
      slug: 'gpt-5.6-sol',
      displayName: 'GPT-5.6 Sol',
      transport: 'openai-responses' as const,
      contextWindow: 272_000,
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'max'] as const,
      modalities: {
        input: ['text', 'image'] as const,
        output: ['text'] as const,
      },
      capabilities: ['CTX:272K', '推理', '工具', '视觉'],
      metadataStatus: 'complete' as const,
      source: 'live' as const,
    },
  ],
  latencyMs: 12,
}))

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    addModel: addModelSpy,
    fetchModels: fetchModelsSpy,
  }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('FetchModelsModal', () => {
  it('persists live descriptor metadata instead of reducing a model to its slug', async () => {
    const onClose = vi.fn()
    render(
      <FetchModelsModal
        open
        onClose={onClose}
        providerId="openai-profile"
      />,
    )

    await screen.findByText('gpt-5.6-sol')
    fireEvent.click(screen.getByRole('button', { name: '导入 1 个' }))

    await waitFor(() => {
      expect(addModelSpy).toHaveBeenCalledWith('openai-profile', {
        slug: 'gpt-5.6-sol',
        name: 'GPT-5.6 Sol',
        enabled: true,
        capabilities: ['CTX:272K', '推理', '工具', '视觉'],
        profile: {
          contextTokens: 272_000,
          reasoningEfforts: ['low', 'medium', 'max'],
          inputModalities: ['text', 'image'],
          outputModalities: ['text'],
        },
        metadataStatus: 'complete',
      })
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })
})
