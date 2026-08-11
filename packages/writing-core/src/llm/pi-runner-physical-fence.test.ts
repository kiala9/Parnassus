import { createServer, type Server } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LlmCallEvent, MusesEvent } from '@muses/writing-contracts'
import { EventBus } from '../events/event-bus.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'
import type { ProviderConfig, ProviderStoreReadable } from './model-handle.js'
import { executeWithInstrumentation } from './pi-runner.js'

describe('installed pi-ai physical provider fence', () => {
  let server: Server | undefined

  afterEach(async () => {
    if (!server) return
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => error ? reject(error) : resolve())
    })
    server = undefined
  })

  it('loads the installed patch with an exhaustive phase boundary for every pi-ai transport', () => {
    const installedDist = join(process.cwd(), 'node_modules', '@earendil-works', 'pi-ai', 'dist')
    const matrix = [
      ['anthropic-messages', 'providers/anthropic.js', ['MODEL_REQUEST']],
      ['openai-completions', 'providers/openai-completions.js', ['MODEL_REQUEST']],
      ['openai-responses', 'providers/openai-responses.js', ['MODEL_REQUEST']],
      ['openai-codex-responses', 'providers/openai-codex-responses.js', ['CONNECT', 'MODEL_REQUEST']],
    ] as const
    for (const [api, relativeFile, phases] of matrix) {
      const installed = readFileSync(join(installedDist, relativeFile), 'utf8')
      for (const phase of phases) {
        expect(
          installed.includes(`beforePhysicalProviderCall?.(\"${phase}\")`)
            || installed.includes(`beforePhysicalProviderCall(\"${phase}\")`),
          `${api} must fence ${phase}`,
        ).toBe(true)
      }
    }
  })

  it('preserves the exact stale error across SDK retries without starting a request', async () => {
    let networkRequests = 0
    server = createServer((_request, response) => {
      networkRequests += 1
      response.writeHead(500)
      response.end('the physical fence should have prevented this request')
    })
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject)
      server!.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('fake provider endpoint did not bind a TCP port')
    }

    const profile: ProviderConfig = {
      id: 'fake-openai',
      kind: 'custom',
      baseURL: `http://127.0.0.1:${address.port}/v1`,
      apiKeySource: 'manual',
      apiKey: 'sk-fake',
      transport: 'openai-chat',
    }
    const providers: ProviderStoreReadable = {
      get: (id) => id === profile.id ? profile : undefined,
      getActive: () => profile,
      getPreset: () => undefined,
    }
    const events: MusesEvent[] = []
    const bus = new EventBus()
    bus.onAny((event) => { events.push(event) })
    const stale = Object.assign(
      new Error('STALE_CONTEXT: exact installed-provider pin drifted'),
      { code: 'STALE_CONTEXT' as const },
    )
    const fencePhases: string[] = []
    const request: AgentRuntimeRequest = {
      agent: 'writer',
      stage: 'writing',
      bookId: 'book-physical-fence',
      chapter: 1,
      messages: [{ role: 'user', content: 'must not reach the fake endpoint' }],
      route: {
        matched: true,
        provider: profile.id,
        model: 'fake-model',
        temperature: 0,
      },
      beforePhysicalProviderCall: (phase) => {
        fencePhases.push(phase)
        throw stale
      },
    }

    await expect(
      executeWithInstrumentation(providers, bus, undefined, request),
    ).rejects.toBe(stale)

    // The installed OpenAI SDK owns two automatic retries.  Each attempted
    // physical fetch must consume the synchronous fence, while no successful
    // physical start is counted and the local endpoint remains untouched.
    expect(fencePhases).toEqual(['MODEL_REQUEST', 'MODEL_REQUEST', 'MODEL_REQUEST'])
    expect(networkRequests).toBe(0)
    expect(events.find((event): event is LlmCallEvent => event.type === 'llm.call'))
      .toMatchObject({
        status: 'failed',
        providerRequestCount: 0,
        errorMessage: stale.message,
      })
  }, 30_000)
})
