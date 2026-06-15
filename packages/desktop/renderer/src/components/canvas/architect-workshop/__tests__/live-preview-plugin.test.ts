// @vitest-environment jsdom
import { EditorState } from '@codemirror/state'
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

  it('drops the table widget when cursor moves into the table source AND the editor is focused', () => {
    const doc = [
      'leading prose',
      '| 字段 | 含义 |',
      '|------|------|',
      '| 林述 | 主角 |',
    ].join('\n')
    // Cursor INSIDE the header row → user is editing → widget should drop —
    // but only once the editor has focus. Without focus, default-cursor
    // placement would otherwise nuke the widget on cold mount.
    const m = mount(doc, doc.indexOf('字段'))
    mounted.push(m)
    m.view.focus()
    expect(m.view.hasFocus).toBe(true)
    expect(m.host.querySelector('.cm-lp-table')).toBeNull()
    // And the raw cm-lp-table-row line class should still apply to the
    // non-cursor rows so the user has some visual cue.
    const classes = collectClasses(m.view)
    expect(classes).toContain('cm-lp-table-row')
  })

  it('renders the table widget on cold mount even when the table sits on line 1 (cursor at offset 0, no focus)', () => {
    // pendingHooks-style payload — the section IS the table, no prose
    // preamble. Default cursor lands at offset 0 = line 1 = inside the
    // table. Pre-fix, the cursor-skip rule dropped the widget forever
    // until the user clicked another section.
    const doc = [
      '| 字段 | 含义 |',
      '|------|------|',
      '| 林述 | 主角 |',
      '| 沈砚舟 | 反派 |',
    ].join('\n')
    const m = mount(doc, 0)
    mounted.push(m)
    expect(m.view.hasFocus).toBe(false)
    expect(m.host.querySelector('.cm-lp-table')).toBeTruthy()
  })

  it('keeps the widget visible when cursor is in the table but the editor has been blurred', () => {
    const doc = [
      'leading prose',
      '| 字段 | 含义 |',
      '|------|------|',
      '| 林述 | 主角 |',
    ].join('\n')
    const m = mount(doc, doc.indexOf('字段'))
    mounted.push(m)
    m.view.focus()
    expect(m.host.querySelector('.cm-lp-table')).toBeNull()
    // Blur (e.g. user clicks a button outside the editor).
    m.view.contentDOM.blur()
    expect(m.view.hasFocus).toBe(false)
    expect(m.host.querySelector('.cm-lp-table')).toBeTruthy()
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

  it('drops the no-separator table widget when cursor moves into the source AND the editor is focused', () => {
    const doc = [
      'leading prose',
      '| 字段 | 含义 |',
      '| 林述 | 主角 |',
    ].join('\n')
    const m = mount(doc, doc.indexOf('字段'))
    mounted.push(m)
    m.view.focus()
    expect(m.host.querySelector('.cm-lp-table')).toBeNull()
    const classes = collectClasses(m.view)
    expect(classes).toContain('cm-lp-table-row')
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
})
