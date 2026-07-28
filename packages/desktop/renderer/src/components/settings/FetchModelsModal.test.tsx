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
      maxOutput: 128_000,
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'max'] as const,
      adaptiveThinking: true,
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
          maxOutputTokens: 128_000,
          reasoningEfforts: ['low', 'medium', 'max'],
          adaptiveThinking: true,
          inputModalities: ['text', 'image'],
          outputModalities: ['text'],
        },
        metadataStatus: 'complete',
      })
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('selects or clears every importable model without toggling already-added rows', async () => {
    fetchModelsSpy.mockResolvedValueOnce({
      ok: true,
      status: 'live',
      models: [
        { slug: 'model-a', alreadyAdded: false },
        { slug: 'model-b', alreadyAdded: false },
        { slug: 'model-added', alreadyAdded: true },
      ],
      descriptors: [],
      latencyMs: 8,
    })

    render(
      <FetchModelsModal
        open
        onClose={vi.fn()}
        providerId="provider-1"
      />,
    )

    const modelA = await screen.findByRole('checkbox', { name: 'model-a' })
    const modelB = screen.getByRole('checkbox', { name: 'model-b' })
    const alreadyAdded = screen.getByRole('checkbox', { name: /model-added/ })

    expect(modelA).toBeChecked()
    expect(modelB).toBeChecked()
    expect(alreadyAdded).not.toBeChecked()
    expect(alreadyAdded).toBeDisabled()
    expect(screen.getByText('已选 2 / 2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '取消全选' }))
    expect(modelA).not.toBeChecked()
    expect(modelB).not.toBeChecked()
    expect(screen.getByText('已选 0 / 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入 0 个' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    expect(modelA).toBeChecked()
    expect(modelB).toBeChecked()
    expect(alreadyAdded).not.toBeChecked()
    expect(screen.getByText('已选 2 / 2')).toBeInTheDocument()
  })
})
