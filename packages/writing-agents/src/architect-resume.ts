import type { EditableField } from './section-boundary-detector.js'

type SectionStatus = 'empty' | 'partial' | 'complete'

interface SectionSnapshot {
  status: SectionStatus
  content: string
}

const FIELD_TO_MARKER: Record<EditableField, string> = {
  storyFrame: 'SECTION: story_frame',
  volumeMap: 'SECTION: volume_map',
  roles: 'SECTION: roles',
  bookRules: 'SECTION: book_rules',
  pendingHooks: 'SECTION: pending_hooks',
}

const SECTION_ORDER: readonly EditableField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
]

export function trimToCleanBoundary(raw: string): string {
  if (!raw) return ''

  const lastParaBreak = raw.lastIndexOf('\n\n')
  if (lastParaBreak > raw.length * 0.5) return raw.slice(0, lastParaBreak)

  const candidates = [
    raw.lastIndexOf('。'),
    raw.lastIndexOf('. '),
    raw.lastIndexOf('！'),
    raw.lastIndexOf('？'),
  ]
  const lastSentence = Math.max(...candidates)
  if (lastSentence > raw.length * 0.3) return raw.slice(0, lastSentence + 1)

  return raw
}

export function buildResumePrefill(
  sections: Record<EditableField, SectionSnapshot>,
): string {
  const parts: string[] = []

  for (const field of SECTION_ORDER) {
    const sec = sections[field]
    if (sec.status === 'empty') continue

    parts.push(`=== ${FIELD_TO_MARKER[field]} ===`)
    if (sec.status === 'complete') {
      parts.push(sec.content)
    } else {
      parts.push(trimToCleanBoundary(sec.content))
    }
    parts.push('')
  }

  return parts.join('\n').trim()
}
