import { useState } from 'react'

export interface SkillBodyViewProps {
  body: string
}

type Mode = 'preview' | 'source'

function renderMarkdown(md: string): string {
  // Tiny inline markdown → HTML. Intentionally minimal — full markdown lib is YAGNI here.
  // Handles: # / ## / ### headings, **bold**, *italic*, - / 1. lists, paragraphs.
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const lines = md.split('\n')
  const out: string[] = []
  let inList: 'ul' | 'ol' | null = null
  const closeList = () => { if (inList) { out.push(`</${inList}>`); inList = null } }
  for (const raw of lines) {
    const line = raw.trimEnd()
    if (!line.trim()) { closeList(); continue }
    const h = line.match(/^(#{1,3})\s+(.*)$/)
    if (h) { closeList(); out.push(`<h${h[1]!.length}>${escape(h[2]!)}</h${h[1]!.length}>`); continue }
    const ul = line.match(/^- (.*)$/)
    if (ul) {
      if (inList !== 'ul') { closeList(); out.push('<ul>'); inList = 'ul' }
      out.push(`<li>${escape(ul[1]!)}</li>`)
      continue
    }
    const ol = line.match(/^\d+\. (.*)$/)
    if (ol) {
      if (inList !== 'ol') { closeList(); out.push('<ol>'); inList = 'ol' }
      out.push(`<li>${escape(ol[1]!)}</li>`)
      continue
    }
    closeList()
    let inline = escape(line)
    inline = inline.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    inline = inline.replace(/(?<![\*])\*([^*]+)\*(?![\*])/g, '<em>$1</em>')
    out.push(`<p>${inline}</p>`)
  }
  closeList()
  return out.join('\n')
}

export function SkillBodyView({ body }: SkillBodyViewProps) {
  const [mode, setMode] = useState<Mode>('preview')
  return (
    <section className="skill-body-view">
      <div className="skill-body-view-toolbar">
        <button
          className={`skill-body-view-mode${mode === 'preview' ? ' is-active' : ''}`}
          aria-label="渲染预览"
          onClick={() => setMode('preview')}
        >
          👁
        </button>
        <button
          className={`skill-body-view-mode${mode === 'source' ? ' is-active' : ''}`}
          aria-label="源码视图"
          onClick={() => setMode('source')}
        >
          {'</>'}
        </button>
      </div>
      {mode === 'preview' ? (
        <div className="skill-body-rendered" dangerouslySetInnerHTML={{ __html: renderMarkdown(body) }} />
      ) : (
        <pre className="skill-body-source"><code>{body}</code></pre>
      )}
    </section>
  )
}
