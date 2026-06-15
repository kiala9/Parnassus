import { ViewPlugin, Decoration, DecorationSet, EditorView, ViewUpdate } from '@codemirror/view'
import { RangeSetBuilder } from '@codemirror/state'

export const livePreviewPlugin = ViewPlugin.fromClass(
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

function buildDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const head = view.state.selection.main.head
  const cursorLine = view.state.doc.lineAt(head).number

  // Syntax tokens to process
  // We apply mark decorations to style the text, and replace decorations to hide syntax tokens
  const decorations: Array<{from: number, to: number, dec: Decoration}> = []

  for (let { from, to } of view.visibleRanges) {
    const startLine = view.state.doc.lineAt(from).number
    const endLine = view.state.doc.lineAt(to).number

    for (let l = startLine; l <= endLine; l++) {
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
