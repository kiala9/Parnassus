import { useEffect, useRef } from 'react'
import {
  Annotation,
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
  hoverTooltip,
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
type ActiveRegionPhase = 'selection' | 'covering' | 'revealing'
const setRegionEffect = StateEffect.define<{ from: number; to: number; phase: ActiveRegionPhase } | null>()
const regionMark = (phase: ActiveRegionPhase) =>
  Decoration.mark({ class: `cm-ed-region cm-ed-${phase}` })
const regionField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(setRegionEffect)) {
        deco =
          e.value && e.value.to > e.value.from
            ? Decoration.set([regionMark(e.value.phase).range(e.value.from, e.value.to)])
            : Decoration.none
      }
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

// ── RX pending-review trace (redaction-reveal) ───────────────────────────────
// A completed rewrite leaves a faint trace only while awaiting a verdict.
// Toggling the trace to
// 原文 renders the ORIGINAL text as a Decoration.replace widget — a pure-view
// substitution: the document (and thus autosave, undo, accept semantics)
// always holds the generated new text. Accept/reject/retry removes the trace.
export interface RxTraceSpec {
  id: string
  from: number
  to: number
  oldText: string
}

const addRxTraceEffect = StateEffect.define<RxTraceSpec>()
const clearRxTracesEffect = StateEffect.define<null>()
/** Swap one trace between mark (new view) and replace-widget (old view). */
const setRxTraceViewEffect = StateEffect.define<{ id: string; oldText: string | null }>()
const removeRxTraceEffect = StateEffect.define<string>()

class RxOldTextWidget extends WidgetType {
  constructor(readonly id: string, readonly oldText: string) {
    super()
  }
  override eq(other: RxOldTextWidget): boolean {
    return other.id === this.id && other.oldText === this.oldText
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-rx-trace cm-rx-showing-old'
    el.dataset.rxId = this.id
    el.textContent = this.oldText
    return el
  }
  override ignoreEvent(): boolean {
    return false
  }
}

const rxTraceMark = (id: string) =>
  Decoration.mark({ class: 'cm-rx-trace', attributes: { 'data-rx-id': id } })

function rxRangeOf(deco: DecorationSet, id: string): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null
  const iter = deco.iter()
  while (iter.value) {
    const spec = iter.value.spec as { attributes?: Record<string, string>; widget?: RxOldTextWidget }
    const decoId = spec.attributes?.['data-rx-id'] ?? spec.widget?.id
    if (decoId === id) {
      found = { from: iter.from, to: iter.to }
      break
    }
    iter.next()
  }
  return found
}

const rxTraceField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(addRxTraceEffect)) {
        const { id, from, to } = e.value
        if (to > from) {
          deco = deco.update({ add: [rxTraceMark(id).range(from, to)] })
        }
      } else if (e.is(clearRxTracesEffect)) {
        deco = Decoration.none
      } else if (e.is(removeRxTraceEffect)) {
        const id = e.value
        deco = deco.update({
          filter: (_f, _t, value) => {
            const spec = value.spec as { attributes?: Record<string, string>; widget?: RxOldTextWidget }
            return (spec.attributes?.['data-rx-id'] ?? spec.widget?.id) !== id
          },
        })
      } else if (e.is(setRxTraceViewEffect)) {
        const { id, oldText } = e.value
        const range = rxRangeOf(deco, id)
        if (range) {
          deco = deco.update({
            filter: (_f, _t, value) => {
              const spec = value.spec as { attributes?: Record<string, string>; widget?: RxOldTextWidget }
              return (spec.attributes?.['data-rx-id'] ?? spec.widget?.id) !== id
            },
          })
          deco = deco.update({
            add: [
              oldText !== null
                ? Decoration.replace({ widget: new RxOldTextWidget(id, oldText) }).range(range.from, range.to)
                : rxTraceMark(id).range(range.from, range.to),
            ],
          })
        }
      }
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

// Hover pill controller — single-editor-instance pattern (same shape as
// auditEmbedsRenderedRef): the latest-mounted CodeEditor wires its trace map
// + toggle here so the hoverTooltip extension (module scope) can reach them.
const rxTraceControllerRef: {
  current: { viewOf: (id: string) => 'new' | 'old' | null; toggle: (id: string) => void } | null
} = { current: null }

const rxHoverPill = hoverTooltip((view, pos) => {
  const deco = view.state.field(rxTraceField, false)
  if (!deco) return null
  let hit: { id: string; from: number; to: number } | null = null
  deco.between(pos, pos, (from, to, value) => {
    const spec = value.spec as { attributes?: Record<string, string>; widget?: RxOldTextWidget }
    const id = spec.attributes?.['data-rx-id'] ?? spec.widget?.id
    if (id) {
      hit = { id, from, to }
      return false
    }
    return undefined
  })
  if (!hit) return null
  const { id, from, to } = hit
  return {
    pos: from,
    end: to,
    above: true,
    create: () => {
      const dom = document.createElement('div')
      dom.className = 'cm-rx-pill'
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'cm-rx-pill-btn'
      const label = (): string =>
        rxTraceControllerRef.current?.viewOf(id) === 'old' ? '看改文' : '看原文'
      btn.textContent = label()
      btn.title = '原地切换 原文↔改文（纯视图，正文始终是已接受的改文）'
      btn.onclick = () => {
        rxTraceControllerRef.current?.toggle(id)
        btn.textContent = label()
      }
      dom.appendChild(btn)
      return { dom }
    },
  }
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
  setActiveRegion(from: number, to: number, phase?: ActiveRegionPhase): void
  /** Place block-widget containers in the prose flow for embedded audit cards. */
  setAuditEmbeds(embeds: AuditEmbed[]): void
  /** Scroll a line to center and briefly flash it (quick-locate from the console). */
  locateLine(line: number): void
  /** RX (redaction-reveal): register a settled rewrite trace over [from,to). */
  addRxTrace(spec: RxTraceSpec): void
  /** RX: flip one trace 原文↔改文 (pure view; the doc always holds the new
   *  text). Returns the view now showing, or null for an unknown id. */
  toggleRxTrace(id: string): 'new' | 'old' | null
  /** RX: drop one trace (reject/retry of an in-flight rewrite). */
  removeRxTrace(id: string): void
  /** RX: drop every trace (also fired internally on docId change). */
  clearRxTraces(): void
}

interface CodeEditorProps {
  value: string
  onChange: (next: string) => void
  readOnly?: boolean
  /** Accessible name for the CodeMirror editing surface. */
  ariaLabel?: string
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
  // Live selection keeps the native selection hue. The bound AI rewrite is a
  // redaction ink bar, visually distinct from a user selection.
  '.cm-content ::selection': {
    backgroundColor: 'var(--brand-soft)',
  },
  '.cm-ed-region': {
    backgroundColor: 'var(--rx-bar)',
    borderRadius: '3px',
    boxShadow: '0 0 0 1px var(--rx-bar-edge) inset',
    WebkitBoxDecorationBreak: 'clone',
    boxDecorationBreak: 'clone',
  },
  '.cm-ed-selection': {
    backgroundColor: 'var(--brand-soft-hover)',
    color: 'inherit',
    boxShadow: '0 0 0 1px var(--brand-border) inset',
  },
  '.cm-ed-covering': {
    color: 'transparent',
    textShadow: 'none',
  },
  '.cm-ed-covering *': {
    color: 'transparent !important',
    textShadow: 'none !important',
  },
  '.cm-ed-revealing': {
    color: 'var(--rx-ink)',
  },
  '.cm-ed-revealing *': {
    color: 'var(--rx-ink) !important',
  },
  '.cm-audit-flash': {
    backgroundColor: 'var(--brand-soft)',
    transition: 'background-color .3s ease',
  },
  // RX settled trace + its 原文 overlay — same visual language as the boards
  // .rx-trace atoms (globals.css RX:redaction section), via the --rx-* tokens.
  '.cm-rx-trace': {
    background: 'var(--rx-trace)',
    borderBottom: '1px solid var(--rx-trace-edge)',
    borderRadius: '2px',
    cursor: 'pointer',
  },
  '.cm-rx-trace:hover': {
    background: 'color-mix(in srgb, var(--brand) 18%, transparent)',
  },
  '.cm-rx-showing-old': {
    background: 'color-mix(in srgb, var(--text-4) 10%, transparent)',
    borderBottom: '1px dashed color-mix(in srgb, var(--text-3) 45%, transparent)',
    color: 'var(--text-3)',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
  },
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

// ── Locate flash (quick-locate from the comment console) ─────────────────────
// A transient full-line highlight so the author sees which line a comment
// jumped them to. Pass null to clear.
const flashLineEffect = StateEffect.define<number | null>()

const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const effect of tr.effects) {
      if (effect.is(flashLineEffect)) {
        if (effect.value == null) return Decoration.none
        const lineNo = Math.min(Math.max(1, effect.value), tr.state.doc.lines)
        return Decoration.set([
          Decoration.line({ class: 'cm-audit-flash' }).range(tr.state.doc.line(lineNo).from),
        ])
      }
    }
    return deco.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  ariaLabel,
  onReady,
  onSelectionChange,
  onSave,
  onGeometryChange,
  onHistoryChange,
  onAuditEmbedsRendered,
  docId,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  // RX trace companion data: id → { oldText, view }. Ranges live in the
  // decoration set (they map through edits); this map holds what CANNOT live
  // there. Cleared with the decorations on clearRxTraces/docId change.
  const rxTracesRef = useRef(new Map<string, { oldText: string; view: 'new' | 'old' }>())
  // Wire this instance's trace state to the module-scope hover pill.
  rxTraceControllerRef.current = {
    viewOf: (id) => rxTracesRef.current.get(id)?.view ?? null,
    toggle: (id) => {
      const view = viewRef.current
      const entry = rxTracesRef.current.get(id)
      if (!view || !entry) return
      const next = entry.view === 'new' ? 'old' : 'new'
      rxTracesRef.current.set(id, { ...entry, view: next })
      view.dispatch({
        effects: setRxTraceViewEffect.of({ id, oldText: next === 'old' ? entry.oldText : null }),
      })
    },
  }
  const editableComp = useRef(new Compartment())
  const historyComp = useRef(new Compartment())
  const lastHistoryRef = useRef({ canUndo: false, canRedo: false })

  // Latest-callback refs so the once-created view always calls current props.
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onSelectionChangeRef = useRef(onSelectionChange)
  const onGeometryChangeRef = useRef(onGeometryChange)
  const onHistoryChangeRef = useRef(onHistoryChange)
  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onSelectionChangeRef.current = onSelectionChange
  onGeometryChangeRef.current = onGeometryChange
  onHistoryChangeRef.current = onHistoryChange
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
      setActiveRegion(from: number, to: number, phase: ActiveRegionPhase = 'selection') {
        const view = viewRef.current
        if (!view) return
        const len = view.state.doc.length
        const value =
          to > from
            ? { from: Math.max(0, Math.min(from, len)), to: Math.max(0, Math.min(to, len)), phase }
            : null
        view.dispatch({ effects: setRegionEffect.of(value) })
      },
      setAuditEmbeds(embeds: AuditEmbed[]) {
        const view = viewRef.current
        if (!view) return
        view.dispatch({ effects: setAuditEmbedsEffect.of(embeds) })
      },
      locateLine(line: number) {
        const view = viewRef.current
        if (!view) return
        const lineNo = Math.min(Math.max(1, line), view.state.doc.lines)
        const pos = view.state.doc.line(lineNo).from
        view.dispatch({
          effects: [EditorView.scrollIntoView(pos, { y: 'center' }), flashLineEffect.of(lineNo)],
        })
        window.setTimeout(() => {
          viewRef.current?.dispatch({ effects: flashLineEffect.of(null) })
        }, 900)
      },
      addRxTrace(spec: RxTraceSpec) {
        const view = viewRef.current
        if (!view || spec.to <= spec.from) return
        rxTracesRef.current.set(spec.id, { oldText: spec.oldText, view: 'new' })
        view.dispatch({ effects: addRxTraceEffect.of(spec) })
      },
      toggleRxTrace(id: string) {
        const view = viewRef.current
        const entry = rxTracesRef.current.get(id)
        if (!view || !entry) return null
        const next = entry.view === 'new' ? 'old' : 'new'
        rxTracesRef.current.set(id, { ...entry, view: next })
        view.dispatch({
          effects: setRxTraceViewEffect.of({ id, oldText: next === 'old' ? entry.oldText : null }),
        })
        return next
      },
      removeRxTrace(id: string) {
        if (!rxTracesRef.current.delete(id)) return
        viewRef.current?.dispatch({ effects: removeRxTraceEffect.of(id) })
      },
      clearRxTraces() {
        rxTracesRef.current.clear()
        viewRef.current?.dispatch({ effects: clearRxTracesEffect.of(null) })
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
          ...(ariaLabel
            ? [EditorView.contentAttributes.of({ 'aria-label': ariaLabel })]
            : []),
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
          auditEmbedsField,
          flashField,
          rxTraceField,
          rxHoverPill,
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
    rxTracesRef.current.clear()
    view.dispatch({
      effects: [
        historyComp.current.reconfigure(history()),
        setAuditEmbedsEffect.of([]),
        // RX safety: a pending review trace must never cross file boundaries.
        clearRxTracesEffect.of(null),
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
