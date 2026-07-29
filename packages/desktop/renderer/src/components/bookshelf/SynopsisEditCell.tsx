import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  SynopsisPhase,
  SynopsisVersionSource,
} from '@muses/writing-contracts'
import type { SynopsisStateView } from '../../../../shared/ipc-contract'
import { IconCheck, IconEdit, IconHistory, IconX } from '../icons'

export interface SynopsisEditCellProps {
  entryId: string
  synopsis: string | undefined
  phase?: SynopsisPhase
  version?: number
  source?: SynopsisVersionSource
  pendingProposals?: number
  suggestion?: {
    text: string
    source: 'story-frame-v1'
  }
  onSave: (
    text: string,
    intent?: 'author-save' | 'migration',
  ) => Promise<void>
}

const SOURCE_LABELS: Readonly<Record<SynopsisVersionSource, string>> = {
  author: '作者',
  synopsis: 'Synopsis',
  architect: 'Architect（旧）',
  legacy: '旧版迁移',
  restore: '历史恢复',
}

export function SynopsisEditCell({
  entryId,
  synopsis,
  phase,
  version,
  source,
  pendingProposals = 0,
  suggestion,
  onSave,
}: SynopsisEditCellProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(synopsis ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showSuggestion, setShowSuggestion] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (editing) {
      setDraft(synopsis ?? '')
      setError(null)
      textareaRef.current?.focus()
    }
  }, [editing, synopsis])

  const canEditDirectly = phase !== 'pre-chapter-one'

  const saveText = async (
    text: string,
    intent: 'author-save' | 'migration' = 'author-save',
  ) => {
    setSaving(true)
    setError(null)
    try {
      await onSave(text.trim(), intent)
      setEditing(false)
      setShowSuggestion(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void saveText(draft)
    }
    if (event.key === 'Escape') setEditing(false)
  }

  if (editing) {
    return (
      <div className="sec-edit-wrap" data-testid="synopsis-edit-cell">
        <textarea
          ref={textareaRef}
          className="sec-textarea"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          rows={5}
          aria-label="编辑简介"
          placeholder="输入简介…"
          disabled={saving}
        />
        {error ? <p className="sec-error" role="alert">{error}</p> : null}
        <div className="sec-edit-footer">
          <span className="sec-edit-hint">Ctrl / ⌘ + Enter 保存</span>
          <div className="sec-actions">
            <button
              type="button"
              className="sec-save-btn"
              onClick={() => void saveText(draft)}
              disabled={saving}
              aria-label="保存简介"
            >
              <IconCheck size={12} />
            </button>
            <button
              type="button"
              className="sec-cancel-btn"
              onClick={() => setEditing(false)}
              disabled={saving}
              aria-label="取消编辑"
            >
              <IconX size={12} />
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="sec-root" data-testid="synopsis-edit-cell">
      <div className="sec-display-row">
        <button
          type="button"
          className="sec-display"
          onClick={() => {
            if (canEditDirectly) setEditing(true)
          }}
          aria-disabled={!canEditDirectly}
          aria-label={
            canEditDirectly
              ? synopsis ? '编辑简介' : '添加简介'
              : '简介已随 Bible 定稿，请在 Story Frame 中修订'
          }
        >
          {synopsis ? (
            <span className="sec-synopsis-text">{synopsis}</span>
          ) : (
            <span className="sec-add-prompt">
              {phase === 'pre-bible' || phase === 'pre-chapter-one'
                ? '简介随 Bible 定稿发布'
                : '添加简介'}
            </span>
          )}
          {canEditDirectly ? (
            <IconEdit size={10} className="sec-pencil" aria-hidden="true" />
          ) : null}
        </button>
        {(version ?? 0) > 0 || pendingProposals > 0 ? (
          <button
            type="button"
            className="sec-history-btn"
            onClick={() => setShowHistory(true)}
            aria-label="查看简介历史"
            title="简介历史"
          >
            <IconHistory size={11} />
            {pendingProposals > 0 ? <span>{pendingProposals}</span> : null}
          </button>
        ) : null}
      </div>

      {synopsis && (source || version !== undefined) ? (
        <span className="sec-version-line">
          {source ? SOURCE_LABELS[source] : '简介'}
          {version !== undefined ? ` · v${version}` : ''}
          {phase === 'canonical' ? ' · 正式版本' : ''}
        </span>
      ) : null}
      {phase === 'pre-chapter-one' ? (
        <span className="sec-revision-hint">在 Story Frame 中修订，采用后再更新定稿</span>
      ) : null}

      {!synopsis && suggestion ? (
        <div className="sec-migration">
          {!showSuggestion ? (
            <button
              type="button"
              className="sec-migration-open"
              onClick={() => setShowSuggestion(true)}
            >
              预览旧 Story Frame 迁移建议
            </button>
          ) : (
            <div className="sec-migration-preview" role="region" aria-label="简介迁移建议">
              <p>{suggestion.text}</p>
              <div className="sec-migration-actions">
                <button
                  type="button"
                  onClick={() => void saveText(suggestion.text, 'migration')}
                  disabled={saving}
                >
                  确认采用
                </button>
                <button
                  type="button"
                  onClick={() => setShowSuggestion(false)}
                  disabled={saving}
                >
                  暂不处理
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {showHistory ? (
        <SynopsisHistoryDialog
          entryId={entryId}
          onClose={() => setShowHistory(false)}
        />
      ) : null}
    </div>
  )
}

function SynopsisHistoryDialog(props: {
  entryId: string
  onClose: () => void
}): JSX.Element {
  const [state, setState] = useState<SynopsisStateView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    try {
      setError(null)
      const next = await window.muses?.bookshelf.readSynopsisState(props.entryId)
      if (!next) throw new Error('无法读取简介历史')
      setState(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  useEffect(() => {
    void load()
  }, [props.entryId])

  const restore = async (targetVersion: number) => {
    if (!state) return
    if (state.phase === 'pre-chapter-one') {
      setError('已定稿简介请在 Story Frame 中创建“仅简介”revision，再采用并更新定稿。')
      return
    }
    setBusy(true)
    try {
      await window.muses?.bookshelf.restoreSynopsis({
        entryId: props.entryId,
        version: targetVersion,
        expectedVersion: state.activeVersion,
      })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const accept = async (proposalId: string, allowRebase: boolean) => {
    if (!state) return
    setBusy(true)
    try {
      await window.muses?.bookshelf.acceptSynopsisProposal({
        entryId: props.entryId,
        proposalId,
        expectedVersion: state.activeVersion,
        ...(allowRebase ? { allowRebase: true } : {}),
      })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div className="sec-history-backdrop" role="presentation" onMouseDown={props.onClose}>
      <section
        className="sec-history-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="简介版本历史"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="sec-history-head">
          <div>
            <span className="sec-history-kicker">SYNOPSIS LEDGER</span>
            <h2>简介版本</h2>
          </div>
          <button type="button" onClick={props.onClose} aria-label="关闭简介历史">
            <IconX size={14} />
          </button>
        </header>

        {error ? <p className="sec-history-error" role="alert">{error}</p> : null}
        {!state && !error ? <p className="sec-history-loading">读取中…</p> : null}
        {state ? (
          <div className="sec-history-body">
            {state.proposals.length > 0 ? (
              <section className="sec-proposal-section">
                <h3>待采用提案</h3>
                {state.proposals.map((proposal) => (
                  <article key={proposal.id} className="sec-proposal" data-stale={proposal.stale}>
                    <div className="sec-proposal-meta">
                      <span>基于 v{proposal.baseVersion}</span>
                      {proposal.stale ? <strong>已过期</strong> : <strong>可采用</strong>}
                    </div>
                    {proposal.stale ? (
                      <div className="sec-compare">
                        <div><span>当前 v{state.activeVersion}</span><p>{state.text}</p></div>
                        <div><span>提案</span><p>{proposal.text}</p></div>
                      </div>
                    ) : <p>{proposal.text}</p>}
                    <div className="sec-proposal-actions">
                      {proposal.stale ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void accept(proposal.id, true)}
                        >
                          确认重基并采用
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void accept(proposal.id, false)}
                        >
                          采用为下一版
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </section>
            ) : null}

            <section className="sec-version-section">
              <h3>线性历史</h3>
              <ol>
                {[...state.versions].reverse().map((version) => (
                  <li key={version.version} data-active={version.version === state.activeVersion}>
                    <div className="sec-version-meta">
                      <strong>v{version.version}</strong>
                      <span>{SOURCE_LABELS[version.source]}</span>
                      <time>{new Date(version.createdAt).toLocaleString('zh-CN')}</time>
                    </div>
                    <p>{version.text || '（空简介）'}</p>
                    {version.version !== state.activeVersion && state.phase !== 'pre-chapter-one' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void restore(version.version)}
                      >
                        恢复为新版本
                      </button>
                    ) : version.version !== state.activeVersion ? (
                      <span className="sec-active-version">需从 Story Frame 修订</span>
                    ) : <span className="sec-active-version">当前版本</span>}
                  </li>
                ))}
              </ol>
            </section>
          </div>
        ) : null}
      </section>
    </div>,
    document.body,
  )
}
