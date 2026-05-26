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
