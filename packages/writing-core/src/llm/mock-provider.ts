/**
 * MockProvider — deterministic LLMClient for tests.
 *
 * Two ways to set up responses:
 *   1. `whenAgent(agentName, responder)` — match by system prompt's first
 *      ~80 chars containing the agent name (the writing-prompts each have
 *      `你是 <agent>` or similar leading sentence we can pattern-match).
 *      Simpler than parsing the system prompt.
 *   2. `when(matcher, responder)` — full custom match function. Most
 *      flexible.
 *
 * Falls through unmatched calls with a clear error — never silently
 * returns dummy text (NoSilentFallback at the test boundary too).
 */

import type {
  ChatMessage,
  ChatOptions,
  LLMClient,
  LLMResponse,
  LLMUsage,
} from "./client.js";

export interface MockRequest {
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly options: ChatOptions;
}

export type MockResponder =
  | string
  | LLMResponse
  | ((req: MockRequest) => string | LLMResponse | Promise<string | LLMResponse>);

export type MockMatcher = (req: MockRequest) => boolean;

interface MockHandler {
  readonly matcher: MockMatcher;
  readonly responder: MockResponder;
  readonly label: string;
}

const DEFAULT_USAGE: LLMUsage = { prompt: 100, completion: 200 };

export class MockProvider implements LLMClient {
  private readonly handlers: MockHandler[] = [];

  /** Register a handler matched against a custom predicate. */
  when(matcher: MockMatcher, responder: MockResponder, label = "custom"): this {
    this.handlers.push({ matcher, responder, label });
    return this;
  }

  /**
   * Sugar: match when the system prompt contains the agent label.
   * Useful for routing different agents' mock responses without writing
   * full matchers.
   */
  whenAgent(agentLabel: string, responder: MockResponder): this {
    this.handlers.push({
      matcher: (req) => {
        const sys = req.messages.find((m) => m.role === "system");
        return Boolean(sys && sys.content.includes(agentLabel));
      },
      responder,
      label: `whenAgent:${agentLabel}`,
    });
    return this;
  }

  /** Match by model name. Useful for testing routing behaviour. */
  whenModel(modelName: string, responder: MockResponder): this {
    this.handlers.push({
      matcher: (req) => req.options.model === modelName,
      responder,
      label: `whenModel:${modelName}`,
    });
    return this;
  }

  async chat(
    messages: ReadonlyArray<ChatMessage>,
    options: ChatOptions,
  ): Promise<LLMResponse> {
    // P3-2-1.5: signal pre-check. If already aborted, reject immediately.
    if (options.signal?.aborted) {
      throw abortError();
    }

    const req: MockRequest = { messages, options };
    for (const handler of this.handlers) {
      if (!handler.matcher(req)) continue;
      const start = Date.now();
      // P3-2-1.5: race responder Promise against signal abort.
      const responderPromise = Promise.resolve(
        typeof handler.responder === "function"
          ? handler.responder(req)
          : handler.responder,
      );
      const raw = options.signal
        ? await raceWithAbort(responderPromise, options.signal)
        : await responderPromise;
      const elapsed = Date.now() - start;
      if (typeof raw === "string") {
        return {
          content: raw,
          provider: options.provider,
          model: options.model,
          durationMs: elapsed,
          usage: DEFAULT_USAGE,
        };
      }
      // raw is already an LLMResponse — pass through, but stamp provider/model
      // from options so the mock can't accidentally lie about routing
      return {
        ...raw,
        provider: raw.provider || options.provider,
        model: raw.model || options.model,
      };
    }
    throw new Error(
      `MockProvider: no matching handler for chat (agent prompt starts with: ${
        messages
          .find((m) => m.role === "system")
          ?.content?.slice(0, 80) ?? "<no system message>"
      })`,
    );
  }

  /** Number of handlers registered. Useful for tests. */
  handlerCount(): number {
    return this.handlers.length;
  }
}

function abortError(): Error {
  const err = new Error("Aborted");
  (err as Error & { name: string }).name = "AbortError";
  return err;
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(abortError());
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise
      .then((value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      })
      .catch((error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      });
  });
}
