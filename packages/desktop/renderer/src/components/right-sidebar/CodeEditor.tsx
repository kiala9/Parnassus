import { useEffect, useRef } from 'react'
import {
  Annotation,
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  gutter,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  undo as cmUndo,
  redo as cmRedo,
  undoDepth,
  redoDepth,
} from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

// Marks a transaction as a parent-driven external value sync, so it is kept out
// of undo history and is not echoed back to the parent as a user edit.
const externalSync = Annotation.define<boolean>()

// ── Active-region decoration ─────────────────────────────────────────────────
// A single highlighted span ([from,to)) painted INSIDE the editor (so it scrolls
// and reflows with the content, unlike a body-portal box). Drives both the
// "selection parked while the prompt panel is open" highlight and the live
// rewrite region. Empty range (from>=to) clears it.
const setRegionEffect = StateEffect.define<{ from: number; to: number } | null>()
const regionMark = Decoration.mark({ class: 'cm-ed-region' })
const regionField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(setRegionEffect)) {
        deco =
          e.value && e.value.to > e.value.from
            ? Decoration.set([regionMark.range(e.value.from, e.value.to)])
            : Decoration.none
      }
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

// ── Audit gutter markers ─────────────────────────────────────────────────────
export type AuditMarkerSeverity = 'block' | 'warn' | 'info'

export interface AuditMarker {
  line: number
  severity: AuditMarkerSeverity
  count: number
}

const AUDIT_SEVERITY_RANK: Record<AuditMarkerSeverity, number> = {
  block: 3,
  warn: 2,
  info: 1,
}

function normalizeAuditMarkers(markers: AuditMarker[]): AuditMarker[] {
  const byLine = new Map<number, AuditMarker>()
  for (const marker of markers) {
    const prev = byLine.get(marker.line)
    if (!prev) {
      byLine.set(marker.line, { ...marker })
      continue
    }
    const severity =
      AUDIT_SEVERITY_RANK[marker.severity] >= AUDIT_SEVERITY_RANK[prev.severity]
        ? marker.severity
        : prev.severity
    byLine.set(marker.line, {
      line: marker.line,
      severity,
      count: prev.count + marker.count,
    })
  }
  return [...byLine.values()].sort((a, b) => a.line - b.line)
}

const setAuditMarkersEffect = StateEffect.define<AuditMarker[]>()

const auditMarkersField = StateField.define<AuditMarker[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setAuditMarkersEffect)) {
        return normalizeAuditMarkers(effect.value)
      }
    }
    return value
  },
})

// Module-level click bridge — fine for single CodeEditor; revisit before split-view.
const auditMarkerClickRef: { current: ((line: number) => void) | undefined } = {
  current: undefined,
}

class AuditGutterSpacer extends GutterMarker {
  override eq(): boolean {
    return true
  }

  override toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-audit-gutter-spacer'
    el.setAttribute('aria-hidden', 'true')
    return el
  }
}

class AuditGutterMarker extends GutterMarker {
  constructor(
    public readonly severity: AuditMarkerSeverity,
    public readonly line: number,
    public readonly count: number,
  ) {
    super()
  }

  override eq(other: GutterMarker): boolean {
    return (
      other instanceof AuditGutterMarker
      && other.severity === this.severity
      && other.line === this.line
      && other.count === this.count
    )
  }

  override toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = `cm-audit-gutter-dot cm-audit-gutter-${this.severity}`
    el.dataset.line = String(this.line)
    if (this.count > 1) {
      el.dataset.count = String(this.count)
    }
    el.addEventListener('mousedown', (event) => {
      event.preventDefault()
      auditMarkerClickRef.current?.(this.line)
    })
    return el
  }
}

const auditGutterExtension = gutter({
  class: 'cm-audit-gutter',
  markers(view) {
    const markers = view.state.field(auditMarkersField)
    const builder = new RangeSetBuilder<GutterMarker>()
    for (const marker of markers) {
      const lineNo = Math.min(Math.max(1, marker.line), view.state.doc.lines)
      const line = view.state.doc.line(lineNo)
      builder.add(line.from, line.from, new AuditGutterMarker(marker.severity, marker.line, marker.count))
    }
    return builder.finish()
  },
  initialSpacer: () => new AuditGutterSpacer(),
})

export interface SelectionRect {
  top: number
  left: number
  width: number
  height: number
}

export interface CodeEditorApi {
  getSelection(): { from: number; to: number; text: string } | null
  replaceSelection(text: string): void
  replaceRange(from: number, to: number, text: string): void
  wrapSelection(prefix: string, suffix: string): void
  focus(): void
  undo(): void
  redo(): void
  /** Collapse any active selection to a cursor (so the selection toolbar hides). */
  collapseSelection(): void
  getValue(): string
  /** Viewport rect of a doc position (caret-style, width 0). null if not laid out. */
  coordsAtPos(pos: number): SelectionRect | null
  /** Paint/clear the active-region highlight. Pass from>=to (e.g. -1,-1) to clear. */
  setActiveRegion(from: number, to: number): void
  /** Paint audit gutter dots (one per line, highest severity wins). */
  setAuditMarkers(markers: AuditMarker[]): void
  /** Place block-widget containers in the prose flow for embedded audit cards. */
  setAuditEmbeds(embeds: AuditEmbed[]): void
}

interface CodeEditorProps {
  value: string
  onChange: (next: string) => void
  readOnly?: boolean
  onReady?: (api: CodeEditorApi) => void
  onSelectionChange?: (
    sel: { from: number; to: number; text: string; rect: SelectionRect } | null,
  ) => void
  onSave?: () => void
  /** Fires on scroll / viewport / geometry change so floating overlays anchored
   * to doc positions can re-resolve their screen coordinates. */
  onGeometryChange?: () => void
  /** Fires when undo/redo availability changes, so a toolbar can reflect it. */
  onHistoryChange?: (state: { canUndo: boolean; canRedo: boolean }) => void
  /** Fires when an audit gutter dot is clicked. */
  onAuditMarkerClick?: (line: number) => void
  /** Fires after embed widgets (re)render, with their container DOM nodes so the
   *  parent can portal React cards into them. */
  onAuditEmbedsRendered?: (containers: { issueId: string; el: HTMLElement }[]) => void
  /** Identity of the loaded document (e.g. its relPath). When it changes the
   *  undo history is cleared so undo never crosses file boundaries. */
  docId?: string | undefined
}

/**
 * Live-preview weighting (warm-stone, editorial). Bold renders heavier, headings
 * scale up, emphasis italicizes — while the markdown markers (** , #, >) stay
 * legible but de-emphasized so the prose dominates. This is the whole point of
 * using CodeMirror over a plain textarea.
 */
const highlightStyle = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.5em', fontWeight: '700', lineHeight: '1.5' },
  { tag: t.heading2, fontSize: '1.3em', fontWeight: '700', lineHeight: '1.5' },
  { tag: t.heading3, fontSize: '1.15em', fontWeight: '650' },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '650' },
  { tag: t.strong, fontWeight: '680', color: 'var(--text-1)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--brand)' },
  { tag: t.quote, color: 'var(--text-3)', fontStyle: 'italic' },
  { tag: t.monospace, fontFamily: 'var(--font-mono, ui-monospace, monospace)' },
  // Markdown syntax markers — keep visible but quiet.
  { tag: [t.processingInstruction, t.meta], color: 'var(--text-4)' },
])

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--text-1)',
    fontFamily: 'var(--font-sans)',
    fontSize: '15px',
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.7',
    overflowY: 'auto',
  },
  '.cm-content': {
    padding: '16px',
    caretColor: 'var(--brand)',
    maxWidth: '100%',
  },
  '.cm-line': { padding: '0' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--brand)' },
  // Live selection is rendered natively (it scrolls + reflows with the content,
  // no body-portal drift). The persistent parked / rewrite highlight is the
  // .cm-ed-region decoration below, sharing the same hue so overlap never doubles.
  '.cm-content ::selection': {
    backgroundColor: 'var(--brand-soft)',
  },
  '.cm-ed-region': {
    backgroundColor: 'var(--brand-soft-hover)',
    borderRadius: '2px',
    boxShadow: '0 0 0 1px var(--brand-border) inset',
  },
  // The audit gutter adds CM's .cm-gutters container; without theming it shows
  // CodeMirror's default (light) background as a stray vertical bar. Keep the
  // whole gutter column transparent so only the severity dots read.
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
  },
  '.cm-audit-gutter': {
    width: '14px',
    minWidth: '14px',
    backgroundColor: 'transparent',
    borderRight: 'none',
  },
  '.cm-audit-gutter .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0 2px',
  },
  '.cm-audit-gutter-spacer': {
    width: '8px',
    height: '8px',
    display: 'inline-block',
    flex: '0 0 auto',
  },
  '.cm-audit-gutter-dot': {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    display: 'inline-block',
    cursor: 'pointer',
    flex: '0 0 auto',
  },
  '.cm-audit-gutter-block': { backgroundColor: 'var(--audit-block)' },
  '.cm-audit-gutter-warn': { backgroundColor: 'var(--audit-warn)' },
  '.cm-audit-gutter-info': { backgroundColor: 'var(--audit-info)' },
})

// ── Audit embed cards (block widgets that sit in the prose flow) ─────────────
export interface AuditEmbed {
  line: number
  issueId: string
}

// Single-editor-instance limitation (same shape as auditMarkerClickRef): the
// latest-rendered CodeEditor's callback wins globally. Fine while Parnassus
// mounts one editor; revisit a per-view facet before any split-view surface.
const auditEmbedsRenderedRef: {
  current: ((containers: { issueId: string; el: HTMLElement }[]) => void) | undefined
} = { current: undefined }

const setAuditEmbedsEffect = StateEffect.define<AuditEmbed[]>()

class AuditCardWidget extends WidgetType {
  constructor(readonly issueId: string) {
    super()
  }
  override eq(other: AuditCardWidget): boolean {
    return other.issueId === this.issueId
  }
  override toDOM(): HTMLElement {
    // Build ONLY the empty container here. Never setState during toDOM — React
    // is told to portal in afterwards, via the updateListener below (avoids
    // reentrancy into React while CodeMirror is mid-DOM-build).
    const el = document.createElement('div')
    el.className = 'cm-audit-embed'
    el.dataset.issueId = this.issueId
    return el
  }
  override ignoreEvent(): boolean {
    return true
  }
}

const auditEmbedsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setAuditEmbedsEffect)) {
        const lines = tr.state.doc.lines
        const ranges = effect.value
          .map((em) => ({ issueId: em.issueId, lineNo: Math.min(Math.max(1, em.line), lines) }))
          .sort((a, b) => a.lineNo - b.lineNo)
          .map(({ issueId, lineNo }) =>
            Decoration.widget({
              widget: new AuditCardWidget(issueId),
              block: true,
              side: 1,
            }).range(tr.state.doc.line(lineNo).to),
          )
        return Decoration.set(ranges, true)
      }
    }
    // Keep widgets at their positions as the user edits around them.
    return deco.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

function collectAuditEmbedContainers(
  view: EditorView,
): { issueId: string; el: HTMLElement }[] {
  return Array.from(view.dom.querySelectorAll<HTMLElement>('.cm-audit-embed')).map((el) => ({
    issueId: el.dataset.issueId ?? '',
    el,
  }))
}

export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  onReady,
  onSelectionChange,
  onSave,
  onGeometryChange,
  onHistoryChange,
  onAuditMarkerClick,
  onAuditEmbedsRendered,
  docId,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const editableComp = useRef(new Compartment())
  const historyComp = useRef(new Compartment())
  const lastHistoryRef = useRef({ canUndo: false, canRedo: false })

  // Latest-callback refs so the once-created view always calls current props.
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onSelectionChangeRef = useRef(onSelectionChange)
  const onGeometryChangeRef = useRef(onGeometryChange)
  const onHistoryChangeRef = useRef(onHistoryChange)
  const onAuditMarkerClickRef = useRef(onAuditMarkerClick)
  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onSelectionChangeRef.current = onSelectionChange
  onGeometryChangeRef.current = onGeometryChange
  onHistoryChangeRef.current = onHistoryChange
  onAuditMarkerClickRef.current = onAuditMarkerClick
  auditMarkerClickRef.current = onAuditMarkerClickRef.current
  const onAuditEmbedsRenderedRef = useRef(onAuditEmbedsRendered)
  onAuditEmbedsRenderedRef.current = onAuditEmbedsRendered
  auditEmbedsRenderedRef.current = onAuditEmbedsRenderedRef.current

  const reportHistory = (view: EditorView): void => {
    const next = {
      canUndo: undoDepth(view.state) > 0,
      canRedo: redoDepth(view.state) > 0,
    }
    const prev = lastHistoryRef.current
    if (next.canUndo !== prev.canUndo || next.canRedo !== prev.canRedo) {
      lastHistoryRef.current = next
      onHistoryChangeRef.current?.(next)
    }
  }

  const emitSelection = (view: EditorView): void => {
    const cb = onSelectionChangeRef.current
    if (!cb) return
    const sel = view.state.selection.main
    if (sel.empty) {
      cb(null)
      return
    }
    const text = view.state.sliceDoc(sel.from, sel.to)
    const a = view.coordsAtPos(sel.from)
    if (!a) {
      // No layout (e.g. jsdom): report the selection without a positioned rect.
      cb({ from: sel.from, to: sel.to, text, rect: { top: 0, left: 0, width: 0, height: 0 } })
      return
    }
    const b = view.coordsAtPos(sel.to) ?? a
    const top = Math.min(a.top, b.top)
    const left = Math.min(a.left, b.left)
    const right = Math.max(a.right, b.right)
    const bottom = Math.max(a.bottom, b.bottom)
    cb({
      from: sel.from,
      to: sel.to,
      text,
      rect: {
        top,
        left,
        width: Math.max(right - left, 0),
        height: Math.max(bottom - top, a.bottom - a.top),
      },
    })
  }

  const buildApi = (): CodeEditorApi => {
    const doReplaceRange = (from: number, to: number, text: string): void => {
      const view = viewRef.current
      if (!view) return
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from, head: from + text.length },
      })
      view.focus()
    }
    return {
      getSelection() {
        const view = viewRef.current
        if (!view) return null
        const sel = view.state.selection.main
        if (sel.empty) return null
        return { from: sel.from, to: sel.to, text: view.state.sliceDoc(sel.from, sel.to) }
      },
      replaceSelection(text: string) {
        const view = viewRef.current
        if (!view) return
        const sel = view.state.selection.main
        doReplaceRange(sel.from, sel.to, text)
      },
      replaceRange: doReplaceRange,
      wrapSelection(prefix: string, suffix: string) {
        const view = viewRef.current
        if (!view) return
        const { from, to } = view.state.selection.main
        const docLen = view.state.doc.length
        const peek = (a: number, b: number): string =>
          view.state.sliceDoc(Math.max(0, a), Math.min(docLen, b))
        const selected = view.state.sliceDoc(from, to)
        // A marker made of one repeated char ("*", "**", "~~") must not be matched
        // as part of a longer run of that same char — otherwise toggling italic
        // ("*") would peel a star off bold ("**") and corrupt it.
        const repeated = (m: string): boolean => m.length > 0 && [...m].every((c) => c === m[0])
        const applyWrap = (
          cFrom: number,
          cTo: number,
          insert: string,
          selStart: number,
          selLen: number,
        ): void => {
          view.dispatch({
            changes: { from: cFrom, to: cTo, insert },
            selection: { anchor: selStart, head: selStart + selLen },
          })
          view.focus()
        }

        // Toggle OFF — markers sit immediately outside the selection (repeat-click case).
        const outerBefore =
          peek(from - prefix.length, from) === prefix &&
          !(repeated(prefix) && peek(from - prefix.length - 1, from - prefix.length) === prefix[0])
        const outerAfter =
          peek(to, to + suffix.length) === suffix &&
          !(repeated(suffix) && peek(to + suffix.length, to + suffix.length + 1) === suffix[0])
        if (outerBefore && outerAfter) {
          applyWrap(from - prefix.length, to + suffix.length, selected, from - prefix.length, selected.length)
          return
        }

        // Toggle OFF — the selection itself includes the markers.
        const innerWrapped =
          selected.length >= prefix.length + suffix.length &&
          selected.startsWith(prefix) &&
          selected.endsWith(suffix) &&
          !(repeated(prefix) && selected[prefix.length] === prefix[0]) &&
          !(repeated(suffix) && selected[selected.length - suffix.length - 1] === suffix[0])
        if (innerWrapped) {
          const inner = selected.slice(prefix.length, selected.length - suffix.length)
          applyWrap(from, to, inner, from, inner.length)
          return
        }

        // Wrap ON.
        applyWrap(from, to, prefix + selected + suffix, from + prefix.length, selected.length)
      },
      focus() {
        viewRef.current?.focus()
      },
      undo() {
        const view = viewRef.current
        if (!view) return
        cmUndo(view)
        view.focus()
      },
      redo() {
        const view = viewRef.current
        if (!view) return
        cmRedo(view)
        view.focus()
      },
      collapseSelection() {
        const view = viewRef.current
        if (!view) return
        const head = view.state.selection.main.head
        view.dispatch({ selection: { anchor: head, head } })
      },
      getValue() {
        return viewRef.current?.state.doc.toString() ?? ''
      },
      coordsAtPos(pos: number) {
        const view = viewRef.current
        if (!view) return null
        const clamped = Math.max(0, Math.min(pos, view.state.doc.length))
        const c = view.coordsAtPos(clamped)
        if (!c) return null
        return { top: c.top, left: c.left, width: 0, height: c.bottom - c.top }
      },
      setActiveRegion(from: number, to: number) {
        const view = viewRef.current
        if (!view) return
        const len = view.state.doc.length
        const value =
          to > from
            ? { from: Math.max(0, Math.min(from, len)), to: Math.max(0, Math.min(to, len)) }
            : null
        view.dispatch({ effects: setRegionEffect.of(value) })
      },
      setAuditMarkers(markers: AuditMarker[]) {
        const view = viewRef.current
        if (!view) return
        view.dispatch({ effects: setAuditMarkersEffect.of(markers) })
      },
      setAuditEmbeds(embeds: AuditEmbed[]) {
        const view = viewRef.current
        if (!view) return
        view.dispatch({ effects: setAuditEmbedsEffect.of(embeds) })
      },
    }
  }

  // Create the editor once; tear it down on unmount.
  useEffect(() => {
    if (!hostRef.current) return
    const updateListener = EditorView.updateListener.of((update: ViewUpdate) => {
      const isExternalSync = update.transactions.some((tr) => tr.annotation(externalSync))
      if (update.docChanged && !isExternalSync) {
        onChangeRef.current(update.state.doc.toString())
      }
      if (update.docChanged || update.selectionSet) {
        emitSelection(update.view)
      }
      if (update.geometryChanged || update.viewportChanged) {
        onGeometryChangeRef.current?.()
      }
      if (update.docChanged) {
        reportHistory(update.view)
      }
      // After CM finishes its DOM build, hand the embed containers to React so
      // it can portal cards in. Fires on doc/viewport change or an embed effect.
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(setAuditEmbedsEffect)),
        )
      ) {
        auditEmbedsRenderedRef.current?.(collectAuditEmbedContainers(update.view))
      }
    })

    // Scrolling alone may not flag geometryChanged; re-anchor overlays on scroll too.
    const scrollNotifier = EditorView.domEventHandlers({
      scroll: () => {
        onGeometryChangeRef.current?.()
        return false
      },
    })

    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          historyComp.current.of(history()),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(highlightStyle),
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                onSaveRef.current?.()
                return true
              },
            },
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          updateListener,
          scrollNotifier,
          regionField,
          auditMarkersField,
          auditGutterExtension,
          auditEmbedsField,
          editableComp.current.of([
            EditorView.editable.of(!readOnly),
            EditorState.readOnly.of(readOnly),
          ]),
          editorTheme,
        ],
      }),
    })
    viewRef.current = view
    onReady?.(buildApi())
    reportHistory(view)

    return () => {
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Clear the undo history when the loaded document changes so undo/redo never
  // crosses file boundaries (the view is reused across chapter switches).
  const firstDocRef = useRef(true)
  useEffect(() => {
    if (firstDocRef.current) {
      firstDocRef.current = false
      return
    }
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: [
        historyComp.current.reconfigure(history()),
        setAuditMarkersEffect.of([]),
        setAuditEmbedsEffect.of([]),
      ],
    })
    lastHistoryRef.current = { canUndo: false, canRedo: false }
    onHistoryChangeRef.current?.({ canUndo: false, canRedo: false })
  }, [docId])

  // Controlled sync: push external value changes into the doc, but never clobber
  // local edits — only dispatch when the incoming value actually differs (this
  // also prevents the caret from jumping while typing).
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (value !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        // Keep external syncs out of undo history and don't echo them as edits.
        annotations: [externalSync.of(true), Transaction.addToHistory.of(false)],
      })
    }
  }, [value])

  // React to readOnly toggles (generation lock / non-chapter files).
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: editableComp.current.reconfigure([
        EditorView.editable.of(!readOnly),
        EditorState.readOnly.of(readOnly),
      ]),
    })
  }, [readOnly])

  return (
    <div
      ref={hostRef}
      className="code-editor-container"
      style={{ width: '100%', height: '100%', overflow: 'hidden' }}
    />
  )
}
