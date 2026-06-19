import { useEffect, useState } from 'react'
import { IconHistory, IconRestore } from '../icons'
import type { PromptRevision } from '@muses/writing-contracts'

export interface RevisionHistoryTabProps {
  promptId: string
  onReadRevisions: (promptId: string) => Promise<PromptRevision[]>
  onRestore: (promptId: string, revision: number) => Promise<void>
}

function triggerLabel(trigger: PromptRevision['trigger']): string {
  return trigger === 'manual' ? '手动' : '自动'
}

export function RevisionHistoryTab({ promptId, onReadRevisions, onRestore }: RevisionHistoryTabProps) {
  const [revisions, setRevisions] = useState<PromptRevision[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [restoringRevision, setRestoringRevision] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setError(null)
      try {
        const revs = await onReadRevisions(promptId)
        if (!cancelled) setRevisions(revs ?? [])
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : '加载失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [promptId, onReadRevisions])

  const handleRestore = async (revision: number) => {
    setRestoreError(null)
    try {
      setRestoringRevision(revision)
      await onRestore(promptId, revision)
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : '恢复失败')
    } finally {
      setRestoringRevision(null)
    }
  }

  if (loading) {
    return <div className="tm-rev-loading">加载中…</div>
  }
  if (error) {
    return <div className="tm-rev-error" role="alert">{error}</div>
  }
  if (revisions.length === 0) {
    return <div className="tm-rev-empty">无版本历史</div>
  }

  return (
    <div>
      {restoreError && (
        <div className="tm-rev-error tm-rev-restore-error" role="alert">{restoreError}</div>
      )}
      <ul className="tm-rev-list" role="list">
      {revisions.map((r) => (
        <li key={r.revision} className="tm-rev-row">
          <div className="tm-rev-info">
            <span className="tm-rev-num"><IconHistory size={11} /> v{r.revision}</span>
            <span className="tm-rev-date">{r.changedAt}</span>
            <span className="tm-rev-trigger">{triggerLabel(r.trigger)}</span>
            {r.label && <span className="tm-rev-label">{r.label}</span>}
          </div>
          <button
            className="tm-rev-restore-btn"
            onClick={() => void handleRestore(r.revision)}
            disabled={restoringRevision !== null}
            aria-label={`恢复 v${r.revision}`}
          >
            {restoringRevision === r.revision ? (
              <>恢复中…</>
            ) : (
              <><IconRestore size={11} /> 恢复</>
            )}
          </button>
        </li>
      ))}
      </ul>
    </div>
  )
}
