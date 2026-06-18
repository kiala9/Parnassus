import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  BibleSnapshotRef,
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
  EditableField,
  IpcRequest,
} from '../../../../shared/ipc-contract'
import { IconSave, IconUndo, IconX } from '../icons'
import { EditProposalPanel } from '../edit-proposals/EditProposalPanel'

export interface LiveBibleEditScreenProps {
  bookId: string
  bookTitle: string
  onClose: () => void
}

const EMPTY_CONTENT: BookBibleDraftEditableContent = {
  storyFrame: '',
  volumeMap: '',
  roles: '',
  bookRules: '',
  pendingHooks: '',
}

const FIELDS: ReadonlyArray<{ field: EditableField; label: string }> = [
  { field: 'storyFrame', label: '故事框架' },
  { field: 'volumeMap', label: '卷纲' },
  { field: 'roles', label: '角色' },
  { field: 'bookRules', label: '写作规则' },
  { field: 'pendingHooks', label: '待埋伏笔' },
]

function extractEditable(draft: BookBibleDraftWithDiff): BookBibleDraftEditableContent {
  const activeRevision = draft.activeRevision ?? draft.finalRevision ?? 1
  const revisionContent = draft.revisions?.find((r) => r.version === activeRevision)?.content
  if (revisionContent) return revisionContent
  const { storyFrame, volumeMap, roles, bookRules, pendingHooks } = draft.architectOutput
  return { storyFrame, volumeMap, roles, bookRules, pendingHooks }
}

function formatRevisionSource(source: BibleSnapshotRef['source']): string {
  if (source === 'user-live-edit') return '实时编辑'
  if (source === 'ai-revise') return 'AI 修订'
  if (source === 'architect') return '架构稿'
  return '手动'
}

export function LiveBibleEditScreen({
  bookId,
  bookTitle,
  onClose,
}: LiveBibleEditScreenProps) {
  const [content, setContent] = useState<BookBibleDraftEditableContent>(EMPTY_CONTENT)
  const [baseRevision, setBaseRevision] = useState<number | undefined>(undefined)
  const [revisions, setRevisions] = useState<ReadonlyArray<BibleSnapshotRef>>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [restoring, setRestoring] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [activeField, setActiveField] = useState<EditableField>('roles')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [index, refs] = await Promise.all([
        window.muses?.pipeline.listBookBibleDrafts(bookId),
        window.muses?.pipeline.listBibleRevisions({ bookId }),
      ])
      const finalIndex = index?.finalIndex ?? null
      const draft = finalIndex === null
        ? null
        : await window.muses?.pipeline.readBookBibleDraft(bookId, finalIndex)
      if (draft) {
        setContent(extractEditable(draft))
        setBaseRevision(draft.activeRevision ?? draft.finalRevision ?? undefined)
      }
      setRevisions(refs ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [bookId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const unsubscribe = window.muses?.events.onBookBibleLiveEdited((event) => {
      if (event.bookId === bookId) void load()
    })
    return () => {
      unsubscribe?.()
    }
  }, [bookId, load])

  const canSave = useMemo(
    () => FIELDS.some(({ field }) => content[field].trim().length > 0),
    [content],
  )

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      const input: IpcRequest['pipeline:edit-live-bible'] = {
        bookId,
        edited: content,
        label: '实时编辑设定集',
        ...(baseRevision !== undefined ? { baseRevision } : {}),
      }
      await window.muses?.pipeline.editLiveBible(input)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const handleRestore = async (revision: number) => {
    setRestoring(revision)
    setError(null)
    try {
      await window.muses?.pipeline.restoreBibleRevision({ bookId, revision })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRestoring(null)
    }
  }

  return (
    <section className="live-bible" aria-label="设定集编辑">
      <header className="live-bible-head">
        <div className="live-bible-title">
          <span>{bookTitle}</span>
          <strong>编辑设定集</strong>
        </div>
        <div className="live-bible-actions">
          <button
            className="util-btn"
            type="button"
            onClick={handleSave}
            disabled={!canSave || saving || loading}
          >
            <IconSave size={13} />
            <span>{saving ? '保存中' : '保存设定集'}</span>
          </button>
          <button
            className="util-btn util-btn-icon"
            type="button"
            onClick={onClose}
            title="返回写作"
            aria-label="返回写作"
          >
            <IconX size={13} />
          </button>
        </div>
      </header>

      {error && <div className="live-bible-error">{error}</div>}

      <div className="live-bible-body">
        <div className="live-bible-editor">
          {FIELDS.map(({ field, label }) => (
            <label className="live-bible-field" key={field}>
              <span>{label}</span>
              <textarea
                aria-label={label}
                value={content[field]}
                disabled={loading || saving}
                onFocus={() => setActiveField(field)}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  setContent((prev) => ({ ...prev, [field]: value }))
                }}
              />
            </label>
          ))}
        </div>

        <aside className="live-bible-revisions" aria-label="设定集版本">
          <div className="live-bible-revisions-head">
            <span>版本</span>
            <strong>{revisions.length}</strong>
          </div>
          <div className="live-bible-revision-list">
            {revisions.map((revision) => (
              <article className="live-bible-revision" key={revision.revision}>
                <div>
                  <strong>{revision.label}</strong>
                  <span>
                    v{revision.revision} / {formatRevisionSource(revision.source)}
                  </span>
                </div>
                <button
                  className="util-btn"
                  type="button"
                  onClick={() => void handleRestore(revision.revision)}
                  disabled={restoring !== null || saving || loading}
                  aria-label={`回退到 v${revision.revision}`}
                >
                  <IconUndo size={13} />
                  <span>
                    {restoring === revision.revision ? '回退中' : `回退到 v${revision.revision}`}
                  </span>
                </button>
              </article>
            ))}
            {!loading && revisions.length === 0 && (
              <div className="live-bible-empty">暂无版本</div>
            )}
          </div>
          <EditProposalPanel
            bookId={bookId}
            target={{ kind: 'bible', section: activeField }}
          />
        </aside>
      </div>
    </section>
  )
}
