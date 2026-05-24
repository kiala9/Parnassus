import { useEffect, useState } from 'react'
import { useBook } from '../../hooks/use-book'
import { IconFolder, IconX } from '../icons'
import { NewBookWizard } from './NewBookWizard'

export interface BookPickerModalProps {
  onClose: () => void
  initialTab?: 'recent' | 'new'
}

type Tab = 'recent' | 'new'

export function BookPickerModal({ onClose, initialTab = 'recent' }: BookPickerModalProps) {
  const { recent, open, pickFolder } = useBook()
  const [tab, setTab] = useState<Tab>(initialTab)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const handleOpenExisting = async () => {
    const path = await pickFolder()
    if (path) {
      await open(path)
      onClose()
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={onClose}
      role="dialog"
      aria-label="Book picker"
    >
      <div
        className="book-picker-modal"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="bpm-header">
          <h2 className="bpm-title">书籍</h2>
          <button
            className="bpm-close"
            onClick={onClose}
            aria-label="关闭"
          >
            <IconX size={12} />
          </button>
        </header>

        <nav className="bpm-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={tab === 'recent'}
            className={`bpm-tab${tab === 'recent' ? ' bpm-tab-active' : ''}`}
            onClick={() => setTab('recent')}
          >
            最近
          </button>
          <button
            role="tab"
            aria-selected={tab === 'new'}
            className={`bpm-tab${tab === 'new' ? ' bpm-tab-active' : ''}`}
            onClick={() => setTab('new')}
          >
            新建
          </button>
        </nav>

        <div className="bpm-body">
          {tab === 'recent' && (
            <>
              {recent.length === 0 ? (
                <div className="bpm-empty">
                  <p>没有最近打开的书。</p>
                </div>
              ) : (
                <ul className="bpm-recent-list">
                  {recent.map((b) => (
                    <li key={b.path} className="bpm-recent-row">
                      <button
                        className="bpm-recent-btn"
                        onClick={async () => {
                          await open(b.path)
                          onClose()
                        }}
                      >
                        <div className="bpm-recent-icon">
                          <IconFolder size={16} />
                        </div>
                        <div className="bpm-recent-body">
                          <span className="bpm-recent-title">{b.bookTitle}</span>
                          <span className="bpm-recent-meta">
                            {b.currentChapter !== null
                              ? `CH·${String(b.currentChapter).padStart(2, '0')}`
                              : '未开始'}
                            <span className="bpm-recent-dot">·</span>
                            {b.path}
                          </span>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button className="bpm-open-folder-btn" onClick={handleOpenExisting}>
                <IconFolder size={12} /> 打开其他文件夹…
              </button>
            </>
          )}
          {tab === 'new' && <NewBookWizard onCreated={onClose} />}
        </div>
      </div>
    </div>
  )
}
