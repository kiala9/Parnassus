import { useState } from 'react'
import { IconAlertTriangle, IconCheck, IconFolder, IconImport, IconSquare } from '../icons'
import type { BookshelfDiscoveryCandidate } from '@muses/writing-contracts'

export interface DiscoverImportFlowProps {
  onPickFolder: () => Promise<string | null>
  onDiscover: (rootPath: string, maxDepth?: number) => Promise<BookshelfDiscoveryCandidate[]>
  onImport: (paths: string[]) => Promise<{ imported: unknown[]; skipped: unknown[] } | null>
  onDone: () => void
  compact?: boolean
}

type FlowStep = 'idle' | 'discovering' | 'selecting' | 'importing' | 'done'

export function DiscoverImportFlow({
  onPickFolder,
  onDiscover,
  onImport,
  onDone,
  compact = false,
}: DiscoverImportFlowProps) {
  const [step, setStep] = useState<FlowStep>('idle')
  const [candidates, setCandidates] = useState<BookshelfDiscoveryCandidate[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [importResult, setImportResult] = useState<{ imported: number; skipped: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handlePickAndDiscover = async () => {
    setError(null)
    const rootPath = await onPickFolder()
    if (!rootPath) return
    setStep('discovering')
    try {
      const found = await onDiscover(rootPath)
      setCandidates(found)
      // Pre-select all importable candidates
      setSelected(
        new Set(
          found
            .filter((c) => c.status === 'ok' && !c.alreadyIndexed)
            .map((c) => c.bookJsonPath),
        ),
      )
      setStep('selecting')
    } catch (e) {
      setError(e instanceof Error ? e.message : '发现失败')
      setStep('idle')
    }
  }

  const toggleCandidate = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const handleImport = async () => {
    if (selected.size === 0) return
    setStep('importing')
    setError(null)
    try {
      const result = await onImport([...selected])
      setImportResult({
        imported: result?.imported.length ?? 0,
        skipped: result?.skipped.length ?? 0,
      })
      setStep('done')
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败')
      setStep('selecting')
    }
  }

  const selectAll = () => {
    setSelected(
      new Set(
        candidates
          .filter((c) => (c.status === 'ok' || c.status === 'duplicate') && !c.alreadyIndexed)
          .map((c) => c.bookJsonPath),
      ),
    )
  }

  const selectNone = () => setSelected(new Set())
  const completeFlow = () => {
    setStep('idle')
    onDone()
  }
  const rootClassName = compact ? 'dif-root dif-root-popover' : 'dif-root'

  if (step === 'idle') {
    if (compact) {
      return (
        <div className="dif-compact-trigger">
          {error ? (
            <div className="dif-compact-error" role="alert">
              <IconAlertTriangle size={12} /> {error}
            </div>
          ) : null}
          <button
            type="button"
            className="bsp-action-btn bsp-import-book-btn"
            onClick={() => void handlePickAndDiscover()}
            data-testid="dif-pick-btn"
          >
            <IconFolder size={13} />
            扫描导入
          </button>
        </div>
      )
    }
    return (
      <div className="dif-root">
        {error && (
          <div className="dif-error" role="alert">
            <IconAlertTriangle size={13} /> {error}
          </div>
        )}
        <button className="dif-pick-btn" onClick={() => void handlePickAndDiscover()} data-testid="dif-pick-btn">
          <IconFolder size={14} />
          选择文件夹并扫描书籍
        </button>
      </div>
    )
  }

  if (step === 'discovering') {
    return (
      <div className={`${rootClassName} dif-loading`} role="status" aria-live="polite">
        扫描中…
      </div>
    )
  }

  if (step === 'importing') {
    return (
      <div className={`${rootClassName} dif-loading`} role="status" aria-live="polite">
        导入中…
      </div>
    )
  }

  if (step === 'done') {
    return (
      <div className={rootClassName}>
        <div className="dif-done" role="status" data-testid="dif-done">
          <IconCheck size={20} />
          <div>
            <div className="dif-done-title">导入完成</div>
            <div className="dif-done-sub">
              已导入 {importResult?.imported ?? 0} 本，跳过 {importResult?.skipped ?? 0} 本
            </div>
          </div>
        </div>
        <button className="dif-close-btn" onClick={completeFlow}>关闭</button>
      </div>
    )
  }

  // step === 'selecting'
  const importable = candidates.filter(
    (c) => (c.status === 'ok' || c.status === 'duplicate') && !c.alreadyIndexed,
  )
  const alreadyIndexed = candidates.filter((c) => c.alreadyIndexed)
  const errors = candidates.filter(
    (c) => c.status === 'parse-error' || c.status === 'unsupported',
  )

  return (
    <div className={rootClassName}>
      <div className="dif-select-header">
        <span className="dif-select-title">
          发现 {importable.length} 本可导入书籍
        </span>
        <div className="dif-select-actions">
          <button className="dif-action-link" onClick={selectAll}>全选</button>
          <span className="dif-sep">·</span>
          <button className="dif-action-link" onClick={selectNone}>取消选择</button>
        </div>
      </div>

      <ul className="dif-candidate-list" role="list" data-testid="dif-candidate-list">
        {importable.map((c) => (
          <li key={c.bookJsonPath} className="dif-candidate-row" role="listitem">
            <button
              className="dif-candidate-check"
              onClick={() => toggleCandidate(c.bookJsonPath)}
              aria-pressed={selected.has(c.bookJsonPath)}
              aria-label={`选择 ${c.metadata?.title ?? c.bookJsonPath}`}
            >
              {selected.has(c.bookJsonPath) ? <IconCheck size={14} /> : <IconSquare size={14} />}
            </button>
            <div className="dif-candidate-info">
              <span className="dif-candidate-title">{c.metadata?.title ?? '未知书名'}</span>
              <span className="dif-candidate-path">{c.bookJsonPath}</span>
              {c.status === 'duplicate' && (
                <span className="dif-candidate-tag dif-candidate-tag-warn" title="同 bookId 不同路径，将作为副本导入">
                  疑似副本
                </span>
              )}
            </div>
          </li>
        ))}
        {alreadyIndexed.map((c) => (
          <li key={c.bookJsonPath} className="dif-candidate-row dif-candidate-indexed" role="listitem">
            <IconCheck size={14} className="dif-indexed-icon" />
            <div className="dif-candidate-info">
              <span className="dif-candidate-title">{c.metadata?.title ?? '未知书名'}</span>
              <span className="dif-candidate-tag">已在书架</span>
            </div>
          </li>
        ))}
        {errors.map((c) => (
          <li key={c.bookJsonPath} className="dif-candidate-row dif-candidate-error" role="listitem">
            <IconAlertTriangle size={14} />
            <div className="dif-candidate-info">
              <span className="dif-candidate-path">{c.bookJsonPath}</span>
              <span className="dif-candidate-tag">{c.errorDetail ?? c.status}</span>
            </div>
          </li>
        ))}
      </ul>

      {error && (
        <div className="dif-error" role="alert">
          <IconAlertTriangle size={13} /> {error}
        </div>
      )}

      <div className="dif-footer">
        <button className="dif-cancel-btn" onClick={() => setStep('idle')}>取消</button>
        <button
          className="dif-import-btn"
          onClick={() => void handleImport()}
          disabled={selected.size === 0}
          data-testid="dif-import-btn"
        >
          <IconImport size={13} />
          导入 {selected.size} 本
        </button>
      </div>
    </div>
  )
}
