import { useCallback, useEffect, useState } from 'react'
import type {
  CharacterCodexEntry,
  CheatCodexEntry,
  CodexEntry,
  CodexEntryInput,
  GlossaryCodexEntry,
  WorldRuleCodexEntry,
} from '@muses/writing-contracts'
import {
  IconFileText,
  IconHexagon,
  IconLock,
  IconPin,
  IconSave,
  IconSparkle,
  IconTrash,
  IconUser,
} from '../../icons.js'
import { useCodex } from './hooks/useCodex.js'
import { CharacterForm } from './codex-detail/CharacterForm.js'
import { CheatForm } from './codex-detail/CheatForm.js'
import { EnvelopeFields, type EnvelopeBase } from './codex-detail/EnvelopeFields.js'
import { GlossaryForm } from './codex-detail/GlossaryForm.js'
import { HookSecretStub } from './codex-detail/HookSecretStub.js'
import { WorldRuleForm } from './codex-detail/WorldRuleForm.js'
import './CodexDetail.css'

export interface CodexDetailProps {
  readonly bookId: string
  readonly entry: CodexEntry
  readonly onClose?: () => void
  /** Reports unsaved-edit state up so the screen can guard navigation. */
  readonly onDirtyChange?: (dirty: boolean) => void
  /** Planned total chapters (bible) — forwarded to CharacterForm's GrowthArc. */
  readonly plannedChapters?: number | undefined
}

const SOURCE_LABELS = {
  manual: '手动',
  extracted: '提取',
  migrated: '迁移',
  architect: '架构',
  reconciler: '调和',
} as const

const KIND_AVATAR_ICONS = {
  character: IconUser,
  world_rule: IconHexagon,
  cheat: IconSparkle,
  glossary: IconFileText,
  hook: IconPin,
  secret: IconLock,
} as const

function toCodexEntryInput(entry: CodexEntry): CodexEntryInput {
  const envelope = {
    ...(entry.id.trim() ? { id: entry.id } : {}),
    name: entry.name,
    aliases: entry.aliases,
    tags: entry.tags,
    status: entry.status,
    ...(entry.revealChapter !== undefined ? { revealChapter: entry.revealChapter } : {}),
    ...(entry.visibilityRange !== undefined ? { visibilityRange: entry.visibilityRange } : {}),
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    ...(entry.notes !== undefined ? { notes: entry.notes } : {}),
    links: entry.links,
    source: entry.source,
    ...(entry.sourceChapter !== undefined ? { sourceChapter: entry.sourceChapter } : {}),
    legacyKeys: entry.legacyKeys,
  }

  switch (entry.kind) {
    case 'character':
      return { ...envelope, kind: 'character', data: entry.data }
    case 'world_rule':
      return { ...envelope, kind: 'world_rule', data: entry.data }
    case 'cheat':
      return { ...envelope, kind: 'cheat', data: entry.data }
    case 'glossary':
      return { ...envelope, kind: 'glossary', data: entry.data }
    case 'hook':
      return { ...envelope, kind: 'hook', data: entry.data }
    case 'secret':
      return { ...envelope, kind: 'secret', data: entry.data }
  }
}

function toEnvelopeBase(entry: CodexEntry): EnvelopeBase {
  return {
    aliases: entry.aliases,
    status: entry.status,
    tags: entry.tags,
    ...(entry.name !== undefined ? { name: entry.name } : {}),
    ...(entry.revealChapter !== undefined ? { revealChapter: entry.revealChapter } : {}),
    ...(entry.visibilityRange !== undefined ? { visibilityRange: entry.visibilityRange } : {}),
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    ...(entry.notes !== undefined ? { notes: entry.notes } : {}),
  }
}

export function CodexDetail({ bookId, entry, onClose, onDirtyChange, plannedChapters }: CodexDetailProps) {
  const { upsert, remove } = useCodex(bookId)
  const [draft, setDraft] = useState<CodexEntry>(entry)
  const [dirty, setDirty] = useState(false)
  const codexAvailable = Boolean(window.muses?.codex)

  useEffect(() => {
    setDraft(entry)
    setDirty(false)
  }, [entry])

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  const patch = useCallback((next: Partial<CodexEntry>) => {
    setDraft((current) => ({ ...current, ...next } as CodexEntry))
    setDirty(true)
  }, [])

  const patchEnvelope = useCallback((base: EnvelopeBase) => {
    patch(base)
  }, [patch])

  const save = useCallback(async () => {
    // Update OCC: pass the version actually read into this draft (no lookup).
    await upsert(toCodexEntryInput(draft), draft.version)
    setDirty(false)
  }, [draft, upsert])

  const deleteEntry = useCallback(async () => {
    if (!draft.id) return
    if (!window.confirm(`删除「${draft.name}」？`)) return
    // Delete OCC: pass the version actually read into this draft (no lookup).
    await remove(draft.id, draft.version)
    onClose?.()
  }, [draft.id, draft.name, draft.version, onClose, remove])

  const AvatarIcon = KIND_AVATAR_ICONS[draft.kind]

  return (
    <div className="codex-detail-panel">
      <div className="dhead">
        <div className="davatar" aria-hidden="true">
          <AvatarIcon size={24} />
        </div>
        <div className="dtitle">
          <input
            className="nameinput"
            value={draft.name}
            aria-label="词条名称"
            onChange={(event) => patch({ name: event.currentTarget.value })}
          />
          <div className="row2">
            <span className="kindbadge">{draft.kind}</span>
            <span className="verbadge">
              version {draft.version} · {SOURCE_LABELS[draft.source]}
              {dirty ? ' · 未保存' : ''}
            </span>
          </div>
        </div>
        <div className="dactions">
          {codexAvailable && (
            <button
              type="button"
              className="iconbtn"
              title="保存"
              aria-label="保存"
              onClick={() => void save()}
            >
              <IconSave size={15} />
            </button>
          )}
          <button
            type="button"
            className="iconbtn danger"
            title="删除"
            aria-label="删除"
            onClick={() => void deleteEntry()}
          >
            <IconTrash size={15} />
          </button>
        </div>
      </div>

      <EnvelopeFields base={toEnvelopeBase(draft)} onChange={patchEnvelope} />

      {draft.kind === 'character' && (
        <CharacterForm
          data={(draft as CharacterCodexEntry).data}
          onChange={(data) => patch({ data } as Partial<CodexEntry>)}
          plannedChapters={plannedChapters}
        />
      )}
      {draft.kind === 'world_rule' && (
        <WorldRuleForm
          data={(draft as WorldRuleCodexEntry).data}
          onChange={(data) => patch({ data } as Partial<CodexEntry>)}
        />
      )}
      {draft.kind === 'cheat' && (
        <CheatForm
          data={(draft as CheatCodexEntry).data}
          onChange={(data) => patch({ data } as Partial<CodexEntry>)}
        />
      )}
      {draft.kind === 'glossary' && (
        <GlossaryForm
          data={(draft as GlossaryCodexEntry).data}
          onChange={(data) => patch({ data } as Partial<CodexEntry>)}
        />
      )}
      {(draft.kind === 'hook' || draft.kind === 'secret') && (
        <HookSecretStub entry={draft} />
      )}
    </div>
  )
}
