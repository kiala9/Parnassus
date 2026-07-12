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
import type { SectionRewriteTarget } from './useSectionRewrite'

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
  /** Semantic rewrite target in section coordinates; localized via editorFrom/editorTo. */
  rewriteTarget?: SectionRewriteTarget
  /** When set, auto-expand the role that owns the issue and forward the
   *  request to that role's nested editor (with a fresh nonce so the
   *  nested editor's scroll effect re-fires). */
  scrollRequest?: { issueId: string; nonce: number } | null
}

interface RoleBlockInfo {
  index: number
  content: string
  /** Half-open document offsets of the raw content span (post ---CONTENT---). */
  contentFrom: number
  contentTo: number
  /**
   * Parser-normalized offsets matching `role.content` after the leading
   * newline strip performed by parseRolesSection. Prefer these for
   * rewrite localization — do not subtract an ad-hoc off-by-one.
   */
  editorFrom: number
  editorTo: number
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
 *
 * Returns a sparse array aligned to `roles` indices — entries for
 * malformed blocks (missing ---CONTENT---) are null, so blocks[idx]
 * stays in lockstep with parsed.roles[idx]. (Per the correctness review:
 * a previous version pushed only valid entries, which silently shifted
 * the index for subsequent roles and could route a healthy role's
 * markers to the wrong block.)
 */
function indexRoleBlocks(
  raw: string,
  roles: ParsedRole[],
): Array<RoleBlockInfo | null> {
  const info: Array<RoleBlockInfo | null> = []
  const roleDelimiter = /^---\s*ROLE\s*---\s*$/im
  const contentDelimiter = /^---\s*CONTENT\s*---\s*$/im

  let cursor = 0
  let roleIdx = 0
  while (roleIdx < roles.length) {
    const remaining = raw.slice(cursor)
    const roleMatch = remaining.match(roleDelimiter)
    if (!roleMatch || roleMatch.index === undefined) {
      // Out of role headers but parsed.roles still has more — fill the
      // rest with nulls to keep alignment.
      while (roleIdx < roles.length) {
        info.push(null)
        roleIdx++
      }
      break
    }
    const roleAt = cursor + roleMatch.index + roleMatch[0].length
    const afterRoleHead = raw.slice(roleAt)
    // The content delimiter must come BEFORE the next ---ROLE--- to be
    // considered "this role's" content. A greedy global match could
    // otherwise hand a malformed role the next role's content offsets.
    const nextRoleInBlock = afterRoleHead.match(roleDelimiter)
    const contentMatch = afterRoleHead.match(contentDelimiter)
    const contentIdx = contentMatch?.index
    const malformed =
      !contentMatch ||
      contentIdx === undefined ||
      (nextRoleInBlock !== null &&
        nextRoleInBlock.index !== undefined &&
        contentIdx > nextRoleInBlock.index)
    if (malformed || contentIdx === undefined) {
      info.push(null)
      cursor = roleAt
      roleIdx++
      continue
    }
    const contentFrom = roleAt + contentIdx + contentMatch[0].length
    const afterContentHead = raw.slice(contentFrom)
    const nextRole = afterContentHead.match(roleDelimiter)
    const contentTo =
      nextRole && nextRole.index !== undefined
        ? contentFrom + nextRole.index
        : raw.length
    // Mirror parseRolesSection: strip a single leading newline after the
    // ---CONTENT--- marker so editor offsets align with role.content.
    const roleContent = roles[roleIdx]!.content
    let editorFrom = contentFrom
    if (raw[editorFrom] === '\n') editorFrom += 1
    const editorTo = editorFrom + roleContent.length
    info.push({
      index: roleIdx,
      content: roleContent,
      contentFrom,
      contentTo,
      editorFrom,
      editorTo,
    })
    cursor = contentTo
    roleIdx++
  }
  return info
}

/**
 * Translate a section-level rewrite range onto a single role's nested
 * editor using parser-normalized editorFrom/editorTo. Returns null when
 * localization fails (metadata hits, multi-role ambiguity, out of range).
 */
export function localizeRolesRewriteTarget(
  raw: string,
  target: SectionRewriteTarget,
): { roleIndex: number; local: SectionRewriteTarget } | null {
  const { slot } = target
  if (!slot.anchorResolved) return null
  const from = slot.anchor.charStart
  const to = slot.anchor.charEnd
  if (typeof from !== 'number' || typeof to !== 'number') return null
  const { roles } = parseRolesSection(raw)
  const blocks = indexRoleBlocks(raw, roles)
  for (const block of blocks) {
    if (block === null) continue
    if (from < block.editorFrom || to > block.editorTo) continue
    const localFrom = from - block.editorFrom
    const localTo = to - block.editorFrom
    if (localFrom < 0 || localTo > block.content.length || localFrom > localTo) {
      return null
    }
    return {
      roleIndex: block.index,
      local: {
        ...target,
        slot: {
          ...slot,
          originalText: block.content.slice(localFrom, localTo),
          anchor: {
            ...slot.anchor,
            charStart: localFrom,
            charEnd: localTo,
            line: lineOfOffset(block.content, localFrom),
          },
        },
      },
    }
  }
  return null
}

/**
 * Per sumi review: collect ALL block matches for each issue. Inline
 * placement only when exactly one role matches; otherwise treat the
 * issue as stale and let it surface in the AuditPanel only.
 */
function resolveRoleMarkers(
  issues: readonly MarkerIssue[],
  blocks: Array<RoleBlockInfo | null>,
): ResolvedRoleIssues {
  const perRole = new Map<number, MarkerIssue[]>()
  const stale: MarkerIssue[] = []
  for (const issue of issues) {
    if (issue.section !== 'roles') continue
    const matches: Array<{ block: RoleBlockInfo; localFrom: number; localTo: number }> = []
    for (const block of blocks) {
      if (block === null) continue
      const localAnchor = computeAnchor(issue.evidence, block.content)
      if (
        localAnchor.matchQuality === 'none' ||
        localAnchor.charStart === undefined ||
        localAnchor.charEnd === undefined
      ) {
        continue
      }
      // Same-block ambiguity guard: if the evidence quote appears 2+
      // times inside this role's content, computeAnchor's first-hit
      // semantics would arbitrarily pick one — treat as ambiguous.
      if (countOccurrences(block.content, issue.evidence) !== 1) {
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

/**
 * Cheap exact-substring occurrence count. Used as a same-block
 * ambiguity guard: computeAnchor returns the FIRST hit, so if the
 * evidence appears 2+ times inside a single role's content, the inline
 * highlight lands on one occurrence with no way for the user to tell
 * which one is being referenced. Treat that as ambiguous and surface
 * via AuditPanel only (same routing as zero / multi-block matches —
 * sumi final review).
 *
 * Trims the evidence to match computeAnchor's exact-substring step;
 * idx advances by 1 so overlapping matches (e.g. evidence = '...' in
 * '...........') still count separately.
 */
function countOccurrences(text: string, evidence: string): number {
  const needle = evidence.trim()
  if (needle.length === 0) return 0
  let count = 0
  let idx = 0
  while ((idx = text.indexOf(needle, idx)) !== -1) {
    count++
    idx += 1
  }
  return count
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
  rewriteTarget,
  scrollRequest,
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
  const localizedRewrite = useMemo(
    () => (rewriteTarget ? localizeRolesRewriteTarget(raw, rewriteTarget) : null),
    [raw, rewriteTarget],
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
  // grows (e.g. user adds one) so the new card is visible. Also prune
  // stale indices on shrink so the Set doesn't accumulate dead refs
  // across many add/remove cycles.
  const prevRoleCount = useRef(parsed.roles.length)
  useEffect(() => {
    if (parsed.roles.length > prevRoleCount.current) {
      setExpanded((prev) => {
        const next = new Set(prev)
        next.add(parsed.roles.length - 1)
        return next
      })
    } else if (parsed.roles.length < prevRoleCount.current) {
      setExpanded((prev) => {
        const next = new Set<number>()
        for (const idx of prev) if (idx < parsed.roles.length) next.add(idx)
        return next
      })
    }
    prevRoleCount.current = parsed.roles.length
  }, [parsed.roles.length])

  // When the workshop dispatches SCROLL_TO_ISSUE for a marker that lives
  // in one of these roles, auto-expand that role + forward the request
  // (with a fresh nonce derived from the original) to its nested editor.
  // Without this, the request would land while the role's card is
  // collapsed, the nested editor wouldn't be mounted, and the scroll
  // would silently no-op.
  const scrollTargetRoleIdx = useMemo(() => {
    if (!scrollRequest) return null
    for (const [roleIdx, list] of resolved.perRole.entries()) {
      if (list.some((i) => i.id === scrollRequest.issueId)) return roleIdx
    }
    return null
  }, [scrollRequest, resolved.perRole])
  useEffect(() => {
    if (scrollTargetRoleIdx === null) return
    setExpanded((prev) => {
      if (prev.has(scrollTargetRoleIdx)) return prev
      const next = new Set(prev)
      next.add(scrollTargetRoleIdx)
      return next
    })
  }, [scrollTargetRoleIdx])

  // Rewrite-targeted roles expand by streamId independently of marker-card
  // resolution — even when ordinary evidence matching says stale/ambiguous.
  useEffect(() => {
    if (!localizedRewrite) return
    const roleIdx = localizedRewrite.roleIndex
    setExpanded((prev) => {
      if (prev.has(roleIdx)) return prev
      const next = new Set(prev)
      next.add(roleIdx)
      return next
    })
  }, [localizedRewrite?.roleIndex, rewriteTarget?.slot.streamId, localizedRewrite])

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
    const role = parsed.roles[idx]
    if (!role) return
    // Collision guard (W5): a rename to an existing key would silently
    // overwrite the colliding entry's value during the rebuild loop.
    // Bail; the row's local draft buffer will snap back on the next render.
    if (Object.prototype.hasOwnProperty.call(role.meta, newKey)) return
    updateRole(idx, (r) => {
      const nextMeta: Record<string, string> = {}
      for (const [k, v] of Object.entries(r.meta)) {
        if (k === oldKey) nextMeta[newKey] = v
        else nextMeta[k] = v
      }
      return { ...r, meta: nextMeta }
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
          // coordinates using parser-normalized editor offsets.
          const localStreamRegion =
            streamRegion &&
            block &&
            streamRegion.from >= block.editorFrom &&
            streamRegion.to <= block.editorTo
              ? {
                  from: streamRegion.from - block.editorFrom,
                  to: streamRegion.to - block.editorFrom,
                }
              : null
          const roleRewriteTarget =
            localizedRewrite && localizedRewrite.roleIndex === idx
              ? localizedRewrite.local
              : undefined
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
                <RoleTextField
                  className="aw-role-form-name"
                  value={role.name}
                  onCommit={(next) => updateRoleMeta(idx, 'name', next)}
                  disabled={disabled}
                  placeholder="角色名"
                  ariaLabel={`角色 ${idx + 1} 名称`}
                />
                <RoleTextField
                  className="aw-role-form-tier"
                  value={role.tier}
                  onCommit={(next) => updateRoleMeta(idx, 'tier', next)}
                  disabled={disabled}
                  placeholder="tier"
                  ariaLabel={`角色 ${idx + 1} tier`}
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
                      {...(roleRewriteTarget ? { rewriteTarget: roleRewriteTarget } : {})}
                      scrollRequest={
                        scrollTargetRoleIdx === idx
                          ? scrollRequest ?? null
                          : null
                      }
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

function RoleTextField({
  className,
  value,
  onCommit,
  disabled,
  placeholder,
  ariaLabel,
}: {
  className: string
  value: string
  onCommit: (next: string) => void
  disabled: boolean | undefined
  placeholder: string
  ariaLabel: string
}) {
  const [draft, setDraft] = useState(value)
  const editingRef = useRef(false)

  useEffect(() => {
    if (!editingRef.current) setDraft(value)
  }, [value])

  return (
    <input
      type="text"
      className={className}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => { editingRef.current = true }}
      onBlur={() => {
        editingRef.current = false
        if (draft !== value) onCommit(draft)
      }}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
    />
  )
}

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
  const [valueDraft, setValueDraft] = useState(value)
  const editingKeyRef = useRef(false)
  const editingValueRef = useRef(false)

  useEffect(() => {
    if (!editingKeyRef.current) setKeyDraft(metaKey)
  }, [metaKey])

  useEffect(() => {
    if (!editingValueRef.current) setValueDraft(value)
  }, [value])

  return (
    <div className="aw-role-form-meta-row">
      <input
        type="text"
        className="aw-role-form-meta-key"
        value={keyDraft}
        onChange={(e) => setKeyDraft(e.target.value)}
        onFocus={() => { editingKeyRef.current = true }}
        onBlur={() => {
          editingKeyRef.current = false
          if (keyDraft !== metaKey) onKeyChange(keyDraft)
        }}
        disabled={disabled}
        aria-label="字段名"
      />
      <input
        type="text"
        className="aw-role-form-meta-value"
        value={valueDraft}
        onChange={(e) => setValueDraft(e.target.value)}
        onFocus={() => { editingValueRef.current = true }}
        onBlur={() => {
          editingValueRef.current = false
          if (valueDraft !== value) onValueChange(valueDraft)
        }}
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
