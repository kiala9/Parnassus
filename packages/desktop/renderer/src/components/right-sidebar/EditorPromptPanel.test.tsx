// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorPromptPanel } from './EditorPromptPanel'
import type { Prompt, ProviderProfile } from '../../../../shared/ipc-contract'

const mockPresets: Prompt[] = [
  {
    id: 'expand',
    label: '扩写',
    kind: 'editor-preset',
    group: '改写',
    desc: '丰富细节',
    filePath: 'bundled/expand.md',
    body: '扩写: {选区}',
  },
]

const mockProviders: ProviderProfile[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'preset',
    presetId: 'openai',
    baseURL: 'https://api.openai.com/v1',
    apiKeySource: 'env',
    apiKey: '***',
    models: [
      { slug: 'gpt-5', name: 'GPT-5', enabled: true },
    ],
    temperature: 0.7,
    isEnabled: true,
  },
]

vi.mock('../../contexts/PromptsContext', () => ({
  useEditorPresets: () => mockPresets,
}))

vi.mock('../../contexts/SettingsContext', () => ({
  useSettings: () => ({
    openSettings: vi.fn(),
  }),
}))

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: mockProviders,
    loading: false,
    error: null,
  }),
}))

describe('EditorPromptPanel', () => {
  beforeEach(() => {
    window.muses = {
      ...(window.muses ?? {}),
      routing: {
        get: vi.fn(async () => ({
          defaults: { provider: 'openai', model: 'gpt-5', temperature: 0.7 },
        })),
      },
    } as any
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders selected text and handles preset picking', async () => {
    render(
      <EditorPromptPanel
        selectedText="测试段落"
        anchorRect={{ top: 100, left: 100, width: 50, height: 20 }}
        paneRect={null}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText('测试段落')).toBeInTheDocument()

    // Open presets
    fireEvent.click(screen.getByText('Presets'))
    expect(screen.getByText('扩写')).toBeInTheDocument()
  })

  it('toggles context attachments and sends model selection on send', async () => {
    const onSend = vi.fn()
    render(
      <EditorPromptPanel
        selectedText="测试选段"
        anchorRect={{ top: 100, left: 100, width: 50, height: 20 }}
        paneRect={null}
        onClose={vi.fn()}
        onSend={onSend}
      />,
    )

    // Open attach menu (paperclip)
    const paperclip = screen.getByLabelText('添加上下文及选择模型')
    const promptPanel = document.querySelector('.ed-prompt-panel') as HTMLDivElement
    vi.spyOn(promptPanel, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 200,
      top: 200,
      right: 500,
      bottom: 500,
      left: 100,
      width: 400,
      height: 300,
      toJSON: () => ({}),
    })
    fireEvent.click(paperclip)

    const modelPicker = screen.getByTestId('model-picker')
    const sharedMenu = modelPicker.parentElement
    const menuLayer = sharedMenu?.parentElement
    expect(sharedMenu).toHaveClass('chip-menu', 'composer-model-menu')
    expect(menuLayer).toHaveClass(
      'anchored-menu-layer',
      'model-menu-layer',
      'ed-prompt-model-menu',
    )
    expect(menuLayer).toHaveStyle({
      position: 'fixed',
      top: '504px',
      left: '100px',
      width: '400px',
    })
    expect(sharedMenu).not.toHaveAttribute('style')
    const contextGroup = document.querySelector('.ed-prompt-context-section')
    expect(contextGroup).toHaveAttribute('role', 'group')
    expect(contextGroup).toHaveAttribute('aria-label', '添加上下文')

    // Check context selection and the same model metadata used by Composer.
    expect(screen.getByText('相关角色 ({相关角色})')).toBeInTheDocument()
    const modelOption = screen.getByText('GPT-5').closest('[role="option"]')
    expect(modelOption).toHaveTextContent('OpenAI')
    expect(modelOption).toHaveTextContent('当前默认')

    // Trigger send
    fireEvent.change(screen.getByPlaceholderText('描述你想对这段做什么…'), {
      target: { value: '压紧节奏' },
    })
    const sendButton = screen.getByTitle('发送指令')
    fireEvent.click(sendButton)

    expect(onSend).toHaveBeenCalledWith(
      expect.objectContaining({
        instruction: '压紧节奏',
        dispatch: 'rewrite',
        applyMode: 'replace-selection',
        attach: expect.arrayContaining(['storySoFar', 'characters', 'hooks', 'bible']),
        // The effective model name is surfaced so the responding bar can show it;
        // with no override that is the default model.
        modelLabel: 'GPT-5',
      }),
    )
  })

  it('Escape closes only the attach/model menu and restores paperclip focus', async () => {
    const onClose = vi.fn()
    render(
      <EditorPromptPanel
        selectedText="测试选段"
        anchorRect={{ top: 100, left: 100, width: 50, height: 20 }}
        paneRect={null}
        onClose={onClose}
      />,
    )
    const paperclip = screen.getByLabelText('添加上下文及选择模型')
    fireEvent.click(paperclip)
    expect(screen.getByLabelText('搜索模型')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByLabelText('搜索模型'), { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByLabelText('搜索模型')).not.toBeInTheDocument()
    })
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(paperclip).toHaveFocus()
    })
  })

  it('closes the attach/model menu when pressing elsewhere in the Prompt panel', async () => {
    render(
      <EditorPromptPanel
        selectedText="测试选段"
        anchorRect={{ top: 100, left: 100, width: 50, height: 20 }}
        paneRect={null}
        onClose={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByLabelText('添加上下文及选择模型'))
    expect(screen.getByLabelText('搜索模型')).toBeInTheDocument()

    fireEvent.pointerDown(screen.getByPlaceholderText('描述你想对这段做什么…'))

    await waitFor(() => {
      expect(screen.queryByLabelText('搜索模型')).not.toBeInTheDocument()
    })
  })
})
