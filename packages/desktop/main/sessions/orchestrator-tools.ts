import type { Tool, ToolCall } from '@earendil-works/pi-ai'

/**
 * Transports known to support tool-use. A model whose api is not listed gets
 * NO tools attached -> the orchestrator degrades to plain chat (agreed default).
 * VERIFY/EXTEND against packages/writing-core api-registry during implementation.
 */
// The four transports ModelHandle.api actually returns today (verified against
// packages/writing-core model-handle.ts). All support tool-use. A model whose
// api isn't here gets NO tools -> plain chat (agreed silent-degrade). NOTE:
// pi-ai's Google transport is 'google-generative-ai' and is NOT yet returned
// by ModelHandle.api, so it's intentionally omitted until that path lands.
export const TOOL_CAPABLE_APIS: ReadonlySet<string> = new Set([
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
  'openai-codex-responses',
])

export function modelSupportsTools(api: string): boolean {
  return TOOL_CAPABLE_APIS.has(api)
}

export const ORCHESTRATOR_TOOLS: Tool[] = [
  {
    name: 'plan',
    description:
      'Generate the detailed chapter outline (细纲) for one or more chapters from the current brainstorm. Call this when the user and you have converged on what should happen in specific chapters. Produces outlines that the writing pipeline will consume.',
    parameters: {
      type: 'object',
      properties: {
        chapterRange: { type: 'string', description: 'e.g. "51" or "51-55"' },
        brief: { type: 'string', description: 'the agreed gist to encode into the outline' },
      },
      required: ['chapterRange', 'brief'],
    } as unknown as Tool['parameters'],
  },
  {
    name: 'audit',
    description:
      'Run the auditor on a passage or a chapter to get a structured critique. Call this when the user asks you to review/critique text.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'object', description: '{ kind: "text", text } or { kind: "chapter", chapter }' },
      },
      required: ['target'],
    } as unknown as Tool['parameters'],
  },
]

export interface ToolCallSummary {
  readonly agent: 'planner' | 'auditor'
  readonly summary: string
}

export function summarizeToolCall(call: ToolCall): ToolCallSummary {
  if (call.name === 'plan') {
    const range = String((call.arguments as { chapterRange?: unknown }).chapterRange ?? '?')
    return { agent: 'planner', summary: `出第 ${range} 章细纲` }
  }
  // audit
  const target = (call.arguments as { target?: { kind?: string; chapter?: number } }).target
  const what = target?.kind === 'chapter' ? `第 ${target.chapter} 章` : '选中文本'
  return { agent: 'auditor', summary: `审 ${what}` }
}
