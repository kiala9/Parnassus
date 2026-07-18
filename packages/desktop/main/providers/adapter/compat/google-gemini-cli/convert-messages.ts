// Ported from @mariozechner/pi-ai@0.70.6 dist/providers/google-shared.js (MIT per package metadata; tarball shasum 600d04c6bbbe296c6374d46a7c22cd9baacbf4a4; no LICENSE file packaged)

/**
 * Text-focused Gemini message conversion for Cloud Code Assist transport.
 */
import type { Api, Context, Model, StopReason, Tool } from '@earendil-works/pi-ai'
import { sanitizeSurrogates } from './sanitize.js'

export interface GeminiPart {
  text?: string
  thought?: boolean
  thoughtSignature?: string
}

export interface GeminiContent {
  role: 'user' | 'model'
  parts: GeminiPart[]
}

export function isThinkingPart(part: GeminiPart): boolean {
  return part.thought === true
}

export function retainThoughtSignature(
  existing: string | undefined,
  incoming: string | undefined,
): string | undefined {
  if (typeof incoming === 'string' && incoming.length > 0) return incoming
  return existing
}

const base64SignaturePattern = /^[A-Za-z0-9+/]+={0,2}$/

function isValidThoughtSignature(signature: string | undefined): boolean {
  if (!signature) return false
  if (signature.length % 4 !== 0) return false
  return base64SignaturePattern.test(signature)
}

function resolveThoughtSignature(
  isSameProviderAndModel: boolean,
  signature: string | undefined,
): string | undefined {
  return isSameProviderAndModel && isValidThoughtSignature(signature) ? signature : undefined
}

export function convertMessages(model: Model<Api>, context: Context): GeminiContent[] {
  const contents: GeminiContent[] = []

  for (const msg of context.messages) {
    if (msg.role === 'user') {
      if (typeof msg.content === 'string') {
        contents.push({
          role: 'user',
          parts: [{ text: sanitizeSurrogates(msg.content) }],
        })
        continue
      }

      const parts = msg.content
        .filter((item) => item.type === 'text')
        .map((item) => ({ text: sanitizeSurrogates(item.text) }))
      if (parts.length === 0) continue
      contents.push({ role: 'user', parts })
      continue
    }

    if (msg.role === 'assistant') {
      const parts: GeminiPart[] = []
      const isSameProviderAndModel = msg.provider === model.provider && msg.model === model.id

      for (const block of msg.content) {
        if (block.type === 'text') {
          if (!block.text || block.text.trim() === '') continue
          const thoughtSignature = resolveThoughtSignature(isSameProviderAndModel, block.textSignature)
          parts.push({
            text: sanitizeSurrogates(block.text),
            ...(thoughtSignature ? { thoughtSignature } : {}),
          })
        } else if (block.type === 'thinking') {
          if (!block.thinking || block.thinking.trim() === '') continue
          if (isSameProviderAndModel) {
            const thoughtSignature = resolveThoughtSignature(
              isSameProviderAndModel,
              block.thinkingSignature,
            )
            parts.push({
              thought: true,
              text: sanitizeSurrogates(block.thinking),
              ...(thoughtSignature ? { thoughtSignature } : {}),
            })
          } else {
            parts.push({ text: sanitizeSurrogates(block.thinking) })
          }
        }
      }

      if (parts.length === 0) continue
      contents.push({ role: 'model', parts })
    }
  }

  return contents
}

export function convertTools(_tools: Tool[], _useParameters = false): undefined {
  return undefined
}

export type ToolChoiceMode = 'AUTO' | 'NONE' | 'ANY'

export function mapToolChoice(choice: 'auto' | 'none' | 'any' | string | undefined): ToolChoiceMode {
  switch (choice) {
    case 'auto':
      return 'AUTO'
    case 'none':
      return 'NONE'
    case 'any':
      return 'ANY'
    default:
      return 'AUTO'
  }
}

export function mapStopReasonString(reason: string): StopReason {
  switch (reason) {
    case 'STOP':
      return 'stop'
    case 'MAX_TOKENS':
      return 'length'
    default:
      return 'error'
  }
}
