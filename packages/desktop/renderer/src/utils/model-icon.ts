/**
 * Resolve a model slug to an icon URL via keyword matching.
 * Local bundled SVGs for common models, CDN fallback for others.
 */

// Bundled icons — imported as asset URLs by Vite
import claudeIcon from '../assets/model-icons/claude.svg'
import openaiIcon from '../assets/model-icons/openai.svg'
import geminiIcon from '../assets/model-icons/gemini-color.svg'
import deepseekIcon from '../assets/model-icons/deepseek-color.svg'
import qwenIcon from '../assets/model-icons/qwen-color.svg'
import mistralIcon from '../assets/model-icons/mistral-color.svg'
import metaIcon from '../assets/model-icons/meta-color.svg'
import grokIcon from '../assets/model-icons/grok.svg'
import moonshotIcon from '../assets/model-icons/moonshot.svg'
import zhipuIcon from '../assets/model-icons/zhipu-color.svg'
import minimaxIcon from '../assets/model-icons/minimax-color.svg'
import hunyuanIcon from '../assets/model-icons/hunyuan-color.svg'
import mimoIcon from '../assets/model-icons/xiaomimimo.svg'

interface IconEntry {
  keywords: string[]
  local: string
  cdnFile: string
  /** Monochrome (fill="currentColor") marks render black via <img>; need theme-aware invert. */
  mono?: boolean
}

const ICON_MAP: IconEntry[] = [
  { keywords: ['claude'], local: claudeIcon, cdnFile: 'claude.svg', mono: true },
  { keywords: ['gpt', 'openai', 'o1-', 'o3-', 'o4-'], local: openaiIcon, cdnFile: 'openai.svg', mono: true },
  { keywords: ['gemini'], local: geminiIcon, cdnFile: 'gemini-color.svg' },
  { keywords: ['deepseek'], local: deepseekIcon, cdnFile: 'deepseek-color.svg' },
  { keywords: ['qwen'], local: qwenIcon, cdnFile: 'qwen-color.svg' },
  { keywords: ['mistral'], local: mistralIcon, cdnFile: 'mistral-color.svg' },
  { keywords: ['llama', 'meta'], local: metaIcon, cdnFile: 'meta-color.svg' },
  { keywords: ['grok'], local: grokIcon, cdnFile: 'grok.svg', mono: true },
  { keywords: ['kimi', 'moonshot'], local: moonshotIcon, cdnFile: 'moonshot.svg', mono: true },
  { keywords: ['glm', 'chatglm', 'zhipu'], local: zhipuIcon, cdnFile: 'zhipu-color.svg' },
  { keywords: ['minimax'], local: minimaxIcon, cdnFile: 'minimax-color.svg' },
  { keywords: ['hunyuan', 'hy3'], local: hunyuanIcon, cdnFile: 'hunyuan-color.svg' },
  { keywords: ['mimo'], local: mimoIcon, cdnFile: 'xiaomimimo.svg', mono: true },
]

const CDN_BASE = 'https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@1.90.0/icons'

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

/**
 * Whether the resolved icon is a monochrome (fill="currentColor") mark. Such
 * SVGs render black when loaded via <img> (currentColor resolves to black in an
 * external document), so callers apply a theme-aware invert on the dark theme to
 * keep them visible. Color icons (hardcoded fills) return false.
 */
export function isMonochromeModelIcon(respondedModel: string | undefined): boolean {
  if (!respondedModel) return false
  const slug = extractSlug(respondedModel).toLowerCase()
  for (const entry of ICON_MAP) {
    if (entry.keywords.some((kw) => slug.includes(kw))) {
      return entry.mono === true
    }
  }
  return false
}
