import { useState } from 'react'
import type { IpcRequest } from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { IconFolder } from '../icons'
import { ChipSelect, type ChipSelectOption } from '../composer-menus/ChipSelect'

export interface NewBookWizardProps {
  onCreated: () => void
  /**
   * When set, replaces the default useBook().create call. Used by
   * AdoptToBookModal. Return `true` when a book was created (the
   * wizard will then close via onCreated). Return `false` to signal
   * an explicit abort — typically because the Workshop dirty guard
   * was declined upstream — so the wizard stays open and the modal
   * doesn't trick the user into thinking the create succeeded.
   */
  onCreate?: (input: IpcRequest['book:create']) => Promise<boolean>
  initialBookTitle?: string
  initialSynopsis?: string
  /** Internal Architect material (for example an adopted chat transcript). */
  initialBrief?: string
  /** Defaults to "创建书籍". */
  submitLabel?: string
}

const GENRES = [
  '玄幻', '都市', '科幻', '言情', '悬疑', '仙侠', '历史', '游戏', '其他',
] as const

const PLATFORMS = ['起点', '番茄', '七猫', '晋江', '纵横', '其他'] as const

const GENRE_OPTIONS: ReadonlyArray<ChipSelectOption<(typeof GENRES)[number]>> =
  GENRES.map((g) => ({ value: g, label: g }))

const PLATFORM_OPTIONS: ReadonlyArray<ChipSelectOption<(typeof PLATFORMS)[number]>> =
  PLATFORMS.map((p) => ({ value: p, label: p }))

export function NewBookWizard({
  onCreated,
  onCreate,
  initialBookTitle,
  initialSynopsis,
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
  const [synopsis, setSynopsis] = useState(initialSynopsis ?? '')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canCreate =
    path !== null && bookTitle.trim() !== '' && targetChapters > 0 && chapterWordCount > 0

  const handlePickFolder = async () => {
    const p = await pickFolder()
    if (p) setPath(p)
  }

  const defaultCreate = async (
    input: IpcRequest['book:create'],
  ): Promise<boolean> => {
    // The default path goes through useBook.create which already
    // returns null when the Workshop dirty guard declined. Treat that
    // null as the same "aborted" signal AdoptToBookModal will use so
    // the modal stays open in either flow.
    const summary = await create(input)
    return summary != null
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
        ...(synopsis.trim() !== '' ? { synopsis: synopsis.trim() } : {}),
        ...(initialBrief?.trim() ? { brief: initialBrief.trim() } : {}),
      }
      const submitFn = onCreate ?? defaultCreate
      const ok = await submitFn(input)
      if (ok) onCreated()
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
          <ChipSelect
            value={genre}
            options={GENRE_OPTIONS}
            onChange={setGenre}
            ariaLabel="题材"
          />
        </div>
        <div className="nbw-field nbw-field-half">
          <span className="nbw-label">平台</span>
          <ChipSelect
            value={platform}
            options={PLATFORM_OPTIONS}
            onChange={setPlatform}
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
          初始简介 <span className="nbw-hint">（可选 · 书架展示，也会作为 Architect 的高优先级参考）</span>
        </span>
        <textarea
          className="nbw-textarea"
          rows={4}
          value={synopsis}
          onChange={(e) => setSynopsis(e.target.value)}
          placeholder="用一段话告诉读者：书名为何如此、危机是什么、金手指如何起效，以及接下来最想追看的悬念"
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
