import type { CodexEntry, CodexKind } from '@muses/writing-contracts'
import {
  IconAlertTriangle,
  IconEye,
  IconFileText,
  IconFolder,
  IconHexagon,
  IconLock,
  IconPin,
  IconPlus,
  IconSearch,
  IconSparkle,
  IconUser,
} from '../../icons.js'

export interface CodexRailGroup {
  readonly kind: CodexKind
  readonly label: string
  readonly entries: CodexEntry[]
}

export interface CodexRailPendingProposal {
  readonly id: string
  readonly label: string
}

export interface CodexRailProps {
  readonly groups: CodexRailGroup[]
  readonly selectedId: string | null
  readonly query: string
  readonly totalCount: number
  readonly onQuery: (q: string) => void
  readonly onSelect: (id: string) => void
  readonly onNew: (kind: CodexKind) => void
  /** Pending codex change proposals (P9 review). */
  readonly pendingProposals?: readonly CodexRailPendingProposal[]
  readonly selectedProposalId?: string | null
  readonly onSelectProposal?: (id: string) => void
}

const KIND_ICONS: Record<CodexKind, typeof IconUser> = {
  character: IconUser,
  world_rule: IconHexagon,
  cheat: IconSparkle,
  glossary: IconFileText,
  hook: IconPin,
  secret: IconLock,
}

function KindIcon({ kind }: { kind: CodexKind }) {
  const Icon = KIND_ICONS[kind]
  return (
    <span className="ekind" aria-hidden="true">
      <Icon size={14} />
    </span>
  )
}

function SectionIcon({ kind }: { kind: CodexKind }) {
  const Icon = KIND_ICONS[kind]
  return <Icon size={13} />
}

export function CodexRail({
  groups,
  selectedId,
  query,
  totalCount,
  onQuery,
  onSelect,
  onNew,
  pendingProposals = [],
  selectedProposalId = null,
  onSelectProposal,
}: CodexRailProps) {
  const visibleGroups = groups.filter((group) => group.entries.length > 0)
  const hasVisibleEntries = visibleGroups.length > 0
  const pendingCount = pendingProposals.length

  return (
    <aside className="rail codex-rail">
      <div className="rail-top">
        <label className="search codex-search">
          <IconSearch size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder="搜索词条…"
            aria-label="搜索词条"
            onChange={(event) => onQuery(event.currentTarget.value)}
          />
        </label>
      </div>

      {pendingCount > 0 && (
        <div className="railsec codex-rail-pending" aria-label={`待审变更 ${pendingCount}`}>
          <h4>
            <IconAlertTriangle size={13} aria-hidden="true" />
            待审变更
            <span className="railsec-meta">
              <span className="ct">{pendingCount}</span>
            </span>
          </h4>
          {pendingProposals.map((proposal) => (
            <button
              key={proposal.id}
              type="button"
              className={`entry codex-entry codex-proposal-entry${
                selectedProposalId === proposal.id ? ' on' : ''
              }`}
              onClick={() => onSelectProposal?.(proposal.id)}
            >
              <span className="ekind" aria-hidden="true">
                <IconAlertTriangle size={14} />
              </span>
              <span className="stt draft" aria-hidden="true" />
              <span className="ename">{proposal.label}</span>
            </button>
          ))}
        </div>
      )}

      {groups.map((group) => (
        <div className="railsec" key={group.kind}>
          <h4>
            <SectionIcon kind={group.kind} />
            {group.label}
            <span className="railsec-meta">
              <span className="ct">{group.entries.length}</span>
              <button
                type="button"
                className="codex-rail-add util-btn util-btn-icon"
                onClick={() => onNew(group.kind)}
                aria-label={`新建${group.label}`}
                title={`新建${group.label}`}
              >
                <IconPlus size={12} aria-hidden="true" />
              </button>
            </span>
          </h4>
          {group.entries.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`entry codex-entry${selectedId === entry.id ? ' on' : ''}`}
              onClick={() => onSelect(entry.id)}
            >
              <KindIcon kind={entry.kind} />
              <span
                className={`stt ${entry.status === 'draft' ? 'draft' : 'active'}`}
                aria-hidden="true"
              />
              <span className="ename">{entry.name}</span>
              {(entry.revealChapter ?? 0) > 0 && (
                <span
                  className="reveal-lock"
                  title={`reveal-gated · 第 ${entry.revealChapter} 章揭示`}
                  aria-label={`第 ${entry.revealChapter} 章揭示`}
                >
                  <IconEye size={12} />
                </span>
              )}
              <span className="ever">v{entry.version}</span>
            </button>
          ))}
          {group.entries.length === 0 && !query.trim() && (
            <button
              type="button"
              className="railnew"
              onClick={() => onNew(group.kind)}
            >
              <IconPlus size={14} aria-hidden="true" />
              新建{group.label}
            </button>
          )}
        </div>
      ))}

      {!hasVisibleEntries && query.trim() && pendingCount === 0 && (
        <div className="codex-rail-empty">无匹配词条</div>
      )}

      <div className="railfoot">
        <IconFolder size={12} aria-hidden="true" />
        codex.json · {totalCount} 词条
        {pendingCount > 0 ? ` · 待审 ${pendingCount}` : ''}
      </div>
    </aside>
  )
}
