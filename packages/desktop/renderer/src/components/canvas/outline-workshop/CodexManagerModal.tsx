import { useMemo, useState } from 'react'
import type { CodexEntry, CodexEntryInput, CodexKind } from '@muses/writing-contracts'
import { IconEdit, IconPlus, IconTrash, IconX } from '../../icons.js'
import { CodexEntryModal } from './CodexEntryModal.js'
import { useCodex } from './hooks/useCodex.js'
import './CodexEntryModal.css'
import './scratchpad/CodexTab.css'

interface CodexManagerModalProps {
  bookId: string
  bookTitle: string
  onClose: () => void
}

const KIND_LABELS: Record<CodexKind, string> = {
  character: '角色',
  hook: '伏笔',
  secret: '秘密',
  world_rule: '世界规则',
  cheat: '金手指',
  glossary: '术语',
}

const KIND_ORDER: readonly CodexKind[] = [
  'character',
  'hook',
  'secret',
  'world_rule',
  'cheat',
  'glossary',
]

function makeDraft(kind: CodexKind): CodexEntry {
  const base = {
    id: '',
    kind,
    name: '新词条',
    version: 1,
    aliases: [],
    tags: [],
    status: 'active',
    links: [],
    source: 'manual',
    legacyKeys: [],
    createdAt: '',
    updatedAt: '',
  } satisfies Omit<CodexEntry, 'data'>

  switch (kind) {
    case 'character':
      return { ...base, kind, data: { role: 'minor', knownInfo: [], unknownInfo: [] } }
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

export function CodexManagerModal({
  bookId,
  bookTitle,
  onClose,
}: CodexManagerModalProps) {
  const { entries, loading, error, remove, reload } = useCodex(bookId)
  const [kind, setKind] = useState<CodexKind>('character')
  const [editing, setEditing] = useState<CodexEntry | null>(null)
  const grouped = useMemo(
    () => KIND_ORDER.map((entryKind) => ({
      kind: entryKind,
      entries: entries.filter((entry) => entry.kind === entryKind),
    })),
    [entries],
  )

  const closeEditor = () => {
    setEditing(null)
    void reload()
  }

  const deleteEntry = async (entry: CodexEntry) => {
    if (!window.confirm(`删除「${entry.name}」？`)) return
    await remove(entry.id)
  }

  return (
    <div className="codex-modal-overlay">
      <div
        className="codex-modal codex-manager-modal"
        role="dialog"
        aria-modal="true"
        aria-label="秘典管理"
      >
        <header className="codex-modal-h codex-manager-head">
          <div>
            <span className="codex-manager-book">{bookTitle}</span>
            <strong>秘典管理</strong>
          </div>
          <button
            type="button"
            className="util-btn util-btn-icon"
            onClick={onClose}
            aria-label="关闭秘典管理"
            title="关闭秘典管理"
          >
            <IconX size={14} />
          </button>
        </header>

        <div className="codex-modal-b codex-manager-body">
          <div className="codex-manager-create">
            <label>
              <span>类型</span>
              <select
                value={kind}
                aria-label="词条类型"
                onChange={(event) => setKind(event.currentTarget.value as CodexKind)}
              >
                {KIND_ORDER.map((entryKind) => (
                  <option key={entryKind} value={entryKind}>
                    {KIND_LABELS[entryKind]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="util-btn"
              onClick={() => setEditing(makeDraft(kind))}
            >
              <IconPlus size={13} />
              <span>新建词条</span>
            </button>
          </div>

          {error && <div className="codex-manager-error">{error}</div>}
          {loading && <div className="codex-empty">读取秘典中</div>}
          {!loading && entries.length === 0 && <div className="codex-empty">暂无秘典词条</div>}

          <div className="codex-manager-groups">
            {grouped.map((group) => (
              <section className="codex-tab" key={group.kind} aria-label={KIND_LABELS[group.kind]}>
                <div className="codex-group-h">
                  <span>{KIND_LABELS[group.kind]}</span>
                  <span className="codex-group-n">{group.entries.length}</span>
                </div>
                {group.entries.length > 0 && (
                  <div className="codex-list">
                    {group.entries.map((entry) => (
                      <article className="codex-entry codex-manager-entry" key={entry.id}>
                        <button
                          type="button"
                          className="codex-manager-entry-main"
                          onClick={() => setEditing(entry)}
                        >
                          <span className="codex-k">{entry.name}</span>
                          <span className="codex-v">{entry.description ?? KIND_LABELS[entry.kind]}</span>
                        </button>
                        <div className="codex-manager-entry-actions">
                          <button
                            type="button"
                            className="util-btn util-btn-icon"
                            onClick={() => setEditing(entry)}
                            aria-label={`编辑 ${entry.name}`}
                          >
                            <IconEdit size={13} />
                          </button>
                          <button
                            type="button"
                            className="util-btn util-btn-icon"
                            onClick={() => void deleteEntry(entry)}
                            aria-label={`删除 ${entry.name}`}
                          >
                            <IconTrash size={13} />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        </div>
      </div>
      {editing && (
        <CodexEntryModal
          bookId={bookId}
          entry={editing}
          onClose={closeEditor}
        />
      )}
    </div>
  )
}
