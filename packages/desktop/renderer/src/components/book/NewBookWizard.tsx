import { useState } from 'react'
import { useBook } from '../../hooks/use-book'
import { IconFolder } from '../icons'

export interface NewBookWizardProps {
  onCreated: () => void
}

const GENRES = [
  '玄幻', '都市', '科幻', '言情', '悬疑', '仙侠', '历史', '游戏', '其他',
] as const

const PLATFORMS = ['起点', '番茄', '七猫', '晋江', '纵横', '其他'] as const

export function NewBookWizard({ onCreated }: NewBookWizardProps) {
  const { create, pickFolder } = useBook()
  const [path, setPath] = useState<string | null>(null)
  const [bookTitle, setBookTitle] = useState('')
  const [genre, setGenre] = useState<(typeof GENRES)[number]>('玄幻')
  const [platform, setPlatform] = useState<(typeof PLATFORMS)[number]>('起点')
  const [targetChapters, setTargetChapters] = useState(300)
  const [chapterWordCount, setChapterWordCount] = useState(2000)
  const [brief, setBrief] = useState('')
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
      await create({
        path,
        bookTitle: bookTitle.trim(),
        genre,
        platform,
        targetChapters,
        chapterWordCount,
        ...(brief.trim() !== '' ? { brief: brief.trim() } : {}),
      })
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
        <span className="nbw-label">书籍目录</span>
        <div className="nbw-folder-row">
          <input
            className="nbw-folder-input"
            value={path ?? ''}
            placeholder="选择一个空文件夹"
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
        <label className="nbw-field nbw-field-half">
          <span className="nbw-label">题材</span>
          <select
            className="nbw-input"
            value={genre}
            onChange={(e) => setGenre(e.target.value as (typeof GENRES)[number])}
          >
            {GENRES.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
        <label className="nbw-field nbw-field-half">
          <span className="nbw-label">平台</span>
          <select
            className="nbw-input"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as (typeof PLATFORMS)[number])}
          >
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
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
          {creating ? '创建中…' : '创建书籍'}
        </button>
      </div>
    </form>
  )
}
