import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import type { Api, Context, Model } from '@earendil-works/pi-ai'
import { streamGoogleGeminiCli } from './google-gemini-cli.js'

function makeModel(overrides: Partial<Model<Api>> = {}): Model<Api> {
  return {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    api: 'google-gemini-cli',
    provider: 'google',
    baseUrl: 'https://cloudcode-pa.googleapis.com',
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_000_000,
    maxTokens: 8192,
    ...overrides,
  }
}

function makeContext(): Context {
  return {
    messages: [{ role: 'user', content: 'Hello', timestamp: Date.now() }],
  }
}

function sseBody(lines: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const payload = lines.join('\n')
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(payload))
      controller.close()
    },
  })
}

async function collectStream(
  model: Model<Api>,
  context: Context,
  options: Parameters<typeof streamGoogleGeminiCli>[2],
): Promise<{ text: string; headers: Record<string, string> | undefined; error?: string }> {
  let capturedHeaders: Record<string, string> | undefined
  const stream = streamGoogleGeminiCli(model, context, {
    ...options,
    onResponse: (response) => {
      capturedHeaders = response.headers
    },
  })

  let text = ''
  let error: string | undefined
  for await (const event of stream) {
    if (event.type === 'text_delta') {
      text += event.delta
    }
    if (event.type === 'error') {
      error = event.error.errorMessage
    }
  }

  const result: { text: string; headers: Record<string, string> | undefined; error?: string } = {
    text,
    headers: capturedHeaders,
  }
  if (error !== undefined) {
    result.error = error
  }
  return result
}

describe('google-gemini-cli transport', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('streams gemini text from mocked SSE fetch', async () => {
    const physicalPhases: string[] = []
    const sseChunk = {
      response: {
        candidates: [
          {
            content: { parts: [{ text: 'Hi there' }] },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: {
          promptTokenCount: 4,
          candidatesTokenCount: 2,
          totalTokenCount: 6,
        },
      },
    }

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => '',
      body: sseBody([`data: ${JSON.stringify(sseChunk)}`]),
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await collectStream(makeModel(), makeContext(), {
      apiKey: JSON.stringify({ token: 'tok', projectId: 'proj' }),
      beforePhysicalProviderCall: (phase) => { physicalPhases.push(phase) },
    })

    expect(fetchMock).toHaveBeenCalled()
    expect(fetchMock.mock.calls[0]?.[1]?.body).toContain('"project":"proj"')
    expect(result.text).toBe('Hi there')
    expect(result.error).toBeUndefined()
    expect(physicalPhases).toEqual(['MODEL_REQUEST'])
  })

  it('streams text when the final SSE data line has no trailing newline', async () => {
    const sseChunk = {
      response: {
        candidates: [{ content: { parts: [{ text: 'chunked' }] }, finishReason: 'STOP' }],
      },
    }
    const encoder = new TextEncoder()
    const line = `data: ${JSON.stringify(sseChunk)}`
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => '',
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(line.slice(0, 10)))
          controller.enqueue(encoder.encode(line.slice(10)))
          controller.close()
        },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await collectStream(makeModel(), makeContext(), {
      apiKey: JSON.stringify({ token: 'tok', projectId: 'proj' }),
    })

    expect(result.text).toBe('chunked')
  })

  it('adds anthropic-beta header for claude models', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => '',
      body: sseBody([
        `data: ${JSON.stringify({
          response: {
            candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
          },
        })}`,
      ]),
    })
    vi.stubGlobal('fetch', fetchMock)

    await collectStream(
      makeModel({ id: 'claude-sonnet-4-6', provider: 'google-antigravity', reasoning: true }),
      makeContext(),
      { apiKey: JSON.stringify({ token: 'tok', projectId: 'proj' }) },
    )

    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse',
    )
    expect(headers['anthropic-beta']).toBe('interleaved-thinking-2025-05-14')
    expect(headers['User-Agent']).toMatch(/^antigravity\/.+ (windows|darwin|linux)\//)
    expect(JSON.parse(headers['Client-Metadata'] ?? '{}')).toMatchObject({
      ideType: 'ANTIGRAVITY',
      pluginType: 'GEMINI',
    })
  })

  it('rejects invalid auth JSON', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const result = await collectStream(makeModel(), makeContext(), {
      apiKey: 'not-json',
    })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.error).toMatch(/Invalid Google Cloud Code Assist credentials/)
  })

  it('propagates abort through the stream', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((_resolve, reject) => {
          controller.signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const resultPromise = collectStream(makeModel(), makeContext(), {
      apiKey: JSON.stringify({ token: 'tok', projectId: 'proj' }),
      signal: controller.signal,
    })

    controller.abort()
    const result = await resultPromise
    expect(result.error).toMatch(/aborted/i)
  })
})
