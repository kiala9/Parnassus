import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { computeAnchor } from '@muses/writing-contracts'
import type {
  MarkerIssue,
  MarkerIssueStates,
} from '../../../../../shared/ipc-contract'
import {
  cleanSectionContent,
  parseBookRulesContent,
  serializeBookRules,
  type BookRuleEntry,
} from './workshop-parsers'
import { IconPlus, IconTrash } from '../../icons'
import { SectionAnnotationEditor } from './SectionAnnotationEditor'
import type { SectionRewriteTarget } from './useSectionRewrite'
import type { FloatingCommentSection } from './CommentOverlayContext'

export interface BookRulesFormEditorProps {
  raw: string
  markerIssues?: readonly MarkerIssue[]
  markerIssueStates?: MarkerIssueStates
  onContentChange: (newRaw: string) => void
  disabled?: boolean
  renderIssueCard: (issue: MarkerIssue) => ReactNode
  commentPresentation?: 'inline' | 'floating'
  floatingSection?: FloatingCommentSection
  /** Optional stream region (charStart/charEnd in section coordinates).
   *  If it falls inside the md body, it's translated to body-local
   *  coordinates for the nested editor. */
  streamRegion?: { from: number; to: number } | null
  /** Semantic rewrite target in section coordinates; localized via findMdBodyOffsets. */
  rewriteTarget?: SectionRewriteTarget
  /** Forwarded to the nested editor when the requested issue lives in
   *  the body. Stale (kv-anchored) requests are silently no-op since
   *  v1 doesn't anchor kv-value markers. */
  scrollRequest?: { issueId: string; nonce: number } | null
}

interface ResolvedBookRulesIssues {
  /** Issues anchored cleanly inside the md body. */
  body: MarkerIssue[]
  /** Zero or multiple matches against the body — surfaced in AuditPanel only. */
  stale: MarkerIssue[]
}

/**
 * Locate where the md-body region starts inside the raw text. Parser
 * runs cleanSectionContent first (strips trailing `--- END OF OUTPUT ---`
 * markers), so we mirror that to keep the offsets in sync with the
 * parser's mdBody output. Returns offsets in CLEANED-string coordinates;
 * callers should re-clean when intersecting with section-level
 * stream-region coordinates (also cleaned by the pipeline upstream).
 *
 * Per the correctness review: the previous version scanned raw directly
 * and returned `to: raw.length`, which let trailer offsets leak into the
 * stream-region translation when END-OF-OUTPUT was still attached.
 */
function findMdBodyOffsets(
  raw: string,
): { cleaned: string; from: number; to: number } | null {
  const cleaned = cleanSectionContent(raw)
  const lines = cleaned.split('\n')
  let cursor = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (trimmed && /^(?:[-*+]\s|#{1,6}\s|>\s|\d+\.\s)/.test(trimmed)) {
      // Advance past leading whitespace so the offset matches the
      // parser's trim()-derived body start when the first line is
      // indented.
      const leading = line.length - line.trimStart().length
      return { cleaned, from: cursor + leading, to: cleaned.length }
    }
    cursor += line.length + 1
  }
  return null
}

/**
 * Translate a section-level rewrite range onto the bookRules Markdown body.
 * Returns null when the range falls outside the body (e.g. KV-only hits).
 */
export function localizeBookRulesRewriteTarget(
  raw: string,
  target: SectionRewriteTarget,
): SectionRewriteTarget | null {
  const { slot } = target
  if (!slot.anchorResolved) return null
  const from = slot.anchor.charStart
  const to = slot.anchor.charEnd
  if (typeof from !== 'number' || typeof to !== 'number') return null
  const bodyOffsets = findMdBodyOffsets(raw)
  if (!bodyOffsets) return null
  if (from < bodyOffsets.from || to > bodyOffsets.to) return null
  const localFrom = from - bodyOffsets.from
  const localTo = to - bodyOffsets.from
  const mdBody = parseBookRulesContent(raw).mdBody
  if (localFrom < 0 || localTo > mdBody.length || localFrom > localTo) return null
  return {
    ...target,
    slot: {
      ...slot,
      originalText: mdBody.slice(localFrom, localTo),
      anchor: {
        ...slot.anchor,
        charStart: localFrom,
        charEnd: localTo,
        line: lineOfOffset(mdBody, localFrom),
      },
    },
  }
}

/**
 * Resolve marker issues against the md body. v1: kv values are typically
 * one-token chips and rarely host evidence, so we only attempt to anchor
 * the body. Future passes can extend the resolver to specific kv values.
 */
function resolveBookRulesMarkers(
  issues: readonly MarkerIssue[],
  mdBody: string,
): ResolvedBookRulesIssues {
  const body: MarkerIssue[] = []
  const stale: MarkerIssue[] = []
  for (const issue of issues) {
    if (issue.section !== 'bookRules') continue
    const anchor = computeAnchor(issue.evidence, mdBody)
    if (
      anchor.matchQuality === 'none' ||
      anchor.charStart === undefined ||
      anchor.charEnd === undefined
    ) {
      stale.push(issue)
      continue
    }
    // Same-block ambiguity guard: duplicate evidence inside the body
    // means computeAnchor's first-hit pick is arbitrary — route to
    // AuditPanel only instead.
    if (countOccurrences(mdBody, issue.evidence) !== 1) {
      stale.push(issue)
      continue
    }
    body.push({
      ...issue,
      anchor: {
        ...issue.anchor,
        charStart: anchor.charStart,
        charEnd: anchor.charEnd,
        line: lineOfOffset(mdBody, anchor.charStart),
      },
    })
  }
  return { body, stale }
}

/**
 * Cheap exact-substring occurrence count — same ambiguity guard used by
 * RolesFormEditor. If the evidence quote appears 2+ times in the body,
 * computeAnchor's first-hit pick is arbitrary; route to AuditPanel
 * instead (sumi final review).
 */
function countOccurrences(text: string, evidence: string): number {
  const needle = evidence.trim()
  if (needle.length === 0) return 0
  let count = 0
  let idx = 0
  while ((idx = text.indexOf(needle, idx)) !== -1) {
    count++
    idx += 1
  }
  return count
}

function lineOfOffset(text: string, offset: number): number {
  let line = 1
  for (let i = 0; i < Math.min(offset, text.length); i++) {
    if (text[i] === '\n') line++
  }
  return line
}

export function BookRulesFormEditor({
  raw,
  markerIssues,
  onContentChange,
  disabled,
  renderIssueCard,
  commentPresentation,
  floatingSection,
  streamRegion,
  rewriteTarget,
  scrollRequest,
}: BookRulesFormEditorProps) {
  const parsed = useMemo(() => parseBookRulesContent(raw), [raw])
  const bodyOffsets = useMemo(() => findMdBodyOffsets(raw), [raw])
  const resolved = useMemo(
    () => resolveBookRulesMarkers(markerIssues ?? [], parsed.mdBody),
    [markerIssues, parsed.mdBody],
  )
  const localRewriteTarget = useMemo(
    () => (rewriteTarget ? localizeBookRulesRewriteTarget(raw, rewriteTarget) : null),
    [raw, rewriteTarget],
  )

  const emit = (
    nextEntries: BookRuleEntry[] = parsed.entries,
    nextBody: string = parsed.mdBody,
  ) => {
    onContentChange(serializeBookRules(nextEntries, nextBody))
  }

  const updateEntry = (
    idx: number,
    mutate: (e: BookRuleEntry) => BookRuleEntry,
  ) => {
    const next = parsed.entries.map((e, i) => (i === idx ? mutate(e) : e))
    emit(next)
  }

  const renameKey = (idx: number, nextKey: string) => {
    if (nextKey === '') return
    // Collision guard (W5): refuse renames that would create duplicate
    // keys — parseBookRulesContent would fold them on the next parse.
    if (parsed.entries.some((e, i) => i !== idx && e.key === nextKey)) return
    updateEntry(idx, (e) => ({ ...e, key: nextKey }))
  }

  const setScalar = (idx: number, nextValue: string) => {
    updateEntry(idx, (e) => ({ ...e, value: nextValue }))
  }

  const setArray = (idx: number, items: string[]) => {
    updateEntry(idx, (e) => ({ ...e, value: items }))
  }

  const toggleArrayShape = (idx: number) => {
    updateEntry(idx, (e) => {
      if (Array.isArray(e.value)) {
        return { ...e, value: e.value.join(', ') }
      }
      const trimmed = e.value.trim()
      return {
        ...e,
        value: trimmed ? trimmed.split(/[,，]/).map((s) => s.trim()).filter(Boolean) : [],
      }
    })
  }

  const removeEntry = (idx: number) => {
    const next = parsed.entries.filter((_, i) => i !== idx)
    emit(next)
  }

  const addEntry = () => {
    let candidate = 'key'
    let n = 1
    while (parsed.entries.some((e) => e.key === candidate)) {
      candidate = `key${++n}`
    }
    emit([...parsed.entries, { key: candidate, value: '' }])
  }

  const setBody = (next: string) => {
    emit(parsed.entries, next)
  }

  // Local body-stream region (translate section coordinates if applicable).
  const localStreamRegion =
    streamRegion &&
    bodyOffsets &&
    streamRegion.from >= bodyOffsets.from &&
    streamRegion.to <= bodyOffsets.to
      ? {
          from: streamRegion.from - bodyOffsets.from,
          to: streamRegion.to - bodyOffsets.from,
        }
      : null

  return (
    <div className="aw-bookrules-form">
      {parsed.entries.length > 0 && (
        <div className="aw-bookrules-form-kv">
          {parsed.entries.map((entry, idx) => (
            <BookRulesRow
              key={`${entry.key}-${idx}`}
              entry={entry}
              disabled={disabled}
              onKeyChange={(nextKey) => renameKey(idx, nextKey)}
              onScalarChange={(v) => setScalar(idx, v)}
              onArrayChange={(items) => setArray(idx, items)}
              onToggleShape={() => toggleArrayShape(idx)}
              onRemove={() => removeEntry(idx)}
            />
          ))}
        </div>
      )}
      <div className="aw-bookrules-form-actions">
        <button
          type="button"
          className="aw-btn"
          onClick={addEntry}
          disabled={disabled}
        >
          <IconPlus size={11} />
          <span>添加字段</span>
        </button>
      </div>
      <div className="aw-bookrules-form-body" aria-label="正文（Markdown）">
        <div className="aw-bookrules-form-body-label">正文</div>
        <SectionAnnotationEditor
          value={parsed.mdBody}
          editable={!disabled}
          onChange={setBody}
          issues={resolved.body}
          streamRegion={localStreamRegion}
          {...(localRewriteTarget ? { rewriteTarget: localRewriteTarget } : {})}
          scrollRequest={
            scrollRequest &&
            resolved.body.some((i) => i.id === scrollRequest.issueId)
              ? scrollRequest
              : null
          }
          livePreview
          {...(commentPresentation ? { commentPresentation } : {})}
          {...(floatingSection ? { floatingSection } : {})}
          renderIssueCard={renderIssueCard}
        />
      </div>
      {resolved.stale.length > 0 && (
        <div className="aw-bookrules-form-stale-hint">
          {resolved.stale.length} 条标注无法定位，仅在右侧显示
        </div>
      )}
    </div>
  )
}

function BookRulesRow({
  entry,
  disabled,
  onKeyChange,
  onScalarChange,
  onArrayChange,
  onToggleShape,
  onRemove,
}: {
  entry: BookRuleEntry
  disabled: boolean | undefined
  onKeyChange: (next: string) => void
  onScalarChange: (next: string) => void
  onArrayChange: (items: string[]) => void
  onToggleShape: () => void
  onRemove: () => void
}) {
  const [keyDraft, setKeyDraft] = useState(entry.key)
  const isArray = Array.isArray(entry.value)
  const [scalarDraft, setScalarDraft] = useState(isArray ? '' : String(entry.value))
  const [arrayDraft, setArrayDraft] = useState(
    isArray ? (entry.value as string[]).join(', ') : '',
  )
  const editingFieldRef = useRef<'key' | 'scalar' | 'array' | null>(null)

  useEffect(() => {
    if (editingFieldRef.current !== 'key') setKeyDraft(entry.key)
  }, [entry.key])

  useEffect(() => {
    if (editingFieldRef.current === 'scalar' || isArray) return
    setScalarDraft(String(entry.value))
  }, [entry.value, isArray])

  useEffect(() => {
    if (editingFieldRef.current === 'array' || !isArray) return
    setArrayDraft((entry.value as string[]).join(', '))
  }, [entry.value, isArray])

  const commitArrayDraft = () => {
    const items = arrayDraft
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean)
    onArrayChange(items)
  }

  return (
    <div className="aw-bookrules-row">
      <input
        type="text"
        className="aw-bookrules-key"
        value={keyDraft}
        onChange={(e) => setKeyDraft(e.target.value)}
        onFocus={() => { editingFieldRef.current = 'key' }}
        onBlur={() => {
          editingFieldRef.current = null
          if (keyDraft !== entry.key) onKeyChange(keyDraft)
        }}
        disabled={disabled}
        aria-label="字段名"
      />
      {isArray ? (
        <input
          type="text"
          className="aw-bookrules-value"
          value={arrayDraft}
          onChange={(e) => setArrayDraft(e.target.value)}
          onFocus={() => { editingFieldRef.current = 'array' }}
          onBlur={() => {
            editingFieldRef.current = null
            commitArrayDraft()
          }}
          disabled={disabled}
          placeholder="逗号分隔"
          aria-label={`${entry.key} 值（数组）`}
        />
      ) : (
        <input
          type="text"
          className="aw-bookrules-value"
          value={scalarDraft}
          onChange={(e) => setScalarDraft(e.target.value)}
          onFocus={() => { editingFieldRef.current = 'scalar' }}
          onBlur={() => {
            editingFieldRef.current = null
            if (scalarDraft !== entry.value) onScalarChange(scalarDraft)
          }}
          disabled={disabled}
          aria-label={`${entry.key} 值`}
        />
      )}
      <button
        type="button"
        className={`aw-bookrules-shape${isArray ? ' is-array' : ''}`}
        onClick={onToggleShape}
        disabled={disabled}
        title={isArray ? '切换为单值' : '切换为数组'}
      >
        {isArray ? '[ ]' : 'a'}
      </button>
      <button
        type="button"
        className="aw-bookrules-remove"
        onClick={onRemove}
        disabled={disabled}
        title="删除此字段"
        aria-label={`删除 ${entry.key}`}
      >
        <IconTrash size={10} />
      </button>
    </div>
  )
}
