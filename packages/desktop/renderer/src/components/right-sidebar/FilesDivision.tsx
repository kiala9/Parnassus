import { IconFileText, IconFolder } from '../icons'
import type {
  ChapterFileEntry,
  SettingFileEntry,
  TruthFileEntry,
} from '../../../../shared/ipc-contract'
import { useBookFiles } from '../../hooks/use-files'

export type SelectedFile =
  | { kind: 'chapter'; chapter: number; relPath: string }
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
  const { snapshot } = useBookFiles()

  if (!snapshot) {
    return (
      <div className="rs-files rs-files-empty">
        <p>请先打开书籍</p>
      </div>
    )
  }

  return (
    <div className="rs-files">
      <Group title="章节" count={snapshot.chapters.length}>
        {snapshot.chapters.map((c) => (
          <ChapterRow key={c.chapter} entry={c} onSelectFile={onSelectFile} />
        ))}
      </Group>
      <Group title="Truth Files" count={snapshot.truthFiles.length}>
        {snapshot.truthFiles.map((t) => (
          <TruthRow key={t.chapter} entry={t} onSelectFile={onSelectFile} />
        ))}
      </Group>
      <Group title="设定" count={snapshot.settings.length}>
        {snapshot.settings.map((s, i) => (
          <SettingRow key={i} entry={s} onSelectFile={onSelectFile} />
        ))}
      </Group>
    </div>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="rs-files-group">
      <header className="rs-files-group-head">
        <span className="rs-files-group-title">{title}</span>
        <span className="rs-files-group-count">{count}</span>
      </header>
      <ul className="rs-files-group-body">{children}</ul>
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
  return (
    <li>
      <button
        className="rs-file-item"
        onClick={() => onSelectFile({ kind: 'chapter', chapter: entry.chapter, relPath: entry.textPath })}
      >
        <IconFileText size={11} />
        <span>第 {pad4(entry.chapter)} 章 · text.md</span>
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
