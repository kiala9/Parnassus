import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { computeAnchor } from '@muses/writing-contracts'
import type {
  MarkerIssue,
  MarkerIssueStates,
} from '../../../../../shared/ipc-contract'
import {
  parseRolesSection,
  serializeRoles,
  type ParsedRole,
} from './workshop-parsers'
import {
  IconChevronDown,
  IconChevronRight,
  IconPlus,
  IconTrash,
} from '../../icons'
import { SectionAnnotationEditor } from './SectionAnnotationEditor'

export interface RolesFormEditorProps {
  raw: string
  markerIssues?: readonly MarkerIssue[]
  markerIssueStates?: MarkerIssueStates
  onContentChange: (newRaw: string) => void
  disabled?: boolean
  /** Renders a single issue card, supplied by the parent so the form
   *  can keep its context dependencies (bookId, dispatch, etc.) shallow. */
  renderIssueCard: (issue: MarkerIssue) => ReactNode
  /** Optional stream region (charStart/charEnd in section coordinates).
   *  RolesFormEditor maps it to the role whose content contains those
   *  offsets and translates to that role's local coordinates. */
  streamRegion?: { from: number; to: number } | null
}

interface RoleBlockInfo {
  index: number
  content: string
  /** Half-open document offsets of role.content inside `raw`. */
  contentFrom: number
  contentTo: number
}

interface ResolvedRoleIssues {
  /** Issues whose evidence resolves to exactly one role's content. */
  perRole: Map<number, MarkerIssue[]>
  /** Issues that matched zero or multiple roles — left for AuditPanel. */
  stale: MarkerIssue[]
}

/**
 * Walk the raw text once to discover each role block's content offsets.
 * Mirrors parseRolesSection but tracks positions so per-role markers
 * can be re-anchored against the role's local content.
 */
function indexRoleBlocks(raw: string, roles: ParsedRole[]): RoleBlockInfo[] {
  const info: RoleBlockInfo[] = []
  const roleDelimiter = /^---\s*ROLE\s*---\s*$/im
  const contentDelimiter = /^---\s*CONTENT\s*---\s*$/im

  let cursor = 0
  let roleIdx = 0
  while (roleIdx < roles.length) {
    const remaining = raw.slice(cursor)
    const roleMatch = remaining.match(roleDelimiter)
    if (!roleMatch || roleMatch.index === undefined) break
    const roleAt = cursor + roleMatch.index + roleMatch[0].length
    // Locate the corresponding ---CONTENT--- after this role header.
    const afterRoleHead = raw.slice(roleAt)
    const contentMatch = afterRoleHead.match(contentDelimiter)
    if (!contentMatch || contentMatch.index === undefined) {
      // Malformed block — skip but keep cursor moving so we don't loop.
      cursor = roleAt
      roleIdx++
      continue
    }
    const contentFrom = roleAt + contentMatch.index + contentMatch[0].length
    // Content ends at the next role boundary OR end of doc.
    const afterContentHead = raw.slice(contentFrom)
    const nextRole = afterContentHead.match(roleDelimiter)
    const contentTo =
      nextRole && nextRole.index !== undefined
        ? contentFrom + nextRole.index
        : raw.length
    info.push({
      index: roleIdx,
      content: roles[roleIdx]!.content,
      contentFrom,
      contentTo,
    })
    cursor = contentTo
    roleIdx++
  }
  return info
}

/**
 * Per sumi review: collect ALL block matches for each issue. Inline
 * placement only when exactly one role matches; otherwise treat the
 * issue as stale and let it surface in the AuditPanel only.
 */
function resolveRoleMarkers(
  issues: readonly MarkerIssue[],
  blocks: RoleBlockInfo[],
): ResolvedRoleIssues {
  const perRole = new Map<number, MarkerIssue[]>()
  const stale: MarkerIssue[] = []
  for (const issue of issues) {
    if (issue.section !== 'roles') continue
    const matches: Array<{ block: RoleBlockInfo; localFrom: number; localTo: number }> = []
    for (const block of blocks) {
      const localAnchor = computeAnchor(issue.evidence, block.content)
      if (
        localAnchor.matchQuality === 'none' ||
        localAnchor.charStart === undefined ||
        localAnchor.charEnd === undefined
      ) {
        continue
      }
      matches.push({
        block,
        localFrom: localAnchor.charStart,
        localTo: localAnchor.charEnd,
      })
    }
    if (matches.length === 1) {
      const { block, localFrom, localTo } = matches[0]!
      const localised: MarkerIssue = {
        ...issue,
        anchor: {
          ...issue.anchor,
          charStart: localFrom,
          charEnd: localTo,
          // Re-derive line within the role's local content.
          line: lineOfOffset(block.content, localFrom),
        },
      }
      const list = perRole.get(block.index) ?? []
      list.push(localised)
      perRole.set(block.index, list)
    } else {
      stale.push(issue)
    }
  }
  return { perRole, stale }
}

function lineOfOffset(text: string, offset: number): number {
  let line = 1
  for (let i = 0; i < Math.min(offset, text.length); i++) {
    if (text[i] === '\n') line++
  }
  return line
}

export function RolesFormEditor({
  raw,
  markerIssues,
  onContentChange,
  disabled,
  renderIssueCard,
  streamRegion,
}: RolesFormEditorProps) {
  const parsed = useMemo(() => parseRolesSection(raw), [raw])
  const blocks = useMemo(
    () => indexRoleBlocks(raw, parsed.roles),
    [raw, parsed.roles],
  )
  const resolved = useMemo(
    () => resolveRoleMarkers(markerIssues ?? [], blocks),
    [markerIssues, blocks],
  )

  // Expanded state per role index. Default: expand the first role + any
  // role that owns open marker issues (so user lands on relevant content).
  const [expanded, setExpanded] = useState<Set<number>>(() => {
    const init = new Set<number>()
    if (parsed.roles.length > 0) init.add(0)
    for (const idx of resolved.perRole.keys()) init.add(idx)
    return init
  })
  // Track the maximum role count seen; re-expand first role when role list
  // grows (e.g. user adds one) so the new card is visible.
  const prevRoleCount = useRef(parsed.roles.length)
  useEffect(() => {
    if (parsed.roles.length > prevRoleCount.current) {
      setExpanded((prev) => {
        const next = new Set(prev)
        next.add(parsed.roles.length - 1)
        return next
      })
    }
    prevRoleCount.current = parsed.roles.length
  }, [parsed.roles.length])

  const emitChange = (
    nextRoles: ParsedRole[],
    nextPreamble: string = parsed.preamble,
  ) => {
    onContentChange(serializeRoles(nextRoles, nextPreamble))
  }

  const updateRole = (idx: number, mutate: (role: ParsedRole) => ParsedRole) => {
    const nextRoles = parsed.roles.map((r, i) => (i === idx ? mutate(r) : r))
    emitChange(nextRoles)
  }

  const updateRoleMeta = (idx: number, key: string, value: string) => {
    updateRole(idx, (role) => ({
      ...role,
      meta: { ...role.meta, [key]: value },
      ...(key === 'name' ? { name: value } : {}),
      ...(key === 'tier' ? { tier: value } : {}),
    }))
  }

  const renameRoleMetaKey = (idx: number, oldKey: string, newKey: string) => {
    if (newKey === '' || oldKey === newKey) return
    updateRole(idx, (role) => {
      const nextMeta: Record<string, string> = {}
      for (const [k, v] of Object.entries(role.meta)) {
        if (k === oldKey) nextMeta[newKey] = v
        else nextMeta[k] = v
      }
      return { ...role, meta: nextMeta }
    })
  }

  const removeRoleMeta = (idx: number, key: string) => {
    updateRole(idx, (role) => {
      const nextMeta = { ...role.meta }
      delete nextMeta[key]
      return { ...role, meta: nextMeta }
    })
  }

  const addRoleMeta = (idx: number) => {
    updateRole(idx, (role) => {
      let candidate = 'note'
      let i = 1
      while (role.meta[candidate] !== undefined) {
        candidate = `note${++i}`
      }
      return { ...role, meta: { ...role.meta, [candidate]: '' } }
    })
  }

  const setRoleContent = (idx: number, content: string) => {
    updateRole(idx, (role) => ({ ...role, content }))
  }

  const addRole = () => {
    const nextRoles: ParsedRole[] = [
      ...parsed.roles,
      {
        name: '(未命名)',
        tier: 'unknown',
        meta: { name: '(未命名)', tier: 'unknown' },
        content: '',
      },
    ]
    emitChange(nextRoles)
    setExpanded((prev) => new Set(prev).add(parsed.roles.length))
  }

  const removeRole = (idx: number) => {
    const nextRoles = parsed.roles.filter((_, i) => i !== idx)
    emitChange(nextRoles)
  }

  const toggleExpanded = (idx: number) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  return (
    <div className="aw-roles-form">
      {parsed.preamble && (
        <div className="aw-roles-form-preamble">
          {parsed.preamble}
        </div>
      )}
      <ul className="aw-roles-form-list">
        {parsed.roles.map((role, idx) => {
          const block = blocks[idx]
          const issues = resolved.perRole.get(idx) ?? []
          const isExpanded = expanded.has(idx)
          // Translate the section-level stream region to role-local
          // coordinates when it falls inside this role's content range.
          const localStreamRegion =
            streamRegion &&
            block &&
            streamRegion.from >= block.contentFrom &&
            streamRegion.to <= block.contentTo
              ? {
                  from: streamRegion.from - block.contentFrom,
                  to: streamRegion.to - block.contentFrom,
                }
              : null
          return (
            <li key={idx} className="aw-role-form-card">
              <header className="aw-role-form-head">
                <button
                  type="button"
                  className="aw-role-form-toggle"
                  onClick={() => toggleExpanded(idx)}
                  aria-expanded={isExpanded}
                >
                  {isExpanded ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
                </button>
                <input
                  type="text"
                  className="aw-role-form-name"
                  value={role.name}
                  onChange={(e) => updateRoleMeta(idx, 'name', e.target.value)}
                  disabled={disabled}
                  placeholder="角色名"
                  aria-label={`角色 ${idx + 1} 名称`}
                />
                <input
                  type="text"
                  className="aw-role-form-tier"
                  value={role.tier}
                  onChange={(e) => updateRoleMeta(idx, 'tier', e.target.value)}
                  disabled={disabled}
                  placeholder="tier"
                  aria-label={`角色 ${idx + 1} tier`}
                />
                {issues.length > 0 && (
                  <span className="aw-role-form-issue-count" title={`${issues.length} 条标注`}>
                    {issues.length}
                  </span>
                )}
                <button
                  type="button"
                  className="aw-role-form-remove"
                  onClick={() => removeRole(idx)}
                  disabled={disabled}
                  title="删除此角色"
                  aria-label={`删除角色 ${role.name}`}
                >
                  <IconTrash size={11} />
                </button>
              </header>

              {isExpanded && (
                <div className="aw-role-form-body">
                  <RoleMetaList
                    role={role}
                    onUpdateValue={(key, value) => updateRoleMeta(idx, key, value)}
                    onRenameKey={(oldKey, newKey) => renameRoleMetaKey(idx, oldKey, newKey)}
                    onRemove={(key) => removeRoleMeta(idx, key)}
                    onAdd={() => addRoleMeta(idx)}
                    disabled={disabled}
                  />
                  <div className="aw-role-form-content">
                    <SectionAnnotationEditor
                      value={role.content}
                      editable={!disabled}
                      onChange={(next) => setRoleContent(idx, next)}
                      issues={issues}
                      streamRegion={localStreamRegion}
                      livePreview
                      renderIssueCard={renderIssueCard}
                    />
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div className="aw-roles-form-actions">
        <button
          type="button"
          className="aw-btn"
          onClick={addRole}
          disabled={disabled}
        >
          <IconPlus size={11} />
          <span>添加角色</span>
        </button>
        {resolved.stale.length > 0 && (
          <span className="aw-roles-form-stale-hint" title="无法定位的标注会显示在右侧 Reviewer 列表里">
            {resolved.stale.length} 条标注无法定位，仅在右侧显示
          </span>
        )}
      </div>
    </div>
  )
}

const RESERVED_META_KEYS = new Set(['name', 'tier'])

function RoleMetaList({
  role,
  onUpdateValue,
  onRenameKey,
  onRemove,
  onAdd,
  disabled,
}: {
  role: ParsedRole
  onUpdateValue: (key: string, value: string) => void
  onRenameKey: (oldKey: string, newKey: string) => void
  onRemove: (key: string) => void
  onAdd: () => void
  disabled: boolean | undefined
}) {
  const extras = Object.entries(role.meta).filter(
    ([k]) => !RESERVED_META_KEYS.has(k),
  )
  return (
    <div className="aw-role-form-meta">
      {extras.map(([key, value]) => (
        <RoleMetaRow
          key={key}
          metaKey={key}
          value={value}
          onValueChange={(v) => onUpdateValue(key, v)}
          onKeyChange={(nextKey) => onRenameKey(key, nextKey)}
          onRemove={() => onRemove(key)}
          disabled={disabled}
        />
      ))}
      <button
        type="button"
        className="aw-role-form-meta-add"
        onClick={onAdd}
        disabled={disabled}
      >
        <IconPlus size={10} />
        <span>添加字段</span>
      </button>
    </div>
  )
}

function RoleMetaRow({
  metaKey,
  value,
  onValueChange,
  onKeyChange,
  onRemove,
  disabled,
}: {
  metaKey: string
  value: string
  onValueChange: (next: string) => void
  onKeyChange: (next: string) => void
  onRemove: () => void
  disabled: boolean | undefined
}) {
  // Local buffer for the key input so renames commit on blur rather than
  // per keystroke (avoids re-rendering the row mid-typing — the key is
  // also the map identity, so a per-keystroke rename would lose focus).
  const [keyDraft, setKeyDraft] = useState(metaKey)
  useEffect(() => {
    setKeyDraft(metaKey)
  }, [metaKey])

  return (
    <div className="aw-role-form-meta-row">
      <input
        type="text"
        className="aw-role-form-meta-key"
        value={keyDraft}
        onChange={(e) => setKeyDraft(e.target.value)}
        onBlur={() => {
          if (keyDraft !== metaKey) onKeyChange(keyDraft)
        }}
        disabled={disabled}
        aria-label="字段名"
      />
      <input
        type="text"
        className="aw-role-form-meta-value"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        disabled={disabled}
        aria-label={`${metaKey} 值`}
      />
      <button
        type="button"
        className="aw-role-form-meta-remove"
        onClick={onRemove}
        disabled={disabled}
        title="删除此字段"
      >
        <IconTrash size={10} />
      </button>
    </div>
  )
}
