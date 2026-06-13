import { describe, expect, it } from 'vitest'
import type { AgentContext, AgentRuntime, AgentRuntimeRequest } from '@muses/writing-core'
import { ArchitectAgent, type ArchitectInput } from './architect'
import type { SectionCheckpoint } from './section-boundary-detector'

const ARCHITECT_INPUT: ArchitectInput = {
  bookTitle: 'Test Book',
  genre: '玄幻',
  platform: 'web',
  targetChapters: 100,
  chapterWordCount: 2000,
}

const COMPLETE_OUTPUT = [
  '=== SECTION: story_frame ===\nFrame.\n',
  '=== SECTION: volume_map ===\nMap.\n',
  '=== SECTION: roles ===\nRoles.\n',
  '=== SECTION: book_rules ===\nRules.\n',
  '=== SECTION: pending_hooks ===\nHooks.\n',
].join('')

function makeContext(runtime: AgentRuntime): AgentContext {
  return {
    runtime,
    bus: { emit() {} } as never,
    bookId: 'book-1',
    chapter: 0,
    stage: 'architecting',
    route: { matched: true, provider: 'test', model: 'test-model', temperature: 0.7 } as never,
  } as AgentContext
}

describe('ArchitectAgent.invokeStreaming', () => {
  it('streams text through SectionBoundaryDetector and parses final output', async () => {
    const completed: SectionCheckpoint[] = []
    let capturedReq: AgentRuntimeRequest | undefined
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(req, callbacks) {
        capturedReq = req
        for (const chunk of COMPLETE_OUTPUT.match(/.{1,25}/gs) ?? []) {
          callbacks.onTextDelta?.(chunk)
        }
        return { content: COMPLETE_OUTPUT, sessionId: 'session-1' }
      },
    } as AgentRuntime

    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT,
      makeContext(runtime),
      {
        onSectionComplete: (cp) => completed.push(cp),
        onPartialUpdate: () => {},
      },
    )

    expect(capturedReq?.messages.map((m) => m.role)).toEqual(['system', 'user'])
    expect(completed.map((cp) => cp.field)).toEqual([
      'storyFrame',
      'volumeMap',
      'roles',
      'bookRules',
      'pendingHooks',
    ])
    expect(out.storyFrame).toBe('Frame.')
    expect(out.pendingHooks).toBe('Hooks.')
  })

  it('adds assistant prefill and continuation user message when resuming', async () => {
    let capturedReq: AgentRuntimeRequest | undefined
    const resumedDelta = [
      '=== SECTION: roles ===\nRoles.\n',
      '=== SECTION: book_rules ===\nRules.\n',
      '=== SECTION: pending_hooks ===\nHooks.\n',
    ].join('')
    const prefill = [
      '=== SECTION: story_frame ===\nFrame.\n',
      '=== SECTION: volume_map ===\nMap.\n',
    ].join('')
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(req, callbacks) {
        capturedReq = req
        callbacks.onTextDelta?.(resumedDelta)
        return { content: resumedDelta, sessionId: 'session-1' }
      },
    } as AgentRuntime

    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT,
      makeContext(runtime),
      {
        onSectionComplete: () => {},
        onPartialUpdate: () => {},
      },
      {
        prefill,
        resumeState: {
          alreadyComplete: ['storyFrame', 'volumeMap'],
          activeField: null,
          activeBuffer: '',
        },
      },
    )

    expect(capturedReq?.messages.map((m) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ])
    expect(capturedReq?.messages[2]?.content).toBe(prefill)
    expect(capturedReq?.messages[3]?.content).toContain('继续')
    expect(out.storyFrame).toBe('Frame.')
    expect(out.volumeMap).toBe('Map.')
    expect(out.roles).toBe('Roles.')
  })

  it('flushes the active section as partial when the stream aborts', async () => {
    const partials: Array<{ field: string; buffer: string }> = []
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.('=== SECTION: story_frame ===\nHalf frame')
        throw abortError
      },
    } as AgentRuntime

    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT,
        makeContext(runtime),
        {
          onSectionComplete: () => {},
          onPartialUpdate: (field, buffer) => partials.push({ field, buffer }),
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(partials).toEqual([{ field: 'storyFrame', buffer: 'Half frame' }])
  })
})
