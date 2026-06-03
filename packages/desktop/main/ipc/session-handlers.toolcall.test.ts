import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from '../sessions/session-store'
import {
  EventBus,
  MockAgentRuntime,
  type AgentRuntimeRequest,
} from '@muses/writing-core'
import { emptyRuntimeState, type RuntimeStateDelta } from '@muses/writing-contracts'

type IpcHandler = (event: unknown, input: unknown) => unknown | Promise<unknown>

const ipcMainMock = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  handle(channel: string, fn: IpcHandler): void {
    this.handlers.set(channel, fn)
  },
  reset(): void {
    this.handlers.clear()
  },
  async invoke(channel: string, input?: unknown): Promise<unknown> {
    const fn = this.handlers.get(channel)
    if (!fn) throw new Error('no handler: ' + channel)
    return fn({}, input)
  },
}))

const bookManagerMock = vi.hoisted(() => ({
  getCurrent: vi.fn((): unknown => null),
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (channel: string, fn: IpcHandler) => ipcMainMock.handle(channel, fn) },
}))

vi.mock('../book/book-manager', () => ({ bookManager: bookManagerMock }))

import { wireSessionHandlers } from './session-handlers'

describe('session-handlers orchestrator tool-call gate', () => {
  let tmp: string

  beforeEach(() => {
    ipcMainMock.reset()
    bookManagerMock.getCurrent.mockReset()
    tmp = mkdtempSync(join(tmpdir(), 'muses-toolcall-test-'))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('surfaces a plan proposal, dispatches on approval, feeds result, and finalizes the resumed assistant text', async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'provider-1',
      defaultModel: 'gpt-mock',
      temperature: 0.7,
      kind: 'custom' as const,
      baseURL: 'https://example.test/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk-test',
      models: [{ slug: 'gpt-mock', name: 'GPT Mock', enabled: true, capabilities: [] }],
    }
    const providerStore = {
      getActive: () => provider,
      list: () => [provider],
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: 'c1',
              name: 'plan',
              arguments: { chapterRange: '51-55', brief: 'x' },
            },
          ],
        }
      }
      const lastMessage = req.messages.at(-1)?.content ?? ''
      return {
        content: lastMessage.includes('OUTLINE planner') ? '细纲到位，要继续吗？' : 'missing tool result',
        sessionId: 's',
      }
    })
    const dispatchStandalone = vi.fn(async (req: unknown) => ({
      body: `OUTLINE ${(req as { agent: string }).agent}`,
    }))
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 8 },
      bookBible: {
        storyFrame: '灵脉纪元',
        volumeMap: '',
        roles: '',
        bookRules: '',
        rawPendingHooks: '',
      },
    }
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline: {
        dispatchStandalone,
        runtimeState: () => runtimeState,
      },
    }
    bookManagerMock.getCurrent.mockReturnValue(currentBook)

    const proposalPayloads: unknown[] = []
    const statePayloads: unknown[] = []
    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        proposalPayloads.push(payload)
        queueMicrotask(() => {
          void ipcMainMock.invoke('chat:resolve-tool-call', {
            toolCallId: (payload as { toolCallId: string }).toolCallId,
            decision: 'approve',
          })
        })
      }
      if (channel === 'event:tool-call-state') {
        statePayloads.push(payload)
      }
    })

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => currentBook } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus,
      broadcast: broadcast as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    const appended = await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: 'plan 51-55',
    })

    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]).toMatchObject({
      sessionId,
      toolCallId: 'c1',
      agent: 'planner',
      summary: expect.stringContaining('51-55'),
      args: { chapterRange: '51-55', brief: 'x' },
    })
    expect(dispatchStandalone).toHaveBeenCalledWith({
      agent: 'planner',
      stage: 'planning',
      input: { chapterRange: '51-55', brief: 'x' },
    })
    expect(requests).toHaveLength(2)
    expect(requests[0]!.tools?.map((t) => t.name).sort()).toEqual([
      'audit',
      'getFactsAbout',
      'getProjectContext',
      'getRecentDecisions',
      'getTasteRules',
      'plan',
      'readBible',
      'readHooksNear',
      'recordDecision',
      'recordTaste',
    ])
    expect(requests[0]!.messages[0]!.content).toContain('# 当前项目')
    expect(requests[0]!.messages[0]!.content).toContain('灵脉纪元')
    expect(requests[0]!.messages[0]!.content).toContain('plan(chapterRange, brief)')
    expect(requests[1]!.messages.at(-1)?.content).toContain('OUTLINE planner')
    expect((appended as { assistantMsg: { content: string } }).assistantMsg.content).toBe('细纲到位，要继续吗？')
    expect(statePayloads.some((p) => (p as { state?: string }).state === 'done')).toBe(true)

    const final = store.read({ id: sessionId, scope: 'scratch' })!
    const assistant = final.messages.find((m) => m.role === 'assistant')!
    expect(assistant.segments?.some((seg) => seg.kind === 'toolCall' && seg.state === 'done')).toBe(true)
  })

  it("PM-5a routes recordDecision to pipeline.applyDecisionDelta", async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'provider-1',
      defaultModel: 'gpt-mock',
      temperature: 0.7,
      kind: 'custom' as const,
      baseURL: 'https://example.test/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk-test',
      models: [{ slug: 'gpt-mock', name: 'GPT Mock', enabled: true, capabilities: [] }],
    }
    const providerStore = {
      getActive: () => provider,
      list: () => [provider],
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: 'c-decision',
              name: 'recordDecision',
              arguments: { text: '先写3章再改', kind: 'process' },
            },
          ],
        }
      }
      const lastMessage = req.messages.at(-1)?.content ?? ''
      return {
        content: lastMessage.includes('已记录决策：先写3章再改') ? '已记住。' : 'missing decision result',
        sessionId: 's',
      }
    })
    let captured: RuntimeStateDelta | undefined
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 9 },
    }
    const pipeline = {
      runtimeState: () => runtimeState,
      dispatchStandalone: async () => ({}),
      applyDecisionDelta: (delta: RuntimeStateDelta) => {
        captured = delta
        return { ...runtimeState, decisions: delta.decisionOps?.upsert ?? [] }
      },
    }
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline,
    }
    bookManagerMock.getCurrent.mockReturnValue(currentBook)

    const proposalPayloads: unknown[] = []
    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        proposalPayloads.push(payload)
        queueMicrotask(() => {
          void ipcMainMock.invoke('chat:resolve-tool-call', {
            toolCallId: (payload as { toolCallId: string }).toolCallId,
            decision: 'approve',
          })
        })
      }
    })

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => currentBook } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus,
      broadcast: broadcast as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    const appended = await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: '这个决定记一下',
    })

    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]).toMatchObject({
      sessionId,
      toolCallId: 'c-decision',
      agent: 'orchestrator',
      summary: expect.stringContaining('先写3章再改'),
      args: { text: '先写3章再改', kind: 'process' },
    })
    expect(captured?.decisionOps?.upsert[0]?.text).toBe('先写3章再改')
    expect(captured?.decisionOps?.upsert[0]?.sessionId).toBe(sessionId)
    expect((appended as { assistantMsg: { content: string } }).assistantMsg.content).toBe('已记住。')
  })

  it("PM-5b routes recordTaste to pipeline.applyTasteDelta with lazy seed", async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'provider-1',
      defaultModel: 'gpt-mock',
      temperature: 0.7,
      kind: 'custom' as const,
      baseURL: 'https://example.test/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk-test',
      models: [{ slug: 'gpt-mock', name: 'GPT Mock', enabled: true, capabilities: [] }],
    }
    const providerStore = {
      getActive: () => provider,
      list: () => [provider],
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: 'c-taste',
              name: 'recordTaste',
              arguments: { text: '少用比喻', category: 'diction', severity: 'soft' },
            },
          ],
        }
      }
      const lastMessage = req.messages.at(-1)?.content ?? ''
      return {
        content: lastMessage.includes('已记录口味规则：少用比喻') ? '已记住口味。' : 'missing taste result',
        sessionId: 's',
      }
    })
    let captured: RuntimeStateDelta | undefined
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 9 },
    }
    const pipeline = {
      runtimeState: () => runtimeState,
      dispatchStandalone: async () => ({}),
      applyTasteDelta: (delta: RuntimeStateDelta) => {
        captured = delta
        return { ...runtimeState, tasteRules: delta.tasteRuleOps?.upsert ?? [] }
      },
    }
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline,
    }
    bookManagerMock.getCurrent.mockReturnValue(currentBook)

    const proposalPayloads: unknown[] = []
    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        proposalPayloads.push(payload)
        queueMicrotask(() => {
          void ipcMainMock.invoke('chat:resolve-tool-call', {
            toolCallId: (payload as { toolCallId: string }).toolCallId,
            decision: 'approve',
          })
        })
      }
    })

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => currentBook } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus,
      broadcast: broadcast as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    const appended = await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: '这个口味记一下',
    })

    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]).toMatchObject({
      sessionId,
      toolCallId: 'c-taste',
      agent: 'orchestrator',
      summary: expect.stringContaining('少用比喻'),
      args: { text: '少用比喻', category: 'diction', severity: 'soft' },
    })
    expect(captured?.tasteRuleOps?.upsert.some((r) => r.source === 'seeded')).toBe(true)
    expect(captured?.tasteRuleOps?.upsert.find((r) => r.text === '少用比喻')?.source).toBe('user_declared')
    expect((appended as { assistantMsg: { content: string } }).assistantMsg.content).toBe('已记住口味。')
  })
})
