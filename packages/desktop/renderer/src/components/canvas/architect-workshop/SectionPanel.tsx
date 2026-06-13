import { useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { BookBibleDraftEditableContent } from '../../../../../shared/ipc-contract'
import {
  cleanSectionContent,
  parseRolesSection,
  parseBookRulesContent,
  type BookRuleEntry,
} from './workshop-parsers'

type EditableField = keyof BookBibleDraftEditableContent

const SECTION_TITLES: Record<EditableField, string> = {
  storyFrame: '世界设定 (storyFrame)',
  volumeMap: '卷纲 (volumeMap)',
  roles: '角色 (roles)',
  bookRules: '规则 (bookRules)',
  pendingHooks: '初始伏笔 (pendingHooks)',
}

import { IconChevronDown, IconChevronRight, IconEdit, IconX } from '../../icons'

export interface SectionPanelProps {
  field: EditableField
  value: string
  isEditing: boolean            // this specific section is in edit mode
  editValue: string | null
  onEditChange: (field: EditableField, value: string) => void
  onToggleEdit: (field: EditableField) => void  // start or cancel edit for this section
  collapsed: boolean
  onToggleCollapse: (field: EditableField) => void
  disabled: boolean
  sectionStatus?: 'empty' | 'partial' | 'complete' | undefined
}

export function SectionPanel({
  field, value, isEditing, editValue, onEditChange,
  onToggleEdit, collapsed, onToggleCollapse, disabled, sectionStatus,
}: SectionPanelProps) {
  return (
    <section className="aw-section">
      <div className="aw-section-header" role="group">
        <button
          className="aw-section-collapse-btn"
          onClick={() => onToggleCollapse(field)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `展开 ${field}` : `折叠 ${field}`}
        >
          {collapsed
            ? <IconChevronRight size={12} />
            : <IconChevronDown size={12} />}
          <span className="aw-section-title">{SECTION_TITLES[field]}</span>
        </button>
        <button
          className="aw-section-edit-btn"
          onClick={() => onToggleEdit(field)}
          disabled={disabled}
          title={isEditing ? '取消编辑此段' : '编辑此段'}
          aria-label={isEditing ? `取消编辑 ${field}` : `编辑 ${field}`}
        >
          {isEditing ? <IconX size={11} /> : <IconEdit size={11} />}
        </button>
      </div>
      {!collapsed && (
        isEditing && editValue !== null ? (
          <textarea
            className="aw-edit-textarea"
            value={editValue}
            onChange={(e) => onEditChange(field, e.target.value)}
            disabled={disabled}
            spellCheck={false}
          />
        ) : (
          <div className={`aw-section-content${sectionStatus === 'partial' ? ' aw-section-partial' : ''}`}>
            {field === 'roles' ? (
              <RolesView raw={value} />
            ) : field === 'bookRules' ? (
              <BookRulesView raw={value} />
            ) : (
              <PlainSectionView raw={value} />
            )}
            {sectionStatus === 'partial' && <span className="aw-section-partial-label">(未完成)</span>}
          </div>
        )
      )}
    </section>
  )
}

function PlainSectionView({ raw }: { raw: string }) {
  const cleaned = cleanSectionContent(raw)
  return cleaned.trim() ? (
    <ReactMarkdown remarkPlugins={[remarkGfm]}>{cleaned}</ReactMarkdown>
  ) : (
    <span className="aw-section-empty">(空)</span>
  )
}

function RolesView({ raw }: { raw: string }) {
  const { roles, preamble } = useMemo(() => parseRolesSection(raw), [raw])

  if (roles.length === 0) {
    return raw.trim() ? (
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {cleanSectionContent(raw)}
      </ReactMarkdown>
    ) : (
      <span className="aw-section-empty">(空)</span>
    )
  }

  const SUPPRESSED_META = new Set(['tier', 'name'])

  return (
    <>
      {preamble && (
        <div className="aw-role-preamble">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{preamble}</ReactMarkdown>
        </div>
      )}
      <div className="aw-roles-grid">
        {roles.map((r, i) => {
          const extraMeta = Object.entries(r.meta).filter(
            ([k]) => !SUPPRESSED_META.has(k),
          )
          const tierClass = `aw-role-tier-${r.tier.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`
          return (
            <div key={`${r.name}-${i}`} className="aw-role-card">
              <div className="aw-role-header">
                <span className="aw-role-name">{r.name}</span>
                <span className={`aw-role-tier ${tierClass}`}>{r.tier}</span>
              </div>
              {extraMeta.length > 0 && (
                <div className="aw-role-meta">
                  {extraMeta.map(([k, v]) => (
                    <span key={k} className="aw-role-meta-item">
                      <span className="aw-role-meta-key">{k}</span>
                      <span className="aw-role-meta-val">{v}</span>
                    </span>
                  ))}
                </div>
              )}
              <div className="aw-role-body">
                {r.content.trim() ? (
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {r.content}
                  </ReactMarkdown>
                ) : (
                  <span className="aw-section-empty">(无内容)</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function BookRulesView({ raw }: { raw: string }) {
  const { entries, mdBody } = useMemo(() => parseBookRulesContent(raw), [raw])

  if (entries.length === 0) {
    const cleaned = cleanSectionContent(raw)
    return cleaned.trim() ? (
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{cleaned}</ReactMarkdown>
    ) : (
      <span className="aw-section-empty">(空)</span>
    )
  }

  return (
    <div className="aw-rules-list">
      {entries.map((entry, i) => {
        if (entry.value === '') {
          return (
            <div key={i} className="aw-rules-section-header">
              {entry.key}
            </div>
          )
        }
        if (Array.isArray(entry.value)) {
          return (
            <div key={i} className="aw-rules-row">
              <span className="aw-rules-key">{entry.key}</span>
              <span className="aw-rules-chips">
                {entry.value.map((item, j) => (
                  <span key={j} className="aw-rules-chip">{item}</span>
                ))}
              </span>
            </div>
          )
        }
        return (
          <div key={i} className="aw-rules-row">
            <span className="aw-rules-key">{entry.key}</span>
            <span className="aw-rules-val">{entry.value}</span>
          </div>
        )
      })}
      {mdBody && (
        <div className="aw-rules-md">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{mdBody}</ReactMarkdown>
        </div>
      )}
    </div>
  )
}
