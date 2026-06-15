// @vitest-environment jsdom
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { livePreviewPlugin } from '../live-preview-plugin'

interface ClassSpec {
  spec?: { class?: string }
}

function collectClasses(view: EditorView): string[] {
  const plugin = view.plugin(livePreviewPlugin)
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
