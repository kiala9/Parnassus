import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CodexEntry, CodexEntryInput, CodexKind } from '@muses/writing-contracts'
import { IconX } from '../../icons.js'
import { CodexDetail } from './CodexDetail.js'
import { CodexRail } from './CodexRail.js'
import { useCodex } from './hooks/useCodex.js'
import { registerWorkshopDirtyGuard } from './workshop-dirty-registry.js'
import './CodexScreen.css'

export interface CodexScreenProps {
  readonly bookId: string
  readonly bookTitle: string
  readonly onClose: () => void
  /**
   * Confirmation prompt shown before discarding unsaved detail edits.
   * Defaults to window.confirm; tests inject a deterministic stub.
   */
  readonly confirmDiscard?: (message: string) => boolean
}

const DISCARD_MESSAGE = '秘典词条有未保存的修改，离开将丢弃更改。继续？'

function defaultConfirm(message: string): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') {
    return true
  }
  return window.confirm(message)
}

const KIND_LABELS: Record<CodexKind, string> = {
  character: '角色',
  world_rule: '世界规则',
  cheat: '金手指',
  glossary: '术语',
  hook: '伏笔',
  secret: '秘密',
}

const KIND_ORDER: readonly CodexKind[] = [
  'character',
  'world_rule',
  'cheat',
  'glossary',
  'hook',
  'secret',
]

function makeDraft(kind: CodexKind): CodexEntryInput {
  const base = {
    name: '新词条',
    aliases: [],
    tags: [],
    status: 'active' as const,
    links: [],
    source: 'manual' as const,
    legacyKeys: [],
  }

  switch (kind) {
    case 'character':
      return {
        ...base,
        kind,
        data: { role: 'minor', knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
      }
    case 'hook':
      return { ...base, kind, data: { description: '', type: 'mystery', startChapter: 0 } }
    case 'secret':
      return { ...base, kind, data: { text: '', secretKind: 'other', status: 'hidden', clues: [] } }
    case 'world_rule':
      return { ...base, kind, data: { ruleType: 'general', scope: 'universal', constraints: [] } }
    case 'cheat':
      return { ...base, kind, data: { cheatType: 'system', maxLevel: 1, abilities: [], usageConstraints: [] } }
    case 'glossary':
      return { ...base, kind, data: { fields: {} } }
  }
}

function matchesQuery(entry: CodexEntry, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    entry.name.toLowerCase().includes(q)
    || entry.aliases.some((alias) => alias.toLowerCase().includes(q))
  )
}

export function CodexScreen({ bookId, bookTitle, onClose, confirmDiscard }: CodexScreenProps) {
  const { entries, loading, error, upsert } = useCodex(bookId)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [detailDirty, setDetailDirty] = useState(false)
  const confirmFn = confirmDiscard ?? defaultConfirm

  // Live ref so the registered guard reads the current dirty value
  // without re-registering on every edit (mirrors workshop-context).
  const detailDirtyRef = useRef(false)
  detailDirtyRef.current = detailDirty

  const guardDirty = useCallback((): boolean => {
    if (!detailDirtyRef.current) return true
    if (!confirmFn(DISCARD_MESSAGE)) return false
    setDetailDirty(false)
    return true
  }, [confirmFn])

  // Register with the workshop dirty registry so an app-level leave
  // (use-book open/create/close) also prompts before discarding.
  useEffect(() => registerWorkshopDirtyGuard(() => guardDirty()), [guardDirty])

  const groups = useMemo(
    () => KIND_ORDER.map((kind) => ({
      kind,
      label: KIND_LABELS[kind],
      entries: entries.filter((entry) => entry.kind === kind && matchesQuery(entry, query)),
    })),
    [entries, query],
  )

  const selectedEntry = useMemo(
    () => (selectedId ? entries.find((entry) => entry.id === selectedId) ?? null : null),
    [entries, selectedId],
  )

  const handleNew = async (kind: CodexKind) => {
    if (!guardDirty()) return
    // Create OCC: expectedVersion must be null (no current-version lookup).
    const saved = await upsert(makeDraft(kind), null)
    if (saved) setSelectedId(saved.id)
  }

  const handleSelect = (id: string) => {
    if (id === selectedId) return
    if (!guardDirty()) return
    setSelectedId(id)
  }

  const handleClose = () => {
    if (!guardDirty()) return
    onClose()
  }

  return (
    <div className="codex-screen app">
      <header className="titlebar codex-titlebar">
        <span className="tname">
          Parnassus · <b>《{bookTitle}》</b>
        </span>
        <span className="tcrumb">Workshop ▸ Codex 秘典</span>
        <button
          type="button"
          className="codex-close util-btn util-btn-icon"
          onClick={handleClose}
          aria-label="关闭秘典"
          title="关闭秘典"
        >
          <IconX size={14} />
        </button>
      </header>

      <div className="two codex-two">
        <CodexRail
          groups={groups}
          selectedId={selectedId}
          query={query}
          totalCount={entries.length}
          onQuery={setQuery}
          onSelect={handleSelect}
          onNew={(kind) => void handleNew(kind)}
        />

        <div className="detail codex-detail">
          {error && <div className="codex-screen-error">{error}</div>}
          {loading && <div className="codex-screen-loading">读取秘典中…</div>}
          {!loading && entries.length === 0 && (
            <div className="codex-screen-empty">暂无秘典词条</div>
          )}
          {selectedEntry ? (
            <CodexDetail bookId={bookId} entry={selectedEntry} onDirtyChange={setDetailDirty} />
          ) : (
            !loading && entries.length > 0 && (
              <div className="codex-detail-empty">选择左侧词条</div>
            )
          )}
        </div>
      </div>
    </div>
  )
}
