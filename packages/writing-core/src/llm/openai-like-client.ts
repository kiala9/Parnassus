import { performance } from "node:perf_hooks";
import type {
  ChatMessage,
  ChatOptions,
  LLMClient,
  LLMResponse,
  LLMUsage,
} from "./client.js";

export interface OpenAILikeClientOptions {
  readonly baseURL: string;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
}

interface OpenAIChatCompletionsResponse {
  readonly choices?: ReadonlyArray<{
    readonly message?: {
      readonly content?: unknown;
    };
  }>;
  readonly usage?: {
    readonly prompt_tokens?: unknown;
    readonly completion_tokens?: unknown;
  };
}

export class OpenAILikeClient implements LLMClient {
  private readonly baseURL: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAILikeClientOptions) {
    this.baseURL = options.baseURL.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async chat(
    messages: ReadonlyArray<ChatMessage>,
    options: ChatOptions,
  ): Promise<LLMResponse> {
    const start = performance.now();
    const response = await this.postChatCompletions(messages, options);
    this.throwForHTTPError(response);

    const body = await response.text();
    const parsed = parseJSONBody(body);
    const usage = parseUsage(parsed);
    const baseResponse: LLMResponse = {
      content: parseContent(parsed),
      provider: options.provider,
      model: options.model,
      durationMs: performance.now() - start,
    };

    return usage ? { ...baseResponse, usage } : baseResponse;
  }

  private async postChatCompletions(
    messages: ReadonlyArray<ChatMessage>,
    options: ChatOptions,
  ): Promise<Response> {
    const body = {
      model: options.model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: options.temperature,
      ...(options.maxTokens !== undefined
        ? { max_tokens: options.maxTokens }
        : {}),
      stream: false,
    };

    try {
      return await this.fetchImpl(`${this.baseURL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      // P3-2-1.5: AbortError must propagate verbatim so callers can detect
      // it via `name === 'AbortError'`. Wrapping it as a generic network
      // error would lose the abort signal at the call site.
      if (isAbortError(error)) throw error;
      throw new Error(`OpenAILikeClient: network — ${errorMessage(error)}`);
    }
  }

  private throwForHTTPError(response: Response): void {
    if (response.ok) return;

    if (response.status === 401 || response.status === 403) {
      throw new Error(`OpenAILikeClient: auth failed (${response.status})`);
    }

    if (response.status === 429) {
      const retryAfter = parseRetryAfter(response.headers.get("Retry-After"));
      throw new Error(
        `OpenAILikeClient: rate limited; retry after ${retryAfter}`,
      );
    }

    if (response.status >= 500) {
      throw new Error(
        `OpenAILikeClient: upstream ${response.status} ${response.statusText}`,
      );
    }

    throw new Error(
      `OpenAILikeClient: upstream ${response.status} ${response.statusText}`,
    );
  }
}

function parseJSONBody(body: string): OpenAIChatCompletionsResponse {
  try {
    return JSON.parse(body) as OpenAIChatCompletionsResponse;
  } catch {
    throw new Error(
      `OpenAILikeClient: response not JSON: ${body.slice(0, 200)}`,
    );
  }
}

function parseContent(response: OpenAIChatCompletionsResponse): string {
  const content = response.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

function parseUsage(
  response: OpenAIChatCompletionsResponse,
): LLMUsage | undefined {
  const prompt = response.usage?.prompt_tokens;
  const completion = response.usage?.completion_tokens;

  if (typeof prompt !== "number" || typeof completion !== "number") {
    return undefined;
  }

  return { prompt, completion };
}

function parseRetryAfter(header: string | null): string {
  const trimmed = header?.trim();
  if (!trimmed) return "unknown";
  return /^\d+$/.test(trimmed) ? `${Number.parseInt(trimmed, 10)}s` : "unknown";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object"
    && error !== null
    && (error as { name?: unknown }).name === "AbortError"
  );
}
