// @vitest-environment jsdom
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { livePreviewPlugin, livePreviewViewPlugin } from '../live-preview-plugin'

interface ClassSpec {
  spec?: { class?: string }
}

function collectClasses(view: EditorView): string[] {
  const plugin = view.plugin(livePreviewViewPlugin)
  if (!plugin) return []
  const out: string[] = []
  const iter = plugin.decorations.iter()
  while (iter.value) {
    const cls = (iter.value as ClassSpec).spec?.class
    if (cls) out.push(cls)
    iter.next()
  }
  return out
}

function mount(doc: string, cursorPos: number): { view: EditorView; host: HTMLElement } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const state = EditorState.create({
    doc,
    extensions: [EditorView.lineWrapping, livePreviewPlugin],
    selection: { anchor: cursorPos },
  })
  const view = new EditorView({ state, parent: host })
  return { view, host }
}

describe('livePreviewPlugin', () => {
  const mounted: Array<{ view: EditorView; host: HTMLElement }> = []
  afterEach(() => {
    for (const { view, host } of mounted.splice(0)) {
      view.destroy()
      host.remove()
    }
  })

  it('styles a heading on a non-cursor line', () => {
    const doc = ['## Heading 2', 'cursor line'].join('\n')
    const m = mount(doc, doc.length)
    mounted.push(m)
    expect(collectClasses(m.view)).toContain('cm-lp-heading-2')
  })

  it('styles bold + italic + strike on a non-cursor line', () => {
    const doc = [
      'Mix of **bold** and *italic* and ~~strike~~ text.',
      'cursor line',
    ].join('\n')
    const m = mount(doc, doc.length)
    mounted.push(m)
    const classes = collectClasses(m.view)
    expect(classes).toContain('cm-lp-bold')
    expect(classes).toContain('cm-lp-italic')
    expect(classes).toContain('cm-lp-strike')
  })

  it('marks a list bullet on a non-cursor line', () => {
    const doc = ['- list item', 'cursor line'].join('\n')
    const m = mount(doc, doc.length)
    mounted.push(m)
    expect(collectClasses(m.view)).toContain('cm-lp-list-marker')
  })

  it('does NOT decorate the cursor line itself (active line reveals syntax)', () => {
    // Cursor lands on the heading line — that line's syntax should be visible.
    const doc = ['## Heading on cursor', 'another line'].join('\n')
    const m = mount(doc, 5) // inside "## Heading on cursor"
    mounted.push(m)
    expect(collectClasses(m.view)).not.toContain('cm-lp-heading-2')
  })

  it('produces no syntax-token decorations for plain text', () => {
    // Plain prose triggers the paragraph line class (Chinese-prose 2em
    // indent) but should not pick up any inline-syntax decorations like
    // bold/italic/strike or heading/list markers.
    const doc = 'just some plain prose without any markdown syntax'
    const m = mount(doc, 0)
    mounted.push(m)
    const classes = collectClasses(m.view)
    expect(classes).not.toContain('cm-lp-bold')
    expect(classes).not.toContain('cm-lp-italic')
    expect(classes).not.toContain('cm-lp-strike')
    expect(classes).not.toContain('cm-lp-list-marker')
    expect(classes.some((c) => c.startsWith('cm-lp-heading-'))).toBe(false)
  })

  it('marks plain prose lines with the paragraph class for first-line indent', () => {
    const doc = ['plain paragraph one', '## heading break', 'plain paragraph two'].join('\n')
    // Cursor on heading line; both prose lines should be marked.
    const m = mount(doc, doc.indexOf('## heading'))
    mounted.push(m)
    const classes = collectClasses(m.view)
    expect(classes.filter((c) => c === 'cm-lp-paragraph').length).toBe(2)
  })

  it('replaces a pipe table with a block widget when cursor is outside', () => {
    const doc = [
      'leading prose',
      '| 字段 | 含义 |',
      '|------|------|',
      '| 林述 | 主角 |',
      '| 沈砚舟 | 反派 |',
      'trailing prose',
    ].join('\n')
    // Cursor on the leading prose so the table is "active" (widget-rendered).
    const m = mount(doc, 0)
    mounted.push(m)
    // Find the widget block inside the editor DOM and verify it renders a
    // <table> with the expected header + body cells.
    const tableEl = m.host.querySelector('.cm-lp-table')
    expect(tableEl).toBeTruthy()
    const ths = Array.from(tableEl!.querySelectorAll('th')).map((n) => n.textContent)
    expect(ths).toEqual(['字段', '含义'])
    const rows = Array.from(tableEl!.querySelectorAll('tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent),
    )
    expect(rows).toEqual([
      ['林述', '主角'],
      ['沈砚舟', '反派'],
    ])
  })

  it('keeps the table widget rendered even when the cursor sits on a table row', () => {
    // Obsidian-style: the widget is the editor. We don't drop back to raw
    // pipe source when the cursor lands inside the table — cells are
    // contentEditable and edits flow through the widget DOM directly.
    const doc = [
      'leading prose',
      '| 字段 | 含义 |',
      '|------|------|',
      '| 林述 | 主角 |',
    ].join('\n')
    const m = mount(doc, doc.indexOf('字段'))
    mounted.push(m)
    m.view.focus()
    expect(m.host.querySelector('.cm-lp-table')).toBeTruthy()
  })

  it('renders the table widget on cold mount when the table sits on line 1 (cursor at offset 0)', () => {
    // pendingHooks-style payload — the section IS the table, no prose
    // preamble. Widget renders regardless of cursor position.
    const doc = [
      '| 字段 | 含义 |',
      '|------|------|',
      '| 林述 | 主角 |',
      '| 沈砚舟 | 反派 |',
    ].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    expect(m.host.querySelector('.cm-lp-table')).toBeTruthy()
  })

  it('makes every header/body cell contentEditable with data-row / data-col attrs', () => {
    const doc = [
      '| h1 | h2 |',
      '|----|----|',
      '| a | b |',
      '| c | d |',
    ].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cells = Array.from(
      m.host.querySelectorAll<HTMLElement>('.cm-lp-table [data-row]'),
    )
    expect(cells.length).toBe(6) // 2 header + 4 body
    for (const c of cells) {
      // jsdom's HTMLElement.isContentEditable isn't reliable; check the
      // attribute directly.
      expect(c.getAttribute('contenteditable')).toBe('true')
      expect(c.getAttribute('data-row')).toMatch(/^\d+$/)
      expect(c.getAttribute('data-col')).toMatch(/^\d+$/)
    }
  })

  it('commits a cell edit back into the CM6 doc when focus leaves the table', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus()
    cellA.textContent = 'AAA'
    // Focus leaves the widget entirely — relatedTarget is null → commit fires.
    cellA.blur()
    expect(m.view.state.doc.toString()).toContain('| AAA | b |')
  })

  it('Tab moves focus to the next cell in the same row', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus()
    cellA.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
    )
    const cellB = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="1"]',
    )!
    expect(document.activeElement).toBe(cellB)
  })

  it('Shift+Tab moves focus to the previous cell', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cellB = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="1"]',
    )!
    cellB.focus()
    cellB.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
      }),
    )
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    expect(document.activeElement).toBe(cellA)
  })

  it('Enter moves focus to the same column on the next row', () => {
    const doc = [
      '| h1 | h2 |',
      '|----|----|',
      '| a | b |',
      '| c | d |',
    ].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus()
    cellA.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
    const cellC = m.host.querySelector<HTMLElement>(
      '[data-row="2"][data-col="0"]',
    )!
    expect(document.activeElement).toBe(cellC)
  })

  it('Escape blurs the active cell and returns focus to the editor contentDOM', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus()
    cellA.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    expect(document.activeElement).toBe(m.view.contentDOM)
  })

  it('preserves the no-separator format when round-tripping an edit', () => {
    // Streaming-style table with no GFM separator — committing an edit
    // shouldn't suddenly grow a separator row.
    const doc = ['| h1 | h2 |', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus()
    cellA.textContent = 'AAA'
    cellA.blur()
    const out = m.view.state.doc.toString()
    expect(out).toContain('| AAA | b |')
    // No separator row in the output either.
    expect(out).not.toMatch(/^\|\s*---/m)
  })

  it('keeps the GFM separator format when round-tripping an edit', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus()
    cellA.textContent = 'AAA'
    cellA.blur()
    const out = m.view.state.doc.toString()
    expect(out).toContain('| AAA | b |')
    expect(out).toMatch(/\|\s*---\s*\|\s*---\s*\|/)
  })

  it('renders a pipe table widget even when the GFM separator row is missing', () => {
    // Streaming model output sometimes omits the |---|---| separator;
    // the table widget should still fire as long as there are >=2
    // consecutive pipe rows.
    const doc = [
      'leading prose',
      '| 字段 | 含义 |',
      '| 林述 | 主角 |',
      '| 沈砚舟 | 反派 |',
      'trailing prose',
    ].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const tableEl = m.host.querySelector('.cm-lp-table')
    expect(tableEl).toBeTruthy()
    const ths = Array.from(tableEl!.querySelectorAll('th')).map((n) => n.textContent)
    expect(ths).toEqual(['字段', '含义'])
    const rows = Array.from(tableEl!.querySelectorAll('tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent),
    )
    expect(rows).toEqual([
      ['林述', '主角'],
      ['沈砚舟', '反派'],
    ])
    // No separator → no explicit textAlign should be set on any cell.
    const ths2 = Array.from(tableEl!.querySelectorAll('th')) as HTMLElement[]
    expect(ths2.every((th) => th.style.textAlign === '')).toBe(true)
  })

  it('does NOT widget-render an isolated single pipe row surrounded by prose', () => {
    // One pipe row alone shouldn't be promoted to a table — that would
    // mangle prose that happens to contain a pipe-style aside.
    const doc = [
      'first prose',
      '| solitary | row |',
      'next prose',
    ].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    expect(m.host.querySelector('.cm-lp-table')).toBeNull()
  })

  it('does NOT mark headings, list items, quotes, or hr lines as paragraphs', () => {
    const doc = [
      '## Heading 2',
      '- list item',
      '> quoted text',
      '---',
      'real paragraph',
    ].join('\n')
    // Cursor at the end so no line is treated as the cursor line.
    const m = mount(doc, doc.length)
    mounted.push(m)
    const classes = collectClasses(m.view)
    // Only one paragraph class — the real-paragraph line.
    expect(classes.filter((c) => c === 'cm-lp-paragraph').length).toBe(1)
  })

  // ── Read-only / editable surface ──────────────────────────────
  it('renders cells as non-editable when the editor state is read-only', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const state = EditorState.create({
      doc,
      extensions: [
        EditorView.lineWrapping,
        EditorState.readOnly.of(true),
        livePreviewPlugin,
      ],
    })
    const view = new EditorView({ state, parent: host })
    mounted.push({ view, host })
    const tableEl = host.querySelector('.cm-lp-table')!
    // BUG D: editable affordance class only when the editor is editable.
    expect(tableEl.classList.contains('cm-lp-table-editable')).toBe(false)
    const cells = Array.from(
      host.querySelectorAll<HTMLElement>('.cm-lp-table [data-row]'),
    )
    expect(cells.length).toBe(4)
    // BUG A: cells never become contentEditable when read-only.
    for (const c of cells) {
      expect(c.getAttribute('contenteditable')).toBeNull()
    }
  })

  // ── Editability toggle (annotation → edit) ────────────────────
  it('makes cells editable when the editor flips from read-only to editable', () => {
    // Mirrors SectionAnnotationEditor's edit pencil: a compartment holding
    // both EditorView.editable + EditorState.readOnly is reconfigured when
    // the user enters edit mode. Regression guard: TableWidget.updateDOM
    // used to return true unconditionally, so when eq() reported the
    // editability change CM6 kept the stale read-only DOM and the cells
    // never gained contenteditable — the table looked right but was inert.
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const editComp = new Compartment()
    const state = EditorState.create({
      doc,
      extensions: [
        EditorView.lineWrapping,
        editComp.of([
          EditorView.editable.of(false),
          EditorState.readOnly.of(true),
        ]),
        livePreviewPlugin,
      ],
    })
    const view = new EditorView({ state, parent: host })
    mounted.push({ view, host })

    // Annotation mode: cells are inert.
    let cells = Array.from(
      host.querySelectorAll<HTMLElement>('.cm-lp-table [data-row]'),
    )
    expect(cells.length).toBe(4)
    for (const c of cells) expect(c.getAttribute('contenteditable')).toBeNull()

    // Flip to edit mode (compartment reconfigure, exactly as the pencil does).
    view.dispatch({
      effects: editComp.reconfigure([
        EditorView.editable.of(true),
        EditorState.readOnly.of(false),
      ]),
    })

    // Edit mode: every cell must now be contentEditable + the affordance class present.
    cells = Array.from(
      host.querySelectorAll<HTMLElement>('.cm-lp-table [data-row]'),
    )
    expect(cells.length).toBe(4)
    for (const c of cells) {
      expect(c.getAttribute('contenteditable')).toBe('true')
    }
    expect(
      host.querySelector('.cm-lp-table')!.classList.contains(
        'cm-lp-table-editable',
      ),
    ).toBe(true)
  })

  // ── DOM identity preserved across commit (no edit-border flicker) ──
  it('preserves the table DOM element across a commit so focus + edit border survive', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const tableBefore = m.host.querySelector('.cm-lp-table')
    expect(tableBefore).toBeTruthy()
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus()
    cellA.textContent = 'AAA'
    cellA.blur() // focusout-out-of-table → commit() dispatches
    // BUG B: same <table> element after the state-field rebuild.
    // eq() ignores cell text, so a same-shape commit makes eq() return true
    // → CM6 reuses the DOM without ever calling updateDOM.
    const tableAfter = m.host.querySelector('.cm-lp-table')
    expect(tableAfter).toBe(tableBefore)
    // Commit still landed in the doc — DOM reuse doesn't mean a no-op.
    expect(m.view.state.doc.toString()).toContain('| AAA | b |')
  })

  // ── Editor selection change must not rebuild the table (focus guard) ──
  it('reuses the table DOM across an editor selection change (no rebuild on click)', () => {
    // Clicking a cell moves the CM6 selection. That must NOT rebuild the
    // table: a rebuild replaces the DOM and kills the cell's focus (the
    // "cursor flashes then vanishes" symptom). The StateField only rebuilds
    // on doc / readOnly change, so a pure selection change reuses the DOM.
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const tableBefore = m.host.querySelector('.cm-lp-table')
    expect(tableBefore).toBeTruthy()
    m.view.dispatch({ selection: { anchor: 1 } })
    expect(m.host.querySelector('.cm-lp-table')).toBe(tableBefore)
  })

  // ── Ragged table (body wider than header) must not rebuild on commit ──
  it('reuses the table DOM across a commit on a ragged table (body row wider than header)', () => {
    // Streaming model output can emit a body row with more columns than the
    // header. serializeTable pads the header to the widest column count on the
    // first commit; without rectangular normalization + an effective-colCount
    // eq(), that header growth reads as a shape change → toDOM → DOM replaced →
    // focus lost mid-edit. Regression guard.
    const doc = ['| a | b |', '|---|---|', '| 1 | 2 | 3 |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const tableBefore = m.host.querySelector('.cm-lp-table')
    expect(tableBefore).toBeTruthy()
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus()
    cellA.textContent = 'X'
    cellA.blur() // focusout-out-of-table → commit dispatches a doc change
    expect(m.host.querySelector('.cm-lp-table')).toBe(tableBefore) // DOM reused
    expect(m.view.state.doc.toString()).toContain('| X | 2 | 3 |')
  })

  // ── Header backspace guard ────────────────────────────────────
  it('prevents Backspace from emptying a length-1 header cell', () => {
    const doc = ['| h | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const headerCell = m.host.querySelector<HTMLElement>(
      '[data-row="0"][data-col="0"]',
    )!
    headerCell.focus()
    const ev = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    })
    headerCell.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('allows Backspace inside body cells (empty body cells are legal markdown)', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const bodyCell = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    bodyCell.focus()
    const ev = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    })
    bodyCell.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })

  // ── Escape reverts ─────────────────────────────────────────────
  it('Escape reverts an in-progress cell edit instead of committing it', () => {
    const doc = ['| h1 | h2 |', '|----|----|', '| a | b |'].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    const cellA = m.host.querySelector<HTMLElement>(
      '[data-row="1"][data-col="0"]',
    )!
    cellA.focus() // focusin captures originalText='a'
    cellA.textContent = 'XYZ'
    cellA.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    // Escape resets cell to 'a' then blurs → focusout commit sees no
    // diff → no dispatch. The doc never gains 'XYZ'.
    const out = m.view.state.doc.toString()
    expect(out).not.toContain('XYZ')
    expect(out).toContain('| a | b |')
  })
})
