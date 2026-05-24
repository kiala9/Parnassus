import { useState } from 'react'
import { RsTabs, type RsTab } from './RsTabs'
import { useChapterText } from '../../hooks/use-files'

interface EditorTab extends RsTab {
  chapter: number
}

const INITIAL: EditorTab[] = [
  { id: 'ch3', title: '第三章.md', chapter: 3 },
  { id: 'ch2', title: '第二章.md', chapter: 2 },
]

const FALLBACK = (
  <>
    <p>
      列车缓缓动了，他才意识到自己一直在看那个出口。他把目光收回来，放到手边的茶杯上。
      <strong>杯里的水纹还没平。</strong>
    </p>
    <p>对面的座位空着。他把外套搭在椅背上，掏出钢笔——又放回去。</p>
    <p>窗外，城市在一格一格地后退。</p>
  </>
)

function renderMarkdown(text: string) {
  // Bare-bones markdown: split paragraphs by blank line, render **bold**.
  return text
    .split(/\n\s*\n/)
    .filter((p) => p.trim().length > 0)
    .map((para, i) => (
      <p
        key={i}
        dangerouslySetInnerHTML={{
          __html: para.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'),
        }}
      />
    ))
}

export function EditorDivision() {
  const [files, setFiles] = useState<EditorTab[]>(INITIAL)
  const [activeId, setActiveId] = useState<string>(INITIAL[0]!.id)
  const active = files.find((f) => f.id === activeId)
  const text = useChapterText(active?.chapter ?? null)

  return (
    <>
      <RsTabs
        tabs={files}
        activeId={activeId}
        onSelect={setActiveId}
        onClose={(id) => setFiles((prev) => prev.filter((t) => t.id !== id))}
        onAdd={() => {
          const id = `f${Date.now()}`
          setFiles((prev) => [...prev, { id, title: '新文件.md', chapter: -1 }])
          setActiveId(id)
        }}
      />
      <div className="rs-editor">
        <div className="rs-editor-meta">
          <span>{text ? `${text.length.toLocaleString()} 字` : '4,127 字'}</span>
          <span className="rs-editor-meta-dot">·</span>
          <span>{text ? '已加载' : '已保存 · 2分前'}</span>
        </div>
        <div className="rs-editor-text">
          {text && text.length > 0 ? renderMarkdown(text) : FALLBACK}
        </div>
      </div>
    </>
  )
}
