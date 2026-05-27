/**
 * Resolve a model slug to an icon URL via keyword matching.
 * Local bundled PNGs for common models, CDN fallback for others.
 */

// Bundled icons — imported as asset URLs by Vite
import claudeIcon from '../assets/model-icons/claude.png'
import openaiIcon from '../assets/model-icons/openai.png'
import geminiIcon from '../assets/model-icons/gemini-color.png'
import deepseekIcon from '../assets/model-icons/deepseek-color.png'
import qwenIcon from '../assets/model-icons/qwen-color.png'
import mistralIcon from '../assets/model-icons/mistral-color.png'
import metaIcon from '../assets/model-icons/meta-color.png'
import grokIcon from '../assets/model-icons/grok.png'

interface IconEntry {
  keywords: string[]
  local: string
  cdnFile: string
}

const ICON_MAP: IconEntry[] = [
  { keywords: ['claude'], local: claudeIcon, cdnFile: 'claude.png' },
  { keywords: ['gpt', 'openai', 'o1-', 'o3-', 'o4-'], local: openaiIcon, cdnFile: 'openai.png' },
  { keywords: ['gemini'], local: geminiIcon, cdnFile: 'gemini-color.png' },
  { keywords: ['deepseek'], local: deepseekIcon, cdnFile: 'deepseek-color.png' },
  { keywords: ['qwen'], local: qwenIcon, cdnFile: 'qwen-color.png' },
  { keywords: ['mistral'], local: mistralIcon, cdnFile: 'mistral-color.png' },
  { keywords: ['llama', 'meta'], local: metaIcon, cdnFile: 'meta-color.png' },
  { keywords: ['grok'], local: grokIcon, cdnFile: 'grok.png' },
]

const CDN_BASE = 'https://cdn.jsdelivr.net/npm/@lobehub/icons-static-png/dark'

function extractSlug(respondedModel: string): string {
  const sep = respondedModel.indexOf('::')
  return sep >= 0 ? respondedModel.slice(sep + 2) : respondedModel
}

/**
 * Resolve a respondedModel key ("providerId::modelSlug") to a local icon URL.
 * Returns undefined for no match — caller shows default "M" avatar.
 */
export function resolveModelIcon(respondedModel: string | undefined): string | undefined {
  if (!respondedModel) return undefined
  const slug = extractSlug(respondedModel).toLowerCase()
  for (const entry of ICON_MAP) {
    if (entry.keywords.some((kw) => slug.includes(kw))) {
      return entry.local
    }
  }
  return undefined
}

/**
 * CDN fallback URL for a model slug keyword match.
 * Use as <img> src when local icon is not bundled but slug matches a known model.
 */
export function cdnModelIconUrl(respondedModel: string | undefined): string | undefined {
  if (!respondedModel) return undefined
  const slug = extractSlug(respondedModel).toLowerCase()
  for (const entry of ICON_MAP) {
    if (entry.keywords.some((kw) => slug.includes(kw))) {
      return `${CDN_BASE}/${entry.cdnFile}`
    }
  }
  return undefined
}
