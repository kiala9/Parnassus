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
  /** Used by TableWidget.eq() to skip toDOM() when the table is
   *  byte-identical between updates. */
  signature: string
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
    out.push({
      startLine: l,
      endLine,
      startPos: headerLine.from,
      endPos,
      header,
      alignments,
      body,
      hasSeparator,
      signature: JSON.stringify([header, alignments, body]),
    })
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
 * Editable pipe-table widget. Cells are contentEditable; the keydown
 * handler manages Tab / Shift+Tab / Enter / Escape navigation; a
 * commit pass collects every cell's text and dispatches a single
 * change against the table's source range whenever the user has
 * actually changed something. The commit lookup re-runs findTableBlocks
 * against the CURRENT doc so it survives position shifts (other edits
 * elsewhere in the doc).
 */
class TableWidget extends WidgetType {
  constructor(readonly table: ParsedTable) {
    super()
  }

  override eq(other: TableWidget): boolean {
    return other.table.signature === this.table.signature
  }

  override ignoreEvent(): boolean {
    // Let mouse + key events reach the contentEditable cells. The
    // table-level keydown handler that follows calls stopPropagation
    // on the keys it owns so CM6 doesn't double-handle Tab / Enter.
    return false
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-lp-table-wrap'
    const table = this.buildTableEl(view)
    wrap.appendChild(table)
    return wrap
  }

  private buildTableEl(view: EditorView): HTMLTableElement {
    const table = document.createElement('table')
    table.className = 'cm-lp-table cm-lp-table-editable'
    const thead = document.createElement('thead')
    const trh = document.createElement('tr')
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
      // Focus moved to another cell in the same widget — let the
      // keydown handler decide whether to commit so we don't dispatch
      // mid-navigation.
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
    el.dataset.row = String(row)
    el.dataset.col = String(col)
    el.textContent = text
    const align = this.table.alignments[col]
    if (align) el.style.textAlign = align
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
      this.commitAndMoveFocus(view, tableEl, row, col + dir)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      this.commitAndMoveFocus(view, tableEl, row + 1, col)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cell.blur()
      view.focus()
      return
    }
  }

  private commitAndMoveFocus(
    view: EditorView,
    tableEl: HTMLTableElement,
    nextRow: number,
    nextCol: number,
  ): void {
    // Commit current cell DOM to doc. If dispatch landed, the widget
    // DOM is rebuilt synchronously and our tableEl reference goes stale.
    const dispatched = this.commit(view, tableEl)
    if (!dispatched) {
      const next = tableEl.querySelector<HTMLElement>(
        `[data-row="${nextRow}"][data-col="${nextCol}"]`,
      )
      next?.focus()
      return
    }
    // Find the freshly-rendered widget DOM and focus the equivalent cell.
    const wraps = view.dom.querySelectorAll<HTMLElement>('.cm-lp-table-wrap')
    for (const w of Array.from(wraps)) {
      const next = w.querySelector<HTMLElement>(
        `[data-row="${nextRow}"][data-col="${nextCol}"]`,
      )
      if (next) {
        next.focus()
        return
      }
    }
  }

  /**
   * Capture every cell's current text out of the rendered DOM, rebuild
   * pipe-source text, and dispatch a single replacement over the
   * table's CURRENT source range. Returns true when a transaction was
   * actually dispatched (i.e. content changed). Re-parsing the doc to
   * find the table by signature avoids stale-offset bugs if anything
   * earlier in the doc has shifted since this widget instance was built.
   */
  private commit(view: EditorView, tableEl: HTMLElement): boolean {
    const tables = findTableBlocks(view.state.doc)
    const match = tables.find((t) => t.signature === this.table.signature)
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
 * a StateField. The widget is rendered for every detected table
 * unconditionally; cell-level editing now happens inside the rendered
 * <table> via contentEditable, so we no longer need a cursor-position
 * "drop the widget to expose raw pipes" escape hatch.
 */
function buildBlockDecorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const tables = findTableBlocks(state.doc)
  for (const t of tables) {
    builder.add(
      t.startPos,
      t.endPos,
      Decoration.replace({ widget: new TableWidget(t), block: true }),
    )
  }
  return builder.finish()
}

const livePreviewBlocksField = StateField.define<DecorationSet>({
  create: (state) => buildBlockDecorations(state),
  update(deco, tr) {
    if (!tr.docChanged) return deco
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
