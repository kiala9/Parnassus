import { beforeEach, describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RouterConfig } from '@muses/writing-contracts'
import { EventBus } from '../events/event-bus.js'
import { Router } from '../routing/router.js'
import { InMemorySnapshotStore } from '../snapshot/snapshot-store.js'
import { MockAgentRuntime } from '../llm/pi-mock.js'
import { AgentRegistry } from './agent-registry.js'
import { Pipeline } from './pipeline.js'
import { CodexStore } from '../codex/fs-codex-store.js'
import { codexEntryFilename } from '../codex/codex-id.js'
import { emptyCodexStore } from '../../test-support/empty-codex-store.js'

let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});

const ROUTER_CONFIG: RouterConfig = {
  defaults: { provider: 'mock', model: 'mock-model', temperature: 0.7 },
  routes: [],
}

function buildPipeline(): Pipeline {
  const registry = new AgentRegistry()
  registry.register({ name: 'planner', invoke: async () => ({ body: 'OUTLINE' }) })
  return new Pipeline({
    bus: new EventBus(),
    router: new Router(ROUTER_CONFIG),
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: new MockAgentRuntime().setDefault((req) => ({
      content: 'ok',
      sessionId: req.sessionId ?? 'session-mock',
      tokens: { prompt: 1, completion: 1 },
    })),
    bookId: 'book-1',
    codexStore: _emptyCodex.store,
  })
}

describe('Pipeline.dispatchStandalone', () => {
  it('runs an agent and returns its output', async () => {
    const pipe = buildPipeline()
    const result = await pipe.dispatchStandalone({
      agent: 'planner',
      stage: 'planning',
      input: { chapterNumber: 3 },
    })
    expect(result).toEqual({ body: 'OUTLINE' })
  })

  it('does NOT mutate the pipeline phase (no state machine touch)', async () => {
    const pipe = buildPipeline()
    const before = pipe.phase()
    await pipe.dispatchStandalone({
      agent: 'planner',
      stage: 'planning',
      input: { chapterNumber: 3 },
    })
    expect(pipe.phase()).toBe(before)
  })

  it('fail-closed when Codex forensic blockers remain (generation path)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pipe-dispatch-forensic-'))
    roots.push(root)
    const codexDir = join(root, '.swarm', 'codex')
    mkdirSync(codexDir, { recursive: true })
    writeFileSync(join(codexDir, codexEntryFilename('codex:glossary:x')), '{broken', 'utf8')
    const store = CodexStore.load(root)
    expect(store.isReadyForGeneration()).toBe(false)

    const registry = new AgentRegistry()
    registry.register({ name: 'planner', invoke: async () => ({ body: 'OUTLINE' }) })
    const pipe = new Pipeline({
      bus: new EventBus(),
      router: new Router(ROUTER_CONFIG),
      snapshotStore: new InMemorySnapshotStore(),
      registry,
      runtime: new MockAgentRuntime().setDefault((req) => ({
        content: 'ok',
        sessionId: req.sessionId ?? 'session-mock',
        tokens: { prompt: 1, completion: 1 },
      })),
      bookId: 'book-1',
      codexStore: store,
    })
    await expect(
      pipe.dispatchStandalone({
        agent: 'planner',
        stage: 'planning',
        input: { chapterNumber: 1 },
      }),
    ).rejects.toThrow(/generation blocked|forensic|codex/i)
  })
})

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
