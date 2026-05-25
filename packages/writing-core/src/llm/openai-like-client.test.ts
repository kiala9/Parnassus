import { describe, expect, it, vi } from "vitest";
import type { ChatOptions } from "./client.js";
import { OpenAILikeClient } from "./openai-like-client.js";

const messages = [
  { role: "system", content: "system prompt" },
  { role: "user", content: "hello" },
] as const;

const options: ChatOptions = {
  provider: "openai-like",
  model: "test-model",
  temperature: 0.3,
};

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), init);
}

function successBody(content = "hello world") {
  return {
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 12, completion_tokens: 34 },
  };
}

function makeClient(fetchMock: ReturnType<typeof vi.fn>): OpenAILikeClient {
  return new OpenAILikeClient({
    baseURL: "https://example.test/v1",
    apiKey: "test-key",
    fetch: fetchMock as unknown as typeof fetch,
  });
}

describe("OpenAILikeClient", () => {
  it("maps a successful chat completions response to LLMResponse", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(successBody()));
    const client = makeClient(fetchMock);

    const response = await client.chat(messages, options);

    expect(response.content).toBe("hello world");
    expect(response.provider).toBe("openai-like");
    expect(response.model).toBe("test-model");
    expect(response.durationMs).toBeGreaterThanOrEqual(0);
    expect(response.usage).toEqual({ prompt: 12, completion: 34 });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.test/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: {
          Authorization: "Bearer test-key",
          "Content-Type": "application/json",
        },
      }),
    );
    const requestBody = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body),
    ) as Record<string, unknown>;
    expect(requestBody).toEqual({
      model: "test-model",
      messages: [
        { role: "system", content: "system prompt" },
        { role: "user", content: "hello" },
      ],
      temperature: 0.3,
      stream: false,
    });
  });

  it("returns empty content without throwing when the provider returns empty content", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(successBody("")));
    const client = makeClient(fetchMock);

    const response = await client.chat(messages, options);

    expect(response.content).toBe("");
  });

  it("throws a structured auth error on 401", async () => {
    const fetchMock = vi.fn(
      async () => new Response("unauthorized", { status: 401 }),
    );
    const client = makeClient(fetchMock);

    await expect(client.chat(messages, options)).rejects.toThrow(
      /auth failed \(401\)/,
    );
  });

  it("throws a structured rate limit error with Retry-After seconds", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "5" },
        }),
    );
    const client = makeClient(fetchMock);

    await expect(client.chat(messages, options)).rejects.toThrow(
      /retry after 5s/,
    );
  });

  it("throws a structured rate limit error with unknown retry time when Retry-After is absent", async () => {
    const fetchMock = vi.fn(
      async () => new Response("rate limited", { status: 429 }),
    );
    const client = makeClient(fetchMock);

    await expect(client.chat(messages, options)).rejects.toThrow(
      /retry after unknown/,
    );
  });

  it("throws a structured upstream error on 500", async () => {
    const fetchMock = vi.fn(
      async () => new Response("upstream failed", { status: 500 }),
    );
    const client = makeClient(fetchMock);

    await expect(client.chat(messages, options)).rejects.toThrow(
      /upstream 500/,
    );
  });

  it("throws a structured error when the response body is not JSON", async () => {
    const fetchMock = vi.fn(
      async () => new Response("{ not json", { status: 200 }),
    );
    const client = makeClient(fetchMock);

    await expect(client.chat(messages, options)).rejects.toThrow(
      /response not JSON/,
    );
  });

  it("throws a structured network error when fetch rejects", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    const client = makeClient(fetchMock);

    await expect(client.chat(messages, options)).rejects.toThrow(
      /OpenAILikeClient: network — ECONNRESET/,
    );
  });

  it("omits usage when the provider does not report token usage", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: "no usage" } }] }),
    );
    const client = makeClient(fetchMock);

    const response = await client.chat(messages, options);

    expect(response.usage).toBeUndefined();
  });

  it("normalizes baseURL with or without a trailing slash to the same request URL", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(successBody()));
    const withoutSlash = new OpenAILikeClient({
      baseURL: "https://example.test/v1",
      apiKey: "test-key",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const withSlash = new OpenAILikeClient({
      baseURL: "https://example.test/v1/",
      apiKey: "test-key",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await withoutSlash.chat(messages, options);
    await withSlash.chat(messages, options);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://example.test/v1/chat/completions",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "https://example.test/v1/chat/completions",
    );
  });

  it("passes maxTokens through as max_tokens and omits it when not provided", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(successBody()));
    const client = makeClient(fetchMock);

    await client.chat(messages, { ...options, maxTokens: 512 });
    await client.chat(messages, options);

    const withMaxTokens = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body),
    ) as Record<string, unknown>;
    const withoutMaxTokens = JSON.parse(
      String((fetchMock.mock.calls[1]?.[1] as RequestInit).body),
    ) as Record<string, unknown>;

    expect(withMaxTokens.max_tokens).toBe(512);
    expect(withoutMaxTokens).not.toHaveProperty("max_tokens");
  });
});

describe("OpenAILikeClient — AbortSignal (P3-2-1.5)", () => {
  it("rejects with AbortError when signal is already aborted at call start", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.signal?.aborted) {
        const err = new Error("Aborted");
        (err as Error & { name: string }).name = "AbortError";
        throw err;
      }
      return new Response("{}", { status: 200 });
    });
    const client = makeClient(fetchMock);

    await expect(
      client.chat(messages, { ...options, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects with AbortError when signal aborts mid-fetch", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      return await new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          (err as Error & { name: string }).name = "AbortError";
          reject(err);
        });
      });
    });
    const client = makeClient(fetchMock);

    const callPromise = client.chat(messages, {
      ...options,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 5);

    await expect(callPromise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("passes signal through to fetch options", async () => {
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      observedSignal = init.signal ?? undefined;
      return jsonResponse(successBody("ok"));
    });
    const client = makeClient(fetchMock);

    await client.chat(messages, { ...options, signal: controller.signal });

    expect(observedSignal).toBe(controller.signal);
  });
});
