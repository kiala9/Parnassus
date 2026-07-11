import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Annotation,
  ChangeSet,
  Compartment,
  EditorState,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
} from '@codemirror/commands'
import { keymap } from '@codemirror/view'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { livePreviewPlugin } from './live-preview-plugin'

const externalSync = Annotation.define<boolean>()

function computeReplaceRange(
  oldText: string,
  newText: string,
): { from: number; to: number; insert: string } | null {
  if (oldText === newText) return null
  let start = 0
  const minLen = Math.min(oldText.length, newText.length)
  while (start < minLen && oldText[start] === newText[start]) start++
  let oldEnd = oldText.length
  let newEnd = newText.length
  while (oldEnd > start && newEnd > start && oldText[oldEnd - 1] === newText[newEnd - 1]) {
    oldEnd--
    newEnd--
  }
  return { from: start, to: oldEnd, insert: newText.slice(start, newEnd) }
}

interface MarkerDeco {
  issueId: string
  severity: MarkerIssue['severity']
  from: number
  to: number
  line: number
  /** True when the anchor sits inside a markdown table row. Marks are
   *  skipped for these — the inline highlight breaks the pipe-delimited
   *  layout; the card widget (placed above the table) still references
   *  the same evidence via its body. */
  inTable: boolean
}

const setMarkerDecosEffect = StateEffect.define<MarkerDeco[]>()

const setStreamRegionEffect = StateEffect.define<{ from: number; to: number } | null>()

const streamRegionMark = Decoration.mark({ class: 'aw-cm-stream-region' })

const streamRegionField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(setStreamRegionEffect)) {
        deco =
          e.value && e.value.to > e.value.from
            ? Decoration.set([streamRegionMark.range(e.value.from, e.value.to)])
            : Decoration.none
      }
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

const markerMarks: Record<MarkerIssue['severity'], ReturnType<typeof Decoration.mark>> = {
  block: Decoration.mark({ class: 'aw-cm-mark aw-cm-mark-block' }),
  warn: Decoration.mark({ class: 'aw-cm-mark aw-cm-mark-warn' }),
  info: Decoration.mark({ class: 'aw-cm-mark aw-cm-mark-info' }),
}

const markerMarksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setMarkerDecosEffect)) {
        const docLen = tr.state.doc.length
        const sorted = [...e.value]
          // Drop in-table marks entirely. The mark span injects a wrapping
          // <mark> inside the pipe-delimited row and CodeMirror's markdown
          // grammar loses the table grid. Card widget (placed above the
          // table via findTableFirstRow) still surfaces the evidence quote.
          .filter((m) => !m.inTable)
          .filter((m) => m.to > m.from)
          .map((m) => ({
            ...m,
            from: Math.max(0, Math.min(m.from, docLen)),
            to: Math.max(0, Math.min(m.to, docLen)),
          }))
          .filter((m) => m.to > m.from)
          .sort((a, b) => a.from - b.from || a.to - b.to)
        return Decoration.set(
          sorted.map((m) => markerMarks[m.severity].range(m.from, m.to)),
          true,
        )
      }
    }
    return deco.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

class IssueCardWidget extends WidgetType {
  constructor(readonly issueId: string) {
    super()
  }
  override eq(other: IssueCardWidget): boolean {
    return other.issueId === this.issueId
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('div')
    el.className = 'aw-cm-issue-card-slot'
    el.dataset.issueId = this.issueId
    return el
  }
  override ignoreEvent(): boolean {
    return true
  }
}

const setIssueWidgetsEffect = StateEffect.define<MarkerDeco[]>()

function isTableLine(text: string): boolean {
  return text.trimStart().startsWith('|')
}

/**
 * If `anchorLine` falls inside a markdown table (any line that starts with
 * `|`), walk upward to the first table row and return its line number.
 * Returns null if the anchor line is not part of a table — caller leaves
 * placement at the anchor as usual.
 */
function findTableFirstRow(
  doc: { lines: number; line: (n: number) => { text: string } },
  anchorLine: number,
): number | null {
  if (anchorLine < 1 || anchorLine > doc.lines) return null
  if (!isTableLine(doc.line(anchorLine).text)) return null
  let cur = anchorLine
  while (cur > 1 && isTableLine(doc.line(cur - 1).text)) {
    cur--
  }
  return cur
}

const issueWidgetsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setIssueWidgetsEffect)) {
        const lines = tr.state.doc.lines
        const placements = e.value
          .map((m) => {
            const lineNo = Math.min(Math.max(1, m.line), lines)
            const tableTop = findTableFirstRow(tr.state.doc, lineNo)
            return {
              issueId: m.issueId,
              // Sort by where the widget will actually land so the
              // Decoration.set call gets ranges in order.
              sortLine: tableTop ?? lineNo,
              tableTop,
              lineNo,
            }
          })
          .sort((a, b) => a.sortLine - b.sortLine)
        const ranges = placements.map(({ issueId, tableTop, lineNo }) => {
          if (tableTop !== null) {
            // Inside a table: park the widget above the table's first row
            // (side:-1 = before the position). Block widgets inserted into
            // the middle of a pipe-delimited table destroy the rendered
            // grid; this keeps the card associated with the right content
            // without splitting the table.
            return Decoration.widget({
              widget: new IssueCardWidget(issueId),
              block: true,
              side: -1,
            }).range(tr.state.doc.line(tableTop).from)
          }
          return Decoration.widget({
            widget: new IssueCardWidget(issueId),
            block: true,
            side: 1,
          }).range(tr.state.doc.line(lineNo).to)
        })
        return Decoration.set(ranges, true)
      }
    }
    return deco.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

function collectIssueSlots(view: EditorView): { issueId: string; el: HTMLElement }[] {
  return Array.from(view.dom.querySelectorAll<HTMLElement>('.aw-cm-issue-card-slot')).map(
    (el) => ({ issueId: el.dataset.issueId ?? '', el }),
  )
}

const highlightStyle = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.4em', fontWeight: '700', lineHeight: '1.45' },
  { tag: t.heading2, fontSize: '1.2em', fontWeight: '700', lineHeight: '1.45' },
  { tag: t.heading3, fontSize: '1.1em', fontWeight: '650' },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '650' },
  { tag: t.strong, fontWeight: '680', color: 'var(--text-1)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--brand)' },
  { tag: t.quote, color: 'var(--text-3)', fontStyle: 'italic' },
  { tag: t.monospace, fontFamily: 'var(--font-mono, ui-monospace, monospace)' },
  { tag: [t.processingInstruction, t.meta], color: 'var(--text-4)' },
])

const editorTheme = EditorView.theme({
  '&': {
    backgroundColor: 'transparent',
    color: 'var(--text-2)',
    fontFamily: 'var(--font-sans)',
    fontSize: '10px',
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.62',
  },
  '.cm-content': {
    padding: '0',
    caretColor: 'var(--brand)',
    maxWidth: '100%',
  },
  '.cm-line': { padding: '0' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--brand)' },
  '.cm-content ::selection': { backgroundColor: 'var(--brand-soft)' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
  '.aw-cm-mark': {
    borderRadius: '2px',
    transition: 'background-color 120ms ease',
  },
  '.aw-cm-mark-block': {
    backgroundColor: 'color-mix(in srgb, var(--accent-red) 16%, transparent)',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--accent-red) 30%, transparent) inset',
  },
  '.aw-cm-mark-warn': {
    backgroundColor: 'color-mix(in srgb, var(--accent-amber) 16%, transparent)',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--accent-amber) 30%, transparent) inset',
  },
  '.aw-cm-mark-info': {
    backgroundColor: 'color-mix(in srgb, var(--accent-blue) 16%, transparent)',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--accent-blue) 30%, transparent) inset',
  },
  '.aw-cm-stream-region': {
    backgroundColor: 'var(--brand-soft-hover, var(--brand-soft))',
    borderRadius: '2px',
    boxShadow: '0 0 0 1px var(--brand-border, var(--brand)) inset',
  },
  '.aw-cm-issue-card-slot': {
    margin: '4px 0',
  },
})

export interface SectionAnnotationEditorProps {
  value: string
  editable: boolean
  onChange?: (next: string) => void
  issues: readonly MarkerIssue[]
  /** issueId of the issue to scroll to. Increment {nonce} to re-trigger. */
  scrollRequest?: { issueId: string; nonce: number } | null
  /** Optional active streaming region for cm-ed-region styling. */
  streamRegion?: { from: number; to: number } | null
  /** Whether to enable live-preview decorations (hide syntax on non-cursor lines). Defaults to false if omitted. */
  livePreview?: boolean
  /** Render an issue card for a given issue ID. Portaled into block widget. */
  renderIssueCard: (issue: MarkerIssue) => ReactNode
}

export function SectionAnnotationEditor({
  value,
  editable,
  onChange,
  issues,
  scrollRequest,
  streamRegion,
  livePreview,
  renderIssueCard,
}: SectionAnnotationEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const servedNonceRef = useRef<number | null>(null)
  const editableComp = useRef(new Compartment())

  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const [slots, setSlots] = useState<{ issueId: string; el: HTMLElement }[]>([])

  useEffect(() => {
    if (!hostRef.current) return
    const updateListener = EditorView.updateListener.of((update: ViewUpdate) => {
      const isExternalSync = update.transactions.some((tr) =>
        tr.annotation(externalSync),
      )
      if (update.docChanged && !isExternalSync) {
        onChangeRef.current?.(update.state.doc.toString())
      }
      const issueWidgetsTouched = update.transactions.some((tr) =>
        tr.effects.some((e) => e.is(setIssueWidgetsEffect)),
      )
      if (update.docChanged || update.viewportChanged || issueWidgetsTouched) {
        setSlots(collectIssueSlots(update.view))
      }
    })

    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(highlightStyle),
          keymap.of([...historyKeymap, ...defaultKeymap]),
          updateListener,
          markerMarksField,
          issueWidgetsField,
          streamRegionField,
          editableComp.current.of([
            EditorView.editable.of(editable),
            EditorState.readOnly.of(!editable),
          ]),
          editorTheme,
          ...(livePreview ? [livePreviewPlugin] : []),
        ],
      }),
    })
    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Sync external value into doc with a minimal diff so caret/selection
  // survives parent round-trips (form re-parse, revision switch, etc.).
  // Guard against undefined value: a legacy draft missing a field would
  // otherwise let `computeReplaceRange` deref undefined.length and crash
  // the whole renderer (manifested as the blank-workshop regression).
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const incoming = typeof value === 'string' ? value : ''
    const current = view.state.doc.toString()
    const repl = computeReplaceRange(current, incoming)
    if (!repl) return
    const changeSet = ChangeSet.of([repl], current.length)
    view.dispatch({
      changes: repl,
      selection: view.state.selection.map(changeSet),
      annotations: [externalSync.of(true), Transaction.addToHistory.of(false)],
    })
  }, [value])

  // Sync editable toggle.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: editableComp.current.reconfigure([
        EditorView.editable.of(editable),
        EditorState.readOnly.of(!editable),
      ]),
    })
  }, [editable])

  // Recompute marker decorations on issues / value change.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const decos = computeMarkerDecos(issues, view.state.doc.toString())
    view.dispatch({
      effects: [
        setMarkerDecosEffect.of(decos),
        setIssueWidgetsEffect.of(decos),
      ],
    })
    setSlots(collectIssueSlots(view))
  }, [issues, value])

  // Scroll-to-issue.
  useEffect(() => {
    if (!scrollRequest) return
    if (servedNonceRef.current === scrollRequest.nonce) return
    const view = viewRef.current
    if (!view) return
    servedNonceRef.current = scrollRequest.nonce
    const slot = view.dom.querySelector<HTMLElement>(
      `.aw-cm-issue-card-slot[data-issue-id="${cssEscape(scrollRequest.issueId)}"]`,
    )
    if (slot) {
      slot.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    // Fallback: scroll to first decoration matching that issue's anchor line.
    const issue = issues.find((i) => i.id === scrollRequest.issueId)
    if (!issue) return
    const docLen = view.state.doc.length
    const lines = view.state.doc.lines
    const line = Math.min(Math.max(1, issue.anchor.line ?? 1), lines)
    const pos = view.state.doc.line(line).from
    view.dispatch({
      effects: EditorView.scrollIntoView(Math.min(pos, docLen), { y: 'center' }),
    })
  }, [scrollRequest?.nonce, scrollRequest?.issueId, issues])

  // Apply streaming region.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: setStreamRegionEffect.of(streamRegion ?? null),
    })
  }, [streamRegion?.from, streamRegion?.to])

  return (
    <div className="aw-cm-host" data-editable={editable ? 'true' : 'false'}>
      <div
        ref={hostRef}
        className="aw-cm-editor"
        style={{ width: '100%' }}
      />
      {slots.map(({ issueId, el }) => {
        const issue = issues.find((i) => i.id === issueId)
        if (!issue) return null
        return createPortal(renderIssueCard(issue), el, issueId)
      })}
    </div>
  )
}

function computeMarkerDecos(
  issues: readonly MarkerIssue[],
  doc: string,
): MarkerDeco[] {
  const docLen = doc.length
  const docLines = doc.split('\n')
  const out: MarkerDeco[] = []
  for (const i of issues) {
    if (i.anchor.matchQuality === 'none') continue
    if (i.anchor.charStart === undefined || i.anchor.charEnd === undefined) continue
    const from = clamp(i.anchor.charStart, 0, docLen)
    const to = clamp(i.anchor.charEnd, from, docLen)
    if (to <= from) continue
    const line = Math.max(1, i.anchor.line ?? 1)
    // 0-indexed lookup into split text; clamp to last available line.
    const lineText = docLines[Math.min(line - 1, docLines.length - 1)] ?? ''
    out.push({
      issueId: i.id,
      severity: i.severity,
      from,
      to,
      line,
      inTable: isTableLine(lineText),
    })
  }
  return out
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

function cssEscape(s: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(s)
  }
  return s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)
}
