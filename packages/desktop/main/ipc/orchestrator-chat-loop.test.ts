import { describe, it, expect, vi } from 'vitest'
import { MockAgentRuntime } from '@muses/writing-core'
import type { AgentRuntimeRequest } from '@muses/writing-core'
import { runOrchestratorTurn } from './orchestrator-chat-loop'
import { StreamStallError } from './streaming-turn'

describe('runOrchestratorTurn', () => {
  it('pauses on a tool call, dispatches on approve, feeds result, resumes to final text', async () => {
    // runtime: 1st call → emits a `plan` toolCall; 2nd call → plain text
    let call = 0
    const runtime = new MockAgentRuntime().setDefault((_req: AgentRuntimeRequest) => {
      call += 1
      if (call === 1) {
        return { content: '', sessionId: 's', toolCalls: [{ type: 'toolCall', id: 'c1', name: 'plan', arguments: { chapterRange: '51-55', brief: 'x' } }] }
      }
      return { content: '细纲到位，要继续吗？', sessionId: 's' }
    })
    const events: unknown[] = []
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'plan 51-55' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [{ name: 'plan', description: 'd', parameters: {} as never }],
      dispatch: async (agent, args) => ({ ok: true, result: { body: `OUTLINE ${agent}` } }),
      requestConsent: async (proposal) => { events.push(proposal); return { decision: 'approve' } },
      onSegment: (seg) => events.push(seg),
    })

    expect(call).toBe(2)                              // looped: toolUse turn + resume turn
    expect(result.finalText).toBe('细纲到位，要继续吗？')
    // a proposal was surfaced + a done segment recorded
    expect(events.some((e: any) => e?.toolCallId === 'c1')).toBe(true)
  })

  it('declined tool call still resumes the turn without dispatching', async () => {
    let call = 0
    const dispatch = vi.fn(async () => ({ ok: true, result: {} }))
    const runtime = new MockAgentRuntime().setDefault(() => {
      call += 1
      if (call === 1) return { content: '', sessionId: 's', toolCalls: [{ type: 'toolCall', id: 'c1', name: 'plan', arguments: { chapterRange: '5', brief: 'x' } }] }
      return { content: '好的，那我们接着聊。', sessionId: 's' }
    })
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'hi' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [{ name: 'plan', description: 'd', parameters: {} as never }],
      dispatch,
      requestConsent: async () => ({ decision: 'decline' }),
      onSegment: () => {},
    })
    expect(dispatch).not.toHaveBeenCalled()
    expect(result.finalText).toBe('好的，那我们接着聊。')
  })

  it('checkpoints an interactive Ask tool without consent, dispatch, or a second model call', async () => {
    const runtime = new MockAgentRuntime().setDefault(() => ({
      content: '',
      sessionId: 'ask',
      toolCalls: [{
        type: 'toolCall',
        id: 'ask-1',
        name: 'ask_user_question',
        arguments: {
          mode: 'new',
          questionId: 'q-1',
          question: '你更在意哪种代价？',
          options: [
            { id: 'a', label: '关系', description: '失去亲密关系' },
            { id: 'b', label: '身份', description: '失去社会身份' },
          ],
        },
      }],
    }))
    const dispatch = vi.fn()
    const consent = vi.fn()
    const interactive = vi.fn(async () => true)
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: {
        agent: 'chat',
        stage: 'chat',
        bookId: 'scratch',
        messages: [{ role: 'user', content: '帮我选方向' }],
        route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 },
      },
      tools: [{ name: 'ask_user_question', description: 'd', parameters: {} as never }],
      handleInteractiveTool: interactive,
      dispatch,
      requestConsent: consent,
      onSegment: () => {},
    })
    expect(interactive).toHaveBeenCalledTimes(1)
    expect(dispatch).not.toHaveBeenCalled()
    expect(consent).not.toHaveBeenCalled()
    expect(result.awaitingUser).toBe(true)
  })

  it('auto-runs read tools without consent, keeps consent for write tools', async () => {
    let consentCalls = 0
    const reads: string[] = []
    // a runtime that emits one read tool call then finishes
    const runtime = { stream: async (req: { messages: unknown[] }) => {
      const n = (req.messages.filter((m) => (m as { role: string }).role === 'user').length)
      return n <= 1
        ? { content: '', toolCalls: [{ id: 't1', name: 'getProjectContext', arguments: {} }] }
        : { content: 'done', toolCalls: [] }
    } } as never
    const result = await runOrchestratorTurn({
      runtime, baseRequest: { messages: [{ role: 'user', content: 'hi' }] } as never, tools: [],
      dispatch: async () => ({ ok: true, result: {} }),
      requestConsent: async () => { consentCalls++; return { decision: 'approve' } },
      onSegment: () => {},
      isReadTool: (n) => n === 'getProjectContext',
      executeRead: async (n) => { reads.push(n); return { text: 'CTX' } },
    })
    expect(reads).toEqual(['getProjectContext'])
    expect(consentCalls).toBe(0) // read tool never asked consent
    expect(result.finalText).toBe('done')
  })

  it('loop-guard: does NOT re-prompt/re-dispatch a plan range already staged this turn', async () => {
    // model proposes the SAME range 2-6 on rounds 1,2,3 then gives up with text
    let call = 0
    const runtime = new MockAgentRuntime().setDefault((_req: AgentRuntimeRequest) => {
      call += 1
      if (call <= 3) {
        return {
          content: '', sessionId: 's',
          toolCalls: [{ type: 'toolCall', id: `c${call}`, name: 'plan', arguments: { chapterRange: '2-6', brief: 'x' } }],
        }
      }
      return { content: '细纲已存档。', sessionId: 's' }
    })
    const consents: unknown[] = []
    const dispatch = vi.fn(async () => ({ ok: true, result: { staged: [2, 3, 4, 5, 6] } }))
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'plan 2-6' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [{ name: 'plan', description: 'd', parameters: {} as never }],
      dispatch,
      requestConsent: async (proposal) => { consents.push(proposal); return { decision: 'approve' } },
      onSegment: () => {},
    })
    expect(consents.length).toBe(1)          // gate shown ONCE despite 3 proposals
    expect(dispatch).toHaveBeenCalledTimes(1) // dispatched ONCE
    expect(result.finalText).toBe('细纲已存档。')
  })

  it('loop-guard: a declined plan range is not re-proposed either', async () => {
    let call = 0
    const runtime = new MockAgentRuntime().setDefault(() => {
      call += 1
      if (call <= 3) {
        return {
          content: '', sessionId: 's',
          toolCalls: [{ type: 'toolCall', id: `c${call}`, name: 'plan', arguments: { chapterRange: '2-6', brief: 'x' } }],
        }
      }
      return { content: '好的，不出细纲了。', sessionId: 's' }
    })
    const consents: unknown[] = []
    const dispatch = vi.fn(async () => ({ ok: true, result: {} }))
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'plan 2-6' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [{ name: 'plan', description: 'd', parameters: {} as never }],
      dispatch,
      requestConsent: async (proposal) => { consents.push(proposal); return { decision: 'decline' } },
      onSegment: () => {},
    })
    expect(consents.length).toBe(1)          // asked once, declined, never re-asked
    expect(dispatch).not.toHaveBeenCalled()
    expect(result.finalText).toBe('好的，不出细纲了。')
  })

  it('loop-guard: a PARTIALLY-staged plan range leaves the failed chapters re-tryable', async () => {
    // Codex plan-review catch: on partial success (ok:true but only some chapters
    // staged) we must mark ONLY the staged chapters resolved, so the model can
    // re-propose the range to retry the chapters that failed.
    let call = 0
    const runtime = new MockAgentRuntime().setDefault(() => {
      call += 1
      if (call <= 2) {
        return {
          content: '', sessionId: 's',
          toolCalls: [{ type: 'toolCall', id: `c${call}`, name: 'plan', arguments: { chapterRange: '2-6', brief: 'x' } }],
        }
      }
      return { content: '重试完成。', sessionId: 's' }
    })
    const consents: unknown[] = []
    const dispatch = vi.fn(async () => ({ ok: true, result: { staged: [2, 3] } })) // 4,5,6 failed
    await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'plan 2-6' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [{ name: 'plan', description: 'd', parameters: {} as never }],
      dispatch,
      requestConsent: async (proposal) => { consents.push(proposal); return { decision: 'approve' } },
      onSegment: () => {},
    })
    // 2nd proposal of 2-6 is NOT a duplicate (4,5,6 unstaged) → consent shown again
    expect(consents.length).toBe(2)
    expect(dispatch).toHaveBeenCalledTimes(2)
  })

  it('forwards dispatch per-chapter progress as running segment updates carrying items', async () => {
    let call = 0
    const runtime = new MockAgentRuntime().setDefault(() => {
      call += 1
      if (call === 1) {
        return { content: '', sessionId: 's', toolCalls: [{ type: 'toolCall', id: 'c1', name: 'plan', arguments: { chapterRange: '2-3', brief: 'x' } }] }
      }
      return { content: 'done', sessionId: 's' }
    })
    const segUpdates: any[] = []
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'plan 2-3' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [{ name: 'plan', description: 'd', parameters: {} as never }],
      dispatch: async (_agent, _args, onProgress) => {
        onProgress?.([{ label: '第 2 章 细纲', state: 'doing' }, { label: '第 3 章 细纲', state: 'pending' }])
        onProgress?.([{ label: '第 2 章 细纲', state: 'done' }, { label: '第 3 章 细纲', state: 'done' }])
        return { ok: true, result: { staged: [2, 3] } }
      },
      requestConsent: async () => ({ decision: 'approve' }),
      onSegment: (s) => segUpdates.push(s),
    })
    const withItems = segUpdates.filter((s) => s.items)
    expect(withItems.length).toBe(2)
    expect(withItems[0].state).toBe('running')
    expect(withItems[1].items[1].state).toBe('done')
    expect(result.finalText).toBe('done')
  })

  it('Oracle terminal progress leaves checklist all-done before done segment (#100059)', async () => {
    let call = 0
    const runtime = new MockAgentRuntime().setDefault(() => {
      call += 1
      if (call === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [{ type: 'toolCall', id: 'c-oracle', name: 'oracle', arguments: { query: '扫榜' } }],
        }
      }
      return { content: 'oracle done', sessionId: 's' }
    })
    // Simulate session-handlers merge: items persist when done omits them.
    let persistedItems: Array<{ label: string; state: string }> | undefined
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: {
        agent: 'chat',
        stage: 'chat',
        bookId: 'b1',
        messages: [{ role: 'user', content: '扫榜' }],
        route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 },
      },
      tools: [{ name: 'oracle', description: 'd', parameters: {} as never }],
      dispatch: async (_agent, _args, onProgress) => {
        onProgress?.([
          { label: '检索', state: 'doing', runId: 'r1' },
          { label: '对标', state: 'pending' },
          { label: '综合', state: 'pending' },
        ])
        onProgress?.([
          { label: '检索', state: 'done', runId: 'r1' },
          { label: '对标', state: 'done' },
          { label: '综合', state: 'done' },
        ])
        return {
          ok: true,
          result: {
            runId: 'r1',
            artifact: { kind: 'oracle-report', report: { headline: '本周观察' } },
          },
        }
      },
      requestConsent: async () => ({ decision: 'approve' }),
      onSegment: (s) => {
        if (s.items !== undefined) persistedItems = s.items as Array<{ label: string; state: string }>
        // done without items must keep last progress
        if (s.state === 'done' && s.items === undefined) {
          expect(persistedItems?.every((it) => it.state === 'done')).toBe(true)
        }
      },
    })
    expect(persistedItems?.map((it) => it.state)).toEqual(['done', 'done', 'done'])
    expect(result.finalText).toBe('oracle done')
  })

  it('stall guard: a hung orchestrator stream rejects with StreamStallError (no infinite weld)', async () => {
    vi.useFakeTimers()
    try {
      const runtime = { stream: () => new Promise(() => {}) } as never // hangs, no output
      const p = runOrchestratorTurn({
        runtime,
        baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'hi' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
        tools: [],
        dispatch: async () => ({ ok: true, result: {} }),
        requestConsent: async () => ({ decision: 'approve' }),
        onSegment: () => {},
        idleMs: 4000,
      })
      const assertion = expect(p).rejects.toBeInstanceOf(StreamStallError)
      await vi.advanceTimersByTimeAsync(4000)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })

  it('Ship 5: onAttemptRollback is forwarded through the stall guard to the runtime stream callbacks', async () => {
    const runtime = new MockAgentRuntime().setDefaultStream((_req, callbacks) => {
      callbacks.onThinkingDelta?.('t')
      callbacks.onAttemptRollback?.({ attempt: 1, reason: 'PiAiProviderError: terminated' })
      return { content: 'recovered', sessionId: 's' }
    })
    const onAttemptRollback = vi.fn()
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'hi' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [],
      dispatch: async () => ({ ok: true, result: {} }),
      requestConsent: async () => ({ decision: 'approve' }),
      onSegment: () => {},
      onAttemptRollback,
    })
    expect(onAttemptRollback).toHaveBeenCalledTimes(1)
    expect(onAttemptRollback).toHaveBeenCalledWith({
      attempt: 1,
      reason: 'PiAiProviderError: terminated',
    })
    expect(result.finalText).toBe('recovered')
  })
})
