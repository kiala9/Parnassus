/**
 * Provider capability gate for the architect V2 tool path.
 *
 * The V2 foundation is delivered through four `submit_*` tool calls, so a
 * provider that cannot do function calling cannot build a book at all. We fail
 * fast on the api family instead of burning full-prompt rounds discovering it.
 *
 * The whitelist below is derived from two real sources — **not** from prose:
 *   1. pi-ai 0.74.2 `KnownApi` (dist/types.d.ts): every value whose provider
 *      implementation pushes `toolcall_start` / `toolcall_delta`.
 *   2. `ModelHandle['api']` (writing-core/src/llm/model-handle.ts): the only
 *      five values our own route resolution can actually produce, including
 *      `google-gemini-cli`, which is not a pi-ai builtin at all but our compat
 *      transport (desktop/main/providers/adapter/compat/google-gemini-cli) —
 *      it does emit toolcall_start/delta, so it belongs here.
 *
 * Values that appear in neither list (a future transport, a hand-edited config)
 * default to unsupported: refusing to start beats a half-generated draft.
 */
const TOOL_CAPABLE_APIS: ReadonlySet<string> = new Set([
  // reachable from ModelHandle['api']
  "anthropic-messages",
  "openai-completions",
  "openai-responses",
  "openai-codex-responses",
  "google-gemini-cli",
  // pi-ai KnownApi values that emit toolcall_delta but are not reachable today;
  // listed so a future transport widening does not silently fail closed.
  "azure-openai-responses",
  "google-generative-ai",
  "google-vertex",
  "mistral-conversations",
  "bedrock-converse-stream",
]);

/** 按 pi-ai 的 api 家族判定是否支持 function calling。 */
export function apiSupportsTools(api: string): boolean {
  return TOOL_CAPABLE_APIS.has(api);
}

function buildMessage(api: string, candidates: readonly string[]): string {
  const head =
    `当前模型的接口类型 (${api}) 不支持工具调用 (function calling)，`
    + `而 Foundation V2 的四段设定必须通过工具提交。`;
  if (candidates.length === 0) {
    return `${head}请在设置里换一个支持 function calling 的模型。`;
  }
  return `${head}请换用以下已启用且支持的模型之一：${candidates.join("、")}。`;
}

/**
 * Thrown when the resolved route cannot do tool calls — either statically
 * (api family not whitelisted) or observed at runtime (the model kept
 * answering with plain text and never called a tool).
 *
 * `candidates` is intentionally allowed to be empty: writing-agents cannot see
 * which models the user has enabled (that lives in the desktop provider store),
 * so the desktop IPC layer catches this error and rebuilds the message with a
 * real candidate list before it reaches the renderer.
 */
export class ArchitectToolsUnsupportedError extends Error {
  override readonly name = "ArchitectToolsUnsupportedError";
  readonly api: string;
  readonly candidates: readonly string[];

  constructor(api: string, candidates: readonly string[] = []) {
    super(buildMessage(api, candidates));
    this.api = api;
    this.candidates = candidates;
  }
}
