// Renderer-side mirror of packages/writing-core/src/routing/model-classes.ts.
// The renderer cannot import @muses/writing-core (Vite bundling), so the
// model-class map is mirrored here. KEEP IN SYNC with that file.
// Unmapped models return undefined BY DESIGN (the class lock is a sanity
// check, not a whitelist) — callers MUST render undefined gracefully
// (e.g. "—"), never fabricate a class.
import type { ModelClass } from '@muses/writing-contracts'

const MODEL_CLASS_MAP: ReadonlyMap<string, ModelClass> = new Map([
  ['claude-opus-4', 'opus'], ['claude-opus-4-5', 'opus'], ['claude-opus-4-7', 'opus'], ['claude-opus-4-1', 'opus'],
  ['claude-sonnet-4', 'sonnet'], ['claude-sonnet-4-5', 'sonnet'], ['claude-sonnet-3-7', 'sonnet'], ['claude-sonnet-3-5', 'sonnet'],
  ['claude-haiku-4', 'mini'], ['claude-haiku-3-5', 'mini'], ['claude-haiku-3', 'mini'],
  ['gpt-5', 'opus'], ['o3', 'opus'], ['o1', 'opus'],
  ['gpt-4o', 'sonnet'], ['gpt-4-turbo', 'sonnet'], ['gpt-4.1', 'sonnet'],
  ['gpt-4o-mini', 'mini'], ['gpt-4.1-mini', 'mini'], ['o3-mini', 'mini'], ['o4-mini', 'mini'], ['gpt-5-mini', 'mini'],
  ['gemini-2.5-pro', 'opus'], ['gemini-1.5-pro', 'sonnet'], ['gemini-2.5-flash', 'mini'], ['gemini-1.5-flash', 'mini'],
  ['deepseek-v3', 'sonnet'], ['deepseek-v3-flash', 'mini'], ['deepseek-chat', 'sonnet'], ['deepseek-reasoner', 'opus'], ['deepseek-flash', 'mini'], ['deepseek-thinking', 'opus'], ['deepseek-v4-flash', 'mini'], ['deepseek-v4-pro', 'opus'],
  ['qwen-max', 'sonnet'], ['qwen-plus', 'sonnet'], ['qwen-turbo', 'mini'], ['qwen3-max', 'sonnet'], ['qwen3-coder', 'sonnet'],
  ['qwen3:14b', 'mini'], ['llama3.2:8b', 'mini'], ['14b', 'mini'], ['8b', 'mini'],
  ['mock-opus', 'opus'], ['mock-sonnet', 'sonnet'], ['mock-mini', 'mini'],
])

export function modelClassOf(model: string): ModelClass | undefined {
  if (!model) return undefined
  const slash = model.indexOf('/')
  if (slash > 0) return MODEL_CLASS_MAP.get(model.slice(slash + 1))
  const colon = model.indexOf(':')
  if (colon > 0) return MODEL_CLASS_MAP.get(model.slice(colon + 1))
  return MODEL_CLASS_MAP.get(model)
}
