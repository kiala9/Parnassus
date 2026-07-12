import {
  ViewPlugin,
  Decoration,
  DecorationSet,
  EditorView,
  ViewUpdate,
  WidgetType,
} from '@codemirror/view'
import {
  RangeSetBuilder,
  StateField,
  type EditorState,
  type Text,
} from '@codemirror/state'

type CellAlignment = 'left' | 'center' | 'right' | null

interface ParsedTable {
  startLine: number
  endLine: number
  startPos: number
  endPos: number
  header: string[]
  alignments: CellAlignment[]
  body: string[][]
  /** True when the source had a real GFM separator row. When we
   *  serialize back after an edit we honor this so streaming-style
   *  no-sep tables don't suddenly grow one. */
  hasSeparator: boolean
  /** 0-based ordinal of this table in the doc. Used by TableWidget.eq()
   *  as a content-independent identity, so commits (which mutate cell
   *  text) don't force CM6 to rebuild the table DOM and lose focus. */
  index: number
}

/**
 * Effective column count = the widest of the header and any body row.
 * TableWidget.eq() keys on THIS rather than raw header.length: a commit on a
 * ragged table pads the header out to this width (serializeTable), so keying on
 * header.length alone would read a same-table commit as a shape change and
 * force a focus-dropping rebuild. findTableBlocks normalizes parsed tables to
 * this width up front (so the two are equal there); computing it defensively
 * keeps eq() correct for any transient/unnormalized widget too.
 */
function effectiveColCount(t: ParsedTable): number {
  return Math.max(t.header.length, ...t.body.map((r) => r.length))
}

function isPipeRow(text: string): boolean {
  const t = text.trimStart()
  return t.startsWith('|') && t.indexOf('|', 1) !== -1
}

function isSeparatorRow(text: string): boolean {
  return /^\s*\|\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(text)
}

function splitPipeCells(text: string): string[] {
  let t = text.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|')) t = t.slice(0, -1)
  return t.split('|').map((c) => c.trim())
}

function parseAlignment(sepCell: string): CellAlignment {
  const c = sepCell.trim()
  const startsColon = c.startsWith(':')
  const endsColon = c.endsWith(':')
  if (startsColon && endsColon) return 'center'
  if (endsColon) return 'right'
  if (startsColon) return 'left'
  return null
}

/**
 * Pre-pass over the doc to discover contiguous pipe-table blocks. A
 * block is >=2 consecutive lines that all start with `|`. The second
 * line is treated as a GFM separator when it matches the separator
 * regex (then column alignments are read from it); otherwise it's a
 * regular body row and alignments default to null (left). Returns
 * offsets so callers can drop a single block-replace widget over the
 * entire range and skip per-line decoration on the rows inside it.
 *
 * Streaming model output sometimes omits the separator row entirely
 * (or emits it late), so requiring it would leave those tables as raw
 * pipe rows until the user reloads. We accept either shape and only
 * gate on "two or more consecutive pipe rows".
 */
function findTableBlocks(doc: Text): ParsedTable[] {
  const out: ParsedTable[] = []
  const lineCount = doc.lines
  let l = 1
  let tableIndex = 0
  while (l <= lineCount) {
    const headerLine = doc.line(l)
    if (!isPipeRow(headerLine.text) || l + 1 > lineCount) {
      l++
      continue
    }
    const secondText = doc.line(l + 1).text
    const hasSeparator = isSeparatorRow(secondText)
    if (!hasSeparator && !isPipeRow(secondText)) {
      l++
      continue
    }
    const header = splitPipeCells(headerLine.text)
    let alignments: CellAlignment[]
    let bodyStart: number
    if (hasSeparator) {
      const sepCells = splitPipeCells(secondText)
      alignments = sepCells.map(parseAlignment)
      bodyStart = l + 2
    } else {
      alignments = header.map(() => null)
      bodyStart = l + 1
    }
    let endLine = bodyStart - 1
    for (let m = bodyStart; m <= lineCount; m++) {
      const t = doc.line(m).text
      if (!isPipeRow(t)) break
      endLine = m
    }
    const body: string[][] = []
    for (let m = bodyStart; m <= endLine; m++) {
      body.push(splitPipeCells(doc.line(m).text))
    }
    const endPos = doc.line(endLine).to
    // Normalize to a rectangular shape: pad the header, the alignment row, and
    // every body row out to the widest column count. Streaming model output
    // often emits a body row with more columns than the header; leaving it
    // ragged makes the first cell commit grow header.length (serializeTable
    // pads it), which would make eq() see a phantom shape change and rebuild
    // the table mid-edit, dropping focus.
    const width = Math.max(
      header.length,
      alignments.length,
      ...body.map((r) => r.length),
    )
    while (header.length < width) header.push('')
    while (alignments.length < width) alignments.push(null)
    for (const row of body) {
      while (row.length < width) row.push('')
    }
    out.push({
      startLine: l,
      endLine,
      startPos: headerLine.from,
      endPos,
      header,
      alignments,
      body,
      hasSeparator,
      index: tableIndex,
    })
    tableIndex++
    l = endLine + 1
  }
  return out
}

function alignmentToken(a: CellAlignment): string {
  if (a === 'center') return ':---:'
  if (a === 'right') return '---:'
  if (a === 'left') return ':---'
  return '---'
}

/**
 * Reconstruct canonical pipe-table source from header + body cells. The
 * separator row is included only if the original ParsedTable had one,
 * so a streaming-style no-sep table doesn't get rewritten into a
 * canonical form on the user's first cell edit.
 */
function serializeTable(
  header: string[],
  alignments: CellAlignment[],
  body: string[][],
  hasSeparator: boolean,
): string {
  const colCount = Math.max(header.length, ...body.map((r) => r.length))
  const padHeader = [...header]
  while (padHeader.length < colCount) padHeader.push('')
  const lines: string[] = []
  lines.push('| ' + padHeader.map((c) => c.trim()).join(' | ') + ' |')
  if (hasSeparator) {
    const padAlign = [...alignments]
    while (padAlign.length < colCount) padAlign.push(null)
    lines.push('| ' + padAlign.map(alignmentToken).join(' | ') + ' |')
  }
  for (const row of body) {
    const padded = [...row]
    while (padded.length < colCount) padded.push('')
    lines.push('| ' + padded.map((c) => c.trim()).join(' | ') + ' |')
  }
  return lines.join('\n')
}

/**
 * Collect the current cell values out of a rendered TableWidget DOM
 * sub-tree. Each <th>/<td> we emit has data-row / data-col attrs, so we
 * can rebuild the header + body matrices irrespective of how the user
 * rearranged focus. Returns null when the DOM no longer looks like one
 * of our widgets (defensive — shouldn't happen, but cheap).
 */
function readCellsFromDom(tableEl: HTMLElement): { header: string[]; body: string[][] } | null {
  const headerCells = Array.from(
    tableEl.querySelectorAll<HTMLElement>('thead [data-row="0"]'),
  )
  if (headerCells.length === 0) return null
  const header = headerCells
    .slice()
    .sort((a, b) => Number(a.dataset.col) - Number(b.dataset.col))
    .map((c) => c.textContent ?? '')
  const bodyByRow = new Map<number, HTMLElement[]>()
  for (const td of Array.from(
    tableEl.querySelectorAll<HTMLElement>('tbody [data-row]'),
  )) {
    const r = Number(td.dataset.row)
    const arr = bodyByRow.get(r) ?? []
    arr.push(td)
    bodyByRow.set(r, arr)
  }
  const body: string[][] = []
  for (const [, cells] of Array.from(bodyByRow.entries()).sort(
    ([a], [b]) => a - b,
  )) {
    body.push(
      cells
        .sort((a, b) => Number(a.dataset.col) - Number(b.dataset.col))
        .map((c) => c.textContent ?? ''),
    )
  }
  return { header, body }
}

/**
 * Pipe-table widget. Two visual modes share one class so eq() can fall
 * back to "same logical table" identity (content-independent) across
 * commits — that way eq() returns true for a same-shape commit and CM6
 * reuses the existing DOM (without ever calling updateDOM), so focus /
 * hover ring / edit border survive every keystroke commit.
 *
 * - editable=true: cells are contentEditable, keydown owns Tab /
 *   Shift+Tab / Enter / Escape navigation, focusout-out-of-table
 *   commits cell text back into the CM6 doc. Tab/Enter navigate
 *   WITHOUT committing so the doc only mutates when the user actually
 *   leaves the table, eliminating mid-edit widget rebuilds.
 * - editable=false: plain rendered table, no editing affordances. The
 *   read-only/annotation-only render path goes here.
 */
class TableWidget extends WidgetType {
  constructor(readonly table: ParsedTable, readonly cellsEditable: boolean) {
    super()
  }

  override eq(other: TableWidget): boolean {
    // Content-independent identity: same ordinal position in the doc, same
    // editability, same effective shape (column width + row count). Cell text
    // differences are NOT a rebuild trigger — that's the whole point. For
    // matching widgets eq() returns true, so CM6 reuses the DOM as-is (it never
    // calls updateDOM) and the contentEditable cells keep the user's typed
    // text. Width is the EFFECTIVE column count (see effectiveColCount) so a
    // commit that pads a ragged header doesn't read as a shape change.
    return (
      this.cellsEditable === other.cellsEditable &&
      this.table.index === other.table.index &&
      effectiveColCount(this.table) === effectiveColCount(other.table) &&
      this.table.body.length === other.table.body.length
    )
  }

  override updateDOM(): boolean {
    // updateDOM is only ever called when eq() returned false — i.e. the
    // table's editability, ordinal index, or shape genuinely changed (e.g.
    // the user hits the edit pencil and cellsEditable flips false→true). In
    // every such case the DOM MUST be rebuilt so cells gain/lose their
    // contentEditable attribute + edit listeners, so we decline the in-place
    // update and let CM6 redraw via toDOM().
    //
    // Returning true here was the dead-cell bug: CM6 kept the stale
    // read-only DOM after the edit toggle, so cells never became editable.
    // The no-flicker DOM reuse during plain cell commits is handled entirely
    // by eq() (same shape + same editability → eq() true → CM6 reuses the
    // element WITHOUT calling updateDOM), so returning false costs nothing
    // during editing.
    return false
  }

  override ignoreEvent(): boolean {
    // Return true (the WidgetType default) so CM6 treats events inside the
    // table as NOT belonging to the editor. CM6 walks from event.target up to
    // contentDOM and, the moment it finds a widget whose ignoreEvent() is true,
    // skips its OWN handler for that event (see @codemirror/view, the
    // "eventBelongsToEditor" guard). Our cells are contentEditable and fully
    // self-managed — the browser owns caret placement / typing and we commit on
    // focusout — so CM6 must NOT also act on those events.
    //
    // Returning false was the focus-fight bug: CM6 handled mousedown inside a
    // cell, moved its own selection, and stole focus from the cell (cursor
    // flashed then vanished on click); arrow keys leaked to CM6 and jumped
    // focus. This stayed hidden until cells became editable at all.
    //
    // DOM events still reach the cells regardless — ignoreEvent only gates
    // CM6's handlers, never DOM delivery — so the table's own keydown / focusin
    // / focusout listeners (Tab/Enter/Escape nav, commit) keep working.
    return true
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-lp-table-wrap'
    wrap.dataset.sourceStartLine = String(this.table.startLine)
    wrap.dataset.sourceEndLine = String(this.table.endLine)
    const table = this.buildTableEl(view)
    wrap.appendChild(table)
    return wrap
  }

  private buildTableEl(view: EditorView): HTMLTableElement {
    const table = document.createElement('table')
    table.className = this.cellsEditable
      ? 'cm-lp-table cm-lp-table-editable'
      : 'cm-lp-table'
    const thead = document.createElement('thead')
    const trh = document.createElement('tr')
    trh.dataset.sourceLine = String(this.table.startLine)
    for (let i = 0; i < this.table.header.length; i++) {
      const th = document.createElement('th')
      this.prepareCell(th, 0, i, this.table.header[i] ?? '')
      trh.appendChild(th)
    }
    thead.appendChild(trh)
    table.appendChild(thead)
    const tbody = document.createElement('tbody')
    for (let r = 0; r < this.table.body.length; r++) {
      const tr = document.createElement('tr')
      tr.dataset.sourceLine = String(this.table.startLine + 2 + r)
      const row = this.table.body[r]!
      const cols = Math.max(row.length, this.table.header.length)
      for (let i = 0; i < cols; i++) {
        const td = document.createElement('td')
        this.prepareCell(td, r + 1, i, row[i] ?? '')
        tr.appendChild(td)
      }
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)

    if (!this.cellsEditable) return table

    table.addEventListener('focusin', (e) => {
      const cell = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-row]',
      )
      if (!cell) return
      cell.dataset.originalText = cell.textContent ?? ''
      cell.classList.add('cm-lp-table-cell-active')
    })

    table.addEventListener('focusout', (e) => {
      const cell = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-row]',
      )
      if (!cell) return
      cell.classList.remove('cm-lp-table-cell-active')
      const next = (e as FocusEvent).relatedTarget as Element | null
      // Focus moved to another cell in the same widget — Tab/Enter
      // navigation owns this case and intentionally does NOT commit,
      // so the doc only mutates when the user actually leaves the
      // table (eliminating BUG B: mid-edit widget rebuild flicker).
      if (next && table.contains(next)) return
      this.commit(view, table)
    })

    table.addEventListener('keydown', (e) =>
      this.handleKeydown(e as KeyboardEvent, view, table),
    )

    return table
  }

  private prepareCell(
    el: HTMLTableCellElement,
    row: number,
    col: number,
    text: string,
  ): void {
    el.dataset.row = String(row)
    el.dataset.col = String(col)
    el.textContent = text
    const align = this.table.alignments[col]
    if (align) el.style.textAlign = align
    if (!this.cellsEditable) return
    // Use setAttribute so the underlying HTML reflects `contenteditable="true"`
    // even under jsdom (where the IDL setter doesn't always project onto
    // the attribute). Real browsers behave identically either way.
    el.setAttribute('contenteditable', 'true')
    el.spellcheck = false
    // tabindex=-1 keeps the cell out of the natural Tab order (we own
    // Tab navigation via the keydown handler) but makes it
    // programmatically focusable — necessary in jsdom, which won't
    // focus a bare contentEditable element on .focus().
    el.tabIndex = -1
  }

  private handleKeydown(
    e: KeyboardEvent,
    view: EditorView,
    tableEl: HTMLTableElement,
  ): void {
    const cell = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-row]',
    )
    if (!cell) return
    const row = Number(cell.dataset.row)
    const col = Number(cell.dataset.col)

    if (e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      const dir = e.shiftKey ? -1 : 1
      this.focusCell(tableEl, row, col + dir)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      this.focusCell(tableEl, row + 1, col)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      // Revert in-progress edit so focusout's commit sees no diff and
      // no-ops. Without this, Escape would commit whatever was typed,
      // contradicting the "cancel" user model.
      const original = cell.dataset.originalText ?? ''
      if (cell.textContent !== original) cell.textContent = original
      cell.blur()
      view.focus()
      return
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      // Header row guard — never let column headers empty out via
      // raw keystrokes (contentEditable would happily wipe them). Body
      // cells are unconstrained: an empty body cell is legal markdown.
      if (row !== 0) return
      const text = cell.textContent ?? ''
      const sel = cell.ownerDocument.defaultView?.getSelection?.()
      const selText = sel ? sel.toString() : ''
      const wholeCellSelected = selText.length > 0 && selText.length >= text.length
      const wouldEmpty = text.length <= 1 || wholeCellSelected
      if (wouldEmpty) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
  }

  private focusCell(
    tableEl: HTMLTableElement,
    nextRow: number,
    nextCol: number,
  ): void {
    const next = tableEl.querySelector<HTMLElement>(
      `[data-row="${nextRow}"][data-col="${nextCol}"]`,
    )
    next?.focus()
  }

  /**
   * Capture every cell's current text out of the rendered DOM, rebuild
   * pipe-source text, and dispatch a single replacement over the
   * table's CURRENT source range. Returns true when a transaction was
   * actually dispatched. Re-parses the doc and locates the table by
   * `index` so the commit survives any offset shift from edits
   * elsewhere in the doc, without depending on cell content (which has
   * by definition just changed).
   */
  private commit(view: EditorView, tableEl: HTMLElement): boolean {
    const tables = findTableBlocks(view.state.doc)
    const match = tables.find((t) => t.index === this.table.index)
    if (!match) return false
    const cells = readCellsFromDom(tableEl)
    if (!cells) return false
    const newText = serializeTable(
      cells.header,
      match.alignments,
      cells.body,
      match.hasSeparator,
    )
    const currentText = view.state.doc.sliceString(match.startPos, match.endPos)
    if (newText === currentText) return false
    view.dispatch({
      changes: { from: match.startPos, to: match.endPos, insert: newText },
    })
    return true
  }
}

// Exported for direct test access (view.plugin(livePreviewViewPlugin)).
// Production callers should use the bundled `livePreviewPlugin` below
// which also wires the StateField for block decorations.
export const livePreviewViewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view)
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet) {
        this.decorations = buildDecorations(update.view)
      }
    }
  },
  { decorations: v => v.decorations }
)

/**
 * Block decorations (e.g. the pipe-table widget) cannot be provided by
 * a ViewPlugin in CM6 — the view throws on render. They must come from
 * a StateField. Each detected table is unconditionally widget-replaced;
 * the widget itself adapts to the editor's read-only flag so the same
 * StateField serves both the annotation-only render and the editable
 * surface.
 */
function buildBlockDecorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const editable = !state.readOnly
  const tables = findTableBlocks(state.doc)
  for (const t of tables) {
    builder.add(
      t.startPos,
      t.endPos,
      Decoration.replace({
        widget: new TableWidget(t, editable),
        block: true,
      }),
    )
  }
  return builder.finish()
}

const livePreviewBlocksField = StateField.define<DecorationSet>({
  create: (state) => buildBlockDecorations(state),
  update(deco, tr) {
    // Rebuild on doc change OR when the editor's read-only flag flips
    // (e.g. user clicks the edit pencil — widgets need new editable
    // affordances). Other transactions leave the decoration set alone.
    if (!tr.docChanged && tr.startState.readOnly === tr.state.readOnly) {
      return deco
    }
    return buildBlockDecorations(tr.state)
  },
  provide: (f) => EditorView.decorations.from(f),
})

/**
 * Bundle the ViewPlugin (inline/line decorations: headings, bold,
 * italic, strike, list-marker, paragraph) with the StateField (block
 * decorations: editable pipe-table widget) so SectionAnnotationEditor
 * can just add `livePreviewPlugin` to its extensions array.
 */
export const livePreviewPlugin = [livePreviewViewPlugin, livePreviewBlocksField]

function buildDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const head = view.state.selection.main.head
  const cursorLine = view.state.doc.lineAt(head).number

  const decorations: Array<{from: number, to: number, dec: Decoration}> = []

  // Every detected table is widget-replaced unconditionally now — its
  // rows must be skipped here so we don't try to layer per-line classes
  // on top of a block-replace (CM6 would throw on overlapping ranges).
  const tableBlocks = findTableBlocks(view.state.doc)
  const linesInActiveTables = new Set<number>()
  for (const t of tableBlocks) {
    for (let m = t.startLine; m <= t.endLine; m++) {
      linesInActiveTables.add(m)
    }
  }

  for (let { from, to } of view.visibleRanges) {
    const startLine = view.state.doc.lineAt(from).number
    const endLine = view.state.doc.lineAt(to).number

    for (let l = startLine; l <= endLine; l++) {
      if (linesInActiveTables.has(l)) continue

      const line = view.state.doc.line(l)
      const text = line.text

      const trimmed = text.trimStart()
      const isPipeRow =
        trimmed.startsWith('|') &&
        trimmed.indexOf('|', 1) !== -1
      if (isPipeRow) {
        // Stray pipe row that didn't make it into a multi-row table
        // (single isolated row, prose containing a `|`, etc.) — still
        // tag it with cm-lp-table-row so the user has some visual cue
        // that it would parse as a row if extended.
        const isSeparator = /^\s*\|\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(
          text,
        )
        const cls = isSeparator
          ? 'cm-lp-table-row cm-lp-table-separator'
          : 'cm-lp-table-row'
        decorations.push({
          from: line.from,
          to: line.from,
          dec: Decoration.line({ class: cls }),
        })
        continue
      }

      // Paragraph detection: a "paragraph line" is anything that isn't a
      // heading / list item / quote / horizontal rule. CSS scoped to
      // .aw-section-annotation applies a 2em first-line indent matching
      // Chinese prose conventions; nested CM6 instances inside form
      // editors don't host this CSS, so the same class on those lines
      // is inert. Applied regardless of cursor-line so the layout doesn't
      // bounce when the user moves the caret onto a paragraph.
      if (trimmed.length > 0) {
        const isHeading = /^#{1,6}\s+/.test(trimmed)
        const isList =
          /^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)
        const isQuote = /^>\s?/.test(trimmed)
        const isHr = /^[-*_]{3,}\s*$/.test(trimmed)
        if (!isHeading && !isList && !isQuote && !isHr) {
          decorations.push({
            from: line.from,
            to: line.from,
            dec: Decoration.line({ class: 'cm-lp-paragraph' }),
          })
        }
      }

      if (l === cursorLine) continue

      // Headings
      const headingMatch = text.match(/^(#{1,6})\s+(.*)$/)
      if (headingMatch) {
        const hashes = headingMatch[1]!
        const level = Math.min(hashes.length, 3) // We only style 1-3 in CSS for now
        decorations.push({ from: line.from, to: line.from + hashes.length + 1, dec: Decoration.replace({}) })
        decorations.push({ from: line.from + hashes.length + 1, to: line.to, dec: Decoration.mark({ class: `cm-lp-heading-${level}` }) })
        continue
      }

      // List Items
      const listMatch = text.match(/^(\s*)([-*+])\s+(.*)$/)
      if (listMatch) {
        const marker = listMatch[2]!
        const markerPos = line.from + listMatch[1]!.length
        decorations.push({ from: markerPos, to: markerPos + marker.length, dec: Decoration.mark({ class: 'cm-lp-list-marker' }) })
      }

      // Inline styles (bold, italic, strikethrough)
      let m
      const boldRegex = /\*\*(.*?)\*\*/g
      while ((m = boldRegex.exec(text)) !== null) {
        const matchStart = line.from + m.index
        const matchEnd = matchStart + m[0].length
        decorations.push({ from: matchStart, to: matchStart + 2, dec: Decoration.replace({}) })
        decorations.push({ from: matchStart + 2, to: matchEnd - 2, dec: Decoration.mark({ class: 'cm-lp-bold' }) })
        decorations.push({ from: matchEnd - 2, to: matchEnd, dec: Decoration.replace({}) })
      }

      const italicRegex = /(?<!\*)\*(?!\*)(.*?)(?<!\*)\*(?!\*)/g
      while ((m = italicRegex.exec(text)) !== null) {
        const matchStart = line.from + m.index
        const matchEnd = matchStart + m[0].length
        decorations.push({ from: matchStart, to: matchStart + 1, dec: Decoration.replace({}) })
        decorations.push({ from: matchStart + 1, to: matchEnd - 1, dec: Decoration.mark({ class: 'cm-lp-italic' }) })
        decorations.push({ from: matchEnd - 1, to: matchEnd, dec: Decoration.replace({}) })
      }

      const strikeRegex = /~~(.*?)~~/g
      while ((m = strikeRegex.exec(text)) !== null) {
        const matchStart = line.from + m.index
        const matchEnd = matchStart + m[0].length
        decorations.push({ from: matchStart, to: matchStart + 2, dec: Decoration.replace({}) })
        decorations.push({ from: matchStart + 2, to: matchEnd - 2, dec: Decoration.mark({ class: 'cm-lp-strike' }) })
        decorations.push({ from: matchEnd - 2, to: matchEnd, dec: Decoration.replace({}) })
      }
    }
  }

  // Sort by 'from' position as required by RangeSetBuilder
  decorations.sort((a, b) => a.from - b.from)

  for (const {from, to, dec} of decorations) {
    builder.add(from, to, dec)
  }

  return builder.finish()
}
