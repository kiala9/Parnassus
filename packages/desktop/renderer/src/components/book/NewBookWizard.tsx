import { useEffect, useRef, useState } from 'react'
import type { IpcRequest } from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { IconChevronDown, IconFolder } from '../icons'
import { ChipMenu, CmItem } from '../composer-menus/ChipMenu'

// Custom dropdown that mirrors the prototype's ChipMenu / CmItem style
// (see ReasoningMenu) so 题材 / 平台 no longer fall back to the unstyled
// browser-native <select>. Reused twice below; inlined to avoid a new file.
function NbwSelect({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: string
  options: readonly string[]
  onChange: (v: string) => void
  ariaLabel: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onClick = (e: globalThis.MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="nbw-select">
      <button
        type="button"
        aria-label={ariaLabel}
        className={`nbw-input nbw-select-trigger${open ? ' nbw-select-trigger-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{value}</span>
        <IconChevronDown size={11} />
      </button>
      {open && (
        <div className="nbw-select-menu">
          <ChipMenu>
            {options.map((opt) => (
              <CmItem
                key={opt}
                label={opt}
                selected={opt === value}
                onClick={() => {
                  onChange(opt)
                  setOpen(false)
                }}
              />
            ))}
          </ChipMenu>
        </div>
      )}
    </div>
  )
}

export interface NewBookWizardProps {
  onCreated: () => void
  /** When set, replaces the default useBook().create call. Used by adopt path. */
  onCreate?: (input: IpcRequest['book:create']) => Promise<void>
  initialBookTitle?: string
  initialBrief?: string
  /** Defaults to "创建书籍". */
  submitLabel?: string
}

const GENRES = [
  '玄幻', '都市', '科幻', '言情', '悬疑', '仙侠', '历史', '游戏', '其他',
] as const

const PLATFORMS = ['起点', '番茄', '七猫', '晋江', '纵横', '其他'] as const

export function NewBookWizard({
  onCreated,
  onCreate,
  initialBookTitle,
  initialBrief,
  submitLabel,
}: NewBookWizardProps) {
  const { create, pickFolder } = useBook()
  const [path, setPath] = useState<string | null>(null)
  const [bookTitle, setBookTitle] = useState(initialBookTitle ?? '')
  const [genre, setGenre] = useState<(typeof GENRES)[number]>('玄幻')
  const [platform, setPlatform] = useState<(typeof PLATFORMS)[number]>('起点')
  const [targetChapters, setTargetChapters] = useState(300)
  const [chapterWordCount, setChapterWordCount] = useState(2000)
  const [brief, setBrief] = useState(initialBrief ?? '')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canCreate =
    path !== null && bookTitle.trim() !== '' && targetChapters > 0 && chapterWordCount > 0

  const handlePickFolder = async () => {
    const p = await pickFolder()
    if (p) setPath(p)
  }

  const handleCreate = async () => {
    if (!canCreate || !path) return
    setCreating(true)
    setError(null)
    try {
      const input: IpcRequest['book:create'] = {
        path,
        bookTitle: bookTitle.trim(),
        genre,
        platform,
        targetChapters,
        chapterWordCount,
        ...(brief.trim() !== '' ? { brief: brief.trim() } : {}),
      }
      const submitFn = onCreate ?? create
      await submitFn(input)
      onCreated()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  return (
    <form
      className="new-book-wizard"
      onSubmit={(e) => {
        e.preventDefault()
        void handleCreate()
      }}
    >
      <label className="nbw-field">
        <span className="nbw-label">
          存放位置 <span className="nbw-hint">（父文件夹，书将以书名建子目录）</span>
        </span>
        <div className="nbw-folder-row">
          <input
            className="nbw-folder-input"
            value={path ?? ''}
            placeholder="选择父文件夹"
            readOnly
          />
          <button
            type="button"
            className="nbw-folder-btn"
            onClick={handlePickFolder}
          >
            <IconFolder size={12} /> 选择…
          </button>
        </div>
        {path && bookTitle.trim() !== '' && (
          <div className="nbw-folder-preview">
            实际目录：<code>{path}{path.includes('\\') ? '\\' : '/'}{bookTitle.trim()}</code>
          </div>
        )}
      </label>

      <label className="nbw-field">
        <span className="nbw-label">书名</span>
        <input
          className="nbw-input"
          value={bookTitle}
          onChange={(e) => setBookTitle(e.target.value)}
          placeholder="《沉默的列车》"
          required
        />
      </label>

      <div className="nbw-row">
        <div className="nbw-field nbw-field-half">
          <span className="nbw-label">题材</span>
          <NbwSelect
            value={genre}
            options={GENRES}
            onChange={(v) => setGenre(v as (typeof GENRES)[number])}
            ariaLabel="题材"
          />
        </div>
        <div className="nbw-field nbw-field-half">
          <span className="nbw-label">平台</span>
          <NbwSelect
            value={platform}
            options={PLATFORMS}
            onChange={(v) => setPlatform(v as (typeof PLATFORMS)[number])}
            ariaLabel="平台"
          />
        </div>
      </div>

      <div className="nbw-row">
        <label className="nbw-field nbw-field-half">
          <span className="nbw-label">目标章数</span>
          <input
            className="nbw-input"
            type="number"
            min={10}
            max={5000}
            value={targetChapters}
            onChange={(e) => setTargetChapters(Number(e.target.value))}
          />
        </label>
        <label className="nbw-field nbw-field-half">
          <span className="nbw-label">每章字数</span>
          <input
            className="nbw-input"
            type="number"
            min={500}
            max={20000}
            step={100}
            value={chapterWordCount}
            onChange={(e) => setChapterWordCount(Number(e.target.value))}
          />
        </label>
      </div>

      <label className="nbw-field">
        <span className="nbw-label">
          故事简介 <span className="nbw-hint">（可选 · 给 Architect 的 brief）</span>
        </span>
        <textarea
          className="nbw-textarea"
          rows={4}
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          placeholder="核心冲突 / 主角设定 / 世界观要点（1-3 段）"
        />
      </label>

      {error && <div className="nbw-error">{error}</div>}

      <div className="nbw-actions">
        <button
          type="submit"
          className="nbw-create-btn"
          disabled={!canCreate || creating}
        >
          {creating ? '创建中…' : (submitLabel ?? '创建书籍')}
        </button>
      </div>
    </form>
  )
}
