import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import type { Skill } from '../../../../shared/ipc-contract'
import { avatarTone } from './skill-avatar-tone'

export interface SkillDetailProps {
  name: string
  onDeleted?: () => void
}

export function SkillDetail({ name, onDeleted }: SkillDetailProps) {
  const ctx = useSkills()
  const [skill, setSkill] = useState<Skill | null>(null)
  const [draftBody, setDraftBody] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    void ctx.get(name).then((sk) => {
      if (cancelled) return
      setSkill(sk)
      setDraftBody(sk?.body ?? '')
    })
    return () => { cancelled = true }
  }, [ctx, name])

  if (!skill) return <div className="prom-edit-empty">加载中…</div>

  const isBundled = skill.builtin
  const dirty = draftBody !== skill.body

  const handleToggle = async () => {
    if (saving) return
    const updated = await ctx.setEnabled(skill.name, !skill.enabled)
    setSkill(updated)
  }

  const handleDelete = async () => {
    if (isBundled || saving) return
    if (!window.confirm(`删除 ${skill.name}？此操作不可撤销。`)) return
    await ctx.deleteCustom(skill.name)
    onDeleted?.()
  }

  const handleReset = () => {
    setDraftBody(skill.body)
  }

  const handleSave = async () => {
    if (!dirty || saving) return
    setSaving(true)
    try {
      const updated = await ctx.update(skill.name, draftBody)
      setSkill(updated)
      setDraftBody(updated.body)
    } finally {
      setSaving(false)
    }
  }

  const handleReveal = async () => {
    await ctx.revealInFolder(skill.name)
  }

  return (
    <div className="prom-detail">
      <div className="skill-detail-head">
        <span
          className="skill-avatar skill-avatar-lg"
          style={{ background: avatarTone(skill.name) }}
        >{skill.short}</span>
        <div className="skill-detail-headline">
          <h3>{skill.label}</h3>
          <p>{skill.description}</p>
        </div>
        <div className="skill-detail-actions">
          <span
            role="switch"
            tabIndex={0}
            aria-checked={skill.enabled}
            aria-label={skill.enabled ? '禁用' : '启用'}
            className={`skill-toggle skill-toggle-lg${skill.enabled ? ' is-on' : ''}`}
            onClick={handleToggle}
            onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); void handleToggle() } }}
          >
            <span className="skill-toggle-knob" />
          </span>
          <button
            className="settings-btn-ghost"
            disabled={isBundled || saving}
            onClick={handleDelete}
          >删除</button>
        </div>
      </div>

      <div className="skill-meta-strip">
        <div className="skill-meta">
          <span className="skill-meta-label">触发</span>
          <div className="skill-meta-chips">
            {skill.triggers.length === 0
              ? <span className="skill-meta-empty">无</span>
              : skill.triggers.map((t, i) => <span key={i} className="skill-chip">{t}</span>)}
          </div>
        </div>
        <div className="skill-meta">
          <span className="skill-meta-label">使用工具</span>
          <div className="skill-meta-chips">
            {skill.tools.length === 0
              ? <span className="skill-meta-empty">无</span>
              : skill.tools.map((t, i) => <span key={i} className="skill-chip skill-chip-tool">{t}</span>)}
          </div>
        </div>
        <div className="skill-meta">
          <span className="skill-meta-label">本月使用</span>
          <div className="skill-meta-chips"><span className="skill-stat">— 次</span></div>
        </div>
      </div>

      <div className="prom-edit skill-body-card">
        <header className="prom-edit-head">
          <div className="prom-edit-headline">
            <h3 className="prom-edit-name">指令</h3>
            <div className="prom-edit-tags">
              {isBundled && <span className="prom-tag prom-tag-strong">BUNDLED</span>}
            </div>
          </div>
          <div className="prom-edit-actions">
            <button className="settings-btn-ghost" onClick={handleReset} disabled={!dirty || saving || isBundled}>重置</button>
            <button className="settings-btn-primary" onClick={handleSave} disabled={!dirty || saving || isBundled}>
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </header>
        <textarea
          className="settings-textarea prom-edit-body"
          value={draftBody}
          onChange={(e) => setDraftBody(e.target.value)}
          readOnly={isBundled}
          rows={20}
        />
        <footer className="prom-edit-path" style={{ cursor: 'pointer' }} onClick={handleReveal} title="在资源管理器中显示">
          <code>~/.parnassus/skills/{skill.filePath}</code>
        </footer>
      </div>
    </div>
  )
}
