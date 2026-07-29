import type { CSSProperties } from 'react'
import { IconAlertTriangle, IconBook, IconStar, IconTrash } from '../icons'
import type { BookshelfEntry } from '@muses/writing-contracts'
import { SynopsisEditCell } from './SynopsisEditCell'

export interface BookshelfCardProps {
  entry: BookshelfEntry
  onOpen: (entry: BookshelfEntry) => void
  onToggleFavorite: (entryId: string, current: boolean) => void
  onRemove: (entryId: string) => void
  onUpdateSynopsis: (
    entryId: string,
    synopsis: string,
    intent?: 'author-save' | 'migration',
  ) => Promise<void>
}

function accentToCssColor(accent?: string): string {
  if (!accent) return 'var(--brand)'
  // Accept hex or CSS color; fall back to brand
  return /^#[0-9a-fA-F]{3,6}$/.test(accent) ? accent : 'var(--brand)'
}

function progressPercent(entry: BookshelfEntry): number {
  if (entry.targetChapters <= 0) return 0
  return Math.min(100, Math.round((entry.totalChapters / entry.targetChapters) * 100))
}

export function BookshelfCard({ entry, onOpen, onToggleFavorite, onRemove, onUpdateSynopsis }: BookshelfCardProps) {
  const isMissing = entry.status === 'missing'
  const accent = accentToCssColor(entry.coverAccent)
  const pct = progressPercent(entry)

  return (
    <article
      className={`bsc-card${isMissing ? ' bsc-card-missing' : ''}`}
      style={{ '--bsc-accent': accent } as CSSProperties}
      aria-label={entry.title}
      data-testid="bookshelf-card"
    >
      {/* Cover strip */}
      <div className="bsc-cover" aria-hidden="true">
        <div className="bsc-cover-fill" />
        <div className="bsc-cover-icon">
          <IconBook size={28} />
        </div>
      </div>

      {/* Favorite star — top-right overlay */}
      <button
        className={`bsc-star${entry.favorite ? ' bsc-star-active' : ''}`}
        onClick={(e) => { e.stopPropagation(); onToggleFavorite(entry.entryId, entry.favorite) }}
        aria-label={entry.favorite ? '取消收藏' : '收藏'}
        aria-pressed={entry.favorite}
      >
        <IconStar size={13} filled={entry.favorite} />
      </button>

      {/* Body */}
      <div className="bsc-body" onClick={() => { if (!isMissing) onOpen(entry) }}>
        <div className="bsc-title-row">
          <span className="bsc-title" title={entry.title}>{entry.title}</span>
        </div>

        <div className="bsc-synopsis-row" onClick={(e) => e.stopPropagation()}>
          <SynopsisEditCell
            entryId={entry.entryId}
            synopsis={entry.synopsis}
            {...(entry.synopsisPhase ? { phase: entry.synopsisPhase } : {})}
            {...(entry.synopsisVersion !== undefined
              ? { version: entry.synopsisVersion }
              : {})}
            {...(entry.synopsisSource ? { source: entry.synopsisSource } : {})}
            {...(entry.pendingSynopsisProposals !== undefined
              ? { pendingProposals: entry.pendingSynopsisProposals }
              : {})}
            {...(entry.synopsisSuggestion
              ? { suggestion: entry.synopsisSuggestion }
              : {})}
            onSave={(text, intent) => onUpdateSynopsis(entry.entryId, text, intent)}
          />
        </div>

        <div className="bsc-meta-row">
          <span className="bsc-chip">{entry.genre}</span>
          <span className="bsc-chip">{entry.platform}</span>
          {entry.tags.slice(0, 2).map((tag) => (
            <span key={tag} className="bsc-chip">#{tag}</span>
          ))}
        </div>

        {/* Stat badges */}
        <div className="bsc-badges">
          {entry.hasBookBible && (
            <span className="card-badge card-badge--success" title="设定稿已完成">
              <IconBook size={10} /> 设定
            </span>
          )}
          {entry.hasCodex && (
            <span className="card-badge card-badge--success" title="Codex 已建立">
              <IconBook size={10} /> 秘典
            </span>
          )}
          {(entry.pendingSynopsisProposals ?? 0) > 0 && (
            <span className="card-badge card-badge--warn" title="有待采用的简介提案">
              简介提案 {entry.pendingSynopsisProposals}
            </span>
          )}
        </div>

        {/* Progress bar */}
        <div className="bsc-progress-wrap" title={`${entry.totalChapters} / ${entry.targetChapters} 章`}>
          <div className="bsc-progress-bar">
            <div className="bsc-progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="bsc-progress-label">CH·{entry.totalChapters}/{entry.targetChapters}</span>
        </div>

        {/* Missing state overlay */}
        {isMissing && (
          <div className="bsc-missing-banner">
            <IconAlertTriangle size={12} />
            <span>文件夹不存在</span>
          </div>
        )}
      </div>

      {/* Footer actions */}
      <div className="bsc-footer">
        {isMissing ? (
          <button
            className="bsc-remove-btn"
            onClick={(e) => { e.stopPropagation(); onRemove(entry.entryId) }}
            aria-label="从书架移除"
          >
            <IconTrash size={12} /> 移除
          </button>
        ) : (
          <button
            className="bsc-open-btn"
            onClick={() => onOpen(entry)}
          >
            打开
          </button>
        )}
        <span className="bsc-words">{(entry.totalWords / 1000).toFixed(1)}k 字</span>
      </div>
    </article>
  )
}
