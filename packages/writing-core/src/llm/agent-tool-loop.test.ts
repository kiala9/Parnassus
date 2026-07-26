import { describe, expect, it, vi } from 'vitest'
import { runToolLoop } from './agent-tool-loop'
import type {
  AgentMessage,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
} from './agent-runtime'
import type { Tool, ToolCall } from '@earendil-works/pi-ai'
import type { ReadResultMeta, ToolExecutionResult, ValidationResult } from '../bible/bible-types'

const READ_TOOL: Tool = {
  name: 'read_section',
  description: 'read',
  parameters: {
    type: 'object',
    properties: { field: { type: 'string' } },
    required: ['field'],
    additionalProperties: false,
  } as Tool['parameters'],
}

const FINISH_TOOL: Tool = {
  name: 'finish_review',
  description: 'finish',
  parameters: {
    type: 'object',
    properties: { summary: { type: 'string' } },
    required: ['summary'],
    additionalProperties: false,
  } as Tool['parameters'],
}

interface ScriptedReply extends Partial<AgentRuntimeResult> {
  readonly thinking?: string
}

function mockRuntime(replies: readonly ScriptedReply[], opts: { readonly hangUntilAbort?: boolean } = {}): {
  readonly runtime: AgentRuntime
  readonly requests: AgentRuntimeRequest[]
} {
  const queue = [...replies]
  const requests: AgentRuntimeRequest[] = []
  const stream = vi.fn(async (
    req: AgentRuntimeRequest,
    callbacks: AgentRuntimeStreamCallbacks,
  ): Promise<AgentRuntimeResult> => {
    requests.push(req)
    if (req.signal?.aborted) {
      throw abortError()
    }
    if (opts.hangUntilAbort) {
      await new Promise<never>((_, reject) => {
        req.signal?.addEventListener('abort', () => reject(abortError()), { once: true })
      })
    }
    const next = queue.shift()
    if (!next) {
      throw new Error('no scripted reply')
    }
    if (next.thinking) {
      callbacks.onThinkingDelta?.(next.thinking)
    }
    if (next.content) {
      callbacks.onTextDelta?.(next.content)
    }
    return {
      content: next.content ?? '',
      sessionId: next.sessionId ?? 'session-test',
      ...(next.toolCalls !== undefined ? { toolCalls: next.toolCalls } : {}),
      ...(next.stopReason !== undefined ? { stopReason: next.stopReason } : {}),
      ...(next.status !== undefined ? { status: next.status } : {}),
    }
  })
  return {
    runtime: { execute: vi.fn(), stream },
    requests,
  }
}

function baseConfig(runtime: AgentRuntime): Parameters<typeof runToolLoop>[0] {
  return {
    runtime,
    request: {
      agent: 'writer',
      stage: 'writing',
      bookId: 'book-test',
      messages: baseMessages(),
      route: { matched: true, provider: 'test', model: 'test-model', temperature: 0 },
      tools: [READ_TOOL],
      signal: new AbortController().signal,
    },
    executeTool: (call) => okToolResult(call),
    termination: 'text-when-idle',
  }
}

function baseMessages(): AgentMessage[] {
  return [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'user' },
  ]
}

function readCall(id: string, args: unknown = { field: 'roles' }): ToolCall {
  return { id, name: 'read_section', arguments: args } as ToolCall
}

function finishCall(id: string, args: unknown = { summary: 'done', fixedIssueIds: ['i1'] }): ToolCall {
  return { id, name: 'finish_review', arguments: args } as ToolCall
}

function okToolResult(call: ToolCall): ToolExecutionResult & { readonly ok: true } {
  const field = typeof call.arguments === 'object'
    && call.arguments !== null
    && 'field' in call.arguments
    && call.arguments.field === 'roles'
    ? 'roles'
    : 'storyFrame'
  const meta: ReadResultMeta = {
    field,
    cursorStart: 0,
    cursorEnd: 12,
    originalChars: 12,
    returnedChars: 12,
    complete: true,
  }
  return {
    ok: true,
    content: `[read_section field=${field} cursor=0 returned=12 original=12 complete=true]\n完整工具结果 ${JSON.stringify(call.arguments)}`,
    meta,
  }
}

function errorToolResult(): ToolExecutionResult & { readonly ok: false } {
  return {
    ok: false,
    content: 'ERROR: bad args',
    meta: {
      field: 'storyFrame',
      cursorStart: 0,
      cursorEnd: 0,
      originalChars: 0,
      returnedChars: 0,
      complete: false,
    },
  }
}

function abortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

describe('runToolLoop text-when-idle termination', () => {
  it('returns text immediately when the first round has no tools', async () => {
    const { runtime, requests } = mockRuntime([{ content: 'final review' }])

    const result = await runToolLoop(baseConfig(runtime))

    expect(result.content).toBe('final review')
    expect(result.toolRounds).toBe(0)
    expect(requests).toHaveLength(1)
  })

  it('runs tools, replays full call args and full tool results, then returns final text', async () => {
    const { runtime, requests } = mockRuntime([
      { toolCalls: [readCall('call-1', { field: 'roles', cursor: 100 })] },
      { content: 'final after read' },
    ])

    const result = await runToolLoop(baseConfig(runtime))

    expect(result.content).toBe('final after read')
    expect(result.trace.reads).toHaveLength(1)
    expect(result.trace.coverage.roles?.complete).toBe(true)
    expect(requests[1]?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'assistant',
          content: expect.stringContaining('"cursor":100'),
        }),
        expect.objectContaining({
          role: 'user',
          content: expect.stringContaining('完整工具结果 {"field":"roles","cursor":100}'),
        }),
      ]),
    )
  })

  it('awaits async tool execution before replaying results', async () => {
    const { runtime } = mockRuntime([
      { toolCalls: [readCall('call-1')] },
      { content: 'final after async read' },
    ])

    const result = await runToolLoop({
      ...baseConfig(runtime),
      executeTool: async (call) => okToolResult(call),
    })

    expect(result.content).toBe('final after async read')
    expect(result.trace.reads).toHaveLength(1)
    expect(result.trace.coverage.roles?.complete).toBe(true)
  })

  it('does not mark coverage complete when a read skips the prefix', async () => {
    const { runtime } = mockRuntime([
      { toolCalls: [readCall('tail', { field: 'roles', cursor: 80 })] },
      { content: 'final after tail read' },
    ])

    const result = await runToolLoop({
      ...baseConfig(runtime),
      executeTool: () => ({
        ok: true,
        content: 'tail page',
        meta: {
          field: 'roles',
          cursorStart: 80,
          cursorEnd: 100,
          originalChars: 100,
          returnedChars: 20,
          complete: true,
        },
      }),
    })

    expect(result.trace.coverage.roles).toMatchObject({
      charsRead: 20,
      totalChars: 100,
      complete: false,
    })
  })

  it('deduplicates overlapping read ranges when calculating coverage', async () => {
    const { runtime } = mockRuntime([
      { toolCalls: [readCall('page-1'), readCall('page-2')] },
      { content: 'final after overlap read' },
    ])
    const metas: ReadResultMeta[] = [
      {
        field: 'roles',
        cursorStart: 0,
        cursorEnd: 70,
        originalChars: 100,
        returnedChars: 70,
        complete: false,
        nextCursor: 70,
      },
      {
        field: 'roles',
        cursorStart: 50,
        cursorEnd: 100,
        originalChars: 100,
        returnedChars: 50,
        complete: true,
      },
    ]

    const result = await runToolLoop({
      ...baseConfig(runtime),
      executeTool: () => ({
        ok: true,
        content: 'read page',
        meta: metas.shift()!,
      }),
    })

    expect(result.trace.coverage.roles).toMatchObject({
      charsRead: 100,
      totalChars: 100,
      pagesRead: 2,
      complete: true,
    })
  })

  it('nudges empty rounds before accepting terminal text', async () => {
    const { runtime, requests } = mockRuntime([{ content: '' }, { content: 'final' }])

    const result = await runToolLoop({
      ...baseConfig(runtime),
      textOnlyTolerance: 2,
    })

    expect(result.content).toBe('final')
    expect(requests[1]?.messages.at(-1)?.content).toContain('没有输出内容')
  })

  it('throws when empty rounds exceed textOnlyTolerance', async () => {
    const { runtime } = mockRuntime([{ content: '' }, { content: '' }])

    await expect(runToolLoop({
      ...baseConfig(runtime),
      textOnlyTolerance: 1,
    })).rejects.toThrow(/textOnlyTolerance/)
  })

  it('treats mixed text plus tool calls as a tool turn and only emits final text deltas', async () => {
    const { runtime } = mockRuntime([
      { content: 'I need to read first', toolCalls: [readCall('call-1')] },
      { content: 'final text' },
    ])
    const finalDeltas: string[] = []

    const result = await runToolLoop({
      ...baseConfig(runtime),
      onFinalTextDelta: (delta) => finalDeltas.push(delta),
    })

    expect(result.content).toBe('final text')
    expect(finalDeltas).toEqual(['final text'])
  })

  it('forwards thinking deltas on every round', async () => {
    const { runtime } = mockRuntime([
      { thinking: 'think-1', toolCalls: [readCall('call-1')] },
      { thinking: 'think-2', content: 'final' },
    ])
    const thinking: string[] = []

    await runToolLoop({
      ...baseConfig(runtime),
      onThinkingDelta: (delta) => thinking.push(delta),
    })

    expect(thinking).toEqual(['think-1', 'think-2'])
  })

  it('forwards tool-call deltas when onToolCallDelta is provided', async () => {
    const deltas = [
      {
        toolName: 'submit_volume_map',
        partialArgs: { volumes: [] as unknown[] },
        rawDelta: '{"volumes":[',
      },
      {
        toolName: 'submit_volume_map',
        partialArgs: { volumes: [{ id: 'V001' }] },
        rawDelta: '{"id":"V001"}',
      },
    ]
    const queue = [
      {
        toolCalls: [readCall('call-1')],
        toolCallDeltas: deltas,
      },
      { content: 'done' },
    ]
    const requests: AgentRuntimeRequest[] = []
    const stream = vi.fn(async (
      req: AgentRuntimeRequest,
      callbacks: AgentRuntimeStreamCallbacks,
    ): Promise<AgentRuntimeResult> => {
      requests.push(req)
      const next = queue.shift() as {
        content?: string
        toolCalls?: ToolCall[]
        toolCallDeltas?: typeof deltas
      } | undefined
      if (!next) throw new Error('no scripted reply')
      for (const delta of next.toolCallDeltas ?? []) {
        callbacks.onToolCallDelta?.(delta)
      }
      if (next.content) callbacks.onTextDelta?.(next.content)
      return {
        content: next.content ?? '',
        sessionId: 'session-test',
        ...(next.toolCalls !== undefined ? { toolCalls: next.toolCalls } : {}),
      }
    })
    const runtime: AgentRuntime = { execute: vi.fn(), stream }
    const seen: typeof deltas = []

    const result = await runToolLoop({
      ...baseConfig(runtime),
      onToolCallDelta: (event) => {
        seen.push(event as (typeof deltas)[number])
      },
    })

    expect(seen).toEqual(deltas)
    expect(result.content).toBe('done')
  })

  it('does not require onToolCallDelta (zero behaviour change when absent)', async () => {
    const { runtime } = mockRuntime([
      { toolCalls: [readCall('call-1')] },
      { content: 'final' },
    ])

    const result = await runToolLoop(baseConfig(runtime))
    expect(result.content).toBe('final')
  })

  it('uses validateFinal as a bounded nudge feedback loop', async () => {
    const { runtime, requests } = mockRuntime([
      { content: 'summary-only answer' },
      { toolCalls: [readCall('call-1')] },
      { content: 'validated answer' },
    ])
    const validateFinal = vi.fn((content: string, trace): ValidationResult => {
      if (trace.reads.length === 0) {
        return { status: 'nudge', message: '请先读取 roles 原文。' }
      }
      return content.length > 0 ? { status: 'pass' } : { status: 'fail', reason: 'empty' }
    })

    const result = await runToolLoop({
      ...baseConfig(runtime),
      validateFinal,
      maxValidationNudges: 2,
    })

    expect(result.content).toBe('validated answer')
    expect(validateFinal).toHaveBeenCalledTimes(2)
    expect(requests[1]?.messages.at(-1)?.content).toContain('请先读取 roles 原文')
  })

  it('fails when validation nudges exceed maxValidationNudges', async () => {
    const { runtime } = mockRuntime([{ content: 'a' }, { content: 'b' }])

    await expect(runToolLoop({
      ...baseConfig(runtime),
      validateFinal: () => ({ status: 'nudge', message: 'still missing' }),
      maxValidationNudges: 1,
    })).rejects.toThrow(/validation nudges/)
  })
})

describe('runToolLoop finish-tool termination', () => {
  it('returns parsed terminal tool arguments as finishToolResult', async () => {
    const finishArgs = { summary: '完成', fixedIssueIds: ['issue-1'] }
    const { runtime } = mockRuntime([{ toolCalls: [finishCall('finish-1', finishArgs)] }])

    const result = await runToolLoop({
      ...baseConfig(runtime),
      request: { ...baseConfig(runtime).request, tools: [READ_TOOL, FINISH_TOOL] },
      termination: 'finish-tool',
      finishToolName: 'finish_review',
    })

    expect(result.finishToolResult).toEqual(finishArgs)
    expect(result.toolRounds).toBe(1)
  })

  it('nudges text-only rounds until the finish tool is called', async () => {
    const { runtime, requests } = mockRuntime([
      { content: 'plain text' },
      { toolCalls: [finishCall('finish-1')] },
    ])

    const result = await runToolLoop({
      ...baseConfig(runtime),
      request: { ...baseConfig(runtime).request, tools: [FINISH_TOOL] },
      termination: 'finish-tool',
      finishToolName: 'finish_review',
    })

    expect(result.finishToolResult).toEqual({ summary: 'done', fixedIssueIds: ['i1'] })
    expect(requests[1]?.messages.at(-1)?.content).toContain('必须调用 finish_review')
  })

  it('supports read tools before the terminal finish tool', async () => {
    const { runtime } = mockRuntime([
      { toolCalls: [readCall('read-1')] },
      { toolCalls: [finishCall('finish-1', { summary: 'read then finish' })] },
    ])

    const result = await runToolLoop({
      ...baseConfig(runtime),
      request: { ...baseConfig(runtime).request, tools: [READ_TOOL, FINISH_TOOL] },
      termination: 'finish-tool',
      finishToolName: 'finish_review',
    })

    expect(result.trace.reads).toHaveLength(1)
    expect(result.finishToolResult).toEqual({ summary: 'read then finish' })
  })
})

describe('runToolLoop safety bounds', () => {
  it('throws when maxRounds is exceeded', async () => {
    const { runtime } = mockRuntime([{ content: '' }, { content: '' }])

    await expect(runToolLoop({
      ...baseConfig(runtime),
      maxRounds: 1,
      textOnlyTolerance: 99,
    })).rejects.toThrow(/maxRounds/)
  })

  it('throws when maxToolErrors is exceeded', async () => {
    const { runtime } = mockRuntime([
      { toolCalls: [readCall('bad-1')] },
      { toolCalls: [readCall('bad-2')] },
    ])

    await expect(runToolLoop({
      ...baseConfig(runtime),
      executeTool: () => errorToolResult(),
      maxToolErrors: 1,
    })).rejects.toThrow(/tool errors/)
  })

  it('aborts when scoped wallClockMs is exceeded', async () => {
    const { runtime } = mockRuntime([], { hangUntilAbort: true })

    await expect(runToolLoop({
      ...baseConfig(runtime),
      wallClockMs: 10,
    })).rejects.toThrow(/wallClockMs/)
  })

  it('propagates external aborts as AbortError', async () => {
    const controller = new AbortController()
    controller.abort()
    const { runtime } = mockRuntime([{ content: 'unused' }])

    await expect(runToolLoop({
      ...baseConfig(runtime),
      request: { ...baseConfig(runtime).request, signal: controller.signal },
    })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('does not silently accept finish_reason length as final output', async () => {
    const { runtime, requests } = mockRuntime([
      { content: 'partial', stopReason: 'length' },
      { content: 'complete' },
    ])

    const result = await runToolLoop(baseConfig(runtime))

    expect(result.content).toBe('complete')
    expect(requests[1]?.messages.at(-1)?.content).toContain('上一次输出被截断')
  })
})
