import { useId, useState, type ReactNode } from 'react'
import { IconChevronDown, IconChevronRight, IconFileText, IconFolder, IconRetry } from '../icons'
import type {
  ChapterFileEntry,
  SettingFileEntry,
  TruthFileEntry,
} from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { useBookFiles } from '../../hooks/use-files'

export type SelectedFile =
  | { kind: 'chapter'; chapter: number; relPath: string; title?: string }
  | { kind: 'truth'; chapter: number; relPath: string }
  | { kind: 'setting-bookbible'; section: SettingFileEntry & { kind: 'bookbible-section' } }
  | { kind: 'setting-top-md'; filename: string; relPath: string }

interface FilesDivisionProps {
  onSelectFile?: (file: SelectedFile) => void
}

function pad4(n: number): string {
  return String(n).padStart(4, '0')
}

function approxWords(bytes: number): string {
  // Naive: assume ~3 bytes per CJK char on disk. Floor to nearest 10.
  const approx = Math.floor(bytes / 3 / 10) * 10
  return `${approx.toLocaleString()} 字`
}

export function FilesDivision({ onSelectFile = () => undefined }: FilesDivisionProps) {
  const { current } = useBook()
  const { snapshot, loading, refresh } = useBookFiles()

  if (!current) {
    return (
      <div className="rs-files rs-files-empty">
        <p>请先打开书籍</p>
      </div>
    )
  }

  if (!snapshot && loading) {
    return (
      <div className="rs-files rs-files-empty">
        <p>正在扫描…</p>
      </div>
    )
  }

  if (!snapshot) {
    return (
      <div className="rs-files rs-files-empty">
        <p>暂无文件</p>
      </div>
    )
  }

  const isAllEmpty = snapshot.chapters.length === 0
    && snapshot.truthFiles.length === 0
    && snapshot.settings.length === 0

  return (
    <div className="rs-files">
      <header className="rs-files-toolbar">
        <button
          className="rs-files-refresh"
          onClick={() => void refresh()}
          title="刷新文件列表"
          aria-label="刷新文件列表"
        >
          <IconRetry size={11} />
        </button>
      </header>
      <Group title="章节" count={snapshot.chapters.length}>
        {snapshot.chapters.map((c) => (
          <ChapterRow key={c.chapter} entry={c} onSelectFile={onSelectFile} />
        ))}
      </Group>
      <Group title="Truth Files" count={snapshot.truthFiles.length} defaultExpanded={false}>
        {snapshot.truthFiles.map((t) => (
          <TruthRow key={t.chapter} entry={t} onSelectFile={onSelectFile} />
        ))}
      </Group>
      <Group title="设定" count={snapshot.settings.length} defaultExpanded={false}>
        {snapshot.settings.map((s) => {
          const key = s.kind === 'bookbible-section'
            ? `bookbible:${s.section}`
            : `topmd:${s.filename}`
          return <SettingRow key={key} entry={s} onSelectFile={onSelectFile} />
        })}
      </Group>
      {isAllEmpty && (
        <div className="rs-files-hint">
          <p>尚未生成章节，运行 begin-chapter 开始</p>
        </div>
      )}
    </div>
  )
}

function Group({
  title,
  count,
  defaultExpanded = true,
  children,
}: {
  title: string
  count: number
  defaultExpanded?: boolean
  children: ReactNode
}) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const bodyId = useId()
  const toggleLabel = `${expanded ? '收起' : '展开'}${title}`

  return (
    <section className="rs-files-group">
      <button
        type="button"
        className="rs-files-group-head"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        aria-controls={bodyId}
        aria-label={toggleLabel}
        title={toggleLabel}
      >
        {expanded ? <IconChevronDown size={10} /> : <IconChevronRight size={10} />}
        <span className="rs-files-group-title">{title}</span>
        <span className="rs-files-group-count">{count}</span>
      </button>
      <ul id={bodyId} className="rs-files-group-body" hidden={!expanded}>{children}</ul>
    </section>
  )
}

function ChapterRow({
  entry,
  onSelectFile,
}: {
  entry: ChapterFileEntry
  onSelectFile: (file: SelectedFile) => void
}) {
  const title = entry.title?.trim()
  const label = title
    ? `第 ${pad4(entry.chapter)} 章 · ${title}`
    : `第 ${pad4(entry.chapter)} 章 · text.md`
  return (
    <li>
      <button
        className="rs-file-item"
        onClick={() => onSelectFile({
          kind: 'chapter',
          chapter: entry.chapter,
          relPath: entry.textPath,
          ...(title ? { title } : {}),
        })}
      >
        <IconFileText size={11} />
        <span>{label}</span>
        <span className="rs-file-meta">{approxWords(entry.byteCount)}</span>
      </button>
    </li>
  )
}

function TruthRow({
  entry,
  onSelectFile,
}: {
  entry: TruthFileEntry
  onSelectFile: (file: SelectedFile) => void
}) {
  return (
    <li>
      <button
        className="rs-file-item"
        onClick={() => onSelectFile({ kind: 'truth', chapter: entry.chapter, relPath: entry.filePath })}
      >
        <IconFileText size={11} />
        <span>truth.json · {pad4(entry.chapter)}</span>
      </button>
    </li>
  )
}

function SettingRow({
  entry,
  onSelectFile,
}: {
  entry: SettingFileEntry
  onSelectFile: (file: SelectedFile) => void
}) {
  if (entry.kind === 'bookbible-section') {
    return (
      <li>
        <button
          className="rs-file-item"
          onClick={() => onSelectFile({ kind: 'setting-bookbible', section: entry })}
        >
          <IconFileText size={11} />
          <span>{entry.section}</span>
          <span className="rs-file-meta">draft-{entry.draftIndex}</span>
        </button>
      </li>
    )
  }
  return (
    <li>
      <button
        className="rs-file-item"
        onClick={() => onSelectFile({ kind: 'setting-top-md', filename: entry.filename, relPath: entry.filePath })}
      >
        <IconFolder size={12} />
        <span>{entry.filename}</span>
      </button>
    </li>
  )
}
