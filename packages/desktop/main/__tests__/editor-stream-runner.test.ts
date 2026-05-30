import { describe, it, expect, vi } from 'vitest'
import {
  startEditorStream,
  stopEditorStream,
  type EditorStreamDeps,
} from '../ipc/editor-stream-runner'
import type { AgentRuntime } from '@muses/writing-core'
import type { IpcRequest, RendererEvents } from '../../shared/ipc-contract'

const input: IpcRequest['editor-prompt:run'] = {
  bookId: 'b1',
  promptId: 'expand',
  chapter: 1,
  selection: '原文',
}

function makeDeps(
  stream: AgentRuntime['stream'],
  over: Partial<EditorStreamDeps> = {},
): { deps: EditorStreamDeps; events: Array<[string, unknown]> } {
  const events: Array<[string, unknown]> = []
  let counter = 0
  const deps: EditorStreamDeps = {
    assemble: async () => ({ system: 'SYS', user: 'USR' }),
    resolveRoute: () => ({
      matched: false,
      provider: 'p',
      model: 'm',
      temperature: 0.7,
    }),
    runtime: { run: vi.fn(), stream } as unknown as AgentRuntime,
    broadcast: (<K extends keyof RendererEvents>(c: K, p: RendererEvents[K]) =>
      events.push([c as string, p])) as EditorStreamDeps['broadcast'],
    genStreamId: () => `s${++counter}`,
    activeStreams: new Map(),
    ...over,
  }
  return { deps, events }
}

describe('startEditorStream', () => {
  it('streams deltas then broadcasts done(ok) and frees the slot', async () => {
    const { deps, events } = makeDeps(async (_r, cb) => {
      cb?.onTextDelta?.('改')
      cb?.onTextDelta?.('写')
      return { content: '改写', sessionId: 's' } as Awaited<
        ReturnType<AgentRuntime['stream']>
      >
    })
    const { streamId, done } = startEditorStream(input, deps)
    expect(streamId).toBe('s1')
    await done
    expect(events).toEqual([
      ['event:editor-stream', { streamId: 's1', delta: '改' }],
      ['event:editor-stream', { streamId: 's1', delta: '写' }],
      ['event:editor-stream-done', { streamId: 's1', ok: true }],
    ])
    expect(deps.activeStreams.size).toBe(0)
  })

  it('feeds the assembled system+user into the runtime request', async () => {
    let captured: unknown = null
    const { deps } = makeDeps(async (r) => {
      captured = r
      return { content: '', sessionId: 's' } as Awaited<
        ReturnType<AgentRuntime['stream']>
      >
    })
    const { done } = startEditorStream(input, deps)
    await done
    expect(captured).toMatchObject({
      agent: 'editor',
      stage: 'rewrite',
      bookId: 'b1',
      messages: [
        { role: 'system', content: 'SYS' },
        { role: 'user', content: 'USR' },
      ],
    })
  })

  it('reports done(ok:false, aborted) when the stream is stopped', async () => {
    const { deps, events } = makeDeps(
      (req) =>
        new Promise((_resolve, reject) => {
          req.signal?.addEventListener('abort', () => {
            const e = new Error('aborted')
            e.name = 'AbortError'
            reject(e)
          })
        }),
    )
    const { streamId, done } = startEditorStream(input, deps)
    stopEditorStream(streamId, deps.activeStreams)
    await done
    expect(events).toContainEqual([
      'event:editor-stream-done',
      { streamId: 's1', ok: false, error: 'aborted' },
    ])
  })

  it('reports done(ok:false) with the message when assemble throws', async () => {
    const { deps, events } = makeDeps(
      async () =>
        ({ content: '', sessionId: 's' }) as Awaited<
          ReturnType<AgentRuntime['stream']>
        >,
      { assemble: async () => { throw new Error('no book open') } },
    )
    const { done } = startEditorStream(input, deps)
    await done
    expect(events).toEqual([
      ['event:editor-stream-done', { streamId: 's1', ok: false, error: 'no book open' }],
    ])
    expect(deps.activeStreams.size).toBe(0)
  })

  it('rejects a second concurrent stream (one in-place rewrite at a time)', () => {
    const { deps } = makeDeps(
      () => new Promise(() => {}), // never resolves — stays active
    )
    startEditorStream(input, deps)
    expect(() => startEditorStream(input, deps)).toThrow(/AlreadyStreaming/)
  })
})

describe('stopEditorStream', () => {
  it('aborts the controller for a known streamId', () => {
    const map = new Map<string, AbortController>()
    const ac = new AbortController()
    map.set('s1', ac)
    stopEditorStream('s1', map)
    expect(ac.signal.aborted).toBe(true)
  })
  it('is a no-op for an unknown streamId', () => {
    expect(() => stopEditorStream('nope', new Map())).not.toThrow()
  })
})
