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
    // Require >=2 consecutive pipe rows. The second row counts whether
    // it's a true GFM separator or just another pipe-cell row.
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
      // No GFM separator: infer columns from the header row and let CSS
      // pick the default text alignment for every column.
      alignments = header.map(() => null)
      bodyStart = l + 1
    }
    // Collect contiguous body rows starting from bodyStart.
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
      signature: JSON.stringify([header, alignments, body]),
    })
    l = endLine + 1
  }
  return out
}

class TableWidget extends WidgetType {
  constructor(readonly table: ParsedTable) {
    super()
  }
  override eq(other: TableWidget): boolean {
    return other.table.signature === this.table.signature
  }
  override toDOM(): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-lp-table-wrap'
    const table = document.createElement('table')
    table.className = 'cm-lp-table'
    const thead = document.createElement('thead')
    const trh = document.createElement('tr')
    for (let i = 0; i < this.table.header.length; i++) {
      const th = document.createElement('th')
      th.textContent = this.table.header[i] ?? ''
      const align = this.table.alignments[i]
      if (align) th.style.textAlign = align
      trh.appendChild(th)
    }
    thead.appendChild(trh)
    table.appendChild(thead)
    const tbody = document.createElement('tbody')
    for (const row of this.table.body) {
      const tr = document.createElement('tr')
      const cols = Math.max(row.length, this.table.header.length)
      for (let i = 0; i < cols; i++) {
        const td = document.createElement('td')
        td.textContent = row[i] ?? ''
        const align = this.table.alignments[i]
        if (align) td.style.textAlign = align
        tr.appendChild(td)
      }
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)
    wrap.appendChild(table)
    return wrap
  }
  override ignoreEvent(): boolean {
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
 * a StateField. This field rebuilds on every selection or doc change
 * and emits a Decoration.replace({block:true, widget:TableWidget}) for
 * each table whose line range doesn't contain the cursor; tables under
 * the cursor fall through to the raw cm-lp-table-row line styling so
 * the user can edit cells in place.
 */
function buildBlockDecorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const head = state.selection.main.head
  const cursorLine = state.doc.lineAt(head).number
  const tables = findTableBlocks(state.doc)
  for (const t of tables) {
    if (cursorLine >= t.startLine && cursorLine <= t.endLine) continue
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
    if (!tr.docChanged && tr.startState.selection.eq(tr.state.selection)) {
      return deco
    }
    return buildBlockDecorations(tr.state)
  },
  provide: (f) => EditorView.decorations.from(f),
})

/**
 * Bundle the ViewPlugin (inline/line decorations: headings, bold,
 * italic, strike, list-marker, paragraph, table-row) with the
 * StateField (block decorations: pipe-table widget) so SectionAnnotation-
 * Editor can just add `livePreviewPlugin` to its extensions array.
 */
export const livePreviewPlugin = [livePreviewViewPlugin, livePreviewBlocksField]

function buildDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const head = view.state.selection.main.head
  const cursorLine = view.state.doc.lineAt(head).number

  // Syntax tokens to process
  // We apply mark decorations to style the text, and replace decorations to hide syntax tokens
  const decorations: Array<{from: number, to: number, dec: Decoration}> = []

  // Pre-pass: discover pipe-table blocks that the BlocksField is
  // currently replacing with a real <table> widget. ViewPlugin can't
  // emit block decorations directly (CM6 throws "Block decorations may
  // not be specified via plugins"), so the block-replace lives in the
  // separate livePreviewBlocksField StateField below. We still need the
  // line set here so we can skip per-line decoration on rows the widget
  // already hides.
  const tableBlocks = findTableBlocks(view.state.doc)
  const linesInActiveTables = new Set<number>()
  for (const t of tableBlocks) {
    if (cursorLine >= t.startLine && cursorLine <= t.endLine) continue
    for (let m = t.startLine; m <= t.endLine; m++) {
      linesInActiveTables.add(m)
    }
  }

  for (let { from, to } of view.visibleRanges) {
    const startLine = view.state.doc.lineAt(from).number
    const endLine = view.state.doc.lineAt(to).number

    for (let l = startLine; l <= endLine; l++) {
      // Skip per-line work for lines that an active table-widget already
      // replaces — adding decorations under a block replace would just
      // be wasted work (and RangeSetBuilder doesn't allow ranges that
      // straddle a block-replace boundary).
      if (linesInActiveTables.has(l)) continue

      const line = view.state.doc.line(l)
      const text = line.text

      // Pipe-table styling — applied independent of the cursor-skip
      // rule because a font shift on the cursor line would knock the
      // column alignment out of sync with the surrounding rows. A line
      // counts as a table row when it starts with `|` (after leading
      // whitespace) AND contains at least one more `|`. The separator
      // row gets an extra class so CSS can fade or under-line it.
      const trimmed = text.trimStart()
      const isPipeRow =
        trimmed.startsWith('|') &&
        trimmed.indexOf('|', 1) !== -1
      if (isPipeRow) {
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
        // Don't run any of the inline-token logic on table rows — bold/
        // italic regexes don't naturally appear in cell text and we don't
        // want to mangle column widths.
        continue
      }

      // Paragraph detection: a "paragraph line" is anything that isn't a
      // heading / list item / quote / horizontal rule (and isn't empty
      // or a pipe row — handled above). CSS scoped to .aw-section-
      // annotation applies a 2em first-line indent matching Chinese
      // prose conventions; nested CM6 instances inside form editors
      // don't host this CSS, so the same class on those lines is inert.
      // Applied regardless of cursor-line so the layout doesn't bounce
      // when the user moves the caret onto a paragraph.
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
