/**
 * LLMClient — the narrow runtime interface every provider must implement.
 *
 * Kept intentionally minimal. The plan calls for provider-agnostic core,
 * so we don't bake in OpenAI/Anthropic-specific fields here. Provider
 * adapters convert their native shapes to LLMResponse.
 *
 * Token usage is optional in the response because some providers
 * (notably local models) don't report it reliably. Callers should treat
 * a missing usage as "unknown" rather than zero.
 */

export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  readonly role: ChatRole;
  readonly content: string;
}

export interface ChatOptions {
  readonly provider: string;
  readonly model: string;
  readonly temperature: number;
  readonly maxTokens?: number;
  /**
   * P3-2-1.5: optional abort signal forwarded to underlying fetch. When
   * aborted mid-call, the call rejects with a DOMException whose
   * `name === 'AbortError'`. Caller is responsible for translating that
   * into domain-level error types (Pipeline.invokeAgent maps to
   * PipelineAbortError).
   */
  readonly signal?: AbortSignal;
}

export interface LLMUsage {
  readonly prompt: number;
  readonly completion: number;
}

export interface LLMResponse {
  readonly content: string;
  readonly provider: string;
  readonly model: string;
  readonly durationMs: number;
  readonly usage?: LLMUsage;
}

export interface LLMClient {
  chat(
    messages: ReadonlyArray<ChatMessage>,
    options: ChatOptions,
  ): Promise<LLMResponse>;
}
