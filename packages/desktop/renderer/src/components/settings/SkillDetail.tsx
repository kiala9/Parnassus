import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import type { Skill } from '../../../../shared/ipc-contract'
import { SkillFrontmatterCard } from './SkillFrontmatterCard'
import { SkillBodyView } from './SkillBodyView'
import { SkillEditForm } from './SkillEditForm'

export interface SkillDetailProps {
  name: string
  onDeleted?: () => void
  startInEditMode?: boolean
}

interface Draft {
  name: string
  description: string
  body: string
}

export function SkillDetail({ name, onDeleted, startInEditMode }: SkillDetailProps) {
  const ctx = useSkills()
  const [skill, setSkill] = useState<Skill | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [editMode, setEditMode] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    void ctx.get(name).then((sk) => {
      if (cancelled) return
      setSkill(sk)
      if (sk && startInEditMode) {
        setDraft({ name: sk.name, description: sk.description, body: sk.body })
        setEditMode(true)
      } else {
        setEditMode(false)
        setDraft(null)
      }
      setMenuOpen(false)
    })
    return () => { cancelled = true }
  }, [ctx, name, startInEditMode])

  if (!skill) return <div className="skill-detail-loading">加载中…</div>

  const enterEdit = () => {
    setMenuOpen(false)
    setDraft({ name: skill.name, description: skill.description, body: skill.body })
    setEditMode(true)
  }

  const cancelEdit = () => {
    setEditMode(false)
    setDraft(null)
  }

  const handleSave = async () => {
    if (!draft) return
    setSaving(true)
    try {
      const metaPatch: { name?: string; description?: string } = {}
      if (draft.name !== skill.name) metaPatch.name = draft.name
      if (draft.description !== skill.description) metaPatch.description = draft.description
      const hasMetaChanges = metaPatch.name !== undefined || metaPatch.description !== undefined
      const updated = await ctx.update(
        skill.name,
        draft.body,
        hasMetaChanges ? metaPatch : undefined,
      )
      setSkill(updated)
      setEditMode(false)
      setDraft(null)
    } finally {
      setSaving(false)
    }
  }

  const handleToggleEnabled = async () => {
    const updated = await ctx.setEnabled(skill.name, !skill.enabled)
    setSkill(updated)
  }

  const handleReveal = async () => {
    setMenuOpen(false)
    await ctx.revealInFolder(skill.name)
  }

  const handleDelete = async () => {
    setMenuOpen(false)
    if (skill.builtin) return
    if (!window.confirm(`删除 ${skill.name}？此操作不可撤销。`)) return
    await ctx.deleteCustom(skill.name)
    onDeleted?.()
  }

  const isDirty = !!draft && (
    draft.name !== skill.name ||
    draft.description !== skill.description ||
    draft.body !== skill.body
  )

  return (
    <section className="skill-detail">
      <header className="skill-detail-head">
        <h2 className="skill-detail-title" title={skill.name}>{editMode && draft ? draft.name : skill.name}</h2>
        <div className="skill-detail-actions">
          {editMode ? (
            <>
              <button className="settings-btn-ghost" onClick={cancelEdit} disabled={saving}>取消</button>
              <button
                className="settings-btn-primary"
                onClick={handleSave}
                disabled={!isDirty || saving}
              >{saving ? '保存中…' : '保存'}</button>
            </>
          ) : (
            <>
              <button
                className={`skill-toggle${skill.enabled ? ' is-on' : ''}`}
                onClick={handleToggleEnabled}
                aria-label={skill.enabled ? '禁用' : '启用'}
              >
                <span className="skill-toggle-knob" />
              </button>
              <button
                className="skill-detail-menu-btn"
                aria-label="更多操作"
                onClick={() => setMenuOpen((v) => !v)}
              >⋮</button>
              {menuOpen && (
                <div className="skill-detail-menu" role="menu" onMouseLeave={() => setMenuOpen(false)}>
                  <button role="menuitem" onClick={enterEdit}>Edit</button>
                  <button role="menuitem" onClick={handleReveal}>Reveal in folder</button>
                  {!skill.builtin && (
                    <button role="menuitem" className="skill-detail-menu-danger" onClick={handleDelete}>Delete</button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </header>
      {editMode && draft ? (
        <SkillEditForm
          name={draft.name}
          description={draft.description}
          body={draft.body}
          onChange={(patch) => setDraft((d) => (d ? { ...d, ...patch } : d))}
        />
      ) : (
        <>
          <SkillFrontmatterCard skill={skill} />
          <SkillBodyView body={skill.body} />
        </>
      )}
    </section>
  )
}
