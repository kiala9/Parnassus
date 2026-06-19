// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../../../../shared/ipc-contract'
import type { Session } from '../../../../shared/session'
import { CanvasView } from './CanvasView'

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
      { slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] },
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
        capabilities: [],
      },
    ],
    temperature: 0.7,
    isEnabled: true,
  },
]

const session: Session = {
  id: 'session-1',
  title: 'Session 1',
  bookId: 'book-1',
  scope: 'book',
  systemPromptKey: 'book-revision',
  createdAt: '2026-05-28T00:00:00.000Z',
  updatedAt: '2026-05-28T00:00:00.000Z',
  messages: [],
  events: [],
}

vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({
    current: {
      path: 'C:/books/test',
      bookId: 'book-1',
      bookTitle: 'Test Book',
      genre: 'fantasy',
      platform: 'test',
      targetChapters: 120,
      chapterWordCount: 2000,
      lastOpenedAt: '2026-05-28T00:00:00.000Z',
      currentChapter: 7,
      currentPhase: 'idle',
      totalChapters: 7,
      hasBookBible: true,
    },
  }),
}))

vi.mock('../../hooks/use-session', () => ({
  useSession: () => ({
    session,
    messageGroups: new Map(),
    sending: false,
    error: null,
    appendMessage: vi.fn(),
    clearMessages: vi.fn(),
    clearError: vi.fn(),
    regenerate: vi.fn(),
    rewindTo: vi.fn(),
    editAndResend: vi.fn(),
    setActiveVersion: vi.fn(),
  }),
}))

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: providers,
    loading: false,
    error: null,
    hasActive: true,
  }),
}))

vi.mock('./LiveBibleEditScreen', () => ({
  LiveBibleEditScreen: ({ bookTitle }: { bookTitle: string }) => (
    <section aria-label="Live bible editor">{bookTitle}</section>
  ),
}))

vi.mock('./outline-workshop/CodexManagerModal', () => ({
  CodexManagerModal: ({ bookTitle }: { bookTitle: string }) => (
    <section aria-label="Codex manager">{bookTitle}</section>
  ),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

describe('CanvasView begin chapter model forwarding', () => {
  it('passes the Composer-selected model override to begin chapter', async () => {
    const onBeginChapter = vi.fn()
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={onBeginChapter}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByText('GPT-5'))
    fireEvent.click(screen.getByText('DeepSeek V4 Flash'))
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V4 Flash')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))

    expect(onBeginChapter).toHaveBeenCalledWith(8, 'buildup', {
      modelOverride: 'opencode-go::deepseek-v4-flash',
    })
  })

  it('passes staged runs to the begin button and resumes by chapter', () => {
    const onTakeoverStagedRun = vi.fn()
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={vi.fn()}
        runInFlight={false}
        stagedRuns={[{ runId: 'staged-8', chapter: 8, recoverable: true }]}
        onTakeoverStagedRun={onTakeoverStagedRun}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /继续第 8 章/ }))

    expect(onTakeoverStagedRun).toHaveBeenCalledWith(8)
  })

  it('opens live bible editing even after chapter 1 has started', () => {
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={vi.fn()}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTitle('编辑设定稿'))

    expect(screen.getByLabelText('Live bible editor')).toHaveTextContent('Test Book')
  })

  it('opens Codex management even after chapter 1 has started', () => {
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={vi.fn()}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTitle('管理秘典'))

    expect(screen.getByLabelText('Codex manager')).toHaveTextContent('Test Book')
  })

  it('opens Codex management from the live bible editing view', () => {
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={vi.fn()}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTitle('编辑设定稿'))
    expect(screen.getByLabelText('Live bible editor')).toHaveTextContent('Test Book')

    fireEvent.click(screen.getByTitle('管理秘典'))

    expect(screen.getByLabelText('Codex manager')).toHaveTextContent('Test Book')
    expect(screen.queryByLabelText('Live bible editor')).toBeNull()
  })
})
