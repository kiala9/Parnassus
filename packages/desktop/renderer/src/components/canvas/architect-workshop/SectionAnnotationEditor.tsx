import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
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
import type {
  MarkerIssue,
  SectionRevisionChange,
} from '../../../../../shared/ipc-contract'
import {
  rxAdvance,
  rxTickChars,
  type RxKind,
  type RxTrace,
  type RxView,
} from '../../right-sidebar/transcript/boards/redaction-lifecycle'
import { livePreviewPlugin } from './live-preview-plugin'
import { centerElementLocally } from './local-scroll'
import { SectionRewriteToolbar } from './SectionRewriteToolbar'
import {
  createSectionRewriteTrace,
  syncSectionRewriteTrace,
  type SectionRewriteTarget,
} from './useSectionRewrite'
import {
  useOptionalCommentOverlay,
  type FloatingCommentSection,
} from './CommentOverlayContext'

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

/** Rewrite decoration payload driven from React. */
interface RewriteChangeDecoSpec {
  changeId: string
  from: number
  to: number
}

interface RewriteDecoSpec {
  streamId: string
  changes: readonly RewriteChangeDecoSpec[]
}

const setRewriteDecoEffect = StateEffect.define<RewriteDecoSpec | null>()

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
          sorted.map((m) =>
            Decoration.mark({
              class: `aw-cm-mark aw-cm-mark-${m.severity}`,
              attributes: {
                'data-comment-issue-id': m.issueId,
              },
            }).range(m.from, m.to),
          ),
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

/** Inline replace/insert widget hosting one stable change cover. */
class RewriteCoverWidget extends WidgetType {
  constructor(
    readonly streamId: string,
    readonly changeId: string,
  ) {
    super()
  }
  override eq(other: RewriteCoverWidget): boolean {
    return (
      other.streamId === this.streamId &&
      other.changeId === this.changeId
    )
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'aw-cm-rewrite-cover'
    el.dataset.streamId = this.streamId
    el.dataset.changeId = this.changeId
    return el
  }
  override ignoreEvent(): boolean {
    return false
  }
}

/** Block toolbar slot at the end of the containing document line. */
class RewriteToolbarWidget extends WidgetType {
  constructor(readonly streamId: string) {
    super()
  }
  override eq(other: RewriteToolbarWidget): boolean {
    return other.streamId === this.streamId
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('div')
    el.className = 'aw-cm-rewrite-toolbar-slot'
    el.dataset.streamId = this.streamId
    return el
  }
  override ignoreEvent(): boolean {
    return true
  }
}

/**
 * Block cover before the first table row. It keeps rewrite widgets out of
 * pipe-delimited row DOM while preserving one independently keyed cover per
 * semantic change.
 */
class RewriteTableCoverWidget extends WidgetType {
  constructor(
    readonly streamId: string,
    readonly changeId: string,
  ) {
    super()
  }
  override eq(other: RewriteTableCoverWidget): boolean {
    return (
      other.streamId === this.streamId &&
      other.changeId === this.changeId
    )
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('div')
    el.className = 'aw-cm-rewrite-table-slot'
    el.dataset.streamId = this.streamId
    el.dataset.changeId = this.changeId
    const cover = document.createElement('div')
    cover.className = 'aw-cm-rewrite-cover'
    cover.dataset.streamId = this.streamId
    cover.dataset.changeId = this.changeId
    el.append(cover)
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

const rewriteDecoField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(_deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setRewriteDecoEffect)) {
        const spec = e.value
        if (!spec) return Decoration.none
        const doc = tr.state.doc
        const docLen = doc.length
        const positioned = spec.changes.map((change) => {
          const from = clamp(change.from, 0, docLen)
          const to = clamp(change.to, from, docLen)
          const lineNo = doc.lineAt(from).number
          return {
            ...change,
            from,
            to,
            tableTop: findTableFirstRow(doc, lineNo),
          }
        })
        if (positioned.length === 0) return Decoration.none

        const ranges = positioned.map((change) => {
          if (change.tableTop !== null) {
            // A block widget inside a pipe row splits CodeMirror's table DOM.
            // Park each table edit immediately above that table instead.
            return Decoration.widget({
              widget: new RewriteTableCoverWidget(
                spec.streamId,
                change.changeId,
              ),
              block: true,
              side: 0,
            }).range(doc.line(change.tableTop).from)
          }
          if (change.to > change.from) {
            return Decoration.replace({
              widget: new RewriteCoverWidget(
                spec.streamId,
                change.changeId,
              ),
            }).range(change.from, change.to)
          }
          // Inserts have no baseline span to replace. A zero-length inline
          // widget pins the reveal surface at the exact insertion boundary.
          return Decoration.widget({
            widget: new RewriteCoverWidget(
              spec.streamId,
              change.changeId,
            ),
            side: -1,
          }).range(change.from)
        })

        const toolbarChange = positioned.reduce((rightmost, change) => {
          if (change.from !== rightmost.from) {
            return change.from > rightmost.from ? change : rightmost
          }
          return change.to > rightmost.to ? change : rightmost
        })
        if (toolbarChange.tableTop !== null) {
          // Keep the one session toolbar adjacent to, but outside, a table.
          ranges.push(
            Decoration.widget({
              widget: new RewriteToolbarWidget(spec.streamId),
              block: true,
              side: 1,
            }).range(doc.line(toolbarChange.tableTop).from),
          )
        } else {
          // Toolbar at the end of the rightmost change's document line —
          // never mid-line, and never duplicated per cover.
          const anchor = toolbarChange.to > toolbarChange.from
            ? toolbarChange.to - 1
            : toolbarChange.from
          const line = doc.lineAt(clamp(anchor, 0, docLen))
          ranges.push(
            Decoration.widget({
              widget: new RewriteToolbarWidget(spec.streamId),
              block: true,
              // The inline issue card is also anchored at line.to with side: 1.
              // Keep the verdict toolbar before that potentially tall card.
              side: 0,
            }).range(line.to),
          )
        }
        // Ask RangeSet to sort — covers may be out of document order, and the
        // single session toolbar is appended after the cover list.
        return Decoration.set(ranges, true)
      }
    }
    return _deco.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

function collectIssueSlots(view: EditorView): { issueId: string; el: HTMLElement }[] {
  return Array.from(view.dom.querySelectorAll<HTMLElement>('.aw-cm-issue-card-slot')).map(
    (el) => ({ issueId: el.dataset.issueId ?? '', el }),
  )
}

interface RewritePortalSlots {
  streamId: string
  covers: readonly { changeId: string; el: HTMLElement }[]
  toolbarEl: HTMLElement | null
}

function collectRewriteSlots(view: EditorView, streamId: string): RewritePortalSlots {
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(streamId)
      : streamId.replace(/"/g, '\\"')
  const covers = Array.from(
    view.dom.querySelectorAll<HTMLElement>(
      `.aw-cm-rewrite-cover[data-stream-id="${escaped}"]`,
    ),
  ).map((el) => ({ changeId: el.dataset.changeId ?? '', el }))
  const toolbarEl =
    view.dom.querySelector<HTMLElement>(`.aw-cm-rewrite-toolbar-slot[data-stream-id="${escaped}"]`)
  return { streamId, covers, toolbarEl }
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
  '.aw-cm-rewrite-toolbar-slot': {
    margin: '4px 0',
  },
  '.aw-cm-rewrite-table-slot': {
    margin: '6px 0',
  },
})

// ── Shared rewrite presentation (CM6 portals + volume/fallback) ─────────

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function phaseLiveMessage(target: SectionRewriteTarget): string {
  const { slot } = target
  if (slot.phase === 'streaming') return '改写中'
  if (slot.phase === 'done') return '改写完成，请确认是否采纳'
  if (slot.terminalStatus === 'aborted') return '改写已取消'
  return slot.error ? `改写失败：${slot.error}` : '改写失败'
}

function RewriteCoverContent({
  streamId,
  changeId,
  phase,
  originalText,
  candidate,
  trace,
  onToggleView,
}: {
  streamId: string
  changeId?: string
  phase: SectionRewriteTarget['slot']['phase']
  originalText: string
  candidate: string
  trace: RxTrace
  onToggleView?: () => void
}): JSX.Element {
  // error/aborted: original remains authoritative — show original only when
  // the host still mounts a cover (fallback/table). Streaming/done use the
  // cover/reveal/settled path.
  if (phase === 'error') {
    return (
      <span
        className="rx-host"
        data-rx-stream={streamId}
        data-change-id={changeId}
      >
        {originalText ? (
          <span className="rx-trace showing-old">{originalText}</span>
        ) : null}
      </span>
    )
  }

  if (trace.phase === 'covering') {
    const ghost = originalText || candidate || '\u00a0'
    return (
      <span
        className="rx-host"
        data-rx-stream={streamId}
        data-change-id={changeId}
      >
        <span className="rx-bar">
          <span className="rx-ghost">{ghost}</span>
        </span>
      </span>
    )
  }

  if (trace.phase === 'revealing') {
    const shown = candidate.slice(0, trace.revealedChars)
    const ghostLen = Math.max(0, originalText.length - trace.revealedChars)
    return (
      <span
        className="rx-host"
        data-rx-stream={streamId}
        data-change-id={changeId}
      >
        <span className="rx-bar">
          {shown}
          <span className="rx-cursor" aria-hidden="true" />
          {ghostLen > 0 && (
            <span className="rx-ghost">
              {originalText.slice(originalText.length - ghostLen)}
            </span>
          )}
        </span>
      </span>
    )
  }

  // Settled: port Transcript RedactionSpan toggle semantics so delete dash,
  // showing-old/new rx-trace, and insert-old veil are all bidirectional
  // mouse+keyboard view switches (pure view — accept still lands revised).
  const showingOld = trace.view === 'old'
  const onSettledKeyDown = (
    event: { key: string; preventDefault: () => void },
  ): void => {
    if (!onToggleView) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onToggleView()
  }
  const content =
    trace.kind === 'delete' && !showingOld ? (
      onToggleView ? (
        <span
          className="rx-strike"
          role="button"
          tabIndex={0}
          aria-label="已删除内容，切换查看原文"
          onClick={onToggleView}
          onKeyDown={onSettledKeyDown}
        />
      ) : (
        <span className="rx-strike" aria-label="已删除内容" />
      )
    ) : trace.kind === 'insert' && showingOld ? (
      onToggleView ? (
        <span
          className="rx-bar rx-ins-veil"
          role="button"
          tabIndex={0}
          aria-label="原文无此内容（点击切回改文）"
          onClick={onToggleView}
          onKeyDown={onSettledKeyDown}
        >
          <span className="rx-ghost">{candidate || '\u00a0'}</span>
        </span>
      ) : (
        <span className="rx-bar rx-ins-veil" aria-label="原文无此内容">
          <span className="rx-ghost">{candidate || '\u00a0'}</span>
        </span>
      )
    ) : onToggleView ? (
      <span
        className={`rx-trace${showingOld ? ' showing-old' : ''}${
          trace.kind === 'insert' ? ' rx-ins-new' : ''
        }`}
        role="button"
        tabIndex={0}
        aria-label={
          showingOld ? '原文（点击切回改文）' : '本处已修改（点击查看原文）'
        }
        onClick={onToggleView}
        onKeyDown={onSettledKeyDown}
      >
        {showingOld ? originalText : candidate}
      </span>
    ) : (
      <span
        className={`rx-trace${showingOld ? ' showing-old' : ''}${
          trace.kind === 'insert' ? ' rx-ins-new' : ''
        }`}
      >
        {showingOld ? originalText : candidate}
      </span>
    )
  return (
    <span
      className="rx-host"
      data-rx-stream={streamId}
      data-change-id={changeId}
    >
      {content}
    </span>
  )
}

export function RewriteCoverView({
  target,
  trace,
}: {
  target: SectionRewriteTarget
  trace: RxTrace
}): JSX.Element {
  return (
    <RewriteCoverContent
      streamId={target.slot.streamId}
      phase={target.slot.phase}
      originalText={target.slot.originalText}
      candidate={target.slot.candidate}
      trace={trace}
      onToggleView={target.onToggleView}
    />
  )
}

interface RewriteTraceInput {
  traceId: string
  candidateLength: number
  complete: boolean
  view: RxView
  phase: SectionRewriteTarget['slot']['phase']
  kind: RxKind
}

function useRewriteTrace(input: RewriteTraceInput | null): RxTrace | null {
  const [trace, setTrace] = useState<RxTrace | null>(null)
  const traceId = input?.traceId ?? null
  const candidateLen = input?.candidateLength ?? 0
  const complete = input?.complete ?? false
  const view = input?.view ?? 'new'
  const phase = input?.phase
  const kind = input?.kind ?? 'replace'

  // Reseed exclusively on semantic identity. Candidate growth and shared
  // view changes sync below without replaying an existing cover.
  useEffect(() => {
    if (!traceId) {
      setTrace(null)
      return
    }
    const reduced = prefersReducedMotion()
    setTrace({
      ...createSectionRewriteTrace({
        streamId: traceId,
        candidateLength: candidateLen,
        complete,
        reducedMotion: reduced,
        view,
      }),
      kind,
    })
    // Intentionally only reseed when semantic identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traceId])

  // Sync candidate growth / completion / view without remounting the stream.
  useEffect(() => {
    if (!traceId) return
    setTrace((prev) => {
      if (!prev || prev.opId !== `workshop:${traceId}`) return prev
      return {
        ...syncSectionRewriteTrace(prev, {
          candidateLength: candidateLen,
          complete,
          reducedMotion: prefersReducedMotion(),
          view,
        }),
        kind,
      }
    })
  }, [candidateLen, complete, view, traceId, phase, kind])

  // Timer ownership is separate from reseeding: only while streaming, never
  // under reduced motion. Completion/error/stream change/unmount clear it.
  useEffect(() => {
    if (!traceId) return
    if (phase !== 'streaming') return
    if (prefersReducedMotion()) return

    const timer = window.setInterval(() => {
      setTrace((prev) => {
        if (!prev || prev.opId !== `workshop:${traceId}`) return prev

        let current = prev
        // Catch-up settle + later growth: re-arm a non-settled reveal while
        // preserving revealed progress (Task 2 sync stays monotonic on target).
        if (
          current.phase === 'settled' &&
          current.targetChars > current.revealedChars
        ) {
          current = {
            ...current,
            phase: current.revealedChars === 0 ? 'covering' : 'revealing',
          }
        }

        const backlog = current.targetChars - current.revealedChars
        // A delete has nothing to reveal and settles into its strike mark.
        // An empty compatibility stream stays armed for later text growth.
        if (backlog <= 0) {
          return current.kind === 'delete' ? rxAdvance(current, 0) : current
        }
        return rxAdvance(current, rxTickChars(backlog))
      })
    }, 45)

    return () => window.clearInterval(timer)
  }, [traceId, phase])

  return trace
}

export function useWorkshopRewriteTrace(
  target: SectionRewriteTarget | null | undefined,
): RxTrace | null {
  return useRewriteTrace(target ? {
    traceId: target.slot.streamId,
    candidateLength: target.slot.candidate.length,
    complete: target.slot.phase === 'done',
    view: target.slot.view,
    phase: target.slot.phase,
    // Compatibility wrapper retains the original aggregate replace trace.
    kind: 'replace',
  } : null)
}

function rewriteChangeKind(change: SectionRevisionChange): RxKind {
  if (change.from === change.to) return 'insert'
  if (change.newText.length === 0) return 'delete'
  return 'replace'
}

function changesMatchBaseline(
  value: string,
  changes: readonly SectionRevisionChange[],
): boolean {
  let previousTo = 0
  return changes.every((change, index) => {
    const { from, to, oldText } = change
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      to < from ||
      to > value.length ||
      (index > 0 && from < previousTo)
    ) {
      return false
    }
    previousTo = to
    return from === to
      ? oldText.length === 0
      : value.slice(from, to) === oldText
  })
}

function RewriteChangePortal({
  target,
  change,
  host,
  editorView,
}: {
  target: SectionRewriteTarget
  change: SectionRevisionChange
  host: HTMLElement
  editorView: EditorView | null
}): JSX.Element | null {
  const sessionId = target.slot.sessionId || target.slot.streamId
  const traceId = `${sessionId}:change:${change.id}`
  const trace = useRewriteTrace({
    traceId,
    // Deletes still need a non-zero trace budget so the cover settles into
    // its deletion state instead of looking like an empty/no-op revision.
    candidateLength: Math.max(change.oldText.length, change.newText.length),
    complete: target.slot.phase === 'done',
    view: target.slot.view,
    phase: target.slot.phase,
    kind: rewriteChangeKind(change),
  })

  useLayoutEffect(() => {
    if (!trace || !editorView) return
    editorView.requestMeasure()
  }, [
    change.newText,
    editorView,
    trace?.phase,
    trace?.revealedChars,
    trace?.view,
  ])

  if (!trace) return null
  return createPortal(
    <RewriteCoverContent
      streamId={target.slot.streamId}
      changeId={change.id}
      phase={target.slot.phase}
      originalText={change.oldText}
      candidate={change.newText}
      trace={trace}
      onToggleView={target.onToggleView}
    />,
    host,
    `rw-cover:${traceId}`,
  )
}

/**
 * Non-CM host binding for the shared Rx toolbar (e.g. volume slice hosts).
 * D2R forbids `.aw-rewrite-fallback`, whole-section candidate panels, and any
 * aggregate cover reconstructed from joined change texts — those live only as
 * per-change CM6 portals inside {@link SectionAnnotationEditor}.
 */
export function WorkshopRewriteSurface({
  target,
  className,
}: {
  target: SectionRewriteTarget
  className?: string
}): JSX.Element {
  const liveKey = `${target.slot.streamId}:${target.slot.phase}:${target.slot.terminalStatus ?? ''}`
  const liveMessage = useMemo(() => phaseLiveMessage(target), [liveKey, target])

  return (
    <div className={className}>
      <SectionRewriteToolbar
        phase={target.slot.phase}
        charCount={target.slot.charCount}
        error={target.slot.error}
        view={target.slot.view}
        onToggleView={target.onToggleView}
        onAccept={target.onAccept}
        onRestore={target.onRestore}
        onStop={target.onStop}
        onRetry={target.onRetry}
        acceptDisabled={target.slot.acceptDisabled}
      />
      <span
        className="aw-sr-only"
        aria-live="polite"
        aria-atomic="true"
        data-rewrite-live="true"
      >
        {liveMessage}
      </span>
    </div>
  )
}

export interface SectionAnnotationEditorProps {
  value: string
  editable: boolean
  onChange?: (next: string) => void
  issues: readonly MarkerIssue[]
  /** issueId of the issue to scroll to. Increment {nonce} to re-trigger. */
  scrollRequest?: { issueId: string; nonce: number } | null
  /** Optional active streaming region for cm-ed-region styling. */
  streamRegion?: { from: number; to: number } | null
  /** Semantic rewrite target — replaces the plain streamRegion highlight. */
  rewriteTarget?: SectionRewriteTarget
  /** Whether to enable live-preview decorations (hide syntax on non-cursor lines). Defaults to false if omitted. */
  livePreview?: boolean
  /** Phase-1 comment presentation. Floating requires a SectionDeck provider. */
  commentPresentation?: 'inline' | 'floating'
  floatingSection?: FloatingCommentSection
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
  rewriteTarget,
  livePreview,
  commentPresentation = 'inline',
  floatingSection,
  renderIssueCard,
}: SectionAnnotationEditorProps) {
  const commentOverlay = useOptionalCommentOverlay()
  const floatingEnabled =
    commentPresentation === 'floating' &&
    floatingSection !== undefined &&
    commentOverlay !== null
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const servedNonceRef = useRef<number | null>(null)
  const editableComp = useRef(new Compartment())
  const issuesRef = useRef(issues)
  const renderIssueCardRef = useRef(renderIssueCard)
  const floatingEnabledRef = useRef(floatingEnabled)
  const pointerFrameRef = useRef<number | null>(null)
  const pointerPointRef = useRef<{ x: number; y: number } | null>(null)
  const hoveredIssueIdsRef = useRef<readonly string[]>([])

  issuesRef.current = issues
  renderIssueCardRef.current = renderIssueCard
  floatingEnabledRef.current = floatingEnabled

  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const rewriteStreamIdRef = useRef<string | null>(null)
  rewriteStreamIdRef.current = rewriteTarget?.slot.streamId ?? null

  /** Sessions that already consumed their one-shot camera opportunity. */
  const focusedSessionsRef = useRef<Set<string>>(new Set())
  const userControlledRef = useRef(false)
  const cameraIdleTimerRef = useRef<number | null>(null)
  const suppressProgrammaticScrollRef = useRef(false)

  const markUserCameraControl = useCallback(() => {
    userControlledRef.current = true
    if (cameraIdleTimerRef.current !== null) {
      window.clearTimeout(cameraIdleTimerRef.current)
    }
    cameraIdleTimerRef.current = window.setTimeout(() => {
      userControlledRef.current = false
      cameraIdleTimerRef.current = null
    }, CAMERA_IDLE_MS)
  }, [])

  const [slots, setSlots] = useState<{ issueId: string; el: HTMLElement }[]>([])
  const [rewriteSlots, setRewriteSlots] = useState<RewritePortalSlots | null>(null)
  const liveKey = rewriteTarget
    ? `${rewriteTarget.slot.streamId}:${rewriteTarget.slot.phase}:${rewriteTarget.slot.terminalStatus ?? ''}`
    : ''
  const liveMessage = useMemo(
    () => (rewriteTarget ? phaseLiveMessage(rewriteTarget) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveKey],
  )

  // Mount in useLayoutEffect so later layout work (one-shot camera focus) can
  // see viewRef on the same commit when rewriteTarget already carries changes.
  useLayoutEffect(() => {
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
      const rewriteWidgetsTouched = update.transactions.some((tr) =>
        tr.effects.some((e) => e.is(setRewriteDecoEffect)),
      )
      if (update.docChanged || update.viewportChanged || issueWidgetsTouched) {
        setSlots(
          floatingEnabledRef.current
            ? []
            : collectIssueSlots(update.view),
        )
      }
      if (
        update.docChanged ||
        update.viewportChanged ||
        rewriteWidgetsTouched ||
        issueWidgetsTouched
      ) {
        const streamId = rewriteStreamIdRef.current
        if (streamId) {
          setRewriteSlots(collectRewriteSlots(update.view, streamId))
        } else {
          setRewriteSlots(null)
        }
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
          rewriteDecoField,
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

  // User takeover: gestures inside the owning canvas steal future one-shot focus
  // until a 1s idle window clears eligibility for later sessions.
  useEffect(() => {
    const eventTargetInsideCanvas = (target: EventTarget | null): boolean => {
      const view = viewRef.current
      if (!view || !(target instanceof Node)) return false
      const canvas = view.dom.closest('.aw-section-canvas')
      return !!(canvas && canvas.contains(target))
    }

    const onWheel = (event: Event): void => {
      if (!eventTargetInsideCanvas(event.target)) return
      markUserCameraControl()
    }
    const onPointerDown = (event: Event): void => {
      if (!eventTargetInsideCanvas(event.target)) return
      markUserCameraControl()
    }
    const onKeyDown = (event: Event): void => {
      if (!(event instanceof KeyboardEvent)) return
      if (!eventTargetInsideCanvas(event.target)) return
      if (isModifierOnlyKey(event)) return
      markUserCameraControl()
    }
    const onScroll = (event: Event): void => {
      if (suppressProgrammaticScrollRef.current) return
      const view = viewRef.current
      if (!view) return
      const canvas = view.dom.closest('.aw-section-canvas')
      if (!canvas || event.target !== canvas) return
      markUserCameraControl()
    }

    document.addEventListener('wheel', onWheel, { capture: true, passive: true })
    document.addEventListener('pointerdown', onPointerDown, { capture: true })
    document.addEventListener('keydown', onKeyDown, { capture: true })
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      document.removeEventListener('wheel', onWheel, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('scroll', onScroll, true)
      if (cameraIdleTimerRef.current !== null) {
        window.clearTimeout(cameraIdleTimerRef.current)
        cameraIdleTimerRef.current = null
      }
    }
  }, [markUserCameraControl])

  // One-shot camera focus: first baseline-valid change per sessionId centers
  // locally in `.aw-section-canvas`. User-controlled consumes without replay.
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || !rewriteTarget) return
    const { slot } = rewriteTarget
    if (
      slot.changes.length === 0 ||
      !changesMatchBaseline(value, slot.changes)
    ) {
      return
    }
    const sessionId = slot.sessionId || slot.streamId
    if (!sessionId || focusedSessionsRef.current.has(sessionId)) return

    focusedSessionsRef.current.add(sessionId)
    if (userControlledRef.current) return

    const first = slot.changes[0]!
    suppressProgrammaticScrollRef.current = true
    scrollChangeRangeLocally(view, first)
    const clearSuppress = (): void => {
      suppressProgrammaticScrollRef.current = false
    }
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(clearSuppress)
      })
    } else {
      window.setTimeout(clearSuppress, 0)
    }
  }, [
    rewriteTarget,
    rewriteTarget?.slot.sessionId,
    rewriteTarget?.slot.streamId,
    rewriteTarget?.slot.changes,
    value,
  ])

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
        setIssueWidgetsEffect.of(floatingEnabled ? [] : decos),
      ],
    })
    setSlots(floatingEnabled ? [] : collectIssueSlots(view))
  }, [floatingEnabled, issues, value])

  // Phase-1 floating comments register live geometry instead of block widgets.
  // The getters query the current CM6/table DOM on demand so scroll and
  // remeasurement never reuse a frozen DOMRect.
  useEffect(() => {
    const view = viewRef.current
    if (!floatingEnabled || !floatingSection || !commentOverlay || !view) return
    const cleanups = issues
      .filter(isFloatingCommentEligible)
      .map((issue) =>
        commentOverlay.registerAnchor({
          issueId: issue.id,
          section: floatingSection,
          validityToken: [
            issue.id,
            issue.anchor.matchQuality,
            issue.anchor.charStart ?? '',
            issue.anchor.charEnd ?? '',
            value.length,
          ].join(':'),
          renderCard: () => {
            const current = issuesRef.current.find((candidate) => candidate.id === issue.id)
            return current ? renderIssueCardRef.current(current) : null
          },
          getFragments: () => collectFloatingCommentFragments(view, issue),
          getScrollOwner: () =>
            hostRef.current?.closest<HTMLElement>('.aw-section-canvas') ?? null,
          scrollLocallyIntoView: () => scrollIssueLocally(view, issue),
        }),
      )
    return () => {
      for (const issueId of hoveredIssueIdsRef.current) {
        commentOverlay.leaveAnchor(issueId)
      }
      hoveredIssueIdsRef.current = []
      for (const cleanup of cleanups) cleanup()
    }
  }, [
    commentOverlay,
    floatingEnabled,
    floatingSection,
    issues,
    value,
  ])

  // One delegated pointer sampler keeps hover sessions stable across CM6 DOM
  // redraws. Replacing a mark node under a stationary pointer cannot reopen an
  // expired panel; only an actual pointer move/leave changes the logical set.
  useEffect(() => {
    const view = viewRef.current
    if (!floatingEnabled || !commentOverlay || !view) return

    const flushPointer = () => {
      pointerFrameRef.current = null
      const point = pointerPointRef.current
      if (!point) return
      const next = hitTestFloatingIssues(view, issuesRef.current, point.x, point.y)
      const previous = hoveredIssueIdsRef.current
      for (const issueId of previous) {
        if (!next.includes(issueId)) commentOverlay.leaveAnchor(issueId)
      }
      for (const issueId of next) {
        if (!previous.includes(issueId)) {
          commentOverlay.enterAnchor(issueId, point.y)
        }
      }
      hoveredIssueIdsRef.current = next
    }

    const onPointerMove = (event: PointerEvent) => {
      pointerPointRef.current = { x: event.clientX, y: event.clientY }
      cancelCommentFrame(pointerFrameRef.current)
      pointerFrameRef.current = requestCommentFrame(flushPointer)
    }
    const onPointerLeave = () => {
      cancelCommentFrame(pointerFrameRef.current)
      pointerFrameRef.current = null
      pointerPointRef.current = null
      for (const issueId of hoveredIssueIdsRef.current) {
        commentOverlay.leaveAnchor(issueId)
      }
      hoveredIssueIdsRef.current = []
    }

    view.dom.addEventListener('pointermove', onPointerMove)
    view.dom.addEventListener('pointerleave', onPointerLeave)
    return () => {
      view.dom.removeEventListener('pointermove', onPointerMove)
      view.dom.removeEventListener('pointerleave', onPointerLeave)
      onPointerLeave()
    }
  }, [commentOverlay, floatingEnabled])

  // Scroll-to-issue.
  useEffect(() => {
    if (!scrollRequest) return
    if (servedNonceRef.current === scrollRequest.nonce) return
    const view = viewRef.current
    if (!view) return
    servedNonceRef.current = scrollRequest.nonce
    const issue = issues.find((i) => i.id === scrollRequest.issueId)
    if (floatingEnabled) {
      if (issue) scrollIssueLocally(view, issue)
      return
    }
    const slot = view.dom.querySelector<HTMLElement>(
      `.aw-cm-issue-card-slot[data-issue-id="${cssEscape(scrollRequest.issueId)}"]`,
    )
    if (slot) {
      const owner = view.dom.closest<HTMLElement>('.aw-section-canvas')
      if (owner) centerElementLocally(owner, slot, 'vertical')
      return
    }
    // Fallback: scroll to first decoration matching that issue's anchor line.
    if (!issue) return
    const docLen = view.state.doc.length
    const lines = view.state.doc.lines
    const line = Math.min(Math.max(1, issue.anchor.line ?? 1), lines)
    const pos = view.state.doc.line(line).from
    view.dispatch({
      effects: EditorView.scrollIntoView(Math.min(pos, docLen), { y: 'center' }),
    })
  }, [floatingEnabled, scrollRequest?.nonce, scrollRequest?.issueId, issues])

  // Legacy streamRegion highlight — suppressed while a rewrite target is live
  // so the old plain mark never coexists with the cover/reveal surface.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: setStreamRegionEffect.of(
        rewriteTarget ? null : (streamRegion ?? null),
      ),
    })
  }, [streamRegion?.from, streamRegion?.to, rewriteTarget?.slot.streamId, rewriteTarget])

  // Rewrite decorations: one baseline-localised cover per effective change,
  // plus exactly one shared toolbar for the session.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (
      !rewriteTarget ||
      rewriteTarget.slot.changes.length === 0 ||
      !changesMatchBaseline(value, rewriteTarget.slot.changes)
    ) {
      view.dispatch({ effects: setRewriteDecoEffect.of(null) })
      setRewriteSlots(null)
      return
    }
    const { slot } = rewriteTarget
    view.dispatch({
      effects: setRewriteDecoEffect.of({
        streamId: slot.streamId,
        changes: slot.changes.map((change) => ({
          changeId: change.id,
          from: change.from,
          to: change.to,
        })),
      }),
    })
    setRewriteSlots(collectRewriteSlots(view, slot.streamId))
  }, [rewriteTarget, value])

  // Shared-toolbar height changes must remeasure. Each cover owns the same
  // request in RewriteChangePortal so independent reveals remain measured.
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || !rewriteSlots) return
    view.requestMeasure()
  }, [
    rewriteSlots,
    rewriteTarget?.slot.phase,
    rewriteTarget?.slot.charCount,
    rewriteTarget?.slot.view,
  ])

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
      {rewriteTarget && rewriteSlots?.covers.map(({ changeId, el }) => {
        const change = rewriteTarget.slot.changes.find(
          (candidate) => candidate.id === changeId,
        )
        if (!change) return null
        const sessionId = rewriteTarget.slot.sessionId || rewriteTarget.slot.streamId
        return (
          <RewriteChangePortal
            key={`${sessionId}:change:${change.id}`}
            target={rewriteTarget}
            change={change}
            host={el}
            editorView={viewRef.current}
          />
        )
      })}
      {rewriteTarget && rewriteSlots?.toolbarEl &&
        createPortal(
          <>
            <SectionRewriteToolbar
              phase={rewriteTarget.slot.phase}
              charCount={rewriteTarget.slot.charCount}
              error={rewriteTarget.slot.error}
              view={rewriteTarget.slot.view}
              onToggleView={rewriteTarget.onToggleView}
              onAccept={rewriteTarget.onAccept}
              onRestore={rewriteTarget.onRestore}
              onStop={rewriteTarget.onStop}
              onRetry={rewriteTarget.onRetry}
              acceptDisabled={rewriteTarget.slot.acceptDisabled}
            />
            <span
              className="aw-sr-only"
              aria-live="polite"
              aria-atomic="true"
              data-rewrite-live="true"
            >
              {liveMessage}
            </span>
          </>,
          rewriteSlots.toolbarEl,
          `rw-toolbar:${rewriteTarget.slot.streamId}`,
        )}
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

function isFloatingCommentEligible(issue: MarkerIssue): boolean {
  return (
    issue.anchor.matchQuality !== 'none' &&
    typeof issue.anchor.charStart === 'number' &&
    typeof issue.anchor.charEnd === 'number' &&
    issue.anchor.charEnd > issue.anchor.charStart
  )
}

function collectFloatingCommentFragments(
  view: EditorView,
  issue: MarkerIssue,
): DOMRect[] {
  if (!isFloatingCommentEligible(issue)) return []
  const selector =
    `[data-comment-issue-id="${cssEscape(issue.id)}"]`
  const markRects = Array.from(
    view.dom.querySelectorAll<HTMLElement>(selector),
  ).flatMap((element) => Array.from(element.getClientRects()))
  if (markRects.length > 0) return markRects

  // Live-preview tables replace their source ranges, so CM6 mark spans are
  // intentionally absent. Resolve the issue line to the existing rendered
  // row/wrapper without inserting any comment widget into the table.
  const doc = view.state.doc
  const offset = clamp(issue.anchor.charStart ?? 0, 0, doc.length)
  const issueLine = issue.anchor.line ?? doc.lineAt(offset).number
  const table = Array.from(
    view.dom.querySelectorAll<HTMLElement>(
      '.cm-lp-table-wrap[data-source-start-line][data-source-end-line]',
    ),
  ).find((element) => {
    const start = Number(element.dataset.sourceStartLine)
    const end = Number(element.dataset.sourceEndLine)
    return Number.isFinite(start) && Number.isFinite(end) &&
      issueLine >= start && issueLine <= end
  })
  if (!table) return []
  const row = table.querySelector<HTMLElement>(
    `[data-source-line="${issueLine}"]`,
  )
  const target = row ?? table
  return Array.from(target.getClientRects())
}

function hitTestFloatingIssues(
  view: EditorView,
  issues: readonly MarkerIssue[],
  x: number,
  y: number,
): string[] {
  const hits: string[] = []
  for (const issue of issues) {
    if (!isFloatingCommentEligible(issue)) continue
    const hit = collectFloatingCommentFragments(view, issue).some(
      (rect) =>
        x >= rect.left &&
        x <= rect.right &&
        y >= rect.top &&
        y <= rect.bottom,
    )
    if (hit) hits.push(issue.id)
  }
  return hits
}

function scrollIssueLocally(view: EditorView, issue: MarkerIssue): void {
  const owner = view.dom.closest<HTMLElement>('.aw-section-canvas')
  if (!owner || !isFloatingCommentEligible(issue)) return
  const ownerRect = owner.getBoundingClientRect()
  const fragments = collectFloatingCommentFragments(view, issue)
  let delta = 0
  if (fragments.length > 0) {
    const target = fragments.at(-1)!
    const topLimit = ownerRect.top + 12
    const bottomLimit = ownerRect.bottom - 12
    if (target.top < topLimit) {
      delta = target.top - topLimit
    } else if (target.bottom > bottomLimit) {
      delta = target.bottom - bottomLimit
    }
  } else {
    const pos = clamp(issue.anchor.charStart ?? 0, 0, view.state.doc.length)
    const block = view.lineBlockAt(pos)
    const targetY = view.documentTop + block.top + block.height / 2
    delta = targetY - (ownerRect.top + ownerRect.height / 2)
  }
  if (delta !== 0) {
    const maxScroll = Math.max(0, owner.scrollHeight - owner.clientHeight)
    owner.scrollTop = clamp(owner.scrollTop + delta, 0, maxScroll)
    view.requestMeasure()
  }
}

const CAMERA_IDLE_MS = 1000

function isModifierOnlyKey(event: KeyboardEvent): boolean {
  return (
    event.key === 'Shift' ||
    event.key === 'Control' ||
    event.key === 'Alt' ||
    event.key === 'Meta'
  )
}

/** Center a baseline-localised change range inside the owning section canvas. */
function scrollChangeRangeLocally(
  view: EditorView,
  change: SectionRevisionChange,
): void {
  const owner = view.dom.closest<HTMLElement>('.aw-section-canvas')
  if (!owner) return
  const ownerRect = owner.getBoundingClientRect()
  const docLen = view.state.doc.length
  const from = clamp(change.from, 0, docLen)
  const to = clamp(change.to, from, docLen)
  const start = view.coordsAtPos(from)
  const end = view.coordsAtPos(to)
  let delta = 0
  if (start && end) {
    const midY = (start.top + end.bottom) / 2
    delta = midY - (ownerRect.top + ownerRect.height / 2)
  } else {
    const block = view.lineBlockAt(from)
    const targetY = view.documentTop + block.top + block.height / 2
    delta = targetY - (ownerRect.top + ownerRect.height / 2)
  }
  if (Math.abs(delta) < 0.5) return
  const maxScroll = Math.max(0, owner.scrollHeight - owner.clientHeight)
  owner.scrollTop = clamp(owner.scrollTop + delta, 0, maxScroll)
  view.requestMeasure()
}

function requestCommentFrame(callback: FrameRequestCallback): number {
  if (typeof window.requestAnimationFrame === 'function') {
    return window.requestAnimationFrame(callback)
  }
  return window.setTimeout(() => callback(performance.now()), 0)
}

function cancelCommentFrame(frame: number | null): void {
  if (frame === null) return
  if (typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(frame)
  } else {
    window.clearTimeout(frame)
  }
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
